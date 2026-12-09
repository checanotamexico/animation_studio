import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  ArrowRight,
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
      .select("id, status")
      .eq("workspace_id", context.activeWorkspace.id),
    supabase
      .from("audit_logs")
      .select("id, action, entity_type, entity_id, metadata, created_at")
      .eq("workspace_id", context.activeWorkspace.id)
      .order("created_at", { ascending: false })
      .limit(6),
  ]);

  const projects = projectsResult.data ?? [];
  const auditLogs = auditResult.data ?? [];

  const activeCount = projects.filter((p) => p.status === "ACTIVE").length;
  const draftCount = projects.filter((p) => p.status === "DRAFT").length;
  const isAdmin = canManageProjects(context.role);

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
            Cimientos de Fase 1 activos: aislamiento RLS, control RBAC y
            auditoría inmutable.
          </p>
        </div>
        <Button asChild>
          <Link href="/dashboard/projects">
            Gestionar proyectos
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total de Proyectos
            </CardTitle>
            <FolderKanban className="h-4 w-4 text-indigo-400" />
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{projects.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {activeCount} activos · {draftCount} en borrador
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Rol &amp; Permisos (RBAC)
            </CardTitle>
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </CardHeader>
          <CardContent>
            <p className="text-lg font-semibold">{ROLE_LABELS[context.role]}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAdmin
                ? "Puede crear, actualizar y archivar proyectos"
                : "Acceso de lectura a proyectos (solo PRODUCER_ADMIN edita)"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Eventos de Auditoría
            </CardTitle>
            <Activity className="h-4 w-4 text-amber-400" />
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{auditLogs.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Últimos eventos registrados en <code className="font-mono">audit_logs</code>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Audit Log Preview */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">
              Actividad reciente de auditoría
            </CardTitle>
            <CardDescription>
              Registro automático de creación de workspaces, proyectos y cambios
              de estado.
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
