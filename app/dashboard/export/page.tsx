import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, FolderKanban } from "lucide-react";
import { ExportCenterClient } from "@/components/export/export-center-client";
import { Button } from "@/components/ui/button";
import {
  canApproveContent,
  canManageExports,
  getActiveWorkspaceContext,
} from "@/lib/auth/permissions";
import { loadExportCenterData } from "@/lib/export/queries";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
// El ensamble con FFmpeg corre en after() dentro de la misma función.
export const maxDuration = 300;

export default async function WorkspaceExportCenterPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();
  const data = await loadExportCenterData(supabase, context.activeWorkspace.id);

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-indigo-300">
            Ensamble y Entrega Master · Fase 5
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Centro de Exportación · {context.activeWorkspace.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Ensambla el master de los episodios aprobados con FFmpeg (o registra
            uno terminado en Clipchamp), valídalo con ffprobe, apruébalo y
            descárgalo con trazabilidad completa (FR-023, FR-028, AC-09).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline">
            <Link href="/dashboard/review">
              <CheckCircle2 className="h-4 w-4" />
              Revisión QA
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/projects">
              <FolderKanban className="h-4 w-4" />
              Proyectos
            </Link>
          </Button>
        </div>
      </div>

      <ExportCenterClient
        data={data}
        canExport={canManageExports(context.role)}
        canApproveMaster={canApproveContent(context.role)}
      />
    </div>
  );
}
