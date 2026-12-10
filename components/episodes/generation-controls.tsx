"use client";

import { useState, useTransition } from "react";
import { approveScenePlanAction, configureGenerationBudgetAction } from "@/app/actions/production";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function GenerationControls({ projectId, episodeId, approved, canApprove, canConfigure,
  projectBudget, episodeBudget, allowOverride }: {
  projectId: string; episodeId: string; approved: boolean; canApprove: boolean; canConfigure: boolean;
  projectBudget: number | null; episodeBudget: number | null; allowOverride: boolean;
}) {
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-md border p-3">
      <div className="space-y-2">
        <p className="text-sm">{approved ? "Plan de escenas aprobado" : "Plan de escenas pendiente de aprobación"}</p>
        {canApprove && !approved && (
          <Button size="sm" disabled={pending} onClick={() => startTransition(async () => {
            const result = await approveScenePlanAction({ projectId, episodeId });
            setFeedback(result.error ?? "Plan aprobado.");
          })}>Aprobar plan de escenas</Button>
        )}
      </div>
      {canConfigure && (
        <details className="text-sm">
          <summary className="cursor-pointer">Presupuesto de generación</summary>
          <form className="mt-2 grid gap-2" onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const amount = (key: string) => fields.get(key) === "" ? null : Number(fields.get(key));
            startTransition(async () => {
              const result = await configureGenerationBudgetAction({
                projectId, episodeId, projectBudget: amount("projectBudget"), episodeBudget: amount("episodeBudget"),
                allowOverride: fields.has("allowOverride"),
              });
              setFeedback(result.error ?? "Presupuesto guardado.");
            });
          }}>
            <label>Proyecto (USD)<Input name="projectBudget" type="number" step="0.000001" min="0" defaultValue={projectBudget ?? ""} /></label>
            <label>Episodio (USD)<Input name="episodeBudget" type="number" step="0.000001" min="0" defaultValue={episodeBudget ?? ""} /></label>
            <label className="flex gap-2"><input type="checkbox" name="allowOverride" defaultChecked={allowOverride} />
              Permitir exceder el límite con confirmación de Producción
            </label>
            <Button size="sm" disabled={pending}>Guardar presupuesto</Button>
          </form>
        </details>
      )}
      {feedback && <p role="status" className="text-sm">{feedback}</p>}
    </div>
  );
}
