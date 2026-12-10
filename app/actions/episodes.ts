"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  EPISODE_MANAGEMENT_ROLES,
  requireProjectAccess,
} from "@/lib/auth/permissions";

const EPISODE_STATUS_ROLES = Array.from(
  new Set([...EPISODE_MANAGEMENT_ROLES, ...APPROVAL_ROLES]),
);
import {
  EPISODE_STATUS_LABELS,
  canTransitionEpisode,
  isEpisodeLocked,
} from "@/lib/domain/lifecycle";
import {
  describeMissingQualityGates,
  evaluateEpisodeQualityGates,
} from "@/lib/review/queries";
import type { EpisodeStatus } from "@/types/database";

export interface EpisodeActionState {
  error?: string;
  success?: boolean;
  episodeId?: string;
}

const createEpisodeSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  number: z.coerce
    .number()
    .int("El número de episodio debe ser entero.")
    .min(1, "El número de episodio debe ser mayor o igual a 1.")
    .max(9999, "Número de episodio fuera de rango."),
  title: z
    .string()
    .trim()
    .min(2, "El título debe tener al menos 2 caracteres.")
    .max(140, "El título es demasiado largo."),
  targetDurationSec: z
    .string()
    .optional()
    .transform((val) => {
      if (!val || val.trim() === "") return null;
      const n = Number(val);
      return Number.isFinite(n) ? Math.round(n) : NaN;
    })
    .refine((v) => v === null || (Number.isInteger(v) && v > 0 && v <= 86400), {
      message: "La duración objetivo debe ser un entero positivo (en segundos).",
    }),
  dueDate: z
    .string()
    .optional()
    .transform((val) => (val && val.trim() !== "" ? val.trim() : null)),
  objective: z
    .string()
    .trim()
    .min(3, "Define el objetivo del brief creativo (mínimo 3 caracteres).")
    .max(600, "El objetivo es demasiado largo."),
  audience: z
    .string()
    .trim()
    .min(2, "Indica la audiencia objetivo del episodio.")
    .max(240, "La audiencia es demasiado larga."),
  tone: z
    .string()
    .trim()
    .min(2, "Indica el tono narrativo del episodio.")
    .max(240, "El tono es demasiado largo."),
  constraints: z
    .string()
    .trim()
    .max(600, "Las restricciones son demasiado largas.")
    .optional()
    .default(""),
});

const updateStatusSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  status: z.enum([
    "DRAFT",
    "IN_PREP",
    "IN_PRODUCTION",
    "IN_REVIEW",
    "APPROVED",
    "EXPORTED",
  ]),
});

