"use client";

import { useState, useTransition } from "react";
import { savePilotInputsAction } from "@/app/actions/pilot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface PilotInputsFormProps {
  workspaceId: string;
  episodeId: string;
  episodeLabel: string;
  personHours: number | null;
  panelScore: number | null;
  notes: string | null;
}

/** Captura de M2 (horas-persona) y M9 (panel) para un episodio del piloto. */
export function PilotInputsForm({
  workspaceId,
  episodeId,
  episodeLabel,
  personHours,
  panelScore,
  notes,
}: PilotInputsFormProps) {
  const [hours, setHours] = useState(personHours?.toString() ?? "");
  const [score, setScore] = useState(panelScore?.toString() ?? "");
  const [text, setText] = useState(notes ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const idPrefix = `pilot-${episodeId}`;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const result = await savePilotInputsAction({
        workspaceId,
        episodeId,
        personHours: hours,
        panelScore: score,
        notes: text,
      });
      setMessage(result.error ? { ok: false, text: result.error } : { ok: true, text: "Datos guardados." });
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label={`Datos manuales de ${episodeLabel}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-hours`}>Horas-persona (M2)</Label>
          <Input
            id={`${idPrefix}-hours`}
            type="number"
            inputMode="decimal"
            min={0}
            max={10000}
            step={0.25}
            value={hours}
            onChange={(event) => setHours(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-score`}>Calificación del panel, 1 a 5 (M9)</Label>
          <Input
            id={`${idPrefix}-score`}
            type="number"
            inputMode="decimal"
            min={1}
            max={5}
            step={0.1}
            value={score}
            onChange={(event) => setScore(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-notes`}>Notas del panel</Label>
        <Textarea
          id={`${idPrefix}-notes`}
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar datos"}
        </Button>
        {message && (
          <p role="status" className={message.ok ? "text-xs text-[#126B47]" : "text-xs text-red-700"}>
            {message.text}
          </p>
        )}
      </div>
    </form>
  );
}
