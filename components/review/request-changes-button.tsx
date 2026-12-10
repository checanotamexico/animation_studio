"use client";

import { useState, useTransition } from "react";
import { Loader2, RotateCcw } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * Botón "Pedir cambios" con comentario obligatorio (FR-020). Se usa para
 * activos y guiones en revisión.
 */
export function RequestChangesButton({
  itemLabel,
  disabled,
  disabledReason,
  onSubmit,
  onDone,
  size = "default",
}: {
  itemLabel: string;
  disabled?: boolean;
  disabledReason?: string;
  onSubmit: (comments: string) => Promise<{ error?: string }>;
  onDone?: () => void;
  size?: "default" | "sm";
}) {
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit() {
    setError(null);
    if (comments.trim().length < 3) {
      setError("El comentario es obligatorio (mínimo 3 caracteres).");
      return;
    }
    startTransition(async () => {
      const res = await onSubmit(comments.trim());
      if (res.error) {
        setError(res.error);
        return;
      }
      setComments("");
      setOpen(false);
      onDone?.();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size={size}
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
        >
          <RotateCcw className="h-4 w-4" />
          Pedir cambios
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pedir cambios · {itemLabel}</DialogTitle>
          <DialogDescription>
            La versión vuelve a borrador (DRAFT) con tu comentario para que el
            autor la corrija y la reenvíe a revisión.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="request-changes-comments">Comentario *</Label>
          <Textarea
            id="request-changes-comments"
            rows={4}
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            disabled={isPending}
            placeholder="Describe qué hay que corregir."
          />
          {error && (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" onClick={submit} disabled={isPending}>
            {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Enviar solicitud de cambios
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
