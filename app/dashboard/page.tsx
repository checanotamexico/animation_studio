import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  BarChart3,
  Box,
  CheckCircle2,
  Clock,
  Coins,
  Cpu,
  Film,
  Layers,
  Repeat2,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { MichiBrandAvatar } from "@/components/brand/michi-brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { loadOperationalDashboardMetrics } from "@/lib/analytics/queries";
import { getActiveWorkspaceContext, ROLE_LABELS } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardOverviewPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();
  const metrics = await loadOperationalDashboardMetrics(
    supabase,
    context.activeWorkspace.id,
  );

  const firstProject = metrics.projects[0] ?? null;

  return (
    <div className="space-y-8">
      {/* Editorial Studio Header */}
      <div className="rounded-2xl border border-[#132238]/10 bg-[#132238] p-6 text-[#F7F4EE] shadow-[0_8px_24px_rgba(19,34,56,0.14)]">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="flex items-start gap-4">
            <MichiBrandAvatar size={56} className="hidden sm:block" />
            <div className="border-l-4 border-[#FF6B2B] pl-4">
              <p className="text-xs font-mono uppercase tracking-wider text-[#FF8A54]">
                Centro de Control Operativo · {context.activeWorkspace.plan} ·{" "}
                {ROLE_LABELS[context.role]}
              </p>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-white">
                {context.activeWorkspace.name}
              </h1>
              <p className="mt-1 text-sm text-[#F7F4EE]/78">
                Métricas en tiempo real del piloto (FR-024 / AC-10): costos IA,
                tiempos de ejecución, calidad en primera revisión, reutilización
                de activos y entregas master verificadas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {firstProject && (
              <>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="border-white/20 bg-white/8 text-white hover:bg-white/15 hover:text-white"
                >
                  <Link href={`/dashboard/projects/${firstProject.id}/episodes`}>
                    <Film className="h-4 w-4 text-[#FF8A54]" />
                    Episodios
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="border-white/20 bg-white/8 text-white hover:bg-white/15 hover:text-white"
                >
                  <Link href={`/dashboard/projects/${firstProject.id}/assets`}>
                    <Box className="h-4 w-4 text-[#FF8A54]" />
                    Activos
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="border-white/20 bg-white/8 text-white hover:bg-white/15 hover:text-white"
                >
                  <Link
                    href={`/dashboard/projects/${firstProject.id}/production`}
                  >
                    <Sparkles className="h-4 w-4 text-[#FF8A54]" />
                    Producción
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="border-white/20 bg-white/8 text-white hover:bg-white/15 hover:text-white"
                >
                  <Link href={`/dashboard/projects/${firstProject.id}/review`}>
                    <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                    Revisión
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="border-white/20 bg-white/8 text-white hover:bg-white/15 hover:text-white"
                >
                  <Link href={`/dashboard/projects/${firstProject.id}/export`}>
                    <Send className="h-4 w-4 text-[#34D399]" />
                    Exportar
                  </Link>
                </Button>
              </>
            )}
            <Button asChild size="sm">
              <Link href="/dashboard/projects">
                Proyectos
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Row 1: Economic & Time KPIs (FR-019, AC-10) */}
      <div className="space-y-2.5">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2D3748]">
          <span className="inline-block h-3 w-1 rounded-full bg-[#FF6B2B]" />
          Economía, Tiempos y Entregas (FR-019 / AC-10)
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Costo Total IA Acumulado
              </CardTitle>
              <Coins className="h-4 w-4 text-[#FF6B2B]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#D9561E]">
                ${metrics.totalCostUsd.toFixed(4)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                USD en {metrics.totalGenerationTasks} tareas ejecutadas
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Costo Promedio Unitario
              </CardTitle>
              <BarChart3 className="h-4 w-4 text-[#132238]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#132238]">
                ${metrics.avgCostPerEpisodeUsd.toFixed(4)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                por episodio ·{" "}
                <span className="font-mono font-semibold text-[#132238]">
                  ${metrics.avgCostPerSceneUsd.toFixed(4)}
                </span>{" "}
                / escena
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Tiempo Promedio IA
              </CardTitle>
              <Clock className="h-4 w-4 text-[#2D3748]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#132238]">
                {metrics.avgExecutionLatencySec !== null
                  ? `${metrics.avgExecutionLatencySec.toFixed(1)}s`
                  : "—"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                latencia promedio por tarea de generación
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Episodios Exportados
              </CardTitle>
              <Send className="h-4 w-4 text-[#1E9E6A]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#1E9E6A]">
                {metrics.exportedEpisodes} / {metrics.totalEpisodes}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {metrics.readyToExportEpisodes} listos ·{" "}
                {metrics.approvedExports} masters aprobados
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Row 2: Quality & Rework KPIs (Sección 2 del PRD) */}
      <div className="space-y-2.5">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2D3748]">
          <span className="inline-block h-3 w-1 rounded-full bg-[#1E9E6A]" />
          Calidad, Retrabajo y Reutilización del Piloto (Sección 2 del PRD)
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Aprobación en 1ª Revisión
              </CardTitle>
              <ShieldCheck className="h-4 w-4 text-[#1E9E6A]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#132238]">
                {metrics.firstPassApprovalRatePct !== null
                  ? `${metrics.firstPassApprovalRatePct.toFixed(0)}%`
                  : "—"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {metrics.firstPassApprovedScenesCount} de{" "}
                {metrics.approvedScenes} escenas aprobadas sin cambios
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Iteraciones Prom. / Escena
              </CardTitle>
              <Repeat2 className="h-4 w-4 text-[#FF6B2B]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#132238]">
                {metrics.totalScenes > 0
                  ? metrics.avgIterationsPerScene.toFixed(2)
                  : "—"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {metrics.totalGenerationTasks} intentos en {metrics.totalScenes}{" "}
                escenas
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Reutilización de Activos
              </CardTitle>
              <Layers className="h-4 w-4 text-[#132238]" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-bold text-[#132238]">
                {metrics.assetReuseRatePct !== null
                  ? `${metrics.assetReuseRatePct.toFixed(0)}%`
                  : "—"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {metrics.scenesWithApprovedAssetCount}/{metrics.totalScenes}{" "}
                escenas con activos APPROVED ({metrics.approvedAssets} disp.)
              </p>
            </CardContent>
          </Card>

          <Card
            className={
              metrics.openCriticalDefects > 0 ? "border-red-600/40" : undefined
            }
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold text-[#2D3748]">
                Defectos CRITICAL Abiertos
              </CardTitle>
              <AlertOctagon
                className={`h-4 w-4 ${
                  metrics.openCriticalDefects > 0
                    ? "text-red-600"
                    : "text-[#1E9E6A]"
                }`}
              />
            </CardHeader>
            <CardContent>
              <p
                className={`font-mono text-2xl font-bold ${
                  metrics.openCriticalDefects > 0
                    ? "text-red-700"
                    : "text-[#1E9E6A]"
                }`}
              >
                {metrics.openCriticalDefects}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {metrics.totalProjects} proyectos ({metrics.activeProjects}{" "}
                activos · {metrics.draftProjects} borrador)
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Provider / Model Breakdown Table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Cpu className="h-4 w-4 text-[#FF6B2B]" />
              Desglose por Proveedor y Modelo IA
            </CardTitle>
            <CardDescription>
              Comparativa de ejecuciones, tasa de éxito/fallo, latencia media y
              costo acumulado por adaptador (FR-015 / FR-019).
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/production">Ver Cola</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {metrics.providerBreakdown.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-[#F7F4EE]/60 py-10 text-center text-xs text-muted-foreground">
              Aún no hay tareas ejecutadas en el motor de IA. Lanza generaciones
              desde cualquier escena para ver métricas comparativas aquí.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="pb-3 pr-4 font-semibold">Proveedor</th>
                    <th className="pb-3 pr-4 font-semibold">Modelo</th>
                    <th className="pb-3 pr-4 font-semibold">Tareas</th>
                    <th className="pb-3 pr-4 font-semibold">Completadas / Fallidas</th>
                    <th className="pb-3 pr-4 font-semibold">Éxito</th>
                    <th className="pb-3 pr-4 font-semibold">Latencia prom.</th>
                    <th className="pb-3 font-semibold">Costo USD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {metrics.providerBreakdown.map((row) => (
                    <tr key={`${row.provider}-${row.model}`} className="align-middle">
                      <td className="py-3 pr-4 font-mono text-xs font-semibold text-[#132238]">
                        {row.provider}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-muted-foreground">
                        {row.model}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs font-semibold">
                        {row.totalTasks}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs">
                        <span className="font-semibold text-[#126B47]">
                          {row.completedTasks} OK
                        </span>{" "}
                        /{" "}
                        <span className="font-semibold text-red-700">
                          {row.failedTasks} ERR
                        </span>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge
                          variant={
                            row.successRatePct >= 80
                              ? "success"
                              : row.successRatePct >= 50
                                ? "warning"
                                : "destructive"
                          }
                          className="font-mono text-[10px]"
                        >
                          {row.successRatePct.toFixed(0)}%
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-muted-foreground">
                        {row.avgLatencySec !== null
                          ? `${row.avgLatencySec.toFixed(1)}s`
                          : "—"}
                      </td>
                      <td className="py-3 font-mono text-xs font-bold text-[#D9561E]">
                        ${row.totalCostUsd.toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bottom Split: Export-Ready Episodes + Recent Audit Logs */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Send className="h-4 w-4 text-[#1E9E6A]" />
                Episodios Listos / Exportados
              </CardTitle>
              <CardDescription>
                Episodios que aprobaron las 4 Puertas de Calidad (FR-022).
              </CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/export">Exportación</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {metrics.exportReadyEpisodesList.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-[#F7F4EE]/60 py-10 text-center text-xs text-muted-foreground">
                Aún no hay episodios en estado{" "}
                <code className="font-mono font-semibold text-[#132238]">APPROVED</code> o{" "}
                <code className="font-mono font-semibold text-[#132238]">EXPORTED</code>. Completa la
                revisión de escenas para desbloquear la exportación.
              </div>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {metrics.exportReadyEpisodesList.map((ep) => (
                  <div
                    key={ep.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          EP #{ep.number}
                        </Badge>
                        <Badge
                          variant={
                            ep.status === "EXPORTED" ? "success" : "default"
                          }
                          className="font-mono text-[10px]"
                        >
                          {ep.status}
                        </Badge>
                      </div>
                      <p className="mt-1 truncate font-semibold text-[#132238]">
                        {ep.title}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {ep.projectTitle}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/dashboard/projects/${ep.projectId}/export`}>
                        Abrir
                      </Link>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-[#FF6B2B]" />
                Bitácora de Auditoría Inmutable
              </CardTitle>
              <CardDescription>
                Últimos eventos trazables en{" "}
                <code className="font-mono">audit_logs</code> (Fases 1–5).
              </CardDescription>
            </div>
            <Badge variant="success" className="font-mono">
              RLS: ACTIVE
            </Badge>
          </CardHeader>
          <CardContent>
            {metrics.recentAuditLogs.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-[#F7F4EE]/60 py-10 text-center">
                <Sparkles className="mb-2 h-6 w-6 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  Aún no hay eventos registrados en este workspace.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {metrics.recentAuditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-col justify-between gap-2 px-4 py-2.5 text-xs sm:flex-row sm:items-center"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="secondary"
                        className="font-mono text-[10px]"
                      >
                        {log.action}
                      </Badge>
                      <span className="text-muted-foreground">
                        {log.entity_type}
                      </span>
                      <span className="text-[#132238]">
                        por {log.actor_name}
                      </span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-[#2D3748]">
                        {log.entity_id.slice(0, 8)}…
                      </code>
                    </div>
                    <time className="font-mono text-[11px] text-muted-foreground">
                      {new Date(log.created_at).toLocaleString("es-MX", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </time>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