export async function createEpisodeAction(
  _prevState: EpisodeActionState,
  formData: FormData,
): Promise<EpisodeActionState> {
  const parsed = createEpisodeSchema.safeParse({
    projectId: formData.get("projectId"),
    number: formData.get("number"),
    title: formData.get("title"),
    targetDurationSec: formData.get("targetDurationSec") ?? "",
    dueDate: formData.get("dueDate") ?? "",
    objective: formData.get("objective"),
    audience: formData.get("audience"),
    tone: formData.get("tone"),
    constraints: formData.get("constraints") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      EPISODE_MANAGEMENT_ROLES,
    );

    const dueDateIso = parsed.data.dueDate
      ? new Date(`${parsed.data.dueDate}T12:00:00.000Z`).toISOString()
      : null;

    if (dueDateIso === "Invalid Date") {
      return { error: "La fecha objetivo no es válida." };
    }

    const creativeBrief = {
      objective: parsed.data.objective,
      audience: parsed.data.audience,
      tone: parsed.data.tone,
      constraints: parsed.data.constraints,
    };

    const { data: episode, error } = await supabase
      .from("episodes")
      .insert({
        project_id: parsed.data.projectId,
        number: parsed.data.number,
        title: parsed.data.title,
        target_duration_sec: parsed.data.targetDurationSec,
        due_date: dueDateIso,
        creative_brief: creativeBrief,
        status: "DRAFT",
        created_by: user.id,
      })
      .select("*")
      .single();

    if (error || !episode) {
      if (error?.code === "23505") {
        return {
          error: `Ya existe el episodio #${parsed.data.number} en este proyecto.`,
        };
      }
      return {
        error: error?.message ?? "No se pudo crear el episodio.",
      };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "EPISODE_CREATED",
      entityType: "episode",
      entityId: episode.id,
      metadata: {
        project_id: parsed.data.projectId,
        number: episode.number,
        title: episode.title,
        status: episode.status,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/episodes`);
    revalidatePath("/dashboard");

    return { success: true, episodeId: episode.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al crear el episodio." };
  }
}

export async function updateEpisodeStatusAction(input: {
  projectId: string;
  episodeId: string;
  status: EpisodeStatus;
}): Promise<{ error?: string }> {
  const parsed = updateStatusSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId, role } = await requireProjectAccess(
      parsed.data.projectId,
      EPISODE_STATUS_ROLES,
    );

    const { data: existing, error: fetchError } = await supabase
      .from("episodes")
      .select("id, number, title, status")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", parsed.data.projectId)
      .maybeSingle();

    if (fetchError || !existing) {
      return { error: "Episodio no encontrado en este proyecto." };
    }

    const target = parsed.data.status;
    if (existing.status === target) {
      return {};
    }

    if (!canTransitionEpisode(existing.status, target)) {
      return {
        error: `Transición no permitida: ${EPISODE_STATUS_LABELS[existing.status]} → ${EPISODE_STATUS_LABELS[target]}. Se avanza una etapa a la vez y solo se retrocede hasta Revisión.`,
      };
    }

    const needsApprover =
      target === "APPROVED" ||
      target === "EXPORTED" ||
      existing.status === "APPROVED";
    if (needsApprover && !(APPROVAL_ROLES as readonly string[]).includes(role)) {
      return {
        error: "Solo PRODUCER_ADMIN o CREATIVE_DIRECTOR aprueban, exportan o reabren un episodio aprobado.",
      };
    }
    if (!needsApprover && !(EPISODE_MANAGEMENT_ROLES as readonly string[]).includes(role)) {
      return { error: "Tu rol no puede cambiar el estado del episodio." };
    }

    if (existing.status === "IN_PREP" && target === "IN_PRODUCTION") {
      const { data: planApproved } = await supabase.rpc("is_scene_plan_approved", {
        p_episode_id: existing.id,
      });
      if (planApproved !== true) {
        return {
          error: "Aprueba el plan de escenas antes de pasar a Producción (FR-006).",
        };
      }
    }

    if (target === "APPROVED") {
      const gates = await evaluateEpisodeQualityGates(supabase, existing.id);
      if (!gates.allPassed) {
        return {
          error: `Bloqueado por Puertas de Calidad (FR-022): falta ${describeMissingQualityGates(gates).join(", ")}.`,
        };
      }
    }

    const { error: updateError } = await supabase
      .from("episodes")
      .update({ status: target })
      .eq("id", existing.id)
      .eq("project_id", parsed.data.projectId);

    if (updateError) {
      return { error: updateError.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "EPISODE_STATUS_CHANGED",
      entityType: "episode",
      entityId: existing.id,
      metadata: {
        project_id: parsed.data.projectId,
        number: existing.number,
        title: existing.title,
        previous_status: existing.status,
        new_status: target,
      },
    });

    revalidateEpisodePaths(parsed.data.projectId, existing.id);
    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al cambiar el estado del episodio." };
  }
}

function revalidateEpisodePaths(projectId: string, episodeId: string) {
  revalidatePath(`/dashboard/projects/${projectId}/episodes`);
  revalidatePath(`/dashboard/projects/${projectId}/episodes/${episodeId}`);
  revalidatePath(`/dashboard/projects/${projectId}/calendar`);
  revalidatePath("/dashboard");
}

const updateEpisodeSchema = createEpisodeSchema.extend({
  episodeId: z.string().uuid("Episodio inválido."),
  format: z
    .string()
    .trim()
    .max(60, "El formato es demasiado largo.")
    .optional()
    .default(""),
});

/** Edita metadatos y brief de un episodio (FR-004). Bloqueado si está aprobado. */
export async function updateEpisodeAction(
  _prevState: EpisodeActionState,
  formData: FormData,
): Promise<EpisodeActionState> {
  const parsed = updateEpisodeSchema.safeParse({
    projectId: formData.get("projectId"),
    episodeId: formData.get("episodeId"),
    number: formData.get("number"),
    title: formData.get("title"),
    targetDurationSec: formData.get("targetDurationSec") ?? "",
    dueDate: formData.get("dueDate") ?? "",
    objective: formData.get("objective"),
    audience: formData.get("audience"),
    tone: formData.get("tone"),
    constraints: formData.get("constraints") ?? "",
    format: formData.get("format") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      EPISODE_MANAGEMENT_ROLES,
    );

    const { data: existing } = await supabase
      .from("episodes")
      .select("id, status, creative_brief")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", parsed.data.projectId)
      .maybeSingle();

    if (!existing) {
      return { error: "Episodio no encontrado en este proyecto." };
    }
    if (isEpisodeLocked(existing.status)) {
      return {
        error: "El episodio está aprobado o exportado: su contenido ya no se puede editar.",
      };
    }

    let dueDateIso: string | null = null;
    if (parsed.data.dueDate) {
      const d = new Date(`${parsed.data.dueDate}T12:00:00.000Z`);
      if (Number.isNaN(d.getTime())) {
        return { error: "La fecha objetivo no es válida." };
      }
      dueDateIso = d.toISOString();
    }

    const previousBrief =
      existing.creative_brief && typeof existing.creative_brief === "object" && !Array.isArray(existing.creative_brief)
        ? existing.creative_brief
        : {};

    const { error } = await supabase
      .from("episodes")
      .update({
        number: parsed.data.number,
        title: parsed.data.title,
        target_duration_sec: parsed.data.targetDurationSec,
        due_date: dueDateIso,
        format: parsed.data.format || null,
        creative_brief: {
          ...previousBrief,
          objective: parsed.data.objective,
          audience: parsed.data.audience,
          tone: parsed.data.tone,
          constraints: parsed.data.constraints,
        },
      })
      .eq("id", existing.id)
      .eq("project_id", parsed.data.projectId);

    if (error) {
      if (error.code === "23505") {
        return { error: `Ya existe el episodio #${parsed.data.number} en este proyecto.` };
      }
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "EPISODE_UPDATED",
      entityType: "episode",
      entityId: existing.id,
      metadata: {
        project_id: parsed.data.projectId,
        number: parsed.data.number,
        title: parsed.data.title,
      },
    });

    revalidateEpisodePaths(parsed.data.projectId, existing.id);
    return { success: true, episodeId: existing.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al editar el episodio." };
  }
}

