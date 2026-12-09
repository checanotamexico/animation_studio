import type { WorkspaceRole } from "@/types/database";

export const PROJECT_MANAGEMENT_ROLES: readonly WorkspaceRole[] = [
  "PRODUCER_ADMIN",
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
