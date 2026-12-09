import Link from "next/link";
import { redirect } from "next/navigation";
import { FileCode2, FolderKanban } from "lucide-react";
import { ProductionMonitorClient } from "@/components/production/production-monitor-client";
import { Button } from "@/components/ui/button";
import {
  canManageAssets,
  canRunGeneration,
  getActiveWorkspaceContext,
} from "@/lib/auth/permissions";
import { loadProductionDashboardData } from "@/lib/production/queries";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceProductionPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();
  const data = await loadProductionDashboardData(
    supabase,
    context.activeWorkspace.id,
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-indigo-300">
            Motor Asíncrono IA · Fase 3
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Producción · {context.activeWorkspace.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Monitor global de la cola de generación, costos por proveedor
            (FR-019), reintentos trazables (FR-017) y plantillas de prompts
            (FR-014).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline">
            <Link href="/dashboard/production/templates">
              <FileCode2 className="h-4 w-4" />
              Plantillas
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

      <ProductionMonitorClient
        workspaceId={context.activeWorkspace.id}
        projects={data.projects}
        tasks={data.tasks}
        templates={data.templates}
        providers={data.providers}
        canGenerate={canRunGeneration(context.role)}
        canManageAssets={canManageAssets(context.role)}
      />
    </div>
  );
}
