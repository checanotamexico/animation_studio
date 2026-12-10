import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { MichiBrandLockup, MichiEditorialRule } from "@/components/brand/michi-brand";
import { hasSupabaseEnv } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; mode?: string }>;
}) {
  const envConfigured = hasSupabaseEnv();
  const params = await searchParams;
  const next =
    params.next && params.next.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : undefined;

  if (envConfigured) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      redirect(next ?? "/dashboard");
    }
  }

  const initialError =
    params.error === "auth_callback_failed"
      ? "No se pudo completar la verificación del enlace. Intenta iniciar sesión nuevamente."
      : undefined;

  return (
    <main className="relative flex min-h-screen flex-col bg-[#F7F4EE]">
      <MichiEditorialRule className="h-1.5" />
      <div className="relative flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[#132238]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-72 h-1.5 bg-gradient-to-r from-[#FF6B2B] via-[#132238] to-[#1E9E6A]"
        />

        <div className="relative z-10 flex w-full max-w-md flex-col items-center space-y-6">
          <div className="rounded-2xl bg-[#132238]/90 px-5 py-4 ring-1 ring-white/10 shadow-xl">
            <MichiBrandLockup variant="hero" />
          </div>

          <AuthForm
            envConfigured={envConfigured}
            initialError={initialError}
            next={next}
            initialMode={params.mode === "signup" ? "signup" : "signin"}
          />

          <p className="text-center text-xs text-[#2D3748]/80">
            Michiestudio IA Animacion · by Checa Nota México · Supabase Auth + RLS
          </p>
        </div>
      </div>
    </main>
  );
}
