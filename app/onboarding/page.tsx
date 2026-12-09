import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, LogOut } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { CreateWorkspaceForm } from "@/components/onboarding/create-workspace-form";
import { Button } from "@/components/ui/button";
import { getUserActiveMemberships } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const { user, memberships, error } = await getUserActiveMemberships();

  if (!user) {
    redirect("/login");
  }

  const params = await searchParams;
  const creatingAdditional = params.new === "1";

  if (!error && memberships.length > 0 && !creatingAdditional) {
    redirect("/dashboard");
  }

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.16),transparent_60%)]" />
      <div className="relative z-10 w-full max-w-lg space-y-4">
        <div className="flex items-center justify-between">
          {memberships.length > 0 ? (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/dashboard">
                <ArrowLeft className="h-4 w-4" />
                Volver al dashboard
              </Link>
            </Button>
          ) : (
            <span className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
              Paso 1 de 1 · Onboarding
            </span>
          )}

          <form action={signOutAction}>
            <Button type="submit" variant="ghost" size="sm">
              <LogOut className="h-4 w-4" />
              Cerrar sesión
            </Button>
          </form>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200 space-y-1"
          >
            <p className="font-semibold">
              Falta aplicar los permisos SQL en Supabase
            </p>
            <p className="text-xs font-mono opacity-90">{error}</p>
            <p className="text-xs text-red-200/80">
              Ejecuta{" "}
              <code className="font-mono">
                supabase/migrations/20261101000100_grant_authenticated_privileges.sql
              </code>{" "}
              en el SQL Editor de Supabase y recarga esta página.
            </p>
          </div>
        )}

        <CreateWorkspaceForm userEmail={user.email ?? "usuario"} />
      </div>
    </main>
  );
}
