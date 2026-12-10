import { ExportPipelineError, runExportPipeline } from "@/lib/export/pipeline";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { mediaAbortSignal, MediaToolError } from "@/lib/media/ffmpeg";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";
import type { Json, Tables } from "@/types/database";

const CONTROL_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 20_000;

class LeaseLost extends Error {}

function log(event: string, row: Tables<"exports">, metrics: Record<string, unknown> = {}) {
  console.info(JSON.stringify({ event, exportId: row.id, attempt: row.attempt, ...metrics }));
}

export async function processNextExport(options: {
  timeoutMs: number;
  tempRoot: string;
  signal: AbortSignal;
  render?: typeof runExportPipeline;
}): Promise<boolean> {
  const control = () => createWorkerSupabaseClient(AbortSignal.timeout(CONTROL_TIMEOUT_MS));
  const { data, error } = await control().rpc("claim_export");
  if (error) throw new Error("No se pudo reclamar una exportación.");
  const row = data?.[0];
  if (!row) return false;
  if (!row.lease_token) throw new Error("La exportación reclamada no tiene lease.");

  const exportId = row.id;
  const token = row.lease_token;
  const started = Date.now();
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const lease = new AbortController();
  const signal = AbortSignal.any([deadline, options.signal, lease.signal]);

  async function advance(stage: string, progress?: number, result?: Json, reason?: string) {
    const { data: updated, error: updateError } = await control().rpc("advance_export", {
      p_id: exportId,
      p_token: token,
      p_stage: stage,
      p_progress: progress,
      p_result: result,
      p_error: reason,
    });
    if (updateError) throw new ExportPipelineError("No se pudo guardar el estado de la exportación.", true);
    if (!updated) throw new LeaseLost();
  }

  const heartbeat = setInterval(() => {
    void advance("heartbeat").catch((err: unknown) => lease.abort(err));
  }, HEARTBEAT_MS);
  log("export_claimed", row);

  try {
    const render = options.render ?? runExportPipeline;
    const result = await mediaAbortSignal.run(signal, () => render(createWorkerSupabaseClient(signal), row, {
      signal,
      tempRoot: options.tempRoot,
      progress: async (stage, progress) => {
        signal.throwIfAborted();
        await advance(stage, progress);
      },
    }));
    signal.throwIfAborted();
    await advance(result.failure ? "failed" : "completed", 100, result.update, result.failure);
    log(result.failure ? "export_failed" : "export_completed", row, {
      elapsedMs: Date.now() - started,
      code: result.failure ? "media_validation" : undefined,
    });
  } catch (err) {
    if (err instanceof LeaseLost || lease.signal.reason instanceof LeaseLost) {
      log("export_lease_lost", row, { elapsedMs: Date.now() - started });
      return true;
    }
    const known = err instanceof ExportPipelineError || err instanceof MediaToolError;
    const retry = signal.aborted || (known && err.retryable) || err instanceof TypeError;
    const reason = deadline.aborted ? "La exportación superó el tiempo máximo de un intento."
      : options.signal.aborted ? "El worker se detuvo durante la exportación."
      : lease.signal.aborted ? "Se interrumpió la comunicación con la cola."
      : err instanceof ExportPipelineError ? err.message
      : err instanceof MediaToolError ? "FFmpeg no pudo procesar el material de la exportación."
      : retry ? "Se interrumpió una operación de red durante la exportación."
      : "No se pudo procesar la exportación.";
    const stage = retry && row.attempt < 3 ? "retry_wait" : "failed";
    try {
      await advance(stage, undefined, undefined, reason);
      log(stage === "failed" ? "export_failed" : "export_retry_scheduled", row, {
        elapsedMs: Date.now() - started,
        reason,
      });
    } catch {
      log("export_transition_unconfirmed", row, { elapsedMs: Date.now() - started });
    }
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

export async function purgeExportOrphans() {
  const supabase = createWorkerSupabaseClient(AbortSignal.timeout(30_000));
  const { data, error } = await supabase.rpc("export_orphan_objects");
  if (error) throw new Error("No se pudieron consultar los archivos huérfanos.");
  if (!data?.length) return;
  const { error: removeError } = await supabase.storage.from(STUDIO_ASSETS_BUCKET)
    .remove(data.map(({ object_path }) => object_path));
  if (removeError) throw new Error("No se pudieron limpiar los archivos huérfanos.");
  console.info(JSON.stringify({ event: "export_orphans_purged", count: data.length }));
}
