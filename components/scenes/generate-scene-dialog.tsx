"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Coins,
  Loader2,
  Sparkles,
  Wand2,
} from "lucide-react";
import { createGenerationTaskAction } from "@/app/actions/production";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
  estimateClientCostUsd,
  getDefaultModelForProvider,
  interpolatePromptTemplate,
  type ProviderAvailabilityInfo,
} from "@/lib/ai/providers";
import { TASK_TYPE_LABELS } from "@/lib/domain/metadata";
import type { GenerationTaskType, Tables } from "@/types/database";

export interface SceneGenerationContext {
  sceneId: string;
  orderIndex: number;
  description: string;
  action: string;
  dialogue: string;
  linkedAssetsSummary: string;
  characterTraitsSummary: string;
}

export function GenerateSceneDialog({
  projectId,
  projectStyle,
  episodeId,
  episodeTitle,
  scene,
  promptTemplates,
  providers,
  disabled,
}: {
  projectId: string;
  projectStyle: string;
  episodeId: string;
  episodeTitle: string;
  scene: SceneGenerationContext;
  promptTemplates: Tables<"prompt_templates">[];
  providers: ProviderAvailabilityInfo[];
  disabled: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const [taskType, setTaskType] = useState<GenerationTaskType>("IMAGE_CONCEPT");
  const [provider, setProvider] = useState<string>("mock-studio");
  const [model, setModel] = useState<string>("mock-studio-v1");
  const [templateId, setTemplateId] = useState<string>("none");
  const [prompt, setPrompt] = useState<string>(() => buildDefaultPrompt());
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    generateClientKey(scene.sceneId),
  );
  const [error, setError] = useState<string | null>(null);
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);

  function generateClientKey(sceneId: string) {
    const rand = Math.random().toString(36).slice(2, 10);
    return `ui:${sceneId.slice(0, 8)}:${Date.now()}:${rand}`;
  }

  function buildDefaultPrompt() {
    const lines = [
      `Escena #${scene.orderIndex} (${episodeTitle}) — Estilo: ${projectStyle}`,
      `Locación / Descripción: ${scene.description || "Sin descripción"}`,
    ];
    if (scene.action) lines.push(`Acción visual: ${scene.action}`);
    if (scene.dialogue) lines.push(`Diálogo / Locución: ${scene.dialogue}`);
    if (scene.characterTraitsSummary) {
      lines.push(`Rasgos bloqueados de personajes:\n${scene.characterTraitsSummary}`);
    }
    if (scene.linkedAssetsSummary) {
      lines.push(`Activos fijados en escena: ${scene.linkedAssetsSummary}`);
    }
    return lines.join("\n");
  }

  const compatibleProviders = useMemo(() => {
    return providers.filter((p) =>
      p.models.some((m) => m.supportedTaskTypes.includes(taskType)),
    );
  }, [providers, taskType]);

  const activeProviderEntry = useMemo(
    () => compatibleProviders.find((p) => p.provider === provider) ?? compatibleProviders[0],
    [compatibleProviders, provider],
  );

  const compatibleModels = useMemo(() => {
    return (
      activeProviderEntry?.models.filter((m) =>
        m.supportedTaskTypes.includes(taskType),
      ) ?? []
    );
  }, [activeProviderEntry, taskType]);

  const matchingTemplates = useMemo(
    () => promptTemplates.filter((t) => t.task_type === taskType),
    [promptTemplates, taskType],
  );

  const estimatedCost = useMemo(
    () => estimateClientCostUsd(provider, model, taskType, prompt.length),
    [provider, model, taskType, prompt.length],
  );

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setError(null);
      setCreatedTaskId(null);
      setIdempotencyKey(generateClientKey(scene.sceneId));
      if (!prompt.trim()) {
        setPrompt(buildDefaultPrompt());
      }
    }
  }

  function handleTaskTypeChange(nextType: GenerationTaskType) {
    setTaskType(nextType);
    setTemplateId("none");

    const nextProviderEntry =
      providers.find(
        (p) =>
          p.provider === provider &&
          p.configured &&
          p.models.some((m) => m.supportedTaskTypes.includes(nextType)),
      ) ??
      providers.find(
        (p) =>
          p.configured &&
          p.models.some((m) => m.supportedTaskTypes.includes(nextType)),
      ) ??
      providers[0];

    if (nextProviderEntry) {
      setProvider(nextProviderEntry.provider);
      setModel(getDefaultModelForProvider(nextProviderEntry.provider, nextType));
    }
  }

  function handleProviderChange(nextProvider: string) {
    setProvider(nextProvider);
    setModel(getDefaultModelForProvider(nextProvider, taskType));
  }

  function handleTemplateChange(nextTemplateId: string) {
    setTemplateId(nextTemplateId);
    if (nextTemplateId === "none") return;

    const tpl = promptTemplates.find((t) => t.id === nextTemplateId);
    if (!tpl) return;

    const interpolated = interpolatePromptTemplate(tpl.template_body, {
      sceneDescription: scene.description,
      sceneAction: scene.action,
      sceneDialogue: scene.dialogue,
      characterTraits: scene.characterTraitsSummary,
      linkedAssets: scene.linkedAssetsSummary,
      episodeTitle,
      projectStyle,
    });
    setPrompt(interpolated);

    const tplProvider = providers.find(
      (p) => p.provider === tpl.default_provider && p.configured,
    );
    if (tplProvider) {
      setProvider(tplProvider.provider);
      const validModel = tplProvider.models.find(
        (m) =>
          m.id === tpl.default_model &&
          m.supportedTaskTypes.includes(taskType),
      );
      setModel(
        validModel?.id ??
          getDefaultModelForProvider(tplProvider.provider, taskType),
      );
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    startTransition(async () => {
      const res = await createGenerationTaskAction({
        projectId,
        episodeId,
        sceneId: scene.sceneId,
        taskType,
        provider,
        model,
        prompt,
        templateId: templateId === "none" ? null : templateId,
        idempotencyKey,
      });

      if (res.error) {
        setError(res.error);
      } else {
        setCreatedTaskId(res.taskId ?? "created");
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          className="bg-indigo-600 hover:bg-indigo-500 text-white"
          disabled={disabled}
          title={
            disabled
              ? "Tu rol actual no tiene permisos para lanzar generaciones IA"
              : "Generar concepto, guion, audio o clip para esta escena"
          }
        >
          <Sparkles className="h-3.5 w-3.5" />
          Generar con IA
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-indigo-400" />
            Lanzar Generación IA · Escena #{scene.orderIndex}
          </DialogTitle>
          <DialogDescription>
            Ejecución asíncrona en cola con adaptadores sustituibles (FR-015) y
            control de idempotencia. Puedes cerrar el navegador y la tarea
            terminará en el servidor (NFR-005).
          </DialogDescription>
        </DialogHeader>

        {createdTaskId ? (
          <div className="space-y-4 py-3">
            <div className="flex items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Tarea encolada y procesamiento iniciado en segundo plano
                </p>
                <p className="text-xs text-emerald-200/85">
                  ID de tarea:{" "}
                  <code className="font-mono">{createdTaskId.slice(0, 8)}…</code>{" "}
                  · Proveedor: <code className="font-mono">{provider}</code> (
                  <code className="font-mono">{model}</code>)
                </p>
                <p className="text-xs text-emerald-200/80">
                  El worker actualizará el estado automáticamente a{" "}
                  <code className="font-mono">COMPLETED</code> (o{" "}
                  <code className="font-mono">FAILED</code>) y registrará costos
                  y auditoría.
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                Seguir en episodio
              </Button>
              <Button asChild>
                <Link href={`/dashboard/projects/${projectId}/production`}>
                  Abrir Monitor de Producción
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
              >
                {error}
              </div>
            )}

            {/* Task Type & Provider */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Tipo de generación *</Label>
                <Select
                  value={taskType}
                  onValueChange={(v) =>
                    handleTaskTypeChange(v as GenerationTaskType)
                  }
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(
                      [
                        "IMAGE_CONCEPT",
                        "TEXT_SCRIPT",
                        "VOICE_AUDIO",
                        "VIDEO_CLIP",
                      ] as const
                    ).map((t) => (
                      <SelectItem key={t} value={t}>
                        {TASK_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Proveedor IA (FR-015) *</Label>
                <Select
                  value={provider}
                  onValueChange={handleProviderChange}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {compatibleProviders.map((p) => (
                      <SelectItem
                        key={p.provider}
                        value={p.provider}
                        disabled={!p.configured}
                      >
                        {p.label}
                        {!p.configured ? ` (Requiere ${p.requiresEnvKey})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Modelo *</Label>
                <Select
                  value={model}
                  onValueChange={setModel}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {compatibleModels.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Plantilla de Prompt (FR-014 · opcional)</Label>
                <Select
                  value={templateId}
                  onValueChange={handleTemplateChange}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Sin plantilla" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      Sin plantilla (prompt libre)
                    </SelectItem>
                    {matchingTemplates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Prompt Editor */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="gen-prompt">Prompt de generación *</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs text-indigo-300"
                  onClick={() => setPrompt(buildDefaultPrompt())}
                  disabled={isPending}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Autocompletar contexto + personajes
                </Button>
              </div>
              <Textarea
                id="gen-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={7}
                required
                minLength={5}
                className="font-mono text-xs leading-relaxed"
                disabled={isPending}
              />
              <p className="text-[11px] text-muted-foreground">
                Tip de QA (FR-017): incluye{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-amber-300">
                  [SIMULATE_ERROR]
                </code>{" "}
                con <code className="font-mono">mock-studio</code> para simular
                un fallo controlado y probar reintentos sin perder historial.
              </p>
            </div>

            {/* Cost Estimate Banner (PRD 6.2) */}
            <div className="flex flex-col justify-between gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-3.5 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2.5">
                <Coins className="h-4 w-4 text-amber-300 shrink-0" />
                <div className="text-xs">
                  <p className="font-semibold text-foreground">
                    Estimación de Costo antes de ejecutar (PRD 6.2)
                  </p>
                  <p className="text-muted-foreground">
                    {provider} · {model} · {TASK_TYPE_LABELS[taskType]}
                  </p>
                </div>
              </div>
              <Badge variant="default" className="font-mono text-xs self-start sm:self-auto">
                ~${estimatedCost.toFixed(4)} USD
              </Badge>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={isPending}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending || !prompt.trim()}>
                {isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Encolando tarea...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Confirmar y generar
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
