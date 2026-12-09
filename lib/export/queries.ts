import type { SupabaseClient } from "@supabase/supabase-js";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import {
  evaluateEpisodeQualityGates,
  type EpisodeQualityGatesResult,
} from "@/lib/review/queries";
import type { Database, Tables } from "@/types/database";

export interface ExportTimelineAsset {
  id: string;
  assetGroupId: string;
  name: string;
  type: Tables<"assets">["type"];
  versionNumber: number;
  status: Tables<"assets">["status"];
  licenseInfo: Tables<"assets">["license_info"];
}

export interface ExportTimelineScene {
  scene: Tables<"scenes">;
  officialTask: Tables<"generation_tasks"> | null;
  approvedByReviewerId: string | null;
  /** Nombre visible de quien aprobó la escena (WP-2.2). */
  approvedByName: string | null;
  approvedAt: string | null;
  linkedAssets: ExportTimelineAsset[];
}

export interface ExportEpisodeOverview {
  episode: Tables<"episodes">;
  projectId: string;
  projectTitle: string;
  projectFormat: string;
  projectStyle: string;
  isExportable: boolean;
  qualityGates: EpisodeQualityGatesResult;
  approvedScript: {
    id: string;
    versionNumber: number;
    title: string;
    updatedAt: string;
  } | null;
  timelineScenes: ExportTimelineScene[];
  totalAssembledDurationSec: number;
  totalEpisodeAiCostUsd: number;
}

export interface ExportRecordView {
  exportRow: Tables<"exports">;
  episodeNumber: number;
  episodeTitle: string;
  projectTitle: string;
  signedBundleUrl: string | null;
  signedMasterUrl: string | null;
}

export interface ExportCenterData {
  episodes: ExportEpisodeOverview[];
  exports: ExportRecordView[];
}

/**
 * Carga el Centro de Exportación y Ensamble para el workspace o un proyecto específico.
 */
