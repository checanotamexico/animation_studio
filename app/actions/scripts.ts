"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  requireProjectAccess,
  REVIEW_DECISION_ROLES,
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
  comments: z.string().trim().max(2000).optional(),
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
    const { supabase, user, workspaceId } = await requireProjectAccess(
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

    // Número de versión asignado de forma atómica en la base de datos (M-07).
    const { data: created, error: insertError } = await supabase.rpc(
      "create_script_version",
      {
        p_episode_id: parsed.data.episodeId,
        p_title: parsed.data.title,
        p_content: parsed.data.content,
      },
    );

    if (insertError || !created) {
      return {
        error: insertError?.message ?? "No se pudo guardar la nueva versión.",
      };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCRIPT_VERSION_CREATED",
      entityType: "script",
      entityId: created.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        version_number: created.version_number,
        title: created.title,
        status: created.status,
      },
    });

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
    const { supabase, user, workspaceId } = await requireProjectAccess(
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

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCRIPT_UPDATED",
      entityType: "script",
      entityId: existing.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        version_number: existing.version_number,
        title: parsed.data.title,
      },
    });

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
    const { supabase, user, workspaceId } = await requireProjectAccess(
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

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCRIPT_STATUS_CHANGED",
      entityType: "script",
      entityId: existing.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        version_number: existing.version_number,
        previous_status: "DRAFT",
        new_status: "IN_REVIEW",
      },
    });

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

function revalidateScriptPaths(projectId: string, episodeId: string) {
  revalidatePath(`/dashboard/projects/${projectId}/episodes/${episodeId}`);
  revalidatePath(`/dashboard/projects/${projectId}/review`);
  revalidatePath("/dashboard/review");
  revalidatePath("/dashboard");
}

/**
 * Aprueba una versión de guion en revisión (CREATIVE_DIRECTOR o
 * PRODUCER_ADMIN). La RPC `approve_script_version` marca la aprobada anterior
 * como OBSOLETE, aprueba, registra la revisión y audita en una sola
 * transacción (M-08).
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

    const target = await findEpisodeScript(supabase, parsed.data);
    if (!target) {
      return { error: "Versión de guion no encontrada." };
    }
    if (target.status === "APPROVED") {
      return { success: true, scriptId: target.id };
    }

    const { error } = await supabase.rpc("approve_script_version", {
      p_script_id: target.id,
      p_comments: parsed.data.comments || null,
    });
    if (error) {
      return { error: error.message };
    }

    revalidateScriptPaths(parsed.data.projectId, parsed.data.episodeId);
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

/**
 * Solicita cambios sobre un guion en revisión (FR-020): comentario
 * obligatorio; la versión vuelve a DRAFT.
 */
export async function requestScriptChangesAction(input: {
  projectId: string;
  episodeId: string;
  scriptId: string;
  comments: string;
}): Promise<ScriptActionResult> {
  const parsed = scriptTargetSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  const comments = parsed.data.comments ?? "";
  if (comments.length < 3) {
    return { error: "Explica qué cambios necesita el guion (mínimo 3 caracteres)." };
  }

  try {
    const { supabase } = await requireProjectAccess(
      parsed.data.projectId,
      REVIEW_DECISION_ROLES,
    );

    const target = await findEpisodeScript(supabase, parsed.data);
    if (!target) {
      return { error: "Versión de guion no encontrada." };
    }

    const { error } = await supabase.rpc("request_script_changes", {
      p_script_id: target.id,
      p_comments: comments,
    });
    if (error) {
      return { error: error.message };
    }

    revalidateScriptPaths(parsed.data.projectId, parsed.data.episodeId);
    return { success: true, scriptId: target.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al solicitar cambios al guion." };
  }
}

async function findEpisodeScript(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  input: { projectId: string; episodeId: string; scriptId: string },
) {
  const { data: episode } = await supabase
    .from("episodes")
    .select("id")
    .eq("id", input.episodeId)
    .eq("project_id", input.projectId)
    .maybeSingle();
  if (!episode) return null;
  const { data } = await supabase
    .from("scripts")
    .select("id, version_number, status")
    .eq("id", input.scriptId)
    .eq("episode_id", episode.id)
    .maybeSingle();
  return data;
}
