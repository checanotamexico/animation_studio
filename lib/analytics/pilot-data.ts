import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, PilotEpisodeMetricsRow, PilotSceneMetricsRow } from "@/types/database";

/** Lee las vistas del piloto (security_invoker: aplica la RLS de quien consulta). */
export async function loadPilotEpisodeMetrics(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  projectId?: string | null,
): Promise<PilotEpisodeMetricsRow[]> {
  let query = supabase
    .from("pilot_episode_metrics")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("project_title", { ascending: true })
    .order("episode_number", { ascending: true })
    .limit(500);
  if (projectId) query = query.eq("project_id", projectId);
  const { data, error } = await query;
  if (error) throw new Error(`No se pudieron leer las métricas del piloto: ${error.message}`);
  return (data ?? []) as PilotEpisodeMetricsRow[];
}

export async function loadPilotSceneMetrics(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  episodeId: string,
): Promise<PilotSceneMetricsRow[]> {
  const { data, error } = await supabase
    .from("pilot_scene_metrics")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("episode_id", episodeId)
    .order("order_index", { ascending: true })
    .limit(500);
  if (error) throw new Error(`No se pudieron leer las métricas por escena: ${error.message}`);
  return (data ?? []) as PilotSceneMetricsRow[];
}

/** El piloto se decide sobre los episodios con master aprobado. */
export function completedPilotEpisodes(rows: readonly PilotEpisodeMetricsRow[]) {
  return rows.filter((row) => row.master_approved_at !== null);
}

export const PILOT_EPISODE_CSV_HEADERS = [
  "proyecto",
  "episodio",
  "titulo",
  "estado",
  "m1_costo_ia_usd",
  "presupuesto_usd",
  "presupuesto_usado_pct",
  "m2_horas_persona",
  "m3_dias_habiles_a_master",
  "m4_intentos_por_toma",
  "m5_aprobacion_primera_pct",
  "m6_fallidas_pct",
  "m7_criticos_abiertos",
  "m8_procedencia_pct",
  "m9_panel",
  "segundos_video_nuevos",
  "escenas",
  "escenas_aprobadas",
  "tareas",
  "tareas_fallidas",
  "master_aprobado",
] as const;

export function pilotEpisodeCsvRow(row: PilotEpisodeMetricsRow) {
  return [
    row.project_title,
    row.episode_number,
    row.episode_title,
    row.episode_status,
    row.ai_cost_usd,
    row.budget_usd,
    row.budget_used_pct,
    row.person_hours === null ? null : Number(row.person_hours).toFixed(2),
    row.business_days_to_master,
    row.attempts_per_approved_take,
    row.first_pass_pct,
    row.failed_pct,
    row.open_critical,
    row.provenance_pct,
    row.panel_score === null ? null : Number(row.panel_score).toFixed(2),
    row.new_video_seconds,
    row.scenes_total,
    row.scenes_approved,
    row.total_tasks,
    row.failed_tasks,
    row.master_approved_at,
  ];
}

export const PILOT_SCENE_CSV_HEADERS = [
  "escena",
  "estado",
  "intentos",
  "intentos_fallidos",
  "costo_usd",
  "cambios_solicitados",
  "defectos",
  "criticos_abiertos",
  "aprobada_a_la_primera",
  "horas_de_ciclo",
] as const;

export function pilotSceneCsvRow(row: PilotSceneMetricsRow) {
  return [
    row.order_index,
    row.scene_status,
    row.attempts,
    row.failed_attempts,
    row.cost_usd,
    row.changes_requested,
    row.defects,
    row.open_critical,
    row.first_pass ? "sí" : "no",
    row.cycle_hours,
  ];
}
