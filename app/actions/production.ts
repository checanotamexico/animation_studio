"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getAIAdapter } from "@/lib/ai/registry";
import { processGenerationBatch } from "@/lib/ai/worker";
import { generationEvent, generationSpan } from "@/lib/ai/observability";
import { resolveProviderCatalog } from "@/lib/ai/providers";
import { createClient } from "@/lib/supabase/server";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";
import {
  ASSET_EDIT_ROLES,
  AuthorizationError,
  GENERATION_ROLES,
  requireProjectAccess,
  requireEpisodeInProject,
  requireWorkspaceRole,
} from "@/lib/auth/permissions";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import type { AssetType, GenerationTaskType } from "@/types/database";

export interface ProductionActionResult {
  error?: string;
  success?: boolean;
  taskId?: string;
  assetGroupId?: string;
  assetId?: string;
}

const createTaskSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  sceneId: z.string().uuid("Escena inválida."),
  taskType: z.enum([
    "TEXT_SCRIPT",
    "IMAGE_CONCEPT",
    "VIDEO_CLIP",
    "VOICE_AUDIO",
  ]),
  provider: z.string().trim().min(2, "Selecciona un proveedor."),
  model: z.string().trim().min(2, "Selecciona un modelo."),
  prompt: z
    .string()
    .trim()
    .min(5, "El prompt debe tener al menos 5 caracteres.")
    .max(6000, "El prompt es demasiado largo."),
  templateId: z.string().uuid().optional().nullable(),
  budgetOverride: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

const retryTaskSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  taskId: z.string().uuid("Tarea inválida."),
  promptOverride: z
    .string()
    .trim()
    .min(5, "El prompt debe tener al menos 5 caracteres.")
    .max(6000)
    .optional(),
});

const promoteSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  taskId: z.string().uuid("Tarea inválida."),
  projectId: z.string().uuid("Proyecto inválido."),
  assetName: z
    .string()
    .trim()
    .min(2, "Indica un nombre para el activo.")
    .max(140),
  assetType: z.enum(["CHARACTER", "SET", "PROP", "AUDIO", "RENDER"]),
});

const createTemplateSchema = z.object({
  workspaceId: z.string().uuid("Workspace inválido."),
  projectId: z
    .string()
    .optional()
    .transform((v) => (!v || v === "workspace" ? null : v))
    .refine(
      (v) =>
        v === null ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          v,
        ),
      { message: "Proyecto inválido." },
    ),
  name: z
    .string()
    .trim()
    .min(2, "El nombre de la plantilla debe tener al menos 2 caracteres.")
    .max(120),
  taskType: z.enum([
    "TEXT_SCRIPT",
    "IMAGE_CONCEPT",
    "VIDEO_CLIP",
    "VOICE_AUDIO",
  ]),
  templateBody: z
    .string()
    .trim()
    .min(10, "El cuerpo de la plantilla debe tener al menos 10 caracteres.")
    .max(4000),
  defaultProvider: z.string().trim().min(2).default("mock-studio"),
  defaultModel: z.string().trim().min(2).default("mock-studio-v1"),
});

function triggerImmediateWorker() {
  if (process.env.GENERATION_IMMEDIATE_WORKER !== "true") return;
  after(async () => {
    try { await processGenerationBatch(); }
    catch (error) { generationEvent("generation.immediate_worker_error", {}, "WORKER", error); }
  });
}

