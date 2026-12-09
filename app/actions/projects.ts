"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  AuthorizationError,
  requireProjectManager,
} from "@/lib/auth/permissions";
import type { ProjectStatus } from "@/types/database";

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
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"]),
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
