import {
  EXPORT_PRESETS,
  MASTER_16_9,
  PRODUCTION_BUNDLE,
  STANDARD_AUDIO,
  SUBTITLE_LANGUAGE,
  THUMBNAIL_SPECS,
  VERTICAL_9_16,
  VERTICAL_SAFE_ZONES,
  type ExportPresetId,
} from "@/lib/export/presets";

/**
 * Contratos de salida versionados y verificables por preset (PD-05).
 *
 * Cada contrato declara el contenedor, los códecs, la geometría, los rangos de
 * bitrate, los parámetros de audio, los subtítulos y los entregables auxiliares
 * que deben cumplirse sobre los artefactos FINALES (no solo los parámetros
 * pedidos al encoder).
 */

export const EXPORT_CONTRACT_SCHEMA_VERSION = "1.0.0" as const;

export type VideoOrientation = "landscape" | "portrait";

export type ArtifactKey =
  | "master"
  | "vertical"
  | "srt"
  | "vtt"
  | "thumbnail"
  | "cover"
  | "bundle"
  | "report";

export interface ContainerContract {
  /** Tokens aceptados en `format.format_name` de ffprobe (p. ej. mp4, mov). */
  allowedFormatTokens: readonly string[];
  extension: string;
  mimeType: string;
  faststartRecommended: boolean;
}

export interface VideoContract {
  required: boolean;
  codec: "h264";
  profile: "High";
  width: number;
  height: number;
  aspectRatioLabel: string;
  aspectRatioValue: number;
  orientation: VideoOrientation;
  fps: number;
  constantFrameRate: boolean;
  pixFmt: "yuv420p";
  minKbps: number;
  targetKbps: number;
  maxKbps: number;
  minDurationSec: number;
  maxDurationSec?: number;
  safeZones?: { readonly top: number; readonly bottom: number };
}

export interface AudioContract {
  required: boolean;
  codec: "aac";
  sampleRate: 48000;
  channels: 2;
  targetBitrateKbps: 320;
  minBitrateKbps: number;
  loudnessLufs: -14;
  loudnessToleranceLu: 1;
  truePeakDbtp: -1;
}

export interface SubtitleContract {
  required: boolean;
  formats: readonly ("srt" | "vtt")[];
  language: string;
  encoding: "utf-8";
  maxLineLength: number;
  maxLinesPerCue: number;
  maxCharsPerSec: number;
  minCueDurationSec: number;
  maxCueDurationSec: number;
}

export interface ImageDeliverableContract {
  key: "thumbnail" | "cover";
  label: string;
  format: "jpg" | "png";
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  maxBytes: number;
  required: boolean;
}

export interface ManifestDeliverableContract {
  key: "bundle";
  label: string;
  format: "json";
  mimeType: "application/json";
  requiredFields: readonly string[];
  required: boolean;
}

export interface DeliverablesContract {
  requiredArtifacts: readonly ArtifactKey[];
  thumbnail?: ImageDeliverableContract;
  cover?: ImageDeliverableContract;
  bundle?: ManifestDeliverableContract;
}

export interface PresetOutputContract {
  contractVersion: typeof EXPORT_CONTRACT_SCHEMA_VERSION;
  presetId: ExportPresetId;
  canonicalPresetId: "MASTER_16_9" | "VERTICAL_9_16" | "PRODUCTION_BUNDLE";
  label: string;
  kind: "audiovisual" | "manifest";
  legacy: boolean;
  container: ContainerContract;
  video?: VideoContract;
  audio?: AudioContract;
  subtitles?: SubtitleContract;
  deliverables: DeliverablesContract;
}

export const STANDARD_SUBTITLE_CONTRACT: SubtitleContract = {
  required: true,
  formats: ["srt", "vtt"],
  language: SUBTITLE_LANGUAGE,
  encoding: "utf-8",
  maxLineLength: 42,
  maxLinesPerCue: 2,
  maxCharsPerSec: 25,
  minCueDurationSec: 0.5,
  maxCueDurationSec: 10,
};

