"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Coins,
  ExternalLink,
  FileAudio,
  History,
  Link2,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  resolveReviewDefectAction,
  submitSceneReviewDecisionAction,
} from "@/app/actions/reviews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  formatDuration,
  isAudioFormat,
  isImageFormat,
  TASK_TYPE_LABELS,
} from "@/lib/domain/metadata";
import type { SceneReviewStationData } from "@/lib/review/queries";
import type {
  ReviewDecision,
  ReviewSeverity,
  SceneStatus,
} from "@/types/database";

function sceneStatusVariant(status: SceneStatus) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "IN_REVIEW":
      return "warning" as const;
    case "CHANGES_REQUESTED":
      return "destructive" as const;
    default:
      return "secondary" as const;
  }
}

function severityBadgeVariant(severity: ReviewSeverity) {
  switch (severity) {
    case "CRITICAL":
      return "destructive" as const;
    case "MINOR":
      return "warning" as const;
    default:
      return "outline" as const;
  }
}

function decisionBadgeVariant(decision: ReviewDecision) {
  switch (decision) {
    case "APPROVED":
      return "success" as const;
    case "CHANGES_REQUESTED":
    case "REJECTED":
      return "destructive" as const;
    default:
      return "secondary" as const;
  }
}

export function SceneReviewStationClient({
  data,
  canDecide,
  canReview,
  canRecommend,
}: {
  data: SceneReviewStationData;
  canDecide: boolean;
  canReview: boolean;
  canRecommend: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const defaultSelectedOutput =
    data.completedOutputs.find(
      (o) => o.task.id === data.approvedGenerationTaskId,
    )?.task.id ??
    data.completedOutputs[0]?.task.id ??
    null;

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(
    defaultSelectedOutput,
  );
  const [mode, setMode] = useState<
    "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "QA_RECOMMENDED"
  >(canDecide ? "APPROVED" : "COMMENTED");
  const [severity, setSeverity] = useState<ReviewSeverity>("MINOR");
  const [comments, setComments] = useState<string>("");
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const selectedOutput =
    data.completedOutputs.find((o) => o.task.id === selectedTaskId) ??
    data.completedOutputs[0] ??
    null;

  function handleModeChange(
    nextMode: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "QA_RECOMMENDED",
  ) {
    setMode(nextMode);
    setFeedback(null);
    if (nextMode === "CHANGES_REQUESTED" && severity === "INFO") {
      setSeverity("MINOR");
    }
  }

  function handleSubmitDecision(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    startTransition(async () => {
      const res = await submitSceneReviewDecisionAction({
        projectId: data.project.id,
        episodeId: data.episode.id,
        sceneId: data.scene.id,
        generationTaskId: selectedOutput?.task.id ?? null,
        decision: mode,
        severity: mode === "APPROVED" || mode === "QA_RECOMMENDED" || !canReview ? "INFO" : severity,
        comments,
      });

      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setComments("");
        const msg =
          mode === "APPROVED"
            ? `Escena #${data.scene.order_index} APROBADA${selectedOutput ? ` con salida #${selectedOutput.task.attempt_number}` : ""}.`
            : mode === "CHANGES_REQUESTED"
              ? `Cambios solicitados (${severity}). La escena pasó a CHANGES_REQUESTED.`
              : mode === "QA_RECOMMENDED"
                ? "Recomendación de QA registrada."
                : "Comentario registrado en el historial.";
        setFeedback({ type: "success", message: msg });
        router.refresh();
      }
    });
  }

  function handleResolveDefect(reviewId: string, nextResolved: boolean) {
    setFeedback(null);
    startTransition(async () => {
      const res = await resolveReviewDefectAction({
        projectId: data.project.id,
        episodeId: data.episode.id,
        sceneId: data.scene.id,
        reviewId,
        isResolved: nextResolved,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: nextResolved
            ? "Defecto marcado como resuelto. Puertas de calidad actualizadas."
            : "Defecto reabierto.",
        });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 lg:flex-row lg:items-center">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono text-xs">
              EP #{data.episode.number} · {data.episode.title}
            </Badge>
            <Badge variant="default" className="font-mono text-xs">
              Escena #{data.scene.order_index}
            </Badge>
            <Badge
              variant={sceneStatusVariant(data.scene.status)}
              className="font-mono text-xs"
            >
              {data.scene.status}
            </Badge>
            {data.openCriticalCount > 0 && (
              <Badge variant="destructive" className="font-mono text-xs">
                <AlertOctagon className="mr-1 h-3.5 w-3.5" />
                {data.openCriticalCount} CRITICAL abierto(s)
              </Badge>
            )}
          </div>
          <h1 className="text-xl font-bold tracking-tight">
            {data.scene.description || `Escena #${data.scene.order_index}`}
          </h1>
          <p className="text-xs text-muted-foreground">
            Duración: {formatDuration(data.scene.duration_sec)} ·{" "}
            {data.completedOutputs.length} salida(s) completada(s) de{" "}
            {data.allTasksCount} ejecución(es) IA
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link
              href={`/dashboard/projects/${data.project.id}/episodes/${data.episode.id}`}
            >
              Volver al Episodio
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/dashboard/projects/${data.project.id}/production`}>
              <Sparkles className="h-3.5 w-3.5" />
              Cola de Producción
            </Link>
          </Button>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Multimedia Viewer + Scene Context (7 cols) */}
        <div className="space-y-6 lg:col-span-7">
          {/* Output Selector & Viewer (AC-06) */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                Visor de Salidas Generadas (AC-06)
              </CardTitle>
              <CardDescription>
                Selecciona una salida generada para inspeccionarla y fijarla
                como la salida oficial al aprobar la escena.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {data.completedOutputs.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12 text-center">
                  <Sparkles className="mb-2 h-7 w-7 text-muted-foreground" />
                  <p className="text-sm font-medium">
                    Aún no hay salidas COMPLETED para esta escena
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    Puedes emitir comentarios QA o volver al episodio para
                    lanzar una generación con IA.
                  </p>
                  <Button asChild size="sm" variant="outline" className="mt-4">
                    <Link
                      href={`/dashboard/projects/${data.project.id}/episodes/${data.episode.id}`}
                    >
                      Ir a Desglose de Escenas
                    </Link>
                  </Button>
                </div>
              ) : (
                <>
                  {/* Output Selector Pills */}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {data.completedOutputs.map((out) => {
                      const isSelected =
                        out.task.id === selectedOutput?.task.id;
                      const isOfficial =
                        out.task.id === data.approvedGenerationTaskId;
                      return (
                        <button
                          key={out.task.id}
                          type="button"
                          onClick={() => setSelectedTaskId(out.task.id)}
                          className={`rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? "border-primary bg-primary/10"
                              : "border-border bg-background/50 hover:bg-accent/40"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-mono text-xs font-semibold">
                              Intento #{out.task.attempt_number} ·{" "}
                              {out.task.task_type}
                            </span>
                            {isOfficial && (
                              <Badge
                                variant="success"
                                className="font-mono text-[10px]"
                              >
                                <CheckCircle2 className="mr-1 h-3 w-3" />
                                Oficial
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                            {out.task.provider} / {out.task.model} · $
                            {Number(out.task.cost_amount ?? 0).toFixed(4)}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Output Preview */}
                  {selectedOutput && (
                    <div className="space-y-3 rounded-lg border border-border bg-background/60 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="default" className="font-mono text-xs">
                            {TASK_TYPE_LABELS[selectedOutput.task.task_type]}
                          </Badge>
                          <span className="font-mono text-xs text-muted-foreground">
                            ID: {selectedOutput.task.id.slice(0, 8)}…
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-xs text-amber-300">
                            <Coins className="h-3.5 w-3.5" />$
                            {Number(
                              selectedOutput.task.cost_amount ?? 0,
                            ).toFixed(4)}{" "}
                            {selectedOutput.task.cost_currency}
                          </span>
                        </div>

                        {selectedOutput.signedResultUrl && (
                          <Button asChild size="sm" variant="outline">
                            <a
                              href={selectedOutput.signedResultUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Abrir archivo
                            </a>
                          </Button>
                        )}
                      </div>

                      {selectedOutput.signedResultUrl &&
                      isImageFormat(
                        selectedOutput.contentType ??
                          selectedOutput.task.result_uri,
                      ) ? (
                        <div className="flex justify-center overflow-hidden rounded-lg border border-border bg-black/50 p-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={selectedOutput.signedResultUrl}
                            alt={`Salida intento ${selectedOutput.task.attempt_number}`}
                            className="max-h-96 rounded object-contain"
                          />
                        </div>
                      ) : selectedOutput.signedResultUrl &&
                        isAudioFormat(
                          selectedOutput.contentType ??
                            selectedOutput.task.result_uri,
                        ) ? (
                        <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
                          <FileAudio className="h-6 w-6 text-sky-400 shrink-0" />
                          <audio
                            controls
                            src={selectedOutput.signedResultUrl}
                            className="w-full"
                          />
                        </div>
                      ) : selectedOutput.resultText ? (
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed text-foreground">
                          {selectedOutput.resultText}
                        </pre>
                      ) : null}

                      <div className="rounded-md border border-border bg-card/80 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Prompt utilizado
                        </p>
                        <p className="mt-1 whitespace-pre-wrap font-mono text-xs text-muted-foreground">
                          {selectedOutput.task.prompt}
                        </p>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* Scene Context & Linked Assets */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                Contexto de la Escena y Activos Vinculados
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border bg-background/50 p-3">
                  <p className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                    Acción Visual
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">
                    {data.scene.action || "Sin acción registrada."}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background/50 p-3">
                  <p className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                    Diálogo / Locución
                  </p>
                  <p className="mt-1 whitespace-pre-wrap font-mono text-foreground">
                    {data.scene.dialogue || "Sin diálogo."}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[10px] text-indigo-300">
                  <Link2 className="h-3.5 w-3.5" />
                  Activos Fijados ({data.linkedAssets.length})
                </p>
                {data.linkedAssets.length === 0 ? (
                  <p className="text-muted-foreground">
                    Sin activos vinculados en esta escena.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {data.linkedAssets.map((a) => (
                      <Link
                        key={a.id}
                        href={`/dashboard/projects/${data.project.id}/assets/${a.assetGroupId}`}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/60 px-2.5 py-1 hover:border-primary"
                      >
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {a.type}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {a.name}
                        </span>
                        <Badge
                          variant={
                            a.status === "APPROVED" ? "success" : "warning"
                          }
                          className="font-mono text-[10px]"
                        >
                          v{a.versionNumber} · {a.status}
                        </Badge>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right: Decision Panel + Chronological History (5 cols) */}
        <div className="space-y-6 lg:col-span-5">
          {/* Decision & QA Form (FR-020, FR-021) */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                Decisión y Observaciones QA (FR-020 / FR-021)
              </CardTitle>
              <CardDescription className="text-xs">
                {selectedOutput ? (
                  <>
                    Evaluando salida{" "}
                    <code className="font-mono text-foreground">
                      Intento #{selectedOutput.task.attempt_number} (
                      {selectedOutput.task.id.slice(0, 8)}…)
                    </code>
                  </>
                ) : (
                  "Revisión a nivel de escena (sin salida IA seleccionada)."
                )}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">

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

              {/* Mode Selector */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleModeChange("APPROVED")}
                  disabled={!canDecide || isPending}
                  className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    mode === "APPROVED"
                      ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <ShieldCheck className="h-4 w-4" />
                  Aprobar
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange("CHANGES_REQUESTED")}
                  disabled={!canDecide || isPending}
                  className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    mode === "CHANGES_REQUESTED"
                      ? "border-red-500/60 bg-red-500/15 text-red-200"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <AlertTriangle className="h-4 w-4" />
                  Cambios
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange("COMMENTED")}
                  disabled={isPending}
                  className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium transition-colors cursor-pointer ${
                    mode === "COMMENTED"
                      ? "border-primary/60 bg-primary/15 text-indigo-200"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <MessageSquare className="h-4 w-4" />
                  Comentar
                </button>
                {canRecommend && (
                  <Button type="button" variant="outline" aria-pressed={mode === "QA_RECOMMENDED"}
                    disabled={isPending} onClick={() => handleModeChange("QA_RECOMMENDED")}>
                    Recomendar aprobación
                  </Button>
                )}
              </div>

              <form onSubmit={handleSubmitDecision} className="space-y-4">
                {mode === "APPROVED" && data.openCriticalCount > 0 && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
                    <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Hay {data.openCriticalCount} defecto(s) CRITICAL sin
                      resolver en esta escena. Resuélvelos en el historial
                      inferior antes de aprobarla.
                    </span>
                  </div>
                )}

                {canReview && mode !== "APPROVED" && mode !== "QA_RECOMMENDED" && (
                  <div className="space-y-1.5">
                    <Label>Severidad QA</Label>
                    <Select
                      value={severity}
                      onValueChange={(v) => setSeverity(v as ReviewSeverity)}
                      disabled={isPending}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {mode === "COMMENTED" && (
                          <SelectItem value="INFO">
                            INFO — Nota informativa (no bloquea)
                          </SelectItem>
                        )}
                        <SelectItem value="MINOR">
                          MINOR — Ajuste menor recomendado
                        </SelectItem>
                        <SelectItem value="CRITICAL">
                          CRITICAL — Defecto bloqueante (FR-022)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="review-comments">
                    {mode === "APPROVED"
                      ? "Nota de aprobación (opcional)"
                      : "Comentario / Detalle del defecto *"}
                  </Label>
                  <Textarea
                    id="review-comments"
                    rows={4}
                    value={comments}
                    onChange={(e) => setComments(e.target.value)}
                    required={mode !== "APPROVED"}
                    placeholder={
                      mode === "APPROVED"
                        ? "Ej. Continuidad de Don Bigotes y encuadre correctos. Aprobada."
                        : "Ej. La paleta del saco cambió en el plano medio; regenerar manteniendo rasgos bloqueados."
                    }
                    disabled={isPending}
                  />
                </div>

                <Button
                  type="submit"
                  className={
                    mode === "APPROVED"
                      ? "w-full bg-emerald-600 hover:bg-emerald-500 text-white"
                      : mode === "CHANGES_REQUESTED"
                        ? "w-full bg-red-600 hover:bg-red-500 text-white"
                        : "w-full"
                  }
                  disabled={
                    isPending ||
                    (mode === "APPROVED" &&
                      (!canDecide || data.openCriticalCount > 0)) ||
                    (mode === "CHANGES_REQUESTED" && !canDecide)
                  }
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Registrando...
                    </>
                  ) : mode === "APPROVED" ? (
                    "Confirmar Aprobación de Escena"
                  ) : mode === "CHANGES_REQUESTED" ? (
                    "Solicitar Cambios (CHANGES_REQUESTED)"
                  ) : mode === "QA_RECOMMENDED" ? (
                    "Registrar recomendación de QA"
                  ) : (
                    "Registrar Comentario / Defecto QA"
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Chronological Review History */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="h-4 w-4 text-indigo-400" />
                Historial de Revisiones ({data.reviews.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Registro trazable por revisor, salida evaluada y severidad.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.reviews.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  Todavía no hay revisiones ni comentarios para esta escena.
                </p>
              ) : (
                <div className="space-y-3">
                  {data.reviews.map((rev) => {
                    const needsResolution =
                      rev.severity === "CRITICAL" || rev.severity === "MINOR";
                    return (
                      <div
                        key={rev.id}
                        className={`rounded-lg border p-3 text-xs space-y-2 ${
                          rev.severity === "CRITICAL" && !rev.is_resolved
                            ? "border-red-500/45 bg-red-500/10"
                            : "border-border bg-background/50"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={decisionBadgeVariant(rev.decision)}
                              className="font-mono text-[10px]"
                            >
                              {rev.decision === "QA_RECOMMENDED" ? "Recomendada por QA" : rev.decision}
                            </Badge>
                            <Badge
                              variant={severityBadgeVariant(rev.severity)}
                              className="font-mono text-[10px]"
                            >
                              {rev.severity}
                            </Badge>
                            {needsResolution && (
                              <Badge
                                variant={rev.is_resolved ? "success" : "outline"}
                                className="font-mono text-[10px]"
                              >
                                {rev.is_resolved ? "RESUELTO ✓" : "ABIERTO"}
                              </Badge>
                            )}
                          </div>

                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                            <Clock className="h-3 w-3" />
                            {new Date(rev.created_at).toLocaleString("es-MX", {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </span>
                        </div>

                        {rev.comments && (
                          <p className="whitespace-pre-wrap leading-relaxed text-foreground">
                            {rev.comments}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
                            <span>
                              Revisor: {rev.reviewer_id.slice(0, 8)}…
                            </span>
                            {rev.generation_task_id && (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-indigo-300">
                                Salida: {rev.generation_task_id.slice(0, 8)}…
                              </span>
                            )}
                          </div>

                          {needsResolution && canReview && (
                            <Button
                              type="button"
                              size="sm"
                              variant={rev.is_resolved ? "ghost" : "outline"}
                              className="h-7 text-[11px]"
                              onClick={() =>
                                handleResolveDefect(rev.id, !rev.is_resolved)
                              }
                              disabled={isPending}
                            >
                              {rev.is_resolved
                                ? "Reabrir defecto"
                                : "Marcar como resuelto"}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
