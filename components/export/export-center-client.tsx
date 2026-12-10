"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  FileJson,
  Film,
  Layers,
  PackageOpen,
  PlayCircle,
  XCircle,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  approveExportMasterAction,
  createEpisodeExportAction,
  type ExportActionResult,
  exportEditPackageAction,
  getExportPreviewUrlAction,
  registerExternalMasterAction,
  requestExportUploadAction,
} from "@/app/actions/exports";
import { DirectUploadField } from "@/components/uploads/direct-upload-field";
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
import { formatBytes } from "@/lib/domain/media";
import { formatDuration, parseLicenseInfo } from "@/lib/domain/metadata";
import {
  EXPORT_DESTINATION_LABELS,
  EXPORT_FILE_LABELS,
  getExportPreset,
  MASTER_16_9,
  PRODUCTION_BUNDLE,
  VERTICAL_9_16,
  type ExportDestinationId,
} from "@/lib/export/presets";
import type { ValidationCheck } from "@/lib/media/validation";
import type {
  ExportCenterData,
  ExportRecordView,
} from "@/lib/export/queries";
import type { ExportStatus, Json } from "@/types/database";

const EXPORT_STAGE_LABELS: Record<string, string> = {
  preparing: "Preparando",
  assembling: "Ensamblando escenas",
  encoding_master: "Codificando master",
  variants: "Generando derivados",
  validating: "Validando archivos",
  uploading: "Guardando entregables",
};

const EXPORT_STATUS_LABELS: Record<ExportStatus, string> = {
  PENDING: "En cola",
  PROCESSING: "Ensamblando",
  VALIDATING: "Lista para aprobar",
  APPROVED: "Aprobada",
  FAILED: "Fallida",
};

interface ValidationArtifactView {
  key: string;
  label: string;
  size_bytes: number;
  sha256: string | null;
  exists: boolean;
  valid: boolean;
  error: string | null;
}

interface ValidationView {
  schema_version?: string;
  passed?: boolean;
  status?: "PASSED" | "PASSED_WITH_WARNINGS" | "FAILED";
  checked_at?: string;
  contract_version?: string;
  correlation_id?: string;
  summary?: {
    total: number;
    passed: number;
    warnings: number;
    errors: number;
    blocking_errors: number;
  };
  master?: { checks: ValidationCheck[] };
  vertical?: { checks: ValidationCheck[] };
  subtitles?: { checks: ValidationCheck[] };
  deliverables?: ValidationCheck[];
  sync?: ValidationCheck[];
  integrity?: ValidationCheck[];
  checklist?: { checks: ValidationCheck[] };
  artifacts?: ValidationArtifactView[];
  warnings?: string[];
  observability?: {
    ffmpeg_version?: string | null;
    ffprobe_version?: string | null;
    preset_id?: string;
    contract_version?: string;
    correlation_id?: string;
    duration_ms?: number;
  };
  editorial_scope_note?: string;
}

function readValidation(value: Json): ValidationView {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as ValidationView) : {};
}

