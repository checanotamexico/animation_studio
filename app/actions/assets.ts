"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  APPROVAL_ROLES,
  ASSET_EDIT_ROLES,
  AuthorizationError,
  requireProjectAccess,
  REVIEW_DECISION_ROLES,
} from "@/lib/auth/permissions";
import {
  sanitizeFilename,
  STUDIO_ASSETS_BUCKET,
} from "@/lib/domain/metadata";
import {
  buildAssetUploadPath,
  fileExtension,
  isAssetUploadPathFor,
  resolveMediaForAssetType,
  UPLOADABLE_ASSET_TYPES,
} from "@/lib/domain/media";
import { createUploadTicket, verifyUploadedObject } from "@/lib/storage/uploads";
import type { AssetType } from "@/types/database";

export interface AssetActionState {
  error?: string;
  success?: boolean;
  assetId?: string;
  assetGroupId?: string;
}

const characterSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  name: z
    .string()
    .trim()
    .min(2, "El nombre del personaje debe tener al menos 2 caracteres.")
    .max(120),
  colorPalette: z
    .string()
    .trim()
    .min(2, "Define la paleta de color bloqueada del personaje.")
    .max(300),
  baseOutfit: z
    .string()
    .trim()
    .min(2, "Define la vestimenta base bloqueada.")
    .max(400),
  visualStyle: z
    .string()
    .trim()
    .min(2, "Define el estilo visual / proporciones bloqueadas.")
    .max(400),
  doNotChange: z.string().trim().max(500).optional().default(""),
  voiceTone: z
    .string()
    .trim()
    .min(2, "Define el tono de voz del personaje.")
    .max(200),
  voicePace: z.string().trim().max(150).optional().default(""),
  voiceAccent: z.string().trim().max(150).optional().default(""),
  voiceReferenceNotes: z.string().trim().max(500).optional().default(""),
});

const licenseFieldsSchema = z
  .object({
    origin: z
      .string()
      .trim()
      .min(2, "Indica el origen / procedencia del activo (FR-013)."),
    licenseType: z
      .string()
      .trim()
      .min(2, "Indica el tipo de licencia del activo (FR-013).")
      .max(200),
    sourceAttribution: z
      .string()
      .trim()
      .min(2, "Indica el autor, proveedor o fuente de procedencia (FR-013).")
      .max(240),
    consentConfirmed: z
      .string()
      .optional()
      .refine((v) => v === "true" || v === "on", {
        message:
          "Debes confirmar el consentimiento y derechos de uso comercial antes de subir el activo (FR-013).",
      }),
    consentNotes: z.string().trim().max(400).optional().default(""),
    representsRealPerson: z
      .string()
      .optional()
      .transform((v) => v === "true" || v === "on"),
    consentDocumentPath: z.string().trim().max(600).optional().default(""),
    consentScope: z.string().trim().max(400).optional().default(""),
    consentValidUntil: z
      .string()
      .trim()
      .optional()
      .default("")
      .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), {
        message: "La vigencia del consentimiento debe ser una fecha válida.",
      }),
  })
  .superRefine((v, ctx) => {
    if (!v.representsRealPerson) return;
    if (!v.consentDocumentPath) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "La voz o imagen de una persona real exige adjuntar el documento de consentimiento firmado (WP-4.5).",
      });
    }
    if (!v.consentScope) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Indica el alcance del consentimiento (uso autorizado).",
      });
    }
  });

type LicenseFields = z.infer<typeof licenseFieldsSchema>;

function readLicenseFields(formData: FormData) {
  return licenseFieldsSchema.safeParse({
    origin: formData.get("origin"),
    licenseType: formData.get("licenseType"),
    sourceAttribution: formData.get("sourceAttribution"),
    consentConfirmed: formData.get("consentConfirmed") ?? "",
    consentNotes: formData.get("consentNotes") ?? "",
    representsRealPerson: formData.get("representsRealPerson") ?? "",
    consentDocumentPath: formData.get("consentDocumentPath") ?? "",
    consentScope: formData.get("consentScope") ?? "",
    consentValidUntil: formData.get("consentValidUntil") ?? "",
  });
}

