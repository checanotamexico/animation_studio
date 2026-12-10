"use server";

import crypto from "node:crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  EXPORT_ROLES,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { sanitizeFilename, STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { resolveMediaForAssetType } from "@/lib/domain/media";
import type { ChecklistReport } from "@/lib/export/checklist";
import { buildEpisodeExportPlan } from "@/lib/export/plan";
import { runExportPipeline } from "@/lib/export/pipeline";
import { MASTER_16_9, SUBTITLE_LANGUAGE } from "@/lib/export/presets";
import { buildSubtitleCues, toSrt, toWebVtt } from "@/lib/media/subtitles";
import { createUploadTicket, verifyUploadedObject } from "@/lib/storage/uploads";
import type { Json, Tables } from "@/types/database";

export interface ExportActionResult {
  error?: string;
  success?: boolean;
  exportId?: string;
  versionNumber?: number;
  checklist?: ChecklistReport;
  url?: string;
}

const destinationSchema = z.enum(["INTERNAL_MASTER", "YOUTUBE", "TIKTOK_REELS"]);

const confirmationsSchema = {
  rightsConfirmed: z.literal(true, {
    errorMap: () => ({
      message:
        "Confirma que las licencias y la procedencia de todos los activos están verificadas (§16 del PRD).",
    }),
  }),
  noCloningConfirmed: z.literal(true, {
    errorMap: () => ({
      message: "Confirma la revisión editorial y que no hay clonación de voz o imagen sin autorización.",
    }),
  }),
  notes: z.string().trim().max(500).optional().default(""),
};

const createExportSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  destination: destinationSchema,
  ...confirmationsSchema,
});

const externalMasterSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  destination: destinationSchema,
  masterPath: z.string().min(1, "Sube el master terminado."),
  srtPath: z.string().optional().default(""),
  vttPath: z.string().optional().default(""),
  ...confirmationsSchema,
});

const idsSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  exportId: z.string().uuid("Exportación inválida."),
});

function revalidateExportPaths(projectId: string, episodeId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/export");
  revalidatePath(`/dashboard/projects/${projectId}/export`);
  revalidatePath(`/dashboard/projects/${projectId}/episodes`);
  revalidatePath(`/dashboard/projects/${projectId}/episodes/${episodeId}`);
}

function describeFailedChecks(checklist: ChecklistReport): string {
  return checklist.checks
    .filter((c) => !c.passed)
    .map((c) => `${c.label}: ${c.detail}`)
    .join(" · ");
}

async function loadExportableEpisode(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  projectId: string,
  episodeId: string,
): Promise<{ episode?: Tables<"episodes">; error?: string }> {
  const { data: episode } = await supabase
    .from("episodes")
    .select("*")
    .eq("id", episodeId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (!episode) return { error: "Episodio no encontrado en este proyecto." };
  if (episode.status !== "APPROVED" && episode.status !== "EXPORTED") {
    return {
      error: `Puerta de calidad bloqueada (FR-022): el episodio está en ${episode.status}; debe estar APPROVED para exportarse.`,
    };
  }
  return { episode };
}

async function nextExportVersion(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  episodeId: string,
): Promise<number> {
  const { data } = await supabase
    .from("exports")
    .select("version_number")
    .eq("episode_id", episodeId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.version_number ?? 0) + 1;
}

async function scheduleExportPipeline(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  exportId: string,
  actorUserId: string,
) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const accessToken = session?.access_token;
  after(async () => {
    await runExportPipeline(exportId, { accessToken, actorUserId });
  });
}

/**
 * Ensambla en el estudio el master de un episodio APPROVED (PD-04): corre la
 * lista de verificación, guarda el paquete de producción, crea la exportación
 * en PENDING y lanza el render con FFmpeg en segundo plano.
 */
export async function createEpisodeExportAction(input: {
  projectId: string;
  episodeId: string;
  destination: "INTERNAL_MASTER" | "YOUTUBE" | "TIKTOK_REELS";
  rightsConfirmed: boolean;
  noCloningConfirmed: boolean;
  notes?: string;
}): Promise<ExportActionResult> {
  const parsed = createExportSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId, project } = await requireProjectAccess(
      parsed.data.projectId,
      EXPORT_ROLES,
    );
    const { episode, error } = await loadExportableEpisode(supabase, project.id, parsed.data.episodeId);
    if (!episode) return { error };

    const version = await nextExportVersion(supabase, episode.id);
    const plan = await buildEpisodeExportPlan(supabase, { workspaceId, project, episode, exportVersion: version });
    if (!plan.checklist.passed) {
      return {
        error: `La lista de verificación no pasó: ${describeFailedChecks(plan.checklist)}`,
        checklist: plan.checklist,
      };
    }

    return await insertExport(supabase, {
      workspaceId,
      userId: user.id,
      project,
      episode,
      version,
      source: "IN_APP",
      destination: parsed.data.destination,
      notes: parsed.data.notes,
      plan,
      external: null,
    });
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al preparar la exportación." };
  }
}

