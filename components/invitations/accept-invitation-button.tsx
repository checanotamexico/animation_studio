"use client";

import { useState, useTransition } from "react";
import { Check, Loader2 } from "lucide-react";
import {
  acceptInvitationAction,
  acceptPendingInvitationAction,
} from "@/app/actions/members";
import { Button } from "@/components/ui/button";

/**
 * Acepta una invitación por token (enlace) o por id (invitaciones pendientes
 * del propio correo). La acción redirige al dashboard al terminar.
 */
export function AcceptInvitationButton({
  token,
  invitationId,
  label = "Aceptar invitación",
}: {
  token?: string;
  invitationId?: string;
  label?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function accept() {
    setError(null);
    startTransition(async () => {
      const result = token
        ? await acceptInvitationAction(token)
        : await acceptPendingInvitationAction(invitationId ?? "");
      if (result?.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-2">
      <Button type="button" onClick={accept} disabled={isPending}>
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {label}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