function buildLicenseInfo(fields: LicenseFields) {
  return {
    origin: fields.origin,
    license_type: fields.licenseType,
    source_attribution: fields.sourceAttribution,
    consent_confirmed: true,
    consent_notes: fields.consentNotes,
    represents_real_person: fields.representsRealPerson,
    ...(fields.representsRealPerson
      ? {
          consent_document_uri: fields.consentDocumentPath,
          consent_scope: fields.consentScope,
          consent_valid_until: fields.consentValidUntil || null,
        }
      : {}),
  };
}

const uuidSchema = z.string().uuid();

const assetUploadMetaSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  assetGroupId: z.string().uuid("Carga inválida: vuelve a seleccionar el archivo."),
  name: z
    .string()
    .trim()
    .min(2, "El nombre del activo debe tener al menos 2 caracteres.")
    .max(140),
  type: z.enum(UPLOADABLE_ASSET_TYPES as [AssetType, ...AssetType[]]),
  characterId: z
    .string()
    .optional()
    .transform((v) => (!v || v === "none" ? null : v))
    .refine((v) => v === null || uuidSchema.safeParse(v).success, {
      message: "Personaje asociado inválido.",
    }),
  uploadPath: z.string().min(1, "Sube el archivo antes de registrar el activo."),
  originalFilename: z.string().trim().min(1, "Sube el archivo antes de registrar el activo."),
});

const uploadVersionMetaSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  assetGroupId: z.string().uuid("Grupo de activo inválido."),
  uploadPath: z.string().min(1, "Sube el archivo de la nueva versión."),
  originalFilename: z.string().trim().min(1, "Sube el archivo de la nueva versión."),
});

/**
 * Comprueba que la ruta subida es la que se emitió para el grupo, que el
 * objeto existe y que su formato y tamaño corresponden al tipo de activo.
 */
async function verifyAssetFile(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  workspaceId: string,
  projectId: string,
  assetGroupId: string,
  type: AssetType,
  uploadPath: string,
  originalFilename: string,
): Promise<{ contentType?: string; size?: number; error?: string }> {
  if (!isAssetUploadPathFor(uploadPath, workspaceId, projectId, assetGroupId)) {
    return { error: "La ruta del archivo no corresponde a este activo. Vuelve a subirlo." };
  }
  // La extensión manda: la del nombre original y la de la ruta deben coincidir.
  if (fileExtension(originalFilename) !== fileExtension(uploadPath)) {
    return { error: "El archivo subido no coincide con el seleccionado." };
  }
  const resolved = resolveMediaForAssetType(type, uploadPath, 1);
  if (resolved.error || !resolved.media) {
    return { error: resolved.error ?? "Formato no permitido." };
  }
  const check = await verifyUploadedObject(supabase, uploadPath, {
    contentType: resolved.media.contentType,
    maxBytes: resolved.media.maxBytes,
  });
  if (check.error) return { error: check.error };
  return { contentType: resolved.media.contentType, size: check.size };
}

async function verifyConsentDocument(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  workspaceId: string,
  projectId: string,
  assetGroupId: string,
  fields: LicenseFields,
): Promise<string | null> {
  if (!fields.representsRealPerson) return null;
  if (!isAssetUploadPathFor(fields.consentDocumentPath, workspaceId, projectId, assetGroupId)) {
    return "El documento de consentimiento no corresponde a este activo. Vuelve a adjuntarlo.";
  }
  const resolved = resolveMediaForAssetType("OTHER", fields.consentDocumentPath, 1);
  if (resolved.media?.category !== "document") {
    return "El consentimiento debe ser un PDF.";
  }
  const check = await verifyUploadedObject(supabase, fields.consentDocumentPath, {
    contentType: resolved.media.contentType,
    maxBytes: resolved.media.maxBytes,
  });
  return check.error ?? null;
}