const scenePlanSchema = z
  .object({
    projectId: z.string().uuid("Proyecto inválido."),
    episodeId: z.string().uuid("Episodio inválido."),
    decision: z.enum(["APPROVED", "CHANGES_REQUESTED"]),
    comments: z.string().trim().max(2000, "El comentario es demasiado largo.").optional().default(""),
  })
  .refine((v) => v.decision === "APPROVED" || v.comments.length >= 3, {
    message: "Explica qué cambios necesita el plan de escenas (mínimo 3 caracteres).",
  });

/** Aprueba o pide cambios al plan de escenas (FR-006). */
export async function reviewScenePlanAction(input: {
  projectId: string;
  episodeId: string;
  decision: "APPROVED" | "CHANGES_REQUESTED";
  comments?: string;
}): Promise<{ error?: string; success?: boolean }> {
  const parsed = scenePlanSchema.safeParse(input);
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
      .select("id")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", parsed.data.projectId)
      .maybeSingle();
    if (!episode) {
      return { error: "Episodio no encontrado en este proyecto." };
    }

    const { error } = await supabase.rpc("review_scene_plan", {
      p_episode_id: episode.id,
      p_decision: parsed.data.decision,
      p_comments: parsed.data.comments || null,
    });
    if (error) {
      return { error: error.message };
    }

    revalidateEpisodePaths(parsed.data.projectId, episode.id);
    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al revisar el plan de escenas." };
  }
}
