import type { SupabaseClient } from "@supabase/supabase-js";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import type { Database, RetentionKind } from "@/types/database";

export interface RetentionCandidate {
  kind: RetentionKind;
  workspace_id: string;
  entity_type: string;
  entity_id: string;
  object_path: string;
}

export interface RetentionRunResult {
  dryRun: boolean;
  candidates: number;
  purged: number;
  failed: number;
  byKind: Partial<Record<RetentionKind, number>>;
}

/** El borrado real solo ocurre con RETENTION_PURGE_ENABLED=true; si no, es un simulacro. */
export function retentionPurgeEnabled() {
  return process.env.RETENTION_PURGE_ENABLED?.trim().toLowerCase() === "true";
}

/**
 * Aplica la retención PD-06: pide candidatos a la base (rutas validadas dentro de
 * la carpeta del workspace), borra los archivos con la API de Storage y deja
 * constancia en retention_purge_log + auditoría. Las filas se conservan.
 */
export async function runRetention(
  supabase: SupabaseClient<Database>,
  options: { dryRun: boolean; limit?: number },
): Promise<RetentionRunResult> {
  const { data, error } = await supabase.rpc("retention_candidates", { p_limit: options.limit ?? 200 });
  if (error) throw new Error(`No se pudieron leer los candidatos de retención: ${error.message}`);
  const candidates = (data ?? []) as RetentionCandidate[];
  const byKind: Partial<Record<RetentionKind, number>> = {};
  for (const candidate of candidates) byKind[candidate.kind] = (byKind[candidate.kind] ?? 0) + 1;

  const result: RetentionRunResult = { dryRun: options.dryRun, candidates: candidates.length, purged: 0, failed: 0, byKind };
  if (options.dryRun || candidates.length === 0) return result;

  for (let index = 0; index < candidates.length; index += 50) {
    const batch = candidates.slice(index, index + 50);
    const { error: removeError } = await supabase.storage
      .from(STUDIO_ASSETS_BUCKET)
      .remove(batch.map((candidate) => candidate.object_path));

    for (const candidate of batch) {
      const ok = !removeError;
      const { error: logError } = await supabase.rpc("record_retention_purge", {
        p_kind: candidate.kind,
        p_workspace_id: candidate.workspace_id,
        p_entity_type: candidate.entity_type,
        p_entity_id: candidate.entity_id,
        p_object_path: candidate.object_path,
        p_ok: ok,
        p_error: removeError ? removeError.message : null,
      });
      if (ok && !logError) result.purged += 1;
      else result.failed += 1;
    }
  }
  return result;
}
