import { createClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "@/lib/supabase/env";
import type { Database } from "@/types/database";

export function createWorkerSupabaseClient(signal?: AbortSignal) {
  const { url } = getSupabaseEnv();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey) {
    throw new Error("El worker requiere SUPABASE_SERVICE_ROLE_KEY.");
  }

  return createClient<Database>(url, serviceRoleKey, {
    global: signal ? { fetch: (input, init) => fetch(input, { ...init, signal }) } : undefined,
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
