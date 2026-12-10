import { DURATION_TOLERANCE, STANDARD_AUDIO } from "@/lib/export/presets";

/**
 * Umbrales y política de bloqueo configurables para la validación audiovisual.
 *
 * Pueden sobrescribirse por parámetro en código (pruebas / callers) o mediante
 * variables de entorno `EXPORT_VALIDATION_*` en el servidor/worker.
 */

export interface ValidationThresholds {
  /** Tolerancia relativa frente a la duración objetivo del episodio (0.1 = ±10 %). */
  durationToleranceRatio: number;
  /** Diferencia máxima (s) entre la suma planeada de escenas y el master ensamblado. */
  scenePlanDurationToleranceSec: number;
  /** Diferencia máxima (s) entre la duración de la vertical y min(master, maxDurationSec). */
  verticalDurationToleranceSec: number;
  /** Desfase máximo permitido (s) entre la duración de video y la de audio. */
  avSyncMaxDurationDriftSec: number;
  /** Desfase máximo permitido (s) entre el `start_time` de video y el de audio. */
  avSyncMaxStartOffsetSec: number;
  /** Tolerancia absoluta (fps) para `r_frame_rate` respecto al preset. */
  fpsTolerance: number;
  /** Tolerancia absoluta (fps) para `avg_frame_rate` (verificación CFR). */
  avgFpsTolerance: number;
  /** Tolerancia relativa para la relación de aspecto (DAR/SAR). */
  aspectRatioTolerance: number;
  /** Margen multiplicador sobre `maxKbps` del video (1.05 = +5 %). */
  videoBitrateMaxHeadroom: number;
  /** Ratio mínimo de bitrate de video frente al objetivo antes de advertir. */
  videoBitrateLowRatioWarning: number;
  /** Bitrate mínimo de audio (kbps) antes de emitir advertencia. */
  audioBitrateMinKbpsWarning: number;
  /** Tolerancia (LU) sobre la sonoridad integrada objetivo (-14 LUFS). */
  loudnessToleranceLu: number;
  /** Margen (dB) sobre `truePeakDbtp` (-1 dBTP). */
  truePeakToleranceDb: number;
  /** Umbral (dBTP) a partir del cual se considera clipping digital duro. */
  clippingHardThresholdDbtp: number;
  /** Piso (LUFS) por debajo del cual la pista se considera en silencio total. */
  silenceFloorLufs: number;
  /** Nivel de ruido (dB) para el filtro `silencedetect` de FFmpeg. */
  silenceNoiseDb: number;
  /** Duración mínima (s) de un tramo continuo para considerarse silencio accidental. */
  silenceMinDurationSec: number;
  /** Proporción (0..1) de silencio total a partir de la cual se emite advertencia. */
  silenceMaxRatioWarning: number;
  /** Proporción (0..1) de silencio total a partir de la cual se bloquea la exportación. */
  silenceMaxRatioBlocking: number;
  /** Máximo de caracteres por línea en subtítulos (legibilidad). */
  subtitleMaxLineLength: number;
  /** Máximo de líneas por bloque de subtítulo. */
  subtitleMaxLinesPerCue: number;
  /** Velocidad máxima recomendada de lectura en caracteres por segundo (CPS). */
  subtitleMaxCharsPerSec: number;
  /** Duración mínima recomendada (s) por bloque de subtítulo. */
  subtitleMinCueDurationSec: number;
  /** Tolerancia (s) de desbordamiento del último subtítulo frente al final del video. */
  subtitleEndOverflowToleranceSec: number;
  /** Tolerancia (s) para solapamiento entre subtítulos consecutivos. */
  subtitleOverlapToleranceSec: number;
}

export interface ValidationPolicy {
  /** Si es true, cualquier advertencia técnica también bloquea la publicación. */
  treatWarningsAsBlocking: boolean;
  /** IDs específicos de checks de advertencia promovidos a bloqueantes. */
  blockingWarningIds: string[];
  /** IDs específicos que pueden degradarse a advertencia (nunca aplica a integridad/contenedor/decodificación). */
  nonBlockingCheckIds: string[];
  /** Exigir al menos un subtítulo cuando las escenas tienen diálogo. */
  requireSubtitlesWhenDialogueExists: boolean;
  /** Ejecutar verificación de decodificación completa con FFmpeg (`-v error -f null -`). */
  verifyDecodeIntegrity: boolean;
  /** Ejecutar detección de silencio accidental con `silencedetect`. */
  detectAccidentalSilence: boolean;
}

export const NON_DOWNGRADABLE_CHECK_IDS = new Set<string>([
  "file_exists",
  "file_non_empty",
  "container",
  "decode_integrity",
  "video",
  "audio",
  "checksum",
  "artifact_integrity",
]);