async function insertExport(
  supabase: Awaited<ReturnType<typeof requireProjectAccess>>["supabase"],
  input: {
    workspaceId: string;
    userId: string;
    project: Tables<"projects">;
    episode: Tables<"episodes">;
    version: number;
    source: "IN_APP" | "EXTERNAL";
    destination: string;
    notes: string;
    plan: Awaited<ReturnType<typeof buildEpisodeExportPlan>>;
    external: { master_uri: string; srt_uri: string | null; vtt_uri: string | null } | null;
  },
): Promise<ExportActionResult> {
  const { workspaceId, project, episode, version, plan } = input;
  const nowIso = new Date().toISOString();
  const bundle = {
    ...plan.bundle,
    export: {
      version,
      source: input.source,
      destination: input.destination,
      preset: MASTER_16_9.id,
      deliverables: ["MASTER_16_9", "VERTICAL_9_16", "SRT", "WEBVTT", "THUMBNAIL", "COVER", "PRODUCTION_BUNDLE"],
    },
    compliance: {
      rights_and_licenses_verified: true,
      no_unauthorized_voice_or_likeness_cloning: true,
      confirmed_by_user_id: input.userId,
      confirmed_at: nowIso,
      editorial_notes: input.notes || null,
    },
  };

  const bundlePath = `${workspaceId}/exports/${episode.id}/v${version}/paquete-produccion.json`;
  const { error: uploadError } = await supabase.storage
    .from(STUDIO_ASSETS_BUCKET)
    .upload(bundlePath, Buffer.from(JSON.stringify(bundle, null, 2), "utf8"), {
      contentType: "application/json",
      upsert: true,
    });
  if (uploadError) {
    return { error: `No se pudo guardar el paquete de producción: ${uploadError.message}` };
  }

  const { data: row, error: insertError } = await supabase
    .from("exports")
    .insert({
      workspace_id: workspaceId,
      project_id: project.id,
      episode_id: episode.id,
      version_number: version,
      preset: MASTER_16_9.id,
      format: MASTER_16_9.format,
      resolution: MASTER_16_9.resolution,
      destination: input.destination,
      status: "PENDING",
      source: input.source,
      bundle_uri: bundlePath,
      duration_sec: Math.round(plan.totalDurationSec),
      metadata: {
        plan: {
          segments: plan.segments,
          target_duration_sec: plan.targetDurationSec,
          checklist: plan.checklist,
        },
        external: input.external,
        compliance: bundle.compliance,
        notes: input.notes || null,
      } as unknown as Json,
      created_by: input.userId,
    })
    .select("id, version_number")
    .single();

  if (insertError || !row) {
    await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([bundlePath]);
    const conflict = insertError?.code === "23505";
    return {
      error: conflict
        ? "Otra persona creó una exportación de este episodio al mismo tiempo. Vuelve a intentarlo."
        : insertError?.message ?? "No se pudo registrar la exportación.",
    };
  }

  await logAuditEvent(supabase, {
    workspaceId,
    userId: input.userId,
    action: "EXPORT_CREATED",
    entityType: "export",
    entityId: row.id,
    metadata: {
      project_id: project.id,
      episode_id: episode.id,
      episode_number: episode.number,
      version_number: version,
      source: input.source,
      destination: input.destination,
      status: "PENDING",
    },
  });

  await scheduleExportPipeline(supabase, row.id, input.userId);
  revalidateExportPaths(project.id, episode.id);
  return { success: true, exportId: row.id, versionNumber: version, checklist: plan.checklist };
}

/**
 * Carga directa del master terminado fuera del estudio (Clipchamp) y de sus
 * subtítulos (PD-04). Devuelve una URL firmada para la ruta que decide el servidor.
 */
export async function requestExportUploadAction(input: {
  projectId: string;
  episodeId: string;
  kind: "master" | "srt" | "vtt";
  filename: string;
  size: number;
}): Promise<ExportActionResult & { path?: string; signedUrl?: string; contentType?: string }> {
  const ids = z
    .object({ projectId: z.string().uuid(), episodeId: z.string().uuid() })
    .safeParse(input);
  if (!ids.success) return { error: "Datos inválidos." };

  const resolved = resolveMediaForAssetType(input.kind === "master" ? "VIDEO" : "SUBTITLE", input.filename, input.size);
  if (resolved.error || !resolved.media) return { error: resolved.error ?? "Archivo no permitido." };
  if (input.kind !== "master" && resolved.media.extension !== input.kind) {
    return { error: `Se esperaba un archivo .${input.kind}.` };
  }

  try {
    const { supabase, workspaceId, project } = await requireProjectAccess(input.projectId, EXPORT_ROLES);
    const { episode, error } = await loadExportableEpisode(supabase, project.id, input.episodeId);
    if (!episode) return { error };

    const path = `${workspaceId}/exports/${episode.id}/externo/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${sanitizeFilename(input.filename)}`;
    const { ticket, error: ticketError } = await createUploadTicket(supabase, path, resolved.media.contentType);
    if (!ticket) return { error: ticketError };
    return { success: true, path: ticket.path, signedUrl: ticket.signedUrl, contentType: ticket.contentType };
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al preparar la carga." };
  }
}

