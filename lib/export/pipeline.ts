import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logAuditEvent } from "@/lib/audit";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { fileExtension, mediaCategoryOf } from "@/lib/domain/media";
import type { PlanSegment } from "@/lib/export/plan";
import {
  MASTER_16_9,
  SUBTITLE_LANGUAGE,
  THUMBNAIL_SPECS,
  VERTICAL_9_16,
} from "@/lib/export/presets";
import {
  concatSegments,
  encodeMaster,
  encodeVertical,
  extractFrame,
  MediaToolError,
  probeMedia,
  renderSegment,
  type SegmentVisual,
} from "@/lib/media/ffmpeg";
import { validateExportArtifacts } from "@/lib/media/export-validator";
import { buildSubtitleCues, toSrt, toWebVtt } from "@/lib/media/subtitles";
import type { ValidationCheck } from "@/lib/media/validation";
import { createUserScopedSupabaseClient } from "@/lib/supabase/worker-client";
import type { Database, Json, Tables } from "@/types/database";

/**
 * Pipeline de exportación (WP-4.3): PENDING → PROCESSING → VALIDATING | FAILED.
 *
 *  - IN_APP: ensambla cada escena (video, imagen sostenida o cortinilla),
 *    mezcla la voz, normaliza a −14 LUFS y codifica el MASTER_16_9.
 *  - EXTERNAL: toma el master terminado fuera (p. ej. Clipchamp) tal cual.
 *
 * En ambos casos deriva la vertical 9:16, subtítulos SRT/WebVTT, miniaturas,
 * inspecciona todos los artefactos finales (ffprobe, decodificación, sonoridad,
 * silencio, sincronización, subtítulos, entregables y checksums SHA-256) y
 * bloquea el paso a VALIDATING si falla cualquier check obligatorio.
 */

type Client = SupabaseClient<Database>;

interface StoredPlan {
  segments: PlanSegment[];
  target_duration_sec: number | null;
  checklist: { passed: boolean; checks: ValidationCheck[] };
}

interface ExternalSource {
  master_uri: string;
  srt_uri?: string | null;
  vtt_uri?: string | null;
}

function asRecord(value: Json | null | undefined): Record<string, Json> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>) : {};
}

async function downloadToFile(supabase: Client, uri: string, dest: string): Promise<void> {
  const { data, error } = await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrl(uri, 600);
  if (error || !data?.signedUrl) throw new Error(`No se pudo leer ${uri}: ${error?.message ?? "sin URL"}`);
  const res = await fetch(data.signedUrl);
  if (!res.ok || !res.body) throw new Error(`No se pudo descargar ${uri} (HTTP ${res.status}).`);
  await streamPipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream), createWriteStream(dest));
}

async function uploadFile(supabase: Client, local: string, remote: string, contentType: string): Promise<void> {
  const body = await readFile(local);
  const { error } = await supabase.storage
    .from(STUDIO_ASSETS_BUCKET)
    .upload(remote, body, { contentType, upsert: true });
  if (error) throw new Error(`No se pudo guardar ${path.basename(remote)}: ${error.message}`);
}

async function fileExistsNonEmpty(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function extFor(uri: string, contentType: string | null): string {
  const fromUri = fileExtension(uri);
  if (fromUri) return fromUri;
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("png")) return "png";
  if (ct.includes("jpeg")) return "jpg";
  if (ct.includes("svg")) return "svg";
  if (ct.includes("wav")) return "wav";
  if (ct.includes("mpeg")) return "mp3";
  if (ct.includes("mp4")) return "mp4";
  return "bin";
}

