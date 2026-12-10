import type { SupabaseClient } from "@supabase/supabase-js";
import { consentProblem, STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import type { Database, Tables } from "@/types/database";

export interface EpisodeQualityGatesResult {
  /** Plan de escenas aprobado (requisito para pasar a IN_PRODUCTION). */
  scenePlanApproved: boolean;
  hasApprovedScript: boolean;
  approvedScriptVersion: number | null;
  totalScenes: number;
  approvedScenes: number;
  pendingScenes: Array<{
    id: string;
    orderIndex: number;
    status: Tables<"scenes">["status"];
    description: string | null;
  }>;
  allScenesApproved: boolean;
  totalLinkedAssets: number;
  approvedLinkedAssets: number;
  unapprovedAssets: Array<{
    id: string;
    assetGroupId: string;
    name: string;
    versionNumber: number;
    status: Tables<"assets">["status"];
  }>;
  allLinkedAssetsApproved: boolean;
  openCriticalDefects: Array<{
    reviewId: string;
    targetType: Tables<"reviews">["target_type"];
    targetId: string;
    sceneOrder: number | null;
    comments: string | null;
    createdAt: string;
  }>;
  zeroCriticalDefects: boolean;
  /** WP-4.5: activos vinculados con consentimiento incompleto o vencido. */
  consentIssues: Array<{
    id: string;
    assetGroupId: string;
    name: string;
    versionNumber: number;
    problem: string;
  }>;
  allConsentsValid: boolean;
  allPassed: boolean;
}

export interface ReviewInboxSceneItem {
  scene: Tables<"scenes">;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string;
  projectId: string;
  projectTitle: string;
  totalTasksCount: number;
  completedTasksCount: number;
  openCriticalCount: number;
  openMinorCount: number;
  approvedGenerationTaskId: string | null;
  latestReview: Tables<"reviews"> | null;
  qaRecommended: boolean;
}

export interface ReviewInboxAssetItem {
  asset: Tables<"assets">;
  projectId: string;
  projectTitle: string;
}

export interface ReviewInboxScriptItem {
  id: string;
  title: string;
  versionNumber: number;
  updatedAt: string;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string;
  projectId: string;
  projectTitle: string;
}

export interface ReviewInboxData {
  scenes: ReviewInboxSceneItem[];
  inReviewAssets: ReviewInboxAssetItem[];
  /** Guiones esperando decisión (WP-2.5). */
  inReviewScripts: ReviewInboxScriptItem[];
  episodes: Array<{
    id: string;
    projectId: string;
    projectTitle: string;
    number: number;
    title: string;
  }>;
  openCriticalTotal: number;
}

export interface SceneReviewGenerationOutput {
  task: Tables<"generation_tasks">;
  signedResultUrl: string | null;
  resultText: string | null;
  contentType: string | null;
}

export interface SceneReviewStationData {
  project: Tables<"projects">;
  episode: Tables<"episodes">;
  scene: Tables<"scenes">;
  linkedAssets: Array<{
    id: string;
    assetGroupId: string;
    name: string;
    type: Tables<"assets">["type"];
    versionNumber: number;
    status: Tables<"assets">["status"];
  }>;
  completedOutputs: SceneReviewGenerationOutput[];
  allTasksCount: number;
  reviews: Tables<"reviews">[];
  /** Nombre visible de cada revisor (WP-2.2), por user_id. */
  reviewerNames: Record<string, string>;
  approvedGenerationTaskId: string | null;
  openCriticalCount: number;
}

/**
 * Evalúa las 4 Puertas de Calidad (FR-022, AC-08) de un episodio en tiempo real.
 */
export async function evaluateEpisodeQualityGates(
  supabase: SupabaseClient<Database>,
  episodeId: string,
): Promise<EpisodeQualityGatesResult> {
  const [scriptsRes, scenesRes, scenePlanRes] = await Promise.all([
    supabase
      .from("scripts")
      .select("id, version_number, status")
      .eq("episode_id", episodeId)
      .eq("status", "APPROVED")
      .order("version_number", { ascending: false })
      .limit(1),
    supabase
      .from("scenes")
      .select("id, order_index, status, description")
      .eq("episode_id", episodeId)
      .order("order_index", { ascending: true }),
    supabase.rpc("is_scene_plan_approved", { p_episode_id: episodeId }),
  ]);

  const approvedScript = scriptsRes.data?.[0] ?? null;
  const scenes = scenesRes.data ?? [];
  const sceneIds = scenes.map((s) => s.id);
  const sceneOrderMap = new Map(scenes.map((s) => [s.id, s.order_index]));

  const pendingScenes = scenes
    .filter((s) => s.status !== "APPROVED")
    .map((s) => ({
      id: s.id,
      orderIndex: s.order_index,
      status: s.status,
      description: s.description,
    }));

  const approvedScenes = scenes.length - pendingScenes.length;

  // Activos vinculados a escenas de este episodio
  let totalLinkedAssets = 0;
  let approvedLinkedAssets = 0;
  const unapprovedAssets: EpisodeQualityGatesResult["unapprovedAssets"] = [];
  const consentIssues: EpisodeQualityGatesResult["consentIssues"] = [];

  if (sceneIds.length > 0) {
    const { data: linksData } = await supabase
      .from("scene_asset_links")
      .select("asset_id")
      .in("scene_id", sceneIds);

    const uniqueAssetIds = Array.from(
      new Set((linksData ?? []).map((l) => l.asset_id)),
    );
    totalLinkedAssets = uniqueAssetIds.length;

    if (uniqueAssetIds.length > 0) {
      const { data: assetsData } = await supabase
        .from("assets")
        .select("id, asset_group_id, name, version_number, status, license_info")
        .in("id", uniqueAssetIds);

      for (const a of assetsData ?? []) {
        const problem = consentProblem(a.license_info);
        if (problem) {
          consentIssues.push({
            id: a.id,
            assetGroupId: a.asset_group_id,
            name: a.name,
            versionNumber: a.version_number,
            problem,
          });
        }
        if (a.status === "APPROVED") {
          approvedLinkedAssets += 1;
        } else {
          unapprovedAssets.push({
            id: a.id,
            assetGroupId: a.asset_group_id,
            name: a.name,
            versionNumber: a.version_number,
            status: a.status,
          });
        }
      }
    }
  }

  // Defectos CRITICAL sin resolver en el episodio o en cualquiera de sus escenas
  const targetIds = [episodeId, ...sceneIds];
  const { data: criticalReviewsData } = await supabase
    .from("reviews")
    .select("id, target_type, target_id, comments, created_at")
    .eq("severity", "CRITICAL")
    .eq("is_resolved", false)
    .in("target_id", targetIds)
    .in("target_type", ["EPISODE", "SCENE"])
    .order("created_at", { ascending: false });

  const openCriticalDefects = (criticalReviewsData ?? []).map((r) => ({
    reviewId: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    sceneOrder:
      r.target_type === "SCENE"
        ? (sceneOrderMap.get(r.target_id) ?? null)
        : null,
    comments: r.comments,
    createdAt: r.created_at,
  }));

  const hasApprovedScript = Boolean(approvedScript);
  const allScenesApproved = scenes.length > 0 && pendingScenes.length === 0;
  const allLinkedAssetsApproved = unapprovedAssets.length === 0;
  const zeroCriticalDefects = openCriticalDefects.length === 0;
  const allConsentsValid = consentIssues.length === 0;

  return {
    scenePlanApproved: scenePlanRes.data === true,
    hasApprovedScript,
    approvedScriptVersion: approvedScript?.version_number ?? null,
    totalScenes: scenes.length,
    approvedScenes,
    pendingScenes,
    allScenesApproved,
    totalLinkedAssets,
    approvedLinkedAssets,
    unapprovedAssets,
    allLinkedAssetsApproved,
    openCriticalDefects,
    zeroCriticalDefects,
    consentIssues,
    allConsentsValid,
    allPassed:
      hasApprovedScript &&
      allScenesApproved &&
      allLinkedAssetsApproved &&
      zeroCriticalDefects &&
      allConsentsValid,
  };
}

/**
 * Lista legible de las puertas de calidad que faltan para aprobar el
 * episodio. Es la misma regla que aplica `check_episode_quality_gates()` en la
 * base de datos (fuente de verdad); aquí solo se arma el mensaje.
 */
export function describeMissingQualityGates(
  gates: EpisodeQualityGatesResult,
): string[] {
  const missing: string[] = [];
  if (!gates.hasApprovedScript) missing.push("un guion en estado APPROVED");
  if (!gates.allScenesApproved) {
    missing.push(
      gates.totalScenes === 0
        ? "al menos 1 escena"
        : `${gates.pendingScenes.length} escena(s) sin aprobar`,
    );
  }
  if (!gates.allLinkedAssetsApproved) {
    missing.push(`${gates.unapprovedAssets.length} activo(s) vinculados sin aprobar`);
  }
  if (!gates.zeroCriticalDefects) {
    missing.push(`${gates.openCriticalDefects.length} defecto(s) CRITICAL abiertos`);
  }
  if (!gates.allConsentsValid) {
    missing.push(`${gates.consentIssues.length} activo(s) con consentimiento incompleto o vencido`);
  }
  return missing;
}

/**
 * Carga la Bandeja de Revisión del workspace o de un proyecto específico.
 */
export async function loadReviewInboxData(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  filterProjectId?: string,
): Promise<ReviewInboxData> {
  let projectsQuery = supabase
    .from("projects")
    .select("id, title")
    .eq("workspace_id", workspaceId)
    .neq("status", "ARCHIVED")
    .order("created_at", { ascending: false });

  if (filterProjectId) {
    projectsQuery = projectsQuery.eq("id", filterProjectId);
  }

  const { data: projectsData } = await projectsQuery;
  const projects = projectsData ?? [];
  const projectIds = projects.map((p) => p.id);
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));

  if (projectIds.length === 0) {
    return {
      scenes: [],
      inReviewAssets: [],
      inReviewScripts: [],
      episodes: [],
      openCriticalTotal: 0,
    };
  }

  const [episodesRes, inReviewAssetsRes] = await Promise.all([
    supabase
      .from("episodes")
      .select("id, project_id, number, title")
      .in("project_id", projectIds)
      .order("number", { ascending: true }),
    supabase
      .from("assets")
      .select("*")
      .in("project_id", projectIds)
      .eq("status", "IN_REVIEW")
      .order("updated_at", { ascending: false }),
  ]);

  const episodes = (episodesRes.data ?? []).map((ep) => ({
    id: ep.id,
    projectId: ep.project_id,
    projectTitle: projectMap.get(ep.project_id) ?? "Proyecto",
    number: ep.number,
    title: ep.title,
  }));
  const episodeMap = new Map(episodes.map((e) => [e.id, e]));
  const episodeIds = episodes.map((e) => e.id);

  const inReviewAssets: ReviewInboxAssetItem[] = (
    inReviewAssetsRes.data ?? []
  ).map((asset) => ({
    asset,
    projectId: asset.project_id,
    projectTitle: projectMap.get(asset.project_id) ?? "Proyecto",
  }));

  let inReviewScripts: ReviewInboxScriptItem[] = [];
  if (episodeIds.length > 0) {
    const { data: scriptsData } = await supabase
      .from("scripts")
      .select("id, episode_id, title, version_number, updated_at")
      .in("episode_id", episodeIds)
      .eq("status", "IN_REVIEW")
      .order("updated_at", { ascending: false });
    inReviewScripts = (scriptsData ?? []).map((sc) => {
      const ep = episodeMap.get(sc.episode_id);
      return {
        id: sc.id,
        title: sc.title,
        versionNumber: sc.version_number,
        updatedAt: sc.updated_at,
        episodeId: sc.episode_id,
        episodeNumber: ep?.number ?? 0,
        episodeTitle: ep?.title ?? "Episodio",
        projectId: ep?.projectId ?? "",
        projectTitle: ep?.projectTitle ?? "Proyecto",
      };
    });
  }

  if (episodeIds.length === 0) {
    return {
      scenes: [],
      inReviewAssets,
      inReviewScripts,
      episodes,
      openCriticalTotal: 0,
    };
  }

  const { data: scenesData } = await supabase
    .from("scenes")
    .select("*")
    .in("episode_id", episodeIds)
    .order("order_index", { ascending: true });

  const scenes = scenesData ?? [];
  const sceneIds = scenes.map((s) => s.id);

  if (sceneIds.length === 0) {
    return {
      scenes: [],
      inReviewAssets,
      inReviewScripts,
      episodes,
      openCriticalTotal: 0,
    };
  }

  const [tasksRes, reviewsRes] = await Promise.all([
    supabase
      .from("generation_tasks")
      .select("id, scene_id, status")
      .in("scene_id", sceneIds),
    supabase
      .from("reviews")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("target_type", "SCENE")
      .in("target_id", sceneIds)
      .order("created_at", { ascending: false }),
  ]);

  const tasksByScene = new Map<
    string,
    { total: number; completed: number }
  >();
  for (const t of tasksRes.data ?? []) {
    if (!t.scene_id) continue;
    const curr = tasksByScene.get(t.scene_id) ?? { total: 0, completed: 0 };
    curr.total += 1;
    if (t.status === "COMPLETED") curr.completed += 1;
    tasksByScene.set(t.scene_id, curr);
  }

  const reviewsByScene = new Map<string, Tables<"reviews">[]>();
  let openCriticalTotal = 0;

  for (const rev of reviewsRes.data ?? []) {
    const arr = reviewsByScene.get(rev.target_id) ?? [];
    arr.push(rev);
    reviewsByScene.set(rev.target_id, arr);
    if (rev.severity === "CRITICAL" && !rev.is_resolved) {
      openCriticalTotal += 1;
    }
  }

  const sceneItems: ReviewInboxSceneItem[] = scenes.map((scene) => {
    const ep = episodeMap.get(scene.episode_id);
    const taskCounts = tasksByScene.get(scene.id) ?? { total: 0, completed: 0 };
    const sceneReviews = reviewsByScene.get(scene.id) ?? [];

    const openCriticalCount = sceneReviews.filter(
      (r) => r.severity === "CRITICAL" && !r.is_resolved,
    ).length;
    const openMinorCount = sceneReviews.filter(
      (r) => r.severity === "MINOR" && !r.is_resolved,
    ).length;
    const latestApproval = sceneReviews.find(
      (r) => r.decision === "APPROVED",
    );

    return {
      scene,
      episodeId: scene.episode_id,
      episodeNumber: ep?.number ?? 0,
      episodeTitle: ep?.title ?? "Episodio",
      projectId: ep?.projectId ?? "",
      projectTitle: ep?.projectTitle ?? "Proyecto",
      totalTasksCount: taskCounts.total,
      completedTasksCount: taskCounts.completed,
      openCriticalCount,
      openMinorCount,
      approvedGenerationTaskId: scene.status === "APPROVED"
        ? scene.approved_task_id ?? latestApproval?.generation_task_id ?? null
        : null,
      latestReview: sceneReviews[0] ?? null,
      qaRecommended: sceneReviews.find((review) => review.decision !== "COMMENTED")?.decision === "QA_RECOMMENDED",
    };
  });

  // Ordenar priorizando bloqueos críticos, luego IN_REVIEW y CHANGES_REQUESTED
  const statusWeight: Record<Tables<"scenes">["status"], number> = {
    CHANGES_REQUESTED: 0,
    IN_REVIEW: 1,
    GENERATING: 2,
    READY_TO_GENERATE: 3,
    DRAFT: 4,
    APPROVED: 5,
  };

  sceneItems.sort((a, b) => {
    if (a.openCriticalCount !== b.openCriticalCount) {
      return b.openCriticalCount - a.openCriticalCount;
    }
    const wa = statusWeight[a.scene.status] ?? 9;
    const wb = statusWeight[b.scene.status] ?? 9;
    if (wa !== wb) return wa - wb;
    if (a.episodeNumber !== b.episodeNumber) {
      return a.episodeNumber - b.episodeNumber;
    }
    return a.scene.order_index - b.scene.order_index;
  });

  return {
    scenes: sceneItems,
    inReviewAssets,
    inReviewScripts,
    episodes,
    openCriticalTotal,
  };
}