/**
 * Registra un master externo ya subido: lo valida con ffprobe y genera los
 * mismos derivados que el ensamble del estudio (vertical, subtítulos, miniaturas).
 */
export async function registerExternalMasterAction(input: {
  projectId: string;
  episodeId: string;
  destination: "INTERNAL_MASTER" | "YOUTUBE" | "TIKTOK_REELS";
  masterPath: string;
  srtPath?: string;
  vttPath?: string;
  rightsConfirmed: boolean;
  noCloningConfirmed: boolean;
  notes?: string;
}): Promise<ExportActionResult> {
  const parsed = externalMasterSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId, project } = await requireProjectAccess(
      parsed.data.projectId,
      EXPORT_ROLES,
    );
    const { episode, error } = await loadExportableEpisode(supabase, project.id, parsed.data.episodeId);
    if (!episode) return { error };

    const prefix = `${workspaceId}/exports/${episode.id}/externo/`;
    const files: Array<[string, "VIDEO" | "SUBTITLE"]> = [[parsed.data.masterPath, "VIDEO"]];
    if (parsed.data.srtPath) files.push([parsed.data.srtPath, "SUBTITLE"]);
    if (parsed.data.vttPath) files.push([parsed.data.vttPath, "SUBTITLE"]);
    for (const [path, type] of files) {
      if (!path.startsWith(prefix) || path.includes("..")) {
        return { error: "La ruta del archivo no corresponde a este episodio. Vuelve a subirlo." };
      }
      const resolved = resolveMediaForAssetType(type, path, 1);
      if (!resolved.media) return { error: resolved.error ?? "Archivo no permitido." };
      const check = await verifyUploadedObject(supabase, path, {
        contentType: resolved.media.contentType,
        maxBytes: resolved.media.maxBytes,
      });
      if (check.error) return { error: check.error };
    }

    const version = await nextExportVersion(supabase, episode.id);
    const plan = await buildEpisodeExportPlan(supabase, { workspaceId, project, episode, exportVersion: version });
    // El master externo ya trae imagen y voz: no aplican los puntos de ensamble.
    const checks = plan.checklist.checks.filter((c) => c.id !== "official_outputs" && c.id !== "dialogue_audio");
    const checklist = { passed: checks.every((c) => c.passed), checks };
    if (!checklist.passed) {
      return { error: `La lista de verificación no pasó: ${describeFailedChecks(checklist)}`, checklist };
    }

    return await insertExport(supabase, {
      workspaceId,
      userId: user.id,
      project,
      episode,
      version,
      source: "EXTERNAL",
      destination: parsed.data.destination,
      notes: parsed.data.notes,
      plan: { ...plan, checklist },
      external: {
        master_uri: parsed.data.masterPath,
        srt_uri: parsed.data.srtPath || null,
        vtt_uri: parsed.data.vttPath || null,
      },
    });
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al registrar el master externo." };
  }
}

/**
 * Paquete de edición para terminar en Clipchamp (PD-04): línea de tiempo con
 * enlaces temporales a cada visual y voz aprobados, más subtítulos.
 */
