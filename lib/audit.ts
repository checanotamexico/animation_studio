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
 * Eventos semánticos sin fila propia: son los únicos que la app escribe, y lo
 * hace por la RPC `log_event` (S1, WP-1.4), que fija el actor a `auth.uid()` y
 * verifica la entidad. Todo lo demás lo registran los triggers de la base de
 * datos (`audit_row_change`) o las RPC en la misma transacción.
 */
const APP_SEMANTIC_ACTIONS = new Set<string>(["EXPORT_DOWNLOADED", "EDIT_PACKAGE_EXPORTED"]);

/**
 * Registra un evento de auditoría. Los cambios de estado ya quedan en
 * `audit_logs` por trigger; en esos casos la llamada no escribe nada más.
 */
export async function logAuditEvent(
  supabase: SupabaseClient<Database>,
  params: LogAuditEventParams,
): Promise<{ error: string | null }> {
  const { workspaceId, action, entityType, entityId, metadata = {} } = params;
  if (!APP_SEMANTIC_ACTIONS.has(action)) return { error: null };

  const { error } = await supabase.rpc("log_event", {
    p_workspace_id: workspaceId,
    p_action: action,
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_metadata: metadata as Json,
  });

  if (error) {
    console.error("[audit] Error registrando evento:", {
      action,
      entityType,
      entityId,
      message: error.message,
    });
    return { error: error.message };
  }
  return { error: null };
}
