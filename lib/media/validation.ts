import { DURATION_TOLERANCE, type ExportPresetDefinition } from "@/lib/export/presets";

/**
 * Validación técnica de un archivo de video contra un preset (PD-05, WP-4.3).
 * Puro: recibe lo que reportan ffprobe y el medidor de sonoridad.
 */

export interface MediaProbe {
  formatName: string;
  durationSec: number;
  sizeBytes: number;
  bitRateKbps: number | null;
  video: {
    codec: string;
    profile: string | null;
    width: number;
    height: number;
    pixFmt: string | null;
    fps: number | null;
    avgFps: number | null;
    bitRateKbps: number | null;
  } | null;
  audio: {
    codec: string;
    sampleRate: number;
    channels: number;
    bitRateKbps: number | null;
  } | null;
}

export interface LoudnessMeasure {
  integratedLufs: number;
  truePeakDbtp: number;
  lra: number | null;
}

export interface ValidationCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ValidationReport {
  passed: boolean;
  checks: ValidationCheck[];
}

function check(id: string, label: string, passed: boolean, detail: string): ValidationCheck {
  return { id, label, passed, detail };
}

export function parseFrameRate(value: string | null | undefined): number | null {
  if (!value) return null;
  const [num, den] = value.split("/").map(Number);
  if (!Number.isFinite(num)) return null;
  if (den === undefined) return num;
  if (!Number.isFinite(den) || den === 0) return null;
  return num / den;
}

export function validateMedia(
  probe: MediaProbe,
  loudness: LoudnessMeasure | null,
  preset: ExportPresetDefinition,
  options: { targetDurationSec?: number | null } = {},
): ValidationReport {
  const checks: ValidationCheck[] = [];
  const v = preset.video;
  const a = preset.audio;

  const container = probe.formatName.toLowerCase();
  checks.push(
    check("container", "Contenedor MP4", container.includes("mp4") || container.includes("mov"), probe.formatName || "desconocido"),
  );

  if (v) {
    const video = probe.video;
    if (!video) {
      checks.push(check("video", "Pista de video", false, "el archivo no tiene video"));
    } else {
      checks.push(check("video_codec", "Video H.264", video.codec === "h264", video.codec));
      checks.push(
        check(
          "video_profile",
          "Perfil High",
          (video.profile ?? "").toLowerCase() === "high",
          video.profile ?? "sin perfil",
        ),
      );
      checks.push(
        check(
          "resolution",
          `Resolución ${v.width}×${v.height}`,
          video.width === v.width && video.height === v.height,
          `${video.width}×${video.height}`,
        ),
      );
      const fpsOk =
        video.fps !== null &&
        Math.abs(video.fps - v.fps) < 0.01 &&
        (video.avgFps === null || Math.abs(video.avgFps - v.fps) < 0.05);
      checks.push(
        check(
          "fps",
          `${v.fps} fps constantes`,
          fpsOk,
          `${video.fps?.toFixed(2) ?? "?"} fps (promedio ${video.avgFps?.toFixed(2) ?? "?"})`,
        ),
      );
      checks.push(check("pix_fmt", "Color yuv420p", video.pixFmt === v.pixFmt, video.pixFmt ?? "desconocido"));
      const kbps = video.bitRateKbps ?? probe.bitRateKbps;
      checks.push(
        check(
          "video_bitrate",
          `Bitrate de video ≤ ${v.maxKbps / 1000} Mbps`,
          kbps === null || kbps <= v.maxKbps * 1.05,
          kbps === null ? "no reportado" : `${(kbps / 1000).toFixed(1)} Mbps`,
        ),
      );
      if (v.maxDurationSec) {
        checks.push(
          check(
            "max_duration",
            `Duración ≤ ${v.maxDurationSec} s`,
            probe.durationSec <= v.maxDurationSec + 0.5,
            `${probe.durationSec.toFixed(1)} s`,
          ),
        );
      }
    }
  }

  if (a) {
    const audio = probe.audio;
    if (!audio) {
      checks.push(check("audio", "Pista de audio", false, "el archivo no tiene audio"));
    } else {
      checks.push(check("audio_codec", "Audio AAC", audio.codec === "aac", audio.codec));
      checks.push(
        check("sample_rate", "48 kHz", audio.sampleRate === a.sampleRate, `${audio.sampleRate} Hz`),
      );
      checks.push(check("channels", "Estéreo", audio.channels === a.channels, `${audio.channels} canal(es)`));
    }
    if (!loudness) {
      checks.push(check("loudness", `Sonoridad ${a.loudnessLufs} LUFS`, false, "no se pudo medir"));
    } else {
      const silent = !Number.isFinite(loudness.integratedLufs) || loudness.integratedLufs < -70;
      checks.push(
        check(
          "loudness",
          `Sonoridad ${a.loudnessLufs} LUFS (±${a.loudnessToleranceLu})`,
          !silent && Math.abs(loudness.integratedLufs - a.loudnessLufs) <= a.loudnessToleranceLu,
          silent ? "audio en silencio" : `${loudness.integratedLufs.toFixed(1)} LUFS`,
        ),
      );
      checks.push(
        check(
          "true_peak",
          `Pico verdadero ≤ ${a.truePeakDbtp} dBTP`,
          !silent && loudness.truePeakDbtp <= a.truePeakDbtp + 0.1,
          silent ? "audio en silencio" : `${loudness.truePeakDbtp.toFixed(1)} dBTP`,
        ),
      );
    }
  }

  const target = options.targetDurationSec ?? null;
  if (target && target > 0) {
    const diff = Math.abs(probe.durationSec - target) / target;
    checks.push(
      check(
        "target_duration",
        `Duración objetivo ${target} s (±${Math.round(DURATION_TOLERANCE * 100)} %)`,
        diff <= DURATION_TOLERANCE,
        `${probe.durationSec.toFixed(1)} s`,
      ),
    );
  }

  return { passed: checks.every((c) => c.passed), checks };
}

