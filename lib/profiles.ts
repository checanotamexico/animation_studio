import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export interface ProfileSummary {
  userId: string;
  displayName: string;
  email: string | null;
}

/**
 * Nombre visible de un usuario (WP-2.2). Si no hay perfil legible (otro
 * workspace o usuario eliminado) devuelve un identificador corto.
 */
export function displayNameFor(
  profiles: Map<string, ProfileSummary>,
  userId: string | null | undefined,
): string {
  if (!userId) return "Sistema";
  return profiles.get(userId)?.displayName ?? `Usuario ${userId.slice(0, 8)}`;
}

/**
 * Carga los perfiles de los usuarios indicados (RLS limita a colegas de workspace).
 */
export async function loadProfiles(
  supabase: SupabaseClient<Database>,
  userIds: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, ProfileSummary>> {
  const ids = Array.from(
    new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
  );
  const map = new Map<string, ProfileSummary>();
  if (ids.length === 0) return map;

  const { data } = await supabase
    .from("profiles")
    .select("user_id, display_name, email")
    .in("user_id", ids);

  for (const row of data ?? []) {
    map.set(row.user_id, {
      userId: row.user_id,
      displayName: row.display_name,
      email: row.email,
    });
  }
  return map;
}
