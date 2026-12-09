import Link from "next/link";
import { redirect } from "next/navigation";
import { MailCheck, ShieldAlert } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { AcceptInvitationButton } from "@/components/invitations/accept-invitation-button";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import type { WorkspaceRole } from "@/types/database";

export const dynamic = "force-dynamic";

interface InvitationPreview {
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED" | "INVALID";
  workspace_name?: string;
  role?: WorkspaceRole;
  email?: string;
  email_matches?: boolean;
  expires_at?: string;
}

const STATUS_MESSAGES: Record<Exclude<InvitationPreview["status"], "PENDING">, string> = {
  ACCEPTED: "Esta invitación ya se utilizó.",
  REVOKED: "Un administrador revocó esta invitación.",
  EXPIRED: "La invitación expiró. Pide al administrador una nueva.",
  INVALID: "El enlace de invitación no es válido.",
};

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  }

  const { data } = /^[0-9a-f]{64}$/i.test(token)
    ? await supabase.rpc("get_invitation", { p_token: token })
    : { data: null };
  const invitation: InvitationPreview = (data as InvitationPreview | null) ?? {
    status: "INVALID",
  };

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.16),transparent_60%)]" />
      <Card className="relative z-10 w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MailCheck className="h-5 w-5 text-indigo-300" />
            Invitación al estudio
          </CardTitle>
          <CardDescription>
            Sesión iniciada como <span className="text-foreground">{user.email}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {invitation.status !== "PENDING" ? (
            <p role="alert" className="flex items-start gap-2 text-amber-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {STATUS_MESSAGES[invitation.status]}
            </p>
          ) : !invitation.email_matches ? (
            <div className="space-y-3">
              <p role="alert" className="flex items-start gap-2 text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                Esta invitación es para {invitation.email}. Cierra sesión y entra
                con ese correo para aceptarla.
              </p>
              <form action={signOutAction}>
                <Button type="submit" variant="outline">
                  Cerrar sesión
                </Button>
              </form>
            </div>
          ) : (
            <div className="space-y-4">
              <p>
                Te invitaron a <strong>{invitation.workspace_name}</strong> con
                el rol <strong>{invitation.role ? ROLE_LABELS[invitation.role] : ""}</strong>.
              </p>
              <AcceptInvitationButton token={token} />
            </div>
          )}
          <Link href="/dashboard" className="block text-xs text-muted-foreground hover:text-foreground">
            Ir al dashboard
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
