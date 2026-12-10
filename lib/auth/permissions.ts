import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  APPROVAL_ROLES,
  ASSET_EDIT_ROLES,
  canApproveContent,
  canEditScenes,
  canEditScripts,
  canManageAssets,
  canManageEpisodes,
  canManageExports,
  ALL_WORKSPACE_ROLES,
  PROJECT_TEAM_ROLES,
  MEMBER_ADMIN_ROLES,
  canManageProjectTeam,
  canManageMembers,
  canManageProjects,
  canMakeReviewDecisions,
  canRunGeneration,
  EPISODE_MANAGEMENT_ROLES,
  EXPORT_ROLES,
  GENERATION_ROLES,
  PROJECT_MANAGEMENT_ROLES,
  REVIEW_DECISION_ROLES,
  ROLE_LABELS,
  SCENE_EDIT_ROLES,
  SCRIPT_EDIT_ROLES,
} from "@/lib/auth/roles";
import type { Database, Tables, WorkspaceRole } from "@/types/database";

export {
  APPROVAL_ROLES,
  ASSET_EDIT_ROLES,
  canApproveContent,
  canEditScenes,
  canEditScripts,
  canManageAssets,
  canManageEpisodes,
  canManageExports,
  ALL_WORKSPACE_ROLES,
  PROJECT_TEAM_ROLES,
  MEMBER_ADMIN_ROLES,
  canManageProjectTeam,
  canManageMembers,
  canManageProjects,
  canMakeReviewDecisions,
  canRunGeneration,
  EPISODE_MANAGEMENT_ROLES,
  EXPORT_ROLES,
  GENERATION_ROLES,
  PROJECT_MANAGEMENT_ROLES,
  REVIEW_DECISION_ROLES,
  ROLE_LABELS,
  SCENE_EDIT_ROLES,
  SCRIPT_EDIT_ROLES,
};

export const WORKSPACE_COOKIE_NAME = "aas_active_workspace_id";

export class AuthorizationError extends Error {
  readonly code: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_MEMBER";

  constructor(
    message: string,
    code: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_MEMBER" = "FORBIDDEN",
  ) {
    super(message);
    this.name = "AuthorizationError";
    this.code = code;
  }
}

export interface WorkspaceMembershipSummary {
  membershipId: string;
  workspaceId: string;
  role: WorkspaceRole;
  workspace: Tables<"workspaces">;
}

export interface ActiveWorkspaceContext {
  user: User;
  activeWorkspace: Tables<"workspaces">;
  role: WorkspaceRole;
  memberships: WorkspaceMembershipSummary[];
}

export interface VerifiedRoleContext {
  supabase: SupabaseClient<Database>;
  user: User;
  workspaceId: string;
  role: WorkspaceRole;
}

export interface VerifiedProjectContext extends VerifiedRoleContext {
  project: Tables<"projects">;
}

/**
 * Obtiene todas las membresías ACTIVE del usuario autenticado junto con su Workspace.
 */
export async function getUserActiveMemberships(): Promise<{
  user: User | null;
  memberships: WorkspaceMembershipSummary[];
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { user: null, memberships: [] };
  }

  const { data: memberRows, error: memberError } = await supabase
    .from("workspace_members")
    .select("id, workspace_id, role")
    .eq("user_id", user.id)
    .eq("status", "ACTIVE")
    .order("created_at", { ascending: true });

  if (memberError) {
    console.error("[permissions] Error leyendo workspace_members:", memberError);
    return {
      user,
      memberships: [],
      error: `Error leyendo workspace_members (${memberError.code ?? "DB"}): ${memberError.message}`,
    };
  }

  if (!memberRows || memberRows.length === 0) {
    return { user, memberships: [] };
  }

  const workspaceIds = memberRows.map((m) => m.workspace_id);
  const { data: workspaceRows, error: wsError } = await supabase
    .from("workspaces")
    .select("*")
    .in("id", workspaceIds);

  if (wsError) {
    console.error("[permissions] Error leyendo workspaces:", wsError);
    return {
      user,
      memberships: [],
      error: `Error leyendo workspaces (${wsError.code ?? "DB"}): ${wsError.message}`,
    };
  }

  if (!workspaceRows) {
    return { user, memberships: [] };
  }

  const workspaceMap = new Map(workspaceRows.map((ws) => [ws.id, ws]));
  const memberships: WorkspaceMembershipSummary[] = [];

  for (const row of memberRows) {
    const workspace = workspaceMap.get(row.workspace_id);
    if (workspace) {
      memberships.push({
        membershipId: row.id,
        workspaceId: row.workspace_id,
        role: row.role,
        workspace,
      });
    }
  }

  return { user, memberships };
}