export const DEFAULT_VALIDATION_THRESHOLDS: Readonly<ValidationThresholds> = Object.freeze({
  durationToleranceRatio: DURATION_TOLERANCE,
  scenePlanDurationToleranceSec: 1.5,
  verticalDurationToleranceSec: 0.75,
  avSyncMaxDurationDriftSec: 0.25,
  avSyncMaxStartOffsetSec: 0.1,
  fpsTolerance: 0.01,
  avgFpsTolerance: 0.05,
  aspectRatioTolerance: 0.02,
  videoBitrateMaxHeadroom: 1.05,
  videoBitrateLowRatioWarning: 0.15,
  audioBitrateMinKbpsWarning: 128,
  loudnessToleranceLu: STANDARD_AUDIO.loudnessToleranceLu,
  truePeakToleranceDb: 0.1,
  clippingHardThresholdDbtp: 0,
  silenceFloorLufs: -70,
  silenceNoiseDb: -50,
  silenceMinDurationSec: 2.0,
  silenceMaxRatioWarning: 0.4,
  silenceMaxRatioBlocking: 0.9,
  subtitleMaxLineLength: 42,
  subtitleMaxLinesPerCue: 2,
  subtitleMaxCharsPerSec: 25,
  subtitleMinCueDurationSec: 0.5,
  subtitleEndOverflowToleranceSec: 0.5,
  subtitleOverlapToleranceSec: 0.05,
});

export const DEFAULT_VALIDATION_POLICY: Readonly<ValidationPolicy> = Object.freeze({
  treatWarningsAsBlocking: false,
  blockingWarningIds: [],
  nonBlockingCheckIds: [],
  requireSubtitlesWhenDialogueExists: true,
  verifyDecodeIntegrity: true,
  detectAccidentalSilence: true,
});

function parseEnvNumber(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  bounds: { min?: number; max?: number } = {},
): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  if (bounds.min !== undefined && parsed < bounds.min) return fallback;
  if (bounds.max !== undefined && parsed > bounds.max) return fallback;
  return parsed;
}

function parseEnvBool(
  env: Record<string, string | undefined>,
  key: string,
  fallback: boolean,
): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === "true" || raw === "1" || raw === "yes") return true;
  if (raw === "false" || raw === "0" || raw === "no") return false;
  return fallback;
}

