"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertOctagon,
  ArrowRight,
  Box,
  CheckCircle2,
  Clapperboard,
  Clock,
  Filter,
  Sparkles,
} from "lucide-react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ASSET_TYPE_LABELS, formatDuration } from "@/lib/domain/metadata";
import type { ReviewInboxData } from "@/lib/review/queries";
import type { SceneStatus } from "@/types/database";

type SceneFilterStatus =
  | "PENDING"
  | "IN_REVIEW"
  | "CHANGES_REQUESTED"
  | "APPROVED"
  | "ALL";

function sceneBadgeVariant(status: SceneStatus) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "IN_REVIEW":
      return "warning" as const;
    case "CHANGES_REQUESTED":
      return "destructive" as const;
    case "GENERATING":
    case "READY_TO_GENERATE":
      return "default" as const;
    default:
      return "secondary" as const;
  }
}

export function ReviewInboxClient({
  data,
}: {
  data: ReviewInboxData;
}) {
  const [activeTab, setActiveTab] = useState<"scenes" | "assets">("scenes");
  const [episodeFilter, setEpisodeFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<SceneFilterStatus>("ALL");
  const [onlyCritical, setOnlyCritical] = useState<boolean>(false);

  const inReviewScenesCount = data.scenes.filter(
    (s) => s.scene.status === "IN_REVIEW",
  ).length;
  const changesRequestedCount = data.scenes.filter(
    (s) => s.scene.status === "CHANGES_REQUESTED",
  ).length;

  const filteredScenes = data.scenes.filter((item) => {
    if (episodeFilter !== "ALL" && item.episodeId !== episodeFilter) {
      return false;
    }
    if (onlyCritical && item.openCriticalCount === 0) {
      return false;
    }
    if (statusFilter === "PENDING") {
      return (
        item.scene.status === "IN_REVIEW" ||
        item.scene.status === "CHANGES_REQUESTED"
      );
    }
    if (statusFilter !== "ALL" && item.scene.status !== statusFilter) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Escenas en Revisión
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-amber-400">
              {inReviewScenesCount}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Estado <code className="font-mono">IN_REVIEW</code>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Cambios Solicitados
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-orange-400">
              {changesRequestedCount}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Estado <code className="font-mono">CHANGES_REQUESTED</code>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Activos en Revisión
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-indigo-400">
              {data.inReviewAssets.length}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Pendientes de aprobación FR-011
            </p>
          </CardContent>
        </Card>

        <Card
          className={
            data.openCriticalTotal > 0 ? "border-red-500/40" : undefined
          }
        >
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Bloqueos CRITICAL
            </CardTitle>
            <AlertOctagon
              className={`h-4 w-4 ${
                data.openCriticalTotal > 0
                  ? "text-red-400"
                  : "text-emerald-400"
              }`}
            />
          </CardHeader>
          <CardContent>
            <p
              className={`text-2xl font-bold ${
                data.openCriticalTotal > 0
                  ? "text-red-400"
                  : "text-emerald-400"
              }`}
            >
              {data.openCriticalTotal}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Defectos críticos abiertos (FR-022)
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("scenes")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "scenes"
              ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/35"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Clapperboard className="h-4 w-4" />
          Escenas para Revisión
          <Badge variant="outline" className="font-mono text-[10px]">
            {data.scenes.length}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("assets")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "assets"
              ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/35"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Box className="h-4 w-4" />
          Activos en Revisión
          <Badge variant="outline" className="font-mono text-[10px]">
            {data.inReviewAssets.length}
          </Badge>
        </button>
      </div>

      {activeTab === "scenes" ? (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-3.5 lg:flex-row lg:items-center">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: "Todas" },
                  { id: "PENDING", label: "Pendientes" },
                  { id: "IN_REVIEW", label: "IN_REVIEW" },
                  { id: "CHANGES_REQUESTED", label: "CHANGES_REQUESTED" },
                  { id: "APPROVED", label: "APPROVED" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    statusFilter === opt.id
                      ? "border-primary bg-primary/15 text-indigo-200"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="w-56">
                <Select value={episodeFilter} onValueChange={setEpisodeFilter}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Filtrar por episodio" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Todos los episodios</SelectItem>
                    {data.episodes.map((ep) => (
                      <SelectItem key={ep.id} value={ep.id}>
                        EP #{ep.number} · {ep.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <button
                type="button"
                onClick={() => setOnlyCritical((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors cursor-pointer ${
                  onlyCritical
                    ? "border-red-500/60 bg-red-500/15 text-red-200"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                Solo bloqueos críticos
              </button>
            </div>
          </div>

          {filteredScenes.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <CheckCircle2 className="mb-3 h-8 w-8 text-emerald-400" />
                <p className="text-sm font-medium">
                  No hay escenas que coincidan con este filtro
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Cambia el filtro de estado o genera salidas IA en las escenas
                  de tu episodio para revisarlas aquí.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border bg-card">
              {filteredScenes.map((item) => (
                <div
                  key={item.scene.id}
                  className="flex flex-col justify-between gap-4 p-4 lg:flex-row lg:items-center"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {item.projectTitle} · EP #{item.episodeNumber}
                      </Badge>
                      <Badge variant="default" className="font-mono text-xs">
                        Escena #{item.scene.order_index}
                      </Badge>
                      <Badge
                        variant={sceneBadgeVariant(item.scene.status)}
                        className="font-mono text-[10px]"
                      >
                        {item.scene.status}
                      </Badge>
                      {item.openCriticalCount > 0 && (
                        <Badge
                          variant="destructive"
                          className="font-mono text-[10px]"
                        >
                          <AlertOctagon className="mr-1 h-3 w-3" />
                          {item.openCriticalCount} CRITICAL
                        </Badge>
                      )}
                      {item.approvedGenerationTaskId && (
                        <Badge variant="success" className="font-mono text-[10px]">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Salida fijada
                        </Badge>
                      )}
                    </div>

                    <p className="text-sm font-medium text-foreground">
                      {item.scene.description || "Escena sin descripción"}
                    </p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                        {item.completedTasksCount} salida(s) completada(s) /{" "}
                        {item.totalTasksCount} intento(s)
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock className="h-3.5 w-3.5" />
                        {formatDuration(item.scene.duration_sec)}
                      </span>
                      {item.qaRecommended && (
                        <Badge variant="outline">Recomendada por QA</Badge>
                      )}
                      {item.latestReview?.comments && (
                        <span className="truncate max-w-md italic">
                          Última nota: &ldquo;{item.latestReview.comments}&rdquo;
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button asChild size="sm">
                      <Link
                        href={`/dashboard/projects/${item.projectId}/review/scenes/${item.scene.id}`}
                      >
                        Estación de revisión
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Assets IN_REVIEW Tab */
        <div>
          {data.inReviewAssets.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <Box className="mb-3 h-8 w-8 text-emerald-400" />
                <p className="text-sm font-medium">
                  Sin activos pendientes en estado IN_REVIEW
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Cuando un diseñador envíe una versión de activo a revisión,
                  aparecerá aquí para su aprobación inmutable FR-011.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border bg-card">
              {data.inReviewAssets.map(({ asset, projectId, projectTitle }) => (
                <div
                  key={asset.id}
                  className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {projectTitle}
                      </Badge>
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {ASSET_TYPE_LABELS[asset.type]}
                      </Badge>
                      <Badge variant="warning" className="font-mono text-[10px]">
                        v{asset.version_number} · IN_REVIEW
                      </Badge>
                    </div>
                    <p className="text-sm font-medium text-foreground">
                      {asset.name}
                    </p>
                    <CardDescription className="font-mono text-[11px]">
                      {asset.format ?? "archivo"} · Actualizado{" "}
                      {new Date(asset.updated_at).toLocaleString("es-MX", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </CardDescription>
                  </div>

                  <Button asChild size="sm" variant="outline">
                    <Link
                      href={`/dashboard/projects/${projectId}/assets/${asset.asset_group_id}`}
                    >
                      Revisar y aprobar activo
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
