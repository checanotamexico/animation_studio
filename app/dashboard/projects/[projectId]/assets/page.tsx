import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRight, Film, ShieldAlert } from "lucide-react";
import {
  AssetsLibraryClient,
  type AssetGroupSummary,
} from "@/components/assets/assets-library-client";
import { CreateCharacterDialog } from "@/components/assets/create-character-dialog";
import { UploadAssetDialog } from "@/components/assets/upload-asset-dialog";
import { Button } from "@/components/ui/button";
import {
  AuthorizationError,
  canApproveContent,
  canManageAssets,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import type { Tables } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function ProjectAssetsLibraryPage({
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

  const { supabase, project, role } = access;
  const canEdit = canManageAssets(role);

  const [charactersRes, assetsRes] = await Promise.all([
    supabase
      .from("characters")
      .select("*")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("assets")
      .select("*")
      .eq("project_id", project.id)
      .order("version_number", { ascending: false }),
  ]);

  const characters = charactersRes.data ?? [];
  const { data: versionRows } = characters.length
    ? await supabase
        .from("character_versions")
        .select("*")
        .eq("project_id", project.id)
        .order("version_number", { ascending: false })
    : { data: [] as Tables<"character_versions">[] };
  const characterVersions: Record<string, Tables<"character_versions">[]> = {};
  for (const v of versionRows ?? []) {
    (characterVersions[v.character_id] ??= []).push(v);
  }
  const allAssets = assetsRes.data ?? [];

  const charNameMap = new Map(characters.map((c) => [c.id, c.name]));
  const characterAssetCounts: Record<string, number> = {};
  const groupedMap = new Map<string, Tables<"assets">[]>();

  for (const asset of allAssets) {
    if (asset.character_id) {
      characterAssetCounts[asset.character_id] =
        (characterAssetCounts[asset.character_id] ?? 0) + 1;
    }
    const list = groupedMap.get(asset.asset_group_id) ?? [];
    list.push(asset);
    groupedMap.set(asset.asset_group_id, list);
  }

  // Generar URLs firmadas temporales para las previsualizaciones de última versión
  const assetGroups: AssetGroupSummary[] = await Promise.all(
    Array.from(groupedMap.entries()).map(async ([groupId, versions]) => {
      const sorted = [...versions].sort(
        (a, b) => b.version_number - a.version_number,
      );
      const latest = sorted[0];
      const approvedVersion = sorted.find((v) => v.status === "APPROVED");

      let signedUrl: string | null = null;
      const { data: signedData } = await supabase.storage
        .from(STUDIO_ASSETS_BUCKET)
        .createSignedUrl(latest.uri, 3600);
      if (signedData?.signedUrl) {
        signedUrl = signedData.signedUrl;
      }

      return {
        assetGroupId: groupId,
        name: latest.name,
        type: latest.type,
        characterId: latest.character_id,
        characterName: latest.character_id
          ? (charNameMap.get(latest.character_id) ?? null)
          : null,
        latestVersion: latest,
        latestSignedUrl: signedUrl,
        approvedVersionNumber: approvedVersion?.version_number ?? null,
        versionCount: sorted.length,
      };
    }),
  );

  // Ordenar grupos por última actualización descendente
  assetGroups.sort(
    (a, b) =>
      new Date(b.latestVersion.updated_at).getTime() -
      new Date(a.latestVersion.updated_at).getTime(),
  );

  return (
    <div className="space-y-8">
      {/* Breadcrumb & Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Link href="/dashboard/projects" className="hover:text-foreground">
            Proyectos
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-foreground">{project.title}</span>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-indigo-300">Activos y Personajes</span>
        </div>

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Biblioteca de Personajes y Activos · {project.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Gestiona fichas con rasgos bloqueados (FR-009), repositorio en{" "}
              <code className="font-mono">studio-assets</code> con licencia
              obligatoria (FR-013) y aprobación inmutable (FR-011).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href={`/dashboard/projects/${project.id}/episodes`}>
                <Film className="h-4 w-4" />
                Episodios
              </Link>
            </Button>
            <CreateCharacterDialog projectId={project.id} disabled={!canEdit} />
            <UploadAssetDialog
              projectId={project.id}
              characters={characters.map((c) => ({ id: c.id, name: c.name }))}
              disabled={!canEdit}
            />
          </div>
        </div>
      </div>

      {!canEdit && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            Tu rol actual es <code className="font-mono">{role}</code> (solo
            lectura en la biblioteca). Para crear personajes o subir activos se
            requiere <code className="font-mono">CHARACTER_DESIGNER</code>,{" "}
            <code className="font-mono">ANIMATOR_3D</code>,{" "}
            <code className="font-mono">EDITOR</code>,{" "}
            <code className="font-mono">CREATIVE_DIRECTOR</code> o{" "}
            <code className="font-mono">PRODUCER_ADMIN</code>.
          </div>
        </div>
      )}

      <AssetsLibraryClient
        projectId={project.id}
        characters={characters}
        assetGroups={assetGroups}
        characterAssetCounts={characterAssetCounts}
        characterVersions={characterVersions}
        canEdit={canEdit}
        canApprove={canApproveContent(role)}
      />
    </div>
  );
}