export async function createCharacterAction(
  _prevState: AssetActionState,
  formData: FormData,
): Promise<AssetActionState> {
  const parsed = characterSchema.safeParse({
    projectId: formData.get("projectId"),
    name: formData.get("name"),
    colorPalette: formData.get("colorPalette"),
    baseOutfit: formData.get("baseOutfit"),
    visualStyle: formData.get("visualStyle"),
    doNotChange: formData.get("doNotChange") ?? "",
    voiceTone: formData.get("voiceTone"),
    voicePace: formData.get("voicePace") ?? "",
    voiceAccent: formData.get("voiceAccent") ?? "",
    voiceReferenceNotes: formData.get("voiceReferenceNotes") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      ASSET_EDIT_ROLES,
    );

    const { data: character, error } = await supabase
      .from("characters")
      .insert({
        project_id: parsed.data.projectId,
        name: parsed.data.name,
        locked_traits: {
          color_palette: parsed.data.colorPalette,
          base_outfit: parsed.data.baseOutfit,
          visual_style: parsed.data.visualStyle,
          do_not_change: parsed.data.doNotChange,
        },
        voice_config: {
          tone: parsed.data.voiceTone,
          pace: parsed.data.voicePace,
          accent: parsed.data.voiceAccent,
          reference_notes: parsed.data.voiceReferenceNotes,
        },
        created_by: user.id,
      })
      .select("*")
      .single();

    if (error || !character) {
      return { error: error?.message ?? "No se pudo crear el personaje." };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "CHARACTER_CREATED",
      entityType: "character",
      entityId: character.id,
      metadata: {
        project_id: parsed.data.projectId,
        name: character.name,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/assets`);
    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al crear el personaje." };
  }
}

export interface UploadTicketResult {
  error?: string;
  assetGroupId?: string;
  path?: string;
  signedUrl?: string;
  token?: string;
  contentType?: string;
}

/**
 * WP-4.1: prepara la carga directa del navegador a Storage. Valida rol,
 * formato y tamaño por tipo de activo y emite una URL firmada de un solo uso
 * para una ruta decidida por el servidor.
 */
export async function requestAssetUploadAction(input: {
  projectId: string;
  type?: AssetType;
  assetGroupId?: string | null;
  filename: string;
  size: number;
  purpose?: "asset" | "consent";
}): Promise<UploadTicketResult> {
  if (!uuidSchema.safeParse(input.projectId).success) {
    return { error: "Proyecto inválido." };
  }
  if (input.assetGroupId && !uuidSchema.safeParse(input.assetGroupId).success) {
    return { error: "Grupo de activo inválido." };
  }

  try {
    const { supabase, workspaceId } = await requireProjectAccess(
      input.projectId,
      ASSET_EDIT_ROLES,
    );

    let type: AssetType | undefined = input.type;
    let assetGroupId = input.assetGroupId ?? null;

    if (assetGroupId) {
      const { data: group } = await supabase
        .from("assets")
        .select("type")
        .eq("project_id", input.projectId)
        .eq("asset_group_id", assetGroupId)
        .limit(1)
        .maybeSingle();
      // Un grupo nuevo (primera carga) aún no existe: se acepta solo con tipo.
      if (group) type = group.type;
    } else {
      assetGroupId = crypto.randomUUID();
    }

    const purpose = input.purpose ?? "asset";
    const ruleType: AssetType = purpose === "consent" ? "OTHER" : (type ?? "OTHER");
    if (purpose === "asset" && !type) {
      return { error: "Selecciona el tipo de activo antes de subir el archivo." };
    }
    const resolved = resolveMediaForAssetType(ruleType, input.filename, input.size);
    if (resolved.error || !resolved.media) {
      return { error: resolved.error ?? "Archivo no permitido." };
    }
    if (purpose === "consent" && resolved.media.category !== "document") {
      return { error: "El consentimiento debe ser un PDF." };
    }

    const safeName = sanitizeFilename(input.filename);
    const path = buildAssetUploadPath(
      workspaceId,
      input.projectId,
      assetGroupId,
      safeName,
      Date.now(),
      crypto.randomUUID().replace(/-/g, "").slice(0, 8),
    );
    const { ticket, error } = await createUploadTicket(supabase, path, resolved.media.contentType);
    if (error || !ticket) return { error: error ?? "No se pudo preparar la carga." };

    return { assetGroupId, ...ticket };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al preparar la carga." };
  }
}

export async function uploadAssetAction(
  _prevState: AssetActionState,
  formData: FormData,
): Promise<AssetActionState> {
  const parsed = assetUploadMetaSchema.safeParse({
    projectId: formData.get("projectId"),
    assetGroupId: formData.get("assetGroupId"),
    name: formData.get("name"),
    type: formData.get("type"),
    characterId: formData.get("characterId") ?? "",
    uploadPath: formData.get("uploadPath") ?? "",
    originalFilename: formData.get("originalFilename") ?? "",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  const license = readLicenseFields(formData);
  if (!license.success) {
    return { error: license.error.issues[0]?.message ?? "Datos de licencia inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      ASSET_EDIT_ROLES,
    );

    if (parsed.data.characterId) {
      const { data: charRow } = await supabase
        .from("characters")
        .select("id")
        .eq("id", parsed.data.characterId)
        .eq("project_id", parsed.data.projectId)
        .maybeSingle();
      if (!charRow) {
        return { error: "El personaje seleccionado no pertenece a este proyecto." };
      }
    }

    const { data: existing } = await supabase
      .from("assets")
      .select("id")
      .eq("asset_group_id", parsed.data.assetGroupId)
      .limit(1)
      .maybeSingle();
    if (existing) {
      return { error: "Este archivo ya se registró. Sube uno nuevo para crear otro activo." };
    }

    const assetGroupId = parsed.data.assetGroupId;
    const file = await verifyAssetFile(
      supabase,
      workspaceId,
      parsed.data.projectId,
      assetGroupId,
      parsed.data.type,
      parsed.data.uploadPath,
      parsed.data.originalFilename,
    );
    if (file.error || !file.contentType) {
      return { error: file.error ?? "Archivo inválido." };
    }
    const consentError = await verifyConsentDocument(
      supabase,
      workspaceId,
      parsed.data.projectId,
      assetGroupId,
      license.data,
    );
    if (consentError) return { error: consentError };

    const { data: asset, error: insertError } = await supabase
      .from("assets")
      .insert({
        project_id: parsed.data.projectId,
        character_id: parsed.data.characterId,
        asset_group_id: assetGroupId,
        name: parsed.data.name,
        type: parsed.data.type,
        uri: parsed.data.uploadPath,
        format: file.contentType,
        license_info: buildLicenseInfo(license.data),
        version_number: 1,
        is_approved: false,
        status: "DRAFT",
        created_by: user.id,
      })
      .select("*")
      .single();

    if (insertError || !asset) {
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([parsed.data.uploadPath]);
      return {
        error: insertError?.message ?? "No se pudo registrar el activo en base de datos.",
      };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "ASSET_UPLOADED",
      entityType: "asset",
      entityId: asset.id,
      metadata: {
        project_id: parsed.data.projectId,
        asset_group_id: assetGroupId,
        name: asset.name,
        type: asset.type,
        version_number: 1,
        format: asset.format,
        size_bytes: file.size ?? null,
        origin: license.data.origin,
        license_type: license.data.licenseType,
        represents_real_person: license.data.representsRealPerson,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/assets`);
    revalidatePath("/dashboard");

    return { success: true, assetId: asset.id, assetGroupId };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al registrar el activo." };
  }
}

/**
 * Registra una nueva versión (`version_number + 1`) en estado `DRAFT` para un
 * activo existente, con el archivo ya subido a Storage por carga directa.
 * Las versiones anteriores (en especial las APPROVED) quedan intactas (FR-011).
 */
export async function uploadAssetVersionAction(
  _prevState: AssetActionState,
  formData: FormData,
): Promise<AssetActionState> {
  const parsed = uploadVersionMetaSchema.safeParse({
    projectId: formData.get("projectId"),
    assetGroupId: formData.get("assetGroupId"),
    uploadPath: formData.get("uploadPath") ?? "",
    originalFilename: formData.get("originalFilename") ?? "",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  const license = readLicenseFields(formData);
  if (!license.success) {
    return { error: license.error.issues[0]?.message ?? "Datos de licencia inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      ASSET_EDIT_ROLES,
    );

    const { data: group, error: fetchError } = await supabase
      .from("assets")
      .select("id, type")
      .eq("project_id", parsed.data.projectId)
      .eq("asset_group_id", parsed.data.assetGroupId)
      .limit(1)
      .maybeSingle();

    if (fetchError || !group) {
      return { error: "No se encontró el activo base para versionar." };
    }

    const file = await verifyAssetFile(
      supabase,
      workspaceId,
      parsed.data.projectId,
      parsed.data.assetGroupId,
      group.type,
      parsed.data.uploadPath,
      parsed.data.originalFilename,
    );
    if (file.error || !file.contentType) {
      return { error: file.error ?? "Archivo inválido." };
    }
    const consentError = await verifyConsentDocument(
      supabase,
      workspaceId,
      parsed.data.projectId,
      parsed.data.assetGroupId,
      license.data,
    );
    if (consentError) return { error: consentError };

    const { data: asset, error: insertError } = await supabase.rpc(
      "create_asset_version",
      {
        p_asset_group_id: parsed.data.assetGroupId,
        p_uri: parsed.data.uploadPath,
        p_format: file.contentType,
        p_license_info: buildLicenseInfo(license.data),
      },
    );

    if (insertError || !asset) {
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([parsed.data.uploadPath]);
      return {
        error: insertError?.message ?? "No se pudo registrar la nueva versión.",
      };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "ASSET_VERSION_UPLOADED",
      entityType: "asset",
      entityId: asset.id,
      metadata: {
        project_id: parsed.data.projectId,
        asset_group_id: parsed.data.assetGroupId,
        name: asset.name,
        type: asset.type,
        version_number: asset.version_number,
        format: asset.format,
        size_bytes: file.size ?? null,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/assets`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/assets/${parsed.data.assetGroupId}`,
    );

    return {
      success: true,
      assetId: asset.id,
      assetGroupId: parsed.data.assetGroupId,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al registrar la nueva versión." };
  }
}

export async function submitAssetForReviewAction(input: {
  projectId: string;
  assetGroupId: string;
  assetId: string;
}): Promise<{ error?: string; success?: boolean }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      ASSET_EDIT_ROLES,
    );

    const { data: target } = await supabase
      .from("assets")
      .select("id, name, version_number, status")
      .eq("id", input.assetId)
      .eq("project_id", input.projectId)
      .maybeSingle();

    if (!target) {
      return { error: "Versión de activo no encontrada." };
    }

    if (target.status === "APPROVED") {
      return {
        error: `Activo v${target.version_number} bloqueado (FR-011): ya está APPROVED. Sube v${target.version_number + 1} en DRAFT.`,
      };
    }

    if (target.status !== "DRAFT") {
      return {
        error: `Solo un activo en DRAFT puede enviarse a revisión (actual: ${target.status}).`,
      };
    }

    const { error } = await supabase
      .from("assets")
      .update({ status: "IN_REVIEW" })
      .eq("id", target.id);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "ASSET_STATUS_CHANGED",
      entityType: "asset",
      entityId: target.id,
      metadata: {
        project_id: input.projectId,
        asset_group_id: input.assetGroupId,
        name: target.name,
        version_number: target.version_number,
        previous_status: "DRAFT",
        new_status: "IN_REVIEW",
      },
    });

    revalidatePath(`/dashboard/projects/${input.projectId}/assets`);
    revalidatePath(
      `/dashboard/projects/${input.projectId}/assets/${input.assetGroupId}`,
    );

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al enviar activo a revisión." };
  }
}

