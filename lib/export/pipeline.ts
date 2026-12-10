import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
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
  measureLoudness,
  probeMedia,
  renderSegment,
  type SegmentVisual,
} from "@/lib/media/ffmpeg";
import { buildSubtitleCues, toSrt, toWebVtt } from "@/lib/media/subtitles";
import { validateMedia, type ValidationCheck } from "@/lib/media/validation";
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
 * checksum SHA-256 y valida todo con ffprobe antes de dejarlo en VALIDATING.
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

async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  await streamPipeline(createReadStream(file), hash);
  return hash.digest("hex");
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
      metadata: { episode_id: row.episode_id, version_number: row.version_number, reason: reason.slice(0, 500) },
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

    // 2. Derivados: vertical, miniaturas
    const vertical = path.join(work, "vertical.mp4");
    await encodeVertical(master, vertical, VERTICAL_9_16);
    const masterProbe = await probeMedia(master);
    const thumbnail = path.join(work, "thumbnail.jpg");
    const cover = path.join(work, "cover.png");
    const frameAt = Math.min(2, Math.max(0, masterProbe.durationSec / 3));
    await extractFrame(master, thumbnail, { atSec: frameAt, ...THUMBNAIL_SPECS.landscape, jpegQuality: 3 });
    await extractFrame(vertical, cover, { atSec: frameAt, ...THUMBNAIL_SPECS.cover });

    // 3. Subtítulos es-MX: los del master externo si vinieron, si no del diálogo
    const srt = path.join(work, "subtitles.srt");
    const vtt = path.join(work, "subtitles.vtt");
    if (external?.srt_uri) await downloadToFile(supabase, external.srt_uri, srt);
    if (external?.vtt_uri) await downloadToFile(supabase, external.vtt_uri, vtt);
    const cues = buildSubtitleCues(
      (plan?.segments ?? []).map((s) => ({ durationSec: s.durationSec, dialogue: s.dialogue })),
    );
    if (!external?.srt_uri) await writeFile(srt, toSrt(cues));
    if (!external?.vtt_uri) await writeFile(vtt, toWebVtt(cues, SUBTITLE_LANGUAGE));

    // 4. Validación técnica (ffprobe + sonoridad) y checksum
    const [masterLoudness, verticalProbe] = await Promise.all([measureLoudness(master), probeMedia(vertical)]);
    const verticalLoudness = await measureLoudness(vertical);
    const target = plan?.target_duration_sec ?? null;
    const masterReport = validateMedia(masterProbe, masterLoudness, MASTER_16_9, { targetDurationSec: target });
    const verticalReport = validateMedia(verticalProbe, verticalLoudness, VERTICAL_9_16);
    const thumbSize = (await stat(thumbnail)).size;
    const deliverables: ValidationCheck[] = [
      {
        id: "thumbnail",
        label: "Miniatura 1280×720 JPG < 2 MB",
        passed: thumbSize < THUMBNAIL_SPECS.landscape.maxBytes,
        detail: `${Math.round(thumbSize / 1024)} KB`,
      },
      {
        id: "subtitles",
        label: "Subtítulos SRT y WebVTT (es-MX)",
        passed: (await stat(srt)).size > 0 && (await stat(vtt)).size > 0,
        detail: external?.srt_uri || external?.vtt_uri ? "provistos con el master externo" : `${cues.length} subtítulo(s) desde el diálogo`,
      },
    ];
    const checksum = await sha256File(master);
    const checklist = plan?.checklist ?? { passed: true, checks: [] };
    const passed =
      masterReport.passed &&
      verticalReport.passed &&
      deliverables.every((d) => d.passed) &&
      checklist.passed;

    // 5. Guardar entregables
    const files = {
      master: `${base}/master-16x9.mp4`,
      vertical: `${base}/vertical-9x16.mp4`,
      srt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.srt`,
      vtt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.vtt`,
      thumbnail: `${base}/miniatura-1280x720.jpg`,
      cover: `${base}/portada-1080x1920.png`,
      ...(row.bundle_uri ? { bundle: row.bundle_uri } : {}),
    };
    await uploadFile(supabase, master, files.master, "video/mp4");
    await uploadFile(supabase, vertical, files.vertical, "video/mp4");
    await uploadFile(supabase, srt, files.srt, "application/x-subrip");
    await uploadFile(supabase, vtt, files.vtt, "text/vtt");
    await uploadFile(supabase, thumbnail, files.thumbnail, "image/jpeg");
    await uploadFile(supabase, cover, files.cover, "image/png");

    const technical = {
      master: { ...masterProbe, loudness: masterLoudness },
      vertical: { ...verticalProbe, loudness: verticalLoudness },
      thumbnail_bytes: thumbSize,
      warnings,
    };
    const validation = {
      passed,
      checked_at: new Date().toISOString(),
      master: masterReport,
      vertical: verticalReport,
      deliverables,
      checklist,
    };
    const failedLabels = [
      ...masterReport.checks.filter((c) => !c.passed).map((c) => `master: ${c.label} (${c.detail})`),
      ...verticalReport.checks.filter((c) => !c.passed).map((c) => `vertical: ${c.label} (${c.detail})`),
      ...deliverables.filter((c) => !c.passed).map((c) => `${c.label} (${c.detail})`),
      ...checklist.checks.filter((c) => !c.passed).map((c) => `${c.label} (${c.detail})`),
    ];

    const update = {
      master_uri: files.master,
      checksum_sha256: checksum,
      duration_sec: Math.round(masterProbe.durationSec),
      technical_metadata: technical as unknown as Json,
      validation: validation as unknown as Json,
      metadata: { ...metadata, files } as unknown as Json,
    };

    if (!passed) {
      await fail(`No pasó la validación automática: ${failedLabels.join("; ")}`, update);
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
        source: row.source,
        duration_sec: Math.round(masterProbe.durationSec),
        checksum_sha256: checksum,
        loudness_lufs: masterLoudness?.integratedLufs ?? null,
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
