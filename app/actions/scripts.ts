"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  requireProjectAccess,
  SCRIPT_EDIT_ROLES,
} from "@/lib/auth/permissions";

export interface ScriptActionResult {
  error?: string;
  success?: boolean;
  scriptId?: string;
  versionNumber?: number;
}

const saveNewVersionSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  title: z
    .string()
    .trim()
    .min(2, "El título del guion debe tener al menos 2 caracteres.")
    .max(160, "El título del guion es demasiado largo."),
  content: z
    .string()
    .trim()
    .min(1, "El contenido del guion no puede estar vacío."),
});

const updateDraftSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  scriptId: z.string().uuid("Guion inválido."),
  title: z
    .string()
    .trim()
    .min(2, "El título del guion debe tener al menos 2 caracteres.")
    .max(160, "El título del guion es demasiado largo."),
  content: z
    .string()
    .trim()
    .min(1, "El contenido del guion no puede estar vacío."),
});

const scriptTargetSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  scriptId: z.string().uuid("Guion inválido."),
  comments: z.string().trim().max(500).optional(),
});

/**
 * Crea una nueva versión histórica del guion (v1, v2, v3...) siempre en estado DRAFT,
 * sin sobrescribir ni borrar versiones anteriores (FR-007, FR-011).
 */
export async function createScriptVersionAction(input: {
  projectId: string;
  episodeId: string;
  title: string;
  content: string;
}): Promise<ScriptActionResult> {
  const parsed = saveNewVersionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user } = await requireProjectAccess(
      parsed.data.projectId,
      SCRIPT_EDIT_ROLES,
    );

    const { data: episode, error: epError } = await supabase
      .from("episodes")
      .select("id")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", parsed.data.projectId)
      .maybeSingle();

    if (epError || !episode) {
      return { error: "Episodio no encontrado en este proyecto." };
    }

    const { data: latestScript } = await supabase
      .from("scripts")
      .select("version_number")
      .eq("episode_id", parsed.data.episodeId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextVersion = (latestScript?.version_number ?? 0) + 1;

    const { data: created, error: insertError } = await supabase
      .from("scripts")
      .insert({
        episode_id: parsed.data.episodeId,
        version_number: nextVersion,
        title: parsed.data.title,
        content: parsed.data.content,
        status: "DRAFT",
        created_by: user.id,
      })
      .select("*")
      .single();

    if (insertError || !created) {
      return {
        error: insertError?.message ?? "No se pudo guardar la nueva versión.",
      };
    }

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return {
      success: true,
      scriptId: created.id,
      versionNumber: created.version_number,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al guardar nueva versión del guion." };
  }
}

/**
 * Actualiza el borrador actual de un guion.
 * Bloqueado si el guion está en estado APPROVED (FR-011) o OBSOLETE.
 */
export async function updateScriptDraftAction(input: {
  projectId: string;
  episodeId: string;
  scriptId: string;
  title: string;
  content: string;
}): Promise<ScriptActionResult> {
  const parsed = updateDraftSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireProjectAccess(
      parsed.data.projectId,
      SCRIPT_EDIT_ROLES,
    );

    const { data: existing, error: fetchError } = await supabase
      .from("scripts")
      .select("id, episode_id, version_number, status")
      .eq("id", parsed.data.scriptId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (fetchError || !existing) {
      return { error: "Versión de guion no encontrada." };
    }

    if (existing.status === "APPROVED") {
      return {
        error: `Guion v${existing.version_number} bloqueado (FR-011): una versión APPROVED es inmutable. Usa "Guardar como nueva versión" para crear v${existing.version_number + 1} en DRAFT.`,
      };
    }

    if (existing.status === "OBSOLETE") {
      return {
        error:
          "No se puede editar una versión obsoleta. Crea una nueva versión en DRAFT.",
      };
    }

    const { error: updateError } = await supabase
      .from("scripts")
      .update({
        title: parsed.data.title,
        content: parsed.data.content,
      })
      .eq("id", existing.id);

    if (updateError) {
      return { error: updateError.message };
    }

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return {
      success: true,
      scriptId: existing.id,
      versionNumber: existing.version_number,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al actualizar el borrador de guion." };
  }
}

export async function submitScriptForReviewAction(input: {
  projectId: string;
  episodeId: string;
  scriptId: string;
}): Promise<ScriptActionResult> {
  const parsed = scriptTargetSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireProjectAccess(
      parsed.data.projectId,
      SCRIPT_EDIT_ROLES,
    );

    const { data: existing, error: fetchError } = await supabase
      .from("scripts")
      .select("id, version_number, status, title")
      .eq("id", parsed.data.scriptId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (fetchError || !existing) {
      return { error: "Guion no encontrado." };
    }

    if (existing.status !== "DRAFT") {
      return {
        error: `Solo un guion en DRAFT puede enviarse a revisión (actual: ${existing.status}).`,
      };
    }

    const { error: updateError } = await supabase
      .from("scripts")
      .update({ status: "IN_REVIEW" })
      .eq("id", existing.id);

    if (updateError) {
      return { error: updateError.message };
    }

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return { success: true, scriptId: existing.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al enviar el guion a revisión." };
  }
}

/**
 * Aprueba una versión de guion (restringido a CREATIVE_DIRECTOR o PRODUCER_ADMIN).
 * Marca versiones APPROVED anteriores del mismo episodio como OBSOLETE,
 * registra la decisión en `reviews` y audita el evento.
 */
export async function approveScriptVersionAction(input: {
  projectId: string;
  episodeId: string;
  scriptId: string;
  comments?: string;
}): Promise<ScriptActionResult> {
  const parsed = scriptTargetSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireProjectAccess(
      parsed.data.projectId,
      APPROVAL_ROLES,
    );

    const { data: target, error: fetchError } = await supabase
      .from("scripts")
      .select("id, episode_id, version_number, title, status")
      .eq("id", parsed.data.scriptId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (fetchError || !target) {
      return { error: "Versión de guion no encontrada." };
    }

    if (target.status === "APPROVED") {
      return { success: true, scriptId: target.id };
    }

    if (target.status === "OBSOLETE") {
      return {
        error:
          "No se puede aprobar una versión obsoleta. Crea una nueva versión en DRAFT.",
      };
    }

    const { error } = await supabase.rpc("approve_review_target", {
      p_target_type: "SCRIPT",
      p_target_id: target.id,
      p_comments: parsed.data.comments ||
        `Guion v${target.version_number} aprobado y bloqueado (FR-011).`,
    });
    if (error) return { error: error.message };

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );
    revalidatePath("/dashboard");

    return {
      success: true,
      scriptId: target.id,
      versionNumber: target.version_number,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al aprobar la versión del guion." };
  }
}