function revalidateAssetPaths(projectId: string, assetGroupId: string) {
  revalidatePath(`/dashboard/projects/${projectId}/assets`);
  revalidatePath(`/dashboard/projects/${projectId}/assets/${assetGroupId}`);
  revalidatePath(`/dashboard/projects/${projectId}/review`);
  revalidatePath("/dashboard/review");
  revalidatePath("/dashboard");
}

async function findProjectAsset(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  projectId: string,
  assetId: string,
) {
  const { data } = await supabase
    .from("assets")
    .select("id, asset_group_id, status")
    .eq("id", assetId)
    .eq("project_id", projectId)
    .maybeSingle();
  return data;
}

/**
 * Aprueba una versión de activo (solo CREATIVE_DIRECTOR o PRODUCER_ADMIN).
 * Requiere que esté en revisión (IN_REVIEW). La RPC `approve_asset_version`
 * registra la revisión y la auditoría en la misma transacción y, si el
 * workspace lo indica, marca como OBSOLETE la versión aprobada anterior.
 */
export async function approveAssetVersionAction(input: {
  projectId: string;
  assetGroupId: string;
  assetId: string;
  comments?: string;
}): Promise<{ error?: string; success?: boolean }> {
  try {
    const { supabase } = await requireProjectAccess(
      input.projectId,
      APPROVAL_ROLES,
    );

    const target = await findProjectAsset(supabase, input.projectId, input.assetId);
    if (!target) {
      return { error: "Versión de activo no encontrada." };
    }
    if (target.status === "APPROVED") {
      return { success: true };
    }

    const { error } = await supabase.rpc("approve_asset_version", {
      p_asset_id: target.id,
      p_comments: input.comments?.trim() || null,
    });
    if (error) {
      return { error: error.message };
    }

    revalidateAssetPaths(input.projectId, target.asset_group_id);
    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al aprobar el activo." };
  }
}

