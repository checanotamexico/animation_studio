/**
 * Presets de entrega (PD-05). Cada exportación de master produce el
 * MASTER_16_9, la variante VERTICAL_9_16, subtítulos SRT/WebVTT (es-MX),
 * miniaturas y el PAQUETE_PRODUCCIÓN (JSON con trazabilidad).
 */

export type ExportPresetId =
  | "MASTER_16_9"
  | "VERTICAL_9_16"
  | "PRODUCTION_BUNDLE"
  // Presets anteriores a S4 (solo lectura de exportaciones viejas)
  | "MASTER_1080P_MP4"
  | "SOCIAL_VERTICAL_9_16"
  | "PRODUCTION_BUNDLE_JSON";

export type ExportDestinationId = "INTERNAL_MASTER" | "YOUTUBE" | "TIKTOK_REELS";

export interface VideoSpec {
  width: number;
  height: number;
  fps: number;
  codec: "h264";
  profile: "High";
  pixFmt: "yuv420p";
  /** Bitrate objetivo y máximo (kbps). */
  targetKbps: number;
  maxKbps: number;
  maxDurationSec?: number;
}

export interface AudioSpec {
  codec: "aac";
  sampleRate: 48000;
  channels: 2;
  bitrateKbps: 320;
  /** Sonoridad integrada objetivo (LUFS) y tolerancia. */
  loudnessLufs: -14;
  loudnessToleranceLu: 1;
  /** Pico verdadero máximo (dBTP). */
  truePeakDbtp: -1;
}

export interface ExportPresetDefinition {
  id: ExportPresetId;
  label: string;
  description: string;
  format: string;
  resolution: string;
  aspectRatio: string;
  defaultDestination: ExportDestinationId;
  video?: VideoSpec;
  audio?: AudioSpec;
  legacy?: boolean;
}

export const STANDARD_AUDIO: AudioSpec = {
  codec: "aac",
  sampleRate: 48000,
  channels: 2,
  bitrateKbps: 320,
  loudnessLufs: -14,
  loudnessToleranceLu: 1,
  truePeakDbtp: -1,
};

export const MASTER_16_9: ExportPresetDefinition = {
  id: "MASTER_16_9",
  label: "Master 16:9 (1080p)",
  description:
    "MP4 H.264 High 1920×1080 a 30 fps CFR, 12–16 Mbps, AAC 48 kHz estéreo 320 kbps a −14 LUFS (pico ≤ −1 dBTP). Incluye vertical 9:16, subtítulos, miniaturas y paquete de producción.",
  format: "MP4 (H.264/AAC)",
  resolution: "1920x1080",
  aspectRatio: "16:9",
  defaultDestination: "YOUTUBE",
  video: {
    width: 1920,
    height: 1080,
    fps: 30,
    codec: "h264",
    profile: "High",
    pixFmt: "yuv420p",
    targetKbps: 14000,
    maxKbps: 16000,
  },
  audio: STANDARD_AUDIO,
};

export const VERTICAL_9_16: ExportPresetDefinition = {
  id: "VERTICAL_9_16",
  label: "Vertical 9:16 (Reels/Shorts/TikTok)",
  description:
    "1080×1920 a 30 fps, 10–12 Mbps, máximo 90 s, con zonas seguras (15 % arriba, 20 % abajo).",
  format: "MP4 (H.264/AAC)",
  resolution: "1080x1920",
  aspectRatio: "9:16",
  defaultDestination: "TIKTOK_REELS",
  video: {
    width: 1080,
    height: 1920,
    fps: 30,
    codec: "h264",
    profile: "High",
    pixFmt: "yuv420p",
    targetKbps: 11000,
    maxKbps: 12000,
    maxDurationSec: 90,
  },
  audio: STANDARD_AUDIO,
};

export const PRODUCTION_BUNDLE: ExportPresetDefinition = {
  id: "PRODUCTION_BUNDLE",
  label: "Paquete de producción",
  description:
    "JSON con línea de tiempo, guion aprobado, prompts, proveedores, costos, activos, licencias, consentimientos y aprobadores, más el paquete de edición para terminar en Clipchamp.",
  format: "JSON",
  resolution: "—",
  aspectRatio: "—",
  defaultDestination: "INTERNAL_MASTER",
};

/** Zonas seguras de la vertical (PD-05): proporción de la altura. */
export const VERTICAL_SAFE_ZONES = { top: 0.15, bottom: 0.2 } as const;

/** Tolerancia de duración frente a la duración objetivo del episodio. */
export const DURATION_TOLERANCE = 0.1;

export const THUMBNAIL_SPECS = {
  landscape: { width: 1280, height: 720, format: "jpg", maxBytes: 2 * 1024 * 1024 },
  cover: { width: 1080, height: 1920, format: "png" },
} as const;

export const SUBTITLE_LANGUAGE = "es-MX";

/** Leyenda de divulgación de IA que acompaña los metadatos (PD-05). */
export const AI_DISCLOSURE =
  "Contenido producido con apoyo de herramientas de inteligencia artificial y revisado por el equipo editorial.";

export const EXPORT_PRESETS: ExportPresetDefinition[] = [MASTER_16_9, VERTICAL_9_16, PRODUCTION_BUNDLE];

const LEGACY_PRESETS: ExportPresetDefinition[] = [
  { ...MASTER_16_9, id: "MASTER_1080P_MP4", label: "Master 1080p (anterior a S4)", legacy: true },
  { ...VERTICAL_9_16, id: "SOCIAL_VERTICAL_9_16", label: "Vertical 9:16 (anterior a S4)", legacy: true },
  { ...PRODUCTION_BUNDLE, id: "PRODUCTION_BUNDLE_JSON", label: "Paquete JSON (anterior a S4)", legacy: true },
];

export const EXPORT_DESTINATION_LABELS: Record<ExportDestinationId, string> = {
  INTERNAL_MASTER: "Archivo master interno",
  YOUTUBE: "YouTube / streaming 16:9",
  TIKTOK_REELS: "TikTok / Reels / Shorts 9:16",
};

export function getExportPreset(id: string): ExportPresetDefinition {
  return [...EXPORT_PRESETS, ...LEGACY_PRESETS].find((p) => p.id === id) ?? MASTER_16_9;
}

/** Archivos que produce una exportación de master (claves de metadata.files). */
export const EXPORT_FILE_LABELS: Record<string, string> = {
  master: "Master 16:9 (MP4)",
  vertical: "Vertical 9:16 (MP4)",
  srt: "Subtítulos SRT (es-MX)",
  vtt: "Subtítulos WebVTT (es-MX)",
  thumbnail: "Miniatura 1280×720 (JPG)",
  cover: "Portada vertical 1080×1920 (PNG)",
  bundle: "Paquete de producción (JSON)",
  report: "Informe de validación (JSON)",
};
