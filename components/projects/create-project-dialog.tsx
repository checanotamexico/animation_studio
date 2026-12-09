"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import {
  createProjectAction,
  type ProjectActionState,
} from "@/app/actions/projects";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const INITIAL_STATE: ProjectActionState = {};

export function CreateProjectDialog({
  workspaceId,
  disabled,
}: {
  workspaceId: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    createProjectAction,
    INITIAL_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      setOpen(false);
    }
  }, [state.success]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          disabled={disabled}
          title={
            disabled
              ? "Solo los usuarios con rol PRODUCER_ADMIN pueden crear proyectos"
              : undefined
          }
        >
          <Plus className="h-4 w-4" />
          Crear Proyecto
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nuevo Proyecto Audiovisual</DialogTitle>
          <DialogDescription>
            El proyecto se inicializará en estado{" "}
            <code className="font-mono text-foreground">DRAFT</code> y el evento
            quedará registrado en <code className="font-mono">audit_logs</code>.
          </DialogDescription>
        </DialogHeader>

        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
          >
            {state.error}
          </div>
        )}

        <form ref={formRef} action={formAction} className="space-y-4">
          <input type="hidden" name="workspaceId" value={workspaceId} />

          <div className="space-y-2">
            <Label htmlFor="project-title">Título del proyecto</Label>
            <Input
              id="project-title"
              name="title"
              placeholder="Ej. Michinoticiero Temporada 1"
              required
              minLength={2}
              maxLength={120}
              disabled={isPending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="project-format">Formato</Label>
            <Input
              id="project-format"
              name="format"
              placeholder="Ej. Serie 16:9, Corto 9:16, Comercial 4K"
              required
              minLength={2}
              maxLength={60}
              disabled={isPending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="project-style">Estilo visual</Label>
            <Input
              id="project-style"
              name="style"
              placeholder="Ej. 3D Estilizado, Anime 2D, Stop-Motion"
              required
              minLength={2}
              maxLength={80}
              disabled={isPending}
            />
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Guardando...
                </>
              ) : (
                "Crear proyecto"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
