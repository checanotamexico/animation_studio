"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  requireProjectAccess,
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
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED"]),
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
 * - `APPROVED` y `CHANGES_REQUESTED`: restringidos a CREATIVE_DIRECTOR, PRODUCER_ADMIN, QA_REVIEWER.
 * - `COMMENTED`: permitido para cualquier miembro activo del workspace.
 */
export async function submitSceneReviewDecisionAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  generationTaskId?: string | null;
  decision: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";
  severity?: ReviewSeverity;
  comments?: string;
}): Promise<ReviewActionResult> {
  const parsed = sceneReviewSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const allowedRoles =
      parsed.data.decision === "COMMENTED"
        ? undefined
        : REVIEW_DECISION_ROLES;

    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      allowedRoles,
    );

    // Validar que la escena pertenezca al episodio y proyecto
    const { data: scene } = await supabase
      .from("scenes")
      .select("id, episode_id, order_index, status")
      .eq("id", parsed.data.sceneId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (!scene) {
      return { error: "Escena no encontrada en este episodio." };
    }

    // Validar generation_task_id si se proporcionó
    if (parsed.data.generationTaskId) {
      const { data: taskRow } = await supabase
        .from("generation_tasks")
        .select("id, scene_id, status")
        .eq("id", parsed.data.generationTaskId)
        .eq("scene_id", scene.id)
        .maybeSingle();

      if (!taskRow) {
        return {
          error: "La salida generada seleccionada no pertenece a esta escena.",
        };
      }
    }

    if (
      parsed.data.decision === "CHANGES_REQUESTED" &&
      parsed.data.comments.length < 3
    ) {
      return {
        error:
          "Debes ingresar un comentario obligatorio explicando los cambios solicitados.",
      };
    }

    if (
      parsed.data.decision === "COMMENTED" &&
      parsed.data.comments.length < 2
    ) {
      return {
        error: "Escribe un comentario u observación QA antes de enviar.",
      };
    }

    // Al aprobar una escena, impedir si existen defectos CRITICAL abiertos en la misma escena
    if (parsed.data.decision === "APPROVED") {
      const { count: openCriticalCount } = await supabase
        .from("reviews")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("target_type", "SCENE")
        .eq("target_id", scene.id)
        .eq("severity", "CRITICAL")
        .eq("is_resolved", false);

      if ((openCriticalCount ?? 0) > 0) {
        return {
          error: `Esta escena tiene ${openCriticalCount} defecto(s) CRITICAL sin resolver. Márcalos como resueltos antes de aprobar la escena.`,
        };
      }
    }

    const effectiveSeverity: ReviewSeverity =
      parsed.data.decision === "APPROVED"
        ? "INFO"
        : parsed.data.decision === "CHANGES_REQUESTED"
          ? parsed.data.severity === "INFO"
            ? "MINOR"
            : parsed.data.severity
          : parsed.data.severity;

    const effectiveResolved =
      parsed.data.decision === "APPROVED" || effectiveSeverity === "INFO";

    const { data: review, error: insertError } = await supabase
      .from("reviews")
      .insert({
        workspace_id: workspaceId,
        target_type: "SCENE",
        target_id: scene.id,
        generation_task_id: parsed.data.generationTaskId ?? null,
        reviewer_id: user.id,
        decision: parsed.data.decision,
        severity: effectiveSeverity,
        is_resolved: effectiveResolved,
        comments:
          parsed.data.comments ||
          (parsed.data.decision === "APPROVED"
            ? `Escena #${scene.order_index} aprobada.`
            : null),
        created_by: user.id,
      })
      .select("*")
      .single();

    if (insertError || !review) {
      return {
        error: insertError?.message ?? "No se pudo registrar la revisión.",
      };
    }

    if (parsed.data.decision === "APPROVED") {
      const { error: sceneErr } = await supabase
        .from("scenes")
        .update({ status: "APPROVED" })
        .eq("id", scene.id);

      if (sceneErr) {
        return { error: sceneErr.message };
      }

      await logAuditEvent(supabase, {
        workspaceId,
        userId: user.id,
        action: "SCENE_APPROVED",
        entityType: "scene",
        entityId: scene.id,
        metadata: {
          project_id: parsed.data.projectId,
          episode_id: parsed.data.episodeId,
          scene_order: scene.order_index,
          review_id: review.id,
          generation_task_id: parsed.data.generationTaskId ?? null,
          previous_status: scene.status,
          new_status: "APPROVED",
        },
      });
    } else if (parsed.data.decision === "CHANGES_REQUESTED") {
      const { error: sceneErr } = await supabase
        .from("scenes")
        .update({ status: "CHANGES_REQUESTED" })
        .eq("id", scene.id);

      if (sceneErr) {
        return { error: sceneErr.message };
      }

      await logAuditEvent(supabase, {
        workspaceId,
        userId: user.id,
        action: "SCENE_CHANGES_REQUESTED",
        entityType: "scene",
        entityId: scene.id,
        metadata: {
          project_id: parsed.data.projectId,
          episode_id: parsed.data.episodeId,
          scene_order: scene.order_index,
          review_id: review.id,
          severity: effectiveSeverity,
          generation_task_id: parsed.data.generationTaskId ?? null,
          previous_status: scene.status,
          new_status: "CHANGES_REQUESTED",
        },
      });
    } else {
      await logAuditEvent(supabase, {
        workspaceId,
        userId: user.id,
        action: "SCENE_REVIEW_COMMENTED",
        entityType: "review",
        entityId: review.id,
        metadata: {
          project_id: parsed.data.projectId,
          episode_id: parsed.data.episodeId,
          scene_id: scene.id,
          scene_order: scene.order_index,
          severity: effectiveSeverity,
          generation_task_id: parsed.data.generationTaskId ?? null,
        },
      });
    }

    revalidatePath("/dashboard/review");
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/review`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/review/scenes/${scene.id}`,
    );
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );
    revalidatePath("/dashboard");

    return { success: true, reviewId: review.id };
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
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      REVIEW_DECISION_ROLES,
    );

    const { data: review } = await supabase
      .from("reviews")
      .select("id, target_type, target_id, severity, is_resolved")
      .eq("id", parsed.data.reviewId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!review) {
      return { error: "Registro de revisión no encontrado." };
    }

    const { error } = await supabase
      .from("reviews")
      .update({ is_resolved: parsed.data.isResolved })
      .eq("id", review.id);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "REVIEW_DEFECT_RESOLVED",
      entityType: "review",
      entityId: review.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        target_type: review.target_type,
        target_id: review.target_id,
        severity: review.severity,
        is_resolved: parsed.data.isResolved,
      },
    });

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
    const { supabase, user, workspaceId } = await requireProjectAccess(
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

    const { error: updateError } = await supabase
      .from("episodes")
      .update({ status: "APPROVED" })
      .eq("id", episode.id)
      .eq("project_id", parsed.data.projectId);

    if (updateError) {
      return { error: updateError.message };
    }

    const { data: review } = await supabase
      .from("reviews")
      .insert({
        workspace_id: workspaceId,
        target_type: "EPISODE",
        target_id: episode.id,
        reviewer_id: user.id,
        decision: "APPROVED",
        severity: "INFO",
        is_resolved: true,
        comments:
          parsed.data.comments ||
          `Episodio #${episode.number} aprobado para exportación (4/4 puertas de calidad en verde).`,
        created_by: user.id,
      })
      .select("id")
      .maybeSingle();

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "EPISODE_APPROVED",
      entityType: "episode",
      entityId: episode.id,
      metadata: {
        project_id: parsed.data.projectId,
        number: episode.number,
        title: episode.title,
        previous_status: episode.status,
        new_status: "APPROVED",
        approved_scenes: gates.approvedScenes,
        approved_script_version: gates.approvedScriptVersion,
        review_id: review?.id ?? null,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/episodes`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${episode.id}`,
    );
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/review`);
    revalidatePath("/dashboard/review");
    revalidatePath("/dashboard");

    return { success: true, reviewId: review?.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al aprobar el episodio." };
  }
}
