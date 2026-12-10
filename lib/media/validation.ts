import { getPresetOutputContract } from "@/lib/export/contracts";
import type { ExportPresetDefinition } from "@/lib/export/presets";
import {
  NON_DOWNGRADABLE_CHECK_IDS,
  resolveValidationPolicy,
  resolveValidationThresholds,
  type ValidationPolicy,
  type ValidationThresholds,
} from "@/lib/media/validation-config";

/**
 * Validación técnica de un archivo audiovisual contra un contrato de preset (PD-05).
 * Puro: recibe lo que reportan ffprobe, el medidor de sonoridad, el detector
 * de silencio y la verificación de decodificación.
 */

export type ValidationCategory =
  | "container"
  | "video"
  | "audio"
  | "sync"
  | "subtitles"
  | "deliverables"
  | "integrity"
  | "checklist";

export type ValidationSeverity = "error" | "warning" | "info";

export interface MediaProbe {
  formatName: string;
  formatLongName?: string | null;
  durationSec: number;
  sizeBytes: number;
  bitRateKbps: number | null;
  nbStreams?: number;
  startTimeSec?: number | null;
  video: {
    codec: string;
    profile: string | null;
    width: number;
    height: number;
    pixFmt: string | null;
    fps: number | null;
    avgFps: number | null;
    bitRateKbps: number | null;
    durationSec?: number | null;
    startTimeSec?: number | null;
    displayAspectRatio?: string | null;
    sampleAspectRatio?: string | null;
    rotationDeg?: number | null;
    nbFrames?: number | null;
  } | null;
  audio: {
    codec: string;
    sampleRate: number;
    channels: number;
    bitRateKbps: number | null;
    durationSec?: number | null;
    startTimeSec?: number | null;
    channelLayout?: string | null;
  } | null;
  subtitleStreams?: Array<{ codec: string; language: string | null }>;
  otherStreamCount?: number;
}

export interface LoudnessMeasure {
  integratedLufs: number;
  truePeakDbtp: number;
  lra: number | null;
}

export interface DecodeIntegrityResult {
  ok: boolean;
  errorCount: number;
  errors: string[];
}

export interface SilenceSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface SilenceAnalysis {
  segments: SilenceSegment[];
  totalSilenceSec: number;
  maxSilenceSec: number;
  silenceRatio: number;
  noiseDb: number;
  minDurationSec: number;
}

export interface ImageProbe {
  format: string;
  codec: string | null;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ValidationCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
  category?: ValidationCategory;
  severity?: ValidationSeverity;
  blocking?: boolean;
  expected?: string;
  observed?: string;
  remediation?: string;
}

export interface ValidationReport {
  passed: boolean;
  checks: ValidationCheck[];
  warningsCount?: number;
  errorsCount?: number;
  blockingErrorsCount?: number;
  presetId?: string;
  contractVersion?: string;
}

export interface ValidateMediaOptions {
  targetDurationSec?: number | null;
  plannedDurationSec?: number | null;
  masterDurationSec?: number | null;
  decodeCheck?: DecodeIntegrityResult | null;
  silenceAnalysis?: SilenceAnalysis | null;
  thresholds?: Partial<ValidationThresholds>;
  policy?: Partial<ValidationPolicy>;
}

export function buildCheck(params: {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
  category: ValidationCategory;
  severity?: ValidationSeverity;
  blocking?: boolean;
  expected?: string;
  observed?: string;
  remediation?: string;
}): ValidationCheck {
  const severity: ValidationSeverity = params.passed
    ? "info"
    : params.severity ?? "error";
  const blocking = params.passed
    ? false
    : params.blocking ?? severity === "error";
  return {
    id: params.id,
    label: params.label,
    passed: params.passed,
    detail: params.detail,
    category: params.category,
    severity,
    blocking,
    ...(params.expected !== undefined ? { expected: params.expected } : {}),
    ...(params.observed !== undefined ? { observed: params.observed } : {}),
    ...(params.remediation && !params.passed ? { remediation: params.remediation } : {}),
  };
}

/**
 * Aplica la política de bloqueo configurable sobre una lista de checks.
 * Las verificaciones de integridad/contenedor/decodificación no pueden
 * degradarse a no bloqueantes.
 */