function parseEnvList(env: Record<string, string | undefined>, key: string): string[] {
  const raw = env[key]?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Resuelve umbrales efectivos combinando defaults, entorno (`EXPORT_VALIDATION_*`)
 * y overrides explícitos.
 */
export function resolveValidationThresholds(
  overrides: Partial<ValidationThresholds> = {},
  env: Record<string, string | undefined> = process.env,
): ValidationThresholds {
  const fromEnv: ValidationThresholds = {
    durationToleranceRatio: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_DURATION_TOLERANCE_RATIO",
      DEFAULT_VALIDATION_THRESHOLDS.durationToleranceRatio,
      { min: 0.01, max: 0.5 },
    ),
    scenePlanDurationToleranceSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SCENE_DURATION_TOLERANCE_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.scenePlanDurationToleranceSec,
      { min: 0.1, max: 30 },
    ),
    verticalDurationToleranceSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_VERTICAL_DURATION_TOLERANCE_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.verticalDurationToleranceSec,
      { min: 0.05, max: 10 },
    ),
    avSyncMaxDurationDriftSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_AV_SYNC_MAX_DRIFT_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.avSyncMaxDurationDriftSec,
      { min: 0.01, max: 5 },
    ),
    avSyncMaxStartOffsetSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_AV_SYNC_MAX_START_OFFSET_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.avSyncMaxStartOffsetSec,
      { min: 0.01, max: 2 },
    ),
    fpsTolerance: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_FPS_TOLERANCE",
      DEFAULT_VALIDATION_THRESHOLDS.fpsTolerance,
      { min: 0.001, max: 2 },
    ),
    avgFpsTolerance: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_AVG_FPS_TOLERANCE",
      DEFAULT_VALIDATION_THRESHOLDS.avgFpsTolerance,
      { min: 0.005, max: 5 },
    ),
    aspectRatioTolerance: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_ASPECT_RATIO_TOLERANCE",
      DEFAULT_VALIDATION_THRESHOLDS.aspectRatioTolerance,
      { min: 0.001, max: 0.2 },
    ),
    videoBitrateMaxHeadroom: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_VIDEO_BITRATE_HEADROOM",
      DEFAULT_VALIDATION_THRESHOLDS.videoBitrateMaxHeadroom,
      { min: 1.0, max: 2.0 },
    ),
    videoBitrateLowRatioWarning: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_VIDEO_BITRATE_LOW_RATIO",
      DEFAULT_VALIDATION_THRESHOLDS.videoBitrateLowRatioWarning,
      { min: 0, max: 0.9 },
    ),
    audioBitrateMinKbpsWarning: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_AUDIO_BITRATE_MIN_KBPS",
      DEFAULT_VALIDATION_THRESHOLDS.audioBitrateMinKbpsWarning,
      { min: 32, max: 320 },
    ),
    loudnessToleranceLu: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_LOUDNESS_TOLERANCE_LU",
      DEFAULT_VALIDATION_THRESHOLDS.loudnessToleranceLu,
      { min: 0.2, max: 6 },
    ),
    truePeakToleranceDb: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_TRUE_PEAK_TOLERANCE_DB",
      DEFAULT_VALIDATION_THRESHOLDS.truePeakToleranceDb,
      { min: 0, max: 3 },
    ),
    clippingHardThresholdDbtp: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_CLIPPING_HARD_DBTP",
      DEFAULT_VALIDATION_THRESHOLDS.clippingHardThresholdDbtp,
      { min: -3, max: 3 },
    ),
    silenceFloorLufs: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SILENCE_FLOOR_LUFS",
      DEFAULT_VALIDATION_THRESHOLDS.silenceFloorLufs,
      { min: -100, max: -30 },
    ),
    silenceNoiseDb: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SILENCE_NOISE_DB",
      DEFAULT_VALIDATION_THRESHOLDS.silenceNoiseDb,
      { min: -90, max: -15 },
    ),
    silenceMinDurationSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SILENCE_MIN_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.silenceMinDurationSec,
      { min: 0.2, max: 30 },
    ),
    silenceMaxRatioWarning: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SILENCE_MAX_RATIO_WARN",
      DEFAULT_VALIDATION_THRESHOLDS.silenceMaxRatioWarning,
      { min: 0.05, max: 0.99 },
    ),
    silenceMaxRatioBlocking: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SILENCE_MAX_RATIO_BLOCK",
      DEFAULT_VALIDATION_THRESHOLDS.silenceMaxRatioBlocking,
      { min: 0.1, max: 1.0 },
    ),
    subtitleMaxLineLength: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SUBTITLE_MAX_LINE",
      DEFAULT_VALIDATION_THRESHOLDS.subtitleMaxLineLength,
      { min: 20, max: 120 },
    ),
    subtitleMaxLinesPerCue: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SUBTITLE_MAX_LINES",
      DEFAULT_VALIDATION_THRESHOLDS.subtitleMaxLinesPerCue,
      { min: 1, max: 6 },
    ),
    subtitleMaxCharsPerSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SUBTITLE_MAX_CPS",
      DEFAULT_VALIDATION_THRESHOLDS.subtitleMaxCharsPerSec,
      { min: 10, max: 60 },
    ),
    subtitleMinCueDurationSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SUBTITLE_MIN_CUE_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.subtitleMinCueDurationSec,
      { min: 0.1, max: 5 },
    ),
    subtitleEndOverflowToleranceSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SUBTITLE_END_OVERFLOW_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.subtitleEndOverflowToleranceSec,
      { min: 0, max: 10 },
    ),
    subtitleOverlapToleranceSec: parseEnvNumber(
      env,
      "EXPORT_VALIDATION_SUBTITLE_OVERLAP_SEC",
      DEFAULT_VALIDATION_THRESHOLDS.subtitleOverlapToleranceSec,
      { min: 0, max: 2 },
    ),
  };

  return { ...fromEnv, ...overrides };
}

/**
 * Resuelve la política de bloqueo combinando defaults, entorno y overrides.
 */
export function resolveValidationPolicy(
  overrides: Partial<ValidationPolicy> = {},
  env: Record<string, string | undefined> = process.env,
): ValidationPolicy {
  const fromEnv: ValidationPolicy = {
    treatWarningsAsBlocking: parseEnvBool(
      env,
      "EXPORT_VALIDATION_STRICT_WARNINGS",
      DEFAULT_VALIDATION_POLICY.treatWarningsAsBlocking,
    ),
    blockingWarningIds: parseEnvList(env, "EXPORT_VALIDATION_BLOCKING_CHECKS"),
    nonBlockingCheckIds: parseEnvList(env, "EXPORT_VALIDATION_NON_BLOCKING_CHECKS"),
    requireSubtitlesWhenDialogueExists: parseEnvBool(
      env,
      "EXPORT_VALIDATION_REQUIRE_SUBTITLES",
      DEFAULT_VALIDATION_POLICY.requireSubtitlesWhenDialogueExists,
    ),
    verifyDecodeIntegrity: parseEnvBool(
      env,
      "EXPORT_VALIDATION_VERIFY_DECODE",
      DEFAULT_VALIDATION_POLICY.verifyDecodeIntegrity,
    ),
    detectAccidentalSilence: parseEnvBool(
      env,
      "EXPORT_VALIDATION_DETECT_SILENCE",
      DEFAULT_VALIDATION_POLICY.detectAccidentalSilence,
    ),
  };

  return {
    ...fromEnv,
    ...overrides,
    blockingWarningIds: overrides.blockingWarningIds ?? fromEnv.blockingWarningIds,
    nonBlockingCheckIds: overrides.nonBlockingCheckIds ?? fromEnv.nonBlockingCheckIds,
  };
}
