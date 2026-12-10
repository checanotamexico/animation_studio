import type { AssetType } from "@/types/database";

/**
 * Reglas de archivos de producción (WP-4.1/4.2, FR-009).
 * Puro y sin dependencias de servidor: lo usan el navegador (validación previa
 * a la carga directa) y las acciones de servidor (validación definitiva).
 */

export type MediaCategory =
  | "image"
  | "audio"
  | "video"
  | "model"
  | "rig"
  | "subtitle"
  | "document";

const MB = 1024 * 1024;

export interface MediaCategoryRule {
  label: string;
  extensions: Record<string, string>; // extensión → tipo MIME guardado
  maxBytes: number;
}

export const MEDIA_CATEGORIES: Record<MediaCategory, MediaCategoryRule> = {
  image: {
    label: "Imagen",
    extensions: { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" },
    maxBytes: 25 * MB,
  },
  audio: {
    label: "Audio",
    extensions: { wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac" },
    maxBytes: 100 * MB,
  },
  video: {
    label: "Video",
    extensions: { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" },
    maxBytes: 500 * MB,
  },
  model: {
    label: "Modelo 3D",
    extensions: {
      glb: "model/gltf-binary",
      gltf: "model/gltf+json",
      fbx: "application/octet-stream",
      usd: "application/octet-stream",
      usda: "application/octet-stream",
      usdc: "application/octet-stream",
      usdz: "application/octet-stream",
    },
    maxBytes: 200 * MB,
  },
  rig: {
    label: "Rig",
    extensions: {
      fbx: "application/octet-stream",
      glb: "model/gltf-binary",
      blend: "application/octet-stream",
      ma: "application/octet-stream",
      mb: "application/octet-stream",
      zip: "application/zip",
    },
    maxBytes: 200 * MB,
  },
  subtitle: {
    label: "Subtítulos",
    extensions: { srt: "application/x-subrip", vtt: "text/vtt" },
    maxBytes: 2 * MB,
  },
  document: {
    label: "Documento",
    extensions: { pdf: "application/pdf" },
    maxBytes: 10 * MB,
  },
};

export const ASSET_TYPE_MEDIA: Record<AssetType, MediaCategory[]> = {
  CHARACTER: ["image", "model"],
  SET: ["image", "model", "video"],
  PROP: ["image", "model"],
  AUDIO: ["audio"],
  RENDER: ["image", "video"],
  VIDEO: ["video"],
  MODEL_3D: ["model"],
  RIG: ["rig"],
  SUBTITLE: ["subtitle"],
  OTHER: ["image", "audio", "video", "model", "subtitle", "document"],
};

/** Tipos que se pueden subir desde la biblioteca (todos). */
export const UPLOADABLE_ASSET_TYPES = Object.keys(ASSET_TYPE_MEDIA) as AssetType[];

export function fileExtension(filename: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(filename.trim());
  return match ? match[1].toLowerCase() : "";
}

export interface ResolvedMedia {
  category: MediaCategory;
  extension: string;
  contentType: string;
  maxBytes: number;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Extensiones aceptadas por un tipo de activo, para el atributo `accept`. */
export function acceptForAssetType(type: AssetType): string {
  const exts = new Set<string>();
  for (const category of ASSET_TYPE_MEDIA[type]) {
    for (const ext of Object.keys(MEDIA_CATEGORIES[category].extensions)) {
      exts.add(`.${ext}`);
    }
  }
  return [...exts].join(",");
}

export function describeAllowedFiles(type: AssetType): string {
  return ASSET_TYPE_MEDIA[type]
    .map((category) => {
      const rule = MEDIA_CATEGORIES[category];
      const exts = Object.keys(rule.extensions).map((e) => e.toUpperCase()).join(", ");
      return `${rule.label}: ${exts} (máx. ${formatBytes(rule.maxBytes)})`;
    })
    .join(" · ");
}

/**
 * Valida un archivo contra el tipo de activo por extensión y tamaño.
 * El tipo MIME guardado se decide aquí (no se confía en el del navegador).
 */
export function resolveMediaForAssetType(
  type: AssetType,
  filename: string,
  size: number,
): { media?: ResolvedMedia; error?: string } {
  if (!Number.isFinite(size) || size <= 0) {
    return { error: "El archivo está vacío." };
  }
  const extension = fileExtension(filename);
  if (!extension) {
    return { error: "El archivo no tiene extensión; no se puede identificar su formato." };
  }
  for (const category of ASSET_TYPE_MEDIA[type]) {
    const rule = MEDIA_CATEGORIES[category];
    const contentType = rule.extensions[extension];
    if (!contentType) continue;
    if (size > rule.maxBytes) {
      return {
        error: `${rule.label} de ${formatBytes(size)}: supera el máximo de ${formatBytes(rule.maxBytes)}.`,
      };
    }
    return { media: { category, extension, contentType, maxBytes: rule.maxBytes } };
  }
  return {
    error: `Formato .${extension} no permitido para este tipo de activo. Permitidos: ${describeAllowedFiles(type)}.`,
  };
}

/** Categoría de un formato guardado (MIME o extensión) para elegir la vista previa. */
export function mediaCategoryOf(format: string | null | undefined, uri?: string | null): MediaCategory | null {
  const f = (format ?? "").toLowerCase();
  if (f.startsWith("image/") && f !== "image/svg+xml") return "image";
  if (f === "image/svg+xml") return "image";
  if (f.startsWith("audio/")) return "audio";
  if (f.startsWith("video/")) return "video";
  if (f.startsWith("model/")) return "model";
  if (f === "text/vtt" || f === "application/x-subrip") return "subtitle";
  if (f === "application/pdf") return "document";
  const ext = fileExtension(uri ?? "");
  for (const [category, rule] of Object.entries(MEDIA_CATEGORIES) as [MediaCategory, MediaCategoryRule][]) {
    if (ext && rule.extensions[ext]) return category;
  }
  return null;
}

export function isVideoFormat(format: string | null | undefined): boolean {
  return mediaCategoryOf(format) === "video";
}

/** glTF se previsualiza en el navegador; FBX/USD se descargan. */
export function isPreviewableModel(format: string | null | undefined, uri?: string | null): boolean {
  const f = (format ?? "").toLowerCase();
  if (f === "model/gltf-binary" || f === "model/gltf+json") return true;
  const ext = fileExtension(uri ?? "");
  return ext === "glb" || ext === "gltf";
}

/**
 * Ruta de Storage para una carga directa. El primer segmento es el workspace
 * (lo exigen las políticas del bucket) y el tercero el grupo del activo.
 */
export function buildAssetUploadPath(
  workspaceId: string,
  projectId: string,
  assetGroupId: string,
  safeFilename: string,
  now: number,
  nonce: string,
): string {
  return `${workspaceId}/${projectId}/${assetGroupId}/${now}-${nonce}-${safeFilename}`;
}

/** Verifica que una ruta recibida del navegador sea la emitida para ese grupo. */
export function isAssetUploadPathFor(
  path: string,
  workspaceId: string,
  projectId: string,
  assetGroupId: string,
): boolean {
  const prefix = `${workspaceId}/${projectId}/${assetGroupId}/`;
  if (!path.startsWith(prefix)) return false;
  const rest = path.slice(prefix.length);
  return /^\d{10,}-[0-9a-f]{8}-[A-Za-z0-9._-]+$/.test(rest) && !rest.includes("..");
}