export function applyBlockingPolicy(
  checks: ValidationCheck[],
  policy: ValidationPolicy,
): ValidationCheck[] {
  const promote = new Set(policy.blockingWarningIds);
  const downgrade = new Set(policy.nonBlockingCheckIds);

  return checks.map((c) => {
    if (c.passed) {
      return { ...c, severity: c.severity ?? "info", blocking: false };
    }
    let severity: ValidationSeverity = c.severity ?? "error";
    let blocking = c.blocking ?? severity === "error";

    if (severity === "warning" && (policy.treatWarningsAsBlocking || promote.has(c.id))) {
      severity = "error";
      blocking = true;
    } else if (
      severity === "error" &&
      downgrade.has(c.id) &&
      !NON_DOWNGRADABLE_CHECK_IDS.has(c.id)
    ) {
      severity = "warning";
      blocking = false;
    }

    return { ...c, severity, blocking };
  });
}

export function summarizeChecks(checks: ValidationCheck[]): {
  passed: boolean;
  total: number;
  passedCount: number;
  warningsCount: number;
  errorsCount: number;
  blockingErrorsCount: number;
} {
  let passedCount = 0;
  let warningsCount = 0;
  let errorsCount = 0;
  let blockingErrorsCount = 0;

  for (const c of checks) {
    if (c.passed) {
      passedCount += 1;
      continue;
    }
    const isBlocking = c.blocking ?? (c.severity ?? "error") === "error";
    if (c.severity === "warning" && !isBlocking) {
      warningsCount += 1;
    } else {
      errorsCount += 1;
      if (isBlocking) blockingErrorsCount += 1;
    }
  }

  return {
    passed: blockingErrorsCount === 0,
    total: checks.length,
    passedCount,
    warningsCount,
    errorsCount,
    blockingErrorsCount,
  };
}

export function parseFrameRate(value: string | null | undefined): number | null {
  if (!value) return null;
  const [num, den] = value.split("/").map(Number);
  if (!Number.isFinite(num)) return null;
  if (den === undefined) return num;
  if (!Number.isFinite(den) || den === 0) return null;
  return num / den;
}

export function parseAspectRatio(value: string | null | undefined): number | null {
  if (!value) return null;
  const parts = value.split(":").map(Number);
  if (parts.length !== 2) return null;
  const [w, h] = parts;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return w / h;
}

