import { GenerationControls } from "@/components/episodes/generation-controls";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  Box,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Sparkles,
} from "lucide-react";
import { EditEpisodeDialog } from "@/components/episodes/edit-episode-dialog";
import { EpisodeStatusSelect } from "@/components/episodes/episode-status-select";
import { ScenePlanCard } from "@/components/episodes/scene-plan-card";
import { EpisodeWorkspaceTabs } from "@/components/episodes/episode-workspace-tabs";
import { QualityGatesCard } from "@/components/episodes/quality-gates-card";
import type {
  SceneAssetOption,
  SceneWithDetails,
} from "@/components/episodes/scene-breakdown-tab";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AuthorizationError,
  canApproveContent,
  canMakeReviewDecisions,
  canEditScenes,
  canEditScripts,
  canManageEpisodes,
  canRunGeneration,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { getServerProviderAvailability } from "@/lib/ai/registry";
import {
  formatDuration,
  parseCreativeBrief,
  parseLockedTraits,
} from "@/lib/domain/metadata";
import { canReviewScenePlan, isEpisodeLocked } from "@/lib/domain/lifecycle";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import { evaluateEpisodeQualityGates } from "@/lib/review/queries";

export const dynamic = "force-dynamic";

export default async function EpisodeDetailPage({
  params,
}: {
  params: Promise<{ projectId: string; episodeId: string }>;
}) {
  const { projectId, episodeId } = await params;

  let access;
  try {
    access = await requireProjectAccess(projectId);
  } catch (err) {
    if (err instanceof AuthorizationError && err.code === "UNAUTHENTICATED") {
      redirect("/login");
    }
    notFound();
  }

  const { supabase, project, role } = access;

  const { data: episode } = await supabase
    .from("episodes")
    .select("*")
    .eq("id", episodeId)
    .eq("project_id", project.id)
    .maybeSingle();

  if (!episode) {
    notFound();
  }

  const [scriptsRes, scenesRes, assetsRes, charactersRes, templatesRes, qualityGates] =
    await Promise.all([
      supabase
        .from("scripts")
        .select("*")
        .eq("episode_id", episode.id)
        .order("version_number", { ascending: false }),
      supabase
        .from("scenes")
        .select("*")
        .eq("episode_id", episode.id)
        .order("order_index", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("assets")
        .select("*")
        .eq("project_id", project.id)
        .neq("status", "OBSOLETE")
        .order("created_at", { ascending: false }),
      supabase
        .from("characters")
        .select("id, name, locked_traits")
        .eq("project_id", project.id),
      supabase
        .from("prompt_templates")
        .select("*")
        .eq("workspace_id", project.workspace_id)
        .or(`project_id.is.null,project_id.eq.${project.id}`)
        .order("created_at", { ascending: false }),
      evaluateEpisodeQualityGates(supabase, episode.id),
    ]);

  const scripts = scriptsRes.data ?? [];
  const rawScenes = scenesRes.data ?? [];
  const rawAssets = assetsRes.data ?? [];
  const promptTemplates = templatesRes.data ?? [];
  const providers = getServerProviderAvailability();

  const charNameMap = new Map(
    (charactersRes.data ?? []).map((c) => [c.id, c.name]),
  );
  const charTraitsMap = new Map(
    (charactersRes.data ?? []).map((c) => {
      const t = parseLockedTraits(c.locked_traits);
      const summary = `- ${c.name}: paleta=${t.color_palette || "N/A"}; vestimenta=${t.base_outfit || "N/A"}; estilo=${t.visual_style || "N/A"}${t.do_not_change ? `; reglas=${t.do_not_change}` : ""}`;
      return [c.id, summary];
    }),
  );
  const assetCharIdMap = new Map(
    rawAssets.map((a) => [a.id, a.character_id]),
  );

  const assetOptionMap = new Map<string, SceneAssetOption>();
  const availableAssets: SceneAssetOption[] = rawAssets.map((a) => {
    const opt: SceneAssetOption = {
      id: a.id,
      assetGroupId: a.asset_group_id,
      name: a.name,
      type: a.type,
      versionNumber: a.version_number,
      status: a.status,
      characterName: a.character_id
        ? (charNameMap.get(a.character_id) ?? null)
        : null,
    };
    assetOptionMap.set(a.id, opt);
    return opt;
  });

  const sceneIds = rawScenes.map((s) => s.id);
  const shotsByScene = new Map<string, typeof shotsList>();
  const linksByScene = new Map<string, SceneAssetOption[]>();
  let shotsList: Array<{
    id: string;
    scene_id: string;
    shot_type: string;
    camera_lens: string | null;
    duration_sec: number | null;
    framing: string | null;
    created_at: string;
    updated_at: string;
    created_by: string | null;
  }> = [];

  if (sceneIds.length > 0) {
    const [shotsRes, linksRes] = await Promise.all([
      supabase
        .from("shots")
        .select("*")
        .in("scene_id", sceneIds)
        .order("created_at", { ascending: true }),
      supabase
        .from("scene_asset_links")
        .select("scene_id, asset_id")
        .in("scene_id", sceneIds),
    ]);

    shotsList = shotsRes.data ?? [];
    for (const sh of shotsList) {
      const arr = shotsByScene.get(sh.scene_id) ?? [];
      arr.push(sh);
      shotsByScene.set(sh.scene_id, arr);
    }

    // Si alguna escena apunta a un activo marcado después como OBSOLETE, también lo resolvemos
    const missingAssetIds = (linksRes.data ?? [])
      .map((l) => l.asset_id)
      .filter((id) => !assetOptionMap.has(id));

    if (missingAssetIds.length > 0) {
      const { data: extraAssets } = await supabase
        .from("assets")
        .select("*")
        .in("id", missingAssetIds);
      for (const a of extraAssets ?? []) {
        assetOptionMap.set(a.id, {
          id: a.id,
          assetGroupId: a.asset_group_id,
          name: a.name,
          type: a.type,
          versionNumber: a.version_number,
          status: a.status,
          characterName: a.character_id
            ? (charNameMap.get(a.character_id) ?? null)
            : null,
        });
      }
    }

    for (const link of linksRes.data ?? []) {
      const assetOpt = assetOptionMap.get(link.asset_id);
      if (assetOpt) {
        const arr = linksByScene.get(link.scene_id) ?? [];
        arr.push(assetOpt);
        linksByScene.set(link.scene_id, arr);
      }
    }
  }

  const scenesWithDetails: SceneWithDetails[] = rawScenes.map((sc) => {
    const linked = linksByScene.get(sc.id) ?? [];
    const linkedCharIds = Array.from(
      new Set(
        linked
          .map((a) => assetCharIdMap.get(a.id))
          .filter((cid): cid is string => Boolean(cid)),
      ),
    );
    const traitsLines = linkedCharIds
      .map((cid) => charTraitsMap.get(cid))
      .filter((line): line is string => Boolean(line));

    return {
      ...sc,
      shots: shotsByScene.get(sc.id) ?? [],
      linkedAssets: linked,
      characterTraitsSummary: traitsLines.join("\n"),
    };
  });

  const brief = parseCreativeBrief(episode.creative_brief);
  const canEditEp = canManageEpisodes(role);
  const canApprove = canApproveContent(role);

  const { data: planReviews } = await supabase
    .from("reviews")
    .select("decision, comments, reviewer_id, created_at")
    .eq("target_type", "EPISODE")
    .eq("target_id", episode.id)
    .eq("scope", "SCENE_PLAN")
    .in("decision", ["APPROVED", "CHANGES_REQUESTED"])
    .order("created_at", { ascending: false })
    .limit(1);
  const lastPlanReview = planReviews?.[0] ?? null;
  const planProfiles = await loadProfiles(
    supabase,
    lastPlanReview ? [lastPlanReview.reviewer_id] : [],
  );

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Link href="/dashboard/projects" className="hover:text-foreground">
            Proyectos
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <Link
            href={`/dashboard/projects/${project.id}/episodes`}
            className="hover:text-foreground"
          >
            {project.title}
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-[#C84B14]">Episodio #{episode.number}</span>
        </div>

        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="font-mono text-xs">
                EP #{episode.number}
              </Badge>
              <h1 className="text-2xl font-bold tracking-tight">
                {episode.title}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                Objetivo: {formatDuration(episode.target_duration_sec)}
              </span>
              {episode.format && <span>Formato: {episode.format}</span>}
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" />
                Entrega:{" "}
                {episode.due_date
                  ? new Date(episode.due_date).toLocaleDateString("es-MX", {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })
                  : "Sin fecha"}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditEp && (
              <EditEpisodeDialog
                projectId={project.id}
                locked={isEpisodeLocked(episode.status)}
                episode={{
                  id: episode.id,
                  number: episode.number,
                  title: episode.title,
                  format: episode.format,
                  targetDurationSec: episode.target_duration_sec,
                  dueDate: episode.due_date,
                  objective: brief.objective,
                  audience: brief.audience,
                  tone: brief.tone,
                  constraints: brief.constraints,
                }}
              />
            )}
            <EpisodeStatusSelect
              projectId={project.id}
              episodeId={episode.id}
              currentStatus={episode.status}
              canEdit={canEditEp}
              canApprove={canApprove}
            />
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/projects/${project.id}/assets`}>
                <Box className="h-4 w-4" />
                Activos del proyecto
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/projects/${project.id}/review`}>
                <CheckCircle2 className="h-4 w-4" />
                Bandeja de Revisión
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Plan de escenas (FR-006) */}
      <ScenePlanCard
        projectId={project.id}
        episodeId={episode.id}
        approved={qualityGates.scenePlanApproved}
        sceneCount={rawScenes.length}
        canReview={canApprove}
        reviewOpen={canReviewScenePlan(episode.status)}
        lastDecision={
          lastPlanReview &&
          (lastPlanReview.decision === "APPROVED" ||
            lastPlanReview.decision === "CHANGES_REQUESTED")
            ? {
                decision: lastPlanReview.decision,
                comments: lastPlanReview.comments,
                reviewerName: displayNameFor(
                  planProfiles,
                  lastPlanReview.reviewer_id,
                ),
                createdAt: lastPlanReview.created_at,
              }
            : null
        }
      />

      {role === "PRODUCER_ADMIN" && (
        <GenerationControls
          projectId={project.id}
          episodeId={episode.id}
          projectBudget={project.budget_usd}
          episodeBudget={episode.budget_usd}
          allowOverride={project.allow_admin_budget_override}
        />
      )}

      {/* Quality Gates Panel (FR-022 / AC-08) */}
      <QualityGatesCard
        projectId={project.id}
        episodeId={episode.id}
        episodeStatus={episode.status}
        gates={qualityGates}
        canApproveEpisode={canApprove}
      />

      {/* Creative Brief Summary */}
      {(brief.objective ||
        brief.audience ||
        brief.tone ||
        brief.constraints) && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-[#FF6B2B]" />
              Brief Creativo del Episodio (FR-006)
            </CardTitle>
            <CardDescription className="text-xs">
              Referencia de alineación para guion, desglose y dirección de arte.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-background/50 p-3">
              <p className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                Objetivo
              </p>
              <p className="mt-1 text-foreground">
                {brief.objective || "—"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background/50 p-3">
              <p className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                Audiencia
              </p>
              <p className="mt-1 text-foreground">{brief.audience || "—"}</p>
            </div>
            <div className="rounded-lg border border-border bg-background/50 p-3">
              <p className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                Tono
              </p>
              <p className="mt-1 text-foreground">{brief.tone || "—"}</p>
            </div>
            <div className="rounded-lg border border-border bg-background/50 p-3">
              <p className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                Restricciones
              </p>
              <p className="mt-1 text-foreground">
                {brief.constraints || "Sin restricciones adicionales"}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Script & Scene Breakdown Tabs */}
      <EpisodeWorkspaceTabs
        projectId={project.id}
        projectStyle={project.style}
        episodeId={episode.id}
        episodeTitle={episode.title}
        targetDurationSec={episode.target_duration_sec}
        scripts={scripts}
        scenes={scenesWithDetails}
        availableAssets={availableAssets}
        promptTemplates={promptTemplates}
        providers={providers}
        canEditScripts={canEditScripts(role)}
        canRequestChanges={canMakeReviewDecisions(role)}
        canEditScenes={canEditScenes(role)}
        canGenerate={canRunGeneration(role)}
        canApprove={canApprove}
      />
    </div>
  );
}
