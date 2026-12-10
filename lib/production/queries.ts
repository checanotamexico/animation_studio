import type { SupabaseClient } from "@supabase/supabase-js";
import { getServerProviderAvailability } from "@/lib/ai/registry";
import type { ProviderAvailabilityInfo } from "@/lib/ai/providers";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import type { Database, Tables } from "@/types/database";

export interface EnrichedGenerationTask {
  task: Tables<"generation_tasks">;
  signedResultUrl: string | null;
  resultText: string | null;
  contentType: string | null;
  projectId: string | null;
  projectTitle: string | null;
  episodeId: string | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  sceneOrder: number | null;
  sceneDescription: string | null;
  outputAssetGroupId: string | null;
}

export interface ProductionDashboardData {
  tasks: EnrichedGenerationTask[];
  templates: Tables<"prompt_templates">[];
  projects: Array<{ id: string; title: string }>;
  providers: ProviderAvailabilityInfo[];
}

export async function loadProductionDashboardData(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  filterProjectId?: string,
): Promise<ProductionDashboardData> {
  const [projectsRes, tasksRes, templatesRes] = await Promise.all([
    supabase
      .from("projects")
      .select("id, title")
      .eq("workspace_id", workspaceId)
      .neq("status", "ARCHIVED")
      .order("created_at", { ascending: false }),
    supabase
      .from("generation_tasks")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(80),
    supabase
      .from("prompt_templates")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false }),
  ]);

  const projects = projectsRes.data ?? [];
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));
  const rawTasks = tasksRes.data ?? [];
  const rawTemplates = templatesRes.data ?? [];

  const sceneIds = Array.from(
    new Set(
      rawTasks
        .map((t) => t.scene_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const outputAssetIds = Array.from(
    new Set(
      rawTasks
        .map((t) => t.output_asset_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const sceneInfoMap = new Map<
    string,
    {
      sceneOrder: number;
      sceneDescription: string | null;
      episodeId: string;
      episodeNumber: number;
      episodeTitle: string;
      projectId: string;
      projectTitle: string;
    }
  >();

  if (sceneIds.length > 0) {
    const { data: scenesData } = await supabase
      .from("scenes")
      .select("id, order_index, description, episode_id")
      .in("id", sceneIds);

    const episodeIds = Array.from(
      new Set((scenesData ?? []).map((s) => s.episode_id)),
    );
    const { data: episodesData } =
      episodeIds.length > 0
        ? await supabase
            .from("episodes")
            .select("id, number, title, project_id")
            .in("id", episodeIds)
        : { data: [] };

    const episodeMap = new Map((episodesData ?? []).map((e) => [e.id, e]));

    for (const sc of scenesData ?? []) {
      const ep = episodeMap.get(sc.episode_id);
      if (ep) {
        sceneInfoMap.set(sc.id, {
          sceneOrder: sc.order_index,
          sceneDescription: sc.description,
          episodeId: ep.id,
          episodeNumber: ep.number,
          episodeTitle: ep.title,
          projectId: ep.project_id,
          projectTitle: projectMap.get(ep.project_id) ?? "Proyecto",
        });
      }
    }
  }

  const outputAssetGroupMap = new Map<string, string>();
  if (outputAssetIds.length > 0) {
    const { data: outAssets } = await supabase
      .from("assets")
      .select("id, asset_group_id")
      .in("id", outputAssetIds);
    for (const a of outAssets ?? []) {
      outputAssetGroupMap.set(a.id, a.asset_group_id);
    }
  }

  // Filtrar tareas por proyecto si aplica
  const scopedTasks = filterProjectId
    ? rawTasks.filter((t) => {
        if (t.scene_id) {
          const info = sceneInfoMap.get(t.scene_id);
          if (info) return info.projectId === filterProjectId;
        }
        if (
          t.parameters &&
          typeof t.parameters === "object" &&
          !Array.isArray(t.parameters)
        ) {
          const params = t.parameters as Record<string, unknown>;
          return params.project_id === filterProjectId;
        }
        return false;
      })
    : rawTasks;

  // URL firmadas en un solo lote (M-17)
  const resultPaths = [
    ...new Set(scopedTasks.map((t) => t.result_uri).filter((u): u is string => Boolean(u))),
  ];
  const { data: signedResults } = resultPaths.length
    ? await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrls(resultPaths, 3600)
    : { data: [] };
  const signedByPath = new Map(
    (signedResults ?? []).map((r) => [r.path, r.signedUrl] as const),
  );

  const enrichedTasks: EnrichedGenerationTask[] = await Promise.all(
    scopedTasks.map(async (task) => {
      const signedResultUrl = task.result_uri
        ? (signedByPath.get(task.result_uri) ?? null)
        : null;

      const meta =
        task.provider_metadata &&
        typeof task.provider_metadata === "object" &&
        !Array.isArray(task.provider_metadata)
          ? (task.provider_metadata as Record<string, unknown>)
          : {};

      const params =
        task.parameters &&
        typeof task.parameters === "object" &&
        !Array.isArray(task.parameters)
          ? (task.parameters as Record<string, unknown>)
          : {};

      const sceneInfo = task.scene_id
        ? sceneInfoMap.get(task.scene_id)
        : undefined;
      const fallbackProjectId =
        typeof params.project_id === "string" ? params.project_id : null;
      const resolvedProjectId = sceneInfo?.projectId ?? fallbackProjectId;

      return {
        task,
        signedResultUrl,
        resultText:
          typeof meta.result_text === "string" ? meta.result_text : null,
        contentType:
          typeof meta.content_type === "string" ? meta.content_type : null,
        projectId: resolvedProjectId,
        projectTitle:
          sceneInfo?.projectTitle ??
          (resolvedProjectId ? (projectMap.get(resolvedProjectId) ?? null) : null),
        episodeId: sceneInfo?.episodeId ?? null,
        episodeNumber: sceneInfo?.episodeNumber ?? null,
        episodeTitle: sceneInfo?.episodeTitle ?? null,
        sceneOrder: sceneInfo?.sceneOrder ?? null,
        sceneDescription: sceneInfo?.sceneDescription ?? null,
        outputAssetGroupId: task.output_asset_id
          ? (outputAssetGroupMap.get(task.output_asset_id) ?? null)
          : null,
      };
    }),
  );

  const templates = filterProjectId
    ? rawTemplates.filter(
        (t) => t.project_id === null || t.project_id === filterProjectId,
      )
    : rawTemplates;

  return {
    tasks: enrichedTasks,
    templates,
    projects,
    providers: getServerProviderAvailability(),
  };
}