async function assembleInApp(
  supabase: Client,
  plan: StoredPlan,
  work: string,
  warnings: string[],
): Promise<string> {
  const list: string[] = [];
  for (const [i, seg] of plan.segments.entries()) {
    let visual: SegmentVisual = { kind: "slate" };
    if (seg.visual) {
      const local = path.join(work, `scene-${i}-visual.${extFor(seg.visual.uri, seg.visual.contentType)}`);
      await downloadToFile(supabase, seg.visual.uri, local);
      const category = mediaCategoryOf(seg.visual.contentType, seg.visual.uri);
      visual = category === "video" ? { kind: "video", file: local } : { kind: "image", file: local };
    }
    let audioFile: string | null = null;
    if (seg.audio) {
      audioFile = path.join(work, `scene-${i}-audio.${extFor(seg.audio.uri, seg.audio.contentType)}`);
      await downloadToFile(supabase, seg.audio.uri, audioFile);
    }
    const out = path.join(work, `segment-${String(i).padStart(3, "0")}.mp4`);
    try {
      await renderSegment({ durationSec: seg.durationSec, visual, audioFile }, out);
    } catch (err) {
      if (visual.kind === "slate") throw err;
      warnings.push(`Escena #${seg.orderIndex}: no se pudo decodificar el visual; se usó una cortinilla.`);
      await renderSegment({ durationSec: seg.durationSec, visual: { kind: "slate" }, audioFile }, out);
    }
    list.push(`file '${out.replaceAll("'", "'\\''")}'`);
  }
  if (list.length === 0) throw new Error("El episodio no tiene escenas que ensamblar.");

  const listFile = path.join(work, "segments.txt");
  await writeFile(listFile, list.join("\n"));
  const assembled = path.join(work, "assembled.mp4");
  await concatSegments(listFile, assembled);

  const master = path.join(work, "master.mp4");
  await encodeMaster(assembled, master, MASTER_16_9);
  return master;
}

