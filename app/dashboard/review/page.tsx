import Link from "next/link";
import { redirect } from "next/navigation";
import { FolderKanban, Sparkles } from "lucide-react";
import { ReviewInboxClient } from "@/components/review/review-inbox-client";
import { Button } from "@/components/ui/button";
import {
  canApproveContent,
  canMakeReviewDecisions,
  getActiveWorkspaceContext,
} from "@/lib/auth/permissions";
import { loadReviewInboxData } from "@/lib/review/queries";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceReviewInboxPage() {
  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();
  const data = await loadReviewInboxData(supabase, context.activeWorkspace.id);

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-indigo-300">
            Centro de Revisión y QA · Fase 4
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Bandeja de Revisión · {context.activeWorkspace.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Revisa salidas generadas, aprueba escenas, gestiona defectos
            críticos y valida las puertas de calidad (FR-020 a FR-022).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline">
            <Link href="/dashboard/production">
              <Sparkles className="h-4 w-4" />
              Producción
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

      <ReviewInboxClient
        data={data}
        canApprove={canApproveContent(context.role)}
        canRequestChanges={canMakeReviewDecisions(context.role)}
      />
    </div>
  );
}
