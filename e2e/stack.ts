import type { Page } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** Lanza el error de Supabase o devuelve los datos. */
export function checked<R extends { data: unknown; error: { message: string } | null }>(
  result: R,
): NonNullable<Exclude<R, { error: object }>["data"]> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<Exclude<R, { error: object }>["data"]>;
}

/**
 * Clientes contra el Supabase LOCAL (nunca uno remoto): service role para preparar
 * datos y anon para actuar como usuario. Devuelve null si falta configuración.
 */
export function localStack(): { admin: SupabaseClient; anon: SupabaseClient } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (process.env.E2E_SUPABASE !== "1" || !url || !anonKey || !serviceKey) return null;
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) throw new Error("Estas pruebas solo corren contra Supabase local.");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  return { admin: createClient(url, serviceKey, options), anon: createClient(url, anonKey, options) };
}

/** Copia la sesión del cliente anon a las cookies del navegador. */
export async function signedInContext(page: Page, client: SupabaseClient, appUrl: string) {
  const { data: { session } } = await client.auth.getSession();
  if (!session) throw new Error("El cliente no tiene sesión.");
  const cookies = new Map<string, { name: string; value: string; url: string }>();
  const ssr = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => [...cookies.values()],
      setAll: (items) => {
        for (const { name, value } of items) cookies.set(name, { name, value, url: appUrl });
      },
    },
  });
  checked(await ssr.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token }));
  await page.context().addCookies([...cookies.values()]);
}