function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function validateMedia(
  probe: MediaProbe,
  loudness: LoudnessMeasure | null,
  preset: ExportPresetDefinition,
  options: ValidateMediaOptions = {},
): ValidationReport {
  const contract = getPresetOutputContract(preset.id);
  const thresholds = resolveValidationThresholds(options.thresholds);
  const policy = resolveValidationPolicy(options.policy);
  const rawChecks: ValidationCheck[] = [];
  const v = preset.video;
  const a = preset.audio;

  // 1. Integridad básica y contenedor
  rawChecks.push(
    buildCheck({
      id: "file_non_empty",
      label: "Archivo no vacío y duración válida",
      passed: probe.sizeBytes > 0 && probe.durationSec > 0,
      detail: `${probe.sizeBytes} bytes, ${probe.durationSec.toFixed(2)} s`,
      category: "integrity",
      expected: "> 0 bytes y > 0 s",
      observed: `${probe.sizeBytes} bytes, ${probe.durationSec.toFixed(2)} s`,
      remediation: "Re-codifica el archivo; un tamaño o duración de 0 indica archivo truncado o corrupto.",
    }),
  );

  const containerTokens = probe.formatName
    .toLowerCase()
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const containerOk = containerTokens.some((tok) =>
    contract.container.allowedFormatTokens.includes(tok),
  );
  rawChecks.push(
    buildCheck({
      id: "container",
      label: "Contenedor MP4",
      passed: containerOk,
      detail: probe.formatName || "desconocido",
      category: "container",
      expected: contract.container.allowedFormatTokens.join(" / "),
      observed: probe.formatName || "desconocido",
      remediation: "Re-empaqueta el archivo en contenedor MP4 estándar (`-movflags +faststart`).",
    }),
  );

  if (options.decodeCheck) {
    const dc = options.decodeCheck;
    rawChecks.push(
      buildCheck({
        id: "decode_integrity",
        label: "Decodificación sin errores ni truncamiento",
        passed: dc.ok && dc.errorCount === 0,
        detail:
          dc.ok && dc.errorCount === 0
            ? "0 errores de decodificación"
            : `${dc.errorCount || 1} error(es): ${dc.errors.slice(0, 2).join(" | ") || "falló lectura de paquetes"}`,
        category: "integrity",
        expected: "0 errores de decodificación",
        observed: dc.ok && dc.errorCount === 0 ? "0 errores" : `${dc.errorCount || 1} error(es)`,
        remediation: "El archivo presenta tramas corruptas o truncadas; vuelve a renderizar o subir el master completo.",
      }),
    );
  }

  // 2. Pista de video
  if (v) {
    const video = probe.video;
    if (!video) {
      rawChecks.push(
        buildCheck({
          id: "video",
          label: "Pista de video",
          passed: false,
          detail: "el archivo no tiene video",
          category: "video",
          expected: `${v.codec} ${v.width}×${v.height} @ ${v.fps} fps`,
          observed: "sin stream de video",
          remediation: "Verifica el mapeo de streams en el encoder (`-map [v]`).",
        }),
      );
    } else {
      rawChecks.push(
        buildCheck({
          id: "video_codec",
          label: "Video H.264",
          passed: video.codec === v.codec,
          detail: video.codec,
          category: "video",
          expected: v.codec,
          observed: video.codec || "desconocido",
          remediation: "Codifica la pista de video con `libx264` (H.264).",
        }),
      );

      rawChecks.push(
        buildCheck({
          id: "video_profile",
          label: `Perfil ${v.profile}`,
          passed: (video.profile ?? "").toLowerCase() === v.profile.toLowerCase(),
          detail: video.profile ?? "sin perfil",
          category: "video",
          expected: v.profile,
          observed: video.profile ?? "sin perfil",
          remediation: `Usa -profile:v ${v.profile.toLowerCase()} al codificar H.264.`,
        }),
      );

      rawChecks.push(
        buildCheck({
          id: "resolution",
          label: `Resolución ${v.width}×${v.height}`,
          passed: video.width === v.width && video.height === v.height,
          detail: `${video.width}×${video.height}`,
          category: "video",
          expected: `${v.width}×${v.height}`,
          observed: `${video.width}×${video.height}`,
          remediation: `Escala y rellena el video a ${v.width}×${v.height} px exactos.`,
        }),
      );

      const rot = Math.abs(video.rotationDeg ?? 0) % 180;
      const rotated = rot === 90;
      const effW = rotated ? video.height : video.width;
      const effH = rotated ? video.width : video.height;
      const expectedOrientation = contract.video?.orientation ?? (v.width >= v.height ? "landscape" : "portrait");
      const observedOrientation = effW >= effH ? "landscape" : "portrait";
      rawChecks.push(
        buildCheck({
          id: "orientation",
          label: `Orientación ${expectedOrientation === "landscape" ? "horizontal" : "vertical"}`,
          passed: observedOrientation === expectedOrientation && !rotated,
          detail: rotated
            ? `${observedOrientation} (rotación ${video.rotationDeg}°)`
            : `${observedOrientation} (${effW}×${effH})`,
          category: "video",
          expected: `${expectedOrientation} (sin rotación en metadatos)`,
          observed: rotated ? `${observedOrientation} (rot ${video.rotationDeg}°)` : observedOrientation,
          remediation: "Hornea la orientación en los píxeles y elimina etiquetas de rotación.",
        }),
      );

      const expectedAr = contract.video?.aspectRatioValue ?? v.width / v.height;
      const dar = parseAspectRatio(video.displayAspectRatio);
      const observedAr = dar ?? (effH > 0 ? effW / effH : 0);
      const arDiff = expectedAr > 0 ? Math.abs(observedAr - expectedAr) / expectedAr : 1;
      rawChecks.push(
        buildCheck({
          id: "aspect_ratio",
          label: `Relación de aspecto ${contract.video?.aspectRatioLabel ?? preset.aspectRatio}`,
          passed: observedAr > 0 && arDiff <= thresholds.aspectRatioTolerance,
          detail: video.displayAspectRatio ?? `${observedAr.toFixed(3)}:1`,
          category: "video",
          expected: `${contract.video?.aspectRatioLabel ?? preset.aspectRatio} (${expectedAr.toFixed(3)})`,
          observed: video.displayAspectRatio
            ? `${video.displayAspectRatio} (${observedAr.toFixed(3)})`
            : `${observedAr.toFixed(3)}`,
          remediation: "Normaliza SAR a 1:1 (`setsar=1`) y respeta la relación de aspecto del preset.",
        }),
      );

      const fpsOk =
        video.fps !== null &&
        Math.abs(video.fps - v.fps) < thresholds.fpsTolerance &&
        (video.avgFps === null || Math.abs(video.avgFps - v.fps) < thresholds.avgFpsTolerance);
      rawChecks.push(
        buildCheck({
          id: "fps",
          label: `${v.fps} fps constantes`,
          passed: fpsOk,
          detail: `${video.fps?.toFixed(2) ?? "?"} fps (promedio ${video.avgFps?.toFixed(2) ?? "?"})`,
          category: "video",
          expected: `${v.fps} fps CFR (±${thresholds.avgFpsTolerance})`,
          observed: `${video.fps?.toFixed(2) ?? "?"} fps (avg ${video.avgFps?.toFixed(2) ?? "?"})`,
          remediation: `Fuerza cuadros constantes con -r ${v.fps} -fps_mode cfr.`,
        }),
      );

      rawChecks.push(
        buildCheck({
          id: "pix_fmt",
          label: `Color ${v.pixFmt}`,
          passed: video.pixFmt === v.pixFmt,
          detail: video.pixFmt ?? "desconocido",
          category: "video",
          expected: v.pixFmt,
          observed: video.pixFmt ?? "desconocido",
          remediation: `Convierte el formato de píxel a ${v.pixFmt} (-pix_fmt ${v.pixFmt}).`,
        }),
      );

      const kbps = video.bitRateKbps ?? probe.bitRateKbps;
      const maxAllowedKbps = v.maxKbps * thresholds.videoBitrateMaxHeadroom;
      rawChecks.push(
        buildCheck({
          id: "video_bitrate",
          label: `Bitrate de video ≤ ${v.maxKbps / 1000} Mbps`,
          passed: kbps === null || kbps <= maxAllowedKbps,
          detail: kbps === null ? "no reportado" : `${(kbps / 1000).toFixed(1)} Mbps`,
          category: "video",
          expected: `≤ ${(v.maxKbps / 1000).toFixed(1)} Mbps (+${Math.round((thresholds.videoBitrateMaxHeadroom - 1) * 100)}%)`,
          observed: kbps === null ? "no reportado" : `${(kbps / 1000).toFixed(2)} Mbps`,
          remediation: `Limita maxrate/bufsize a ${v.maxKbps} kbps en FFmpeg.`,
        }),
      );

      const lowBitrateThresholdKbps = Math.min(
        500,
        Math.round(v.targetKbps * thresholds.videoBitrateLowRatioWarning),
      );
      if (kbps !== null && lowBitrateThresholdKbps > 0 && kbps < lowBitrateThresholdKbps) {
        rawChecks.push(
          buildCheck({
            id: "video_bitrate_low",
            label: `Bitrate de video mínimo recomendado (≥ ${lowBitrateThresholdKbps} kbps)`,
            passed: false,
            severity: "warning",
            blocking: false,
            detail: `${kbps} kbps (posible imagen estática o compresión excesiva)`,
            category: "video",
            expected: `≥ ${lowBitrateThresholdKbps} kbps (objetivo ${(v.targetKbps / 1000).toFixed(1)} Mbps)`,
            observed: `${kbps} kbps`,
            remediation: "Revisa visualmente que el video no esté en negro ni sobrecomprimido.",
          }),
        );
      }

      if (v.maxDurationSec) {
        rawChecks.push(
          buildCheck({
            id: "max_duration",
            label: `Duración ≤ ${v.maxDurationSec} s`,
            passed: probe.durationSec <= v.maxDurationSec + 0.5,
            detail: `${probe.durationSec.toFixed(1)} s`,
            category: "video",
            expected: `≤ ${v.maxDurationSec} s`,
            observed: `${probe.durationSec.toFixed(2)} s`,
            remediation: `Recorta la variante a un máximo de ${v.maxDurationSec} s.`,
          }),
        );
      }
    }
  }

  // 3. Pista de audio, sonoridad, clipping y silencio
  if (a) {
    const audio = probe.audio;
    if (!audio) {
      rawChecks.push(
        buildCheck({
          id: "audio",
          label: "Pista de audio",
          passed: false,
          detail: "el archivo no tiene audio",
          category: "audio",
          expected: `${a.codec} ${a.sampleRate} Hz ${a.channels} ch`,
          observed: "sin stream de audio",
          remediation: "Asegúrate de mezclar y mapear la pista de audio (`-map [a]` / `-map 0:a`).",
        }),
      );
    } else {
      rawChecks.push(
        buildCheck({
          id: "audio_codec",
          label: "Audio AAC",
          passed: audio.codec === a.codec,
          detail: audio.codec,
          category: "audio",
          expected: a.codec,
          observed: audio.codec || "desconocido",
          remediation: "Codifica el audio en AAC (`-c:a aac`).",
        }),
      );
      rawChecks.push(
        buildCheck({
          id: "sample_rate",
          label: "48 kHz",
          passed: audio.sampleRate === a.sampleRate,
          detail: `${audio.sampleRate} Hz`,
          category: "audio",
          expected: `${a.sampleRate} Hz`,
          observed: `${audio.sampleRate} Hz`,
          remediation: `Remuestrea el audio a ${a.sampleRate} Hz (-ar ${a.sampleRate}).`,
        }),
      );
      rawChecks.push(
        buildCheck({
          id: "channels",
          label: "Estéreo",
          passed: audio.channels === a.channels,
          detail: `${audio.channels} canal(es)`,
          category: "audio",
          expected: `${a.channels} canales (estéreo)`,
          observed: `${audio.channels} canal(es)${audio.channelLayout ? ` (${audio.channelLayout})` : ""}`,
          remediation: `Configura salida estéreo (-ac ${a.channels}).`,
        }),
      );
      if (audio.bitRateKbps !== null && audio.bitRateKbps < thresholds.audioBitrateMinKbpsWarning) {
        rawChecks.push(
          buildCheck({
            id: "audio_bitrate",
            label: `Bitrate de audio ≥ ${thresholds.audioBitrateMinKbpsWarning} kbps`,
            passed: false,
            severity: "warning",
            blocking: false,
            detail: `${audio.bitRateKbps} kbps`,
            category: "audio",
            expected: `${a.bitrateKbps} kbps (mín. ${thresholds.audioBitrateMinKbpsWarning} kbps)`,
            observed: `${audio.bitRateKbps} kbps`,
            remediation: `Codifica audio AAC a ${a.bitrateKbps} kbps (-b:a ${a.bitrateKbps}k).`,
          }),
        );
      }
    }

    const loudTol = thresholds.loudnessToleranceLu;
    if (!loudness) {
      rawChecks.push(
        buildCheck({
          id: "loudness",
          label: `Sonoridad ${a.loudnessLufs} LUFS`,
          passed: false,
          detail: "no se pudo medir",
          category: "audio",
          expected: `${a.loudnessLufs} LUFS (±${loudTol} LU)`,
          observed: "sin medición",
          remediation: "Verifica que FFmpeg pueda leer la pista de audio y ejecutar el filtro `loudnorm`.",
        }),
      );
    } else {
      const silent =
        !Number.isFinite(loudness.integratedLufs) ||
        loudness.integratedLufs < thresholds.silenceFloorLufs;
      const loudPassed =
        !silent && Math.abs(loudness.integratedLufs - a.loudnessLufs) <= loudTol;
      rawChecks.push(
        buildCheck({
          id: "loudness",
          label: `Sonoridad ${a.loudnessLufs} LUFS (±${loudTol})`,
          passed: loudPassed,
          detail: silent ? "audio en silencio" : `${loudness.integratedLufs.toFixed(1)} LUFS`,
          category: "audio",
          expected: `${a.loudnessLufs} LUFS (±${loudTol} LU)`,
          observed: silent ? "silencio total (<-70 LUFS)" : `${loudness.integratedLufs.toFixed(2)} LUFS`,
          remediation: "Normaliza el master en dos pasadas con `loudnorm` a -14 LUFS y verifica que haya locución/audio real.",
        }),
      );

      const maxPeak = a.truePeakDbtp + thresholds.truePeakToleranceDb;
      const hardClip = !silent && loudness.truePeakDbtp >= thresholds.clippingHardThresholdDbtp;
      const peakPassed = !silent && loudness.truePeakDbtp <= maxPeak;
      rawChecks.push(
        buildCheck({
          id: "true_peak",
          label: `Pico verdadero ≤ ${a.truePeakDbtp} dBTP`,
          passed: peakPassed,
          detail: silent
            ? "audio en silencio"
            : hardClip
              ? `${loudness.truePeakDbtp.toFixed(1)} dBTP (clipping)`
              : `${loudness.truePeakDbtp.toFixed(1)} dBTP`,
          category: "audio",
          expected: `≤ ${a.truePeakDbtp} dBTP`,
          observed: silent ? "silencio total" : `${loudness.truePeakDbtp.toFixed(2)} dBTP`,
          remediation: "Aplica limitador / `loudnorm` con `TP=-1.5` para evitar saturación y clipping.",
        }),
      );
    }

    if (options.silenceAnalysis) {
      const sa = options.silenceAnalysis;
      const pct = Math.round(sa.silenceRatio * 100);
      if (sa.silenceRatio >= thresholds.silenceMaxRatioBlocking) {
        rawChecks.push(
          buildCheck({
            id: "audio_silence",
            label: "Ausencia de silencio accidental",
            passed: false,
            severity: "error",
            blocking: true,
            detail: `${pct}% en silencio (${sa.totalSilenceSec.toFixed(1)} s, tramo máx. ${sa.maxSilenceSec.toFixed(1)} s)`,
            category: "audio",
            expected: `< ${Math.round(thresholds.silenceMaxRatioBlocking * 100)}% silencio`,
            observed: `${pct}% (${sa.segments.length} tramo(s) ≤ ${sa.noiseDb} dB)`,
            remediation: "Revisa la mezcla de voz y música; la pista está casi completamente muda.",
          }),
        );
      } else if (
        sa.silenceRatio >= thresholds.silenceMaxRatioWarning ||
        (sa.maxSilenceSec >= thresholds.silenceMinDurationSec && sa.segments.length > 0)
      ) {
        rawChecks.push(
          buildCheck({
            id: "audio_silence",
            label: "Ausencia de silencio accidental",
            passed: false,
            severity: "warning",
            blocking: false,
            detail: `${sa.segments.length} tramo(s) de silencio (${pct}% total, máx. ${sa.maxSilenceSec.toFixed(1)} s)`,
            category: "audio",
            expected: `< ${Math.round(thresholds.silenceMaxRatioWarning * 100)}% silencio y tramos < ${thresholds.silenceMinDurationSec} s`,
            observed: `${pct}% (${sa.totalSilenceSec.toFixed(1)} s total, máx. ${sa.maxSilenceSec.toFixed(1)} s)`,
            remediation: "Verifica auditivamente si los silencios prolongados son intencionales.",
          }),
        );
      } else {
        rawChecks.push(
          buildCheck({
            id: "audio_silence",
            label: "Ausencia de silencio accidental",
            passed: true,
            detail: `${pct}% en silencio (${sa.segments.length} tramo(s) ≥ ${sa.minDurationSec} s)`,
            category: "audio",
            expected: `< ${Math.round(thresholds.silenceMaxRatioWarning * 100)}% silencio`,
            observed: `${pct}%`,
          }),
        );
      }
    }
  }

  // 4. Sincronización A/V y tolerancias de duración
  if (probe.video && probe.audio) {
    const vDur = probe.video.durationSec;
    const aDur = probe.audio.durationSec;
    if (typeof vDur === "number" && Number.isFinite(vDur) && typeof aDur === "number" && Number.isFinite(aDur)) {
      const drift = Math.abs(vDur - aDur);
      rawChecks.push(
        buildCheck({
          id: "av_sync_duration",
          label: `Duración audio/video alineada (≤ ${Math.round(thresholds.avSyncMaxDurationDriftSec * 1000)} ms)`,
          passed: drift <= thresholds.avSyncMaxDurationDriftSec,
          detail: `desfase ${Math.round(drift * 1000)} ms (V ${vDur.toFixed(2)} s / A ${aDur.toFixed(2)} s)`,
          category: "sync",
          expected: `|Δduración| ≤ ${thresholds.avSyncMaxDurationDriftSec.toFixed(2)} s`,
          observed: `${drift.toFixed(3)} s`,
          remediation: "Recorta y alinea ambos streams (`trim`/`atrim`, `apad`, `-shortest` o duración fija por segmento).",
        }),
      );
    }

    const vStart = probe.video.startTimeSec;
    const aStart = probe.audio.startTimeSec;
    if (typeof vStart === "number" && Number.isFinite(vStart) && typeof aStart === "number" && Number.isFinite(aStart)) {
      const startOffset = Math.abs(vStart - aStart);
      rawChecks.push(
        buildCheck({
          id: "av_sync_start",
          label: `Inicio audio/video sincronizado (≤ ${Math.round(thresholds.avSyncMaxStartOffsetSec * 1000)} ms)`,
          passed: startOffset <= thresholds.avSyncMaxStartOffsetSec,
          detail: `offset ${Math.round(startOffset * 1000)} ms (V ${vStart.toFixed(3)} s / A ${aStart.toFixed(3)} s)`,
          category: "sync",
          expected: `|Δinicio| ≤ ${thresholds.avSyncMaxStartOffsetSec.toFixed(2)} s`,
          observed: `${startOffset.toFixed(3)} s`,
          remediation: "Reinicia marcas de tiempo con `setpts=PTS-STARTPTS` y `asetpts=PTS-STARTPTS`.",
        }),
      );
    }
  }

  const target = options.targetDurationSec ?? null;
  if (target && target > 0) {
    const diff = Math.abs(probe.durationSec - target) / target;
    rawChecks.push(
      buildCheck({
        id: "target_duration",
        label: `Duración objetivo ${target} s (±${Math.round(thresholds.durationToleranceRatio * 100)} %)`,
        passed: diff <= thresholds.durationToleranceRatio,
        detail: `${probe.durationSec.toFixed(1)} s`,
        category: "sync",
        expected: `${target} s (±${Math.round(thresholds.durationToleranceRatio * 100)}%)`,
        observed: `${probe.durationSec.toFixed(2)} s (desviación ${(diff * 100).toFixed(1)}%)`,
        remediation: "Ajusta la duración de escenas o revisa el objetivo configurado en el episodio.",
      }),
    );
  }

  const planned = options.plannedDurationSec ?? null;
  if (planned && planned > 0) {
    const diffSec = Math.abs(probe.durationSec - planned);
    rawChecks.push(
      buildCheck({
        id: "scene_plan_duration",
        label: `Duración acorde al plan de escenas (±${thresholds.scenePlanDurationToleranceSec} s)`,
        passed: diffSec <= thresholds.scenePlanDurationToleranceSec,
        detail: `${probe.durationSec.toFixed(2)} s vs ${planned.toFixed(2)} s planeados (Δ ${diffSec.toFixed(2)} s)`,
        category: "sync",
        expected: `${planned.toFixed(2)} s (±${thresholds.scenePlanDurationToleranceSec} s)`,
        observed: `${probe.durationSec.toFixed(2)} s`,
        remediation: "Verifica si faltó alguna escena en la concatenación o si un clip se truncó.",
      }),
    );
  }

  const masterDur = options.masterDurationSec ?? null;
  if (masterDur && masterDur > 0 && contract.canonicalPresetId === "VERTICAL_9_16") {
    const expectedVerticalDur = v?.maxDurationSec ? Math.min(masterDur, v.maxDurationSec) : masterDur;
    const diffSec = Math.abs(probe.durationSec - expectedVerticalDur);
    rawChecks.push(
      buildCheck({
        id: "vertical_duration_alignment",
        label: `Vertical alineada con master (±${thresholds.verticalDurationToleranceSec} s)`,
        passed: diffSec <= thresholds.verticalDurationToleranceSec,
        detail: `${probe.durationSec.toFixed(2)} s vs ${expectedVerticalDur.toFixed(2)} s esperados`,
        category: "sync",
        expected: `${expectedVerticalDur.toFixed(2)} s (±${thresholds.verticalDurationToleranceSec} s)`,
        observed: `${probe.durationSec.toFixed(2)} s`,
        remediation: "Re-genera la derivada vertical 9:16 desde el master final.",
      }),
    );
  }

  const checks = applyBlockingPolicy(rawChecks, policy);
  const summary = summarizeChecks(checks);

  return {
    passed: summary.passed,
    checks,
    warningsCount: summary.warningsCount,
    errorsCount: summary.errorsCount,
    blockingErrorsCount: summary.blockingErrorsCount,
    presetId: contract.presetId,
    contractVersion: contract.contractVersion,
  };
}

