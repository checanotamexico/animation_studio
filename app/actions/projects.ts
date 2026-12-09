"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  AuthorizationError,
  PROJECT_TEAM_ROLES,
  requireProjectAccess,
  requireProjectManager,
} from "@/lib/auth/permissions";
import {
  canTransitionProject,
  PROJECT_STATUS_LABELS,
} from "@/lib/domain/lifecycle";
import type { Json, ProjectStatus } from "@/types/database";

export interface ProjectActionState {
  error?: string;
  success?: boolean;
}

const createProjectSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  title: z
    .string()
    .trim()
    .min(2, "El título debe tener al menos 2 caracteres.")
    .max(120, "El título es demasiado largo."),
  format: z
    .string()
    .trim()
    .min(2, "Indica el formato del proyecto.")
    .max(60, "El formato es demasiado largo."),
  style: z
    .string()
    .trim()
    .min(2, "Indica el estilo visual del proyecto.")
    .max(80, "El estilo visual es demasiado largo."),
});

const updateStatusSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  workspaceId: z.string().uuid("Workspace inválido."),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "CLOSED", "ARCHIVED"]),
});

export async function createProjectAction(
  _prevState: ProjectActionState,
  formData: FormData,
): Promise<ProjectActionState> {
  const parsed = createProjectSchema.safeParse({
    workspaceId: formData.get("workspaceId"),
    title: formData.get("title"),
    format: formData.get("format"),
    style: formData.get("style"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectManager(
      parsed.data.workspaceId,
    );

    const { data: project, error } = await supabase
      .from("projects")
      .insert({
        workspace_id: workspaceId,
        title: parsed.data.title,
        format: parsed.data.format,
        style: parsed.data.style,
        status: "DRAFT",
        creative_bible: {},
        created_by: user.id,
      })
      .select("*")
      .single();

    if (error || !project) {
      return {
        error: error?.message ?? "No se pudo crear el proyecto.",
      };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "PROJECT_CREATED",
      entityType: "project",
      entityId: project.id,
      metadata: {
        title: project.title,
        format: project.format,
        style: project.style,
        status: project.status,
      },
    });

    revalidatePath("/dashboard/projects");
    revalidatePath("/dashboard");

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al crear el proyecto." };
  }
}

export async function updateProjectStatusAction(input: {
  projectId: string;
  workspaceId: string;
  status: ProjectStatus;
}): Promise<{ error?: string }> {
  const parsed = updateStatusSchema.safeParse(input);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectManager(
      parsed.data.workspaceId,
    );

    const { data: existing, error: fetchError } = await supabase
      .from("projects")
      .select("id, title, status")
      .eq("id", parsed.data.projectId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (fetchError || !existing) {
      return { error: "Proyecto no encontrado en este workspace." };
    }

    if (existing.status === parsed.data.status) {
      return {};
    }

    if (!canTransitionProject(existing.status, parsed.data.status)) {
      return {
        error: `Transición no permitida: ${PROJECT_STATUS_LABELS[existing.status]} → ${PROJECT_STATUS_LABELS[parsed.data.status]}.`,
      };
    }

    const { error: updateError } = await supabase
      .from("projects")
      .update({ status: parsed.data.status })
      .eq("id", existing.id)
      .eq("workspace_id", workspaceId);

    if (updateError) {
      return { error: updateError.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action:
        parsed.data.status === "ARCHIVED"
          ? "PROJECT_ARCHIVED"
          : "PROJECT_STATUS_CHANGED",
      entityType: "project",
      entityId: existing.id,
      metadata: {
        title: existing.title,
        previous_status: existing.status,
        new_status: parsed.data.status,
      },
    });

    revalidatePath("/dashboard/projects");
    revalidatePath("/dashboard");

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al actualizar el estado del proyecto." };
  }
}

// =============================================================================
// WP-2.3 · Editar, duplicar y equipo del proyecto (FR-003)
// =============================================================================

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres.`)
    .optional()
    .default("");

const updateProjectSchema = createProjectSchema.extend({
  projectId: z.string().uuid("Proyecto inválido."),
  logline: optionalText(300),
  world: optionalText(1500),
  visualRules: optionalText(1500),
  tone: optionalText(300),
  references: optionalText(1500),
});

export async function updateProjectAction(
  _prevState: ProjectActionState,
  formData: FormData,
): Promise<ProjectActionState> {
  const parsed = updateProjectSchema.safeParse({
    workspaceId: formData.get("workspaceId"),
    projectId: formData.get("projectId"),
    title: formData.get("title"),
    format: formData.get("format"),
    style: formData.get("style"),
    logline: formData.get("logline") ?? "",
    world: formData.get("world") ?? "",
    visualRules: formData.get("visualRules") ?? "",
    tone: formData.get("tone") ?? "",
    references: formData.get("references") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectManager(
      parsed.data.workspaceId,
    );

    const { data: existing } = await supabase
      .from("projects")
      .select("id, status, creative_bible")
      .eq("id", parsed.data.projectId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!existing) {
      return { error: "Proyecto no encontrado en este workspace." };
    }
    if (existing.status === "ARCHIVED") {
      return { error: "El proyecto está archivado y es de solo lectura." };
    }

    const previousBible =
      existing.creative_bible &&
      typeof existing.creative_bible === "object" &&
      !Array.isArray(existing.creative_bible)
        ? (existing.creative_bible as Record<string, Json | undefined>)
        : {};

    const creativeBible: Record<string, Json | undefined> = {
      ...previousBible,
      logline: parsed.data.logline,
      world: parsed.data.world,
      visual_rules: parsed.data.visualRules,
      tone: parsed.data.tone,
      references: parsed.data.references,
    };

    const { error } = await supabase
      .from("projects")
      .update({
        title: parsed.data.title,
        format: parsed.data.format,
        style: parsed.data.style,
        creative_bible: creativeBible,
      })
      .eq("id", existing.id)
      .eq("workspace_id", workspaceId);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "PROJECT_UPDATED",
      entityType: "project",
      entityId: existing.id,
      metadata: {
        title: parsed.data.title,
        format: parsed.data.format,
        style: parsed.data.style,
      },
    });

    revalidatePath("/dashboard/projects");
    revalidatePath(`/dashboard/projects/${existing.id}/episodes`);
    revalidatePath("/dashboard", "layout");

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al actualizar el proyecto." };
  }
}

const duplicateSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  projectId: z.string().uuid("Proyecto inválido."),
  title: z.string().trim().max(120, "El título es demasiado largo.").optional(),
});

export async function duplicateProjectAction(input: {
  workspaceId: string;
  projectId: string;
  title?: string;
}): Promise<{ error?: string; projectId?: string }> {
  const parsed = duplicateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireProjectManager(parsed.data.workspaceId);
    const { data, error } = await supabase.rpc("duplicate_project", {
      p_project_id: parsed.data.projectId,
      p_title: parsed.data.title || null,
    });
    if (error || !data) {
      return { error: error?.message ?? "No se pudo duplicar el proyecto." };
    }

    revalidatePath("/dashboard/projects");
    revalidatePath("/dashboard", "layout");
    return { projectId: data };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al duplicar el proyecto." };
  }
}

const teamMemberSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  userId: z.string().uuid("Miembro inválido."),
  responsibility: z
    .string()
    .trim()
    .max(120, "La responsabilidad es demasiado larga.")
    .optional()
    .default(""),
});

export async function upsertProjectTeamMemberAction(input: {
  projectId: string;
  userId: string;
  responsibility?: string;
}): Promise<{ error?: string }> {
  const parsed = teamMemberSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      PROJECT_TEAM_ROLES,
    );

    const { error } = await supabase.from("project_members").upsert(
      {
        project_id: parsed.data.projectId,
        user_id: parsed.data.userId,
        responsibility: parsed.data.responsibility,
        created_by: user.id,
      },
      { onConflict: "project_id,user_id" },
    );
    if (error) return { error: error.message };

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "PROJECT_TEAM_MEMBER_SET",
      entityType: "project",
      entityId: parsed.data.projectId,
      metadata: {
        member_user_id: parsed.data.userId,
        responsibility: parsed.data.responsibility,
      },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/team`);
    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al asignar al equipo." };
  }
}

export async function removeProjectTeamMemberAction(input: {
  projectId: string;
  userId: string;
}): Promise<{ error?: string }> {
  const parsed = teamMemberSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      PROJECT_TEAM_ROLES,
    );

    const { error } = await supabase
      .from("project_members")
      .delete()
      .eq("project_id", parsed.data.projectId)
      .eq("user_id", parsed.data.userId);
    if (error) return { error: error.message };

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "PROJECT_TEAM_MEMBER_REMOVED",
      entityType: "project",
      entityId: parsed.data.projectId,
      metadata: { member_user_id: parsed.data.userId },
    });

    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/team`);
    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al quitar del equipo." };
  }
}
