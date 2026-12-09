export type ExportPresetId =
  | "MASTER_1080P_MP4"
  | "SOCIAL_VERTICAL_9_16"
  | "PRODUCTION_BUNDLE_JSON";

export type ExportDestinationId =
  | "INTERNAL_MASTER"
  | "YOUTUBE"
  | "TIKTOK_REELS";

export interface ExportPresetDefinition {
  id: ExportPresetId;
  label: string;
  description: string;
  format: string;
  resolution: string;
  aspectRatio: string;
  defaultDestination: ExportDestinationId;
}

export const EXPORT_PRESETS: ExportPresetDefinition[] = [
  {
    id: "MASTER_1080P_MP4",
    label: "Master Broadcast 1080p (16:9)",
    description:
      "Ensamble oficial en alta definición 16:9 listo para distribución YouTube/TV más paquete de trazabilidad JSON.",
    format: "MP4 + JSON Bundle",
    resolution: "1920x1080",
    aspectRatio: "16:9",
    defaultDestination: "INTERNAL_MASTER",
  },
  {
    id: "SOCIAL_VERTICAL_9_16",
    label: "Distribución Social Vertical (9:16)",
    description:
      "Adaptación vertical 1080x1920 para Reels, TikTok y YouTube Shorts con manifiesto de derechos adjunto.",
    format: "MP4 Vertical + JSON Bundle",
    resolution: "1080x1920",
    aspectRatio: "9:16",
    defaultDestination: "TIKTOK_REELS",
  },
  {
    id: "PRODUCTION_BUNDLE_JSON",
    label: "Paquete de Producción Completo",
    description:
      "Archivo integral de entrega con línea de tiempo, guion aprobado, prompts, proveedores, activos, licencias y aprobadores.",
    format: "JSON Production Bundle",
    resolution: "Source / Multi-format",
    aspectRatio: "Master Source",
    defaultDestination: "YOUTUBE",
  },
];

export const EXPORT_DESTINATION_LABELS: Record<ExportDestinationId, string> = {
  INTERNAL_MASTER: "Archivo Master Interno",
  YOUTUBE: "YouTube / Streaming 16:9",
  TIKTOK_REELS: "TikTok / Reels / Shorts 9:16",
};

export function getExportPreset(id: string): ExportPresetDefinition {
  return (
    EXPORT_PRESETS.find((p) => p.id === id) ?? EXPORT_PRESETS[0]
  );
}
