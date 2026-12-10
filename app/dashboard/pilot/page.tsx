import Link from "next/link";
import { redirect } from "next/navigation";
import { BarChart3, Download, Info } from "lucide-react";
import { PilotInputsForm } from "@/components/pilot/pilot-inputs-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DECISION_LABELS,
  NEW_VIDEO_SECONDS_LIMIT,
  PILOT_METRICS,
  PILOT_MIN_EPISODES,
  VERDICT_LABELS,
  evaluatePilot,
  metricValue,
  type MetricKey,
  type MetricVerdict,
  type PilotDecision,
} from "@/lib/analytics/pilot";
import { completedPilotEpisodes, loadPilotEpisodeMetrics, loadPilotSceneMetrics } from "@/lib/analytics/pilot-data";
import { canApproveContent, getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { EPISODE_STATUS_LABELS } from "@/lib/domain/lifecycle";
import { SCENE_STATUS_LABELS } from "@/lib/domain/metadata";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

function verdictVariant(verdict: MetricVerdict | PilotDecision) {
  switch (verdict) {
    case "GO":
      return "success" as const;
    case "REVISAR":
      return "warning" as const;
    case "NO_GO":
      return "destructive" as const;
    default:
      return "outline" as const;
  }
}

function formatValue(key: MetricKey, value: number | null) {
  if (value === null) return "—";
  switch (key) {
    case "M1":
      return `$${value.toFixed(2)}`;
    case "M5":
    case "M6":
    case "M8":
      return `${value.toFixed(1)} %`;
    case "M9":
      return value.toFixed(1);
    default:
      return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
}

/**
 * Reporte del piloto (PD-07): métricas por episodio, decisión Go / Revisar / No-Go
 * sobre los episodios con master aprobado, detalle por escena y exportación CSV.
 */
export default async function PilotReportPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; episode?: string }>;
}) {
  const context = await getActiveWorkspaceContext();
  if (!context) redirect("/onboarding");
  const params = await searchParams;
  const projectId = params.project && UUID.test(params.project) ? params.project : null;
  const workspaceId = context.activeWorkspace.id;
  const supabase = await createClient();

  const rows = await loadPilotEpisodeMetrics(supabase, workspaceId, projectId);
  const completed = completedPilotEpisodes(rows);
  const evaluation = evaluatePilot(completed);
  const selectedEpisode =
    rows.find((row) => row.episode_id === params.episode) ?? completed[0] ?? rows[0] ?? null;
  const scenes = selectedEpisode
    ? await loadPilotSceneMetrics(supabase, workspaceId, selectedEpisode.episode_id)
    : [];
  const canEditInputs = canApproveContent(context.role);
  const projects = Array.from(new Map(rows.map((row) => [row.project_id, row.project_title])).entries());
  const query = (extra: Record<string, string | null>) => {
    const search = new URLSearchParams();
    if (projectId) search.set("project", projectId);
    for (const [key, value] of Object.entries(extra)) if (value) search.set(key, value);
    return search.toString();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <BarChart3 className="h-3.5 w-3.5" aria-hidden />
            Seguimiento
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Reporte del piloto</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Métricas por episodio y decisión Go / Revisar / No-Go. La decisión usa el promedio de los
            episodios con master aprobado (se necesitan {PILOT_MIN_EPISODES}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/reports/pilot?${query({ type: "episodes" })}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-semibold text-[#132238] hover:bg-secondary"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            CSV por episodio
          </a>
          {selectedEpisode && (
            <a
              href={`/api/reports/pilot?${query({ type: "scenes", episode: selectedEpisode.episode_id })}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-semibold text-[#132238] hover:bg-secondary"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              CSV por escena
            </a>
          )}
        </div>
      </div>

      {projects.length > 1 && (
        <nav aria-label="Filtrar por proyecto" className="flex flex-wrap gap-2 text-xs">
          <Link
            href="/dashboard/pilot"
            className={`rounded-full border px-3 py-1 ${projectId ? "border-border bg-white" : "border-[#132238] bg-[#132238] text-white"}`}
          >
            Todos los proyectos
          </Link>
          {projects.map(([id, title]) => (
            <Link
              key={id}
              href={`/dashboard/pilot?project=${id}`}
              className={`rounded-full border px-3 py-1 ${projectId === id ? "border-[#132238] bg-[#132238] text-white" : "border-border bg-white"}`}
            >
              {title}
            </Link>
          ))}
        </nav>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base">Decisión del piloto</CardTitle>
            <Badge variant={verdictVariant(evaluation.decision)} className="text-sm">
              {DECISION_LABELS[evaluation.decision]}
            </Badge>
          </div>
          <CardDescription>
            {completed.length} episodio(s) con master aprobado de {rows.length} en total.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {evaluation.reasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {evaluation.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">Promedio de cada métrica y su resultado</caption>
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Métrica</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Meta</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Promedio</th>
                  <th scope="col" className="py-2 font-medium">Resultado</th>
                </tr>
              </thead>
              <tbody>
                {PILOT_METRICS.map((metric) => (
                  <tr key={metric.key} className="border-b last:border-0">
                    <th scope="row" className="py-2 pr-3 font-medium">
                      {metric.key} · {metric.label}
                    </th>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">{metric.thresholds}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {formatValue(metric.key, evaluation.averages[metric.key])}
                    </td>
                    <td className="py-2">
                      <Badge variant={verdictVariant(evaluation.averageVerdicts[metric.key])}>
                        {VERDICT_LABELS[evaluation.averageVerdicts[metric.key]]}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            M7 y M8 son bloqueantes en cada episodio. Indicador de control: como máximo{" "}
            {NEW_VIDEO_SECONDS_LIMIT} s de video nuevo generado por episodio.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Episodios</CardTitle>
          <CardDescription>Selecciona un episodio para ver el detalle por escena y capturar sus datos manuales.</CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aún no hay episodios en este workspace.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <caption className="sr-only">Métricas por episodio</caption>
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">Episodio</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Estado</th>
                    {PILOT_METRICS.map((metric) => (
                      <th key={metric.key} scope="col" className="py-2 pr-3 font-medium" title={metric.label}>
                        {metric.key}
                      </th>
                    ))}
                    <th scope="col" className="py-2 font-medium">Video nuevo</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const episode = evaluation.episodes.find((item) => item.row.episode_id === row.episode_id);
                    const isSelected = selectedEpisode?.episode_id === row.episode_id;
                    return (
                      <tr key={row.episode_id} className={`border-b last:border-0 ${isSelected ? "bg-[#FF6B2B]/5" : ""}`}>
                        <th scope="row" className="py-2 pr-3 font-medium">
                          <Link
                            href={`/dashboard/pilot?${query({ episode: row.episode_id })}`}
                            aria-current={isSelected ? "true" : undefined}
                            className="underline-offset-2 hover:underline"
                          >
                            {row.project_title} · Ep. {row.episode_number}
                          </Link>
                          <span className="block text-xs font-normal text-muted-foreground">{row.episode_title}</span>
                        </th>
                        <td className="py-2 pr-3 text-xs">{EPISODE_STATUS_LABELS[row.episode_status] ?? row.episode_status}</td>
                        {PILOT_METRICS.map((metric) => {
                          const value = episode?.values[metric.key] ?? null;
                          const verdict = episode?.verdicts[metric.key];
                          return (
                            <td key={metric.key} className="py-2 pr-3 tabular-nums">
                              <span className="sr-only">{metric.label}: </span>
                              {episode ? (
                                <Badge variant={verdictVariant(verdict!)} className="font-mono">
                                  {formatValue(metric.key, value)}
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground">
                                  {formatValue(metric.key, metricValue(row, metric.key))}
                                </span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-2 tabular-nums">
                          <span className={Number(row.new_video_seconds) > NEW_VIDEO_SECONDS_LIMIT ? "font-semibold text-red-700" : ""}>
                            {Number(row.new_video_seconds).toFixed(0)} s
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {selectedEpisode && (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Detalle por escena · {selectedEpisode.project_title} · Ep. {selectedEpisode.episode_number}
              </CardTitle>
              <CardDescription>Intentos, costo, cambios solicitados, defectos y tiempo de ciclo hasta la aprobación.</CardDescription>
            </CardHeader>
            <CardContent>
              {scenes.length === 0 ? (
                <p className="text-sm text-muted-foreground">Este episodio aún no tiene escenas.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <caption className="sr-only">Métricas por escena</caption>
                    <thead className="border-b text-xs text-muted-foreground">
                      <tr>
                        <th scope="col" className="py-2 pr-3 font-medium">Escena</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Estado</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Intentos</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Costo</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Cambios</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Defectos</th>
                        <th scope="col" className="py-2 font-medium">Ciclo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scenes.map((scene) => (
                        <tr key={scene.scene_id} className="border-b last:border-0">
                          <th scope="row" className="py-2 pr-3 font-medium">#{scene.order_index}</th>
                          <td className="py-2 pr-3 text-xs">
                            {SCENE_STATUS_LABELS[scene.scene_status] ?? scene.scene_status}
                            {scene.first_pass && <span className="ml-1 text-[#126B47]">· a la primera</span>}
                          </td>
                          <td className="py-2 pr-3 tabular-nums">
                            {scene.attempts}
                            {scene.failed_attempts > 0 && (
                              <span className="text-xs text-muted-foreground"> ({scene.failed_attempts} fallidos)</span>
                            )}
                          </td>
                          <td className="py-2 pr-3 tabular-nums">${Number(scene.cost_usd).toFixed(2)}</td>
                          <td className="py-2 pr-3 tabular-nums">{scene.changes_requested}</td>
                          <td className="py-2 pr-3 tabular-nums">
                            {scene.defects}
                            {scene.open_critical > 0 && (
                              <span className="text-xs font-semibold text-red-700"> ({scene.open_critical} críticos abiertos)</span>
                            )}
                          </td>
                          <td className="py-2 tabular-nums">
                            {scene.cycle_hours === null ? "—" : `${Number(scene.cycle_hours).toFixed(1)} h`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Datos manuales</CardTitle>
              <CardDescription>Horas-persona (M2) y calificación del panel (M9) de este episodio.</CardDescription>
            </CardHeader>
            <CardContent>
              {canEditInputs ? (
                <PilotInputsForm
                  key={selectedEpisode.episode_id}
                  workspaceId={workspaceId}
                  episodeId={selectedEpisode.episode_id}
                  episodeLabel={`episodio ${selectedEpisode.episode_number}`}
                  personHours={selectedEpisode.person_hours === null ? null : Number(selectedEpisode.person_hours)}
                  panelScore={selectedEpisode.panel_score === null ? null : Number(selectedEpisode.panel_score)}
                  notes={selectedEpisode.pilot_notes}
                />
              ) : (
                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Horas-persona</dt>
                    <dd>{selectedEpisode.person_hours ?? "—"}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Panel</dt>
                    <dd>{selectedEpisode.panel_score ?? "—"}</dd>
                  </div>
                  <p className="pt-2 text-xs text-muted-foreground">
                    Producción o dirección creativa capturan estos datos.
                  </p>
                </dl>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

