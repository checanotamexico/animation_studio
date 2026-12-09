import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { SceneReviewStationClient } from "@/components/review/scene-review-station-client";
import {
  AuthorizationError,
  canMakeReviewDecisions,
  canApproveContent,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { loadSceneReviewStationData } from "@/lib/review/queries";

export const dynamic = "force-dynamic";

export default async function SceneReviewStationPage({
  params,
}: {
  params: Promise<{ projectId: string; sceneId: string }>;
}) {
  const { projectId, sceneId } = await params;

  let access;
  try {
    access = await requireProjectAccess(projectId);
  } catch (err) {
    if (err instanceof AuthorizationError && err.code === "UNAUTHENTICATED") {
      redirect("/login");
    }
    notFound();
  }

  const { supabase, project, role } = access;
  const stationData = await loadSceneReviewStationData(
    supabase,
    project,
    sceneId,
  );

  if (!stationData) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/dashboard/projects" className="hover:text-foreground">
          Proyectos
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link
          href={`/dashboard/projects/${project.id}/review`}
          className="hover:text-foreground"
        >
          {project.title} · Revisión
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link
          href={`/dashboard/projects/${project.id}/episodes/${stationData.episode.id}`}
          className="hover:text-foreground"
        >
          EP #{stationData.episode.number}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-indigo-300">
          Escena #{stationData.scene.order_index}
        </span>
      </div>

      <SceneReviewStationClient
        data={stationData}
        canDecide={canApproveContent(role)}
        canReview={canMakeReviewDecisions(role)}
        canRecommend={role === "QA_REVIEWER"}
      />
    </div>
  );
}
