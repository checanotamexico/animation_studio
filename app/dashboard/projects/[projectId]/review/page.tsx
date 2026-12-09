import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Box, ChevronRight, Film, Sparkles } from "lucide-react";
import { ReviewInboxClient } from "@/components/review/review-inbox-client";
import { Button } from "@/components/ui/button";
import {
  AuthorizationError,
  canApproveContent,
  canMakeReviewDecisions,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { loadReviewInboxData } from "@/lib/review/queries";

export const dynamic = "force-dynamic";

export default async function ProjectReviewInboxPage({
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
  const data = await loadReviewInboxData(supabase, workspaceId, project.id);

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
          <span className="text-indigo-300">Revisión QA</span>
        </div>

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Centro de Revisión · {project.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Escenas pendientes de aprobación, activos en revisión y defectos
              críticos bloqueantes (FR-020, FR-021, FR-022).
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
              <Link href={`/dashboard/projects/${project.id}/production`}>
                <Sparkles className="h-4 w-4" />
                Producción
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <ReviewInboxClient
        data={data}
        canApprove={canApproveContent(role)}
        canRequestChanges={canMakeReviewDecisions(role)}
      />
    </div>
  );
}
