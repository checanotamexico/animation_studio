"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileCode2, Loader2, Plus, Trash2 } from "lucide-react";
import {
  createPromptTemplateAction,
  deletePromptTemplateAction,
  type ProductionActionResult,
} from "@/app/actions/production";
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
  DialogTrigger,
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
import {
  getDefaultModelForProvider,
  PROMPT_TEMPLATE_VARIABLES,
  type ProviderAvailabilityInfo,
} from "@/lib/ai/providers";
import { TASK_TYPE_LABELS } from "@/lib/domain/metadata";
import type { GenerationTaskType, Tables } from "@/types/database";

const INITIAL_STATE: ProductionActionResult = {};

export function PromptTemplatesManager({
  workspaceId,
  activeProjectId,
  projects,
  templates,
  providers,
  canEdit,
}: {
  workspaceId: string;
  activeProjectId?: string;
  projects: Array<{ id: string; title: string }>;
  templates: Tables<"prompt_templates">[];
  providers: ProviderAvailabilityInfo[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [taskType, setTaskType] = useState<GenerationTaskType>("IMAGE_CONCEPT");
  const [scopeProjectId, setScopeProjectId] = useState<string>(
    activeProjectId ?? "workspace",
  );
  const [defaultProvider, setDefaultProvider] = useState<string>("mock-studio");
  const [defaultModel, setDefaultModel] = useState<string>("mock-studio-v1");
  const [templateBody, setTemplateBody] = useState<string>(
    "Estilo: {{project_style}}\nEscena: {{scene_description}}\nAcción: {{scene_action}}\nRasgos bloqueados:\n{{character_traits}}\nActivos fijados: {{linked_assets}}",
  );
  const [typeFilter, setTypeFilter] = useState<"ALL" | GenerationTaskType>("ALL");
  const [isDeleting, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [state, formAction, isPending] = useActionState(
    createPromptTemplateAction,
    INITIAL_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      setOpen(false);
      router.refresh();
    }
  }, [state.success, router]);

  const projectMap = new Map(projects.map((p) => [p.id, p.title]));
  const filteredTemplates =
    typeFilter === "ALL"
      ? templates
      : templates.filter((t) => t.task_type === typeFilter);

  function insertVariable(variableKey: string) {
    setTemplateBody((prev) =>
      prev ? `${prev}${prev.endsWith(" ") || prev.endsWith("\n") ? "" : " "}${variableKey}` : variableKey,
    );
  }

  function handleProviderChange(nextProv: string) {
    setDefaultProvider(nextProv);
    setDefaultModel(getDefaultModelForProvider(nextProv, taskType, providers));
  }

  function handleTaskTypeChange(nextType: GenerationTaskType) {
    setTaskType(nextType);
    setDefaultModel(getDefaultModelForProvider(defaultProvider, nextType, providers));
  }

  function handleDelete(templateId: string) {
    setDeleteError(null);
    startDelete(async () => {
      const res = await deletePromptTemplateAction({ workspaceId, templateId });
      if (res.error) setDeleteError(res.error);
      else router.refresh();
    });
  }

  const activeProviderModels =
    providers
      .find((p) => p.provider === defaultProvider)
      ?.models.filter((m) => m.supportedTaskTypes.includes(taskType)) ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            ["ALL", "IMAGE_CONCEPT", "TEXT_SCRIPT", "VOICE_AUDIO", "VIDEO_CLIP"] as const
          ).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                typeFilter === t
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              {t === "ALL" ? "Todas" : TASK_TYPE_LABELS[t]}
            </button>
          ))}
        </div>

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button disabled={!canEdit}>
              <Plus className="h-4 w-4" />
              Nueva Plantilla
            </Button>
          </DialogTrigger>

          <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Nueva Plantilla de Prompt</DialogTitle>
              <DialogDescription>
                Crea plantillas reutilizables con variables dinámicas que se
                autocompletan desde cada escena y sus personajes vinculados.
              </DialogDescription>
            </DialogHeader>

            {state.error && (
              <div
                role="alert"
                className="rounded-lg border border-red-600/35 bg-red-50 p-3 text-sm text-red-800"
              >
                {state.error}
              </div>
            )}

            <form ref={formRef} action={formAction} className="space-y-4">
              <input type="hidden" name="workspaceId" value={workspaceId} />
              <input type="hidden" name="projectId" value={scopeProjectId} />
              <input type="hidden" name="taskType" value={taskType} />
              <input
                type="hidden"
                name="defaultProvider"
                value={defaultProvider}
              />
              <input type="hidden" name="defaultModel" value={defaultModel} />

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="tpl-name">Nombre de la plantilla *</Label>
                  <Input
                    id="tpl-name"
                    name="name"
                    placeholder="Ej. Concept Art Estudio 3D Michinoticiero"
                    required
                    minLength={2}
                    disabled={isPending}
                  />
                </div>

                <div className="space-y-2">
                  <Label>Tipo de tarea *</Label>
                  <Select
                    value={taskType}
                    onValueChange={(v) =>
                      handleTaskTypeChange(v as GenerationTaskType)
                    }
                    disabled={isPending}
                  >
                    <SelectTrigger aria-label="Tipo de tarea">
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
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label>Alcance</Label>
                  <Select
                    value={scopeProjectId}
                    onValueChange={setScopeProjectId}
                    disabled={isPending}
                  >
                    <SelectTrigger aria-label="Alcance">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="workspace">
                        Todo el Workspace
                      </SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Proveedor por defecto</Label>
                  <Select
                    value={defaultProvider}
                    onValueChange={handleProviderChange}
                    disabled={isPending}
                  >
                    <SelectTrigger aria-label="Proveedor por defecto">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {providers.map((p) => (
                        <SelectItem key={p.provider} value={p.provider}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Modelo por defecto</Label>
                  <Select
                    value={defaultModel}
                    onValueChange={setDefaultModel}
                    disabled={isPending}
                  >
                    <SelectTrigger aria-label="Modelo por defecto">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {activeProviderModels.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="tpl-body">Cuerpo de la plantilla *</Label>
                <div className="flex flex-wrap gap-1.5">
                  {PROMPT_TEMPLATE_VARIABLES.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => insertVariable(v.key)}
                      className="rounded border border-border bg-secondary/80 px-2 py-0.5 font-mono text-[11px] text-[#B84312] hover:border-primary cursor-pointer"
                      title={`Insertar ${v.label}`}
                    >
                      + {v.key}
                    </button>
                  ))}
                </div>
                <Textarea
                  id="tpl-body"
                  name="templateBody"
                  rows={6}
                  value={templateBody}
                  onChange={(e) => setTemplateBody(e.target.value)}
                  className="font-mono text-xs leading-relaxed"
                  required
                  minLength={10}
                  disabled={isPending}
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOpen(false)}
                  disabled={isPending}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={isPending}>
                  {isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Guardando...
                    </>
                  ) : (
                    "Guardar plantilla"
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {deleteError && (
        <div className="rounded-lg border border-red-600/35 bg-red-50 p-3 text-sm text-red-800">
          {deleteError}
        </div>
      )}

      {filteredTemplates.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <FileCode2 className="mb-3 h-8 w-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              Aún no hay plantillas de prompts para este filtro
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Crea plantillas con variables como{" "}
              <code className="font-mono">{"{{scene_description}}"}</code> y{" "}
              <code className="font-mono">{"{{character_traits}}"}</code> para
              estandarizar la generación IA en tus escenas.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredTemplates.map((tpl) => (
            <Card key={tpl.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="default" className="font-mono text-[10px]">
                        {tpl.task_type}
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {tpl.project_id
                          ? (projectMap.get(tpl.project_id) ?? "Proyecto")
                          : "Workspace"}
                      </Badge>
                    </div>
                    <CardTitle className="text-base">{tpl.name}</CardTitle>
                    <CardDescription className="font-mono text-[11px]">
                      {tpl.default_provider} · {tpl.default_model}
                    </CardDescription>
                  </div>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-red-700"
                      onClick={() => handleDelete(tpl.id)}
                      disabled={isDeleting}
                      title="Eliminar plantilla"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-background/60 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                  {tpl.template_body}
                </pre>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