/**
 * Solicita cambios sobre una versión en revisión (FR-020). El comentario es
 * obligatorio y la versión vuelve a DRAFT para que el autor la corrija.
 */
export async function requestAssetChangesAction(input: {
  projectId: string;
  assetGroupId: string;
  assetId: string;
  comments: string;
}): Promise<{ error?: string; success?: boolean }> {
  const comments = (input.comments ?? "").trim();
  if (comments.length < 3) {
    return { error: "Explica qué cambios necesita el activo (mínimo 3 caracteres)." };
  }
  try {
    const { supabase } = await requireProjectAccess(
      input.projectId,
      REVIEW_DECISION_ROLES,
    );

    const target = await findProjectAsset(supabase, input.projectId, input.assetId);
    if (!target) {
      return { error: "Versión de activo no encontrada." };
    }

    const { error } = await supabase.rpc("request_asset_changes", {
      p_asset_id: target.id,
      p_comments: comments,
    });
    if (error) {
      return { error: error.message };
    }

    revalidateAssetPaths(input.projectId, target.asset_group_id);
    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al solicitar cambios." };
  }
}

/**
 * Actualiza metadatos de licencia/nombre SOLO cuando el activo NO está APPROVED.
 * Demuestra y refuerza FR-011 tanto en Server Action como en el trigger SQL.
 */
