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
  measureLoudness,
  probeMedia,
  renderSegment,
  type SegmentVisual,
} from "@/lib/media/ffmpeg";
import { buildSubtitleCues, toSrt, toWebVtt } from "@/lib/media/subtitles";
import { validateMedia, type ValidationCheck } from "@/lib/media/validation";
import type { Database, Json, Tables } from "@/types/database";

/**
 * Renderiza y valida los entregables del intento reclamado por el worker.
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

    // 2. Derivados: vertical, miniaturas
    await progress("variants", 55);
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
    if (external?.srt_uri) await download(external.srt_uri, srt);
    if (external?.vtt_uri) await download(external.vtt_uri, vtt);
    const cues = buildSubtitleCues(
      (plan?.segments ?? []).map((s) => ({ durationSec: s.durationSec, dialogue: s.dialogue })),
    );
    if (!external?.srt_uri) await writeFile(srt, toSrt(cues));
    if (!external?.vtt_uri) await writeFile(vtt, toWebVtt(cues, SUBTITLE_LANGUAGE));

    // 4. Validación técnica (ffprobe + sonoridad) y checksum
    await progress("validating", 75);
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
    const checksum = await sha256File(master, signal);
    const checklist = plan?.checklist ?? { passed: true, checks: [] };
    const passed =
      masterReport.passed &&
      verticalReport.passed &&
      deliverables.every((d) => d.passed) &&
      checklist.passed;

    // 5. Guardar entregables
    await progress("uploading", 85);
    const files = {
      master: `${base}/master-16x9.mp4`,
      vertical: `${base}/vertical-9x16.mp4`,
      srt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.srt`,
      vtt: `${base}/subtitulos.${SUBTITLE_LANGUAGE}.vtt`,
      thumbnail: `${base}/miniatura-1280x720.jpg`,
      cover: `${base}/portada-1080x1920.png`,
      bundle: base + "/paquete-produccion.json",
    };
    if (!bundle) throw new ExportPipelineError("Falta el paquete de producción.");
    const bundleFile = path.join(work, "bundle.json");
    const bundleData = asRecord(bundle);
    await writeFile(bundleFile, JSON.stringify({
      ...bundleData,
      export_version: row.version_number,
      export: { ...asRecord(bundleData.export), version: row.version_number },
    }, null, 2));
    const artifacts = [
      ["master", master, "video/mp4"],
      ["vertical", vertical, "video/mp4"],
      ["srt", srt, "application/x-subrip"],
      ["vtt", vtt, "text/vtt"],
      ["thumbnail", thumbnail, "image/jpeg"],
      ["cover", cover, "image/png"],
      ["bundle", bundleFile, "application/json"],
    ] as const;
    const sizes: Record<string, number> = {};
    for (const [index, [key, local, contentType]] of artifacts.entries()) {
      signal.throwIfAborted();
      sizes[key] = await uploadFile(supabase, local, files[key], contentType, signal);
      await progress("uploading", 86 + index * 2);
    }

    const technical = {
      master: { ...masterProbe, loudness: masterLoudness },
      vertical: { ...verticalProbe, loudness: verticalLoudness },
      thumbnail_bytes: thumbSize,
      artifact_bytes: sizes,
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
      bundle_uri: files.bundle,
      checksum_sha256: checksum,
      duration_sec: Math.round(masterProbe.durationSec),
      technical_metadata: technical as unknown as Json,
      validation: validation as unknown as Json,
      metadata: { ...metadata, files } as unknown as Json,
    };

    return {
      update,
      failure: passed ? undefined : ("No pasó la validación automática: " + failedLabels.join(" · ")).slice(0, 2000),
    };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {
      console.warn(JSON.stringify({ event: "export_temp_cleanup_failed", exportId: row.id }));
    });
  }
}
