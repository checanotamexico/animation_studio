"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import {
  createEpisodeAction,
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

export function CreateEpisodeDialog({
  projectId,
  suggestedNumber,
  disabled,
}: {
  projectId: string;
  suggestedNumber: number;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    createEpisodeAction,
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
              ? "Requiere rol PRODUCER_ADMIN, CREATIVE_DIRECTOR o WRITER"
              : undefined
          }
        >
          <Plus className="h-4 w-4" />
          Nuevo Episodio
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Crear Episodio y Brief Creativo</DialogTitle>
          <DialogDescription>
            Define los metadatos de producción y el brief creativo (FR-004,
            FR-006). El episodio iniciará en estado{" "}
            <code className="font-mono text-foreground">DRAFT</code>.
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
          <input type="hidden" name="projectId" value={projectId} />

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="ep-number">Número *</Label>
              <Input
                id="ep-number"
                name="number"
                type="number"
                min={1}
                max={9999}
                defaultValue={suggestedNumber}
                required
                disabled={isPending}
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="ep-title">Título del episodio *</Label>
              <Input
                id="ep-title"
                name="title"
                placeholder="Ej. Piloto: El Gran Apagón de Croquetas"
                required
                minLength={2}
                maxLength={140}
                disabled={isPending}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ep-duration">Duración objetivo (segundos)</Label>
              <Input
                id="ep-duration"
                name="targetDurationSec"
                type="number"
                min={5}
                max={86400}
                placeholder="Ej. 180"
                disabled={isPending}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ep-due-date">Fecha objetivo de entrega</Label>
              <Input
                id="ep-due-date"
                name="dueDate"
                type="date"
                disabled={isPending}
              />
            </div>
          </div>

          <div className="space-y-4 rounded-lg border border-border bg-background/50 p-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                Brief Creativo (FR-006)
              </p>
              <p className="text-xs text-muted-foreground">
                Guía narrativa y operativa para guionistas, diseñadores y
                directores.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ep-objective">Objetivo del episodio *</Label>
              <Textarea
                id="ep-objective"
                name="objective"
                rows={2}
                placeholder="Ej. Presentar a los conductores felinos del Michinoticiero y cubrir la noticia urgente del día con ritmo ágil."
                required
                minLength={3}
                disabled={isPending}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ep-audience">Audiencia objetivo *</Label>
                <Input
                  id="ep-audience"
                  name="audience"
                  placeholder="Ej. Jóvenes y adultos amantes de gatos (16-35)"
                  required
                  minLength={2}
                  disabled={isPending}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="ep-tone">Tono y ritmo *</Label>
                <Input
                  id="ep-tone"
                  name="tone"
                  placeholder="Ej. Sátira noticiosa ágil, tierno y expresivo"
                  required
                  minLength={2}
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ep-constraints">
                Restricciones creativas / técnicas
              </Label>
              <Textarea
                id="ep-constraints"
                name="constraints"
                rows={2}
                placeholder="Ej. Mantener paleta oficial del estudio, sin marcas reales, apto para todo público, máximo 3 escenas clave."
                disabled={isPending}
              />
            </div>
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
                  Creando...
                </>
              ) : (
                "Crear episodio"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
