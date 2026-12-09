import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowRight,
  Box,
  Calendar,
  ChevronRight,
  Clock,
  Film,
  Lock,
  ShieldAlert,
} from "lucide-react";
import { CreateEpisodeDialog } from "@/components/episodes/create-episode-dialog";
import { EpisodeStatusSelect } from "@/components/episodes/episode-status-select";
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
  canManageEpisodes,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { formatDuration, parseCreativeBrief } from "@/lib/domain/metadata";
import type { EpisodeStatus } from "@/types/database";

export const dynamic = "force-dynamic";

function episodeBadgeVariant(status: EpisodeStatus) {
  switch (status) {
    case "APPROVED":
    case "EXPORTED":
      return "success" as const;
    case "IN_REVIEW":
    case "IN_PRODUCTION":
      return "warning" as const;
    case "IN_PREP":
      return "default" as const;
    default:
      return "secondary" as const;
  }
}

export default async function ProjectEpisodesPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;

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
  const canEdit = canManageEpisodes(role);
  const canApprove = canApproveContent(role);

  const { data: episodesRows } = await supabase
    .from("episodes")
    .select("*")
    .eq("project_id", project.id)
    .order("number", { ascending: true });

  const episodes = episodesRows ?? [];
  const episodeIds = episodes.map((e) => e.id);

  // Contadores rápidos de escenas y última versión de guion por episodio
  const sceneCountMap = new Map<string, number>();
  const scriptMetaMap = new Map<string, { latest: number; approved: boolean }>();

  if (episodeIds.length > 0) {
    const [scenesRes, scriptsRes] = await Promise.all([
      supabase.from("scenes").select("episode_id").in("episode_id", episodeIds),
      supabase
        .from("scripts")
        .select("episode_id, version_number, status")
        .in("episode_id", episodeIds),
    ]);

    for (const s of scenesRes.data ?? []) {
      sceneCountMap.set(s.episode_id, (sceneCountMap.get(s.episode_id) ?? 0) + 1);
    }

    for (const sc of scriptsRes.data ?? []) {
      const current = scriptMetaMap.get(sc.episode_id) ?? {
        latest: 0,
        approved: false,
      };
      scriptMetaMap.set(sc.episode_id, {
        latest: Math.max(current.latest, sc.version_number),
        approved: current.approved || sc.status === "APPROVED",
      });
    }
  }

  const suggestedNumber =
    episodes.reduce((max, ep) => Math.max(max, ep.number), 0) + 1;
  const totalTargetSec = episodes.reduce(
    (sum, ep) => sum + (ep.target_duration_sec ?? 0),
    0,
  );
  const approvedCount = episodes.filter(
    (ep) => ep.status === "APPROVED" || ep.status === "EXPORTED",
  ).length;

  return (
    <div className="space-y-8">
      {/* Breadcrumb + Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Link href="/dashboard/projects" className="hover:text-foreground">
            Proyectos
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-foreground">{project.title}</span>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-indigo-300">Episodios</span>
        </div>

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Episodios · {project.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Gestiona la parrilla de episodios, briefs creativos, guiones
              versionados y desglose de escenas.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href={`/dashboard/projects/${project.id}/assets`}>
                <Box className="h-4 w-4" />
                Biblioteca de Activos
              </Link>
            </Button>
            <CreateEpisodeDialog
              projectId={project.id}
              suggestedNumber={suggestedNumber}
              disabled={!canEdit}
            />
          </div>
        </div>
      </div>

      {!canEdit && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            Tu rol actual es <code className="font-mono">{role}</code>. Para
            crear episodios o modificar su estado se requiere{" "}
            <code className="font-mono">PRODUCER_ADMIN</code>,{" "}
            <code className="font-mono">CREATIVE_DIRECTOR</code> o{" "}
            <code className="font-mono">WRITER</code>.
          </div>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Episodios del Proyecto
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{episodes.length}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {approvedCount} aprobados / exportados
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Duración Objetivo Acumulada
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{formatDuration(totalTargetSec)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Formato {project.format} · {project.style}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Flujo de Estados
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-xs leading-relaxed text-muted-foreground">
              DRAFT → IN_PREP → IN_PRODUCTION → IN_REVIEW → APPROVED → EXPORTED
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Episodes List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Listado de Episodios ({episodes.length})
          </CardTitle>
          <CardDescription>
            Abre un episodio para editar su guion versionado, desglosar escenas
            y vincular versiones aprobadas de activos.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {episodes.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-14 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Film className="h-6 w-6" />
              </div>
              <p className="text-sm font-medium">
                Todavía no hay episodios en {project.title}
              </p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Crea el primer episodio con su brief creativo (objetivo,
                audiencia, tono y restricciones) para comenzar el guion y el
                desglose de escenas.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {episodes.map((ep) => {
                const brief = parseCreativeBrief(ep.creative_brief);
                const scenesCount = sceneCountMap.get(ep.id) ?? 0;
                const scriptMeta = scriptMetaMap.get(ep.id);

                return (
                  <div
                    key={ep.id}
                    className="flex flex-col justify-between gap-4 p-4 lg:flex-row lg:items-center"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono text-xs">
                          EP #{ep.number}
                        </Badge>
                        <Link
                          href={`/dashboard/projects/${project.id}/episodes/${ep.id}`}
                          className="text-base font-semibold text-foreground hover:text-indigo-300 transition-colors"
                        >
                          {ep.title}
                        </Link>
                        <Badge
                          variant={episodeBadgeVariant(ep.status)}
                          className="font-mono text-[10px]"
                        >
                          {ep.status}
                        </Badge>
                      </div>

                      {brief.objective && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground/80">
                            Brief:
                          </span>{" "}
                          {brief.objective}
                          {brief.tone ? ` · Tono: ${brief.tone}` : ""}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          Objetivo: {formatDuration(ep.target_duration_sec)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          Entrega:{" "}
                          {ep.due_date
                            ? new Date(ep.due_date).toLocaleDateString("es-MX", {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              })
                            : "Sin fecha"}
                        </span>
                        <span>
                          Guion:{" "}
                          {scriptMeta ? (
                            <span className="font-mono text-foreground">
                              v{scriptMeta.latest}
                              {scriptMeta.approved ? " (APPROVED)" : ""}
                            </span>
                          ) : (
                            "Sin versiones"
                          )}
                        </span>
                        <span>
                          Escenas:{" "}
                          <span className="font-mono text-foreground">
                            {scenesCount}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {canEdit ? (
                        <EpisodeStatusSelect
                          projectId={project.id}
                          episodeId={ep.id}
                          currentStatus={ep.status}
                          canEdit={canEdit}
                          canApprove={canApprove}
                        />
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Lock className="h-3.5 w-3.5" />
                          Solo lectura
                        </span>
                      )}

                      <Button asChild size="sm">
                        <Link
                          href={`/dashboard/projects/${project.id}/episodes/${ep.id}`}
                        >
                          Abrir episodio
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
