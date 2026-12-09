import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";

export async function logAuditEvent(
  supabase: SupabaseClient<Database>,
  params: { workspaceId: string; exportId: string; metadata?: Json },
): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc("log_event", {
    p_workspace_id: params.workspaceId,
    p_action: "EXPORT_DOWNLOADED",
    p_entity_type: "export",
    p_entity_id: params.exportId,
    p_metadata: params.metadata ?? {},
  });
  return { error: error?.message ?? null };
}
