"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  Link2,
  Loader2,
  Plus,
  Trash2,
  Unlink,
  Video,
} from "lucide-react";
import {
  createSceneAction,
  createShotAction,
  deleteSceneAction,
  deleteShotAction,
  linkAssetToSceneAction,
  reorderSceneAction,
  unlinkAssetFromSceneAction,
  updateSceneAction,
  type SceneActionState,
} from "@/app/actions/scenes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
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
  GenerateSceneDialog,
  type SceneGenerationContext,
} from "@/components/scenes/generate-scene-dialog";
import type { ProviderAvailabilityInfo } from "@/lib/ai/providers";
import {
  ASSET_TYPE_LABELS,
  formatDuration,
  SCENE_STATUS_ORDER,
} from "@/lib/domain/metadata";
import type { SceneStatus, Tables } from "@/types/database";

export interface SceneAssetOption {
  id: string;
  assetGroupId: string;
  name: string;
  type: Tables<"assets">["type"];
  versionNumber: number;
  status: Tables<"assets">["status"];
  characterName: string | null;
}

export interface SceneWithDetails extends Tables<"scenes"> {
  shots: Tables<"shots">[];
  linkedAssets: SceneAssetOption[];
  characterTraitsSummary: string;
}

const INITIAL_SCENE_STATE: SceneActionState = {};

function sceneStatusVariant(status: SceneStatus) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "IN_REVIEW":
    case "READY_TO_GENERATE":
      return "default" as const;
    case "CHANGES_REQUESTED":
      return "destructive" as const;
    case "GENERATING":
      return "warning" as const;
    default:
      return "secondary" as const;
  }
}

