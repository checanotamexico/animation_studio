import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Box, ChevronRight, Film } from "lucide-react";
import { ProductionMonitorClient } from "@/components/production/production-monitor-client";
import { Button } from "@/components/ui/button";
import {
  AuthorizationError,
  canManageAssets,
  canRunGeneration,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { loadProductionDashboardData } from "@/lib/production/queries";

export const dynamic = "force-dynamic";

export default async function ProjectProductionPage({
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

  const { supabase, project, workspaceId, role } = access;
  const data = await loadProductionDashboardData(
    supabase,
    workspaceId,
    project.id,
  );

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Link href="/dashboard/projects" className="hover:text-foreground">
            Proyectos
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-foreground">{project.title}</span>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-indigo-300">Producción IA</span>
        </div>

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Cola de Producción · {project.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Generaciones asíncronas de escenas, seguimiento de costos,
              reintentos sin sobrescritura (FR-017) y promoción a Biblioteca de
              Activos.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href={`/dashboard/projects/${project.id}/episodes`}>
                <Film className="h-4 w-4" />
                Episodios
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/dashboard/projects/${project.id}/assets`}>
                <Box className="h-4 w-4" />
                Activos
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/production">Cola global</Link>
            </Button>
          </div>
        </div>
      </div>

      <ProductionMonitorClient
        workspaceId={workspaceId}
        activeProjectId={project.id}
        projects={data.projects}
        tasks={data.tasks}
        templates={data.templates}
        providers={data.providers}
        canGenerate={canRunGeneration(role)}
        canManageAssets={canManageAssets(role)}
      />
    </div>
  );
}
