"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  ALL_WORKSPACE_ROLES,
  AuthorizationError,
  MEMBER_ADMIN_ROLES,
  requireWorkspaceRole,
  WORKSPACE_COOKIE_NAME,
} from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import type { Json, WorkspaceRole } from "@/types/database";

const roleSchema = z.enum(
  ALL_WORKSPACE_ROLES as unknown as [WorkspaceRole, ...WorkspaceRole[]],
  { message: "Rol inválido." },
);

const inviteSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  email: z.string().trim().toLowerCase().email("Correo electrónico inválido."),
  role: roleSchema,
  expiresInDays: z.coerce.number().int().min(1).max(30).default(7),
});

const memberRoleSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  memberId: z.string().uuid("Miembro inválido."),
  role: roleSchema,
});

const memberStatusSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  memberId: z.string().uuid("Miembro inválido."),
  status: z.enum(["ACTIVE", "SUSPENDED"]),
});

const invitationIdSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  invitationId: z.string().uuid("Invitación inválida."),
});

const workspaceSettingsSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  obsoletePreviousAssetOnApprove: z.boolean(),
});

export interface InviteMemberState {
  error?: string;
  inviteUrl?: string;
  email?: string;
  role?: WorkspaceRole;
  expiresAt?: string;
}

function revalidateAdmin() {
  revalidatePath("/dashboard/admin/members");
  revalidatePath("/dashboard", "layout");
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof AuthorizationError) return err.message;
  return fallback;
}

async function appOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const origin = h.get("origin");
  if (origin) return origin;
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : "";
}

/**
 * Crea una invitación (WP-2.1). El token solo existe en claro en esta
 * respuesta: el administrador comparte el enlace con la persona invitada.
 */
export async function inviteMemberAction(
  _prev: InviteMemberState,
  formData: FormData,
): Promise<InviteMemberState> {
  const parsed = inviteSchema.safeParse({
    workspaceId: formData.get("workspaceId"),
    email: formData.get("email"),
    role: formData.get("role"),
    expiresInDays: formData.get("expiresInDays") ?? 7,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      MEMBER_ADMIN_ROLES,
    );

    const { data, error } = await supabase.rpc("invite_member", {
      p_workspace_id: parsed.data.workspaceId,
      p_email: parsed.data.email,
      p_role: parsed.data.role,
      p_expires_in_days: parsed.data.expiresInDays,
    });

    if (error) {
      return { error: error.message };
    }

    const result = (data ?? {}) as { token?: string; expires_at?: string };
    if (!result.token) {
      return { error: "No se pudo generar la invitación." };
    }

    revalidateAdmin();
    return {
      inviteUrl: `${await appOrigin()}/invite/${result.token}`,
      email: parsed.data.email,
      role: parsed.data.role,
      expiresAt: result.expires_at,
    };
  } catch (err) {
    return { error: errorMessage(err, "Error inesperado al invitar al miembro.") };
  }
}

export async function revokeInvitationAction(input: {
  workspaceId: string;
  invitationId: string;
}): Promise<{ error?: string }> {
  const parsed = invitationIdSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  try {
    const { supabase } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      MEMBER_ADMIN_ROLES,
    );
    const { error } = await supabase.rpc("revoke_invitation", {
      p_invitation_id: parsed.data.invitationId,
    });
    if (error) return { error: error.message };
    revalidateAdmin();
    return {};
  } catch (err) {
    return { error: errorMessage(err, "Error inesperado al revocar la invitación.") };
  }
}

export async function changeMemberRoleAction(input: {
  workspaceId: string;
  memberId: string;
  role: WorkspaceRole;
}): Promise<{ error?: string }> {
  const parsed = memberRoleSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  try {
    const { supabase } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      MEMBER_ADMIN_ROLES,
    );
    const { error } = await supabase.rpc("change_member_role", {
      p_member_id: parsed.data.memberId,
      p_role: parsed.data.role,
    });
    if (error) return { error: error.message };
    revalidateAdmin();
    return {};
  } catch (err) {
    return { error: errorMessage(err, "Error inesperado al cambiar el rol.") };
  }
}

export async function setMemberStatusAction(input: {
  workspaceId: string;
  memberId: string;
  status: "ACTIVE" | "SUSPENDED";
}): Promise<{ error?: string }> {
  const parsed = memberStatusSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  try {
    const { supabase } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      MEMBER_ADMIN_ROLES,
    );
    const { error } = await supabase.rpc("set_member_status", {
      p_member_id: parsed.data.memberId,
      p_status: parsed.data.status,
    });
    if (error) return { error: error.message };
    revalidateAdmin();
    return {};
  } catch (err) {
    return { error: errorMessage(err, "Error inesperado al cambiar el estado del miembro.") };
  }
}

