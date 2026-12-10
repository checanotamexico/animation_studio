"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { APPROVAL_ROLES, AuthorizationError, requireWorkspaceRole } from "@/lib/auth/permissions";

const optionalNumber = (min: number, max: number, message: string) =>
  z.preprocess(
    (value) => (value === "" || value === null || value === undefined ? null : Number(value)),
    z.number({ message }).min(min, message).max(max, message).nullable(),
  );

const inputsSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  personHours: optionalNumber(0, 10000, "Las horas-persona deben estar entre 0 y 10000."),
  panelScore: optionalNumber(1, 5, "La calificación del panel va de 1 a 5."),
  notes: z.string().trim().max(2000, "Las notas admiten hasta 2000 caracteres.").optional().default(""),
});

/** Registra M2 (horas-persona) y M9 (calificación del panel) de un episodio del piloto. */
export async function savePilotInputsAction(input: {
  workspaceId: string;
  episodeId: string;
  personHours: string | number | null;
  panelScore: string | number | null;
  notes?: string;
}): Promise<{ error?: string }> {
  const parsed = inputsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }
  try {
    const { supabase } = await requireWorkspaceRole(parsed.data.workspaceId, APPROVAL_ROLES);
    const { error } = await supabase.rpc("set_pilot_episode_inputs", {
      p_episode_id: parsed.data.episodeId,
      p_person_hours: parsed.data.personHours,
      p_panel_score: parsed.data.panelScore,
      p_notes: parsed.data.notes || null,
    });
    if (error) return { error: error.message };
    revalidatePath("/dashboard/pilot");
    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al guardar los datos del piloto." };
  }
}
