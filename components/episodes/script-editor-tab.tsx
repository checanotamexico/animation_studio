"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  FilePlus2,
  History,
  Loader2,
  Lock,
  Save,
  Send,
  ShieldCheck,
} from "lucide-react";
import {
  approveScriptVersionAction,
  createScriptVersionAction,
  requestScriptChangesAction,
  submitScriptForReviewAction,
  updateScriptDraftAction,
} from "@/app/actions/scripts";
import { RequestChangesButton } from "@/components/review/request-changes-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { SCRIPT_STATUS_LABELS } from "@/lib/domain/metadata";
import type { ScriptStatus, Tables } from "@/types/database";

type ScriptRow = Tables<"scripts">;

function scriptStatusVariant(status: ScriptStatus) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "IN_REVIEW":
      return "warning" as const;
    case "OBSOLETE":
      return "outline" as const;
    default:
      return "secondary" as const;
  }
}

export function ScriptEditorTab({
  projectId,
  episodeId,
  episodeTitle,
  scripts,
  canEdit,
  canApprove,
  canRequestChanges,
}: {
  projectId: string;
  episodeId: string;
  episodeTitle: string;
  scripts: ScriptRow[];
  canEdit: boolean;
  canApprove: boolean;
  canRequestChanges: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState<string>(scripts[0]?.id ?? "new");
  const selectedScript = scripts.find((s) => s.id === selectedId) ?? null;

  const [title, setTitle] = useState<string>(
    selectedScript?.title ?? `Guion · ${episodeTitle}`,
  );
  const [content, setContent] = useState<string>(selectedScript?.content ?? "");
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  const maxVersion = scripts.reduce(
    (max, item) => Math.max(max, item.version_number),
    0,
  );
  const isLocked =
    selectedScript?.status === "APPROVED" ||
    selectedScript?.status === "OBSOLETE";

  function handleSelectVersion(nextId: string) {
    setFeedback(null);
    setSelectedId(nextId);
    const target = scripts.find((s) => s.id === nextId);
    if (target) {
      setTitle(target.title);
      setContent(target.content);
    } else {
      setTitle(`Guion · ${episodeTitle}`);
      setContent("");
    }
  }

  function handleSaveDraft() {
    if (!selectedScript) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await updateScriptDraftAction({
        projectId,
        episodeId,
        scriptId: selectedScript.id,
        title,
        content,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: `Borrador v${selectedScript.version_number} guardado correctamente.`,
        });
        router.refresh();
      }
    });
  }

  function handleSaveAsNewVersion() {
    setFeedback(null);
    startTransition(async () => {
      const res = await createScriptVersionAction({
        projectId,
        episodeId,
        title,
        content,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        if (res.scriptId) {
          setSelectedId(res.scriptId);
        }
        setFeedback({
          type: "success",
          message: `Nueva versión v${res.versionNumber} creada en estado DRAFT sin modificar el historial.`,
        });
        router.refresh();
      }
    });
  }

  function handleSubmitReview() {
    if (!selectedScript) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await submitScriptForReviewAction({
        projectId,
        episodeId,
        scriptId: selectedScript.id,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: `Versión v${selectedScript.version_number} enviada a revisión (IN_REVIEW).`,
        });
        router.refresh();
      }
    });
  }

  function handleApproveVersion() {
    if (!selectedScript) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await approveScriptVersionAction({
        projectId,
        episodeId,
        scriptId: selectedScript.id,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: `Versión v${selectedScript.version_number} APROBADA y bloqueada contra edición (FR-011).`,
        });
        router.refresh();
      }
    });
  }

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* Main Script Editor */}
      <Card className="lg:col-span-2">
        <CardHeader className="space-y-3">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <CardTitle className="text-base">
                Editor de Guion Versionado (FR-007)
              </CardTitle>
              <CardDescription>
                Cada versión relevante se conserva de forma histórica. Las
                versiones aprobadas quedan inmutables (FR-011).
              </CardDescription>
            </div>

            {scripts.length > 0 && (
              <div className="w-full sm:w-56">
                <Select
                  value={selectedId}
                  onValueChange={handleSelectVersion}
                  disabled={isPending}
                >
                  <SelectTrigger aria-label="Selector de versiones de guion">
                    <SelectValue placeholder="Versión" />
                  </SelectTrigger>
                  <SelectContent>
                    {scripts.map((sc) => (
                      <SelectItem key={sc.id} value={sc.id}>
                        v{sc.version_number} · {sc.status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {selectedScript && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Badge variant="outline" className="font-mono text-xs">
                v{selectedScript.version_number}
              </Badge>
              <Badge
                variant={scriptStatusVariant(selectedScript.status)}
                className="font-mono text-[11px]"
              >
                {selectedScript.status} ·{" "}
                {SCRIPT_STATUS_LABELS[selectedScript.status]}
              </Badge>
              <span className="text-xs text-muted-foreground">
                Actualizado:{" "}
                {new Date(selectedScript.updated_at).toLocaleString("es-MX", {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </span>
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {isLocked && selectedScript && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">
                  Versión v{selectedScript.version_number} bloqueada (
                  {selectedScript.status})
                </p>
                <p className="mt-0.5 text-emerald-200/80">
                  Por regla FR-011 no se puede sobrescribir una versión aprobada
                  u obsoleta. Edita el texto si deseas derivar cambios y haz
                  clic en{" "}
                  <strong>
                    &ldquo;Guardar como nueva versión (v{maxVersion + 1})&rdquo;
                  </strong>
                  .
                </p>
              </div>
            </div>
          )}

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

          <div className="space-y-2">
            <Label htmlFor="script-title">Título de la versión</Label>
            <Input
              id="script-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Guion Piloto - Borrador inicial"
              disabled={!canEdit || isPending}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="script-content">Contenido del guion</Label>
              <span className="font-mono text-[11px] text-muted-foreground">
                {wordCount} palabras · {content.length} caracteres
              </span>
            </div>
            <Textarea
              id="script-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={16}
              placeholder={
                "ESCENA 1 - INT. ESTUDIO DEL MICHINOTICIERO - DÍA\n\nDON BIGOTES (tras el escritorio, ajustándose la corbata)\n¡Buenas noches, comunidad felina! Hoy tenemos una exclusiva...\n"
              }
              className="font-mono text-sm leading-relaxed"
              disabled={!canEdit || isPending}
            />
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {selectedScript && !isLocked && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSaveDraft}
                  disabled={!canEdit || isPending}
                >
                  {isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Guardar borrador v{selectedScript.version_number}
                </Button>
              )}

              <Button
                type="button"
                onClick={handleSaveAsNewVersion}
                disabled={!canEdit || isPending || !content.trim()}
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FilePlus2 className="h-4 w-4" />
                )}
                Guardar como nueva versión (v{maxVersion + 1})
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedScript && selectedScript.status === "DRAFT" && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleSubmitReview}
                  disabled={!canEdit || isPending}
                >
                  <Send className="h-3.5 w-3.5" />
                  Enviar a revisión
                </Button>
              )}

              {selectedScript && selectedScript.status === "IN_REVIEW" && (
                <RequestChangesButton
                  itemLabel={`guion v${selectedScript.version_number}`}
                  disabled={!canRequestChanges || isPending}
                  disabledReason="Solo Producción, Dirección o QA piden cambios"
                  onSubmit={(comments) =>
                    requestScriptChangesAction({
                      projectId,
                      episodeId,
                      scriptId: selectedScript.id,
                      comments,
                    })
                  }
                  onDone={() => {
                    setFeedback({
                      type: "success",
                      message: `Cambios solicitados: v${selectedScript.version_number} vuelve a DRAFT.`,
                    });
                    router.refresh();
                  }}
                />
              )}

              {selectedScript &&
                selectedScript.status === "IN_REVIEW" && (
                  <Button
                    type="button"
                    variant="default"
                    className="bg-emerald-600 hover:bg-emerald-500 text-white"
                    onClick={handleApproveVersion}
                    disabled={!canApprove || isPending}
                    title={
                      !canApprove
                        ? "Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar guiones"
                        : undefined
                    }
                  >
                    <ShieldCheck className="h-4 w-4" />
                    Aprobar versión de guion
                  </Button>
                )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Version History Sidebar */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-indigo-400" />
            Historial de Versiones ({scripts.length})
          </CardTitle>
          <CardDescription>
            Selecciona cualquier versión para inspeccionarla o derivar una nueva
            rama en DRAFT.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {scripts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Aún no existen versiones guardadas. Escribe el guion y pulsa{" "}
              <strong>&ldquo;Guardar como nueva versión (v1)&rdquo;</strong>.
            </div>
          ) : (
            <div className="space-y-2">
              {scripts.map((sc) => {
                const isSelected = sc.id === selectedId;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => handleSelectVersion(sc.id)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "border-primary/60 bg-primary/10"
                        : "border-border bg-background/50 hover:bg-accent/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold">
                        v{sc.version_number}
                        {sc.status === "APPROVED" && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                      </span>
                      <Badge
                        variant={scriptStatusVariant(sc.status)}
                        className="font-mono text-[10px]"
                      >
                        {sc.status}
                      </Badge>
                    </div>
                    <p className="mt-1 truncate text-xs font-medium text-foreground">
                      {sc.title}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                      {new Date(sc.created_at).toLocaleString("es-MX", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
