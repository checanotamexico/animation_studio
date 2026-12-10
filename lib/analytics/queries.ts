import { recordedGenerationCost } from "@/lib/ai/costs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import type { Database, Tables } from "@/types/database";

export interface ProviderPerformanceRow {
  provider: string;
  model: string;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  successRatePct: number;
  avgLatencySec: number | null;
  totalCostUsd: number;
}

export interface OperationalDashboardMetrics {
  // Catálogo y estado general
  totalProjects: number;
  activeProjects: number;
  draftProjects: number;
  totalEpisodes: number;
  readyToExportEpisodes: number;
  exportedEpisodes: number;
  totalScenes: number;
  approvedScenes: number;
  totalAssets: number;
  approvedAssets: number;
  totalExports: number;
  approvedExports: number;
  openCriticalDefects: number;

  // KPIs Económicos y de Tiempo (FR-019, AC-10)
  totalCostUsd: number;
  avgCostPerEpisodeUsd: number;
  avgCostPerSceneUsd: number;
  avgExecutionLatencySec: number | null;
  totalGenerationTasks: number;

  // KPIs de Calidad y Retrabajo (Sección 2 y 15 del PRD)
  firstPassApprovalRatePct: number | null;
  firstPassApprovedScenesCount: number;
  avgIterationsPerScene: number;
  assetReuseRatePct: number | null;
  scenesWithApprovedAssetCount: number;

  // Desglose por Proveedor / Modelo
  providerBreakdown: ProviderPerformanceRow[];

  // Accesos rápidos y auditoría
  projects: Array<{ id: string; title: string; status: Tables<"projects">["status"] }>;
  exportReadyEpisodesList: Array<{
    id: string;
    projectId: string;
    projectTitle: string;
    number: number;
    title: string;
    status: Tables<"episodes">["status"];
  }>;
  recentAuditLogs: Array<{
    id: string;
    action: string;
    entity_type: string;
    entity_id: string;
    created_at: string;
    /** Nombre visible de quien hizo la acción (WP-2.2). */
    actor_name: string;
  }>;
}

/**
 * Calcula las métricas reales del Dashboard Operativo del Piloto (FR-024, AC-10,
 * Secciones 2 y 15 del PRD) directamente desde PostgreSQL.
 */
