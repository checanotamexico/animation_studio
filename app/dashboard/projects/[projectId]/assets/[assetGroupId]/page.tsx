import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import {
  AssetDetailClient,
  type AssetVersionView,
} from "@/components/assets/asset-detail-client";
import {
  AuthorizationError,
  canApproveContent,
  canMakeReviewDecisions,
  canManageAssets,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";

export const dynamic = "force-dynamic";

export default async function AssetDetailPage({
  params,
}: {
  params: Promise<{ projectId: string; assetGroupId: string }>;
}) {
  const { projectId, assetGroupId } = await params;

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

  const { data: versionRows } = await supabase
    .from("assets")
    .select("*")
    .eq("project_id", project.id)
    .eq("asset_group_id", assetGroupId)
    .order("version_number", { ascending: false });

  if (!versionRows || versionRows.length === 0) {
    notFound();
  }

  const primary = versionRows[0];
  let characterName: string | null = null;
  if (primary.character_id) {
    const { data: charRow } = await supabase
      .from("characters")
      .select("name")
      .eq("id", primary.character_id)
      .maybeSingle();
    characterName = charRow?.name ?? null;
  }

  // Resolver en qué escenas se usa cada versión exacta del activo
  const assetIds = versionRows.map((v) => v.id);
  const { data: linksRows } = await supabase
    .from("scene_asset_links")
    .select("asset_id, scene_id")
    .in("asset_id", assetIds);

  const sceneIds = Array.from(new Set((linksRows ?? []).map((l) => l.scene_id)));
  const sceneMetaMap = new Map<
    string,
    {
      sceneId: string;
      sceneOrder: number;
      episodeId: string;
      episodeNumber: number;
      episodeTitle: string;
    }
  >();

  if (sceneIds.length > 0) {
    const { data: scenesData } = await supabase
      .from("scenes")
      .select("id, order_index, episode_id")
      .in("id", sceneIds);

    const episodeIds = Array.from(
      new Set((scenesData ?? []).map((s) => s.episode_id)),
    );
    const { data: episodesData } = await supabase
      .from("episodes")
      .select("id, number, title")
      .in("id", episodeIds);

    const epMap = new Map((episodesData ?? []).map((e) => [e.id, e]));
    for (const sc of scenesData ?? []) {
      const ep = epMap.get(sc.episode_id);
      if (ep) {
        sceneMetaMap.set(sc.id, {
          sceneId: sc.id,
          sceneOrder: sc.order_index,
          episodeId: ep.id,
          episodeNumber: ep.number,
          episodeTitle: ep.title,
        });
      }
    }
  }

  const versions: AssetVersionView[] = await Promise.all(
    versionRows.map(async (asset) => {
      const { data: signedData } = await supabase.storage
        .from(STUDIO_ASSETS_BUCKET)
        .createSignedUrl(asset.uri, 3600);

      const linkedScenes = (linksRows ?? [])
        .filter((l) => l.asset_id === asset.id)
        .map((l) => sceneMetaMap.get(l.scene_id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      return {
        asset,
        signedUrl: signedData?.signedUrl ?? null,
        linkedScenes,
      };
    }),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/dashboard/projects" className="hover:text-foreground">
          Proyectos
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link
          href={`/dashboard/projects/${project.id}/assets`}
          className="hover:text-foreground"
        >
          {project.title} · Activos
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-indigo-300">{primary.name}</span>
      </div>

      <AssetDetailClient
        projectId={project.id}
        assetGroupId={assetGroupId}
        characterName={characterName}
        versions={versions}
        canEdit={canManageAssets(role)}
        canApprove={canApproveContent(role)}
        canRequestChanges={canMakeReviewDecisions(role)}
      />
    </div>
  );
}
