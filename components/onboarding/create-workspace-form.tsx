"use client";

import { useActionState } from "react";
import { Building2, Loader2, ShieldCheck } from "lucide-react";
import {
  createWorkspaceAction,
  type WorkspaceActionState,
} from "@/app/actions/workspaces";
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

const INITIAL_STATE: WorkspaceActionState = {};

export function CreateWorkspaceForm({ userEmail }: { userEmail: string }) {
  const [state, formAction, isPending] = useActionState(
    createWorkspaceAction,
    INITIAL_STATE,
  );

  return (
    <Card className="w-full max-w-lg border-border/80 bg-card/95 shadow-2xl">
      <CardHeader className="space-y-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-xl">Crea tu Workspace</CardTitle>
            <CardDescription className="text-xs">
              Sesión iniciada como {userEmail}
            </CardDescription>
          </div>
        </div>
        <p className="text-sm text-muted-foreground pt-1">
          Un workspace aísla proyectos, episodios, activos y registros de
          auditoría de tu estudio. Al crearlo se te asignará automáticamente el
          rol <span className="font-mono text-indigo-300">PRODUCER_ADMIN</span>.
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
          >
            {state.error}
          </div>
        )}

        <form action={formAction} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Nombre del estudio o workspace</Label>
            <Input
              id="name"
              name="name"
              type="text"
              placeholder="Ej. Michi Animation Studios"
              minLength={2}
              maxLength={80}
              required
              disabled={isPending}
            />
          </div>

          <input type="hidden" name="plan" value="free" />

          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Esta operación ejecuta una transacción segura en Supabase que crea
              el workspace, registra tu membresía{" "}
              <code className="font-mono text-foreground">ACTIVE</code> y guarda
              el evento en{" "}
              <code className="font-mono text-foreground">audit_logs</code>.
            </span>
          </div>

          <Button type="submit" className="w-full" disabled={isPending}>
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Creando workspace...
              </>
            ) : (
              "Crear Workspace y continuar"
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