export async function loadExportCenterData(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  filterProjectId?: string,
): Promise<ExportCenterData> {
  let projectsQuery = supabase
    .from("projects")
    .select("*")
    .eq("workspace_id", workspaceId)
    .neq("status", "ARCHIVED")
    .order("created_at", { ascending: false });

  if (filterProjectId) {
    projectsQuery = projectsQuery.eq("id", filterProjectId);
  }

  const { data: projectsData } = await projectsQuery;
  const projects = projectsData ?? [];
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const projectIds = projects.map((p) => p.id);

  if (projectIds.length === 0) {
    return { episodes: [], exports: [] };
  }

  const [episodesRes, exportsRes] = await Promise.all([
    supabase
      .from("episodes")
      .select("*")
      .in("project_id", projectIds)
      .order("number", { ascending: true }),
    supabase
      .from("exports")
      .select("*")
      .eq("workspace_id", workspaceId)
      .in("project_id", projectIds)
      .order("created_at", { ascending: false }),
  ]);

  const rawEpisodes = episodesRes.data ?? [];
  const rawExports = exportsRes.data ?? [];
  const episodeMap = new Map(rawEpisodes.map((e) => [e.id, e]));

  const episodes: ExportEpisodeOverview[] = await Promise.all(
    rawEpisodes.map(async (ep) => {
      const proj = projectMap.get(ep.project_id);
      const [gates, approvedScriptsRes, scenesRes] = await Promise.all([
        evaluateEpisodeQualityGates(supabase, ep.id),
        supabase
          .from("scripts")
          .select("id, version_number, title, updated_at")
          .eq("episode_id", ep.id)
          .eq("status", "APPROVED")
          .order("version_number", { ascending: false })
          .limit(1),
        supabase
          .from("scenes")
          .select("*")
          .eq("episode_id", ep.id)
          .order("order_index", { ascending: true }),
      ]);

      const scenes = scenesRes.data ?? [];
      const sceneIds = scenes.map((s) => s.id);
      const approvedScriptRow = approvedScriptsRes.data?.[0] ?? null;

      let timelineScenes: ExportTimelineScene[] = [];
      let totalEpisodeAiCostUsd = 0;

      if (sceneIds.length > 0) {
        const [tasksRes, reviewsRes, linksRes] = await Promise.all([
          supabase
            .from("generation_tasks")
            .select("*")
            .in("scene_id", sceneIds)
            .order("created_at", { ascending: false }),
          supabase
            .from("reviews")
            .select("*")
            .eq("workspace_id", workspaceId)
            .eq("target_type", "SCENE")
            .eq("decision", "APPROVED")
            .in("target_id", sceneIds)
            .order("created_at", { ascending: false }),
          supabase
            .from("scene_asset_links")
            .select("scene_id, asset_id")
            .in("scene_id", sceneIds),
        ]);

        const allTasks = tasksRes.data ?? [];
        totalEpisodeAiCostUsd = allTasks.reduce(
          (sum, t) => sum + (Number(t.cost_amount) || 0),
          0,
        );

        const taskById = new Map(allTasks.map((t) => [t.id, t]));
        const tasksByScene = new Map<string, Tables<"generation_tasks">[]>();
        for (const t of allTasks) {
          if (!t.scene_id) continue;
          const arr = tasksByScene.get(t.scene_id) ?? [];
          arr.push(t);
          tasksByScene.set(t.scene_id, arr);
        }

        const latestApprovalByScene = new Map<string, Tables<"reviews">>();
        for (const rev of reviewsRes.data ?? []) {
          if (!latestApprovalByScene.has(rev.target_id)) {
            latestApprovalByScene.set(rev.target_id, rev);
          }
        }

        const assetIds = Array.from(
          new Set((linksRes.data ?? []).map((l) => l.asset_id)),
        );
        const { data: assetsData } =
          assetIds.length > 0
            ? await supabase
                .from("assets")
                .select(
                  "id, asset_group_id, name, type, version_number, status, license_info",
                )
                .in("id", assetIds)
            : { data: [] };

        const assetMap = new Map(
          (assetsData ?? []).map((a) => [
            a.id,
            {
              id: a.id,
              assetGroupId: a.asset_group_id,
              name: a.name,
              type: a.type,
              versionNumber: a.version_number,
              status: a.status,
              licenseInfo: a.license_info,
            } satisfies ExportTimelineAsset,
          ]),
        );

        const assetsByScene = new Map<string, ExportTimelineAsset[]>();
        for (const l of linksRes.data ?? []) {
          const item = assetMap.get(l.asset_id);
          if (item) {
            const arr = assetsByScene.get(l.scene_id) ?? [];
            arr.push(item);
            assetsByScene.set(l.scene_id, arr);
          }
        }

        timelineScenes = scenes.map((sc) => {
          const approval = latestApprovalByScene.get(sc.id) ?? null;
          const sceneTasks = tasksByScene.get(sc.id) ?? [];
          const officialTask =
            (approval?.generation_task_id
              ? taskById.get(approval.generation_task_id)
              : null) ??
            sceneTasks.find((t) => t.status === "COMPLETED") ??
            null;

          return {
            scene: sc,
            officialTask,
            approvedByReviewerId: approval?.reviewer_id ?? null,
            approvedByName: null,
            approvedAt: approval?.created_at ?? null,
            linkedAssets: assetsByScene.get(sc.id) ?? [],
          };
        });
      }

      const totalAssembledDurationSec = scenes.reduce(
        (sum, sc) => sum + (sc.duration_sec ?? 0),
        0,
      );

      return {
        episode: ep,
        projectId: ep.project_id,
        projectTitle: proj?.title ?? "Proyecto",
        projectFormat: proj?.format ?? "16:9",
        projectStyle: proj?.style ?? "Estilizado",
        isExportable: ep.status === "APPROVED" || ep.status === "EXPORTED",
        qualityGates: gates,
        approvedScript: approvedScriptRow
          ? {
              id: approvedScriptRow.id,
              versionNumber: approvedScriptRow.version_number,
              title: approvedScriptRow.title,
              updatedAt: approvedScriptRow.updated_at,
            }
          : null,
        timelineScenes,
        totalAssembledDurationSec,
        totalEpisodeAiCostUsd,
      };
    }),
  );

  // Nombres de aprobadores en lugar de UUIDs (WP-2.2)
  const approverProfiles = await loadProfiles(
    supabase,
    episodes.flatMap((e) =>
      e.timelineScenes.map((t) => t.approvedByReviewerId).filter((id): id is string => Boolean(id)),
    ),
  );
  for (const e of episodes) {
    for (const t of e.timelineScenes) {
      if (t.approvedByReviewerId) {
        t.approvedByName = displayNameFor(approverProfiles, t.approvedByReviewerId);
      }
    }
  }

  // Priorizar episodios listos para exportar arriba
  episodes.sort((a, b) => {
    if (a.isExportable !== b.isExportable) return a.isExportable ? -1 : 1;
    return a.episode.number - b.episode.number;
  });

  const exportViews: ExportRecordView[] = await Promise.all(
    rawExports.map(async (row) => {
      const ep = episodeMap.get(row.episode_id);
      const proj = projectMap.get(row.project_id);

      let signedBundleUrl: string | null = null;
      if (row.bundle_uri) {
        const { data } = await supabase.storage
          .from(STUDIO_ASSETS_BUCKET)
          .createSignedUrl(row.bundle_uri, 3600);
        signedBundleUrl = data?.signedUrl ?? null;
      }

      let signedMasterUrl: string | null = null;
      if (row.master_uri) {
        const { data } = await supabase.storage
          .from(STUDIO_ASSETS_BUCKET)
          .createSignedUrl(row.master_uri, 3600);
        signedMasterUrl = data?.signedUrl ?? null;
      }

      return {
        exportRow: row,
        episodeNumber: ep?.number ?? 0,
        episodeTitle: ep?.title ?? "Episodio",
        projectTitle: proj?.title ?? "Proyecto",
        signedBundleUrl,
        signedMasterUrl,
      };
    }),
  );

  return {
    episodes,
    exports: exportViews,
  };
}
