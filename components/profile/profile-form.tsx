"use client";

import { useActionState } from "react";
import { Loader2, Save } from "lucide-react";
import { updateMyProfileAction } from "@/app/actions/members";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ProfileForm({ displayName }: { displayName: string }) {
  const [state, formAction, isPending] = useActionState(updateMyProfileAction, {});

  return (
    <form action={formAction} className="space-y-4">
      {state.error && (
        <p role="alert" className="text-sm text-red-400">
          {state.error}
        </p>
      )}
      {state.success && (
        <p role="status" className="text-sm text-emerald-300">
          Perfil actualizado.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor="displayName">Nombre visible</Label>
        <Input
          id="displayName"
          name="displayName"
          defaultValue={displayName}
          maxLength={80}
          required
          disabled={isPending}
        />
        <p className="text-xs text-muted-foreground">
          Es el nombre que ve tu equipo en revisiones, auditoría y exportaciones.
        </p>
      </div>
      <Button type="submit" disabled={isPending}>
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Guardar
      </Button>
    </form>
  );
}
