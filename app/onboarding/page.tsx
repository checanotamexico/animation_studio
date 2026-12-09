import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, LogOut } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { AcceptInvitationButton } from "@/components/invitations/accept-invitation-button";
import { CreateWorkspaceForm } from "@/components/onboarding/create-workspace-form";
import { Button } from "@/components/ui/button";
import { getUserActiveMemberships } from "@/lib/auth/permissions";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";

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

  // Invitaciones pendientes para el correo de esta cuenta (WP-2.1)
  const supabase = await createClient();
  const { data: pendingInvitations } = await supabase.rpc("my_pending_invitations");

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

        {(pendingInvitations ?? []).length > 0 && (
          <section className="space-y-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
            <h2 className="text-sm font-semibold">Tienes invitaciones pendientes</h2>
            <ul className="space-y-3">
              {(pendingInvitations ?? []).map((inv) => (
                <li
                  key={inv.invitation_id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-background/60 p-3 text-sm"
                >
                  <span>
                    <strong>{inv.workspace_name}</strong> · {ROLE_LABELS[inv.role]}
                  </span>
                  <AcceptInvitationButton invitationId={inv.invitation_id} label="Unirme" />
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              ¿No es tu caso? También puedes crear tu propio workspace.
            </p>
          </section>
        )}

        <CreateWorkspaceForm userEmail={user.email ?? "usuario"} />
      </div>
    </main>
  );
}
