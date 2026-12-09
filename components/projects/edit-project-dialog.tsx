"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import {
  updateProjectAction,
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
import { Textarea } from "@/components/ui/textarea";

export interface EditableProject {
  id: string;
  workspaceId: string;
  title: string;
  format: string;
  style: string;
  creativeBible: Record<string, unknown>;
}

const INITIAL_STATE: ProjectActionState = {};

function bibleText(bible: Record<string, unknown>, key: string): string {
  const value = bible[key];
  return typeof value === "string" ? value : "";
}

export function EditProjectDialog({ project }: { project: EditableProject }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    updateProjectAction,
    INITIAL_STATE,
  );

  useEffect(() => {
    if (state.success) setOpen(false);
  }, [state]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Editar ${project.title}`}>
          <Pencil className="h-3.5 w-3.5" />
          Editar
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Editar proyecto</DialogTitle>
          <DialogDescription>
            Datos generales y biblia creativa. Cada cambio queda en la auditoría.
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

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="workspaceId" value={project.workspaceId} />
          <input type="hidden" name="projectId" value={project.id} />

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2 sm:col-span-3">
              <Label htmlFor="edit-title">Título</Label>
              <Input id="edit-title" name="title" defaultValue={project.title} required minLength={2} maxLength={120} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="edit-format">Formato</Label>
              <Input id="edit-format" name="format" defaultValue={project.format} required minLength={2} maxLength={60} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-style">Estilo visual</Label>
              <Input id="edit-style" name="style" defaultValue={project.style} required minLength={2} maxLength={80} />
            </div>
          </div>

          <fieldset className="space-y-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Biblia creativa
            </legend>
            <div className="space-y-2">
              <Label htmlFor="edit-logline">Logline</Label>
              <Input id="edit-logline" name="logline" defaultValue={bibleText(project.creativeBible, "logline")} maxLength={300} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-tone">Tono</Label>
              <Input id="edit-tone" name="tone" defaultValue={bibleText(project.creativeBible, "tone")} maxLength={300} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-world">Mundo y personajes</Label>
              <Textarea id="edit-world" name="world" rows={3} defaultValue={bibleText(project.creativeBible, "world")} maxLength={1500} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-visual-rules">Reglas visuales</Label>
              <Textarea id="edit-visual-rules" name="visualRules" rows={3} defaultValue={bibleText(project.creativeBible, "visual_rules")} maxLength={1500} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-references">Referencias</Label>
              <Textarea id="edit-references" name="references" rows={2} defaultValue={bibleText(project.creativeBible, "references")} maxLength={1500} />
            </div>
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Guardar cambios
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
