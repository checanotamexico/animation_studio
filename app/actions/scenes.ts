"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  AuthorizationError,
  requireProjectAccess,
  SCENE_EDIT_ROLES,
} from "@/lib/auth/permissions";
import type { SceneStatus } from "@/types/database";

export interface SceneActionState {
  error?: string;
  success?: boolean;
}

const optionalDurationSchema = z
  .string()
  .optional()
  .transform((val) => {
    if (!val || val.trim() === "") return null;
    const n = Number(val);
    return Number.isFinite(n) ? Math.round(n) : NaN;
  })
  .refine((v) => v === null || (Number.isInteger(v) && v > 0 && v <= 7200), {
    message: "La duración debe ser un número entero positivo (en segundos).",
  });

const createSceneSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  durationSec: optionalDurationSchema,
  description: z
    .string()
    .trim()
    .min(2, "Describe brevemente la escena.")
    .max(1000),
  action: z.string().trim().max(1500).optional().default(""),
  dialogue: z.string().trim().max(2000).optional().default(""),
});

const updateSceneSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  sceneId: z.string().uuid("Escena inválida."),
  durationSec: optionalDurationSchema,
  description: z.string().trim().min(2, "La descripción es requerida.").max(1000),
  action: z.string().trim().max(1500).optional().default(""),
  dialogue: z.string().trim().max(2000).optional().default(""),
  status: z.enum([
    "DRAFT",
    "READY_TO_GENERATE",
    "GENERATING",
    "IN_REVIEW",
    "CHANGES_REQUESTED",
    "APPROVED",
  ]),
});

const createShotSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  sceneId: z.string().uuid("Escena inválida."),
  shotType: z
    .string()
    .trim()
    .min(2, "Indica el tipo de plano (ej. Plano medio, Primer plano).")
    .max(80),
  cameraLens: z.string().trim().max(60).optional().default(""),
  framing: z.string().trim().max(120).optional().default(""),
  durationSec: optionalDurationSchema,
});

export async function createSceneAction(
  _prevState: SceneActionState,
  formData: FormData,
): Promise<SceneActionState> {
  const parsed = createSceneSchema.safeParse({
    projectId: formData.get("projectId"),
    episodeId: formData.get("episodeId"),
    durationSec: formData.get("durationSec") ?? "",
    description: formData.get("description"),
    action: formData.get("action") ?? "",
    dialogue: formData.get("dialogue") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      SCENE_EDIT_ROLES,
    );

    const { data: episode } = await supabase
      .from("episodes")
      .select("id")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", parsed.data.projectId)
      .maybeSingle();

    if (!episode) {
      return { error: "Episodio no encontrado en este proyecto." };
    }

    const { data: lastScene } = await supabase
      .from("scenes")
      .select("order_index")
      .eq("episode_id", parsed.data.episodeId)
      .order("order_index", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextOrder = lastScene ? lastScene.order_index + 1 : 1;

    const { data: scene, error } = await supabase
      .from("scenes")
      .insert({
        episode_id: parsed.data.episodeId,
        order_index: nextOrder,
        duration_sec: parsed.data.durationSec,
        description: parsed.data.description,
        action: parsed.data.action || null,
        dialogue: parsed.data.dialogue || null,
        status: "DRAFT",
        created_by: user.id,
      })
      .select("*")
      .single();

    if (error || !scene) {
      return { error: error?.message ?? "No se pudo crear la escena." };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCENE_CREATED",
      entityType: "scene",
      entityId: scene.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        order_index: scene.order_index,
        duration_sec: scene.duration_sec,
      },
    });

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al crear la escena." };
  }
}

export async function updateSceneAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  durationSec?: string;
  description: string;
  action?: string;
  dialogue?: string;
  status: SceneStatus;
}): Promise<{ error?: string; success?: boolean }> {
  const parsed = updateSceneSchema.safeParse({
    ...input,
    durationSec: input.durationSec ?? "",
    action: input.action ?? "",
    dialogue: input.dialogue ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      SCENE_EDIT_ROLES,
    );

    const { data: existing } = await supabase
      .from("scenes")
      .select("id, order_index, status")
      .eq("id", parsed.data.sceneId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (!existing) {
      return { error: "Escena no encontrada." };
    }

    const { error } = await supabase
      .from("scenes")
      .update({
        duration_sec: parsed.data.durationSec,
        description: parsed.data.description,
        action: parsed.data.action || null,
        dialogue: parsed.data.dialogue || null,
        status: parsed.data.status,
      })
      .eq("id", existing.id);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCENE_UPDATED",
      entityType: "scene",
      entityId: existing.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        order_index: existing.order_index,
        previous_status: existing.status,
        new_status: parsed.data.status,
      },
    });

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al actualizar la escena." };
  }
}

