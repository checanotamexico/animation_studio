import type { SupabaseClient } from "@supabase/supabase-js";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import type { Database, Json } from "@/types/database";

export interface AuditFilters {
  action: string | null;
  entityType: string | null;
  actorId: string | null;
  from: string | null;
  to: string | null;
}

export interface AuditEntry {
  id: string;
  created_at: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_id: string | null;
  actor_name: string;
  metadata: Json;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN = /^[a-z0-9_.-]{1,80}$/i;

/** Normaliza filtros desde la URL; descarta lo que no tenga formato válido. */
export function parseAuditFilters(params: Record<string, string | string[] | undefined>): AuditFilters {
  const pick = (key: string) => {
    const value = params[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const action = pick("action");
  const entityType = pick("entity");
  const actorId = pick("actor");
  const from = pick("from");
  const to = pick("to");
  return {
    action: action && TOKEN.test(action) ? action : null,
    entityType: entityType && TOKEN.test(entityType) ? entityType : null,
    actorId: actorId && UUID.test(actorId) ? actorId : null,
    from: from && DATE.test(from) ? from : null,
    to: to && DATE.test(to) ? to : null,
  };
}

/** Lee el registro de auditoría del workspace (RLS: solo miembros activos). */
export async function loadAuditEntries(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  filters: AuditFilters,
  limit: number,
): Promise<AuditEntry[]> {
  let query = supabase
    .from("audit_logs")
    .select("id, created_at, action, entity_type, entity_id, user_id, metadata")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (filters.action) query = query.eq("action", filters.action);
  if (filters.entityType) query = query.eq("entity_type", filters.entityType);
  if (filters.actorId) query = query.eq("user_id", filters.actorId);
  if (filters.from) query = query.gte("created_at", `${filters.from}T00:00:00Z`);
  if (filters.to) query = query.lte("created_at", `${filters.to}T23:59:59.999Z`);

  const { data, error } = await query;
  if (error) throw new Error(`No se pudo leer la auditoría: ${error.message}`);
  const rows = data ?? [];
  const profiles = await loadProfiles(supabase, rows.map((row) => row.user_id));
  return rows.map((row) => ({
    id: row.id,
    created_at: row.created_at,
    action: row.action,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    actor_id: row.user_id,
    actor_name: displayNameFor(profiles, row.user_id),
    metadata: row.metadata,
  }));
}

export const AUDIT_CSV_HEADERS = ["fecha_utc", "accion", "entidad", "entidad_id", "usuario", "usuario_id", "detalle"] as const;

export function auditCsvRow(entry: AuditEntry) {
  return [
    entry.created_at,
    entry.action,
    entry.entity_type,
    entry.entity_id,
    entry.actor_name,
    entry.actor_id,
    JSON.stringify(entry.metadata ?? {}),
  ];
}