export async function loadOperationalDashboardMetrics(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
): Promise<OperationalDashboardMetrics> {
  const [projectsRes, tasksRes, reviewsRes, exportsRes, auditRes] =
    await Promise.all([
      supabase
        .from("projects")
        .select("id, title, status")
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false }),
      supabase
        .from("generation_tasks")
        .select(
          "id, scene_id, provider, model, status, cost_currency, actual_cost_amount, estimated_cost_amount, started_at, completed_at, provider_metadata",
        )
        .eq("workspace_id", workspaceId),
      supabase
        .from("reviews")
        .select("id, target_type, target_id, decision, severity, is_resolved")
        .eq("workspace_id", workspaceId),
      supabase
        .from("exports")
        .select("id, status")
        .eq("workspace_id", workspaceId),
      supabase
        .from("audit_logs")
        .select("id, action, entity_type, entity_id, created_at, user_id")
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

  const projects = projectsRes.data ?? [];
  const projectIds = projects.map((p) => p.id);
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));
  const tasks = tasksRes.data ?? [];
  const reviews = reviewsRes.data ?? [];
  const exportsList = exportsRes.data ?? [];
  const rawAuditLogs = auditRes.data ?? [];
  const auditProfiles = await loadProfiles(
    supabase,
    rawAuditLogs.map((l) => l.user_id).filter((id): id is string => Boolean(id)),
  );
  const recentAuditLogs = rawAuditLogs.map(({ user_id, ...log }) => ({
    ...log,
    actor_name: displayNameFor(auditProfiles, user_id),
  }));

  let episodes: Array<{
    id: string;
    project_id: string;
    number: number;
    title: string;
    status: Tables<"episodes">["status"];
  }> = [];
  let assets: Array<{ id: string; status: Tables<"assets">["status"] }> = [];
  let scenes: Array<{ id: string; episode_id: string; status: Tables<"scenes">["status"] }> = [];
  let sceneAssetLinks: Array<{ scene_id: string; asset_id: string }> = [];

  if (projectIds.length > 0) {
    const [episodesRes, assetsRes] = await Promise.all([
      supabase
        .from("episodes")
        .select("id, project_id, number, title, status")
        .in("project_id", projectIds)
        .order("number", { ascending: true }),
      supabase
        .from("assets")
        .select("id, status")
        .in("project_id", projectIds),
    ]);

    episodes = episodesRes.data ?? [];
    assets = assetsRes.data ?? [];

    const episodeIds = episodes.map((e) => e.id);
    if (episodeIds.length > 0) {
      const { data: scenesData } = await supabase
        .from("scenes")
        .select("id, episode_id, status")
        .in("episode_id", episodeIds);

      scenes = scenesData ?? [];
      const sceneIds = scenes.map((s) => s.id);
      if (sceneIds.length > 0) {
        const { data: linksData } = await supabase
          .from("scene_asset_links")
          .select("scene_id, asset_id")
          .in("scene_id", sceneIds);
        sceneAssetLinks = linksData ?? [];
      }
    }
  }

  // Costos y latencias de tareas IA
  const totalCostUsd = tasks.reduce(
    (sum, t) => sum + recordedGenerationCost(t),
    0,
  );
  const avgCostPerEpisodeUsd =
    episodes.length > 0 ? totalCostUsd / episodes.length : 0;
  const avgCostPerSceneUsd =
    scenes.length > 0 ? totalCostUsd / scenes.length : 0;

  const taskLatenciesSec: number[] = [];
  const providerAgg = new Map<
    string,
    {
      provider: string;
      model: string;
      totalTasks: number;
      completedTasks: number;
      failedTasks: number;
      latenciesSec: number[];
      totalCostUsd: number;
    }
  >();

  for (const t of tasks) {
    let latencySec: number | null = null;
    if (t.started_at && t.completed_at) {
      const diff =
        (new Date(t.completed_at).getTime() -
          new Date(t.started_at).getTime()) /
        1000;
      if (Number.isFinite(diff) && diff >= 0) {
        latencySec = diff;
      }
    } else if (
      t.provider_metadata &&
      typeof t.provider_metadata === "object" &&
      !Array.isArray(t.provider_metadata)
    ) {
      const meta = t.provider_metadata as Record<string, unknown>;
      if (typeof meta.latency_ms === "number" && meta.latency_ms >= 0) {
        latencySec = meta.latency_ms / 1000;
      }
    }

    if (latencySec !== null) {
      taskLatenciesSec.push(latencySec);
    }

    const key = `${t.provider}::${t.model}`;
    const entry = providerAgg.get(key) ?? {
      provider: t.provider,
      model: t.model,
      totalTasks: 0,
      completedTasks: 0,
      failedTasks: 0,
      latenciesSec: [],
      totalCostUsd: 0,
    };

    entry.totalTasks += 1;
    if (t.status === "COMPLETED") entry.completedTasks += 1;
    if (t.status === "FAILED") entry.failedTasks += 1;
    if (latencySec !== null) entry.latenciesSec.push(latencySec);
    entry.totalCostUsd += recordedGenerationCost(t);
    providerAgg.set(key, entry);
  }

  const avgExecutionLatencySec =
    taskLatenciesSec.length > 0
      ? taskLatenciesSec.reduce((a, b) => a + b, 0) / taskLatenciesSec.length
      : null;

  const providerBreakdown: ProviderPerformanceRow[] = Array.from(
    providerAgg.values(),
  )
    .map((p) => {
      const settled = p.completedTasks + p.failedTasks;
      return {
        provider: p.provider,
        model: p.model,
        totalTasks: p.totalTasks,
        completedTasks: p.completedTasks,
        failedTasks: p.failedTasks,
        successRatePct: settled > 0 ? (p.completedTasks / settled) * 100 : 0,
        avgLatencySec:
          p.latenciesSec.length > 0
            ? p.latenciesSec.reduce((a, b) => a + b, 0) / p.latenciesSec.length
            : null,
        totalCostUsd: p.totalCostUsd,
      };
    })
    .sort((a, b) => b.totalTasks - a.totalTasks);

  // Tasa de aprobación en primera revisión (escenas APPROVED sin ningún CHANGES_REQUESTED previo)
  const scenesWithChangesRequested = new Set(
    reviews
      .filter(
        (r) =>
          r.target_type === "SCENE" &&
          (r.decision === "CHANGES_REQUESTED" || r.decision === "REJECTED"),
      )
      .map((r) => r.target_id),
  );

  const approvedScenesList = scenes.filter((s) => s.status === "APPROVED");
  const firstPassApprovedScenesCount = approvedScenesList.filter(
    (s) => !scenesWithChangesRequested.has(s.id),
  ).length;
  const firstPassApprovalRatePct =
    approvedScenesList.length > 0
      ? (firstPassApprovedScenesCount / approvedScenesList.length) * 100
      : null;

  // Iteraciones promedio por escena
  const avgIterationsPerScene =
    scenes.length > 0 ? tasks.length / scenes.length : 0;

  // Reutilización de activos (% de escenas que vinculan al menos un activo APPROVED)
  const approvedAssetIds = new Set(
    assets.filter((a) => a.status === "APPROVED").map((a) => a.id),
  );
  const scenesUsingApprovedAsset = new Set<string>();
  for (const link of sceneAssetLinks) {
    if (approvedAssetIds.has(link.asset_id)) {
      scenesUsingApprovedAsset.add(link.scene_id);
    }
  }
  const scenesWithApprovedAssetCount = scenesUsingApprovedAsset.size;
  const assetReuseRatePct =
    scenes.length > 0
      ? (scenesWithApprovedAssetCount / scenes.length) * 100
      : null;

  const openCriticalDefects = reviews.filter(
    (r) => r.severity === "CRITICAL" && !r.is_resolved,
  ).length;

  const exportReadyEpisodesList = episodes
    .filter((e) => e.status === "APPROVED" || e.status === "EXPORTED")
    .map((e) => ({
      id: e.id,
      projectId: e.project_id,
      projectTitle: projectMap.get(e.project_id) ?? "Proyecto",
      number: e.number,
      title: e.title,
      status: e.status,
    }));

  return {
    totalProjects: projects.length,
    activeProjects: projects.filter((p) => p.status === "ACTIVE").length,
    draftProjects: projects.filter((p) => p.status === "DRAFT").length,
    totalEpisodes: episodes.length,
    readyToExportEpisodes: episodes.filter((e) => e.status === "APPROVED")
      .length,
    exportedEpisodes: episodes.filter((e) => e.status === "EXPORTED").length,
    totalScenes: scenes.length,
    approvedScenes: approvedScenesList.length,
    totalAssets: assets.length,
    approvedAssets: approvedAssetIds.size,
    totalExports: exportsList.length,
    approvedExports: exportsList.filter((e) => e.status === "APPROVED").length,
    openCriticalDefects,

    totalCostUsd,
    avgCostPerEpisodeUsd,
    avgCostPerSceneUsd,
    avgExecutionLatencySec,
    totalGenerationTasks: tasks.length,

    firstPassApprovalRatePct,
    firstPassApprovedScenesCount,
    avgIterationsPerScene,
    assetReuseRatePct,
    scenesWithApprovedAssetCount,

    providerBreakdown,
    projects,
    exportReadyEpisodesList,
    recentAuditLogs,
  };
}