export async function createGenerationTaskAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  taskType: GenerationTaskType;
  provider: string;
  model: string;
  prompt: string;
  templateId?: string | null;
  idempotencyKey?: string;
  budgetOverride?: boolean;
}): Promise<ProductionActionResult> {
  const parsed = createTaskSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user } = await requireProjectAccess(
      parsed.data.projectId,
      GENERATION_ROLES,
    );
    await requireEpisodeInProject(parsed.data.projectId, parsed.data.episodeId, supabase);

    // Verificar que el adaptador exista y esté configurado
    const adapter = getAIAdapter(parsed.data.provider);
    if (!adapter.isConfigured()) {
      return {
        error: `El proveedor "${parsed.data.provider}" no está configurado en el servidor. Configura su API key o selecciona "mock-studio".`,
      };
    }

    if (!resolveProviderCatalog().some((entry) => entry.provider === parsed.data.provider && entry.models.some(
      (model) => model.id === parsed.data.model && model.supportedTaskTypes.includes(parsed.data.taskType),
    ))) {
      return {
        error: `El proveedor "${parsed.data.provider}" no soporta el tipo ${parsed.data.taskType}.`,
      };
    }

    // Verificar pertenencia de la escena al episodio y proyecto
    const { data: scene } = await supabase
      .from("scenes")
      .select("id, episode_id, order_index")
      .eq("id", parsed.data.sceneId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (!scene) {
      return { error: "Escena no encontrada en este episodio." };
    }

    const estimate = await adapter.estimateCost({
      taskType: parsed.data.taskType,
      model: parsed.data.model,
      prompt: parsed.data.prompt,
    });

    const idempotencyKey =
      parsed.data.idempotencyKey ??
      `gen:${parsed.data.sceneId}:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;

    const tags = { provider: parsed.data.provider, model: parsed.data.model, task_type: parsed.data.taskType };
    const { data: taskId, error } = await generationSpan("generation.enqueue", tags, async () =>
      createWorkerSupabaseClient().rpc("enqueue_generation", {
        p_actor: user.id, p_scene: scene.id, p_type: parsed.data.taskType,
        p_provider: parsed.data.provider, p_model: parsed.data.model, p_prompt: parsed.data.prompt,
        p_parameters: { project_id: parsed.data.projectId, episode_id: parsed.data.episodeId, template_id: parsed.data.templateId ?? null },
        p_estimate: estimate.amount, p_key: idempotencyKey, p_override: parsed.data.budgetOverride ?? false,
      })
    );
    if (error) {
      generationEvent(error.code === "P0001" ? "generation.alert.budget" : "generation.enqueue_rejected", tags, error.code);
      return { error: error.message };
    }
    triggerImmediateWorker();

    revalidatePath("/dashboard/production");
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/production`);
    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return { success: true, taskId };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return {
      error:
        err instanceof Error
          ? err.message
          : "Error inesperado al iniciar la generación.",
    };
  }
}

