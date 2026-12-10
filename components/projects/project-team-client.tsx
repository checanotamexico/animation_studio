"use client";

import { useState, useTransition } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import {
  removeProjectTeamMemberAction,
  upsertProjectTeamMemberAction,
} from "@/app/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ROLE_LABELS } from "@/lib/auth/roles";
import type { WorkspaceRole } from "@/types/database";

export interface TeamCandidate {
  userId: string;
  displayName: string;
  role: WorkspaceRole;
}

export interface TeamMember extends TeamCandidate {
  responsibility: string;
}

export function ProjectTeamClient({
  projectId,
  canManage,
  team,
  candidates,
}: {
  projectId: string;
  canManage: boolean;
  team: TeamMember[];
  candidates: TeamCandidate[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const available = candidates.filter((c) => !team.some((t) => t.userId === c.userId));

  function add(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await upsertProjectTeamMemberAction({
        projectId,
        userId: String(formData.get("userId") ?? ""),
        responsibility: String(formData.get("responsibility") ?? ""),
      });
      if (result.error) setError(result.error);
    });
  }

  function remove(userId: string) {
    setError(null);
    startTransition(async () => {
      const result = await removeProjectTeamMemberAction({ projectId, userId });
      if (result.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}

      {team.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Todavía no hay personas asignadas a este proyecto.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {team.map((member) => (
            <li key={member.userId} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <p className="font-medium">{member.displayName}</p>
                <p className="text-xs text-muted-foreground">
                  {ROLE_LABELS[member.role]}
                  {member.responsibility ? ` · ${member.responsibility}` : ""}
                </p>
              </div>
              {canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => remove(member.userId)}
                  disabled={isPending}
                  aria-label={`Quitar a ${member.displayName}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Quitar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && available.length > 0 && (
        <form action={add} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="team-user">Persona</Label>
            <NativeSelect id="team-user" name="userId" required disabled={isPending}>
              {available.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.displayName} · {ROLE_LABELS[c.role]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-responsibility">Responsabilidad</Label>
            <Input id="team-responsibility" name="responsibility" maxLength={120} placeholder="Ej. Animación de escenas 1–3" disabled={isPending} />
          </div>
          <Button type="submit" disabled={isPending}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Asignar
          </Button>
        </form>
      )}
    </div>
  );
}