/**
 * Resuelve el workspace activo desde la cookie `aas_active_workspace_id` o toma el primero disponible.
 */
export async function getActiveWorkspaceContext(): Promise<ActiveWorkspaceContext | null> {
  const { user, memberships } = await getUserActiveMemberships();

  if (!user || memberships.length === 0) {
    return null;
  }

  const cookieStore = await cookies();
  const preferredId = cookieStore.get(WORKSPACE_COOKIE_NAME)?.value;

  const selected =
    memberships.find((m) => m.workspaceId === preferredId) ?? memberships[0];

  return {
    user,
    activeWorkspace: selected.workspace,
    role: selected.role,
    memberships,
  };
}

/**
 * Valida del lado del servidor que el usuario esté autenticado, sea miembro ACTIVE
 * del `workspaceId` indicado y posea uno de los `allowedRoles`.
 * Lanza `AuthorizationError` si falla cualquier verificación.
 */
export async function requireWorkspaceRole(
  workspaceId: string,
  allowedRoles: readonly WorkspaceRole[],
): Promise<VerifiedRoleContext> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new AuthorizationError(
      "Debes iniciar sesión para realizar esta acción.",
      "UNAUTHENTICATED",
    );
  }

  const { data: membership, error: memberError } = await supabase
    .from("workspace_members")
    .select("role, status")
    .eq("workspace_id", workspaceId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (memberError || !membership || membership.status !== "ACTIVE") {
    throw new AuthorizationError(
      "No tienes una membresía activa en este workspace.",
      "NOT_MEMBER",
    );
  }

  if (!allowedRoles.includes(membership.role)) {
    throw new AuthorizationError(
      `Permisos insuficientes. Se requiere uno de los roles: ${allowedRoles.join(", ")}.`,
      "FORBIDDEN",
    );
  }

  return {
    supabase,
    user,
    workspaceId,
    role: membership.role,
  };
}

/**
 * Atajo RBAC para Fase 1: solo PRODUCER_ADMIN puede crear, actualizar o archivar proyectos.
 */
export async function requireProjectManager(
  workspaceId: string,
): Promise<VerifiedRoleContext> {
  return requireWorkspaceRole(workspaceId, PROJECT_MANAGEMENT_ROLES);
}

/**
 * Resuelve un proyecto verificando membresía ACTIVE en su workspace y,
 * opcionalmente, restringiendo el rol permitido (RBAC Fase 2).
 */
export async function requireProjectAccess(
  projectId: string,
  allowedRoles?: readonly WorkspaceRole[],
): Promise<VerifiedProjectContext> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new AuthorizationError(
      "Debes iniciar sesión para realizar esta acción.",
      "UNAUTHENTICATED",
    );
  }

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .maybeSingle();

  if (projectError || !project) {
    throw new AuthorizationError(
      "Proyecto no encontrado o sin acceso en tu workspace.",
      "NOT_MEMBER",
    );
  }

  const { data: membership, error: memberError } = await supabase
    .from("workspace_members")
    .select("role, status")
    .eq("workspace_id", project.workspace_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (memberError || !membership || membership.status !== "ACTIVE") {
    throw new AuthorizationError(
      "No tienes una membresía activa en este workspace.",
      "NOT_MEMBER",
    );
  }

  if (allowedRoles && !allowedRoles.includes(membership.role)) {
    throw new AuthorizationError(
      `Permisos insuficientes. Se requiere uno de los roles: ${allowedRoles.join(", ")}.`,
      "FORBIDDEN",
    );
  }

  return {
    supabase,
    user,
    workspaceId: project.workspace_id,
    role: membership.role,
    project,
  };
}

export async function requireEpisodeInProject(
  projectId: string,
  episodeId: string,
  supabase: SupabaseClient<Database>,
) {
  const { data, error } = await supabase.from("episodes").select("id")
    .eq("id", episodeId).eq("project_id", projectId).maybeSingle();
  if (error || !data) throw new AuthorizationError("Episodio no encontrado en este proyecto.");
  return data;
}