export async function updateAssetDraftLicenseAction(input: {
  projectId: string;
  assetGroupId: string;
  assetId: string;
  origin: string;
  licenseType: string;
  sourceAttribution: string;
  consentNotes?: string;
}): Promise<{ error?: string; success?: boolean }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      ASSET_EDIT_ROLES,
    );

    const { data: target } = await supabase
      .from("assets")
      .select("id, name, version_number, status, license_info")
      .eq("id", input.assetId)
      .eq("project_id", input.projectId)
      .maybeSingle();

    if (!target) {
      return { error: "Versión de activo no encontrada." };
    }

    if (target.status === "APPROVED") {
      return {
        error: `Versión aprobada bloqueada (FR-011): no se puede modificar license_info de v${target.version_number}. Sube la versión v${target.version_number + 1} en estado DRAFT.`,
      };
    }

    const { error } = await supabase
      .from("assets")
      .update({
        // Se conservan los datos de consentimiento de persona real (WP-4.5).
        license_info: {
          ...(target.license_info && typeof target.license_info === "object" && !Array.isArray(target.license_info)
            ? target.license_info
            : {}),
          origin: input.origin,
          license_type: input.licenseType,
          source_attribution: input.sourceAttribution,
          consent_confirmed: true,
          consent_notes: input.consentNotes ?? "",
        },
      })
      .eq("id", target.id);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "ASSET_UPDATED",
      entityType: "asset",
      entityId: target.id,
      metadata: {
        project_id: input.projectId,
        asset_group_id: input.assetGroupId,
        version_number: target.version_number,
      },
    });

    revalidatePath(
      `/dashboard/projects/${input.projectId}/assets/${input.assetGroupId}`,
    );

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al actualizar metadatos del activo." };
  }
}

