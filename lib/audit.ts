import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";

export type AuditAction =
  | "WORKSPACE_CREATED"
  | "PROJECT_CREATED"
  | "PROJECT_STATUS_CHANGED"
  | "PROJECT_ARCHIVED"
  | (string & {});

export type AuditEntityType =
  | "workspace"
  | "workspace_member"
  | "project"
  | "episode"
  | "scene"
  | "asset"
  | "review"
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