export function SceneBreakdownTab({
  projectId,
  projectStyle,
  episodeId,
  episodeTitle,
  targetDurationSec,
  scenes,
  availableAssets,
  promptTemplates,
  providers,
  canEdit,
  canGenerate,
}: {
  projectId: string;
  projectStyle: string;
  episodeId: string;
  episodeTitle: string;
  targetDurationSec: number | null;
  scenes: SceneWithDetails[];
  availableAssets: SceneAssetOption[];
  promptTemplates: Tables<"prompt_templates">[];
  providers: ProviderAvailabilityInfo[];
  canEdit: boolean;
  canGenerate: boolean;
}) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);
  const [createState, createFormAction, isCreating] = useActionState(
    createSceneAction,
    INITIAL_SCENE_STATE,
  );
  const createFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (createState.success) {
      createFormRef.current?.reset();
      setCreateOpen(false);
      router.refresh();
    }
  }, [createState.success, router]);

  const totalScenesDuration = scenes.reduce(
    (sum, sc) => sum + (sc.duration_sec ?? 0),
    0,
  );

  // Priorizar activos APPROVED primero en los selectores (FR-012)
  const sortedAssets = [...availableAssets].sort((a, b) => {
    const aApp = a.status === "APPROVED" ? 0 : 1;
    const bApp = b.status === "APPROVED" ? 0 : 1;
    if (aApp !== bApp) return aApp - bApp;
    if (a.type !== b.type) return a.type.localeCompare(b.type);
    if (a.name !== b.name) return a.name.localeCompare(b.name);
    return b.versionNumber - a.versionNumber;
  });

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <div>
            <span className="text-muted-foreground">Escenas: </span>
            <span className="font-mono font-semibold">{scenes.length}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Clock className="h-4 w-4 text-indigo-400" />
            <span className="text-muted-foreground">Duración acumulada:</span>
            <span className="font-mono font-semibold">
              {formatDuration(totalScenesDuration)}
            </span>
            {targetDurationSec ? (
              <span className="text-xs text-muted-foreground">
                / objetivo {formatDuration(targetDurationSec)}
              </span>
            ) : null}
          </div>
        </div>

        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button disabled={!canEdit}>
              <Plus className="h-4 w-4" />
              Agregar Escena
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-xl">
            <DialogHeader>
              <DialogTitle>Nueva Escena</DialogTitle>
              <DialogDescription>
                Se agregará al final del desglose (Escena #{scenes.length + 1}).
                Luego podrás reordenarla, añadir tomas y vincular versiones de
                activos.
              </DialogDescription>
            </DialogHeader>

            {createState.error && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
              >
                {createState.error}
              </div>
            )}

            <form
              ref={createFormRef}
              action={createFormAction}
              className="space-y-4"
            >
              <input type="hidden" name="projectId" value={projectId} />
              <input type="hidden" name="episodeId" value={episodeId} />

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="sc-desc">Descripción / Locación *</Label>
                  <Input
                    id="sc-desc"
                    name="description"
                    placeholder="Ej. INT. Estudio del Michinoticiero - Apertura"
                    required
                    minLength={2}
                    disabled={isCreating}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sc-dur">Duración (seg)</Label>
                  <Input
                    id="sc-dur"
                    name="durationSec"
                    type="number"
                    min={1}
                    max={7200}
                    placeholder="Ej. 25"
                    disabled={isCreating}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="sc-action">Acción visual</Label>
                <Textarea
                  id="sc-action"
                  name="action"
                  rows={2}
                  placeholder="Ej. Cámara hace zoom lento al escritorio; Don Bigotes acomoda sus papeles con la pata."
                  disabled={isCreating}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="sc-dialogue">Diálogo / Locución</Label>
                <Textarea
                  id="sc-dialogue"
                  name="dialogue"
                  rows={2}
                  placeholder="Ej. DON BIGOTES: ¡Buenas noches, Michi-audiencia!"
                  disabled={isCreating}
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(false)}
                  disabled={isCreating}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={isCreating}>
                  {isCreating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Guardando...
                    </>
                  ) : (
                    "Agregar escena"
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Scenes List */}
      {scenes.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <Video className="mb-3 h-8 w-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              Aún no hay escenas en este episodio
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Desglosa el guion en escenas ordenables, agrega tomas de cámara y
              vincula versiones específicas de Personajes, Escenarios y Props.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {scenes.map((scene, index) => (
            <SceneCard
              key={scene.id}
              projectId={projectId}
              projectStyle={projectStyle}
              episodeId={episodeId}
              episodeTitle={episodeTitle}
              scene={scene}
              isFirst={index === 0}
              isLast={index === scenes.length - 1}
              availableAssets={sortedAssets}
              promptTemplates={promptTemplates}
              providers={providers}
              canEdit={canEdit}
              canGenerate={canGenerate}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SceneCard({
  projectId,
  projectStyle,
  episodeId,
  episodeTitle,
  scene,
  isFirst,
  isLast,
  availableAssets,
  promptTemplates,
  providers,
  canEdit,
  canGenerate,
}: {
  projectId: string;
  projectStyle: string;
  episodeId: string;
  episodeTitle: string;
  scene: SceneWithDetails;
  isFirst: boolean;
  isLast: boolean;
  availableAssets: SceneAssetOption[];
  promptTemplates: Tables<"prompt_templates">[];
  providers: ProviderAvailabilityInfo[];
  canEdit: boolean;
  canGenerate: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Edit scene modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editDesc, setEditDesc] = useState(scene.description ?? "");
  const [editAction, setEditAction] = useState(scene.action ?? "");
  const [editDialogue, setEditDialogue] = useState(scene.dialogue ?? "");
  const [editDuration, setEditDuration] = useState(
    scene.duration_sec ? String(scene.duration_sec) : "",
  );
  const [editStatus, setEditStatus] = useState<SceneStatus>(scene.status);

  // Inline add shot state
  const [shotType, setShotType] = useState("");
  const [cameraLens, setCameraLens] = useState("");
  const [framing, setFraming] = useState("");
  const [shotDuration, setShotDuration] = useState("");

  // Asset link selector state
  const [selectedAssetId, setSelectedAssetId] = useState<string>("");

  const linkedIds = new Set(scene.linkedAssets.map((a) => a.id));
  const linkableAssets = availableAssets.filter((a) => !linkedIds.has(a.id));

  const generationContext: SceneGenerationContext = {
    sceneId: scene.id,
    orderIndex: scene.order_index,
    description: scene.description ?? "",
    action: scene.action ?? "",
    dialogue: scene.dialogue ?? "",
    linkedAssetsSummary: scene.linkedAssets
      .map((a) => `${a.name} (${a.type} v${a.versionNumber} ${a.status})`)
      .join(", "),
    characterTraitsSummary: scene.characterTraitsSummary,
  };

  function handleReorder(direction: "up" | "down") {
    setError(null);
    startTransition(async () => {
      const res = await reorderSceneAction({
        projectId,
        episodeId,
        sceneId: scene.id,
        direction,
      });
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  function handleDeleteScene() {
    setError(null);
    startTransition(async () => {
      const res = await deleteSceneAction({
        projectId,
        episodeId,
        sceneId: scene.id,
      });
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  function handleSaveSceneEdit() {
    setError(null);
    startTransition(async () => {
      const res = await updateSceneAction({
        projectId,
        episodeId,
        sceneId: scene.id,
        description: editDesc,
        action: editAction,
        dialogue: editDialogue,
        durationSec: editDuration,
        status: editStatus,
      });
      if (res.error) {
        setError(res.error);
      } else {
        setEditOpen(false);
        router.refresh();
      }
    });
  }

  function handleAddShot(e: React.FormEvent) {
    e.preventDefault();
    if (!shotType.trim()) return;
    setError(null);
    startTransition(async () => {
      const res = await createShotAction({
        projectId,
        episodeId,
        sceneId: scene.id,
        shotType,
        cameraLens,
        framing,
        durationSec: shotDuration,
      });
      if (res.error) {
        setError(res.error);
      } else {
        setShotType("");
        setCameraLens("");
        setFraming("");
        setShotDuration("");
        router.refresh();
      }
    });
  }

  function handleDeleteShot(shotId: string) {
    setError(null);
    startTransition(async () => {
      const res = await deleteShotAction({
        projectId,
        episodeId,
        sceneId: scene.id,
        shotId,
      });
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  function handleLinkAsset() {
    if (!selectedAssetId) return;
    setError(null);
    startTransition(async () => {
      const res = await linkAssetToSceneAction({
        projectId,
        episodeId,
        sceneId: scene.id,
        assetId: selectedAssetId,
      });
      if (res.error) {
        setError(res.error);
      } else {
        setSelectedAssetId("");
        router.refresh();
      }
    });
  }

  function handleUnlinkAsset(assetId: string) {
    setError(null);
    startTransition(async () => {
      const res = await unlinkAssetFromSceneAction({
        projectId,
        episodeId,
        sceneId: scene.id,
        assetId,
      });
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="font-mono text-xs">
                Escena #{scene.order_index}
              </Badge>
              <Badge
                variant={sceneStatusVariant(scene.status)}
                className="font-mono text-[10px]"
              >
                {scene.status}
              </Badge>
              <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                {formatDuration(scene.duration_sec)}
              </span>
            </div>
            <CardTitle className="text-base">
              {scene.description || "Escena sin descripción"}
            </CardTitle>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button asChild size="sm" variant="outline">
              <Link
                href={`/dashboard/projects/${projectId}/review/scenes/${scene.id}`}
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Revisar
              </Link>
            </Button>

            <GenerateSceneDialog
              projectId={projectId}
              projectStyle={projectStyle}
              episodeId={episodeId}
              episodeTitle={episodeTitle}
              scene={generationContext}
              promptTemplates={promptTemplates}
              providers={providers}
              disabled={!canGenerate}
            />

            {canEdit && (
              <>
                <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => handleReorder("up")}
                disabled={isFirst || isPending}
                title="Subir orden"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => handleReorder("down")}
                disabled={isLast || isPending}
                title="Bajar orden"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>

              <Dialog open={editOpen} onOpenChange={setEditOpen}>
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isPending}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Editar
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-xl">
                  <DialogHeader>
                    <DialogTitle>Editar Escena #{scene.order_index}</DialogTitle>
                    <DialogDescription>
                      Actualiza la descripción, acción, diálogo, duración y
                      estado de la escena.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Estado</Label>
                        <Select
                          value={editStatus}
                          onValueChange={(v) => setEditStatus(v as SceneStatus)}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SCENE_STATUS_ORDER.map((st) => (
                              <SelectItem key={st} value={st}>
                                {st}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Duración (seg)</Label>
                        <Input
                          type="number"
                          min={1}
                          value={editDuration}
                          onChange={(e) => setEditDuration(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Descripción / Locación</Label>
                      <Input
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Acción</Label>
                      <Textarea
                        rows={2}
                        value={editAction}
                        onChange={(e) => setEditAction(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Diálogo</Label>
                      <Textarea
                        rows={2}
                        value={editDialogue}
                        onChange={(e) => setEditDialogue(e.target.value)}
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditOpen(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="button"
                      onClick={handleSaveSceneEdit}
                      disabled={isPending}
                    >
                      Guardar cambios
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 text-red-400 hover:text-red-300"
                  onClick={handleDeleteScene}
                  disabled={isPending}
                  title="Eliminar escena"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {/* Action & Dialogue */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-border bg-background/50 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Acción Visual
            </p>
            <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-foreground">
              {scene.action || "Sin acción especificada."}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-background/50 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Diálogo / Locución
            </p>
            <p className="mt-1 whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground">
              {scene.dialogue || "Sin diálogo."}
            </p>
          </div>
        </div>

        {/* Linked Assets (FR-012) */}
        <div className="space-y-3 rounded-lg border border-border bg-background/40 p-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-indigo-400" />
              <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Activos Fijados en Escena (FR-012)
              </h4>
              <Badge variant="outline" className="font-mono text-[10px]">
                {scene.linkedAssets.length}
              </Badge>
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={selectedAssetId}
                  onValueChange={setSelectedAssetId}
                  disabled={isPending || linkableAssets.length === 0}
                >
                  <SelectTrigger className="h-8 w-72 text-xs">
                    <SelectValue
                      placeholder={
                        linkableAssets.length === 0
                          ? "Sin activos disponibles"
                          : "Seleccionar activo + versión..."
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {linkableAssets.map((asset) => (
                      <SelectItem key={asset.id} value={asset.id}>
                        {asset.status === "APPROVED" ? "✓ " : "○ "}
                        [{ASSET_TYPE_LABELS[asset.type]}] {asset.name} (v
                        {asset.versionNumber} · {asset.status})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleLinkAsset}
                  disabled={!selectedAssetId || isPending}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Vincular
                </Button>
              </div>
            )}
          </div>

          {scene.linkedAssets.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Ningún activo vinculado aún. Selecciona una versión específica
              (preferentemente <code className="font-mono">APPROVED</code>) para
              fijar la continuidad visual de esta escena.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {scene.linkedAssets.map((asset) => (
                <div
                  key={asset.id}
                  className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                    asset.status === "APPROVED"
                      ? "border-emerald-500/35 bg-emerald-500/10"
                      : "border-amber-500/35 bg-amber-500/10"
                  }`}
                >
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {asset.type}
                  </Badge>
                  <Link
                    href={`/dashboard/projects/${projectId}/assets/${asset.assetGroupId}`}
                    className="font-medium text-foreground hover:underline"
                  >
                    {asset.name}
                  </Link>
                  <Badge
                    variant={
                      asset.status === "APPROVED" ? "success" : "warning"
                    }
                    className="font-mono text-[10px]"
                  >
                    {asset.status === "APPROVED" && (
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                    )}
                    v{asset.versionNumber} · {asset.status}
                  </Badge>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleUnlinkAsset(asset.id)}
                      disabled={isPending}
                      className="text-muted-foreground hover:text-red-300 cursor-pointer"
                      title="Desvincular activo"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Shots Manager (FR-008) */}
        <div className="space-y-3 rounded-lg border border-border bg-background/40 p-4">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-sky-400" />
            <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
              Tomas / Shots ({scene.shots.length})
            </h4>
          </div>

          {scene.shots.length > 0 && (
            <div className="divide-y divide-border rounded-md border border-border bg-background/60">
              {scene.shots.map((shot, idx) => (
                <div
                  key={shot.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-muted-foreground">
                      T{idx + 1}
                    </span>
                    <span className="font-medium text-foreground">
                      {shot.shot_type}
                    </span>
                    {shot.camera_lens && (
                      <Badge variant="outline" className="font-mono text-[10px]">
                        Lente: {shot.camera_lens}
                      </Badge>
                    )}
                    {shot.framing && (
                      <span className="text-muted-foreground">
                        Encuadre: {shot.framing}
                      </span>
                    )}
                    {shot.duration_sec && (
                      <span className="font-mono text-muted-foreground">
                        ({shot.duration_sec}s)
                      </span>
                    )}
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleDeleteShot(shot.id)}
                      disabled={isPending}
                      className="text-muted-foreground hover:text-red-400 cursor-pointer"
                      title="Eliminar toma"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {canEdit && (
            <form
              onSubmit={handleAddShot}
              className="grid gap-2 pt-1 sm:grid-cols-12"
            >
              <Input
                value={shotType}
                onChange={(e) => setShotType(e.target.value)}
                placeholder="Tipo de plano (ej. Plano medio)"
                className="h-8 text-xs sm:col-span-4"
                required
                disabled={isPending}
              />
              <Input
                value={cameraLens}
                onChange={(e) => setCameraLens(e.target.value)}
                placeholder="Lente (ej. 50mm)"
                className="h-8 text-xs sm:col-span-2"
                disabled={isPending}
              />
              <Input
                value={framing}
                onChange={(e) => setFraming(e.target.value)}
                placeholder="Encuadre (ej. Regla de tercios, frontal)"
                className="h-8 text-xs sm:col-span-3"
                disabled={isPending}
              />
              <Input
                value={shotDuration}
                onChange={(e) => setShotDuration(e.target.value)}
                type="number"
                min={1}
                placeholder="Seg"
                className="h-8 text-xs sm:col-span-1"
                disabled={isPending}
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                className="h-8 text-xs sm:col-span-2"
                disabled={isPending || !shotType.trim()}
              >
                <Plus className="h-3.5 w-3.5" />
                Toma
              </Button>
            </form>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