export const MASTER_16_9_CONTRACT: PresetOutputContract = {
  contractVersion: EXPORT_CONTRACT_SCHEMA_VERSION,
  presetId: MASTER_16_9.id,
  canonicalPresetId: "MASTER_16_9",
  label: MASTER_16_9.label,
  kind: "audiovisual",
  legacy: false,
  container: {
    allowedFormatTokens: ["mp4", "mov"],
    extension: ".mp4",
    mimeType: "video/mp4",
    faststartRecommended: true,
  },
  video: {
    required: true,
    codec: MASTER_16_9.video!.codec,
    profile: MASTER_16_9.video!.profile,
    width: MASTER_16_9.video!.width,
    height: MASTER_16_9.video!.height,
    aspectRatioLabel: MASTER_16_9.aspectRatio,
    aspectRatioValue: 16 / 9,
    orientation: "landscape",
    fps: MASTER_16_9.video!.fps,
    constantFrameRate: true,
    pixFmt: MASTER_16_9.video!.pixFmt,
    minKbps: 2000,
    targetKbps: MASTER_16_9.video!.targetKbps,
    maxKbps: MASTER_16_9.video!.maxKbps,
    minDurationSec: 0.5,
  },
  audio: {
    required: true,
    codec: STANDARD_AUDIO.codec,
    sampleRate: STANDARD_AUDIO.sampleRate,
    channels: STANDARD_AUDIO.channels,
    targetBitrateKbps: STANDARD_AUDIO.bitrateKbps,
    minBitrateKbps: 128,
    loudnessLufs: STANDARD_AUDIO.loudnessLufs,
    loudnessToleranceLu: STANDARD_AUDIO.loudnessToleranceLu,
    truePeakDbtp: STANDARD_AUDIO.truePeakDbtp,
  },
  subtitles: STANDARD_SUBTITLE_CONTRACT,
  deliverables: {
    requiredArtifacts: ["master", "vertical", "srt", "vtt", "thumbnail", "cover"],
    thumbnail: {
      key: "thumbnail",
      label: "Miniatura 1280×720 JPG",
      format: "jpg",
      mimeType: "image/jpeg",
      width: THUMBNAIL_SPECS.landscape.width,
      height: THUMBNAIL_SPECS.landscape.height,
      maxBytes: THUMBNAIL_SPECS.landscape.maxBytes,
      required: true,
    },
    cover: {
      key: "cover",
      label: "Portada vertical 1080×1920 PNG",
      format: "png",
      mimeType: "image/png",
      width: THUMBNAIL_SPECS.cover.width,
      height: THUMBNAIL_SPECS.cover.height,
      maxBytes: 10 * 1024 * 1024,
      required: true,
    },
    bundle: {
      key: "bundle",
      label: "Paquete de producción (JSON)",
      format: "json",
      mimeType: "application/json",
      requiredFields: [
        "schema_version",
        "episode",
        "timeline",
        "distribution_metadata",
        "checklist",
      ],
      required: false,
    },
  },
};