function extractRotationDeg(stream: Record<string, unknown>): number | null {
  const tags = stream.tags as Record<string, unknown> | undefined;
  const tagRot = parseFiniteNumber(tags?.rotate);
  if (tagRot !== null) return tagRot;

  const sideData = stream.side_data_list as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(sideData)) {
    for (const entry of sideData) {
      const rot = parseFiniteNumber(entry.rotation);
      if (rot !== null) return rot;
    }
  }
  return null;
}

/** Convierte la salida JSON de `ffprobe -show_format -show_streams`. */
export function parseFfprobeJson(raw: unknown): MediaProbe {
  const data = (raw ?? {}) as {
    format?: Record<string, unknown>;
    streams?: Array<Record<string, unknown>>;
  };
  const format = data.format ?? {};
  const streams = Array.isArray(data.streams) ? data.streams : [];

  // Se ignoran portadas incrustadas (mjpeg/png) que ffprobe reporta como video.
  const vs =
    streams.find(
      (s) => s.codec_type === "video" && !["mjpeg", "png"].includes(String(s.codec_name ?? "")),
    ) ?? streams.find((s) => s.codec_type === "video");
  const as = streams.find((s) => s.codec_type === "audio");
  const subtitleStreams = streams
    .filter((s) => s.codec_type === "subtitle")
    .map((s) => {
      const tags = (s.tags ?? {}) as Record<string, unknown>;
      return {
        codec: String(s.codec_name ?? ""),
        language: typeof tags.language === "string" ? tags.language : null,
      };
    });
  const otherStreamCount = streams.filter(
    (s) => s !== vs && s !== as && s.codec_type !== "subtitle",
  ).length;

  const kbps = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n / 1000) : null;
  };

  return {
    formatName: String(format.format_name ?? ""),
    formatLongName: format.format_long_name ? String(format.format_long_name) : null,
    durationSec: Number(format.duration ?? 0) || 0,
    sizeBytes: Number(format.size ?? 0) || 0,
    bitRateKbps: kbps(format.bit_rate),
    nbStreams: parseFiniteNumber(format.nb_streams) ?? streams.length,
    startTimeSec: parseFiniteNumber(format.start_time),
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
          durationSec: parseFiniteNumber(vs.duration),
          startTimeSec: parseFiniteNumber(vs.start_time),
          displayAspectRatio: vs.display_aspect_ratio ? String(vs.display_aspect_ratio) : null,
          sampleAspectRatio: vs.sample_aspect_ratio ? String(vs.sample_aspect_ratio) : null,
          rotationDeg: extractRotationDeg(vs),
          nbFrames: parseFiniteNumber(vs.nb_frames),
        }
      : null,
    audio: as
      ? {
          codec: String(as.codec_name ?? ""),
          sampleRate: Number(as.sample_rate ?? 0),
          channels: Number(as.channels ?? 0),
          bitRateKbps: kbps(as.bit_rate),
          durationSec: parseFiniteNumber(as.duration),
          startTimeSec: parseFiniteNumber(as.start_time),
          channelLayout: as.channel_layout ? String(as.channel_layout) : null,
        }
      : null,
    subtitleStreams,
    otherStreamCount,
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