/**
 * Ajustes de gobierno del workspace (WP-2.5): marcar como OBSOLETE la versión
 * aprobada anterior al aprobar una nueva.
 */
export async function updateWorkspaceReviewSettingsAction(input: {
  workspaceId: string;
  obsoletePreviousAssetOnApprove: boolean;
}): Promise<{ error?: string }> {
  const parsed = workspaceSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  try {
    const { supabase, user } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      MEMBER_ADMIN_ROLES,
    );
    const { data: ws, error: readError } = await supabase
      .from("workspaces")
      .select("settings")
      .eq("id", parsed.data.workspaceId)
      .single();
    if (readError || !ws) {
      return { error: readError?.message ?? "Workspace no encontrado." };
    }
    const current =
      ws.settings && typeof ws.settings === "object" && !Array.isArray(ws.settings)
        ? (ws.settings as Record<string, Json | undefined>)
        : {};
    const { error } = await supabase
      .from("workspaces")
      .update({
        settings: {
          ...current,
          obsolete_previous_asset_on_approve:
            parsed.data.obsoletePreviousAssetOnApprove,
        },
      })
      .eq("id", parsed.data.workspaceId);
    if (error) return { error: error.message };
    await logAuditEvent(supabase, {
      workspaceId: parsed.data.workspaceId,
      userId: user.id,
      action: "WORKSPACE_SETTINGS_UPDATED",
      entityType: "workspace",
      entityId: parsed.data.workspaceId,
      metadata: {
        obsolete_previous_asset_on_approve: parsed.data.obsoletePreviousAssetOnApprove,
      },
    });
    revalidateAdmin();
    return {};
  } catch (err) {
    return { error: errorMessage(err, "Error inesperado al guardar los ajustes.") };
  }
}

async function activateWorkspace(workspaceId: string) {
  const cookieStore = await cookies();
  cookieStore.set(WORKSPACE_COOKIE_NAME, workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/dashboard", "layout");
}

/** Acepta la invitación del enlace y abre el workspace. */
export async function acceptInvitationAction(
  token: string,
): Promise<{ error?: string }> {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/i.test(token)) {
    return { error: "El enlace de invitación no es válido." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invitation", {
    p_token: token,
  });
  if (error) return { error: error.message };
  const workspaceId = (data as { workspace_id?: string } | null)?.workspace_id;
  if (!workspaceId) return { error: "No se pudo aceptar la invitación." };
  await activateWorkspace(workspaceId);
  redirect("/dashboard");
}

/** Acepta una invitación pendiente para el correo del usuario (onboarding). */
export async function acceptPendingInvitationAction(
  invitationId: string,
): Promise<{ error?: string }> {
  if (!z.string().uuid().safeParse(invitationId).success) {
    return { error: "Invitación inválida." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invitation_by_id", {
    p_invitation_id: invitationId,
  });
  if (error) return { error: error.message };
  const workspaceId = (data as { workspace_id?: string } | null)?.workspace_id;
  if (!workspaceId) return { error: "No se pudo aceptar la invitación." };
  await activateWorkspace(workspaceId);
  redirect("/dashboard");
}

const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Escribe tu nombre.")
    .max(80, "El nombre es demasiado largo."),
});

export async function updateMyProfileAction(
  _prev: { error?: string; success?: boolean },
  formData: FormData,
): Promise<{ error?: string; success?: boolean }> {
  const parsed = profileSchema.safeParse({ displayName: formData.get("displayName") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Debes iniciar sesión." };

  const { error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName })
    .eq("user_id", user.id);
  if (error) return { error: error.message };

  revalidatePath("/dashboard", "layout");
  return { success: true };
}

const anonymizeSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  userId: z.string().uuid("Usuario inválido."),
});

/**
 * PD-06: las cuentas se suspenden, no se borran. A petición de la persona, su
 * perfil se anonimiza ("Usuario eliminado"); el historial y la auditoría se conservan.
 */
export async function anonymizeMemberAction(input: {
  workspaceId: string;
  userId: string;
}): Promise<{ error?: string }> {
  const parsed = anonymizeSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  try {
    const { supabase } = await requireWorkspaceRole(parsed.data.workspaceId, MEMBER_ADMIN_ROLES);
    const { error } = await supabase.rpc("anonymize_member_profile", {
      p_workspace_id: parsed.data.workspaceId,
      p_user_id: parsed.data.userId,
    });
    if (error) return { error: error.message };
    revalidateAdmin();
    return {};
  } catch (err) {
    return { error: errorMessage(err, "Error inesperado al anonimizar la cuenta.") };
  }
}