export const VERTICAL_9_16_CONTRACT: PresetOutputContract = {
  contractVersion: EXPORT_CONTRACT_SCHEMA_VERSION,
  presetId: VERTICAL_9_16.id,
  canonicalPresetId: "VERTICAL_9_16",
  label: VERTICAL_9_16.label,
  kind: "audiovisual",
  legacy: false,
  container: {
    allowedFormatTokens: ["mp4", "mov"],
    extension: ".mp4",
    mimeType: "video/mp4",
    faststartRecommended: true,
  },
  video: {
    required: true,
    codec: VERTICAL_9_16.video!.codec,
    profile: VERTICAL_9_16.video!.profile,
    width: VERTICAL_9_16.video!.width,
    height: VERTICAL_9_16.video!.height,
    aspectRatioLabel: VERTICAL_9_16.aspectRatio,
    aspectRatioValue: 9 / 16,
    orientation: "portrait",
    fps: VERTICAL_9_16.video!.fps,
    constantFrameRate: true,
    pixFmt: VERTICAL_9_16.video!.pixFmt,
    minKbps: 1500,
    targetKbps: VERTICAL_9_16.video!.targetKbps,
    maxKbps: VERTICAL_9_16.video!.maxKbps,
    minDurationSec: 0.5,
    maxDurationSec: VERTICAL_9_16.video!.maxDurationSec,
    safeZones: VERTICAL_SAFE_ZONES,
  },
  audio: {
    required: true,
    codec: STANDARD_AUDIO.codec,
    sampleRate: STANDARD_AUDIO.sampleRate,
    channels: STANDARD_AUDIO.channels,
    targetBitrateKbps: STANDARD_AUDIO.bitrateKbps,
    minBitrateKbps: 128,
    loudnessLufs: STANDARD_AUDIO.loudnessLufs,
    loudnessToleranceLu: STANDARD_AUDIO.loudnessToleranceLu,
    truePeakDbtp: STANDARD_AUDIO.truePeakDbtp,
  },
  subtitles: { ...STANDARD_SUBTITLE_CONTRACT, required: false },
  deliverables: {
    requiredArtifacts: ["vertical"],
    cover: {
      key: "cover",
      label: "Portada vertical 1080×1920 PNG",
      format: "png",
      mimeType: "image/png",
      width: THUMBNAIL_SPECS.cover.width,
      height: THUMBNAIL_SPECS.cover.height,
      maxBytes: 10 * 1024 * 1024,
      required: false,
    },
  },
};

export const PRODUCTION_BUNDLE_CONTRACT: PresetOutputContract = {
  contractVersion: EXPORT_CONTRACT_SCHEMA_VERSION,
  presetId: PRODUCTION_BUNDLE.id,
  canonicalPresetId: "PRODUCTION_BUNDLE",
  label: PRODUCTION_BUNDLE.label,
  kind: "manifest",
  legacy: false,
  container: {
    allowedFormatTokens: ["json"],
    extension: ".json",
    mimeType: "application/json",
    faststartRecommended: false,
  },
  deliverables: {
    requiredArtifacts: ["bundle"],
    bundle: {
      key: "bundle",
      label: "Paquete de producción (JSON)",
      format: "json",
      mimeType: "application/json",
      requiredFields: [
        "schema_version",
        "episode",
        "timeline",
        "distribution_metadata",
        "checklist",
      ],
      required: true,
    },
  },
};

export const PRESET_OUTPUT_CONTRACTS: Record<ExportPresetId, PresetOutputContract> = {
  MASTER_16_9: MASTER_16_9_CONTRACT,
  VERTICAL_9_16: VERTICAL_9_16_CONTRACT,
  PRODUCTION_BUNDLE: PRODUCTION_BUNDLE_CONTRACT,
  MASTER_1080P_MP4: {
    ...MASTER_16_9_CONTRACT,
    presetId: "MASTER_1080P_MP4",
    label: "Master 1080p (anterior a S4)",
    legacy: true,
  },
  SOCIAL_VERTICAL_9_16: {
    ...VERTICAL_9_16_CONTRACT,
    presetId: "SOCIAL_VERTICAL_9_16",
    label: "Vertical 9:16 (anterior a S4)",
    legacy: true,
  },
  PRODUCTION_BUNDLE_JSON: {
    ...PRODUCTION_BUNDLE_CONTRACT,
    presetId: "PRODUCTION_BUNDLE_JSON",
    label: "Paquete JSON (anterior a S4)",
    legacy: true,
  },
};

export const ACTIVE_PRESET_CONTRACTS: readonly PresetOutputContract[] = EXPORT_PRESETS.map(
  (preset) => PRESET_OUTPUT_CONTRACTS[preset.id],
);

export function getPresetOutputContract(presetId: string): PresetOutputContract {
  return (
    PRESET_OUTPUT_CONTRACTS[presetId as ExportPresetId] ?? MASTER_16_9_CONTRACT
  );
}
