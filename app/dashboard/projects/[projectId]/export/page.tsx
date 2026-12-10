import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CheckCircle2, ChevronRight, Film, Sparkles } from "lucide-react";
import { ExportCenterClient } from "@/components/export/export-center-client";
import { Button } from "@/components/ui/button";
import {
  AuthorizationError,
  canApproveContent,
  canManageExports,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { loadExportCenterData } from "@/lib/export/queries";

export const dynamic = "force-dynamic";
// El ensamble con FFmpeg corre en after() dentro de la misma función.
export const maxDuration = 300;

export default async function ProjectExportCenterPage({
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
  const data = await loadExportCenterData(supabase, workspaceId, project.id);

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
          <span className="text-indigo-300">Exportación</span>
        </div>

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Exportación y Ensamble · {project.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Ensambla episodios aprobados, valida cumplimiento de derechos y
              descarga paquetes de trazabilidad completos (AC-09).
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
              <Link href={`/dashboard/projects/${project.id}/production`}>
                <Sparkles className="h-4 w-4" />
                Producción
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/dashboard/projects/${project.id}/review`}>
                <CheckCircle2 className="h-4 w-4" />
                Revisión
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <ExportCenterClient
        data={data}
        canExport={canManageExports(role)}
        canApproveMaster={canApproveContent(role)}
      />
    </div>
  );
}
