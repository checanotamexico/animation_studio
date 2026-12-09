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
  ALLOWED_ASSET_MIME_TYPES,
  MAX_ASSET_FILE_BYTES,
  sanitizeFilename,
  STUDIO_ASSETS_BUCKET,
} from "@/lib/domain/metadata";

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

const assetUploadMetaSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  name: z
    .string()
    .trim()
    .min(2, "El nombre del activo debe tener al menos 2 caracteres.")
    .max(140),
  type: z.enum(["CHARACTER", "SET", "PROP", "AUDIO"]),
  characterId: z
    .string()
    .optional()
    .transform((v) => (!v || v === "none" ? null : v))
    .refine(
      (v) =>
        v === null ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          v,
        ),
      { message: "Personaje asociado inválido." },
    ),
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
});

const uploadVersionMetaSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  assetGroupId: z.string().uuid("Grupo de activo inválido."),
  origin: z.string().trim().min(2, "Indica el origen / procedencia (FR-013)."),
  licenseType: z
    .string()
    .trim()
    .min(2, "Indica el tipo de licencia (FR-013).")
    .max(200),
  sourceAttribution: z
    .string()
    .trim()
    .min(2, "Indica la atribución / fuente (FR-013).")
    .max(240),
  consentConfirmed: z
    .string()
    .optional()
    .refine((v) => v === "true" || v === "on", {
      message: "Debes confirmar el consentimiento de licencia (FR-013).",
    }),
  consentNotes: z.string().trim().max(400).optional().default(""),
});

