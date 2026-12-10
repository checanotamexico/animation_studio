"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { approveEpisodeForExportAction } from "@/app/actions/reviews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { EpisodeQualityGatesResult } from "@/lib/review/queries";
import type { EpisodeStatus } from "@/types/database";

export function QualityGatesCard({
  projectId,
  episodeId,
  episodeStatus,
  gates,
  canApproveEpisode,
}: {
  projectId: string;
  episodeId: string;
  episodeStatus: EpisodeStatus;
  gates: EpisodeQualityGatesResult;
  canApproveEpisode: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const isAlreadyApproved =
    episodeStatus === "APPROVED" || episodeStatus === "EXPORTED";

  const passedCount = [
    gates.hasApprovedScript,
    gates.allScenesApproved,
    gates.allLinkedAssetsApproved,
    gates.zeroCriticalDefects,
    gates.allConsentsValid,
  ].filter(Boolean).length;

  function handleApproveEpisode() {
    setFeedback(null);
    startTransition(async () => {
      const res = await approveEpisodeForExportAction({
        projectId,
        episodeId,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message:
            "Episodio aprobado para exportación (5/5 puertas de calidad cumplidas).",
        });
        router.refresh();
      }
    });
  }

  return (
    <Card
      className={
        gates.allPassed
          ? "border-emerald-500/35 bg-card"
          : "border-amber-500/30 bg-card"
      }
    >
      <CardHeader className="pb-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck
                className={`h-4 w-4 ${
                  gates.allPassed ? "text-emerald-400" : "text-amber-400"
                }`}
              />
              Puertas de Calidad del Episodio (FR-022 / AC-08)
            </CardTitle>
            <CardDescription className="text-xs">
              Semáforo automático que bloquea la aprobación del episodio en UI,
              Server Actions y PostgreSQL hasta cumplir los 4 controles.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={gates.allPassed ? "success" : "warning"}
              className="font-mono text-xs"
            >
              {passedCount}/5 controles en verde
            </Badge>

            {isAlreadyApproved ? (
              <div className="flex items-center gap-2">
                <Badge variant="success" className="font-mono text-xs">
                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                  EPISODIO {episodeStatus}
                </Badge>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/dashboard/projects/${projectId}/export`}>
                    Ir a Exportación
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                className={
                  gates.allPassed
                    ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                    : ""
                }
                variant={gates.allPassed ? "default" : "outline"}
                onClick={handleApproveEpisode}
                disabled={!gates.allPassed || !canApproveEpisode || isPending}
                title={
                  !canApproveEpisode
                    ? "Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar episodios"
                    : !gates.allPassed
                      ? "Completa los 4 controles de calidad antes de aprobar el episodio"
                      : "Aprobar episodio para exportación"
                }
              >
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : gates.allPassed ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                Aprobar Episodio para Exportación
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {feedback && (
          <div
            role="alert"
            className={`rounded-lg border p-3 text-xs ${
              feedback.type === "error"
                ? "border-red-500/40 bg-red-500/10 text-red-200"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
            }`}
          >
            {feedback.message}
          </div>
        )}

        <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
          {/* Gate 1: Approved Script */}
          <div
            className={`rounded-lg border p-3 ${
              gates.hasApprovedScript
                ? "border-emerald-500/30 bg-emerald-500/5"
                : "border-red-500/30 bg-red-500/5"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {gates.hasApprovedScript ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400 shrink-0" />
              )}
              <span>Guion aprobado</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {gates.hasApprovedScript
                ? `Versión v${gates.approvedScriptVersion} en estado APPROVED.`
                : "Aprueba una versión en la pestaña Guion."}
            </p>
          </div>

          {/* Gate 2: All Scenes Approved */}
          <div
            className={`rounded-lg border p-3 ${
              gates.allScenesApproved
                ? "border-emerald-500/30 bg-emerald-500/5"
                : "border-red-500/30 bg-red-500/5"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {gates.allScenesApproved ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400 shrink-0" />
              )}
              <span>Escenas aprobadas</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {gates.totalScenes === 0
                ? "Sin escenas registradas (se requiere mínimo 1)."
                : `${gates.approvedScenes}/${gates.totalScenes} escenas aprobadas.`}
            </p>
            {gates.pendingScenes.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {gates.pendingScenes.slice(0, 3).map((sc) => (
                  <Link
                    key={sc.id}
                    href={`/dashboard/projects/${projectId}/review/scenes/${sc.id}`}
                    className="rounded border border-border bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 hover:border-primary"
                  >
                    Revisar #{sc.orderIndex}
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* Gate 3: Linked Assets Approved */}
          <div
            className={`rounded-lg border p-3 ${
              gates.allLinkedAssetsApproved
                ? "border-emerald-500/30 bg-emerald-500/5"
                : "border-red-500/30 bg-red-500/5"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {gates.allLinkedAssetsApproved ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400 shrink-0" />
              )}
              <span>Activos vinculados</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {gates.totalLinkedAssets === 0
                ? "Sin activos pendientes de aprobación."
                : `${gates.approvedLinkedAssets}/${gates.totalLinkedAssets} activos vinculados en APPROVED.`}
            </p>
            {gates.unapprovedAssets.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {gates.unapprovedAssets.slice(0, 2).map((a) => (
                  <Link
                    key={a.id}
                    href={`/dashboard/projects/${projectId}/assets/${a.assetGroupId}`}
                    className="rounded border border-border bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 hover:border-primary"
                  >
                    {a.name} (v{a.versionNumber})
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* Gate 4: Zero Critical Defects */}
          <div
            className={`rounded-lg border p-3 ${
              gates.zeroCriticalDefects
                ? "border-emerald-500/30 bg-emerald-500/5"
                : "border-red-500/30 bg-red-500/5"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {gates.zeroCriticalDefects ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertOctagon className="h-4 w-4 text-red-400 shrink-0" />
              )}
              <span>Defectos CRITICAL</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {gates.zeroCriticalDefects
                ? "0 defectos críticos sin resolver."
                : `${gates.openCriticalDefects.length} defecto(s) CRITICAL bloqueantes abiertos.`}
            </p>
            {gates.openCriticalDefects.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {gates.openCriticalDefects.slice(0, 2).map((d) =>
                  d.targetType === "SCENE" ? (
                    <Link
                      key={d.reviewId}
                      href={`/dashboard/projects/${projectId}/review/scenes/${d.targetId}`}
                      className="rounded border border-red-500/40 bg-red-500/10 px-1.5 py-0.5 font-mono text-[10px] text-red-200 hover:border-red-400"
                    >
                      Resolver Escena #{d.sceneOrder ?? "?"}
                    </Link>
                  ) : null,
                )}
              </div>
            )}
          </div>

          {/* Gate 5: Consentimientos (WP-4.5) */}
          <div
            className={`rounded-lg border p-3 ${
              gates.allConsentsValid
                ? "border-emerald-500/30 bg-emerald-500/5"
                : "border-red-500/30 bg-red-500/5"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {gates.allConsentsValid ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertOctagon className="h-4 w-4 text-red-400 shrink-0" />
              )}
              <span>Consentimientos de voz e imagen</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {gates.allConsentsValid
                ? "Licencias confirmadas y consentimientos vigentes."
                : `${gates.consentIssues.length} activo(s) con consentimiento incompleto o vencido.`}
            </p>
            {gates.consentIssues.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {gates.consentIssues.slice(0, 2).map((a) => (
                  <Link
                    key={a.id}
                    href={`/dashboard/projects/${projectId}/assets/${a.assetGroupId}`}
                    title={a.problem}
                    className="rounded border border-red-500/40 bg-red-500/10 px-1.5 py-0.5 font-mono text-[10px] text-red-200 hover:border-red-400"
                  >
                    {a.name} (v{a.versionNumber})
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
