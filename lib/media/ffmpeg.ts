import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import {
  parseFfprobeJson,
  parseLoudnormOutput,
  parseMediaToolVersion,
  parseSilenceDetectOutput,
  type DecodeIntegrityResult,
  type ImageProbe,
  type LoudnessMeasure,
  type MediaProbe,
  type SilenceAnalysis,
} from "@/lib/media/validation";
import { STANDARD_AUDIO, type ExportPresetDefinition } from "@/lib/export/presets";

/**
 * Envoltorio de FFmpeg/ffprobe (WP-4.3). Usa los binarios del sistema o los
 * indicados en FFMPEG_PATH / FFPROBE_PATH.
 */

export const mediaAbortSignal = new AsyncLocalStorage<AbortSignal>();

export class MediaToolError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "MediaToolError";
  }
}

export function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

export function ffprobePath(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

interface RunResult {
  stdout: string;
  stderr: string;
}

function run(bin: string, args: string[], timeoutMs: number): Promise<RunResult> {
  const signal = mediaAbortSignal.getStore();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const stop = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    };
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    child.on("error", (err) => {
      cleanup();
      reject(
        new MediaToolError(
          `No se pudo ejecutar ${bin} (${err.message}). Instala FFmpeg o define FFMPEG_PATH/FFPROBE_PATH.`,
          "",
        ),
      );
    });
    child.on("close", (code) => {
      cleanup();
      if (signal?.aborted) reject(signal.reason);
      else if (timedOut) reject(new MediaToolError("FFmpeg superó el tiempo máximo de la etapa.", stderr.slice(-4000), true));
      else if (code === 0) resolve({ stdout, stderr });
      else reject(new MediaToolError(`${bin} terminó con código ${code}`, stderr.slice(-4000)));
    });
  });
}

export async function runFfmpeg(args: string[], timeoutMs = 240_000): Promise<RunResult> {
  return run(ffmpegPath(), ["-hide_banner", "-nostdin", "-y", ...args], timeoutMs);
}

export interface MediaToolVersions {
  ffmpegVersion: string | null;
  ffprobeVersion: string | null;
  ffmpegBanner: string | null;
  ffprobeBanner: string | null;
}

let cachedVersions: { key: string; value: MediaToolVersions } | null = null;

/** Consulta y cachea las versiones de FFmpeg/ffprobe para observabilidad (sin exponer rutas ni secretos). */
export async function getMediaToolVersions(): Promise<MediaToolVersions> {
  const key = `${ffmpegPath()}|${ffprobePath()}`;
  if (cachedVersions?.key === key) return cachedVersions.value;

  const [ffRes, fpRes] = await Promise.all([
    run(ffmpegPath(), ["-version"], 15_000).catch((err) => {
      mediaAbortSignal.getStore()?.throwIfAborted();
      if (err instanceof MediaToolError && err.retryable) throw err;
      return null;
    }),
    run(ffprobePath(), ["-version"], 15_000).catch((err) => {
      mediaAbortSignal.getStore()?.throwIfAborted();
      if (err instanceof MediaToolError && err.retryable) throw err;
      return null;
    }),
  ]);
  const ff = ffRes ? parseMediaToolVersion(ffRes.stdout) : { version: null, banner: null };
  const fp = fpRes ? parseMediaToolVersion(fpRes.stdout) : { version: null, banner: null };

  const value: MediaToolVersions = {
    ffmpegVersion: ff.version,
    ffprobeVersion: fp.version,
    ffmpegBanner: ff.banner,
    ffprobeBanner: fp.banner,
  };
  cachedVersions = { key, value };
  return value;
}

export async function probeMedia(file: string): Promise<MediaProbe> {
  const { stdout } = await run(
    ffprobePath(),
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
    60_000,
  );
  return parseFfprobeJson(JSON.parse(stdout));
}

