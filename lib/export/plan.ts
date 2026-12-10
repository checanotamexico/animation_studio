import { recordedGenerationCost } from "@/lib/ai/costs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import { parseCreativeBrief, parseLicenseInfo } from "@/lib/domain/metadata";
import { mediaCategoryOf } from "@/lib/domain/media";
import { buildExportChecklist, type ChecklistReport } from "@/lib/export/checklist";
import { AI_DISCLOSURE, SUBTITLE_LANGUAGE } from "@/lib/export/presets";
import type { Database, Json, Tables } from "@/types/database";

/**
 * Reúne la trazabilidad del episodio (§18) y arma el plan de ensamble:
 * qué archivo visual y qué audio usa cada escena, en orden (WP-4.3/4.6).
 */

export interface PlanMedia {
  uri: string;
  contentType: string | null;
  source: "approved_generation" | "linked_asset";
  ref: string;
}

export interface PlanSegment {
  sceneId: string;
  orderIndex: number;
  durationSec: number;
  dialogue: string | null;
  visual: PlanMedia | null;
  audio: PlanMedia | null;
}

export interface EpisodeExportPlan {
  segments: PlanSegment[];
  totalDurationSec: number;
  targetDurationSec: number | null;
  checklist: ChecklistReport;
  bundle: Record<string, unknown>;
}

type Client = SupabaseClient<Database>;

function visualCategory(contentType: string | null, uri: string): "video" | "image" | null {
  const category = mediaCategoryOf(contentType, uri);
  return category === "video" || category === "image" ? category : null;
}

