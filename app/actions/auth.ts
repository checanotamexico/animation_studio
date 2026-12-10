"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";
import { WORKSPACE_COOKIE_NAME } from "@/lib/auth/permissions";

export interface AuthActionState {
  error?: string;
  success?: string;
}

const authSchema = z.object({
  email: z.string().trim().email("Ingresa un correo electrónico válido."),
  password: z
    .string()
    .min(6, "La contraseña debe tener al menos 6 caracteres."),
});

/**
 * Solo se aceptan rutas internas (evita redirecciones abiertas).
 */
function safeNextPath(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const next = value.trim();
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) {
    return null;
  }
  return next;
}

export async function signInAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = authSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    if (error.code === "invalid_credentials" && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
      const { error: auditError } = await createWorkerSupabaseClient().rpc("log_password_sign_in_failure");
      if (auditError) console.error("[auth] No se pudo auditar el intento rechazado:", auditError.code);
    }
    return { error: error.message };
  }

  redirect(safeNextPath(formData.get("next")) ?? "/dashboard");
}

export async function signUpAction(
  _prevState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = authSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  const supabase = await createClient();
  const headerStore = await headers();
  const origin =
    headerStore.get("origin") ??
    (headerStore.get("host") ? `https://${headerStore.get("host")}` : undefined);

  const next = safeNextPath(formData.get("next"));
  const callback = next
    ? `${origin}/auth/callback?next=${encodeURIComponent(next)}`
    : `${origin}/auth/callback`;

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: origin
      ? {
          emailRedirectTo: callback,
        }
      : undefined,
  });

  if (error) {
    return { error: error.message };
  }

  if (data.session) {
    redirect(next ?? "/onboarding");
  }

  return {
    success:
      "Cuenta creada. Revisa tu correo electrónico para confirmar tu dirección y luego inicia sesión.",
  };
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();

  const cookieStore = await cookies();
  cookieStore.delete(WORKSPACE_COOKIE_NAME);

  redirect("/login");
}
