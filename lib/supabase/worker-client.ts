import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "@/lib/supabase/env";
import type { Database } from "@/types/database";

/**
 * Crea un cliente de Supabase para ejecución en workers asíncronos (fuera del
 * ciclo de vida de `cookies()` de Next.js, p. ej. dentro de `after()` o webhooks).
 *
 * - Si existe `SUPABASE_SERVICE_ROLE_KEY` (servidor exclusivo), la utiliza para
 *   procesamiento autónomo del worker.
 * - En caso contrario, usa el `accessToken` JWT de la sesión autenticada que
 *   originó la tarea, manteniendo intactas todas las políticas RLS de PostgreSQL
 *   y Supabase Storage.
 */
export function createWorkerSupabaseClient(
  accessToken?: string,
): SupabaseClient<Database> {
  const { url, anonKey } = getSupabaseEnv();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (serviceRoleKey && !accessToken) {
    return createSupabaseJsClient<Database>(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  if (accessToken) {
    return createSupabaseJsClient<Database>(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    });
  }

  if (serviceRoleKey) {
    return createSupabaseJsClient<Database>(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  throw new Error(
    "No hay credenciales disponibles para el worker (se requiere sesión autenticada o SUPABASE_SERVICE_ROLE_KEY).",
  );
}