/** Convierte la salida JSON de `ffprobe -show_format -show_streams`. */
export function parseFfprobeJson(raw: unknown): MediaProbe {
  const data = (raw ?? {}) as {
    format?: Record<string, string | undefined>;
    streams?: Array<Record<string, string | number | undefined>>;
  };
  const format = data.format ?? {};
  const streams = data.streams ?? [];
  // Se ignoran portadas incrustadas (mjpeg/png) que ffprobe reporta como video.
  const vs =
    streams.find((s) => s.codec_type === "video" && !["mjpeg", "png"].includes(String(s.codec_name))) ??
    streams.find((s) => s.codec_type === "video");
  const as = streams.find((s) => s.codec_type === "audio");
  const kbps = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n / 1000) : null;
  };
  return {
    formatName: String(format.format_name ?? ""),
    durationSec: Number(format.duration ?? 0) || 0,
    sizeBytes: Number(format.size ?? 0) || 0,
    bitRateKbps: kbps(format.bit_rate),
    video: vs
      ? {
          codec: String(vs.codec_name ?? ""),
          profile: vs.profile ? String(vs.profile) : null,
          width: Number(vs.width ?? 0),
          height: Number(vs.height ?? 0),
          pixFmt: vs.pix_fmt ? String(vs.pix_fmt) : null,
          fps: parseFrameRate(vs.r_frame_rate as string | undefined),
          avgFps: parseFrameRate(vs.avg_frame_rate as string | undefined),
          bitRateKbps: kbps(vs.bit_rate),
        }
      : null,
    audio: as
      ? {
          codec: String(as.codec_name ?? ""),
          sampleRate: Number(as.sample_rate ?? 0),
          channels: Number(as.channels ?? 0),
          bitRateKbps: kbps(as.bit_rate),
        }
      : null,
  };
}

/** Extrae el bloque JSON que imprime el filtro `loudnorm` en stderr. */
export function parseLoudnormOutput(stderr: string): LoudnessMeasure | null {
  const start = stderr.lastIndexOf("{");
  const end = stderr.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    const json = JSON.parse(stderr.slice(start, end + 1)) as Record<string, string>;
    const integrated = Number(json.input_i);
    const peak = Number(json.input_tp);
    if (!Number.isFinite(integrated) && json.input_i !== "-inf") return null;
    return {
      integratedLufs: json.input_i === "-inf" ? Number.NEGATIVE_INFINITY : integrated,
      truePeakDbtp: json.input_tp === "-inf" ? Number.NEGATIVE_INFINITY : peak,
      lra: Number.isFinite(Number(json.input_lra)) ? Number(json.input_lra) : null,
    };
  } catch {
    return null;
  }
}
