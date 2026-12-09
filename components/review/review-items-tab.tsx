"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Box, FileText, Loader2, ShieldCheck } from "lucide-react";
import { approveAssetVersionAction, requestAssetChangesAction } from "@/app/actions/assets";
import {
  approveScriptVersionAction,
  requestScriptChangesAction,
} from "@/app/actions/scripts";
import { RequestChangesButton } from "@/components/review/request-changes-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription } from "@/components/ui/card";
import { ASSET_TYPE_LABELS } from "@/lib/domain/metadata";
import type { ReviewInboxData } from "@/lib/review/queries";

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("es-MX", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

/**
 * Pestaña "Activos y guiones" de la Bandeja de Revisión (WP-2.5, FR-020):
 * aprobar (Producción/Dirección) o pedir cambios con comentario
 * (Producción/Dirección/QA) sin salir de la bandeja.
 */
export function ReviewItemsTab({
  data,
  canApprove,
  canRequestChanges,
}: {
  data: Pick<ReviewInboxData, "inReviewAssets" | "inReviewScripts">;
  canApprove: boolean;
  canRequestChanges: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  function approve(id: string, run: () => Promise<{ error?: string }>, label: string) {
    setFeedback(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await run();
      setPendingId(null);
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({ type: "success", message: `${label} aprobado.` });
        router.refresh();
      }
    });
  }

  function changesDone(label: string) {
    setFeedback({
      type: "success",
      message: `Cambios solicitados: ${label} vuelve a borrador.`,
    });
    router.refresh();
  }

  const empty =
    data.inReviewAssets.length === 0 && data.inReviewScripts.length === 0;

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role="alert"
          className={`rounded-lg border p-3 text-sm ${
            feedback.type === "error"
              ? "border-red-500/40 bg-red-500/10 text-red-200"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {empty ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <Box className="mb-3 h-8 w-8 text-emerald-400" />
            <p className="text-sm font-medium">
              Sin activos ni guiones esperando revisión
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Cuando alguien envíe una versión a revisión aparecerá aquí para
              aprobarla o pedir cambios.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {data.inReviewScripts.map((sc) => {
            const label = `Guion v${sc.versionNumber} · EP #${sc.episodeNumber}`;
            return (
              <div
                key={sc.id}
                data-testid={`review-script-${sc.id}`}
                className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {sc.projectTitle}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      <FileText className="mr-1 h-3 w-3" />
                      Guion
                    </Badge>
                    <Badge variant="warning" className="font-mono text-[10px]">
                      v{sc.versionNumber} · IN_REVIEW
                    </Badge>
                  </div>
                  <p className="text-sm font-medium">{sc.title}</p>
                  <CardDescription className="text-[11px]">
                    EP #{sc.episodeNumber} · {sc.episodeTitle} · Actualizado{" "}
                    {formatDate(sc.updatedAt)}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm" variant="ghost">
                    <Link href={`/dashboard/projects/${sc.projectId}/episodes/${sc.episodeId}`}>
                      Abrir
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                  {canRequestChanges && (
                    <RequestChangesButton
                      size="sm"
                      itemLabel={label}
                      disabled={isPending}
                      onSubmit={(comments) =>
                        requestScriptChangesAction({
                          projectId: sc.projectId,
                          episodeId: sc.episodeId,
                          scriptId: sc.id,
                          comments,
                        })
                      }
                      onDone={() => changesDone(label)}
                    />
                  )}
                  {canApprove && (
                    <Button
                      size="sm"
                      className="bg-emerald-600 text-white hover:bg-emerald-500"
                      disabled={isPending}
                      onClick={() =>
                        approve(
                          sc.id,
                          () =>
                            approveScriptVersionAction({
                              projectId: sc.projectId,
                              episodeId: sc.episodeId,
                              scriptId: sc.id,
                            }),
                          label,
                        )
                      }
                    >
                      {pendingId === sc.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      Aprobar
                    </Button>
                  )}
                </div>
              </div>
            );
          })}

          {data.inReviewAssets.map(({ asset, projectId, projectTitle }) => {
            const label = `${asset.name} v${asset.version_number}`;
            return (
              <div
                key={asset.id}
                data-testid={`review-asset-${asset.id}`}
                className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {projectTitle}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      {ASSET_TYPE_LABELS[asset.type]}
                    </Badge>
                    <Badge variant="warning" className="font-mono text-[10px]">
                      v{asset.version_number} · IN_REVIEW
                    </Badge>
                  </div>
                  <p className="text-sm font-medium">{asset.name}</p>
                  <CardDescription className="text-[11px]">
                    {asset.format ?? "archivo"} · Actualizado{" "}
                    {formatDate(asset.updated_at)}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm" variant="ghost">
                    <Link href={`/dashboard/projects/${projectId}/assets/${asset.asset_group_id}`}>
                      Abrir
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                  {canRequestChanges && (
                    <RequestChangesButton
                      size="sm"
                      itemLabel={label}
                      disabled={isPending}
                      onSubmit={(comments) =>
                        requestAssetChangesAction({
                          projectId,
                          assetGroupId: asset.asset_group_id,
                          assetId: asset.id,
                          comments,
                        })
                      }
                      onDone={() => changesDone(label)}
                    />
                  )}
                  {canApprove && (
                    <Button
                      size="sm"
                      className="bg-emerald-600 text-white hover:bg-emerald-500"
                      disabled={isPending}
                      onClick={() =>
                        approve(
                          asset.id,
                          () =>
                            approveAssetVersionAction({
                              projectId,
                              assetGroupId: asset.asset_group_id,
                              assetId: asset.id,
                            }),
                          label,
                        )
                      }
                    >
                      {pendingId === asset.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      Aprobar
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
