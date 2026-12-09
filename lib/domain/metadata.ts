import type {
  AssetStatus,
  AssetType,
  EpisodeStatus,
  GenerationTaskStatus,
  GenerationTaskType,
  Json,
  SceneStatus,
  ScriptStatus,
} from "@/types/database";

export interface CreativeBrief {
  objective: string;
  audience: string;
  tone: string;
  constraints: string;
}

export interface LockedTraits {
  color_palette: string;
  base_outfit: string;
  visual_style: string;
  do_not_change: string;
}

export interface VoiceConfig {
  tone: string;
  pace: string;
  accent: string;
  reference_notes: string;
}

export type LicenseOrigin =
  | "ORIGINAL_STUDIO"
  | "LICENSED_STOCK"
  | "CLIENT_PROVIDED"
  | "PUBLIC_DOMAIN"
  | "SYNTHETIC_INTERNAL";

export interface LicenseInfo {
  origin: string;
  license_type: string;
  source_attribution: string;
  consent_confirmed: boolean;
  consent_notes?: string;
}

export const LICENSE_ORIGIN_LABELS: Record<LicenseOrigin, string> = {
  ORIGINAL_STUDIO: "Producción original del estudio",
  LICENSED_STOCK: "Stock / Banco con licencia comercial",
  CLIENT_PROVIDED: "Provisto por cliente con cesión",
  PUBLIC_DOMAIN: "Dominio público / CC0",
  SYNTHETIC_INTERNAL: "Referencia interna / boceto técnico",
};

export const STUDIO_ASSETS_BUCKET = "studio-assets";

export const ALLOWED_ASSET_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
] as const;

export const MAX_ASSET_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export const EPISODE_STATUS_ORDER: EpisodeStatus[] = [
  "DRAFT",
  "IN_PREP",
  "IN_PRODUCTION",
  "IN_REVIEW",
  "APPROVED",
  "EXPORTED",
];

export const SCENE_STATUS_ORDER: SceneStatus[] = [
  "DRAFT",
  "READY_TO_GENERATE",
  "GENERATING",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
];

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  CHARACTER: "Personaje",
  SET: "Escenario / Set",
  PROP: "Prop / Objeto",
  AUDIO: "Audio / Voz",
  RENDER: "Render",
};

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  DRAFT: "Borrador",
  IN_REVIEW: "En revisión",
  APPROVED: "Aprobado",
  OBSOLETE: "Obsoleto",
};

export const SCRIPT_STATUS_LABELS: Record<ScriptStatus, string> = {
  DRAFT: "Borrador",
  IN_REVIEW: "En revisión",
  APPROVED: "Aprobado",
  OBSOLETE: "Obsoleto",
};

export const TASK_TYPE_LABELS: Record<GenerationTaskType, string> = {
  IMAGE_CONCEPT: "Concepto Visual (Imagen)",
  TEXT_SCRIPT: "Guion / Diálogo (Texto)",
  VOICE_AUDIO: "Voz / Locución (Audio)",
  VIDEO_CLIP: "Clip Animado (Video)",
};

export const TASK_STATUS_LABELS: Record<GenerationTaskStatus, string> = {
  QUEUED: "En cola",
  RUNNING: "Ejecutando",
  COMPLETED: "Completado",
  FAILED: "Fallido",
  CANCELLED: "Cancelado",
};

function asObject(value: Json | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseCreativeBrief(value: Json | null | undefined): CreativeBrief {
  const obj = asObject(value);
  return {
    objective: asString(obj.objective),
    audience: asString(obj.audience),
    tone: asString(obj.tone),
    constraints: asString(obj.constraints),
  };
}

export function parseLockedTraits(value: Json | null | undefined): LockedTraits {
  const obj = asObject(value);
  return {
    color_palette: asString(obj.color_palette),
    base_outfit: asString(obj.base_outfit),
    visual_style: asString(obj.visual_style),
    do_not_change: asString(obj.do_not_change),
  };
}

export function parseVoiceConfig(value: Json | null | undefined): VoiceConfig {
  const obj = asObject(value);
  return {
    tone: asString(obj.tone),
    pace: asString(obj.pace),
    accent: asString(obj.accent),
    reference_notes: asString(obj.reference_notes),
  };
}

export function parseLicenseInfo(value: Json | null | undefined): LicenseInfo {
  const obj = asObject(value);
  return {
    origin: asString(obj.origin),
    license_type: asString(obj.license_type),
    source_attribution: asString(obj.source_attribution),
    consent_confirmed: Boolean(obj.consent_confirmed),
    consent_notes: asString(obj.consent_notes) || undefined,
  };
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

export function isImageFormat(format: string | null | undefined): boolean {
  if (!format) return false;
  return (
    format.startsWith("image/") ||
    ["png", "jpg", "jpeg", "webp", "svg"].includes(format.toLowerCase())
  );
}

export function isAudioFormat(format: string | null | undefined): boolean {
  if (!format) return false;
  return format.startsWith("audio/") || ["wav", "mp3", "mpeg"].includes(format.toLowerCase());
}

export function sanitizeFilename(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return base || "asset-file";
}
