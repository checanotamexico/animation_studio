"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, UserPlus } from "lucide-react";
import {
  createCharacterAction,
  type AssetActionState,
} from "@/app/actions/assets";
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

const INITIAL_STATE: AssetActionState = {};

export function CreateCharacterDialog({
  projectId,
  disabled,
}: {
  projectId: string;
  disabled: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    createCharacterAction,
    INITIAL_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      setOpen(false);
      router.refresh();
    }
  }, [state.success, router]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          disabled={disabled}
          title={
            disabled
              ? "Requiere rol de diseño, dirección o administración"
              : undefined
          }
        >
          <UserPlus className="h-4 w-4" />
          Nuevo Personaje
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nueva Ficha de Personaje (FR-009)</DialogTitle>
          <DialogDescription>
            Define los rasgos bloqueados de continuidad visual y el perfil de
            voz del personaje.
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

          <div className="space-y-2">
            <Label htmlFor="char-name">Nombre del personaje *</Label>
            <Input
              id="char-name"
              name="name"
              placeholder="Ej. Don Bigotes (Conductor Principal)"
              required
              minLength={2}
              maxLength={120}
              disabled={isPending}
            />
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-background/50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
              Rasgos Bloqueados (locked_traits)
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="char-palette">Paleta de color *</Label>
                <Input
                  id="char-palette"
                  name="colorPalette"
                  placeholder="Ej. Naranja atigrado, blanco crema, azul marino"
                  required
                  disabled={isPending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="char-style">Estilo visual y proporciones *</Label>
                <Input
                  id="char-style"
                  name="visualStyle"
                  placeholder="Ej. 3D estilizado, ojos ámbar grandes, bigotes largos"
                  required
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="char-outfit">Vestimenta base *</Label>
              <Input
                id="char-outfit"
                name="baseOutfit"
                placeholder="Ej. Saco azul marino de noticiero, corbata roja con patitas, micrófono de solapa"
                required
                disabled={isPending}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="char-dnc">Reglas inmutables / No cambiar</Label>
              <Textarea
                id="char-dnc"
                name="doNotChange"
                rows={2}
                placeholder="Ej. Siempre conserva muesca pequeña en la oreja izquierda y gafas redondas doradas."
                disabled={isPending}
              />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-background/50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
              Configuración de Voz (voice_config)
            </p>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="char-voice-tone">Tono / Timbre *</Label>
                <Input
                  id="char-voice-tone"
                  name="voiceTone"
                  placeholder="Ej. Barítono serio pero cálido"
                  required
                  disabled={isPending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="char-voice-pace">Ritmo</Label>
                <Input
                  id="char-voice-pace"
                  name="voicePace"
                  placeholder="Ej. Ágil, locutor de noticias"
                  disabled={isPending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="char-voice-accent">Acento / Idioma</Label>
                <Input
                  id="char-voice-accent"
                  name="voiceAccent"
                  placeholder="Ej. Español neutro / MX"
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="char-voice-notes">Notas de dirección vocal</Label>
              <Input
                id="char-voice-notes"
                name="voiceReferenceNotes"
                placeholder="Ej. Ronroneo sutil al cerrar cada titular importante."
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
                  Guardando...
                </>
              ) : (
                "Guardar ficha"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