/**
 * WP-4.2 (FR-008): edita la ficha de un personaje. La base de datos abre una
 * versión nueva en DRAFT y guarda la anterior en `character_versions`.
 */
export async function updateCharacterAction(
  _prevState: AssetActionState,
  formData: FormData,
): Promise<AssetActionState> {
  const characterId = z.string().uuid().safeParse(formData.get("characterId"));
  if (!characterId.success) return { error: "Personaje inválido." };

  const parsed = characterSchema.safeParse({
    projectId: formData.get("projectId"),
    name: formData.get("name"),
    colorPalette: formData.get("colorPalette"),
    baseOutfit: formData.get("baseOutfit"),
    visualStyle: formData.get("visualStyle"),
    doNotChange: formData.get("doNotChange") ?? "",
    voiceTone: formData.get("voiceTone"),
    voicePace: formData.get("voicePace") ?? "",
    voiceAccent: formData.get("voiceAccent") ?? "",
    voiceReferenceNotes: formData.get("voiceReferenceNotes") ?? "",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireProjectAccess(parsed.data.projectId, ASSET_EDIT_ROLES);
    const { data: updated, error } = await supabase
      .from("characters")
      .update({
        name: parsed.data.name,
        locked_traits: {
          color_palette: parsed.data.colorPalette,
          base_outfit: parsed.data.baseOutfit,
          visual_style: parsed.data.visualStyle,
          do_not_change: parsed.data.doNotChange,
        },
        voice_config: {
          tone: parsed.data.voiceTone,
          pace: parsed.data.voicePace,
          accent: parsed.data.voiceAccent,
          reference_notes: parsed.data.voiceReferenceNotes,
        },
      })
      .eq("id", characterId.data)
      .eq("project_id", parsed.data.projectId)
      .select("id")
      .maybeSingle();

    if (error) return { error: error.message };
    if (!updated) return { error: "Personaje no encontrado en este proyecto." };

    // La auditoría (CHARACTER_UPDATED) la registra el trigger de versionado.
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/assets`);
    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al actualizar el personaje." };
  }
}

/** Aprueba (o reabre) la versión vigente de la ficha de un personaje. */
export async function setCharacterStatusAction(input: {
  projectId: string;
  characterId: string;
  status: "APPROVED" | "DRAFT";
}): Promise<{ error?: string; success?: boolean }> {
  const ids = z
    .object({
      projectId: z.string().uuid(),
      characterId: z.string().uuid(),
      status: z.enum(["APPROVED", "DRAFT"]),
    })
    .safeParse(input);
  if (!ids.success) return { error: "Datos inválidos." };

  try {
    const { supabase } = await requireProjectAccess(ids.data.projectId, APPROVAL_ROLES);
    const { data: updated, error } = await supabase
      .from("characters")
      .update({ status: ids.data.status })
      .eq("id", ids.data.characterId)
      .eq("project_id", ids.data.projectId)
      .select("id")
      .maybeSingle();
    if (error) return { error: error.message };
    if (!updated) return { error: "Personaje no encontrado en este proyecto." };

    revalidatePath(`/dashboard/projects/${ids.data.projectId}/assets`);
    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al cambiar el estado del personaje." };
  }
}
