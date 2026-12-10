"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import {
  updateEpisodeAction,
  type EpisodeActionState,
} from "@/app/actions/episodes";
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

const INITIAL_STATE: EpisodeActionState = {};

export interface EditableEpisode {
  id: string;
  number: number;
  title: string;
  format: string | null;
  targetDurationSec: number | null;
  dueDate: string | null;
  objective: string;
  audience: string;
  tone: string;
  constraints: string;
}

/** Editar metadatos y brief del episodio (FR-004). */
export function EditEpisodeDialog({
  projectId,
  episode,
  locked,
}: {
  projectId: string;
  episode: EditableEpisode;
  locked: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    updateEpisodeAction,
    INITIAL_STATE,
  );

  useEffect(() => {
    if (state.success) {
      setOpen(false);
      router.refresh();
    }
  }, [state, router]);

  const dueDate = episode.dueDate ? episode.dueDate.slice(0, 10) : "";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={locked}
          title={
            locked
              ? "Un episodio aprobado o exportado ya no se puede editar."
              : undefined
          }
        >
          <Pencil className="h-4 w-4" />
          Editar episodio
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Editar episodio #{episode.number}</DialogTitle>
          <DialogDescription>
            Cambia los metadatos de producción y el brief creativo. Al aprobar
            el episodio, su contenido queda bloqueado.
          </DialogDescription>
        </DialogHeader>

        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-800"
          >
            {state.error}
          </div>
        )}

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="episodeId" value={episode.id} />

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="edit-ep-number">Número *</Label>
              <Input
                id="edit-ep-number"
                name="number"
                type="number"
                min={1}
                max={9999}
                defaultValue={episode.number}
                required
                disabled={isPending}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="edit-ep-title">Título *</Label>
              <Input
                id="edit-ep-title"
                name="title"
                defaultValue={episode.title}
                required
                minLength={2}
                maxLength={140}
                disabled={isPending}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="edit-ep-format">Formato</Label>
              <Input
                id="edit-ep-format"
                name="format"
                maxLength={60}
                placeholder="Ej. 16:9 · 3 min"
                defaultValue={episode.format ?? ""}
                disabled={isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-ep-duration">Duración (s)</Label>
              <Input
                id="edit-ep-duration"
                name="targetDurationSec"
                type="number"
                min={5}
                max={86400}
                defaultValue={episode.targetDurationSec ?? ""}
                disabled={isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-ep-due">Fecha objetivo</Label>
              <Input
                id="edit-ep-due"
                name="dueDate"
                type="date"
                defaultValue={dueDate}
                disabled={isPending}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-ep-objective">Objetivo *</Label>
            <Textarea
              id="edit-ep-objective"
              name="objective"
              rows={2}
              defaultValue={episode.objective}
              required
              minLength={3}
              disabled={isPending}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="edit-ep-audience">Audiencia *</Label>
              <Input
                id="edit-ep-audience"
                name="audience"
                defaultValue={episode.audience}
                required
                minLength={2}
                disabled={isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-ep-tone">Tono *</Label>
              <Input
                id="edit-ep-tone"
                name="tone"
                defaultValue={episode.tone}
                required
                minLength={2}
                disabled={isPending}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-ep-constraints">Restricciones</Label>
            <Textarea
              id="edit-ep-constraints"
              name="constraints"
              rows={2}
              defaultValue={episode.constraints}
              disabled={isPending}
            />
          </div>

          <DialogFooter>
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
