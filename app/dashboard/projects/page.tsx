import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Box,
  CalendarDays,
  CheckCircle2,
  Clapperboard,
  Film,
  Lock,
  Send,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { CreateProjectDialog } from "@/components/projects/create-project-dialog";
import { DuplicateProjectButton } from "@/components/projects/duplicate-project-button";
import { EditProjectDialog } from "@/components/projects/edit-project-dialog";
import { ProjectStatusSelect } from "@/components/projects/project-status-select";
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
} from "@/lib/auth/permissions";
import { PROJECT_STATUS_LABELS } from "@/lib/domain/lifecycle";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import { createClient } from "@/lib/supabase/server";
import type { ProjectStatus } from "@/types/database";

export const dynamic = "force-dynamic";

function statusBadgeVariant(status: ProjectStatus) {
  switch (status) {
    case "ACTIVE":
      return "success" as const;
    case "PAUSED":
      return "warning" as const;
    case "CLOSED":
      return "outline" as const;
    case "ARCHIVED":
      return "destructive" as const;
    default:
      return "secondary" as const;
  }
}

export default async function ProjectsPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const isAdmin = canManageProjects(context.role);
  const supabase = await createClient();

  const [projectsResult, auditResult] = await Promise.all([
    supabase
      .from("projects")
      .select("*")
      .eq("workspace_id", context.activeWorkspace.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("audit_logs")
      .select("id, action, entity_id, metadata, created_at, user_id")
      .eq("workspace_id", context.activeWorkspace.id)
      .eq("entity_type", "project")
      .order("created_at", { ascending: false })
      .limit(8),
  ]);

  const projects = projectsResult.data ?? [];
  const projectAudits = auditResult.data ?? [];
  const auditProfiles = await loadProfiles(
    supabase,
    projectAudits.map((a) => a.user_id),
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Proyectos</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Gestiona las producciones de{" "}
            <span className="font-medium text-foreground">
              {context.activeWorkspace.name}
            </span>
            . Cada creación o cambio de estado se audita automáticamente.
          </p>
        </div>

        <CreateProjectDialog
          workspaceId={context.activeWorkspace.id}
          disabled={!isAdmin}
        />
      </div>

      {!isAdmin && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            Tu rol actual es <code className="font-mono">{context.role}</code>.
            Solo los usuarios con rol{" "}
            <code className="font-mono">PRODUCER_ADMIN</code> pueden crear
            proyectos o cambiar su estado (validado en Server Actions y RLS).
          </div>
        </div>
      )}

      {/* Projects Table / List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Catálogo de Proyectos ({projects.length})
          </CardTitle>
          <CardDescription>
            Ciclo de vida: Borrador → Activo ⇄ En pausa → Cerrado → Archivado.
            Solo se ofrecen las transiciones válidas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-14 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Clapperboard className="h-6 w-6" />
              </div>
              <p className="text-sm font-medium">
                Todavía no hay proyectos en este workspace
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Crea tu primer proyecto para validar la escritura protegida por
                RBAC, RLS y el registro automático en audit_logs.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="pb-3 pr-4 font-medium">Proyecto</th>
                    <th className="pb-3 pr-4 font-medium">Formato</th>
                    <th className="pb-3 pr-4 font-medium">Estilo</th>
                    <th className="pb-3 pr-4 font-medium">Estado actual</th>
                    <th className="pb-3 pr-4 font-medium">Cambiar estado</th>
                    <th className="pb-3 pr-4 font-medium">Preproducción</th>
                    <th className="pb-3 font-medium">Creado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {projects.map((project) => (
                    <tr key={project.id} className="align-middle">
                      <td className="py-4 pr-4">
                        <p className="font-medium text-foreground">
                          {project.title}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {project.id.slice(0, 8)}…
                        </p>
                      </td>
                      <td className="py-4 pr-4 text-muted-foreground">
                        {project.format}
                      </td>
                      <td className="py-4 pr-4 text-muted-foreground">
                        {project.style}
                      </td>
                      <td className="py-4 pr-4">
                        <Badge
                          variant={statusBadgeVariant(project.status)}
                          className="text-[11px]"
                        >
                          {PROJECT_STATUS_LABELS[project.status]}
                        </Badge>
                      </td>
                      <td className="py-4 pr-4">
                        {isAdmin ? (
                          <ProjectStatusSelect
                            projectId={project.id}
                            workspaceId={context.activeWorkspace.id}
                            currentStatus={project.status}
                            disabled={!isAdmin}
                          />
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Lock className="h-3.5 w-3.5" />
                            Solo lectura
                          </span>
                        )}
                      </td>
                      <td className="py-4 pr-4">
                        <div className="flex flex-wrap items-center gap-2">
                          {isAdmin && project.status !== "ARCHIVED" && (
                            <EditProjectDialog
                              project={{
                                id: project.id,
                                workspaceId: context.activeWorkspace.id,
                                title: project.title,
                                format: project.format,
                                style: project.style,
                                creativeBible:
                                  project.creative_bible &&
                                  typeof project.creative_bible === "object" &&
                                  !Array.isArray(project.creative_bible)
                                    ? project.creative_bible
                                    : {},
                              }}
                            />
                          )}
                          {isAdmin && (
                            <DuplicateProjectButton
                              workspaceId={context.activeWorkspace.id}
                              projectId={project.id}
                              projectTitle={project.title}
                            />
                          )}
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/dashboard/projects/${project.id}/team`}>
                              <Users className="h-3.5 w-3.5" />
                              Equipo
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/dashboard/projects/${project.id}/calendar`}>
                              <CalendarDays className="h-3.5 w-3.5" />
                              Calendario
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link
                              href={`/dashboard/projects/${project.id}/episodes`}
                            >
                              <Film className="h-3.5 w-3.5" />
                              Episodios
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link
                              href={`/dashboard/projects/${project.id}/assets`}
                            >
                              <Box className="h-3.5 w-3.5" />
                              Activos
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link
                              href={`/dashboard/projects/${project.id}/production`}
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              Producción
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link
                              href={`/dashboard/projects/${project.id}/review`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Revisión
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link
                              href={`/dashboard/projects/${project.id}/export`}
                            >
                              <Send className="h-3.5 w-3.5" />
                              Exportar
                            </Link>
                          </Button>
                        </div>
                      </td>
                      <td className="py-4 font-mono text-xs text-muted-foreground">
                        {new Date(project.created_at).toLocaleDateString(
                          "es-MX",
                          {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          },
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Project Audit Log Verification */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Auditoría de Proyectos (
            <code className="font-mono text-sm">audit_logs</code>)
          </CardTitle>
          <CardDescription>
            Verificación en vivo de las últimas operaciones sobre proyectos.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {projectAudits.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Crea un proyecto o cambia su estado para ver aquí los eventos
              auditados.
            </p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {projectAudits.map((entry) => {
                const meta =
                  entry.metadata &&
                  typeof entry.metadata === "object" &&
                  !Array.isArray(entry.metadata)
                    ? entry.metadata
                    : {};
                const title =
                  typeof meta.title === "string" ? meta.title : "Proyecto";
                const prevStatus =
                  typeof meta.previous_status === "string"
                    ? meta.previous_status
                    : null;
                const nextStatus =
                  typeof meta.new_status === "string" ? meta.new_status : null;

                return (
                  <div
                    key={entry.id}
                    className="flex flex-col justify-between gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="secondary"
                        className="font-mono text-[11px]"
                      >
                        {entry.action}
                      </Badge>
                      <span className="font-medium text-foreground">
                        {title}
                      </span>
                      {prevStatus && nextStatus && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {prevStatus} → {nextStatus}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        por {displayNameFor(auditProfiles, entry.user_id)}
                      </span>
                    </div>
                    <time className="font-mono text-xs text-muted-foreground">
                      {new Date(entry.created_at).toLocaleString("es-MX", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </time>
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