/** Extrae tramos de silencio reportados por el filtro `silencedetect` de FFmpeg. */
export function parseSilenceDetectOutput(
  stderr: string,
  totalDurationSec: number,
  options: { noiseDb: number; minDurationSec: number },
): SilenceAnalysis {
  const segments: SilenceSegment[] = [];
  let openStart: number | null = null;

  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = /silence_start:\s*([-+]?\d+(?:\.\d+)?)/.exec(line);
    if (startMatch) {
      const startSec = Number(startMatch[1]);
      if (Number.isFinite(startSec)) openStart = Math.max(0, startSec);
      continue;
    }

    const endMatch = /silence_end:\s*([-+]?\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*([-+]?\d+(?:\.\d+)?)/.exec(line);
    if (endMatch) {
      const endSec = Number(endMatch[1]);
      const durationSec = Number(endMatch[2]);
      if (Number.isFinite(endSec) && Number.isFinite(durationSec) && durationSec >= 0) {
        const startSec = openStart ?? Math.max(0, endSec - durationSec);
        segments.push({ startSec, endSec, durationSec });
      }
      openStart = null;
    }
  }

  // Si el archivo termina aún en silencio, cerrar el tramo contra la duración total.
  if (openStart !== null && totalDurationSec > openStart) {
    const durationSec = totalDurationSec - openStart;
    if (durationSec >= options.minDurationSec) {
      segments.push({ startSec: openStart, endSec: totalDurationSec, durationSec });
    }
  }

  const totalSilenceSec = segments.reduce((sum, s) => sum + s.durationSec, 0);
  const maxSilenceSec = segments.reduce((max, s) => Math.max(max, s.durationSec), 0);
  const silenceRatio =
    totalDurationSec > 0 ? Math.min(1, totalSilenceSec / totalDurationSec) : 0;

  return {
    segments,
    totalSilenceSec,
    maxSilenceSec,
    silenceRatio,
    noiseDb: options.noiseDb,
    minDurationSec: options.minDurationSec,
  };
}

