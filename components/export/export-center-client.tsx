"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  FileJson,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  approveExportMasterAction,
  createEpisodeExportAction,
} from "@/app/actions/exports";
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
import { formatDuration, parseLicenseInfo } from "@/lib/domain/metadata";
import {
  EXPORT_DESTINATION_LABELS,
  EXPORT_PRESETS,
  type ExportDestinationId,
  type ExportPresetId,
} from "@/lib/export/presets";
import type {
  ExportCenterData,
  ExportRecordView,
} from "@/lib/export/queries";
import type { ExportStatus } from "@/types/database";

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
  const [preset, setPreset] = useState<ExportPresetId>("MASTER_1080P_MP4");
  const [destination, setDestination] =
    useState<ExportDestinationId>("INTERNAL_MASTER");
  const [rightsConfirmed, setRightsConfirmed] = useState<boolean>(false);
  const [noCloningConfirmed, setNoCloningConfirmed] = useState<boolean>(false);
  const [approveImmediately, setApproveImmediately] =
    useState<boolean>(canApproveMaster);
  const [notes, setNotes] = useState<string>("");
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const [inspectExport, setInspectExport] = useState<ExportRecordView | null>(
    null,
  );

  const selectedEpisode =
    data.episodes.find((e) => e.episode.id === selectedEpisodeId) ?? null;

  const exportableEpisodes = data.episodes.filter((e) => e.isExportable);
  const blockedEpisodes = data.episodes.filter((e) => !e.isExportable);

  function handlePresetSelect(nextPreset: ExportPresetId) {
    setPreset(nextPreset);
    const def = EXPORT_PRESETS.find((p) => p.id === nextPreset);
    if (def) {
      setDestination(def.defaultDestination);
    }
  }

  function handleAssembleExport(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEpisode) return;
    setFeedback(null);

    startTransition(async () => {
      const res = await createEpisodeExportAction({
        projectId: selectedEpisode.projectId,
        episodeId: selectedEpisode.episode.id,
        preset,
        destination,
        rightsConfirmed,
        noCloningConfirmed,
        approveImmediately: canApproveMaster ? approveImmediately : false,
        notes,
      });

      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setNotes("");
        setRightsConfirmed(false);
        setNoCloningConfirmed(false);
        setFeedback({
          type: "success",
          message:
            canApproveMaster && approveImmediately
              ? `Paquete de exportación v${res.versionNumber} generado, aprobado y almacenado en studio-assets. Episodio marcado como EXPORTED.`
              : `Paquete de exportación v${res.versionNumber} generado en estado VALIDATING. Pendiente aprobación final del master.`,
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
          message: `Master v${item.exportRow.version_number} aprobado. Episodio actualizado a EXPORTED.`,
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
              Trazabilidad AC-09
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm font-semibold text-indigo-300">
              Manifiesto JSON + Master Slate
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Incluye guion, escenas, prompts, proveedores, licencias y
              aprobadores.
            </p>
          </CardContent>
        </Card>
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
            exportarse (FR-022 / AC-08).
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
                  <Badge variant="outline" className="text-amber-300">
                    <Coins className="mr-1 h-3 w-3" />$
                    {selectedEpisode.totalEpisodeAiCostUsd.toFixed(4)}
                  </Badge>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {!selectedEpisode.isExportable && (
                <div className="flex flex-col justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 sm:flex-row sm:items-center">
                  <div>
                    <p className="font-semibold">
                      Episodio bloqueado por Puertas de Calidad (FR-022)
                    </p>
                    <p className="mt-0.5 text-amber-200/85">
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
                  <span className="font-mono text-emerald-300">
                    v{selectedEpisode.approvedScript.versionNumber} ·{" "}
                    {selectedEpisode.approvedScript.title} (APPROVED ✓)
                  </span>
                ) : (
                  <span className="text-amber-300">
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
                3. Configurador de Exportación (FR-023)
              </CardTitle>
              <CardDescription>
                Define el preset de entrega y completa la verificación humana de
                derechos (Sección 16 del PRD).
              </CardDescription>
            </CardHeader>

            <CardContent>
              {!canExport && (
                <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  Solo los roles <code className="font-mono">EDITOR</code>,{" "}
                  <code className="font-mono">CREATIVE_DIRECTOR</code> y{" "}
                  <code className="font-mono">PRODUCER_ADMIN</code> pueden
                  ensamblar exportaciones.
                </div>
              )}

              <form onSubmit={handleAssembleExport} className="space-y-4">
                <div className="space-y-2">
                  <Label>Preset de entrega *</Label>
                  <div className="space-y-2">
                    {EXPORT_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handlePresetSelect(p.id)}
                        disabled={!selectedEpisode.isExportable || isPending}
                        className={`w-full rounded-lg border p-3 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                          preset === p.id
                            ? "border-primary bg-primary/10"
                            : "border-border bg-background/50 hover:bg-accent/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            {p.label}
                          </span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {p.resolution}
                          </Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {p.description}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Destino de distribución</Label>
                  <Select
                    value={destination}
                    onValueChange={(v) =>
                      setDestination(v as ExportDestinationId)
                    }
                    disabled={!selectedEpisode.isExportable || isPending}
                  >
                    <SelectTrigger>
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
                  <p className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[10px] text-emerald-300">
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

                  {canApproveMaster && (
                    <label className="flex items-start gap-2.5 border-t border-border pt-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={approveImmediately}
                        onChange={(e) =>
                          setApproveImmediately(e.target.checked)
                        }
                        disabled={!selectedEpisode.isExportable || isPending}
                        className="mt-0.5 h-4 w-4 accent-indigo-500"
                      />
                      <span className="text-indigo-200 leading-relaxed">
                        Aprobar master inmediatamente y marcar episodio como{" "}
                        <code className="font-mono">EXPORTED</code>.
                      </span>
                    </label>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white"
                  disabled={
                    !selectedEpisode.isExportable ||
                    !canExport ||
                    !rightsConfirmed ||
                    !noCloningConfirmed ||
                    isPending
                  }
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Ensamblando paquete en studio-assets...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Ensamblar y Generar Paquete de Exportación
                    </>
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Export History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Film className="h-4 w-4 text-indigo-400" />
            Historial de Exportaciones y Paquetes ({data.exports.length})
          </CardTitle>
          <CardDescription>
            Descarga el Paquete de Trazabilidad (JSON) o el Master Slate desde
            el bucket privado <code className="font-mono">studio-assets</code>,
            o inspecciona el manifiesto completo.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {data.exports.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
              Todavía no se han generado exportaciones. Selecciona un episodio
              aprobado arriba para generar el primer master v1.
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {data.exports.map((item) => {
                const row = item.exportRow;
                return (
                  <div
                    key={row.id}
                    className="flex flex-col justify-between gap-4 p-4 lg:flex-row lg:items-center"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {item.projectTitle} · EP #{item.episodeNumber}
                        </Badge>
                        <Badge variant="default" className="font-mono text-xs">
                          Master v{row.version_number}
                        </Badge>
                        <Badge
                          variant={exportStatusVariant(row.status)}
                          className="font-mono text-[10px]"
                        >
                          {row.status}
                        </Badge>
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {row.preset} · {row.resolution}
                        </Badge>
                      </div>

                      <p className="text-sm font-medium text-foreground">
                        {item.episodeTitle}
                      </p>

                      <p className="font-mono text-[11px] text-muted-foreground">
                        Destino: {row.destination} · Duración:{" "}
                        {formatDuration(row.duration_sec)} · Generado:{" "}
                        {new Date(row.created_at).toLocaleString("es-MX", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {row.status === "VALIDATING" && canApproveMaster && (
                        <Button
                          type="button"
                          size="sm"
                          className="bg-emerald-600 hover:bg-emerald-500 text-white"
                          onClick={() => handleApproveMaster(item)}
                          disabled={isPending}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Aprobar Master
                        </Button>
                      )}

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setInspectExport(item)}
                      >
                        <FileJson className="h-3.5 w-3.5" />
                        Ver Manifiesto
                      </Button>

                      {item.signedBundleUrl && (
                        <Button asChild size="sm" variant="outline">
                          <a
                            href={item.signedBundleUrl}
                            target="_blank"
                            rel="noreferrer"
                            download={`export-v${row.version_number}-bundle.json`}
                          >
                            <Download className="h-3.5 w-3.5" />
                            JSON
                          </a>
                        </Button>
                      )}

                      {item.signedMasterUrl && (
                        <Button asChild size="sm" variant="secondary">
                          <a
                            href={item.signedMasterUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            Master
                          </a>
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

      {/* Manifest Inspector Modal */}
      <Dialog
        open={Boolean(inspectExport)}
        onOpenChange={(open) => !open && setInspectExport(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Manifiesto de Producción · Master v
              {inspectExport?.exportRow.version_number}
            </DialogTitle>
            <DialogDescription>
              Trazabilidad integral AC-09 / Sección 18: activos, licencias,
              prompts, proveedores, costos y aprobaciones.
            </DialogDescription>
          </DialogHeader>

          {inspectExport?.signedMasterUrl && (
            <div className="overflow-hidden rounded-lg border border-border bg-black/50 p-2 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={inspectExport.signedMasterUrl}
                alt={`Master slate v${inspectExport.exportRow.version_number}`}
                className="max-h-64 rounded object-contain"
              />
            </div>
          )}

          <pre className="max-h-[420px] overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-[11px] leading-relaxed text-indigo-100">
            {inspectExport
              ? JSON.stringify(inspectExport.exportRow.metadata, null, 2)
              : ""}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