export async function buildEpisodeExportPlan(
  supabase: Client,
  ctx: {
    workspaceId: string;
    project: Tables<"projects">;
    episode: Tables<"episodes">;
    exportVersion: number;
  },
): Promise<EpisodeExportPlan> {
  const { workspaceId, project, episode } = ctx;

  const [scriptsRes, scenesRes, gatesRes] = await Promise.all([
    supabase
      .from("scripts")
      .select("*")
      .eq("episode_id", episode.id)
      .eq("status", "APPROVED")
      .order("version_number", { ascending: false })
      .limit(1),
    supabase.from("scenes").select("*").eq("episode_id", episode.id).order("order_index", { ascending: true }),
    supabase.rpc("check_episode_quality_gates", { p_episode_id: episode.id }),
  ]);

  const approvedScript = scriptsRes.data?.[0] ?? null;
  const scenes = scenesRes.data ?? [];
  const sceneIds = scenes.map((s) => s.id);
  const gates = (gatesRes.data ?? {}) as Record<string, unknown>;

  const [shotsRes, tasksRes, reviewsRes, linksRes] = sceneIds.length
    ? await Promise.all([
        supabase.from("shots").select("*").in("scene_id", sceneIds).order("created_at", { ascending: true }),
        supabase.from("generation_tasks").select("*").in("scene_id", sceneIds).order("created_at", { ascending: false }),
        supabase
          .from("reviews")
          .select("*")
          .eq("workspace_id", workspaceId)
          .eq("target_type", "SCENE")
          .eq("decision", "APPROVED")
          .in("target_id", sceneIds)
          .order("created_at", { ascending: false }),
        supabase.from("scene_asset_links").select("scene_id, asset_id").in("scene_id", sceneIds),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];

  const shots = shotsRes.data ?? [];
  const tasks = tasksRes.data ?? [];
  const approvals = reviewsRes.data ?? [];
  const links = linksRes.data ?? [];

  const assetIds = [...new Set(links.map((l) => l.asset_id))];
  const { data: assetsData } = assetIds.length
    ? await supabase.from("assets").select("*").in("id", assetIds)
    : { data: [] as Tables<"assets">[] };
  const assetMap = new Map((assetsData ?? []).map((a) => [a.id, a]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  // Aprobación más reciente por escena (la consulta viene en orden DESC)
  const latestApproval = new Map<string, (typeof approvals)[number]>();
  for (const rev of approvals) {
    if (!latestApproval.has(rev.target_id)) latestApproval.set(rev.target_id, rev);
  }

  const reviewerProfiles = await loadProfiles(supabase, approvals.map((r) => r.reviewer_id));

  const segments: PlanSegment[] = [];
  const timeline = scenes.map((sc) => {
    const approval = latestApproval.get(sc.id) ?? null;
    // WP-4.6 (A-11): solo cuenta la salida que la aprobación eligió; ya no
    // se toma "la primera tarea completada".
    const officialTask = approval?.generation_task_id ? taskById.get(approval.generation_task_id) ?? null : null;
    const sceneAssets = links
      .filter((l) => l.scene_id === sc.id)
      .map((l) => assetMap.get(l.asset_id))
      .filter((a): a is Tables<"assets"> => Boolean(a));

    let visual: PlanMedia | null = null;
    let audio: PlanMedia | null = null;

    if (officialTask?.result_uri && officialTask.status === "COMPLETED") {
      const meta = (officialTask.provider_metadata ?? {}) as Record<string, unknown>;
      const contentType = typeof meta.content_type === "string" ? meta.content_type : null;
      const media: PlanMedia = {
        uri: officialTask.result_uri,
        contentType,
        source: "approved_generation",
        ref: officialTask.id,
      };
      if (officialTask.task_type === "VOICE_AUDIO") audio = media;
      else if (visualCategory(contentType, officialTask.result_uri)) visual = media;
    }

    const approvedAssets = sceneAssets.filter((a) => a.status === "APPROVED");
    if (!visual) {
      const asset =
        approvedAssets.find((a) => (a.type === "RENDER" || a.type === "VIDEO") && visualCategory(a.format, a.uri)) ?? null;
      if (asset) visual = { uri: asset.uri, contentType: asset.format, source: "linked_asset", ref: asset.id };
    }
    if (!audio) {
      const asset = approvedAssets.find((a) => a.type === "AUDIO") ?? null;
      if (asset) audio = { uri: asset.uri, contentType: asset.format, source: "linked_asset", ref: asset.id };
    }

    segments.push({
      sceneId: sc.id,
      orderIndex: sc.order_index,
      durationSec: Math.max(0, sc.duration_sec ?? 0),
      dialogue: sc.dialogue,
      visual,
      audio,
    });

    return {
      scene_id: sc.id,
      order_index: sc.order_index,
      duration_sec: sc.duration_sec ?? 0,
      status: sc.status,
      description: sc.description,
      action: sc.action,
      dialogue: sc.dialogue,
      shots: shots
        .filter((sh) => sh.scene_id === sc.id)
        .map((sh) => ({
          id: sh.id,
          shot_type: sh.shot_type,
          camera_lens: sh.camera_lens,
          framing: sh.framing,
          duration_sec: sh.duration_sec,
        })),
      official_output: officialTask
        ? {
            generation_task_id: officialTask.id,
            task_type: officialTask.task_type,
            attempt_number: officialTask.attempt_number,
            provider: officialTask.provider,
            model: officialTask.model,
            prompt: officialTask.prompt,
            result_uri: officialTask.result_uri,
            cost_amount: officialTask.actual_cost_amount ?? officialTask.estimated_cost_amount,
            cost_source: officialTask.cost_source,
            cost_currency: officialTask.cost_currency,
          }
        : null,
      assembly: {
        visual: visual ? { source: visual.source, ref: visual.ref, uri: visual.uri } : null,
        audio: audio ? { source: audio.source, ref: audio.ref, uri: audio.uri } : null,
      },
      approval: approval
        ? {
            review_id: approval.id,
            reviewer_id: approval.reviewer_id,
            reviewer_name: displayNameFor(reviewerProfiles, approval.reviewer_id),
            approved_at: approval.created_at,
            comments: approval.comments,
          }
        : null,
      linked_assets: sceneAssets.map((a) => ({
        asset_id: a.id,
        asset_group_id: a.asset_group_id,
        name: a.name,
        type: a.type,
        version_number: a.version_number,
        status: a.status,
        uri: a.uri,
        license_info: parseLicenseInfo(a.license_info),
      })),
    };
  });

  const usedAssets = [...new Map(links.map((l) => [l.asset_id, assetMap.get(l.asset_id)])).values()].filter(
    (a): a is Tables<"assets"> => Boolean(a),
  );

  const checklist = buildExportChecklist({
    scenes: segments.map((s) => ({
      orderIndex: s.orderIndex,
      durationSec: s.durationSec,
      hasDialogue: Boolean(s.dialogue?.trim()),
      hasOfficialVisual: Boolean(s.visual),
      hasAudio: Boolean(s.audio),
    })),
    assets: usedAssets.map((a) => ({ name: a.name, versionNumber: a.version_number, licenseInfo: a.license_info })),
    targetDurationSec: episode.target_duration_sec ?? null,
    openCriticalDefects: Number(gates.open_critical_defects ?? 0),
  });

  const totalDurationSec = segments.reduce((sum, s) => sum + s.durationSec, 0);
  const totalAiCostUsd = tasks.reduce((sum, t) => sum + recordedGenerationCost(t), 0);
  const providers = [...new Set(tasks.filter((t) => t.status === "COMPLETED").map((t) => t.provider))];

  const bundle = {
    schema_version: "2.0.0",
    studio: "Michiestudio IA Animacion (by Checa Nota México)",
    generated_at: new Date().toISOString(),
    export_version: ctx.exportVersion,
    workspace_id: workspaceId,
    project: { id: project.id, title: project.title, format: project.format, style: project.style },
    episode: {
      id: episode.id,
      number: episode.number,
      title: episode.title,
      target_duration_sec: episode.target_duration_sec,
      planned_duration_sec: totalDurationSec,
      creative_brief: parseCreativeBrief(episode.creative_brief),
    },
    approved_script: approvedScript
      ? {
          id: approvedScript.id,
          version_number: approvedScript.version_number,
          title: approvedScript.title,
          updated_at: approvedScript.updated_at,
          content: approvedScript.content,
        }
      : null,
    timeline,
    economics: {
      total_generation_tasks: tasks.length,
      total_ai_cost_usd: Number(totalAiCostUsd.toFixed(6)),
    },
    distribution_metadata: {
      language: SUBTITLE_LANGUAGE,
      ai_disclosure: AI_DISCLOSURE,
      ai_providers: providers,
    },
    checklist,
  } satisfies Record<string, unknown>;

  return {
    segments,
    totalDurationSec,
    targetDurationSec: episode.target_duration_sec ?? null,
    checklist,
    bundle: bundle as unknown as Record<string, Json>,
  };
}