export async function reorderSceneAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  direction: "up" | "down";
}): Promise<{ error?: string }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      SCENE_EDIT_ROLES,
    );

    const { data: scenes, error: fetchError } = await supabase
      .from("scenes")
      .select("id, order_index")
      .eq("episode_id", input.episodeId)
      .order("order_index", { ascending: true })
      .order("created_at", { ascending: true });

    if (fetchError || !scenes) {
      return { error: "No se pudieron obtener las escenas del episodio." };
    }

    const idx = scenes.findIndex((s) => s.id === input.sceneId);
    if (idx === -1) {
      return { error: "Escena no encontrada." };
    }

    const targetIdx = input.direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= scenes.length) {
      return {};
    }

    const reordered = [...scenes];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    // Un solo UPDATE atómico bajo bloqueo (M-08).
    const { error: reorderError } = await supabase.rpc("reorder_scenes", {
      p_episode_id: input.episodeId,
      p_ordered_ids: reordered.map((sc) => sc.id),
    });
    if (reorderError) {
      return { error: reorderError.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCENE_REORDERED",
      entityType: "scene",
      entityId: input.sceneId,
      metadata: {
        project_id: input.projectId,
        episode_id: input.episodeId,
        direction: input.direction,
        new_order_index: targetIdx + 1,
      },
    });

    revalidatePath(
      `/dashboard/projects/${input.projectId}/episodes/${input.episodeId}`,
    );

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al reordenar escenas." };
  }
}

export async function deleteSceneAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
}): Promise<{ error?: string }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      SCENE_EDIT_ROLES,
    );

    const { error } = await supabase
      .from("scenes")
      .delete()
      .eq("id", input.sceneId)
      .eq("episode_id", input.episodeId);

    if (error) {
      return { error: error.message };
    }

    // Re-normalizar índices en una sola operación atómica (M-08).
    const { data: remaining } = await supabase
      .from("scenes")
      .select("id")
      .eq("episode_id", input.episodeId)
      .order("order_index", { ascending: true })
      .order("created_at", { ascending: true });

    if (remaining && remaining.length > 0) {
      const { error: reorderError } = await supabase.rpc("reorder_scenes", {
        p_episode_id: input.episodeId,
        p_ordered_ids: remaining.map((sc) => sc.id),
      });
      if (reorderError) {
        return { error: reorderError.message };
      }
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCENE_DELETED",
      entityType: "scene",
      entityId: input.sceneId,
      metadata: {
        project_id: input.projectId,
        episode_id: input.episodeId,
      },
    });

    revalidatePath(
      `/dashboard/projects/${input.projectId}/episodes/${input.episodeId}`,
    );

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al eliminar la escena." };
  }
}

export async function createShotAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotType: string;
  cameraLens?: string;
  framing?: string;
  durationSec?: string;
}): Promise<{ error?: string; success?: boolean }> {
  const parsed = createShotSchema.safeParse({
    ...input,
    cameraLens: input.cameraLens ?? "",
    framing: input.framing ?? "",
    durationSec: input.durationSec ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      parsed.data.projectId,
      SCENE_EDIT_ROLES,
    );

    const { data: scene } = await supabase
      .from("scenes")
      .select("id")
      .eq("id", parsed.data.sceneId)
      .eq("episode_id", parsed.data.episodeId)
      .maybeSingle();

    if (!scene) {
      return { error: "Escena no encontrada." };
    }

    const { data: shot, error } = await supabase
      .from("shots")
      .insert({
        scene_id: parsed.data.sceneId,
        shot_type: parsed.data.shotType,
        camera_lens: parsed.data.cameraLens || null,
        framing: parsed.data.framing || null,
        duration_sec: parsed.data.durationSec,
        created_by: user.id,
      })
      .select("*")
      .single();

    if (error || !shot) {
      return { error: error?.message ?? "No se pudo agregar la toma." };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SHOT_CREATED",
      entityType: "shot",
      entityId: shot.id,
      metadata: {
        project_id: parsed.data.projectId,
        episode_id: parsed.data.episodeId,
        scene_id: parsed.data.sceneId,
        shot_type: shot.shot_type,
        camera_lens: shot.camera_lens,
      },
    });

    revalidatePath(
      `/dashboard/projects/${parsed.data.projectId}/episodes/${parsed.data.episodeId}`,
    );

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al agregar la toma." };
  }
}

