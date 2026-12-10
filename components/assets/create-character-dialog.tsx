"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, UserPlus } from "lucide-react";
import {
  createCharacterAction,
  updateCharacterAction,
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
import { parseLockedTraits, parseVoiceConfig } from "@/lib/domain/metadata";
import type { Tables } from "@/types/database";

const INITIAL_STATE: AssetActionState = {};

/**
 * Crea una ficha de personaje o, con `character`, la edita (WP-4.2): editar
 * abre la versión siguiente en DRAFT y conserva el historial.
 */
export function CreateCharacterDialog({
  projectId,
  disabled,
  character,
}: {
  projectId: string;
  disabled: boolean;
  character?: Tables<"characters">;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    character ? updateCharacterAction : createCharacterAction,
    INITIAL_STATE,
  );
  const traits = parseLockedTraits(character?.locked_traits);
  const voice = parseVoiceConfig(character?.voice_config);
  const idp = character ? `char-${character.id.slice(0, 8)}` : "char";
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
          size={character ? "sm" : "default"}
          disabled={disabled}
          title={
            disabled
              ? "Requiere rol de diseño, dirección o administración"
              : undefined
          }
        >
          {character ? <Pencil className="h-3.5 w-3.5" /> : <UserPlus className="h-4 w-4" />}
          {character ? "Editar ficha" : "Nuevo Personaje"}
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {character
              ? `Editar ${character.name} (v${character.version_number} → v${character.version_number + 1})`
              : "Nueva Ficha de Personaje (FR-009)"}
          </DialogTitle>
          <DialogDescription>
            {character
              ? "Guardar crea una versión nueva en borrador; la versión actual queda en el historial y hay que volver a aprobar la ficha."
              : "Define los rasgos bloqueados de continuidad visual y el perfil de voz del personaje."}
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
          {character && <input type="hidden" name="characterId" value={character.id} />}

          <div className="space-y-2">
            <Label htmlFor={`${idp}-name`}>Nombre del personaje *</Label>
            <Input
              id={`${idp}-name`}
              name="name"
              defaultValue={character?.name ?? ""}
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
                <Label htmlFor={`${idp}-palette`}>Paleta de color *</Label>
                <Input
                  id={`${idp}-palette`}
                  name="colorPalette"
                  defaultValue={traits.color_palette ?? ""}
                  placeholder="Ej. Naranja atigrado, blanco crema, azul marino"
                  required
                  disabled={isPending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${idp}-style`}>Estilo visual y proporciones *</Label>
                <Input
                  id={`${idp}-style`}
                  name="visualStyle"
                  defaultValue={traits.visual_style ?? ""}
                  placeholder="Ej. 3D estilizado, ojos ámbar grandes, bigotes largos"
                  required
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idp}-outfit`}>Vestimenta base *</Label>
              <Input
                id={`${idp}-outfit`}
                name="baseOutfit"
                defaultValue={traits.base_outfit ?? ""}
                placeholder="Ej. Saco azul marino de noticiero, corbata roja con patitas, micrófono de solapa"
                required
                disabled={isPending}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idp}-dnc`}>Reglas inmutables / No cambiar</Label>
              <Textarea
                id={`${idp}-dnc`}
                name="doNotChange"
                defaultValue={traits.do_not_change ?? ""}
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
                <Label htmlFor={`${idp}-voice-tone`}>Tono / Timbre *</Label>
                <Input
                  id={`${idp}-voice-tone`}
                  name="voiceTone"
                  defaultValue={voice.tone ?? ""}
                  placeholder="Ej. Barítono serio pero cálido"
                  required
                  disabled={isPending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${idp}-voice-pace`}>Ritmo</Label>
                <Input
                  id={`${idp}-voice-pace`}
                  name="voicePace"
                  defaultValue={voice.pace ?? ""}
                  placeholder="Ej. Ágil, locutor de noticias"
                  disabled={isPending}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${idp}-voice-accent`}>Acento / Idioma</Label>
                <Input
                  id={`${idp}-voice-accent`}
                  name="voiceAccent"
                  defaultValue={voice.accent ?? ""}
                  placeholder="Ej. Español neutro / MX"
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idp}-voice-notes`}>Notas de dirección vocal</Label>
              <Input
                id={`${idp}-voice-notes`}
                name="voiceReferenceNotes"
                defaultValue={voice.reference_notes ?? ""}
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
