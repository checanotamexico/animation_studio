import { redirect } from "next/navigation";
import { Download, ShieldAlert, Users } from "lucide-react";
import { MembersAdminClient } from "@/components/admin/members-admin-client";
import { Card, CardContent } from "@/components/ui/card";
import {
  canManageMembers,
  getActiveWorkspaceContext,
  ROLE_LABELS,
} from "@/lib/auth/permissions";
import { loadProfiles } from "@/lib/profiles";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function MembersAdminPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) redirect("/onboarding");

  if (!canManageMembers(context.role)) {
    return (
      <Card>
        <CardContent className="flex items-start gap-3 p-6 text-sm text-amber-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          Solo {ROLE_LABELS.PRODUCER_ADMIN} puede administrar los miembros del
          workspace.
        </CardContent>
      </Card>
    );
  }

  const workspaceId = context.activeWorkspace.id;
  const supabase = await createClient();

  const [membersRes, invitationsRes] = await Promise.all([
    supabase
      .from("workspace_members")
      .select("id, user_id, role, status, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true }),
    supabase
      .from("workspace_invitations")
      .select("id, email, role, expires_at, created_at, invited_by")
      .eq("workspace_id", workspaceId)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .order("created_at", { ascending: false }),
  ]);

  const members = membersRes.data ?? [];
  const invitations = invitationsRes.data ?? [];
  const profiles = await loadProfiles(supabase, [
    ...members.map((m) => m.user_id),
    ...invitations.map((i) => i.invited_by),
  ]);

  const settings =
    context.activeWorkspace.settings &&
    typeof context.activeWorkspace.settings === "object" &&
    !Array.isArray(context.activeWorkspace.settings)
      ? context.activeWorkspace.settings
      : {};

  return (
    <div className="space-y-8">
      <div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          Administración
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">
          Miembros del workspace
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Invita personas, asigna su rol y suspende o reactiva accesos en{" "}
          <span className="font-medium text-foreground">
            {context.activeWorkspace.name}
          </span>
          . El workspace siempre conserva al menos una persona con rol{" "}
          {ROLE_LABELS.PRODUCER_ADMIN} activa.
        </p>
      </div>

      <MembersAdminClient
        workspaceId={workspaceId}
        currentUserId={context.user.id}
        obsoletePreviousAssetOnApprove={
          settings.obsolete_previous_asset_on_approve === true
        }
        members={members.map((m) => ({
          id: m.id,
          userId: m.user_id,
          role: m.role,
          status: m.status,
          displayName: profiles.get(m.user_id)?.displayName ?? "Usuario",
          email: profiles.get(m.user_id)?.email ?? null,
          joinedAt: m.created_at,
        }))}
        invitations={invitations.map((i) => ({
          id: i.id,
          email: i.email,
          role: i.role,
          expiresAt: i.expires_at,
          invitedBy: i.invited_by
            ? (profiles.get(i.invited_by)?.displayName ?? null)
            : null,
        }))}
      />

      <Card>
        <CardContent className="flex flex-col gap-3 p-6 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold">Exportar datos del workspace</p>
            <p className="text-xs text-muted-foreground">
              Archivo JSON con proyectos, episodios, escenas, activos, tareas de IA,
              revisiones, exportaciones, auditoría y la lista de archivos guardados.
            </p>
          </div>
          <a
            href="/api/admin/workspace-export"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-semibold text-[#132238] hover:bg-secondary"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            Descargar JSON
          </a>
        </CardContent>
      </Card>
    </div>
  );
}
