import type { WorkspaceRole } from "@/types/database";

export const PROJECT_MANAGEMENT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
] as const;

export const APPROVAL_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
] as const;

export const EPISODE_MANAGEMENT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "WRITER",
] as const;

export const SCRIPT_EDIT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "WRITER",
] as const;

export const SCENE_EDIT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "WRITER",
  "ANIMATOR_3D",
  "EDITOR",
] as const;

export const ASSET_EDIT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "CHARACTER_DESIGNER",
  "ANIMATOR_3D",
  "EDITOR",
] as const;

export const GENERATION_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "WRITER",
  "CHARACTER_DESIGNER",
  "ANIMATOR_3D",
  "EDITOR",
] as const;

export const REVIEW_DECISION_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "QA_REVIEWER",
] as const;

/** Administración de miembros, invitaciones y ajustes del workspace (WP-2.1). */
export const MEMBER_ADMIN_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
] as const;

/** Asignación del equipo de cada proyecto (WP-2.3). */
export const PROJECT_TEAM_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
] as const;

export const EXPORT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "EDITOR",
] as const;

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  PRODUCER_ADMIN: "Producer Admin",
  CREATIVE_DIRECTOR: "Creative Director",
  WRITER: "Writer",
  CHARACTER_DESIGNER: "Character Designer",
  ANIMATOR_3D: "3D Animator",
  EDITOR: "Editor",
  QA_REVIEWER: "QA Reviewer",
};

export function canManageProjects(role: WorkspaceRole): boolean {
  return PROJECT_MANAGEMENT_ROLES.includes(role);
}

export function canApproveContent(role: WorkspaceRole): boolean {
  return APPROVAL_ROLES.includes(role);
}

export function canManageEpisodes(role: WorkspaceRole): boolean {
  return EPISODE_MANAGEMENT_ROLES.includes(role);
}

export function canEditScripts(role: WorkspaceRole): boolean {
  return SCRIPT_EDIT_ROLES.includes(role);
}

export function canEditScenes(role: WorkspaceRole): boolean {
  return SCENE_EDIT_ROLES.includes(role);
}

export function canManageAssets(role: WorkspaceRole): boolean {
  return ASSET_EDIT_ROLES.includes(role);
}

export function canRunGeneration(role: WorkspaceRole): boolean {
  return GENERATION_ROLES.includes(role);
}

export function canMakeReviewDecisions(role: WorkspaceRole): boolean {
  return REVIEW_DECISION_ROLES.includes(role);
}

export function canManageMembers(role: WorkspaceRole): boolean {
  return MEMBER_ADMIN_ROLES.includes(role);
}

export function canManageProjectTeam(role: WorkspaceRole): boolean {
  return PROJECT_TEAM_ROLES.includes(role);
}

export function canManageExports(role: WorkspaceRole): boolean {
  return EXPORT_ROLES.includes(role);
}

export const ALL_WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
  "CREATIVE_DIRECTOR",
  "WRITER",
  "CHARACTER_DESIGNER",
  "ANIMATOR_3D",
  "EDITOR",
  "QA_REVIEWER",
] as const;