/** Extrae la versión limpia de `ffmpeg -version` o `ffprobe -version`. */
export function parseMediaToolVersion(stdout: string): { version: string | null; banner: string | null } {
  const firstLine = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return { version: null, banner: null };
  const match = /(?:ffmpeg|ffprobe)\s+version\s+([^\s]+)/i.exec(firstLine);
  return {
    version: match ? match[1] : firstLine,
    banner: firstLine.slice(0, 160),
  };
}

/**
 * Inspección ligera de encabezados binarios PNG y JPEG (puro, sin FFprobe).
 * Permite validar dimensiones y formato real incluso en pruebas unitarias sin binarios.
 */
export function parseImageHeader(buffer: Uint8Array): ImageProbe | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR (width @ 16..19, height @ 20..23)
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a &&
    buffer[12] === 0x49 &&
    buffer[13] === 0x48 &&
    buffer[14] === 0x44 &&
    buffer[15] === 0x52
  ) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) {
      return { format: "png", codec: "png", width, height, sizeBytes: buffer.length };
    }
    return null;
  }

  // JPEG: FF D8 ... SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    while (offset + 4 <= buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
      if (offset >= buffer.length) break;
      const marker = buffer[offset];
      offset += 1;

      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // standalone markers
      if (offset + 2 > buffer.length) break;

      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segmentLength >= 7 && offset + 7 <= buffer.length) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width > 0 && height > 0) {
          return { format: "jpg", codec: "mjpeg", width, height, sizeBytes: buffer.length };
        }
        return null;
      }
      offset += segmentLength;
    }
  }

  return null;
}