/** Inspecciona una imagen entregable (miniatura/portada) con ffprobe. */
export async function probeImage(file: string): Promise<ImageProbe> {
  const [info, { stdout }] = await Promise.all([
    stat(file),
    run(
      ffprobePath(),
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
      30_000,
    ),
  ]);
  const data = JSON.parse(stdout) as {
    format?: { format_name?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
  };
  const stream = (data.streams ?? []).find((s) => s.codec_type === "video");
  if (!stream || !stream.width || !stream.height) {
    throw new MediaToolError("La imagen no contiene un stream visual legible.", stdout.slice(0, 500));
  }
  const codec = stream.codec_name ? String(stream.codec_name) : null;
  const formatName = String(data.format?.format_name ?? codec ?? "").toLowerCase();
  const normalizedFormat =
    codec === "mjpeg" || formatName.includes("jpeg") || formatName.includes("mjpeg")
      ? "jpg"
      : codec === "png" || formatName.includes("png")
        ? "png"
        : formatName || "unknown";
  return {
    format: normalizedFormat,
    codec,
    width: Number(stream.width),
    height: Number(stream.height),
    sizeBytes: info.size,
  };
}

/** Decodifica el archivo completo a null con `-v error -xerror` para detectar corrupción o truncamiento. */
export async function verifyMediaDecode(file: string, timeoutMs = 180_000): Promise<DecodeIntegrityResult> {
  try {
    const { stderr } = await runFfmpeg(
      ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"],
      timeoutMs,
    );
    const errors = stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return {
      ok: errors.length === 0,
      errorCount: errors.length,
      errors: errors.slice(0, 10),
    };
  } catch (err) {
    mediaAbortSignal.getStore()?.throwIfAborted();
    if (err instanceof MediaToolError && err.retryable) throw err;
    const rawStderr = err instanceof MediaToolError ? err.stderr : "";
    const lines = rawStderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const message = err instanceof Error ? err.message : "Error de decodificación";
    return {
      ok: false,
      errorCount: Math.max(1, lines.length),
      errors: lines.length > 0 ? lines.slice(0, 10) : [message],
    };
  }
}

/** Detecta tramos de silencio prolongado usando `silencedetect`. */
export async function detectAudioSilence(
  file: string,
  totalDurationSec: number,
  options: { noiseDb?: number; minDurationSec?: number } = {},
): Promise<SilenceAnalysis | null> {
  const noiseDb = options.noiseDb ?? -50;
  const minDurationSec = options.minDurationSec ?? 2.0;
  try {
    const { stderr } = await runFfmpeg(
      ["-i", file, "-vn", "-af", `silencedetect=n=${noiseDb}dB:d=${minDurationSec}`, "-f", "null", "-"],
      180_000,
    );
    return parseSilenceDetectOutput(stderr, totalDurationSec, { noiseDb, minDurationSec });
  } catch (error) {
    mediaAbortSignal.getStore()?.throwIfAborted();
    if (error instanceof MediaToolError && error.retryable) throw error;
    return null;
  }
}

/** Mide sonoridad integrada y pico verdadero (EBU R128) con `loudnorm`. */
export async function measureLoudness(file: string): Promise<LoudnessMeasure | null> {
  try {
    const { stderr } = await runFfmpeg(
      ["-i", file, "-vn", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
      180_000,
    );
    return parseLoudnormOutput(stderr);
  } catch (error) {
    mediaAbortSignal.getStore()?.throwIfAborted();
    if (error instanceof MediaToolError && error.retryable) throw error;
    return null;
  }
}

// ---------------------------------------------------------------------------
// Ensamble
// ---------------------------------------------------------------------------

export type SegmentVisual =
  | { kind: "video"; file: string }
  | { kind: "image"; file: string }
  | { kind: "slate" };

export interface SegmentInput {
  durationSec: number;
  visual: SegmentVisual;
  audioFile: string | null;
}

const SEGMENT_W = 1920;
const SEGMENT_H = 1080;
const FPS = 30;

function fitFilter(w: number, h: number): string {
  return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x0b0b12,setsar=1,fps=${FPS},format=yuv420p`;
}

/**
 * Renderiza una escena a un segmento intermedio uniforme (1080p30, AAC 48 kHz
 * estéreo) para concatenarlo después sin recodificar.
 */
export async function renderSegment(segment: SegmentInput, output: string): Promise<void> {
  const dur = Math.max(0.5, segment.durationSec).toFixed(3);
  const args: string[] = [];

  if (segment.visual.kind === "video") {
    args.push("-i", segment.visual.file);
  } else if (segment.visual.kind === "image") {
    args.push("-loop", "1", "-framerate", String(FPS), "-i", segment.visual.file);
  } else {
    args.push("-f", "lavfi", "-i", `color=c=0x1e1b4b:s=${SEGMENT_W}x${SEGMENT_H}:r=${FPS}`);
  }

  if (segment.audioFile) args.push("-i", segment.audioFile);
  else args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");

  const videoChain =
    segment.visual.kind === "video"
      ? `${fitFilter(SEGMENT_W, SEGMENT_H)},tpad=stop_mode=clone:stop_duration=${dur}`
      : fitFilter(SEGMENT_W, SEGMENT_H);

  args.push(
    "-filter_complex",
    `[0:v]${videoChain},trim=duration=${dur},setpts=PTS-STARTPTS[v];` +
      `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${dur},asetpts=PTS-STARTPTS[a]`,
    "-map", "[v]",
    "-map", "[a]",
    "-t", dur,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-ac", "2",
    output,
  );
  await runFfmpeg(args);
}

/** Concatena segmentos uniformes con el demuxer concat. */
export async function concatSegments(listFile: string, output: string): Promise<void> {
  await runFfmpeg(["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", output]);
}

function videoEncodeArgs(preset: ExportPresetDefinition): string[] {
  const v = preset.video!;
  return [
    "-c:v", "libx264", "-preset", "medium", "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-r", String(v.fps), "-fps_mode", "cfr",
    "-b:v", `${v.targetKbps}k`, "-maxrate", `${v.maxKbps}k`, "-bufsize", `${v.maxKbps * 2}k`,
    "-g", String(v.fps * 2),
  ];
}

function audioEncodeArgs(): string[] {
  return ["-c:a", "aac", "-b:a", `${STANDARD_AUDIO.bitrateKbps}k`, "-ar", "48000", "-ac", "2"];
}

/** Filtro loudnorm de segunda pasada con lo medido en la primera. */
export function loudnormFilter(measured: LoudnessMeasure | null): string {
  const base = `loudnorm=I=${STANDARD_AUDIO.loudnessLufs}:TP=-1.5:LRA=11`;
  if (!measured || !Number.isFinite(measured.integratedLufs) || measured.integratedLufs < -70) {
    return base;
  }
  return `${base}:measured_I=${measured.integratedLufs}:measured_TP=${measured.truePeakDbtp}:measured_LRA=${measured.lra ?? 7}:linear=true`;
}

/**
 * Master 16:9 final: recodifica al bitrate de entrega y normaliza la
 * sonoridad a −14 LUFS en dos pasadas.
 */
export async function encodeMaster(
  input: string,
  output: string,
  preset: ExportPresetDefinition,
): Promise<void> {
  const measured = await measureLoudness(input);
  await runFfmpeg([
    "-i", input,
    "-vf", fitFilter(preset.video!.width, preset.video!.height),
    "-af", `${loudnormFilter(measured)},aresample=48000`,
    ...videoEncodeArgs(preset),
    ...audioEncodeArgs(),
    "-movflags", "+faststart",
    output,
  ], 600_000);
}

/**
 * Vertical 9:16 a partir del master: el cuadro 16:9 centrado sobre un fondo
 * desenfocado del mismo plano, dejando libres las zonas seguras.
 */
export async function encodeVertical(
  master: string,
  output: string,
  preset: ExportPresetDefinition,
): Promise<void> {
  const v = preset.video!;
  const filter =
    `[0:v]split=2[bg][fg];` +
    `[bg]scale=${v.width}:${v.height}:force_original_aspect_ratio=increase,crop=${v.width}:${v.height},boxblur=24:2,eq=brightness=-0.08[bgb];` +
    `[fg]scale=${v.width}:-2[fgs];` +
    `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=${v.fps},format=yuv420p[v]`;
  await runFfmpeg([
    "-i", master,
    "-filter_complex", filter,
    "-map", "[v]", "-map", "0:a?",
    ...(v.maxDurationSec ? ["-t", String(v.maxDurationSec)] : []),
    ...videoEncodeArgs(preset),
    ...audioEncodeArgs(),
    "-movflags", "+faststart",
    output,
  ], 600_000);
}

export async function extractFrame(
  input: string,
  output: string,
  options: { atSec: number; width: number; height: number; jpegQuality?: number },
): Promise<void> {
  await runFfmpeg([
    "-ss", options.atSec.toFixed(2),
    "-i", input,
    "-frames:v", "1",
    "-vf", `scale=${options.width}:${options.height}:force_original_aspect_ratio=decrease,pad=${options.width}:${options.height}:(ow-iw)/2:(oh-ih)/2`,
    ...(options.jpegQuality ? ["-q:v", String(options.jpegQuality)] : []),
    output,
  ], 60_000);
}
