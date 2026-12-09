"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  requireProjectAccess,
  requireEpisodeInProject,
  REVIEW_DECISION_ROLES,
} from "@/lib/auth/permissions";
import { evaluateEpisodeQualityGates } from "@/lib/review/queries";
import type { ReviewSeverity } from "@/types/database";

export interface ReviewActionResult {
  error?: string;
  success?: boolean;
  reviewId?: string;
}

const sceneReviewSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  sceneId: z.string().uuid("Escena inválida."),
  generationTaskId: z
    .string()
    .uuid("Salida de generación inválida.")
    .optional()
    .nullable(),
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "QA_RECOMMENDED"]),
  severity: z.enum(["INFO", "MINOR", "CRITICAL"]).default("INFO"),
  comments: z.string().trim().max(2000).optional().default(""),
});

const resolveDefectSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  sceneId: z.string().uuid("Escena inválida.").optional(),
  reviewId: z.string().uuid("Revisión inválida."),
  isResolved: z.boolean().default(true),
});

const approveEpisodeSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  comments: z.string().trim().max(1000).optional().default(""),
});

/**
 * Emite una decisión de revisión o comentario QA sobre una escena y (opcionalmente)
 * sobre una salida `generation_task_id` específica (FR-020, FR-021, AC-06).
 *
 * - `APPROVED` y `CHANGES_REQUESTED`: restringidos a CREATIVE_DIRECTOR y PRODUCER_ADMIN.
 * - `COMMENTED`: permitido para cualquier miembro activo del workspace.
 */
export async function submitSceneReviewDecisionAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  generationTaskId?: string | null;
  decision: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "QA_RECOMMENDED";
  severity?: ReviewSeverity;
  comments?: string;
}): Promise<ReviewActionResult> {
  const parsed = sceneReviewSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { projectId, episodeId, sceneId, generationTaskId, decision, severity, comments } = parsed.data;
    const allowedRoles = decision === "APPROVED" || decision === "CHANGES_REQUESTED"
      ? APPROVAL_ROLES
      : decision === "QA_RECOMMENDED" || severity !== "INFO" ? REVIEW_DECISION_ROLES : undefined;
    const { supabase } = await requireProjectAccess(projectId, allowedRoles);
    await requireEpisodeInProject(projectId, episodeId, supabase);
    const { data: scene } = await supabase.from("scenes").select("id")
      .eq("id", sceneId).eq("episode_id", episodeId).maybeSingle();
    if (!scene) return { error: "Escena no encontrada en este episodio." };
    if (decision === "COMMENTED" && comments.length < 2) {
      return { error: "Escribe un comentario antes de enviar." };
    }

    const { data: reviewId, error } = await supabase.rpc("submit_scene_review", {
      p_scene_id: scene.id,
      p_task_id: generationTaskId ?? null,
      p_decision: decision,
      p_severity: severity,
      p_comments: comments,
    });
    if (error) return { error: error.message };

    revalidatePath("/dashboard/review");
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/review`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/review/scenes/${scene.id}`,
    );
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );
    revalidatePath("/dashboard");

    return { success: true, reviewId };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al registrar la revisión de la escena." };
  }
}

/**
 * Marca un defecto o solicitud de cambio (`MINOR` / `CRITICAL`) como resuelto (`is_resolved = true`).
 */
export async function resolveReviewDefectAction(input: {
  projectId: string;
  episodeId: string;
  sceneId?: string;
  reviewId: string;
  isResolved?: boolean;
}): Promise<ReviewActionResult> {
  const parsed = resolveDefectSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      REVIEW_DECISION_ROLES,
    );

    await requireEpisodeInProject(parsed.data.projectId, parsed.data.episodeId, supabase);
    const { data: review } = await supabase
      .from("reviews")
      .select("id, target_type, target_id, severity, is_resolved")
      .eq("id", parsed.data.reviewId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!review) {
      return { error: "Registro de revisión no encontrado." };
    }

    if (review.target_type === "SCENE") {
      const { data: scene } = await supabase.from("scenes").select("id")
        .eq("id", review.target_id).eq("episode_id", parsed.data.episodeId).maybeSingle();
      if (!scene || (parsed.data.sceneId && scene.id !== parsed.data.sceneId)) {
        return { error: "La revisión no pertenece a esta escena." };
      }
    } else if (review.target_type !== "EPISODE" || review.target_id !== parsed.data.episodeId) {
      return { error: "La revisión no pertenece a este episodio." };
    }

    const { error } = await supabase
      .from("reviews")
      .update({ is_resolved: parsed.data.isResolved })
      .eq("id", review.id);

    if (error) {
      return { error: error.message };
    }

    revalidatePath("/dashboard/review");
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/review`);
    if (parsed.data.sceneId) {
      revalidatePath(
        `/dashboard/projects/${parsed.data.projectId}/review/scenes/${parsed.data.sceneId}`,
      );
    }
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return { success: true, reviewId: review.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al resolver el defecto." };
  }
}

/**
 * Aprueba un episodio para exportación tras validar las 4 Puertas de Calidad (FR-022, AC-08):
 * 1. Guion en estado APPROVED
 * 2. Al menos 1 escena y todas en estado APPROVED
 * 3. Todos los activos vinculados a las escenas en estado APPROVED
 * 4. Cero defectos CRITICAL sin resolver en el episodio o sus escenas
 * Respaldado adicionalmente por el trigger SQL `trg_enforce_episode_quality_gates`.
 */
export async function approveEpisodeForExportAction(input: {
  projectId: string;
  episodeId: string;
  comments?: string;
}): Promise<ReviewActionResult> {
  const parsed = approveEpisodeSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireProjectAccess(
      parsed.data.projectId,
      APPROVAL_ROLES,
    );

    const { data: episode } = await supabase
      .from("episodes")
      .select("id, number, title, status")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", parsed.data.projectId)
      .maybeSingle();

    if (!episode) {
      return { error: "Episodio no encontrado en este proyecto." };
    }

    if (episode.status === "APPROVED" || episode.status === "EXPORTED") {
      return { success: true };
    }

    const gates = await evaluateEpisodeQualityGates(supabase, episode.id);
    if (!gates.allPassed) {
      const reasons: string[] = [];
      if (!gates.hasApprovedScript) {
        reasons.push("falta un guion en estado APPROVED");
      }
      if (!gates.allScenesApproved) {
        reasons.push(
          gates.totalScenes === 0
            ? "el episodio no tiene escenas"
            : `${gates.pendingScenes.length} escena(s) aún no están APPROVED`,
        );
      }
      if (!gates.allLinkedAssetsApproved) {
        reasons.push(
          `${gates.unapprovedAssets.length} activo(s) vinculados sin aprobar`,
        );
      }
      if (!gates.zeroCriticalDefects) {
        reasons.push(
          `${gates.openCriticalDefects.length} defecto(s) CRITICAL sin resolver`,
        );
      }
      return {
        error: `Puertas de calidad incompletas (FR-022): ${reasons.join("; ")}.`,
      };
    }

    const { data: reviewId, error } = await supabase.rpc("approve_review_target", {
      p_target_type: "EPISODE",
      p_target_id: episode.id,
      p_comments: parsed.data.comments || null,
    });
    if (error) return { error: error.message };

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/episodes`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${episode.id}`,
    );
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/review`);
    revalidatePath("/dashboard/review");
    revalidatePath("/dashboard");

    return { success: true, reviewId: reviewId ?? undefined };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al aprobar el episodio." };
  }
}
