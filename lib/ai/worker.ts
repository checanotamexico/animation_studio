import { deliverReviewMail } from "@/lib/ai/review-mail";
import { getAIAdapter } from "@/lib/ai/registry";
import { AIProviderError, type AIExecutionOutput } from "@/lib/ai/types";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";
import { generationEvent, generationSpan } from "@/lib/ai/observability";
import type { Json, Tables } from "@/types/database";

type WorkerClient = ReturnType<typeof createWorkerSupabaseClient>;

async function executeClaim(supabase: WorkerClient, task: Tables<"generation_tasks">) {
  const lease = task.lease_id;
  if (!lease) throw new Error("La tarea no tiene un lease activo.");
  const tags = { provider: task.provider, model: task.model, task_type: task.task_type };
  return generationSpan("generation.worker", tags, async () => {
    const deadline = AbortSignal.timeout(task.timeout_sec * 1000);
    const heartbeat = setInterval(() => {
      void supabase.from("generation_tasks").update({ heartbeat_at: new Date().toISOString() })
        .eq("id", task.id).eq("status", "RUNNING").eq("lease_id", lease)
        .then(({ error }) => { if (error) generationEvent("generation.heartbeat_error", tags, error.code); });
    }, Math.min(10_000, Math.max(250, task.timeout_sec * 250)));

    let output: AIExecutionOutput | undefined;
    let resultUri: string | null = null;
    let storedPath: string | undefined;
    let failure: AIProviderError | undefined;
    try {
      const parameters = task.parameters && typeof task.parameters === "object" && !Array.isArray(task.parameters)
        ? task.parameters : {};
      output = await generationSpan("generation.adapter", tags, () => getAIAdapter(task.provider).execute({
        taskId: task.id, attempt: task.attempt_number, timeoutSec: task.timeout_sec, signal: deadline,
        workspaceId: task.workspace_id, taskType: task.task_type,
        model: task.model, prompt: task.prompt, parameters,
      }));
      deadline.throwIfAborted();
      resultUri = output.resultUri ?? null;
      if (output.generatedBinary) {
        const path = task.workspace_id + "/generations/" + task.id + "/" + crypto.randomUUID()
          + "-output." + output.generatedBinary.extension;
        const storage = createWorkerSupabaseClient(deadline).storage.from(STUDIO_ASSETS_BUCKET);
        const { error } = await storage.upload(path, output.generatedBinary.data, {
          contentType: output.generatedBinary.contentType, upsert: false,
        });
        if (error) throw new AIProviderError("STORAGE", false, "No se pudo guardar la salida generada.");
        storedPath = path;
        deadline.throwIfAborted();
        resultUri = path;
      }
    } catch (error) {
      failure = deadline.aborted || (error instanceof Error && error.name === "TimeoutError")
        ? new AIProviderError("TIMEOUT", true, "El adaptador excedió su tiempo máximo.")
        : error instanceof AIProviderError
          ? error : new AIProviderError("PROVIDER_ERROR", false, "Falló la respuesta del proveedor.");
      generationEvent("generation.failed", tags, failure.code, failure);
    } finally {
      clearInterval(heartbeat);
    }

    const metadata = JSON.parse(JSON.stringify({
      ...output?.providerMetadata,
      ...(output?.resultText ? { result_text: output.resultText } : {}),
    })) as Json;
    const { data: accepted, error } = await supabase.rpc("finish_generation", {
      p_id: task.id,
      p_lease: lease,
      p_outcome: {
        result_uri: failure ? null : resultUri, provider_metadata: metadata,
        error_code: failure?.code, error_message: failure?.message, retryable: failure?.retryable,
        actual_cost_amount: output?.actualCostAmount, cost_source: output?.costSource,
        cost_currency: output?.costCurrency, units: output?.units,
      },
    });
    // An ambiguous DB response can mean the commit succeeded. Only remove an object
    // when the database explicitly rejected the lease or persisted a failure.
    if (!error && storedPath && (!accepted || failure)) {
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([storedPath]);
    }
    if (error) throw new Error("No se pudo cerrar la tarea: " + error.code);
    return { taskId: task.id, outcome: !accepted ? "SKIPPED" : failure ? "FAILED" : "COMPLETED" };
  });
}

export async function processGenerationBatch(limit = 4) {
  const supabase = createWorkerSupabaseClient();
  const { data: reaped, error: reapError } = await supabase.rpc("reap_generation_tasks");
  if (reapError) throw new Error("Reaper: " + reapError.code);
  const { data: tasks, error } = await supabase.rpc("claim_generation_batch", { p_limit: limit });
  if (error) throw new Error("Cola de generación: " + error.code);
  const outcomes = await Promise.allSettled(tasks.map((task) => executeClaim(supabase, task)));
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") generationEvent("generation.worker_error", {}, "WORKER", outcome.reason);
  }
  try { await deliverReviewMail(supabase); }
  catch (error) { generationEvent("generation.review_email_error", {}, "MAIL", error); }
  const { data: health, error: healthError } = await supabase.rpc("generation_health");
  if (healthError) generationEvent("generation.health_error", {}, healthError.code);
  if (health && typeof health === "object" && !Array.isArray(health)) {
    if (Number(health.reaped) > 0) generationEvent("generation.alert.stalled", {}, "TIMEOUT");
    if (Number(health.budget_exceeded) > 0) generationEvent("generation.alert.budget", {}, "BUDGET");
    for (const item of Array.isArray(health.provider_failures) ? health.provider_failures : []) {
      if (item && typeof item === "object" && !Array.isArray(item) && typeof item.provider === "string") {
        generationEvent("generation.alert.failure_rate", { provider: item.provider }, "FAILURE_RATE");
      }
    }
  }
  return { reaped, claimed: tasks.length, results: outcomes.map((result) => result.status === "fulfilled"
    ? result.value : { outcome: "WORKER_ERROR" }) };
}
