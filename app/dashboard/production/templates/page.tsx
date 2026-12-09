import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Sparkles } from "lucide-react";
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

export default async function PromptTemplatesPage() {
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
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Link href="/dashboard/production" className="hover:text-foreground">
            Producción
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-indigo-300">Plantillas de Prompts</span>
        </div>

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Plantillas de Prompts (FR-014)
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Estandariza prompts con variables dinámicas para mantener
              consistencia visual y narrativa en{" "}
              <span className="text-foreground">
                {context.activeWorkspace.name}
              </span>
              .
            </p>
          </div>
          <Button asChild variant="outline">
            <Link href="/dashboard/production">
              <Sparkles className="h-4 w-4" />
              Ver cola de producción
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
        defaultTab="templates"
      />
    </div>
  );
}