export async function exportEditPackageAction(input: {
  projectId: string;
  episodeId: string;
}): Promise<ExportActionResult> {
  const ids = z.object({ projectId: z.string().uuid(), episodeId: z.string().uuid() }).safeParse(input);
  if (!ids.success) return { error: "Datos inválidos." };

  try {
    const { supabase, user, workspaceId, project } = await requireProjectAccess(input.projectId, EXPORT_ROLES);
    const { episode, error } = await loadExportableEpisode(supabase, project.id, input.episodeId);
    if (!episode) return { error };

    const plan = await buildEpisodeExportPlan(supabase, { workspaceId, project, episode, exportVersion: 0 });
    const paths = plan.segments.flatMap((s) => [s.visual?.uri, s.audio?.uri]).filter((p): p is string => Boolean(p));
    const expiresIn = 7 * 24 * 3600;
    const { data: signed } = paths.length
      ? await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrls([...new Set(paths)], expiresIn)
      : { data: [] };
    const urlByPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
    const cues = buildSubtitleCues(plan.segments.map((s) => ({ durationSec: s.durationSec, dialogue: s.dialogue })));

    let cursor = 0;
    const editPackage = {
      kind: "EDIT_PACKAGE",
      generated_at: new Date().toISOString(),
      links_expire_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
      target: "Clipchamp (u otro editor): importa los clips en orden, agrega gráficos de marca y exporta MP4 1920×1080 30 fps. Después súbelo como master externo.",
      episode: { id: episode.id, number: episode.number, title: episode.title, target_duration_sec: episode.target_duration_sec },
      timeline: plan.segments.map((s) => {
        const item = {
          order_index: s.orderIndex,
          start_sec: cursor,
          duration_sec: s.durationSec,
          dialogue: s.dialogue,
          visual: s.visual ? { path: s.visual.uri, url: urlByPath.get(s.visual.uri) ?? null, content_type: s.visual.contentType } : null,
          voice: s.audio ? { path: s.audio.uri, url: urlByPath.get(s.audio.uri) ?? null, content_type: s.audio.contentType } : null,
        };
        cursor += s.durationSec;
        return item;
      }),
      subtitles: { language: SUBTITLE_LANGUAGE, srt: toSrt(cues), vtt: toWebVtt(cues, SUBTITLE_LANGUAGE) },
      checklist: plan.checklist,
      traceability: plan.bundle,
    };

    const path = `${workspaceId}/exports/${episode.id}/paquetes-edicion/${Date.now()}-paquete-edicion.json`;
    const { error: uploadError } = await supabase.storage
      .from(STUDIO_ASSETS_BUCKET)
      .upload(path, Buffer.from(JSON.stringify(editPackage, null, 2), "utf8"), {
        contentType: "application/json",
        upsert: false,
      });
    if (uploadError) return { error: `No se pudo guardar el paquete de edición: ${uploadError.message}` };

    const { data: link } = await supabase.storage
      .from(STUDIO_ASSETS_BUCKET)
      .createSignedUrl(path, 600, { download: `EP${episode.number}-paquete-edicion.json` });

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "EDIT_PACKAGE_EXPORTED",
      entityType: "episode",
      entityId: episode.id,
      metadata: { project_id: project.id, path, scenes: plan.segments.length },
    });

    return { success: true, url: link?.signedUrl, checklist: plan.checklist };
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al generar el paquete de edición." };
  }
}

/**
 * Aprueba un master en VALIDATING que pasó la validación automática. La RPC
 * aprueba, pasa el episodio a EXPORTED, registra la revisión y audita (atómico).
 */
export async function approveExportMasterAction(input: {
  projectId: string;
  exportId: string;
  comments?: string;
}): Promise<ExportActionResult> {
  const parsed = idsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, project } = await requireProjectAccess(parsed.data.projectId, APPROVAL_ROLES);
    const { data: row } = await supabase
      .from("exports")
      .select("id, episode_id, version_number")
      .eq("id", parsed.data.exportId)
      .eq("project_id", project.id)
      .maybeSingle();
    if (!row) return { error: "Exportación no encontrada." };

    const { error } = await supabase.rpc("approve_export", {
      p_export_id: row.id,
      p_comments: input.comments?.trim() || null,
    });
    if (error) return { error: error.message };

    revalidateExportPaths(project.id, row.episode_id);
    return { success: true, exportId: row.id, versionNumber: row.version_number };
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al aprobar el master." };
  }
}

/**
 * Vista previa para quien aprueba: enlace corto al master o a un derivado de
 * una exportación en validación. Las aprobadas se descargan por la ruta
 * auditada `/api/exports/[id]/download`.
 */
export async function getExportPreviewUrlAction(input: {
  projectId: string;
  exportId: string;
  file: string;
}): Promise<ExportActionResult> {
  const parsed = idsSchema.safeParse(input);
  if (!parsed.success) return { error: "Datos inválidos." };

  try {
    const { supabase, project } = await requireProjectAccess(parsed.data.projectId, APPROVAL_ROLES);
    const { data: row } = await supabase
      .from("exports")
      .select("status, metadata")
      .eq("id", parsed.data.exportId)
      .eq("project_id", project.id)
      .maybeSingle();
    if (!row) return { error: "Exportación no encontrada." };
    if (row.status !== "VALIDATING" && row.status !== "FAILED") {
      return { error: "La vista previa es para exportaciones en validación." };
    }
    const files = ((row.metadata as Record<string, unknown> | null)?.files ?? {}) as Record<string, string>;
    const path = files[input.file];
    if (!path) return { error: "Ese archivo no existe en esta exportación." };
    const { data } = await supabase.storage.from(STUDIO_ASSETS_BUCKET).createSignedUrl(path, 600);
    if (!data?.signedUrl) return { error: "No se pudo generar la vista previa." };
    return { success: true, url: data.signedUrl };
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    return { error: "Error inesperado al abrir la vista previa." };
  }
}