export async function runExportPipeline(
  exportId: string,
  options: { accessToken?: string; actorUserId: string },
): Promise<void> {
  if (!options.accessToken) {
    console.error("[export] Falta la sesión del usuario para ejecutar el pipeline.", { exportId });
    return;
  }
  const supabase = createUserScopedSupabaseClient(options.accessToken);
  const { data: row } = await supabase.from("exports").select("*").eq("id", exportId).maybeSingle();
  if (!row || row.status !== "PENDING") return;

  const metadata = asRecord(row.metadata);
  const plan = metadata.plan as unknown as StoredPlan | undefined;
  const external = metadata.external as unknown as ExternalSource | undefined;
  const base = `${row.workspace_id}/exports/${row.episode_id}/v${row.version_number}`;
  const correlationId = `export-${row.id}-v${row.version_number}`;
  const warnings: string[] = [];
  let work = "";

  const fail = async (reason: string, extra: Partial<Tables<"exports">> = {}) => {
    await supabase
      .from("exports")
      .update({ status: "FAILED", failure_reason: reason.slice(0, 2000), ...extra })
      .eq("id", row.id);
    await logAuditEvent(supabase, {
      workspaceId: row.workspace_id,
      userId: options.actorUserId,
      action: "EXPORT_FAILED",
      entityType: "export",
      entityId: row.id,
      metadata: {
        episode_id: row.episode_id,
        version_number: row.version_number,
        correlation_id: correlationId,
        reason: reason.slice(0, 500),
      },
    });
  };

  try {
    await supabase.from("exports").update({ status: "PROCESSING" }).eq("id", row.id);
    work = await mkdtemp(path.join(tmpdir(), `aas-export-${row.version_number}-`));

    // 1. Master 16:9
    let master: string;
    if (row.source === "EXTERNAL") {
      if (!external?.master_uri) throw new Error("Falta el archivo del master externo.");
      master = path.join(work, `external.${fileExtension(external.master_uri) || "mp4"}`);
      await downloadToFile(supabase, external.master_uri, master);
    } else {
      if (!plan) throw new Error("La exportación no tiene plan de ensamble.");
      master = await assembleInApp(supabase, plan, work, warnings);
    }

    // 2. Derivados: vertical y miniaturas (si el master es legible)
    const vertical = path.join(work, "vertical.mp4");
    const thumbnail = path.join(work, "thumbnail.jpg");
    const cover = path.join(work, "cover.png");

    let initialMasterProbe = null;
    try {
      initialMasterProbe = await probeMedia(master);
    } catch {
      // Un master corrupto o ilegible pasará al validador para generar diagnóstico estructurado.
    }

    if (initialMasterProbe?.video) {
      try {
        await encodeVertical(master, vertical, VERTICAL_9_16);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "error desconocido";
        warnings.push(`No se pudo derivar la vertical 9:16: ${msg}`);
      }
      const frameAt = Math.min(2, Math.max(0, initialMasterProbe.durationSec / 3));
      try {
        await extractFrame(master, thumbnail, { atSec: frameAt, ...THUMBNAIL_SPECS.landscape, jpegQuality: 3 });
      } catch {
        // Se registrará en el informe de validación como entregable faltante/inválido.
      }
      if (await fileExistsNonEmpty(vertical)) {
        try {
          await extractFrame(vertical, cover, { atSec: frameAt, ...THUMBNAIL_SPECS.cover });
        } catch {
          // Se registrará en el informe de validación.
        }
      }
    }

    // 3. Subtítulos es-MX: los del master externo si vinieron, si no del diálogo
    const srt = path.join(work, "subtitles.srt");
    const vtt = path.join(work, "subtitles.vtt");
    if (external?.srt_uri) await downloadToFile(supabase, external.srt_uri, srt);
    if (external?.vtt_uri) await downloadToFile(supabase, external.vtt_uri, vtt);
    const cues = buildSubtitleCues(
      (plan?.segments ?? []).map((s) => ({ durationSec: s.durationSec, dialogue: s.dialogue })),
    );
    if (!external?.srt_uri) await writeFile(srt, toSrt(cues), "utf8");
    if (!external?.vtt_uri) await writeFile(vtt, toWebVtt(cues, SUBTITLE_LANGUAGE), "utf8");

    // 3b. Manifiesto / paquete de producción para validar su existencia, JSON y SHA-256
    let bundleLocal: string | null = null;
    if (row.bundle_uri) {
      const targetBundle = path.join(work, "paquete-produccion.json");
      try {
        await downloadToFile(supabase, row.bundle_uri, targetBundle);
        bundleLocal = targetBundle;
      } catch {
        bundleLocal = targetBundle; // Inexistente en disco → el validador reportará el faltante
      }
    }

    // 4. Validación audiovisual automatizada de extremo a extremo sobre artefactos finales
    const files: Record<string, string> = {
      master: `${base}/master-16x9.mp4`,
      vertical: `${base}/vertical-9x16.mp4`,
      srt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.srt`,
      vtt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.vtt`,
      thumbnail: `${base}/miniatura-1280x720.jpg`,
      cover: `${base}/portada-1080x1920.png`,
      report: `${base}/validacion-reporte.json`,
      ...(row.bundle_uri ? { bundle: row.bundle_uri } : {}),
    };

    const plannedDurationSec =
      row.source === "IN_APP" && plan?.segments?.length
        ? plan.segments.reduce((sum, s) => sum + Math.max(0, s.durationSec), 0)
        : null;
    const expectedDialogueCount = (plan?.segments ?? []).filter((s) => Boolean(s.dialogue?.trim())).length;

    const validationResult = await validateExportArtifacts({
      exportId: row.id,
      correlationId,
      presetId: row.preset,
      source: row.source,
      artifacts: {
        master: { localPath: master, storagePath: files.master, contentType: "video/mp4", required: true },
        vertical: { localPath: vertical, storagePath: files.vertical, contentType: "video/mp4", required: true },
        srt: { localPath: srt, storagePath: files.srt, contentType: "application/x-subrip", required: true },
        vtt: { localPath: vtt, storagePath: files.vtt, contentType: "text/vtt", required: true },
        thumbnail: { localPath: thumbnail, storagePath: files.thumbnail, contentType: "image/jpeg", required: true },
        cover: { localPath: cover, storagePath: files.cover, contentType: "image/png", required: true },
        ...(row.bundle_uri
          ? {
              bundle: {
                localPath: bundleLocal,
                storagePath: row.bundle_uri,
                contentType: "application/json",
                required: true,
              },
            }
          : {}),
      },
      targetDurationSec: plan?.target_duration_sec ?? null,
      plannedDurationSec,
      expectedDialogueCount,
      subtitleLanguage: SUBTITLE_LANGUAGE,
      externalSubtitles: {
        srt: Boolean(external?.srt_uri),
        vtt: Boolean(external?.vtt_uri),
      },
      checklist: plan?.checklist ?? { passed: true, checks: [] },
      pipelineWarnings: warnings,
    });

    const { report } = validationResult;
    const reportPath = path.join(work, "validacion-reporte.json");
    await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");

    console.info(
      JSON.stringify({
        event: "export_validation_completed",
        export_id: row.id,
        correlation_id: correlationId,
        preset_id: report.preset_id,
        contract_version: report.contract_version,
        source: row.source,
        status: report.status,
        passed: report.passed,
        summary: report.summary,
        ffmpeg_version: report.observability.ffmpeg_version,
        ffprobe_version: report.observability.ffprobe_version,
        duration_ms: report.observability.duration_ms,
      }),
    );

    // 5. Subir entregables generados (y el informe de validación) para inspección/descarga
    const uploadedFiles: Record<string, string> = {
      ...(row.bundle_uri ? { bundle: row.bundle_uri } : {}),
    };
    const uploads: Array<[string, string, string, string]> = [
      ["master", master, files.master, "video/mp4"],
      ["vertical", vertical, files.vertical, "video/mp4"],
      ["srt", srt, files.srt, "application/x-subrip"],
      ["vtt", vtt, files.vtt, "text/vtt"],
      ["thumbnail", thumbnail, files.thumbnail, "image/jpeg"],
      ["cover", cover, files.cover, "image/png"],
      ["report", reportPath, files.report, "application/json"],
    ];
    for (const [key, local, remote, contentType] of uploads) {
      if (await fileExistsNonEmpty(local)) {
        await uploadFile(supabase, local, remote, contentType);
        uploadedFiles[key] = remote;
      }
    }

    const thumbRec = report.artifacts.find((a) => a.key === "thumbnail");
    const coverRec = report.artifacts.find((a) => a.key === "cover");

    const technical = {
      master: validationResult.masterProbe
        ? {
            ...validationResult.masterProbe,
            loudness: validationResult.masterLoudness,
            silence: validationResult.masterSilence,
            decode: validationResult.masterDecode,
          }
        : null,
      vertical: validationResult.verticalProbe
        ? {
            ...validationResult.verticalProbe,
            loudness: validationResult.verticalLoudness,
            silence: validationResult.verticalSilence,
            decode: validationResult.verticalDecode,
          }
        : null,
      thumbnail: validationResult.thumbnailProbe,
      cover: validationResult.coverProbe,
      thumbnail_bytes: thumbRec?.size_bytes ?? 0,
      cover_bytes: coverRec?.size_bytes ?? 0,
      artifacts: report.artifacts,
      observability: report.observability,
      warnings: report.warnings,
    };

    const update: Partial<Tables<"exports">> = {
      master_uri: uploadedFiles.master ?? null,
      checksum_sha256: validationResult.masterSha256,
      duration_sec: validationResult.masterProbe
        ? Math.round(validationResult.masterProbe.durationSec)
        : row.duration_sec,
      technical_metadata: technical as unknown as Json,
      validation: report as unknown as Json,
      metadata: { ...metadata, files: uploadedFiles } as unknown as Json,
    };

    if (!report.passed) {
      await fail(
        `No pasó la validación automática: ${report.blocking_failures.join("; ") || "requisitos obligatorios incumplidos"}`,
        update,
      );
      return;
    }

    const { error: updateError } = await supabase
      .from("exports")
      .update({ ...update, status: "VALIDATING", failure_reason: null })
      .eq("id", row.id);
    if (updateError) throw new Error(updateError.message);

    await logAuditEvent(supabase, {
      workspaceId: row.workspace_id,
      userId: options.actorUserId,
      action: "EXPORT_VALIDATED",
      entityType: "export",
      entityId: row.id,
      metadata: {
        episode_id: row.episode_id,
        version_number: row.version_number,
        correlation_id: correlationId,
        preset: report.preset_id,
        contract_version: report.contract_version,
        source: row.source,
        validation_status: report.status,
        warnings_count: report.summary.warnings,
        duration_sec: validationResult.masterProbe
          ? Math.round(validationResult.masterProbe.durationSec)
          : null,
        checksum_sha256: validationResult.masterSha256,
        loudness_lufs: validationResult.masterLoudness?.integratedLufs ?? null,
        ffmpeg_version: report.observability.ffmpeg_version,
        ffprobe_version: report.observability.ffprobe_version,
      },
    });
  } catch (err) {
    const reason =
      err instanceof MediaToolError
        ? `${err.message}. ${err.stderr.split("\n").filter(Boolean).slice(-3).join(" ")}`
        : err instanceof Error
          ? err.message
          : "Error desconocido en el ensamble.";
    await fail(reason);
  } finally {
    if (work) await rm(work, { recursive: true, force: true });
  }
}