export async function deleteShotAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
}): Promise<{ error?: string }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      SCENE_EDIT_ROLES,
    );

    const { error } = await supabase
      .from("shots")
      .delete()
      .eq("id", input.shotId)
      .eq("scene_id", input.sceneId);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SHOT_DELETED",
      entityType: "shot",
      entityId: input.shotId,
      metadata: {
        project_id: input.projectId,
        episode_id: input.episodeId,
        scene_id: input.sceneId,
      },
    });

    revalidatePath(
      `/dashboard/projects/${input.projectId}/episodes/${input.episodeId}`,
    );

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al eliminar la toma." };
  }
}

/**
 * Vincula una versión exacta de un activo (`asset_id` con `version_number` fijo)
 * a una escena mediante `scene_asset_links` (FR-012).
 */
export async function linkAssetToSceneAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  assetId: string;
}): Promise<{ error?: string; success?: boolean }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      SCENE_EDIT_ROLES,
    );

    const [sceneRes, assetRes] = await Promise.all([
      supabase
        .from("scenes")
        .select("id, order_index")
        .eq("id", input.sceneId)
        .eq("episode_id", input.episodeId)
        .maybeSingle(),
      supabase
        .from("assets")
        .select("id, name, type, version_number, status")
        .eq("id", input.assetId)
        .eq("project_id", input.projectId)
        .maybeSingle(),
    ]);

    if (!sceneRes.data) {
      return { error: "Escena no encontrada." };
    }
    if (!assetRes.data) {
      return { error: "Versión de activo no encontrada en este proyecto." };
    }

    const { error } = await supabase.from("scene_asset_links").insert({
      scene_id: input.sceneId,
      asset_id: input.assetId,
      created_by: user.id,
    });

    if (error) {
      if (error.code === "23505") {
        return { error: "Esta versión del activo ya está vinculada a la escena." };
      }
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCENE_ASSET_LINKED",
      entityType: "scene_asset_link",
      entityId: input.sceneId,
      metadata: {
        project_id: input.projectId,
        episode_id: input.episodeId,
        scene_id: input.sceneId,
        scene_order: sceneRes.data.order_index,
        asset_id: assetRes.data.id,
        asset_name: assetRes.data.name,
        asset_type: assetRes.data.type,
        asset_version: assetRes.data.version_number,
        asset_status: assetRes.data.status,
      },
    });

    revalidatePath(
      `/dashboard/projects/${input.projectId}/episodes/${input.episodeId}`,
    );

    return { success: true };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al vincular el activo a la escena." };
  }
}

export async function unlinkAssetFromSceneAction(input: {
  projectId: string;
  episodeId: string;
  sceneId: string;
  assetId: string;
}): Promise<{ error?: string }> {
  try {
    const { supabase, user, workspaceId } = await requireProjectAccess(
      input.projectId,
      SCENE_EDIT_ROLES,
    );

    const { error } = await supabase
      .from("scene_asset_links")
      .delete()
      .eq("scene_id", input.sceneId)
      .eq("asset_id", input.assetId);

    if (error) {
      return { error: error.message };
    }

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "SCENE_ASSET_UNLINKED",
      entityType: "scene_asset_link",
      entityId: input.sceneId,
      metadata: {
        project_id: input.projectId,
        episode_id: input.episodeId,
        scene_id: input.sceneId,
        asset_id: input.assetId,
      },
    });

    revalidatePath(
      `/dashboard/projects/${input.projectId}/episodes/${input.episodeId}`,
    );

    return {};
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al desvincular el activo." };
  }
}