function validateUploadedFile(file: FormDataEntryValue | null): {
  file?: File;
  error?: string;
} {
  if (!file || !(file instanceof File) || file.size === 0) {
    return { error: "Debes adjuntar un archivo válido (PNG, JPEG, WEBP, WAV o MP3)." };
  }

  if (file.size > MAX_ASSET_FILE_BYTES) {
    return {
      error: "El archivo supera el límite máximo permitido de 25 MB.",
    };
  }

  const mime = file.type.toLowerCase();
  const isAllowed = (ALLOWED_ASSET_MIME_TYPES as readonly string[]).includes(
    mime,
  );
  if (!isAllowed) {
    return {
      error: `Formato no permitido (${file.type || "desconocido"}). Solo se permiten PNG, JPEG, WEBP, WAV y MP3.`,
    };
  }

  return { file };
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

export async function uploadAssetAction(
  _prevState: AssetActionState,
  formData: FormData,
): Promise<AssetActionState> {
  const parsed = assetUploadMetaSchema.safeParse({
    projectId: formData.get("projectId"),
    name: formData.get("name"),
    type: formData.get("type"),
    characterId: formData.get("characterId") ?? "",
    origin: formData.get("origin"),
    licenseType: formData.get("licenseType"),
    sourceAttribution: formData.get("sourceAttribution"),
    consentConfirmed: formData.get("consentConfirmed") ?? "",
    consentNotes: formData.get("consentNotes") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  const fileCheck = validateUploadedFile(formData.get("file"));
  if (fileCheck.error || !fileCheck.file) {
    return { error: fileCheck.error ?? "Archivo inválido." };
  }
  const file = fileCheck.file;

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

    const assetGroupId = crypto.randomUUID();
    const safeName = sanitizeFilename(file.name);
    const storagePath = `${workspaceId}/${parsed.data.projectId}/${assetGroupId}/v1/${Date.now()}-${safeName}`;
    const arrayBuffer = await file.arrayBuffer();

    const { error: uploadError } = await supabase.storage
      .from(STUDIO_ASSETS_BUCKET)
      .upload(storagePath, arrayBuffer, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) {
      return {
        error: `Error subiendo archivo a Storage (${STUDIO_ASSETS_BUCKET}): ${uploadError.message}`,
      };
    }

    const licenseInfo = {
      origin: parsed.data.origin,
      license_type: parsed.data.licenseType,
      source_attribution: parsed.data.sourceAttribution,
      consent_confirmed: true,
      consent_notes: parsed.data.consentNotes,
    };

    const { data: asset, error: insertError } = await supabase
      .from("assets")
      .insert({
        project_id: parsed.data.projectId,
        character_id: parsed.data.characterId,
        asset_group_id: assetGroupId,
        name: parsed.data.name,
        type: parsed.data.type,
        uri: storagePath,
        format: file.type,
        license_info: licenseInfo,
        version_number: 1,
        is_approved: false,
        status: "DRAFT",
        created_by: user.id,
      })
      .select("*")
      .single();

    if (insertError || !asset) {
      // Limpieza de Storage si falla el registro en DB
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([storagePath]);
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
        origin: parsed.data.origin,
        license_type: parsed.data.licenseType,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/assets`);
    revalidatePath("/dashboard");

    return { success: true, assetId: asset.id, assetGroupId };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al subir el activo." };
  }
}

/**
 * Sube una nueva versión (`version_number + 1`) en estado `DRAFT` para un activo existente,
 * manteniendo intactas todas las versiones anteriores (especialmente las APPROVED - FR-011).
 */
export async function uploadAssetVersionAction(
  _prevState: AssetActionState,
  formData: FormData,
): Promise<AssetActionState> {
  const parsed = uploadVersionMetaSchema.safeParse({
    projectId: formData.get("projectId"),
    assetGroupId: formData.get("assetGroupId"),
    origin: formData.get("origin"),
    licenseType: formData.get("licenseType"),
    sourceAttribution: formData.get("sourceAttribution"),
    consentConfirmed: formData.get("consentConfirmed") ?? "",
    consentNotes: formData.get("consentNotes") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  const fileCheck = validateUploadedFile(formData.get("file"));
  if (fileCheck.error || !fileCheck.file) {
    return { error: fileCheck.error ?? "Archivo inválido." };
  }
  const file = fileCheck.file;

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      ASSET_EDIT_ROLES,
    );

    const { data: group, error: fetchError } = await supabase
      .from("assets")
      .select("id")
      .eq("project_id", parsed.data.projectId)
      .eq("asset_group_id", parsed.data.assetGroupId)
      .limit(1)
      .maybeSingle();

    if (fetchError || !group) {
      return { error: "No se encontró el activo base para versionar." };
    }

    // La ruta no lleva número de versión: el número lo asigna la base de
    // datos de forma atómica (create_asset_version, M-07).
    const safeName = sanitizeFilename(file.name);
    const storagePath = `${workspaceId}/${parsed.data.projectId}/${parsed.data.assetGroupId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
    const arrayBuffer = await file.arrayBuffer();

    const { error: uploadError } = await supabase.storage
      .from(STUDIO_ASSETS_BUCKET)
      .upload(storagePath, arrayBuffer, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) {
      return {
        error: `Error subiendo la nueva versión a Storage: ${uploadError.message}`,
      };
    }

    const licenseInfo = {
      origin: parsed.data.origin,
      license_type: parsed.data.licenseType,
      source_attribution: parsed.data.sourceAttribution,
      consent_confirmed: true,
      consent_notes: parsed.data.consentNotes,
    };

    const { data: asset, error: insertError } = await supabase.rpc(
      "create_asset_version",
      {
        p_asset_group_id: parsed.data.assetGroupId,
        p_uri: storagePath,
        p_format: file.type,
        p_license_info: licenseInfo,
      },
    );

    if (insertError || !asset) {
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([storagePath]);
      return {
        error: insertError?.message ?? "No se pudo registrar la nueva versión.",
      };
    }
    const nextVersion = asset.version_number;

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
        version_number: nextVersion,
        format: asset.format,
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
    return { error: "Error inesperado al subir la nueva versión." };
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
      .select("id, name, version_number, status")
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
        license_info: {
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
