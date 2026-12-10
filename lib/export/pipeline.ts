import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { SupabaseClient } from "@supabase/supabase-js";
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
import type { Database, Json, Tables } from "@/types/database";

/**
 * Renderiza y valida los entregables del intento reclamado por el worker.
 *
 *  - IN_APP: ensambla cada escena (video, imagen sostenida o cortinilla),
 *    mezcla la voz, normaliza a −14 LUFS y codifica el MASTER_16_9.
 *  - EXTERNAL: toma el master terminado fuera (p. ej. Clipchamp) tal cual.
 *
 * En ambos casos deriva la vertical 9:16, subtítulos SRT/WebVTT, miniaturas,
 * inspecciona todos los artefactos finales (ffprobe, decodificación, sonoridad,
 * silencio, sincronización, subtítulos, entregables auxiliares y checksums
 * SHA-256) y bloquea el paso a VALIDATING si falla cualquier check obligatorio.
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

export class ExportPipelineError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

function transientStorage(status: unknown) {
  const code = Number(status);
  return !code || code === 408 || code === 429 || code >= 500;
}

async function downloadToFile(
  supabase: Client, workspaceId: string, uri: string, dest: string, signal: AbortSignal,
): Promise<void> {
  if (!uri.startsWith(workspaceId + "/") || uri.split("/").some((part) => part === ".." || part === ".")) {
    throw new ExportPipelineError("El archivo de origen no pertenece al espacio de trabajo.");
  }
  const { data, error } = await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrl(uri, 600);
  if (!data?.signedUrl) {
    throw new ExportPipelineError("No se pudo obtener el archivo de origen.", transientStorage(error && "statusCode" in error ? error.statusCode : undefined));
  }
  const res = await fetch(data.signedUrl, { signal });
  if (!res.ok || !res.body) {
    throw new ExportPipelineError("No se pudo descargar el archivo de origen.", transientStorage(res.status));
  }
  await streamPipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream), createWriteStream(dest), { signal });
}

async function uploadFile(
  supabase: Client, local: string, remote: string, contentType: string, signal: AbortSignal,
): Promise<number> {
  const body = await openAsBlob(local, { type: contentType });
  if (!body.size && contentType !== "application/x-subrip") throw new ExportPipelineError("Se generó un entregable vacío.");
  const bucket = supabase.storage.from(STUDIO_ASSETS_BUCKET);
  const { error } = await bucket.upload(remote, body, { contentType, upsert: false });
  if (error) {
    throw new ExportPipelineError("No se pudo guardar un entregable.", transientStorage("statusCode" in error ? error.statusCode : undefined));
  }
  const { data, error: infoError } = await bucket.info(remote);
  if (infoError || Number(data?.size) !== body.size) {
    throw new ExportPipelineError("No se pudo confirmar el tamaño y la disponibilidad del entregable.", true);
  }
  if (body.size) {
    const { data: link } = await bucket.createSignedUrl(remote, 60);
    if (!link?.signedUrl) throw new ExportPipelineError("No se pudo verificar la lectura del entregable.", true);
    const result = await fetch(link.signedUrl, { headers: { Range: "bytes=0-0" }, signal });
    await result.body?.cancel();
    if (!result.ok) throw new ExportPipelineError("No se pudo verificar la lectura del entregable.", true);
  }
  return body.size;
}

async function sha256File(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  await streamPipeline(createReadStream(file), hash, { signal });
  return hash.digest("hex");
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
  plan: StoredPlan,
  work: string,
  warnings: string[],
  download: (uri: string, dest: string) => Promise<void>,
  progress: (stage: string, percent: number) => Promise<void>,
  signal: AbortSignal,
): Promise<string> {
  const list: string[] = [];
  for (const [i, seg] of plan.segments.entries()) {
    let visual: SegmentVisual = { kind: "slate" };
    if (seg.visual) {
      const local = path.join(work, `scene-${i}-visual.${extFor(seg.visual.uri, seg.visual.contentType)}`);
      await download(seg.visual.uri, local);
      const category = mediaCategoryOf(seg.visual.contentType, seg.visual.uri);
      visual = category === "video" ? { kind: "video", file: local } : { kind: "image", file: local };
    }
    let audioFile: string | null = null;
    if (seg.audio) {
      audioFile = path.join(work, `scene-${i}-audio.${extFor(seg.audio.uri, seg.audio.contentType)}`);
      await download(seg.audio.uri, audioFile);
    }
    const out = path.join(work, `segment-${String(i).padStart(3, "0")}.mp4`);
    try {
      await renderSegment({ durationSec: seg.durationSec, visual, audioFile }, out);
    } catch (err) {
      signal.throwIfAborted();
      if (visual.kind === "slate" || (err instanceof MediaToolError && err.retryable)) throw err;
      warnings.push(`Escena #${seg.orderIndex}: no se pudo decodificar el visual; se usó una cortinilla.`);
      await renderSegment({ durationSec: seg.durationSec, visual: { kind: "slate" }, audioFile }, out);
    }
    await progress("assembling", 5 + Math.floor(40 * (i + 1) / plan.segments.length));
    list.push(`file '${out.replaceAll("'", "'\\''")}'`);
  }
  if (list.length === 0) throw new ExportPipelineError("El episodio no tiene escenas que ensamblar.");

  const listFile = path.join(work, "segments.txt");
  await writeFile(listFile, list.join("\n"));
  const assembled = path.join(work, "assembled.mp4");
  await concatSegments(listFile, assembled);

  const master = path.join(work, "master.mp4");
  await progress("encoding_master", 46);
  await encodeMaster(assembled, master, MASTER_16_9);
  return master;
}

export async function runExportPipeline(
  supabase: Client,
  row: Tables<"exports">,
  options: {
    signal: AbortSignal;
    tempRoot: string;
    progress: (stage: string, percent: number) => Promise<void>;
  },
): Promise<{ update: Json; failure?: string }> {
  const { progress, signal } = options;
  const { bundle, ...metadata } = asRecord(row.metadata);
  const plan = metadata.plan as unknown as StoredPlan | undefined;
  const external = metadata.external as unknown as ExternalSource | undefined;
  const base = [row.workspace_id, "exports", row.episode_id, "render-attempts", row.id, row.lease_token].join("/");
  const correlationId = `export-${row.id}-v${row.version_number}`;
  const warnings: string[] = [];
  const download = (uri: string, dest: string) => downloadToFile(supabase, row.workspace_id, uri, dest, signal);
  const work = await mkdtemp(path.join(options.tempRoot, "attempt-"));

  try {
    // 1. Master 16:9
    let master: string;
    if (row.source === "EXTERNAL") {
      if (!external?.master_uri) throw new ExportPipelineError("Falta el archivo del master externo.");
      master = path.join(work, `external.${fileExtension(external.master_uri) || "mp4"}`);
      await download(external.master_uri, master);
    } else {
      if (!plan) throw new ExportPipelineError("La exportación no tiene plan de ensamble.");
      master = await assembleInApp(plan, work, warnings, download, progress, signal);
    }

    // 2. Derivados: vertical y miniaturas (si el master es legible)
    await progress("variants", 55);
    const vertical = path.join(work, "vertical.mp4");
    const thumbnail = path.join(work, "thumbnail.jpg");
    const cover = path.join(work, "cover.png");

    let initialMasterProbe = null;
    try {
      initialMasterProbe = await probeMedia(master);
    } catch (err) {
      signal.throwIfAborted();
      if (err instanceof MediaToolError && err.retryable) throw err;
    }

    if (initialMasterProbe?.video) {
      try {
        await encodeVertical(master, vertical, VERTICAL_9_16);
      } catch (err) {
        signal.throwIfAborted();
        if (err instanceof MediaToolError && err.retryable) throw err;
        const msg = err instanceof Error ? err.message : "error desconocido";
        warnings.push(`No se pudo derivar la vertical 9:16: ${msg}`);
      }
      const frameAt = Math.min(2, Math.max(0, initialMasterProbe.durationSec / 3));
      try {
        await extractFrame(master, thumbnail, { atSec: frameAt, ...THUMBNAIL_SPECS.landscape, jpegQuality: 3 });
      } catch (err) {
        signal.throwIfAborted();
        if (err instanceof MediaToolError && err.retryable) throw err;
      }
      if (await fileExistsNonEmpty(vertical)) {
        try {
          await extractFrame(vertical, cover, { atSec: frameAt, ...THUMBNAIL_SPECS.cover });
        } catch (err) {
          signal.throwIfAborted();
          if (err instanceof MediaToolError && err.retryable) throw err;
        }
      }
    }

    // 3. Subtítulos es-MX y paquete de producción (JSON)
    const srt = path.join(work, "subtitles.srt");
    const vtt = path.join(work, "subtitles.vtt");
    if (external?.srt_uri) await download(external.srt_uri, srt);
    if (external?.vtt_uri) await download(external.vtt_uri, vtt);
    const cues = buildSubtitleCues(
      (plan?.segments ?? []).map((s) => ({ durationSec: s.durationSec, dialogue: s.dialogue })),
    );
    if (!external?.srt_uri) await writeFile(srt, toSrt(cues), "utf8");
    if (!external?.vtt_uri) await writeFile(vtt, toWebVtt(cues, SUBTITLE_LANGUAGE), "utf8");

    if (!bundle) throw new ExportPipelineError("Falta el paquete de producción.");
    const bundleFile = path.join(work, "bundle.json");
    const bundleData = asRecord(bundle);
    await writeFile(
      bundleFile,
      JSON.stringify(
        {
          ...bundleData,
          export_version: row.version_number,
          export: { ...asRecord(bundleData.export), version: row.version_number },
        },
        null,
        2,
      ),
      "utf8",
    );

    // 4. Validación audiovisual automatizada de extremo a extremo sobre artefactos finales
    await progress("validating", 75);
    const files: Record<string, string> = {
      master: `${base}/master-16x9.mp4`,
      vertical: `${base}/vertical-9x16.mp4`,
      srt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.srt`,
      vtt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.vtt`,
      thumbnail: `${base}/miniatura-1280x720.jpg`,
      cover: `${base}/portada-1080x1920.png`,
      bundle: `${base}/paquete-produccion.json`,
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
        bundle: { localPath: bundleFile, storagePath: files.bundle, contentType: "application/json", required: true },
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
      inspectors: {
        sha256File: (file) => sha256File(file, signal),
      },
    });

    const { report } = validationResult;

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

    // 5. Subir los 7 entregables generados (el informe completo se guarda en `exports.validation`)
    await progress("uploading", 85);
    const artifactsToUpload = [
      ["master", master, "video/mp4"],
      ["vertical", vertical, "video/mp4"],
      ["srt", srt, "application/x-subrip"],
      ["vtt", vtt, "text/vtt"],
      ["thumbnail", thumbnail, "image/jpeg"],
      ["cover", cover, "image/png"],
      ["bundle", bundleFile, "application/json"],
    ] as const;

    const sizes: Record<string, number> = {};
    const uploadedFiles: Record<string, string> = {};
    for (const [index, [key, local, contentType]] of artifactsToUpload.entries()) {
      signal.throwIfAborted();
      const ready = (await fileExistsNonEmpty(local)) || (key === "srt" && report.passed);
      if (!ready && !report.passed) continue;
      sizes[key] = await uploadFile(supabase, local, files[key], contentType, signal);
      uploadedFiles[key] = files[key];
      await progress("uploading", 86 + index * 2);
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
      artifact_bytes: sizes,
      artifacts: report.artifacts,
      observability: report.observability,
      warnings: report.warnings,
    };

    const update = {
      master_uri: uploadedFiles.master ?? null,
      bundle_uri: uploadedFiles.bundle ?? null,
      checksum_sha256: validationResult.masterSha256,
      duration_sec: validationResult.masterProbe
        ? Math.round(validationResult.masterProbe.durationSec)
        : row.duration_sec,
      technical_metadata: technical as unknown as Json,
      validation: report as unknown as Json,
      metadata: { ...metadata, files: uploadedFiles } as unknown as Json,
    };

    return {
      update,
      failure: report.passed
        ? undefined
        : (
            "No pasó la validación automática: " +
            (report.blocking_failures.join(" · ") || "requisitos obligatorios incumplidos")
          ).slice(0, 2000),
    };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {
      console.warn(JSON.stringify({ event: "export_temp_cleanup_failed", exportId: row.id }));
    });
  }
}