export async function cancelGenerationTaskAction(input: {
  workspaceId: string;
  taskId: string;
}): Promise<ProductionActionResult> {
  const parsed = z.object({ workspaceId: z.string().uuid(), taskId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { error: "Datos inválidos." };

  try {
    const { supabase, workspaceId } = await requireWorkspaceRole(
      input.workspaceId,
      GENERATION_ROLES,
    );

    const { data: task } = await supabase.from("generation_tasks").select("id")
      .eq("id", parsed.data.taskId).eq("workspace_id", workspaceId).maybeSingle();
    if (!task) return { error: "Tarea no encontrada." };
    const { error } = await supabase.rpc("cancel_generation_task", { p_task_id: task.id });

    if (error) {
      return { error: error.message };
    }

    revalidatePath("/dashboard/production");
    return { success: true, taskId: task.id };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al cancelar la tarea." };
  }
}

/**
 * Reintenta una tarea fallida o cancelada creando un NUEVO registro con
 * `attempt_number + 1` y `parent_task_id`, conservando intacto el intento fallido (FR-017, AC-07).
 */
export async function retryGenerationTaskAction(input: {
  workspaceId: string;
  taskId: string;
  promptOverride?: string;
}): Promise<ProductionActionResult> {
  const parsed = retryTaskSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      GENERATION_ROLES,
    );

    const { data: parentTask, error: fetchError } = await supabase
      .from("generation_tasks")
      .select("*")
      .eq("id", parsed.data.taskId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (fetchError || !parentTask) {
      return { error: "Tarea original no encontrada." };
    }

    if (parentTask.status !== "FAILED" && parentTask.status !== "CANCELLED") {
      return {
        error: `Solo se pueden reintentar tareas FAILED o CANCELLED (actual: ${parentTask.status}).`,
      };
    }

    const adapter = getAIAdapter(parentTask.provider);
    if (!adapter.isConfigured()) {
      return {
        error: `El proveedor "${parentTask.provider}" no está configurado en el servidor.`,
      };
    }

    const nextPrompt = parsed.data.promptOverride ?? parentTask.prompt;
    const estimate = await adapter.estimateCost({
      taskType: parentTask.task_type,
      model: parentTask.model,
      prompt: nextPrompt,
    });

    const sceneId = parentTask.scene_id;
    if (!sceneId) return { error: "La escena de esta tarea ya no existe." };
    const tags = { provider: parentTask.provider, model: parentTask.model, task_type: parentTask.task_type };
    const { data: taskId, error } = await generationSpan("generation.retry", tags, async () =>
      createWorkerSupabaseClient().rpc("enqueue_generation", {
        p_actor: user.id, p_scene: sceneId, p_type: parentTask.task_type,
        p_provider: parentTask.provider, p_model: parentTask.model, p_prompt: nextPrompt,
        p_parameters: parentTask.parameters, p_estimate: estimate.amount, p_key: "manual",
        p_parent: parentTask.id,
      })
    );
    if (error) {
      generationEvent(error.code === "P0001" ? "generation.alert.budget" : "generation.retry_rejected", tags, error.code);
      return { error: error.message };
    }
    triggerImmediateWorker();

    revalidatePath("/dashboard/production");
    return { success: true, taskId };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al reintentar la tarea." };
  }
}

/**
 * Promueve la salida generada de una tarea COMPLETED con archivo en Storage
 * a la Biblioteca de Activos (`assets` en estado DRAFT, v1) preservando
 * trazabilidad de origen IA (FR-010, FR-013).
 */
export async function promoteTaskToAssetAction(input: {
  workspaceId: string;
  taskId: string;
  projectId: string;
  assetName: string;
  assetType: AssetType;
}): Promise<ProductionActionResult> {
  const parsed = promoteSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      ASSET_EDIT_ROLES,
    );

    const { data: task } = await supabase
      .from("generation_tasks")
      .select("*")
      .eq("id", parsed.data.taskId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!task) {
      return { error: "Tarea de generación no encontrada." };
    }

    if (task.status !== "COMPLETED" || !task.result_uri) {
      return {
        error:
          "Solo se pueden promover a la Biblioteca de Activos tareas COMPLETED con archivo generado.",
      };
    }

    if (task.output_asset_id) {
      return {
        error: "Esta salida ya fue promovida previamente a la Biblioteca de Activos.",
      };
    }

    // Descargar y copiar el archivo al espacio canónico de activos en `studio-assets`
    const assetGroupId = crypto.randomUUID();
    const ext = task.result_uri.split(".").pop() || "bin";
    const destPath = `${workspaceId}/${parsed.data.projectId}/${assetGroupId}/v1/${Date.now()}-generated.${ext}`;

    const { error: copyError } = await supabase.storage
      .from(STUDIO_ASSETS_BUCKET)
      .copy(task.result_uri, destPath);

    if (copyError) {
      return {
        error: `No se pudo copiar el archivo generado al repositorio de activos: ${copyError.message}`,
      };
    }

    const metaObj =
      task.provider_metadata &&
      typeof task.provider_metadata === "object" &&
      !Array.isArray(task.provider_metadata)
        ? (task.provider_metadata as Record<string, unknown>)
        : {};
    const contentType =
      typeof metaObj.content_type === "string"
        ? metaObj.content_type
        : ext === "png"
          ? "image/png"
          : ext === "wav"
            ? "audio/wav"
            : ext === "svg"
              ? "image/svg+xml"
              : "application/octet-stream";

    const { data: asset, error: assetError } = await supabase
      .from("assets")
      .insert({
        project_id: parsed.data.projectId,
        asset_group_id: assetGroupId,
        name: parsed.data.assetName,
        type: parsed.data.assetType,
        uri: destPath,
        format: contentType,
        version_number: 1,
        is_approved: false,
        status: "DRAFT",
        license_info: {
          origin: "SYNTHETIC_INTERNAL",
          license_type: `Generación IA (${task.provider} / ${task.model})`,
          source_attribution: `Michiestudio IA Animacion · Task ${task.id.slice(0, 8)}`,
          // WP-4.5: la salida de IA no trae licencia ni consentimiento
          // confirmados; alguien debe revisarlos antes de poder aprobarla.
          consent_confirmed: false,
          represents_real_person: false,
          consent_notes: `Promovido desde generación ${task.task_type} (intento #${task.attempt_number}). Confirma los términos del proveedor y, si imita a una persona real, su consentimiento.`,
        },
        created_by: user.id,
      })
      .select("*")
      .single();

    if (assetError || !asset) {
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([destPath]);
      return {
        error: assetError?.message ?? "No se pudo registrar el activo promovido.",
      };
    }

    // Desde S1 los usuarios no actualizan generation_tasks; el vínculo lo
    // escribe el backend de confianza tras verificar permiso y espacio.
    const { error: linkError } = await createWorkerSupabaseClient()
      .from("generation_tasks")
      .update({ output_asset_id: asset.id })
      .eq("id", task.id)
      .eq("workspace_id", task.workspace_id);
    if (linkError) {
      console.error("[production] No se pudo vincular la salida promovida:", linkError.message);
    }

    revalidatePath("/dashboard/production");
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/production`);
    revalidatePath(`/dashboard/projects/${parsed.data.projectId}/assets`);

    return {
      success: true,
      assetId: asset.id,
      assetGroupId,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al promover el resultado a activo." };
  }
}

// =============================================================================
// PLANTILLAS DE PROMPTS (FR-014)
// =============================================================================

export async function createPromptTemplateAction(
  _prevState: ProductionActionResult,
  formData: FormData,
): Promise<ProductionActionResult> {
  const parsed = createTemplateSchema.safeParse({
    workspaceId: formData.get("workspaceId"),
    projectId: formData.get("projectId") ?? "workspace",
    name: formData.get("name"),
    taskType: formData.get("taskType"),
    templateBody: formData.get("templateBody"),
    defaultProvider: formData.get("defaultProvider") || "mock-studio",
    defaultModel: formData.get("defaultModel") || "mock-studio-v1",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireWorkspaceRole(
      parsed.data.workspaceId,
      GENERATION_ROLES,
    );

    const { data: template, error } = await supabase
      .from("prompt_templates")
      .insert({
        workspace_id: workspaceId,
        project_id: parsed.data.projectId,
        name: parsed.data.name,
        task_type: parsed.data.taskType,
        template_body: parsed.data.templateBody,
        default_provider: parsed.data.defaultProvider,
        default_model: parsed.data.defaultModel,
        created_by: user.id,
      })
      .select("*")
      .single();

    if (error || !template) {
      return { error: error?.message ?? "No se pudo crear la plantilla." };
    }

    revalidatePath("/dashboard/production");
    revalidatePath("/dashboard/production/templates");
    if (template.project_id) {
      revalidatePath(`/dashboard/projects/${template.project_id}/production`);
    }

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al guardar la plantilla de prompt." };
  }
}

export async function deletePromptTemplateAction(input: {
  workspaceId: string;
  templateId: string;
}): Promise<{ error?: string }> {
  const parsed = z.object({ workspaceId: z.string().uuid(), templateId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { error: "Datos inválidos." };

  try {
    const { supabase, workspaceId } = await requireWorkspaceRole(
      input.workspaceId,
      GENERATION_ROLES,
    );

    const { error } = await supabase
      .from("prompt_templates")
      .delete()
      .eq("id", input.templateId)
      .eq("workspace_id", workspaceId);

    if (error) {
      return { error: error.message };
    }

    revalidatePath("/dashboard/production");
    revalidatePath("/dashboard/production/templates");

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al eliminar la plantilla." };
  }
}

const budgetScope = z.object({ projectId: z.string().uuid(), episodeId: z.string().uuid() });

export async function approveScenePlanAction(input: z.input<typeof budgetScope>) {
  const parsed = budgetScope.safeParse(input);
  if (!parsed.success) return { error: "Plan inválido." };
  const { projectId, episodeId } = parsed.data;
  try {
    const { supabase } = await requireProjectAccess(projectId);
    await requireEpisodeInProject(projectId, episodeId, supabase);
    const { error } = await supabase.rpc("approve_scene_plan", { p_episode_id: episodeId });
    if (error) return { error: error.message };
    revalidatePath("/dashboard/projects/" + projectId + "/episodes/" + episodeId);
    return { success: true };
  } catch (error) {
    return { error: error instanceof AuthorizationError ? error.message : "No se pudo aprobar el plan." };
  }
}

const budgetSchema = budgetScope.extend({
  projectBudget: z.number().min(0).max(99999999).nullable(),
  episodeBudget: z.number().min(0).max(99999999).nullable(),
  allowOverride: z.boolean(),
});

export async function configureGenerationBudgetAction(input: z.input<typeof budgetSchema>) {
  const parsed = budgetSchema.safeParse(input);
  if (!parsed.success) return { error: "Presupuesto inválido." };
  const { projectId, episodeId, projectBudget, episodeBudget, allowOverride } = parsed.data;
  try {
    const { supabase } = await requireProjectAccess(projectId, ["PRODUCER_ADMIN"]);
    const { error } = await supabase.rpc("configure_generation_budget", {
      p_project: projectId, p_episode: episodeId, p_project_budget: projectBudget,
      p_episode_budget: episodeBudget, p_allow_override: allowOverride,
    });
    if (error) return { error: error.message };
    revalidatePath("/dashboard/projects/" + projectId + "/episodes/" + episodeId);
    return { success: true };
  } catch (error) {
    return { error: error instanceof AuthorizationError ? error.message : "No se pudo guardar el presupuesto." };
  }
}

const preflightSchema = createTaskSchema.pick({ sceneId: true, taskType: true, provider: true, model: true, prompt: true });
export interface GenerationPreflight {
  error: string | null;
  project_spent: number;
  episode_spent: number;
  project_reserved: number;
  episode_reserved: number;
  remaining: number | null;
  over_budget: boolean;
  allow_override: boolean;
}

export async function generationPreflightAction(input: z.input<typeof preflightSchema>) {
  const parsed = preflightSchema.safeParse(input);
  if (!parsed.success) return { error: "Completa los datos de generación." };
  const { sceneId, taskType, provider, model, prompt } = parsed.data;
  try {
    const adapter = getAIAdapter(provider);
    const estimate = await adapter.estimateCost({ taskType, model, prompt });
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("validate_generation_preflight", {
      p_scene_id: sceneId, p_task_type: taskType, p_estimate: estimate.amount,
    });
    if (error) return { error: error.message };
    return { preflight: data as unknown as GenerationPreflight };
  } catch {
    return { error: "No se pudo consultar la validación previa." };
  }
}
