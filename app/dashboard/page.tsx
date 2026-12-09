import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  ArrowRight,
  Box,
  CheckCircle2,
  Film,
  FolderKanban,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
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
  canApproveContent,
  canManageProjects,
  getActiveWorkspaceContext,
  ROLE_LABELS,
} from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardOverviewPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();

  const [projectsResult, auditResult] = await Promise.all([
    supabase
      .from("projects")
      .select("id, title, status")
      .eq("workspace_id", context.activeWorkspace.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("audit_logs")
      .select("id, action, entity_type, entity_id, metadata, created_at")
      .eq("workspace_id", context.activeWorkspace.id)
      .order("created_at", { ascending: false })
      .limit(8),
  ]);

  const projects = projectsResult.data ?? [];
  const auditLogs = auditResult.data ?? [];
  const projectIds = projects.map((p) => p.id);

  let episodesCount = 0;
  let approvedAssetsCount = 0;
  let totalAssetsCount = 0;

  if (projectIds.length > 0) {
    const [episodesRes, assetsRes] = await Promise.all([
      supabase
        .from("episodes")
        .select("id", { count: "exact", head: true })
        .in("project_id", projectIds),
      supabase
        .from("assets")
        .select("id, status")
        .in("project_id", projectIds),
    ]);

    episodesCount = episodesRes.count ?? 0;
    const assetsList = assetsRes.data ?? [];
    totalAssetsCount = assetsList.length;
    approvedAssetsCount = assetsList.filter((a) => a.status === "APPROVED").length;
  }

  const activeCount = projects.filter((p) => p.status === "ACTIVE").length;
  const draftCount = projects.filter((p) => p.status === "DRAFT").length;
  const isAdmin = canManageProjects(context.role);
  const canApprove = canApproveContent(context.role);
  const firstProject = projects[0] ?? null;

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-indigo-300">
            Workspace · {context.activeWorkspace.plan}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            {context.activeWorkspace.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Fase 4 activa: preproducción, biblioteca inmutable (FR-011), motor
            asíncrono de generación IA, Centro de Revisión y Puertas de Calidad
            (FR-022).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {firstProject && (
            <>
              <Button asChild variant="outline">
                <Link href={`/dashboard/projects/${firstProject.id}/episodes`}>
                  <Film className="h-4 w-4" />
                  Episodios
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={`/dashboard/projects/${firstProject.id}/assets`}>
                  <Box className="h-4 w-4" />
                  Activos
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={`/dashboard/projects/${firstProject.id}/production`}>
                  <Sparkles className="h-4 w-4" />
                  Producción IA
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={`/dashboard/projects/${firstProject.id}/review`}>
                  <CheckCircle2 className="h-4 w-4" />
                  Revisión QA
                </Link>
              </Button>
            </>
          )}
          <Button asChild>
            <Link href="/dashboard/projects">
              Gestionar proyectos
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Proyectos
            </CardTitle>
            <FolderKanban className="h-4 w-4 text-indigo-400" />
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{projects.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {activeCount} activos · {draftCount} borrador
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Episodios
            </CardTitle>
            <Film className="h-4 w-4 text-sky-400" />
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{episodesCount}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Con brief creativo, guion y escenas
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Activos Aprobados
            </CardTitle>
            <Box className="h-4 w-4 text-emerald-400" />
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{approvedAssetsCount}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              de {totalAssetsCount} versiones en <code className="font-mono">studio-assets</code>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Rol &amp; Permisos
            </CardTitle>
            <ShieldCheck className="h-4 w-4 text-amber-400" />
          </CardHeader>
          <CardContent>
            <p className="text-lg font-semibold">{ROLE_LABELS[context.role]}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAdmin
                ? "Control total + aprobaciones FR-011"
                : canApprove
                  ? "Puede aprobar guiones y activos"
                  : "Permisos según rol de producción"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Audit Log Preview */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4 text-indigo-400" />
              Actividad reciente de auditoría
            </CardTitle>
            <CardDescription>
              Trazabilidad inmutable de proyectos, episodios, guiones, escenas,
              activos y aprobaciones.
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono">
            RLS: ACTIVE
          </Badge>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-10 text-center">
              <Sparkles className="mb-2 h-6 w-6 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                Aún no hay eventos registrados en este workspace.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-col justify-between gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      {log.action}
                    </Badge>
                    <span className="text-muted-foreground">
                      {log.entity_type}
                    </span>
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {log.entity_id.slice(0, 8)}…
                    </code>
                  </div>
                  <time className="text-xs font-mono text-muted-foreground">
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
  );
}
