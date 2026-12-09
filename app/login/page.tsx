import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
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
    <main className="relative flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.16),transparent_60%)]" />
      <div className="relative z-10 w-full max-w-md space-y-6">
        <AuthForm
          envConfigured={envConfigured}
          initialError={initialError}
          next={next}
          initialMode={params.mode === "signup" ? "signup" : "signin"}
        />
        <p className="text-center text-xs text-muted-foreground">
          Autenticación segura con Supabase Auth + Row Level Security (RLS)
        </p>
      </div>
    </main>
  );
}
