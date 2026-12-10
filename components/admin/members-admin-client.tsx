"use client";

import { useActionState, useState, useTransition } from "react";
import {
  Check,
  Copy,
  Loader2,
  Mail,
  ShieldCheck,
  UserMinus,
  UserPlus,
  UserCheck,
  XCircle,
} from "lucide-react";
import {
  anonymizeMemberAction,
  changeMemberRoleAction,
  inviteMemberAction,
  revokeInvitationAction,
  setMemberStatusAction,
  updateWorkspaceReviewSettingsAction,
  type InviteMemberState,
} from "@/app/actions/members";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ALL_WORKSPACE_ROLES, ROLE_LABELS } from "@/lib/auth/roles";
import type { MemberStatus, WorkspaceRole } from "@/types/database";

interface MemberRow {
  id: string;
  userId: string;
  role: WorkspaceRole;
  status: MemberStatus;
  displayName: string;
  email: string | null;
  joinedAt: string;
}

interface InvitationRow {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
  invitedBy: string | null;
}

const INITIAL_INVITE_STATE: InviteMemberState = {};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("es-MX", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function InviteForm({ workspaceId }: { workspaceId: string }) {
  const [state, formAction, isPending] = useActionState(
    inviteMemberAction,
    INITIAL_INVITE_STATE,
  );
  const [copied, setCopied] = useState(false);

  async function copyLink() {
    if (!state.inviteUrl) return;
    await navigator.clipboard.writeText(state.inviteUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const mailto =
    state.inviteUrl && state.email
      ? `mailto:${encodeURIComponent(state.email)}?subject=${encodeURIComponent(
          "Invitación a AI Animation Studio",
        )}&body=${encodeURIComponent(
          `Te invitaron a colaborar como ${state.role ? ROLE_LABELS[state.role] : "miembro"}.\n\nAcepta la invitación aquí:\n${state.inviteUrl}\n`,
        )}`
      : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <UserPlus className="h-4 w-4 text-[#B84312]" />
          Invitar a una persona
        </CardTitle>
        <CardDescription>
          Se genera un enlace personal de un solo uso, válido solo para ese
          correo. Compártelo con la persona invitada.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-800"
          >
            {state.error}
          </div>
        )}

        <form action={formAction} className="grid gap-3 sm:grid-cols-[1fr_220px_120px_auto] sm:items-end">
          <input type="hidden" name="workspaceId" value={workspaceId} />
          <div className="space-y-1.5">
            <Label htmlFor="invite-email">Correo de la persona invitada</Label>
            <Input
              id="invite-email"
              name="email"
              type="email"
              required
              placeholder="nombre@estudio.com"
              disabled={isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-role">Rol</Label>
            <NativeSelect id="invite-role" name="role" defaultValue="WRITER" disabled={isPending}>
              {ALL_WORKSPACE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-days">Vigencia (días)</Label>
            <Input
              id="invite-days"
              name="expiresInDays"
              type="number"
              min={1}
              max={30}
              defaultValue={7}
              disabled={isPending}
            />
          </div>
          <Button type="submit" disabled={isPending}>
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            Crear invitación
          </Button>
        </form>

        {state.inviteUrl && (
          <div
            role="status"
            className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm"
          >
            <p className="text-[#126B47]">
              Invitación creada para <strong>{state.email}</strong>
              {state.role ? ` como ${ROLE_LABELS[state.role]}` : ""}
              {state.expiresAt ? ` (vence el ${formatDate(state.expiresAt)})` : ""}.
              Este enlace solo se muestra una vez.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                readOnly
                value={state.inviteUrl}
                aria-label="Enlace de invitación"
                className="font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="outline" onClick={copyLink}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copiado" : "Copiar"}
              </Button>
              {mailto && (
                <Button asChild variant="outline">
                  <a href={mailto}>
                    <Mail className="h-4 w-4" />
                    Enviar por correo
                  </a>
                </Button>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MemberRowView({
  workspaceId,
  member,
  isSelf,
}: {
  workspaceId: string;
  member: MemberRow;
  isSelf: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function changeRole(role: WorkspaceRole) {
    setError(null);
    startTransition(async () => {
      const result = await changeMemberRoleAction({
        workspaceId,
        memberId: member.id,
        role,
      });
      if (result.error) setError(result.error);
    });
  }

  function toggleStatus() {
    setError(null);
    startTransition(async () => {
      const result = await setMemberStatusAction({
        workspaceId,
        memberId: member.id,
        status: member.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED",
      });
      if (result.error) setError(result.error);
    });
  }

  function anonymize() {
    if (
      !window.confirm(
        `¿Anonimizar a ${member.displayName}? Su nombre pasará a "Usuario eliminado" y se borrará su correo del perfil. El historial se conserva. No se puede deshacer.`,
      )
    ) {
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await anonymizeMemberAction({ workspaceId, userId: member.userId });
      if (result.error) setError(result.error);
    });
  }

  return (
    <tr className="align-middle" data-testid={`member-${member.email ?? member.userId}`}>
      <td className="py-3 pr-4">
        <p className="font-medium text-foreground">
          {member.displayName}
          {isSelf && <span className="ml-1.5 text-xs text-muted-foreground">(tú)</span>}
        </p>
        <p className="text-xs text-muted-foreground">{member.email ?? "—"}</p>
      </td>
      <td className="py-3 pr-4">
        <NativeSelect
          aria-label={`Rol de ${member.displayName}`}
          className="h-8 w-48 text-xs"
          value={member.role}
          onChange={(e) => changeRole(e.target.value as WorkspaceRole)}
          disabled={isPending}
        >
          {ALL_WORKSPACE_ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </NativeSelect>
      </td>
      <td className="py-3 pr-4">
        <Badge
          variant={member.status === "ACTIVE" ? "success" : member.status === "SUSPENDED" ? "destructive" : "secondary"}
          className="font-mono text-[11px]"
        >
          {member.status === "ACTIVE" ? "Activo" : member.status === "SUSPENDED" ? "Suspendido" : "Invitado"}
        </Badge>
      </td>
      <td className="py-3 pr-4 font-mono text-xs text-muted-foreground">
        {formatDate(member.joinedAt)}
      </td>
      <td className="py-3">
        <div className="flex flex-col items-start gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={toggleStatus}
            disabled={isPending}
          >
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : member.status === "SUSPENDED" ? (
              <UserCheck className="h-3.5 w-3.5" />
            ) : (
              <UserMinus className="h-3.5 w-3.5" />
            )}
            {member.status === "SUSPENDED" ? "Reactivar" : "Suspender"}
          </Button>
          {member.status === "SUSPENDED" && !isSelf && member.displayName !== "Usuario eliminado" && (
            <Button type="button" size="sm" variant="ghost" onClick={anonymize} disabled={isPending}>
              Anonimizar
            </Button>
          )}
          {error && <p role="alert" className="max-w-xs text-xs text-red-700">{error}</p>}
        </div>
      </td>
    </tr>
  );
}

function InvitationRowView({
  workspaceId,
  invitation,
}: {
  workspaceId: string;
  invitation: InvitationRow;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const expired = new Date(invitation.expiresAt).getTime() <= Date.now();

  return (
    <li className="flex flex-col justify-between gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center">
      <div>
        <p className="font-medium">{invitation.email}</p>
        <p className="text-xs text-muted-foreground">
          {ROLE_LABELS[invitation.role]} ·{" "}
          {expired ? "vencida" : `vence el ${formatDate(invitation.expiresAt)}`}
          {invitation.invitedBy ? ` · invitó ${invitation.invitedBy}` : ""}
        </p>
        {error && <p className="text-xs text-red-700">{error}</p>}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            const result = await revokeInvitationAction({
              workspaceId,
              invitationId: invitation.id,
            });
            if (result.error) setError(result.error);
          })
        }
      >
        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
        Revocar
      </Button>
    </li>
  );
}

function ReviewSettingsCard({
  workspaceId,
  obsoletePreviousAssetOnApprove,
}: {
  workspaceId: string;
  obsoletePreviousAssetOnApprove: boolean;
}) {
  const [checked, setChecked] = useState(obsoletePreviousAssetOnApprove);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function toggle(next: boolean) {
    setChecked(next);
    setError(null);
    startTransition(async () => {
      const result = await updateWorkspaceReviewSettingsAction({
        workspaceId,
        obsoletePreviousAssetOnApprove: next,
      });
      if (result.error) {
        setChecked(!next);
        setError(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-[#B84312]" />
          Reglas de aprobación
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4"
            checked={checked}
            disabled={isPending}
            onChange={(e) => toggle(e.target.checked)}
          />
          <span>
            Al aprobar una nueva versión de un activo, marcar como{" "}
            <code className="font-mono">OBSOLETE</code> la versión aprobada
            anterior.
            <span className="block text-xs text-muted-foreground">
              Las versiones aprobadas nunca se borran; solo dejan de ser la
              vigente.
            </span>
          </span>
        </label>
        {error && <p className="text-xs text-red-700">{error}</p>}
      </CardContent>
    </Card>
  );
}

export function MembersAdminClient({
  workspaceId,
  currentUserId,
  members,
  invitations,
  obsoletePreviousAssetOnApprove,
}: {
  workspaceId: string;
  currentUserId: string;
  members: MemberRow[];
  invitations: InvitationRow[];
  obsoletePreviousAssetOnApprove: boolean;
}) {
  const activeCount = members.filter((m) => m.status === "ACTIVE").length;

  return (
    <div className="space-y-6">
      <InviteForm workspaceId={workspaceId} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Miembros ({activeCount} activos de {members.length})
          </CardTitle>
          <CardDescription>
            Cada cambio de rol o de estado se valida en la base de datos y queda
            en la auditoría.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="pb-3 pr-4 font-medium">Persona</th>
                  <th className="pb-3 pr-4 font-medium">Rol</th>
                  <th className="pb-3 pr-4 font-medium">Estado</th>
                  <th className="pb-3 pr-4 font-medium">Alta</th>
                  <th className="pb-3 font-medium">Acceso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {members.map((member) => (
                  <MemberRowView
                    key={member.id}
                    workspaceId={workspaceId}
                    member={member}
                    isSelf={member.userId === currentUserId}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Invitaciones pendientes ({invitations.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {invitations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay invitaciones pendientes.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {invitations.map((inv) => (
                <InvitationRowView key={inv.id} workspaceId={workspaceId} invitation={inv} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ReviewSettingsCard
        workspaceId={workspaceId}
        obsoletePreviousAssetOnApprove={obsoletePreviousAssetOnApprove}
      />
    </div>
  );
}
