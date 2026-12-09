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
import { evaluateEpisodeQualityGates } from "@/lib/review/queries";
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
    const requiredRoles =
      parsed.data.status === "APPROVED" || parsed.data.status === "EXPORTED"
        ? APPROVAL_ROLES
        : EPISODE_MANAGEMENT_ROLES;

    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      requiredRoles,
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

    if (existing.status === parsed.data.status) {
      return {};
    }

    // Validar Puertas de Calidad (FR-022 / AC-08) antes de permitir APPROVED o EXPORTED
    if (parsed.data.status === "APPROVED" || parsed.data.status === "EXPORTED") {
      const gates = await evaluateEpisodeQualityGates(supabase, existing.id);
      if (!gates.allPassed) {
        const missing: string[] = [];
        if (!gates.hasApprovedScript) missing.push("guion APPROVED");
        if (!gates.allScenesApproved) {
          missing.push(
            gates.totalScenes === 0
              ? "al menos 1 escena"
              : `${gates.pendingScenes.length} escena(s) sin aprobar`,
          );
        }
        if (!gates.allLinkedAssetsApproved) {
          missing.push(
            `${gates.unapprovedAssets.length} activo(s) vinculados sin aprobar`,
          );
        }
        if (!gates.zeroCriticalDefects) {
          missing.push(
            `${gates.openCriticalDefects.length} defecto(s) CRITICAL abiertos`,
          );
        }
        return {
          error: `Bloqueado por Puertas de Calidad (FR-022): falta ${missing.join(", ")}.`,
        };
      }
    }

    const { error: updateError } = await supabase
      .from("episodes")
      .update({ status: parsed.data.status })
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
        new_status: parsed.data.status,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/episodes`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${existing.id}`,
    );
    revalidatePath("/dashboard");

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al cambiar el estado del episodio." };
  }
}