/**
 * Carga la Estación de Revisión para una escena específica.
 */
export async function loadSceneReviewStationData(
  supabase: SupabaseClient<Database>,
  project: Tables<"projects">,
  sceneId: string,
): Promise<SceneReviewStationData | null> {
  const { data: scene } = await supabase
    .from("scenes")
    .select("*")
    .eq("id", sceneId)
    .maybeSingle();

  if (!scene) return null;

  const { data: episode } = await supabase
    .from("episodes")
    .select("*")
    .eq("id", scene.episode_id)
    .eq("project_id", project.id)
    .maybeSingle();

  if (!episode) return null;

  const [linksRes, tasksRes, reviewsRes] = await Promise.all([
    supabase
      .from("scene_asset_links")
      .select("asset_id")
      .eq("scene_id", scene.id),
    supabase
      .from("generation_tasks")
      .select("*")
      .eq("scene_id", scene.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("reviews")
      .select("*")
      .eq("workspace_id", project.workspace_id)
      .eq("target_type", "SCENE")
      .eq("target_id", scene.id)
      .order("created_at", { ascending: false }),
  ]);

  const assetIds = (linksRes.data ?? []).map((l) => l.asset_id);
  const { data: assetsData } =
    assetIds.length > 0
      ? await supabase
          .from("assets")
          .select("id, asset_group_id, name, type, version_number, status")
          .in("id", assetIds)
      : { data: [] };

  const linkedAssets = (assetsData ?? []).map((a) => ({
    id: a.id,
    assetGroupId: a.asset_group_id,
    name: a.name,
    type: a.type,
    versionNumber: a.version_number,
    status: a.status,
  }));

  const allTasks = tasksRes.data ?? [];
  const completedTasks = allTasks.filter((t) => t.status === "COMPLETED");

  // URL firmadas en un solo lote (M-17)
  const resultPaths = [
    ...new Set(completedTasks.map((t) => t.result_uri).filter((u): u is string => Boolean(u))),
  ];
  const { data: signedResults } = resultPaths.length
    ? await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrls(resultPaths, 3600)
    : { data: [] };
  const signedByPath = new Map(
    (signedResults ?? []).map((r) => [r.path, r.signedUrl] as const),
  );

  const completedOutputs: SceneReviewGenerationOutput[] = await Promise.all(
    completedTasks.map(async (task) => {
      const signedResultUrl = task.result_uri
        ? (signedByPath.get(task.result_uri) ?? null)
        : null;

      const meta =
        task.provider_metadata &&
        typeof task.provider_metadata === "object" &&
        !Array.isArray(task.provider_metadata)
          ? (task.provider_metadata as Record<string, unknown>)
          : {};

      return {
        task,
        signedResultUrl,
        resultText:
          typeof meta.result_text === "string" ? meta.result_text : null,
        contentType:
          typeof meta.content_type === "string" ? meta.content_type : null,
      };
    }),
  );

  const reviews = reviewsRes.data ?? [];
  const reviewerProfiles = await loadProfiles(
    supabase,
    reviews.map((r) => r.reviewer_id),
  );
  const reviewerNames: Record<string, string> = {};
  for (const r of reviews) {
    reviewerNames[r.reviewer_id] = displayNameFor(reviewerProfiles, r.reviewer_id);
  }
  const latestApproval = reviews.find(
    (r) => r.decision === "APPROVED",
  );
  const openCriticalCount = reviews.filter(
    (r) => r.severity === "CRITICAL" && !r.is_resolved,
  ).length;

  return {
    project,
    episode,
    scene,
    linkedAssets,
    completedOutputs,
    allTasksCount: allTasks.length,
    reviews,
    reviewerNames,
    approvedGenerationTaskId: scene.status === "APPROVED"
      ? scene.approved_task_id ?? latestApproval?.generation_task_id ?? null
      : null,
    openCriticalCount,
  };
}
