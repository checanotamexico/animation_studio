"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Coins,
  ExternalLink,
  FileAudio,
  FileCode2,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  cancelGenerationTaskAction,
  promoteTaskToAssetAction,
  retryGenerationTaskAction,
} from "@/app/actions/production";
import { PromptTemplatesManager } from "@/components/production/prompt-templates-manager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ProviderAvailabilityInfo } from "@/lib/ai/providers";
import {
  isAudioFormat,
  isImageFormat,
  TASK_STATUS_LABELS,
  TASK_TYPE_LABELS,
} from "@/lib/domain/metadata";
import type { EnrichedGenerationTask } from "@/lib/production/queries";
import type {
  AssetType,
  GenerationTaskStatus,
  GenerationTaskType,
  Tables,
} from "@/types/database";

function taskStatusVariant(status: GenerationTaskStatus) {
  switch (status) {
    case "COMPLETED":
      return "success" as const;
    case "RUNNING":
      return "default" as const;
    case "QUEUED":
      return "warning" as const;
    case "FAILED":
      return "destructive" as const;
    default:
      return "outline" as const;
  }
}

function formatExecutionDuration(
  startedAt: string | null,
  completedAt: string | null,
): string {
  if (!startedAt) return "—";
  const startMs = new Date(startedAt).getTime();
  const endMs = completedAt ? new Date(completedAt).getTime() : Date.now();
  const diffSec = Math.max(0, (endMs - startMs) / 1000);
  if (diffSec < 60) return `${diffSec.toFixed(1)}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = Math.round(diffSec % 60);
  return `${mins}m ${secs}s`;
}

function defaultAssetTypeForTask(taskType: GenerationTaskType): AssetType {
  switch (taskType) {
    case "VOICE_AUDIO":
      return "AUDIO";
    case "IMAGE_CONCEPT":
      return "SET";
    default:
      return "RENDER";
  }
}

export function ProductionMonitorClient({
  workspaceId,
  activeProjectId,
  projects,
  tasks,
  templates,
  providers,
  canGenerate,
  canManageAssets,
  defaultTab = "queue",
}: {
  workspaceId: string;
  activeProjectId?: string;
  projects: Array<{ id: string; title: string }>;
  tasks: EnrichedGenerationTask[];
  templates: Tables<"prompt_templates">[];
  providers: ProviderAvailabilityInfo[];
  canGenerate: boolean;
  canManageAssets: boolean;
  defaultTab?: "queue" | "templates";
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"queue" | "templates">(defaultTab);
  const [statusFilter, setStatusFilter] = useState<"ALL" | GenerationTaskStatus>(
    "ALL",
  );
  const [typeFilter, setTypeFilter] = useState<"ALL" | GenerationTaskType>(
    "ALL",
  );
  const [isPending, startTransition] = useTransition();
  const [isProcessingQueue, setIsProcessingQueue] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  // Retry modal state (FR-017)
  const [retryTarget, setRetryTarget] = useState<EnrichedGenerationTask | null>(
    null,
  );
  const [retryPrompt, setRetryPrompt] = useState<string>("");

  // Promote to Asset modal state (FR-010)
  const [promoteTarget, setPromoteTarget] =
    useState<EnrichedGenerationTask | null>(null);
  const [promoteName, setPromoteName] = useState<string>("");
  const [promoteType, setPromoteType] = useState<AssetType>("RENDER");
  const [promoteProjectId, setPromoteProjectId] = useState<string>(
    activeProjectId ?? projects[0]?.id ?? "",
  );

  const activeTasksCount = tasks.filter(
    (t) => t.task.status === "QUEUED" || t.task.status === "RUNNING",
  ).length;
  const completedCount = tasks.filter(
    (t) => t.task.status === "COMPLETED",
  ).length;
  const failedCount = tasks.filter((t) => t.task.status === "FAILED").length;
  const totalCostUsd = tasks.reduce(
    (sum, item) => sum + (Number(item.task.cost_amount) || 0),
    0,
  );

  // Auto-polling ligero mientras existan tareas QUEUED o RUNNING
  useEffect(() => {
    if (activeTasksCount === 0) return;
    const timer = setInterval(() => {
      router.refresh();
    }, 2500);
    return () => clearInterval(timer);
  }, [activeTasksCount, router]);

  const filteredTasks = tasks.filter((item) => {
    if (statusFilter !== "ALL" && item.task.status !== statusFilter) {
      return false;
    }
    if (typeFilter !== "ALL" && item.task.task_type !== typeFilter) {
      return false;
    }
    return true;
  });

  async function handleProcessQueueNow() {
    setFeedback(null);
    setIsProcessingQueue(true);
    try {
      const response = await fetch("/api/tasks/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ async: false }),
      });
      const data = (await response.json()) as {
        error?: string;
        processed?: boolean;
        message?: string;
      };
      if (!response.ok) {
        setFeedback({
          type: "error",
          message: data.error ?? "No se pudo procesar la cola.",
        });
      } else if (data.processed) {
        setFeedback({
          type: "success",
          message: "Siguiente tarea de la cola procesada correctamente.",
        });
      } else {
        setFeedback({
          type: "success",
          message: data.message ?? "No hay tareas QUEUED pendientes.",
        });
      }
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        message: "Error de red invocando /api/tasks/process.",
      });
    } finally {
      setIsProcessingQueue(false);
    }
  }

  function handleCancel(taskId: string) {
    setFeedback(null);
    startTransition(async () => {
      const res = await cancelGenerationTaskAction({ workspaceId, taskId });
      if (res.error) setFeedback({ type: "error", message: res.error });
      else {
        setFeedback({ type: "success", message: "Tarea cancelada." });
        router.refresh();
      }
    });
  }

  function openRetryModal(item: EnrichedGenerationTask) {
    setRetryTarget(item);
    setRetryPrompt(item.task.prompt);
    setFeedback(null);
  }

  function handleConfirmRetry() {
    if (!retryTarget) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await retryGenerationTaskAction({
        workspaceId,
        taskId: retryTarget.task.id,
        promptOverride: retryPrompt,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setRetryTarget(null);
        setFeedback({
          type: "success",
          message: `Reintento #${retryTarget.task.attempt_number + 1} encolado (conservando el intento fallido anterior).`,
        });
        router.refresh();
      }
    });
  }

  function openPromoteModal(item: EnrichedGenerationTask) {
    setPromoteTarget(item);
    const defaultName = item.sceneOrder
      ? `Salida IA · Escena #${item.sceneOrder} (${item.task.task_type})`
      : `Salida IA · ${item.task.task_type}`;
    setPromoteName(defaultName);
    setPromoteType(defaultAssetTypeForTask(item.task.task_type));
    setPromoteProjectId(
      item.projectId ?? activeProjectId ?? projects[0]?.id ?? "",
    );
    setFeedback(null);
  }

  function handleConfirmPromote() {
    if (!promoteTarget || !promoteProjectId) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await promoteTaskToAssetAction({
        workspaceId,
        taskId: promoteTarget.task.id,
        projectId: promoteProjectId,
        assetName: promoteName,
        assetType: promoteType,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setPromoteTarget(null);
        setFeedback({
          type: "success",
          message:
            "Resultado promovido a la Biblioteca de Activos como v1 (DRAFT) con licencia IA registrada.",
        });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Tareas en Cola / Activas
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <p className="text-2xl font-bold">{activeTasksCount}</p>
              {activeTasksCount > 0 && (
                <Badge variant="default" className="font-mono text-[10px]">
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  Live
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {tasks.length} ejecuciones totales registradas
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Completadas
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-emerald-400">
              {completedCount}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Salidas listas para revisión o promoción
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Fallidas (Resiliencia FR-017)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-red-400">{failedCount}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Reintentables sin perder historial
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Costo Acumulado (FR-019)
            </CardTitle>
            <Coins className="h-4 w-4 text-amber-400" />
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-bold">
              ${totalCostUsd.toFixed(4)}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              USD trazados por proveedor y modelo
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Tabs + Controls */}
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("queue")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
              activeTab === "queue"
                ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/35"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            Cola de Producción
            <Badge variant="outline" className="font-mono text-[10px]">
              {tasks.length}
            </Badge>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("templates")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
              activeTab === "templates"
                ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/35"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <FileCode2 className="h-4 w-4" />
            Plantillas de Prompts (FR-014)
            <Badge variant="outline" className="font-mono text-[10px]">
              {templates.length}
            </Badge>
          </button>
        </div>

        {activeTab === "queue" && (
          <div className="flex flex-wrap items-center gap-2">
            {tasks.some((t) => t.task.status === "QUEUED") && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleProcessQueueNow}
                disabled={isProcessingQueue}
              >
                {isProcessingQueue ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Procesar cola ahora
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => router.refresh()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refrescar
            </Button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          role="alert"
          className={`rounded-lg border p-3.5 text-sm ${
            feedback.type === "error"
              ? "border-red-500/40 bg-red-500/10 text-red-200"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {activeTab === "templates" ? (
        <PromptTemplatesManager
          workspaceId={workspaceId}
          activeProjectId={activeProjectId}
          projects={projects}
          templates={templates}
          providers={providers}
          canEdit={canGenerate}
        />
      ) : (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  "ALL",
                  "QUEUED",
                  "RUNNING",
                  "COMPLETED",
                  "FAILED",
                  "CANCELLED",
                ] as const
              ).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    statusFilter === st
                      ? "border-primary bg-primary/15 text-indigo-200"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {st === "ALL" ? "Estado: Todos" : st}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  "ALL",
                  "IMAGE_CONCEPT",
                  "TEXT_SCRIPT",
                  "VOICE_AUDIO",
                  "VIDEO_CLIP",
                ] as const
              ).map((tt) => (
                <button
                  key={tt}
                  type="button"
                  onClick={() => setTypeFilter(tt)}
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                    typeFilter === tt
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tt === "ALL" ? "Tipo: Todos" : tt}
                </button>
              ))}
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <Sparkles className="mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">
                  No hay tareas de generación registradas para este filtro
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Abre cualquier episodio, ve a{" "}
                  <strong>Desglose de Escenas</strong> y pulsa{" "}
                  <strong>&ldquo;Generar con IA&rdquo;</strong> para encolar tu
                  primera tarea asíncrona con{" "}
                  <code className="font-mono">mock-studio</code> o{" "}
                  <code className="font-mono">google-gemini</code>.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {filteredTasks.map((item) => {
                const t = item.task;
                const durationLabel = formatExecutionDuration(
                  t.started_at,
                  t.completed_at,
                );
                const costNum = Number(t.cost_amount ?? 0);
                const meta =
                  t.provider_metadata &&
                  typeof t.provider_metadata === "object" &&
                  !Array.isArray(t.provider_metadata)
                    ? (t.provider_metadata as Record<string, unknown>)
                    : {};

                return (
                  <Card key={t.id}>
                    <CardHeader className="pb-3">
                      <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant={taskStatusVariant(t.status)}
                              className="font-mono text-[11px]"
                            >
                              {t.status === "RUNNING" && (
                                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                              )}
                              {t.status} · {TASK_STATUS_LABELS[t.status]}
                            </Badge>
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {TASK_TYPE_LABELS[t.task_type]}
                            </Badge>
                            <Badge variant="secondary" className="font-mono text-[10px]">
                              {t.provider} / {t.model}
                            </Badge>
                            <Badge variant="outline" className="font-mono text-[10px]">
                              Intento #{t.attempt_number}
                            </Badge>
                            {t.parent_task_id && (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-300">
                                <GitBranch className="h-3 w-3" />
                                Reintento de {t.parent_task_id.slice(0, 8)}…
                              </span>
                            )}
                          </div>

                          <CardTitle className="text-base">
                            {item.projectId && item.episodeId && item.sceneOrder ? (
                              <Link
                                href={`/dashboard/projects/${item.projectId}/episodes/${item.episodeId}`}
                                className="hover:text-indigo-300 transition-colors"
                              >
                                {item.projectTitle} · EP #{item.episodeNumber} ·
                                Escena #{item.sceneOrder}
                                {item.sceneDescription
                                  ? ` — ${item.sceneDescription}`
                                  : ""}
                              </Link>
                            ) : (
                              `Tarea ${t.id.slice(0, 8)}…`
                            )}
                          </CardTitle>

                          <CardDescription className="flex flex-wrap items-center gap-4 text-xs">
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Clock className="h-3.5 w-3.5" />
                              Tiempo: {durationLabel}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono text-amber-300">
                              <Coins className="h-3.5 w-3.5" />
                              ${costNum.toFixed(4)} {t.cost_currency}
                            </span>
                            <span className="font-mono text-[11px]">
                              ID: {t.id.slice(0, 8)}…
                            </span>
                            <span>
                              {new Date(t.created_at).toLocaleString("es-MX", {
                                dateStyle: "short",
                                timeStyle: "short",
                              })}
                            </span>
                          </CardDescription>
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-2">
                          {t.status === "QUEUED" && canGenerate && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="text-red-300 hover:text-red-200"
                              onClick={() => handleCancel(t.id)}
                              disabled={isPending}
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Cancelar
                            </Button>
                          )}

                          {(t.status === "FAILED" ||
                            t.status === "CANCELLED") &&
                            canGenerate && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => openRetryModal(item)}
                                disabled={isPending}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Reintentar (#{t.attempt_number + 1})
                              </Button>
                            )}

                          {t.status === "COMPLETED" &&
                            t.result_uri &&
                            !t.output_asset_id &&
                            canManageAssets && (
                              <Button
                                type="button"
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-500 text-white"
                                onClick={() => openPromoteModal(item)}
                                disabled={isPending}
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Promover a Activo
                              </Button>
                            )}

                          {t.output_asset_id &&
                            item.projectId &&
                            item.outputAssetGroupId && (
                              <Button asChild size="sm" variant="outline">
                                <Link
                                  href={`/dashboard/projects/${item.projectId}/assets/${item.outputAssetGroupId}`}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                                  Ver en Biblioteca
                                </Link>
                              </Button>
                            )}
                        </div>
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-4">
                      {/* Prompt */}
                      <div className="rounded-lg border border-border bg-background/50 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Prompt enviado
                        </p>
                        <p className="mt-1 whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground/90">
                          {t.prompt}
                        </p>
                      </div>

                      {/* Error Message */}
                      {t.status === "FAILED" && t.error_message && (
                        <div className="flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                          <div>
                            <p className="font-semibold">
                              Error reportado por {t.provider}
                            </p>
                            <p className="mt-0.5">{t.error_message}</p>
                          </div>
                        </div>
                      )}

                      {/* Completed Output Preview */}
                      {t.status === "COMPLETED" && (
                        <div className="space-y-3 rounded-lg border border-emerald-500/25 bg-background/60 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-emerald-300">
                              Resultado generado
                            </p>
                            {item.signedResultUrl && (
                              <Button asChild size="sm" variant="outline">
                                <a
                                  href={item.signedResultUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  Abrir archivo firmado
                                </a>
                              </Button>
                            )}
                          </div>

                          {item.signedResultUrl &&
                          isImageFormat(item.contentType ?? t.result_uri) ? (
                            <div className="overflow-hidden rounded-lg border border-border bg-black/50 p-2 flex justify-center">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.signedResultUrl}
                                alt={`Resultado tarea ${t.id}`}
                                className="max-h-72 rounded object-contain"
                              />
                            </div>
                          ) : item.signedResultUrl &&
                            isAudioFormat(item.contentType ?? t.result_uri) ? (
                            <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
                              <FileAudio className="h-6 w-6 text-sky-400 shrink-0" />
                              <audio
                                controls
                                src={item.signedResultUrl}
                                className="w-full"
                              />
                            </div>
                          ) : item.resultText ? (
                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed text-foreground">
                              {item.resultText}
                            </pre>
                          ) : null}

                          {/* Provider Metadata strip (FR-018) */}
                          <div className="flex flex-wrap gap-2 pt-1 font-mono text-[10px] text-muted-foreground">
                            {meta.seed !== undefined && (
                              <span className="rounded bg-muted px-2 py-0.5">
                                seed: {String(meta.seed)}
                              </span>
                            )}
                            {meta.resolution !== undefined && (
                              <span className="rounded bg-muted px-2 py-0.5">
                                res: {String(meta.resolution)}
                              </span>
                            )}
                            {meta.latency_ms !== undefined && (
                              <span className="rounded bg-muted px-2 py-0.5">
                                latencia: {String(meta.latency_ms)}ms
                              </span>
                            )}
                            {meta.total_tokens !== undefined && (
                              <span className="rounded bg-muted px-2 py-0.5">
                                tokens: {String(meta.total_tokens)}
                              </span>
                            )}
                            {t.result_uri && (
                              <span className="truncate rounded bg-muted px-2 py-0.5">
                                uri: {t.result_uri}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Retry Modal (FR-017) */}
      <Dialog
        open={Boolean(retryTarget)}
        onOpenChange={(open) => !open && setRetryTarget(null)}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Reintentar Tarea (Intento #
              {(retryTarget?.task.attempt_number ?? 1) + 1})
            </DialogTitle>
            <DialogDescription>
              Se creará un <strong>nuevo registro</strong> vinculado por{" "}
              <code className="font-mono">parent_task_id</code>, conservando
              intacto el intento fallido anterior (FR-017 / AC-07). Puedes
              corregir el prompt (por ejemplo, quitar{" "}
              <code className="font-mono">[SIMULATE_ERROR]</code>) antes de
              lanzarlo.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="retry-prompt">Prompt para el nuevo intento</Label>
            <Textarea
              id="retry-prompt"
              rows={6}
              value={retryPrompt}
              onChange={(e) => setRetryPrompt(e.target.value)}
              className="font-mono text-xs leading-relaxed"
              disabled={isPending}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRetryTarget(null)}
              disabled={isPending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleConfirmRetry}
              disabled={isPending || !retryPrompt.trim()}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Encolando...
                </>
              ) : (
                <>
                  <RotateCcw className="h-4 w-4" />
                  Lanzar intento #{(retryTarget?.task.attempt_number ?? 1) + 1}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Promote to Asset Modal (FR-010) */}
      <Dialog
        open={Boolean(promoteTarget)}
        onOpenChange={(open) => !open && setPromoteTarget(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Promover Resultado a Biblioteca de Activos</DialogTitle>
            <DialogDescription>
              Copia el archivo generado en{" "}
              <code className="font-mono">studio-assets</code> y lo registra
              como versión <code className="font-mono">v1 (DRAFT)</code> con
              metadatos automáticos de origen IA.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="promote-name">Nombre del activo *</Label>
              <Input
                id="promote-name"
                value={promoteName}
                onChange={(e) => setPromoteName(e.target.value)}
                disabled={isPending}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Tipo de activo *</Label>
                <Select
                  value={promoteType}
                  onValueChange={(v) => setPromoteType(v as AssetType)}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="RENDER">Render (RENDER)</SelectItem>
                    <SelectItem value="SET">Escenario / Set (SET)</SelectItem>
                    <SelectItem value="CHARACTER">
                      Personaje (CHARACTER)
                    </SelectItem>
                    <SelectItem value="PROP">Prop / Objeto (PROP)</SelectItem>
                    <SelectItem value="AUDIO">Audio / Voz (AUDIO)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Proyecto destino *</Label>
                <Select
                  value={promoteProjectId}
                  onValueChange={setPromoteProjectId}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPromoteTarget(null)}
              disabled={isPending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              className="bg-emerald-600 hover:bg-emerald-500 text-white"
              onClick={handleConfirmPromote}
              disabled={isPending || !promoteName.trim() || !promoteProjectId}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Promoviendo...
                </>
              ) : (
                "Guardar en Biblioteca"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
