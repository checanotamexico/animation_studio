"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import { WORKSPACE_COOKIE_NAME } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export interface WorkspaceActionState {
  error?: string;
}

const createWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "El nombre del workspace debe tener al menos 2 caracteres.")
    .max(80, "El nombre del workspace es demasiado largo."),
  plan: z.enum(["free", "studio", "enterprise"]).default("free"),
});

export async function createWorkspaceAction(
  _prevState: WorkspaceActionState,
  formData: FormData,
): Promise<WorkspaceActionState> {
  const parsed = createWorkspaceSchema.safeParse({
    name: formData.get("name"),
    plan: formData.get("plan") || "free",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { error: "Debes iniciar sesión para crear un workspace." };
  }

  const { data: rawWorkspace, error } = await supabase.rpc(
    "create_workspace_with_admin",
    {
      p_name: parsed.data.name,
      p_plan: parsed.data.plan,
      p_settings: { timezone: "UTC", default_fps: 24 },
    },
  );

  const workspace = Array.isArray(rawWorkspace)
    ? rawWorkspace[0]
    : rawWorkspace;

  if (error || !workspace?.id) {
    return {
      error:
        error?.message ??
        "No se pudo crear el workspace. Verifica que ejecutaste las migraciones SQL en Supabase.",
    };
  }

  const auditResult = await logAuditEvent(supabase, {
    workspaceId: workspace.id,
    userId: user.id,
    action: "WORKSPACE_CREATED",
    entityType: "workspace",
    entityId: workspace.id,
    metadata: {
      name: workspace.name,
      plan: workspace.plan,
      initial_role: "PRODUCER_ADMIN",
    },
  });

  if (auditResult.error) {
    return {
      error: `Workspace creado, pero faltan permisos SQL en Supabase (${auditResult.error}). Ejecuta la migración 20261101000100_grant_authenticated_privileges.sql en el SQL Editor.`,
    };
  }

  const cookieStore = await cookies();
  cookieStore.set(WORKSPACE_COOKIE_NAME, workspace.id, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
  });

  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/projects");
}

export async function switchWorkspaceAction(
  workspaceId: string,
): Promise<{ error?: string }> {
  const idParsed = z.string().uuid().safeParse(workspaceId);
  if (!idParsed.success) {
    return { error: "Workspace inválido." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "No autenticado." };
  }

  const { data: membership } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("workspace_id", idParsed.data)
    .eq("user_id", user.id)
    .eq("status", "ACTIVE")
    .maybeSingle();

  if (!membership) {
    return { error: "No perteneces a este workspace." };
  }

  const cookieStore = await cookies();
  cookieStore.set(WORKSPACE_COOKIE_NAME, idParsed.data, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
  });

  revalidatePath("/dashboard", "layout");
  return {};
}
