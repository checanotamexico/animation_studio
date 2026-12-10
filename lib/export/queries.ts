import { recordedGenerationCost } from "@/lib/ai/costs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import {
  evaluateEpisodeQualityGates,
  type EpisodeQualityGatesResult,
} from "@/lib/review/queries";
import type { Database, Json, Tables } from "@/types/database";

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
  exportRow: Pick<Tables<"exports">,
    "id" | "project_id" | "version_number" | "status" | "preset" | "source" | "destination"
    | "duration_sec" | "created_at" | "attempt" | "stage" | "progress" | "checksum_sha256"
    | "failure_reason" | "validation" | "technical_metadata" | "metadata"
  >;
  availableFiles: string[];
  episodeNumber: number;
  episodeTitle: string;
  projectTitle: string;
  /** Miniatura 1280×720 (enlace corto) cuando ya se generó. */
  thumbnailUrl: string | null;
  approvedByName: string | null;
  createdByName: string | null;
}

/** Máximo de exportaciones listadas por carga (M-17). */
export const EXPORT_HISTORY_LIMIT = 50;

export interface ExportCenterData {
  episodes: ExportEpisodeOverview[];
  exports: ExportRecordView[];
  /** true si hay más exportaciones que las listadas. */
  exportsTruncated: boolean;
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
    return { episodes: [], exports: [], exportsTruncated: false };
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
      .order("created_at", { ascending: false })
      .limit(EXPORT_HISTORY_LIMIT + 1),
  ]);

  const rawEpisodes = episodesRes.data ?? [];
  const exportsTruncated = (exportsRes.data ?? []).length > EXPORT_HISTORY_LIMIT;
  const rawExports = (exportsRes.data ?? []).slice(0, EXPORT_HISTORY_LIMIT);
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
          (sum, t) => sum + recordedGenerationCost(t),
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
          // WP-4.6 (A-11): solo la salida que eligió la aprobación de la escena.
          const officialTask = approval?.generation_task_id
            ? taskById.get(approval.generation_task_id) ?? null
            : null;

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

  // Miniaturas en un solo lote de URL firmadas (M-17); las descargas pasan
  // por /api/exports/[id]/download, que audita (WP-4.4).
  const thumbPaths = rawExports
    .map((row) => (row.metadata as { files?: Record<string, string> } | null)?.files?.thumbnail)
    .filter((p): p is string => Boolean(p));
  const { data: signedThumbs } = thumbPaths.length
    ? await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrls(thumbPaths, 3600)
    : { data: [] };
  const thumbByPath = new Map((signedThumbs ?? []).map((t) => [t.path, t.signedUrl]));
  const exportPeople = await loadProfiles(
    supabase,
    rawExports.flatMap((r) => [r.approved_by, r.created_by]).filter((id): id is string => Boolean(id)),
  );

  const exportViews: ExportRecordView[] = rawExports.map((row) => {
    const ep = episodeMap.get(row.episode_id);
    const proj = projectMap.get(row.project_id);
    const metadata = row.metadata as {
      files?: Record<string, string>;
      plan?: { checklist?: Json };
      compliance?: Json;
      notes?: Json;
    } | null;
    const files = metadata?.files ?? {};
    const availableFiles = new Set(Object.keys(files).filter((file) => Boolean(files[file])));
    if (row.master_uri) availableFiles.add("master");
    if (row.bundle_uri) availableFiles.add("bundle");
    return {
      exportRow: {
        id: row.id,
        project_id: row.project_id,
        version_number: row.version_number,
        status: row.status,
        preset: row.preset,
        source: row.source,
        destination: row.destination,
        duration_sec: row.duration_sec,
        created_at: row.created_at,
        attempt: row.attempt,
        stage: row.stage,
        progress: row.progress,
        checksum_sha256: row.checksum_sha256,
        failure_reason: row.request_key ? row.failure_reason
          : row.failure_reason ? "La exportación falló." : null,
        validation: row.validation,
        technical_metadata: row.technical_metadata,
        metadata: {
          plan: { checklist: metadata?.plan?.checklist },
          compliance: metadata?.compliance,
          notes: metadata?.notes,
        },
      },
      availableFiles: [...availableFiles],
      episodeNumber: ep?.number ?? 0,
      episodeTitle: ep?.title ?? "Episodio",
      projectTitle: proj?.title ?? "Proyecto",
      thumbnailUrl: files.thumbnail ? thumbByPath.get(files.thumbnail) ?? null : null,
      approvedByName: row.approved_by ? displayNameFor(exportPeople, row.approved_by) : null,
      createdByName: row.created_by ? displayNameFor(exportPeople, row.created_by) : null,
    };
  });

  return {
    episodes,
    exports: exportViews,
    exportsTruncated,
  };
}