function CheckList({ title, checks }: { title: string; checks: ValidationCheck[] }) {
  if (checks.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      <ul className="space-y-1">
        {checks.map((c) => {
          const isWarning = !c.passed && c.blocking === false;
          return (
            <li key={c.id} className="flex items-start gap-1.5 text-[11px]">
              {c.passed ? (
                <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
              ) : isWarning ? (
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
              ) : (
                <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-red-600" />
              )}
              <div className="min-w-0">
                <span
                  className={
                    c.passed
                      ? "text-muted-foreground"
                      : isWarning
                        ? "text-amber-800"
                        : "text-red-800"
                  }
                >
                  {c.label}
                  {isWarning ? " (advertencia)" : ""} — <span className="font-mono">{c.detail}</span>
                </span>
                {!c.passed && (c.expected || c.observed) && (
                  <p className="font-mono text-[10px] text-muted-foreground">
                    {c.expected ? `Esperado: ${c.expected}` : ""}
                    {c.expected && c.observed ? " · " : ""}
                    {c.observed ? `Observado: ${c.observed}` : ""}
                  </p>
                )}
                {!c.passed && c.remediation && (
                  <p className="text-[10px] text-muted-foreground">{c.remediation}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function exportStatusVariant(status: ExportStatus) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "VALIDATING":
      return "warning" as const;
    case "FAILED":
      return "destructive" as const;
    default:
      return "secondary" as const;
  }
}

export function ExportCenterClient({
  data,
  canExport,
  canApproveMaster,
}: {
  data: ExportCenterData;
  canExport: boolean;
  canApproveMaster: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const initialSelectedEpisode =
    data.episodes.find((e) => e.isExportable)?.episode.id ??
    data.episodes[0]?.episode.id ??
    null;

  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(
    initialSelectedEpisode,
  );
  const [mode, setMode] = useState<"IN_APP" | "EXTERNAL">("IN_APP");
  const [destination, setDestination] = useState<ExportDestinationId>("YOUTUBE");
  const [externalFiles, setExternalFiles] = useState<{ master?: string; srt?: string; vtt?: string }>({});
  const [uploadKey, setUploadKey] = useState(0);
  const [failedChecklist, setFailedChecklist] = useState<ValidationCheck[] | null>(null);
  const [rightsConfirmed, setRightsConfirmed] = useState<boolean>(false);
  const [noCloningConfirmed, setNoCloningConfirmed] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>("");
  const exportRequest = useRef<{ payload: string; key: string } | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const [inspectExport, setInspectExport] = useState<ExportRecordView | null>(
    null,
  );
  const [preview, setPreview] = useState<{ url: string; label: string; isVideo: boolean } | null>(null);

  const selectedEpisode =
    data.episodes.find((e) => e.episode.id === selectedEpisodeId) ?? null;

  const exportableEpisodes = data.episodes.filter((e) => e.isExportable);
  const blockedEpisodes = data.episodes.filter((e) => !e.isExportable);

  // Mientras haya ensambles en curso, refresca la lista cada 5 s.
  const hasRunning = data.exports.some(
    (e) => e.exportRow.status === "PENDING" || e.exportRow.status === "PROCESSING",
  );
  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [hasRunning, router]);

  function uploadTicketFor(kind: "master" | "srt" | "vtt") {
    return async (file: { filename: string; size: number }) => {
      if (!selectedEpisode) return { error: "Selecciona un episodio." };
      return requestExportUploadAction({
        projectId: selectedEpisode.projectId,
        episodeId: selectedEpisode.episode.id,
        kind,
        filename: file.filename,
        size: file.size,
      });
    };
  }

  function handleEditPackage() {
    if (!selectedEpisode) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await exportEditPackageAction({
        projectId: selectedEpisode.projectId,
        episodeId: selectedEpisode.episode.id,
      });
      if (res.error || !res.url) {
        setFeedback({ type: "error", message: res.error ?? "No se pudo generar el paquete de edición." });
        return;
      }
      window.location.href = res.url;
      setFeedback({
        type: "success",
        message: "Paquete de edición descargado. Termina el episodio en Clipchamp y súbelo como master externo.",
      });
    });
  }

  function handlePreview(item: ExportRecordView, file: string) {
    startTransition(async () => {
      const res = await getExportPreviewUrlAction({
        projectId: item.exportRow.project_id,
        exportId: item.exportRow.id,
        file,
      });
      if (res.error || !res.url) {
        setFeedback({ type: "error", message: res.error ?? "No se pudo abrir la vista previa." });
        return;
      }
      setPreview({ url: res.url, label: EXPORT_FILE_LABELS[file] ?? file, isVideo: file === "master" || file === "vertical" });
    });
  }

  function handleAssembleExport(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEpisode) return;
    setFeedback(null);

    setFailedChecklist(null);

    startTransition(async () => {
      const common = {
        projectId: selectedEpisode.projectId,
        episodeId: selectedEpisode.episode.id,
        destination,
        rightsConfirmed,
        noCloningConfirmed,
        notes,
      };
      const external = {
        masterPath: externalFiles.master ?? "",
        srtPath: externalFiles.srt,
        vttPath: externalFiles.vtt,
      };
      const payload = JSON.stringify([mode, common, mode === "EXTERNAL" ? external : null]);
      if (exportRequest.current?.payload !== payload) {
        exportRequest.current = { payload, key: crypto.randomUUID() };
      }
      const input = { ...common, requestKey: exportRequest.current.key };
      const res: ExportActionResult = await (mode === "IN_APP"
        ? createEpisodeExportAction(input)
        : registerExternalMasterAction({ ...input, ...external }))
        .catch(() => ({ error: "No se pudo confirmar la solicitud. Vuelve a intentarlo." }));

      if (res.error) {
        setFeedback({ type: "error", message: res.error });
        setFailedChecklist(res.checklist?.checks.filter((c) => !c.passed) ?? null);
      } else {
        exportRequest.current = null;
        setNotes("");
        setRightsConfirmed(false);
        setNoCloningConfirmed(false);
        setExternalFiles({});
        setUploadKey((k) => k + 1);
        setFeedback({
          type: "success",
          message:
            mode === "IN_APP"
              ? `Exportación v${res.versionNumber} en cola: se ensambla el master, la vertical, los subtítulos y las miniaturas, y se validan con ffprobe. Al terminar queda lista para aprobar.`
              : `Master externo registrado como v${res.versionNumber}: se valida y se generan los derivados.`,
        });
        router.refresh();
      }
    });
  }

  function handleApproveMaster(item: ExportRecordView) {
    setFeedback(null);
    startTransition(async () => {
      const res = await approveExportMasterAction({
        projectId: item.exportRow.project_id,
        exportId: item.exportRow.id,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: `Master v${item.exportRow.version_number} aprobado. El episodio pasó a EXPORTED y ya se puede descargar.`,
        });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-8">
      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Episodios Listos / Exportados
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-emerald-400">
              {exportableEpisodes.length}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              de {data.episodes.length} episodios ({blockedEpisodes.length}{" "}
              bloqueados por QA)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Masters y Paquetes Generados
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{data.exports.length}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {
                data.exports.filter((e) => e.exportRow.status === "APPROVED")
                  .length
              }{" "}
              aprobados en <code className="font-mono">studio-assets</code>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Trazabilidad
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm font-semibold text-[#B84312]">
              Master MP4 + paquete de producción
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Guion, escenas, prompts, proveedores, licencias, consentimientos,
              aprobadores y checksum del master.
            </p>
          </CardContent>
        </Card>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`rounded-lg border p-3.5 text-sm ${
            feedback.type === "error"
              ? "border-red-500/40 bg-red-500/10 text-red-800"
              : "border-emerald-500/40 bg-emerald-500/10 text-[#126B47]"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Episode Selector */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            1. Seleccionar Episodio para Ensamble
          </CardTitle>
          <CardDescription>
            Solo los episodios en estado{" "}
            <code className="font-mono">APPROVED</code> o{" "}
            <code className="font-mono">EXPORTED</code> pueden ensamblarse y
            exportarse.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.episodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
              Todavía no hay episodios creados. Crea y aprueba un episodio para
              ensamblarlo aquí.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {data.episodes.map((ep) => {
                const isSelected = ep.episode.id === selectedEpisodeId;
                return (
                  <button
                    key={ep.episode.id}
                    type="button"
                    onClick={() => {
                      setSelectedEpisodeId(ep.episode.id);
                      setFeedback(null);
                    }}
                    className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "border-primary bg-primary/10"
                        : ep.isExportable
                          ? "border-emerald-500/30 bg-background/50 hover:border-emerald-500/60"
                          : "border-border bg-background/30 opacity-80 hover:opacity-100"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {ep.projectTitle} · EP #{ep.episode.number}
                      </Badge>
                      <Badge
                        variant={ep.isExportable ? "success" : "warning"}
                        className="font-mono text-[10px]"
                      >
                        {ep.isExportable ? (
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                        ) : (
                          <Lock className="mr-1 h-3 w-3" />
                        )}
                        {ep.episode.status}
                      </Badge>
                    </div>
                    <p className="mt-2 font-semibold text-sm text-foreground">
                      {ep.episode.title}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                      {ep.timelineScenes.length} escenas ·{" "}
                      {formatDuration(ep.totalAssembledDurationSec)} · Guion{" "}
                      {ep.approvedScript
                        ? `v${ep.approvedScript.versionNumber}`
                        : "pendiente"}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Assembly Desk + Configurator for Selected Episode */}
      {selectedEpisode && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Timeline Summary (7 cols) */}
          <Card className="lg:col-span-7">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Layers className="h-4 w-4 text-indigo-400" />
                    2. Mesa de Ensamble · EP #{selectedEpisode.episode.number}
                  </CardTitle>
                  <CardDescription>
                    Línea de tiempo ordenada de escenas, salidas oficiales IA y
                    activos con licencias verificadas.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2 font-mono text-xs">
                  <Badge variant="outline">
                    <Clock className="mr-1 h-3 w-3" />
                    {formatDuration(selectedEpisode.totalAssembledDurationSec)}
                    {selectedEpisode.episode.target_duration_sec
                      ? ` / obj. ${formatDuration(selectedEpisode.episode.target_duration_sec)}`
                      : ""}
                  </Badge>
                  <Badge variant="outline" className="text-amber-800">
                    <Coins className="mr-1 h-3 w-3" />$
                    {selectedEpisode.totalEpisodeAiCostUsd.toFixed(4)}
                  </Badge>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {!selectedEpisode.isExportable && (
                <div className="flex flex-col justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 sm:flex-row sm:items-center">
                  <div>
                    <p className="font-semibold">
                      Episodio bloqueado por Puertas de Calidad
                    </p>
                    <p className="mt-0.5 text-amber-800/85">
                      Estado actual:{" "}
                      <code className="font-mono">
                        {selectedEpisode.episode.status}
                      </code>
                      . Aprueba el guion, todas las escenas y resuelve los
                      defectos CRITICAL antes de exportar.
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link
                      href={`/dashboard/projects/${selectedEpisode.projectId}/episodes/${selectedEpisode.episode.id}`}
                    >
                      Ver Puertas de Calidad
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              )}

              {/* Approved Script Badge */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/50 p-3 text-xs">
                <span className="text-muted-foreground">Guion maestro:</span>
                {selectedEpisode.approvedScript ? (
                  <span className="font-mono text-[#126B47]">
                    v{selectedEpisode.approvedScript.versionNumber} ·{" "}
                    {selectedEpisode.approvedScript.title} (APPROVED ✓)
                  </span>
                ) : (
                  <span className="text-amber-800">
                    Sin versión de guion aprobada
                  </span>
                )}
              </div>

              {/* Ordered Timeline Scenes */}
              <div className="space-y-2.5">
                {selectedEpisode.timelineScenes.map((item) => (
                  <div
                    key={item.scene.id}
                    className="rounded-lg border border-border bg-background/50 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="default" className="font-mono text-[10px]">
                          Escena #{item.scene.order_index}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {item.scene.description || "Sin descripción"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="text-muted-foreground">
                          {formatDuration(item.scene.duration_sec)}
                        </span>
                        <Badge
                          variant={
                            item.scene.status === "APPROVED"
                              ? "success"
                              : "warning"
                          }
                          className="text-[10px]"
                        >
                          {item.scene.status}
                        </Badge>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="h-3 w-3 text-indigo-400" />
                        Salida oficial:{" "}
                        {item.officialTask ? (
                          <code className="font-mono text-foreground">
                            {item.officialTask.provider}/{item.officialTask.model}{" "}
                            (#{item.officialTask.attempt_number})
                          </code>
                        ) : (
                          "Sin generación vinculada"
                        )}
                      </span>
                      {item.approvedByName && (
                        <span>
                          Aprobada por {item.approvedByName}
                          {item.approvedAt
                            ? ` · ${new Date(item.approvedAt).toLocaleDateString("es-MX")}`
                            : ""}
                        </span>
                      )}
                    </div>

                    {item.linkedAssets.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {item.linkedAssets.map((a) => {
                          const lic = parseLicenseInfo(a.licenseInfo);
                          return (
                            <span
                              key={a.id}
                              className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-0.5 font-mono text-[10px]"
                            >
                              {a.name} v{a.versionNumber}
                              <span className="text-emerald-400">
                                ({lic.license_type || a.status})
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Export Configurator (5 cols) */}
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Send className="h-4 w-4 text-emerald-400" />
                3. Configurador de Exportación
              </CardTitle>
              <CardDescription>
                Define el preset de entrega y completa la verificación humana de
                derechos (Sección 16 del PRD).
              </CardDescription>
            </CardHeader>

            <CardContent>
              {!canExport && (
                <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800">
                  Solo Editor, Creative Director y Producer Admin pueden
                  ensamblar exportaciones.
                </div>
              )}

              <form onSubmit={handleAssembleExport} className="space-y-4">
                <div className="space-y-2">
                  <Label>Cómo se produce el master *</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["IN_APP", "Ensamblar en el estudio", "FFmpeg une las salidas aprobadas, mezcla la voz y normaliza el audio."],
                        ["EXTERNAL", "Subir master externo", "Terminado en Clipchamp u otro editor; se valida al subirlo."],
                      ] as const
                    ).map(([value, label, help]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setMode(value)}
                        disabled={!selectedEpisode.isExportable || isPending}
                        aria-pressed={mode === value}
                        className={`rounded-lg border p-3 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                          mode === value ? "border-primary bg-primary/10" : "border-border bg-background/50 hover:bg-accent/40"
                        }`}
                      >
                        <span className="text-xs font-semibold text-foreground">{label}</span>
                        <p className="mt-1 text-[11px] text-muted-foreground">{help}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 rounded-lg border border-border bg-background/50 p-3 text-[11px] text-muted-foreground">
                  <p className="font-semibold uppercase tracking-wider text-[10px] text-[#B84312]">Entregables (PD-05)</p>
                  {[MASTER_16_9, VERTICAL_9_16, PRODUCTION_BUNDLE].map((p) => (
                    <p key={p.id}>
                      <span className="font-medium text-foreground">{p.label}</span> · {p.description}
                    </p>
                  ))}
                  <p>Subtítulos SRT y WebVTT (es-MX), miniatura 1280×720 JPG y portada vertical 1080×1920 PNG.</p>
                </div>

                {mode === "EXTERNAL" && (
                  <div key={uploadKey} className="space-y-3 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-3">
                    <DirectUploadField
                      id="external-master"
                      label="Master terminado (MP4 o MOV, 1920×1080 · máx. 500 MB) *"
                      projectId={selectedEpisode.projectId}
                      accept=".mp4,.mov,video/mp4,video/quicktime"
                      requestTicket={uploadTicketFor("master")}
                      pathName="externalMasterPath"
                      filenameName="externalMasterFilename"
                      disabled={!selectedEpisode.isExportable || isPending}
                      onUploaded={(f) => setExternalFiles((prev) => ({ ...prev, master: f.path }))}
                      onCleared={() => setExternalFiles((prev) => ({ ...prev, master: undefined }))}
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <DirectUploadField
                        id="external-srt"
                        label="Subtítulos SRT (opcional)"
                        projectId={selectedEpisode.projectId}
                        accept=".srt"
                        requestTicket={uploadTicketFor("srt")}
                        pathName="externalSrtPath"
                        filenameName="externalSrtFilename"
                        disabled={!selectedEpisode.isExportable || isPending}
                        onUploaded={(f) => setExternalFiles((prev) => ({ ...prev, srt: f.path }))}
                        onCleared={() => setExternalFiles((prev) => ({ ...prev, srt: undefined }))}
                      />
                      <DirectUploadField
                        id="external-vtt"
                        label="Subtítulos WebVTT (opcional)"
                        projectId={selectedEpisode.projectId}
                        accept=".vtt"
                        requestTicket={uploadTicketFor("vtt")}
                        pathName="externalVttPath"
                        filenameName="externalVttFilename"
                        disabled={!selectedEpisode.isExportable || isPending}
                        onUploaded={(f) => setExternalFiles((prev) => ({ ...prev, vtt: f.path }))}
                        onCleared={() => setExternalFiles((prev) => ({ ...prev, vtt: undefined }))}
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Sin subtítulos propios se generan desde el diálogo de las escenas.
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleEditPackage}
                      disabled={!selectedEpisode.isExportable || !canExport || isPending}
                    >
                      <PackageOpen className="h-3.5 w-3.5" />
                      Descargar paquete de edición
                    </Button>
                  </div>
                )}

                <div className="space-y-2">
                  <Label>Destino de distribución</Label>
                  <Select
                    value={destination}
                    onValueChange={(v) =>
                      setDestination(v as ExportDestinationId)
                    }
                    disabled={!selectedEpisode.isExportable || isPending}
                  >
                    <SelectTrigger aria-label="Destino de distribución">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(EXPORT_DESTINATION_LABELS).map(
                        ([id, label]) => (
                          <SelectItem key={id} value={id}>
                            {label}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="export-notes">
                    Notas de entrega (opcional)
                  </Label>
                  <Input
                    id="export-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ej. Master piloto v1 listo para revisión ejecutiva"
                    disabled={!selectedEpisode.isExportable || isPending}
                  />
                </div>

                {/* Compliance Checklist (Sección 16 del PRD) */}
                <div className="space-y-2.5 rounded-lg border border-border bg-background/50 p-3.5 text-xs">
                  <p className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[10px] text-[#126B47]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Confirmación Humana de Derechos (Sección 16)
                  </p>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rightsConfirmed}
                      onChange={(e) => setRightsConfirmed(e.target.checked)}
                      required
                      disabled={!selectedEpisode.isExportable || isPending}
                      className="mt-0.5 h-4 w-4 accent-emerald-500"
                    />
                    <span className="text-muted-foreground leading-relaxed">
                      Confirmo que las{" "}
                      <strong className="text-foreground">
                        licencias y procedencia
                      </strong>{" "}
                      de todos los activos, audios y salidas IA incluidos están
                      verificadas para distribución.
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noCloningConfirmed}
                      onChange={(e) => setNoCloningConfirmed(e.target.checked)}
                      required
                      disabled={!selectedEpisode.isExportable || isPending}
                      className="mt-0.5 h-4 w-4 accent-emerald-500"
                    />
                    <span className="text-muted-foreground leading-relaxed">
                      Confirmo revisión editorial humana y{" "}
                      <strong className="text-foreground">
                        ausencia de clonación no autorizada
                      </strong>{" "}
                      de voz, imagen o propiedad intelectual de terceros.
                    </span>
                  </label>

                </div>

                <Button
                  type="submit"
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white"
                  disabled={
                    !selectedEpisode.isExportable ||
                    !canExport ||
                    !rightsConfirmed ||
                    !noCloningConfirmed ||
                    (mode === "EXTERNAL" && !externalFiles.master) ||
                    isPending
                  }
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Verificando…
                    </>
                  ) : mode === "IN_APP" ? (
                    <>
                      <Send className="h-4 w-4" />
                      Ensamblar master
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Registrar y validar master externo
                    </>
                  )}
                </Button>
              </form>

              {failedChecklist && failedChecklist.length > 0 && (
                <div className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3">
                  <CheckList title="Lista de verificación: pendientes" checks={failedChecklist} />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Export History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Film className="h-4 w-4 text-indigo-400" />
            Historial de exportaciones ({data.exports.length}
            {data.exportsTruncated ? "+" : ""})
          </CardTitle>
          <CardDescription>
            Cada versión pasa por ensamble, validación automática (ffprobe y lista de verificación) y
            aprobación. Solo las aprobadas se descargan, y cada descarga queda en la auditoría.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {data.exports.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
              Todavía no hay exportaciones. Selecciona un episodio aprobado arriba para generar el
              primer master.
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {data.exports.map((item) => {
                const row = item.exportRow;
                const validation = readValidation(row.validation);
                const files = item.availableFiles;
                const running = row.status === "PENDING" || row.status === "PROCESSING";
                return (
                  <div
                    key={row.id}
                    className="flex flex-col justify-between gap-4 p-4 lg:flex-row lg:items-center"
                    data-testid={`export-row-v${row.version_number}`}
                  >
                    <div className="flex gap-3">
                      {item.thumbnailUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.thumbnailUrl}
                          alt={`Miniatura v${row.version_number}`}
                          className="hidden h-16 w-28 rounded border border-border object-cover sm:block"
                        />
                      ) : null}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {item.projectTitle} · EP #{item.episodeNumber}
                          </Badge>
                          <Badge variant="default" className="font-mono text-xs">
                            v{row.version_number}
                          </Badge>
                          <Badge variant={exportStatusVariant(row.status)} className="text-[10px]">
                            {running && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                            {EXPORT_STATUS_LABELS[row.status]}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            {getExportPreset(row.preset).label}
                            {row.source === "EXTERNAL" ? " · externo" : ""}
                          </Badge>
                        </div>

                        <p className="text-sm font-medium text-foreground">{item.episodeTitle}</p>

                        <p className="font-mono text-[11px] text-muted-foreground">
                          {EXPORT_DESTINATION_LABELS[row.destination as ExportDestinationId] ?? row.destination} ·{" "}
                          {formatDuration(row.duration_sec)} ·{" "}
                          {new Date(row.created_at).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}
                          {item.createdByName ? ` · por ${item.createdByName}` : ""}
                          {item.approvedByName ? ` · aprobada por ${item.approvedByName}` : ""}
                        </p>
                        {running && row.attempt > 0 && (
                          <p className="text-[11px] text-muted-foreground">
                            {row.status === "PENDING"
                              ? `Reintento en espera · intento anterior ${row.attempt} de 3`
                              : `${EXPORT_STAGE_LABELS[row.stage ?? ""] ?? "Procesando"} · ${row.progress}% · intento ${row.attempt} de 3`}
                          </p>
                        )}
                        {row.checksum_sha256 && (
                          <p className="font-mono text-[10px] text-muted-foreground/80">
                            SHA-256 {row.checksum_sha256.slice(0, 16)}…
                          </p>
                        )}
                        {row.status === "FAILED" && row.failure_reason && (
                          <p className="max-w-2xl text-[11px] text-red-800">{row.failure_reason}</p>
                        )}
                        {row.status === "VALIDATING" && (
                          <p className="text-[11px] text-[#126B47]">
                            Validación automática superada
                            {validation.summary && validation.summary.warnings > 0
                              ? ` con ${validation.summary.warnings} advertencia(s) no bloqueante(s)`
                              : ""}
                            {validation.checked_at
                              ? ` (${new Date(validation.checked_at).toLocaleTimeString("es-MX", { timeStyle: "short" })})`
                              : ""}
                            . Revisa la vista previa antes de aprobar.
                          </p>
                        )}
                        {validation.summary && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <Badge variant="outline" className="font-mono text-[10px]">
                              Checks: {validation.summary.passed}/{validation.summary.total}
                            </Badge>
                            {validation.summary.warnings > 0 && (
                              <Badge variant="warning" className="font-mono text-[10px]">
                                {validation.summary.warnings} advertencia(s)
                              </Badge>
                            )}
                            {validation.summary.blocking_errors > 0 && (
                              <Badge variant="destructive" className="font-mono text-[10px]">
                                {validation.summary.blocking_errors} error(es) bloqueante(s)
                              </Badge>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(row.status === "VALIDATING" || row.status === "FAILED") && canApproveMaster && files.includes("master") && (
                        <>
                          <Button type="button" size="sm" variant="outline" onClick={() => handlePreview(item, "master")} disabled={isPending}>
                            <PlayCircle className="h-3.5 w-3.5" />
                            Ver master
                          </Button>
                          {files.includes("vertical") && (
                            <Button type="button" size="sm" variant="outline" onClick={() => handlePreview(item, "vertical")} disabled={isPending}>
                              <PlayCircle className="h-3.5 w-3.5" />
                              Ver vertical
                            </Button>
                          )}
                        </>
                      )}

                      {row.status === "VALIDATING" && canApproveMaster && validation.passed && (
                        <Button
                          type="button"
                          size="sm"
                          className="bg-emerald-600 hover:bg-emerald-500 text-white"
                          onClick={() => handleApproveMaster(item)}
                          disabled={isPending}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Aprobar master
                        </Button>
                      )}

                      <Button type="button" size="sm" variant="outline" onClick={() => setInspectExport(item)}>
                        <FileJson className="h-3.5 w-3.5" />
                        Detalle
                      </Button>

                      {row.status === "APPROVED" &&
                        Object.keys(EXPORT_FILE_LABELS)
                          .filter((key) => files.includes(key))
                          .map((key) => (
                            <Button key={key} asChild size="sm" variant={key === "master" ? "secondary" : "outline"}>
                              <a href={`/api/exports/${row.id}/download?file=${key}`} title={EXPORT_FILE_LABELS[key]}>
                                <Download className="h-3.5 w-3.5" />
                                {key === "master"
                                  ? "Master"
                                  : key === "vertical"
                                    ? "Vertical"
                                    : key === "bundle"
                                      ? "Paquete"
                                      : key.toUpperCase()}
                              </a>
                            </Button>
                          ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {data.exportsTruncated && (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Se muestran las {data.exports.length} exportaciones más recientes.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Vista previa para aprobar */}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{preview?.label}</DialogTitle>
            <DialogDescription>Enlace temporal de 10 minutos, solo para revisión.</DialogDescription>
          </DialogHeader>
          {preview?.isVideo ? (
            <video src={preview.url} controls className="max-h-[70vh] w-full rounded-lg bg-black" />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Detalle de la exportación */}
      <Dialog
        open={Boolean(inspectExport)}
        onOpenChange={(open) => !open && setInspectExport(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Exportación v{inspectExport?.exportRow.version_number}</DialogTitle>
            <DialogDescription>
              Validación técnica, lista de verificación y trazabilidad.
            </DialogDescription>
          </DialogHeader>

          {inspectExport && (() => {
            const v = readValidation(inspectExport.exportRow.validation);
            const checklist =
              v.checklist?.checks ??
              ((inspectExport.exportRow.metadata as { plan?: { checklist?: { checks: ValidationCheck[] } } } | null)?.plan
                ?.checklist?.checks ?? []);
            return (
              <div className="space-y-4">
                {(v.summary || v.observability) && (
                  <div className="rounded-lg border border-border bg-background/60 p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={
                            v.status === "FAILED" || v.passed === false
                              ? "destructive"
                              : v.status === "PASSED_WITH_WARNINGS"
                                ? "warning"
                                : "success"
                          }
                          className="text-[10px]"
                        >
                          {v.status ?? (v.passed ? "PASSED" : "FAILED")}
                        </Badge>
                        {v.contract_version && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            Contrato v{v.contract_version}
                          </Badge>
                        )}
                        {v.summary && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {v.summary.passed}/{v.summary.total} aprobados · {v.summary.warnings} advertencia(s) · {v.summary.blocking_errors} bloqueante(s)
                          </span>
                        )}
                      </div>
                      {v.observability?.duration_ms !== undefined && (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {v.observability.duration_ms} ms
                        </span>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const blob = new Blob(
                            [JSON.stringify(inspectExport.exportRow.validation, null, 2)],
                            { type: "application/json" },
                          );
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `validacion-v${inspectExport.exportRow.version_number}.json`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Descargar informe JSON
                      </Button>
                    </div>
                    {v.observability && (
                      <p className="font-mono text-[10px] text-muted-foreground">
                        ID: {v.observability.correlation_id ?? inspectExport.exportRow.id}
                        {v.observability.ffmpeg_version ? ` · FFmpeg ${v.observability.ffmpeg_version}` : ""}
                        {v.observability.ffprobe_version ? ` · ffprobe ${v.observability.ffprobe_version}` : ""}
                      </p>
                    )}
                    {v.editorial_scope_note && (
                      <p className="text-[11px] text-muted-foreground">{v.editorial_scope_note}</p>
                    )}
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <CheckList title="Master 16:9" checks={v.master?.checks ?? []} />
                  <CheckList title="Vertical 9:16" checks={v.vertical?.checks ?? []} />
                  <CheckList title="Subtítulos (SRT / WebVTT)" checks={v.subtitles?.checks ?? []} />
                  <CheckList title="Sincronización y duración" checks={v.sync ?? []} />
                  <CheckList title="Entregables auxiliares" checks={v.deliverables ?? []} />
                  <CheckList title="Integridad y checksums" checks={v.integrity ?? []} />
                  <CheckList title="Lista de verificación" checks={checklist} />
                </div>

                {v.artifacts && v.artifacts.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Manifiesto de integridad de artefactos
                    </p>
                    <div className="divide-y divide-border rounded-lg border border-border text-[11px]">
                      {v.artifacts.map((art) => (
                        <div key={art.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                          <span className="font-medium text-foreground">
                            {art.label}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {art.exists ? formatBytes(art.size_bytes) : "ausente"}
                            {art.sha256 ? ` · SHA-256 ${art.sha256.slice(0, 12)}…` : ""}
                            {!art.valid && art.error ? ` · ${art.error}` : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {inspectExport.exportRow.checksum_sha256 && (
                  <p className="break-all font-mono text-[11px] text-muted-foreground">
                    SHA-256 Master: {inspectExport.exportRow.checksum_sha256}
                  </p>
                )}
                <pre className="max-h-[360px] overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-[11px] leading-relaxed text-[#B84312]">
                  {JSON.stringify(
                    {
                      validation: inspectExport.exportRow.validation,
                      technical_metadata: inspectExport.exportRow.technical_metadata,
                      metadata: inspectExport.exportRow.metadata,
                    },
                    null,
                    2,
                  )}
                </pre>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
