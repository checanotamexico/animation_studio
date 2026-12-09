import type { SupabaseClient } from "@supabase/supabase-js";
import { getAIAdapter } from "@/lib/ai/registry";
import { logAuditEvent } from "@/lib/audit";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";
import type { Database, Json } from "@/types/database";

export interface ProcessTaskResult {
  taskId: string;
  outcome: "COMPLETED" | "FAILED" | "SKIPPED";
  error?: string;
}

/**
 * Procesa una tarea de generación en estado `QUEUED` de forma idempotente:
 * 1. Reclama atómicamente `QUEUED -> RUNNING` (evita doble ejecución concurrente).
 * 2. Invoca el adaptador IA desacoplado (`mock-studio`, `google-gemini`, etc.).
 * 3. Sube binarios generados al bucket privado `studio-assets` bajo
 *    `{workspace_id}/generations/{task_id}/...`.
 * 4. Actualiza `generation_tasks` (`COMPLETED` o `FAILED`), sincroniza el estado
 *    de la escena (`GENERATING -> IN_REVIEW`) y audita el evento en `audit_logs`.
 */
export async function processGenerationTask(
  taskId: string,
  options?: {
    supabase?: SupabaseClient<Database>;
    accessToken?: string;
    actorUserId?: string;
  },
): Promise<ProcessTaskResult> {
  const supabase =
    options?.supabase ?? createWorkerSupabaseClient(options?.accessToken);

  const startedAtIso = new Date().toISOString();

  // Reclamo atómico idempotente: solo transiciona si sigue en QUEUED
  const { data: claimedTask, error: claimError } = await supabase
    .from("generation_tasks")
    .update({
      status: "RUNNING",
      started_at: startedAtIso,
      progress: 20,
      error_message: null,
    })
    .eq("id", taskId)
    .eq("status", "QUEUED")
    .select("*")
    .maybeSingle();

  if (claimError) {
    console.error("[ai-worker] Error reclamando tarea:", claimError);
    return { taskId, outcome: "SKIPPED", error: claimError.message };
  }

  if (!claimedTask) {
    // Ya fue reclamada, completada, fallida o cancelada
    return { taskId, outcome: "SKIPPED" };
  }

  const actorUserId =
    options?.actorUserId ?? claimedTask.created_by ?? "";

  try {
    // Sincronizar estado de la escena a GENERATING
    if (claimedTask.scene_id) {
      await supabase
        .from("scenes")
        .update({ status: "GENERATING" })
        .eq("id", claimedTask.scene_id)
        .in("status", ["DRAFT", "READY_TO_GENERATE", "CHANGES_REQUESTED"]);
    }

    const adapter = getAIAdapter(claimedTask.provider);

    const rawParams =
      claimedTask.parameters &&
      typeof claimedTask.parameters === "object" &&
      !Array.isArray(claimedTask.parameters)
        ? (claimedTask.parameters as Record<string, unknown>)
        : {};

    const output = await adapter.execute({
      taskId: claimedTask.id,
      workspaceId: claimedTask.workspace_id,
      taskType: claimedTask.task_type,
      model: claimedTask.model,
      prompt: claimedTask.prompt,
      parameters: rawParams,
    });

    let resultUri = output.resultUri ?? null;

    if (output.generatedBinary) {
      const storagePath = `${claimedTask.workspace_id}/generations/${claimedTask.id}/${Date.now()}-output.${output.generatedBinary.extension}`;

      const { error: uploadError } = await supabase.storage
        .from(STUDIO_ASSETS_BUCKET)
        .upload(storagePath, output.generatedBinary.data, {
          contentType: output.generatedBinary.contentType,
          upsert: true,
        });

      if (uploadError) {
        throw new Error(
          `Error guardando salida en Storage (${STUDIO_ASSETS_BUCKET}): ${uploadError.message}`,
        );
      }

      resultUri = storagePath;
    }

    const completedAtIso = new Date().toISOString();
    const mergedMetadata: Record<string, Json | undefined> = {};
    for (const [k, v] of Object.entries(output.providerMetadata)) {
      if (
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "boolean" ||
        v === null
      ) {
        mergedMetadata[k] = v;
      } else if (v !== undefined) {
        mergedMetadata[k] = JSON.stringify(v);
      }
    }
    if (output.resultText && !mergedMetadata.result_text) {
      mergedMetadata.result_text = output.resultText;
    }

    const { error: completeError } = await supabase
      .from("generation_tasks")
      .update({
        status: "COMPLETED",
        progress: 100,
        result_uri: resultUri,
        cost_amount: output.costAmount,
        cost_currency: output.costCurrency ?? "USD",
        provider_metadata: mergedMetadata,
        completed_at: completedAtIso,
        error_message: null,
      })
      .eq("id", claimedTask.id);

    if (completeError) {
      throw new Error(completeError.message);
    }

    // Actualizar escena asociada: GENERATING -> IN_REVIEW
    if (claimedTask.scene_id) {
      await supabase
        .from("scenes")
        .update({ status: "IN_REVIEW" })
        .eq("id", claimedTask.scene_id)
        .in("status", ["GENERATING", "DRAFT", "READY_TO_GENERATE"]);
    }

    if (actorUserId) {
      await logAuditEvent(supabase, {
        workspaceId: claimedTask.workspace_id,
        userId: actorUserId,
        action: "GENERATION_COMPLETED",
        entityType: "generation_task",
        entityId: claimedTask.id,
        metadata: {
          task_type: claimedTask.task_type,
          provider: claimedTask.provider,
          model: claimedTask.model,
          attempt_number: claimedTask.attempt_number,
          cost_amount: output.costAmount,
          cost_currency: output.costCurrency ?? "USD",
          result_uri: resultUri,
        },
      });
    }

    return { taskId: claimedTask.id, outcome: "COMPLETED" };
  } catch (err) {
    const errorMessage =
      err instanceof Error
        ? err.message
        : "Error inesperado ejecutando el adaptador de IA.";

    await supabase
      .from("generation_tasks")
      .update({
        status: "FAILED",
        error_message: errorMessage,
        completed_at: new Date().toISOString(),
      })
      .eq("id", claimedTask.id);

    // Si la escena quedó en GENERATING, devolverla a READY_TO_GENERATE
    if (claimedTask.scene_id) {
      await supabase
        .from("scenes")
        .update({ status: "READY_TO_GENERATE" })
        .eq("id", claimedTask.scene_id)
        .eq("status", "GENERATING");
    }

    if (actorUserId) {
      await logAuditEvent(supabase, {
        workspaceId: claimedTask.workspace_id,
        userId: actorUserId,
        action: "GENERATION_FAILED",
        entityType: "generation_task",
        entityId: claimedTask.id,
        metadata: {
          task_type: claimedTask.task_type,
          provider: claimedTask.provider,
          model: claimedTask.model,
          attempt_number: claimedTask.attempt_number,
          error_message: errorMessage.slice(0, 300),
        },
      });
    }

    return { taskId: claimedTask.id, outcome: "FAILED", error: errorMessage };
  }
}
