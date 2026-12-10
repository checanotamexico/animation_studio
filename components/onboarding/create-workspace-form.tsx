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
    <Card className="w-full max-w-lg border-[#DDD7C9] bg-white shadow-[0_14px_40px_rgba(19,34,56,0.12)]">
      <CardHeader className="space-y-2">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#132238] text-[#FF6B2B]">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-xl text-[#132238]">
              Crea tu Workspace
            </CardTitle>
            <CardDescription className="text-xs text-[#2D3748]">
              Sesión iniciada como {userEmail}
            </CardDescription>
          </div>
        </div>
        <p className="pt-1 text-sm text-[#2D3748]">
          Un workspace aísla proyectos, episodios, activos y registros de
          auditoría de tu estudio. Al crearlo se te asignará automáticamente el
          rol{" "}
          <span className="rounded bg-[#132238]/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-[#132238]">
            PRODUCER_ADMIN
          </span>
          .
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-red-600/35 bg-red-50 p-3 text-sm text-red-800"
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
              placeholder="Ej. Michiestudio IA Animacion"
              minLength={2}
              maxLength={80}
              required
              disabled={isPending}
            />
          </div>

          <input type="hidden" name="plan" value="free" />

          <div className="flex items-start gap-2.5 rounded-lg border border-[#1E9E6A]/30 bg-[#1E9E6A]/8 p-3 text-xs text-[#2D3748]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1E9E6A]" />
            <span>
              Esta operación ejecuta una transacción segura en Supabase que crea
              el workspace, registra tu membresía{" "}
              <code className="font-mono font-semibold text-[#132238]">ACTIVE</code>{" "}
              y guarda el evento en{" "}
              <code className="font-mono font-semibold text-[#132238]">audit_logs</code>.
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
