import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";

export type AuditAction =
  | "WORKSPACE_CREATED"
  | "PROJECT_CREATED"
  | "PROJECT_STATUS_CHANGED"
  | "PROJECT_ARCHIVED"
  | "EPISODE_CREATED"
  | "EPISODE_STATUS_CHANGED"
  | "EPISODE_UPDATED"
  | "SCRIPT_VERSION_CREATED"
  | "SCRIPT_UPDATED"
  | "SCRIPT_STATUS_CHANGED"
  | "SCRIPT_APPROVED"
  | "SCENE_CREATED"
  | "SCENE_UPDATED"
  | "SCENE_REORDERED"
  | "SCENE_DELETED"
  | "SHOT_CREATED"
  | "SHOT_DELETED"
  | "SCENE_ASSET_LINKED"
  | "SCENE_ASSET_UNLINKED"
  | "CHARACTER_CREATED"
  | "CHARACTER_UPDATED"
  | "ASSET_UPLOADED"
  | "ASSET_VERSION_UPLOADED"
  | "ASSET_UPDATED"
  | "ASSET_STATUS_CHANGED"
  | "ASSET_APPROVED"
  | "GENERATION_STARTED"
  | "GENERATION_COMPLETED"
  | "GENERATION_FAILED"
  | "GENERATION_CANCELLED"
  | "GENERATION_RETRIED"
  | "GENERATION_PROMOTED_TO_ASSET"
  | "PROMPT_TEMPLATE_CREATED"
  | "PROMPT_TEMPLATE_DELETED"
  | "SCENE_APPROVED"
  | "SCENE_CHANGES_REQUESTED"
  | "SCENE_REVIEW_COMMENTED"
  | "REVIEW_DEFECT_RESOLVED"
  | "EPISODE_APPROVED"
  | "EXPORT_CREATED"
  | "EXPORT_APPROVED"
  | "EXPORT_COMPLETED"
  // S2: registradas desde Server Actions
  | "PROJECT_UPDATED"
  | "PROJECT_TEAM_MEMBER_SET"
  | "PROJECT_TEAM_MEMBER_REMOVED"
  | "WORKSPACE_SETTINGS_UPDATED"
  // S2: registradas por las RPC en la misma transacción (write_audit_event)
  | "MEMBER_INVITED"
  | "MEMBER_JOINED"
  | "MEMBER_INVITATION_REVOKED"
  | "MEMBER_ROLE_CHANGED"
  | "MEMBER_SUSPENDED"
  | "MEMBER_REACTIVATED"
  | "PROJECT_DUPLICATED"
  | "SCENE_PLAN_APPROVED"
  | "SCENE_PLAN_CHANGES_REQUESTED"
  | "ASSET_CHANGES_REQUESTED"
  | "SCRIPT_CHANGES_REQUESTED"
  // S4: exportación y personajes
  | "EXPORT_VALIDATED"
  | "EXPORT_FAILED"
  | "EXPORT_DOWNLOADED"
  | "EDIT_PACKAGE_EXPORTED"
  | "CHARACTER_APPROVED"
  | "CHARACTER_REOPENED"
  | (string & {});

export type AuditEntityType =
  | "workspace"
  | "workspace_member"
  | "project"
  | "episode"
  | "script"
  | "scene"
  | "shot"
  | "character"
  | "asset"
  | "scene_asset_link"
  | "generation_task"
  | "prompt_template"
  | "review"
  | "export"
  | "workspace_invitation"
  | "project_member"
  | (string & {});

export interface LogAuditEventParams {
  workspaceId: string;
  userId: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  metadata?: Record<string, Json | undefined>;
}

/**
 * Inserta un evento inmutable en `public.audit_logs`.
 * Utiliza el cliente de Supabase autenticado del servidor (respetando RLS).
 */
export async function logAuditEvent(
  supabase: SupabaseClient<Database>,
  params: LogAuditEventParams,
): Promise<{ error: string | null }> {
  const { workspaceId, userId, action, entityType, entityId, metadata = {} } =
    params;

  const { error } = await supabase.from("audit_logs").insert({
    workspace_id: workspaceId,
    user_id: userId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    metadata,
    created_by: userId,
  });

  if (error) {
    console.error("[audit] Error registrando audit_log:", {
      action,
      entityType,
      entityId,
      message: error.message,
    });
    return { error: error.message };
  }

  return { error: null };
}
