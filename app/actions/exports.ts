"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAuditEvent } from "@/lib/audit";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import {
  APPROVAL_ROLES,
  AuthorizationError,
  canApproveContent,
  EXPORT_ROLES,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import {
  formatDuration,
  parseCreativeBrief,
  parseLicenseInfo,
  STUDIO_ASSETS_BUCKET,
} from "@/lib/domain/metadata";
import { getExportPreset } from "@/lib/export/presets";
import type { Json } from "@/types/database";

export interface ExportActionResult {
  error?: string;
  success?: boolean;
  exportId?: string;
  versionNumber?: number;
}

const createExportSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  episodeId: z.string().uuid("Episodio inválido."),
  preset: z.enum([
    "MASTER_1080P_MP4",
    "SOCIAL_VERTICAL_9_16",
    "PRODUCTION_BUNDLE_JSON",
  ]),
  destination: z.enum(["INTERNAL_MASTER", "YOUTUBE", "TIKTOK_REELS"]),
  rightsConfirmed: z.literal(true, {
    errorMap: () => ({
      message:
        "Debes confirmar que las licencias y procedencia de todos los activos están verificadas (Sección 16 del PRD).",
    }),
  }),
  noCloningConfirmed: z.literal(true, {
    errorMap: () => ({
      message:
        "Debes confirmar la revisión editorial y ausencia de clonación de voz o imagen no autorizada.",
    }),
  }),
  approveImmediately: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().default(""),
});

const approveExportSchema = z.object({
  projectId: z.string().uuid("Proyecto inválido."),
  exportId: z.string().uuid("Exportación inválida."),
});

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildMasterSlateSvg(input: {
  projectTitle: string;
  episodeNumber: number;
  episodeTitle: string;
  versionNumber: number;
  presetLabel: string;
  resolution: string;
  destination: string;
  totalDurationSec: number;
  scriptVersion: number | null;
  scenes: Array<{
    orderIndex: number;
    durationSec: number;
    description: string;
    provider: string;
  }>;
  generatedAtIso: string;
}): Uint8Array {
  const width = 960;
  const height = 540;
  const totalDur = Math.max(1, input.totalDurationSec);

  const barX = 48;
  const barWidth = width - 96;
  const barY = 340;
  const barHeight = 42;

  const palette = ["#6366f1", "#10b981", "#0ea5e9", "#f59e0b", "#ec4899"];
  let cursorX = barX;
  const segmentsSvg = input.scenes
    .map((sc, idx) => {
      const segDur = Math.max(1, sc.durationSec || Math.round(totalDur / Math.max(1, input.scenes.length)));
      const segW = Math.max(
        36,
        idx === input.scenes.length - 1
          ? barX + barWidth - cursorX
          : Math.round((segDur / totalDur) * barWidth),
      );
      const x = cursorX;
      cursorX += segW;
      const fill = palette[idx % palette.length];
      return `<g>
        <rect x="${x}" y="${barY}" width="${Math.max(12, segW - 3)}" height="${barHeight}" rx="6" fill="${fill}" opacity="0.88" />
        <text x="${x + 10}" y="${barY + 26}" fill="#ffffff" font-family="monospace" font-size="12" font-weight="bold">S${sc.orderIndex} (${sc.durationSec || 0}s)</text>
      </g>`;
    })
    .join("\n");

  const sceneLinesSvg = input.scenes
    .slice(0, 5)
    .map(
      (sc, idx) =>
        `<text x="48" y="${210 + idx * 22}" fill="#d4d4d8" font-family="monospace" font-size="13">• Escena #${sc.orderIndex} [${sc.durationSec || 0}s] — ${escapeXml(sc.description.slice(0, 62))} (${escapeXml(sc.provider)})</text>`,
    )
    .join("\n");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="slateBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#09090b" />
      <stop offset="100%" stop-color="#181825" />
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#slateBg)" />
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="16" fill="none" stroke="#3f3f46" stroke-width="2" />
  <rect x="48" y="48" width="230" height="28" rx="6" fill="#6366f1" opacity="0.22" />
  <text x="62" y="67" fill="#a5b4fc" font-family="monospace" font-size="13" font-weight="bold">AI ANIMATION STUDIO · MASTER</text>
  <rect x="${width - 248}" y="48" width="200" height="28" rx="6" fill="#10b981" opacity="0.2" />
  <text x="${width - 234}" y="67" fill="#6ee7b7" font-family="monospace" font-size="12" font-weight="bold">RIGHTS VERIFIED · v${input.versionNumber}</text>

  <text x="48" y="122" fill="#fafafa" font-family="sans-serif" font-size="30" font-weight="bold">${escapeXml(input.projectTitle)} — EP #${input.episodeNumber}</text>
  <text x="48" y="154" fill="#a1a1aa" font-family="sans-serif" font-size="18">${escapeXml(input.episodeTitle)}</text>
  <text x="48" y="182" fill="#818cf8" font-family="monospace" font-size="13">${escapeXml(input.presetLabel)} | ${escapeXml(input.resolution)} | Destino: ${escapeXml(input.destination)} | Guion: ${input.scriptVersion ? `v${input.scriptVersion}` : "N/A"} | Duración: ${escapeXml(formatDuration(input.totalDurationSec))}</text>

  ${sceneLinesSvg}

  <text x="48" y="${barY - 12}" fill="#a1a1aa" font-family="monospace" font-size="12">LÍNEA DE TIEMPO ENSAMBLADA (${input.scenes.length} ESCENAS APROBADAS)</text>
  ${segmentsSvg}

  <line x1="48" y1="436" x2="${width - 48}" y2="436" stroke="#27272a" stroke-width="1" />
  <text x="48" y="466" fill="#71717a" font-family="monospace" font-size="12">Generado: ${escapeXml(input.generatedAtIso)} | Trazabilidad completa adjunta en export-v${input.versionNumber}-bundle.json</text>
  <text x="48" y="490" fill="#52525b" font-family="monospace" font-size="11">FR-023 · AC-09 · Verificación humana de derechos y revisión editorial completada</text>
</svg>`;

  return new Uint8Array(Buffer.from(svg, "utf8"));
}

/**
 * Ensambla un episodio APPROVED/EXPORTED, genera el Paquete de Producción JSON
 * con trazabilidad completa (AC-09, Sección 18) y el Master Cue Sheet en `studio-assets`,
 * registra el registro en `exports`, actualiza el episodio a `EXPORTED` (al aprobarse)
 * y audita el evento en `audit_logs`.
 */
export async function createEpisodeExportAction(input: {
  projectId: string;
  episodeId: string;
  preset: "MASTER_1080P_MP4" | "SOCIAL_VERTICAL_9_16" | "PRODUCTION_BUNDLE_JSON";
  destination: "INTERNAL_MASTER" | "YOUTUBE" | "TIKTOK_REELS";
  rightsConfirmed: boolean;
  noCloningConfirmed: boolean;
  approveImmediately?: boolean;
  notes?: string;
}): Promise<ExportActionResult> {
  const parsed = createExportSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId, role, project } =
      await requireProjectAccess(parsed.data.projectId, EXPORT_ROLES);

    const { data: episode } = await supabase
      .from("episodes")
      .select("*")
      .eq("id", parsed.data.episodeId)
      .eq("project_id", project.id)
      .maybeSingle();

    if (!episode) {
      return { error: "Episodio no encontrado en este proyecto." };
    }

    if (episode.status !== "APPROVED" && episode.status !== "EXPORTED") {
      return {
        error: `Puerta de calidad bloqueada (FR-022): el episodio está en estado ${episode.status}. Debe estar APPROVED para poder exportarse.`,
      };
    }

    // Recopilar trazabilidad completa del episodio (AC-09 / Sección 18)
    const [scriptsRes, scenesRes, latestExportRes] = await Promise.all([
      supabase
        .from("scripts")
        .select("*")
        .eq("episode_id", episode.id)
        .eq("status", "APPROVED")
        .order("version_number", { ascending: false })
        .limit(1),
      supabase
        .from("scenes")
        .select("*")
        .eq("episode_id", episode.id)
        .order("order_index", { ascending: true }),
      supabase
        .from("exports")
        .select("version_number")
        .eq("episode_id", episode.id)
        .order("version_number", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const approvedScript = scriptsRes.data?.[0] ?? null;
    const scenes = scenesRes.data ?? [];

    if (scenes.length === 0) {
      return {
        error: "No se puede ensamblar un episodio sin escenas aprobadas.",
      };
    }

    const sceneIds = scenes.map((s) => s.id);

    const [shotsRes, tasksRes, reviewsRes, linksRes] = await Promise.all([
      supabase
        .from("shots")
        .select("*")
        .in("scene_id", sceneIds)
        .order("created_at", { ascending: true }),
      supabase
        .from("generation_tasks")
        .select("*")
        .in("scene_id", sceneIds)
        .order("created_at", { ascending: false }),
      supabase
        .from("reviews")
        .select("*")
        .eq("workspace_id", workspaceId)
        .eq("target_type", "SCENE")
        .eq("decision", "APPROVED")
        .in("target_id", sceneIds)
        .order("created_at", { ascending: false }),
      supabase
        .from("scene_asset_links")
        .select("scene_id, asset_id")
        .in("scene_id", sceneIds),
    ]);

    const shots = shotsRes.data ?? [];
    const tasks = tasksRes.data ?? [];
    const approvals = reviewsRes.data ?? [];
    const links = linksRes.data ?? [];

    const assetIds = Array.from(new Set(links.map((l) => l.asset_id)));
    const { data: assetsData } =
      assetIds.length > 0
        ? await supabase.from("assets").select("*").in("id", assetIds)
        : { data: [] };
    const assetMap = new Map((assetsData ?? []).map((a) => [a.id, a]));

    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const latestApprovalByScene = new Map(
      approvals.map((rev) => [rev.target_id, rev]),
    );
    // Preservar la aprobación más reciente (el array viene ordenado DESC)
    latestApprovalByScene.clear();
    for (const rev of approvals) {
      if (!latestApprovalByScene.has(rev.target_id)) {
        latestApprovalByScene.set(rev.target_id, rev);
      }
    }

    const nextVersion = (latestExportRes.data?.version_number ?? 0) + 1;
    const presetDef = getExportPreset(parsed.data.preset);
    const nowIso = new Date().toISOString();

    const totalDurationSec = scenes.reduce(
      (sum, sc) => sum + (sc.duration_sec ?? 0),
      0,
    );
    const totalAiCostUsd = tasks.reduce(
      (sum, t) => sum + (Number(t.cost_amount) || 0),
      0,
    );

    const reviewerProfiles = await loadProfiles(
      supabase,
      approvals.map((r) => r.reviewer_id),
    );

    const assembledTimeline = scenes.map((sc) => {
      const sceneShots = shots.filter((sh) => sh.scene_id === sc.id);
      const sceneTasks = tasks.filter((t) => t.scene_id === sc.id);
      const approval = latestApprovalByScene.get(sc.id) ?? null;
      const officialTask =
        (approval?.generation_task_id
          ? taskById.get(approval.generation_task_id)
          : null) ??
        sceneTasks.find((t) => t.status === "COMPLETED") ??
        null;

      const sceneAssets = links
        .filter((l) => l.scene_id === sc.id)
        .map((l) => assetMap.get(l.asset_id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a))
        .map((a) => ({
          asset_id: a.id,
          asset_group_id: a.asset_group_id,
          name: a.name,
          type: a.type,
          version_number: a.version_number,
          status: a.status,
          uri: a.uri,
          license_info: parseLicenseInfo(a.license_info),
        }));

      return {
        scene_id: sc.id,
        order_index: sc.order_index,
        duration_sec: sc.duration_sec ?? 0,
        status: sc.status,
        description: sc.description,
        action: sc.action,
        dialogue: sc.dialogue,
        shots: sceneShots.map((sh) => ({
          id: sh.id,
          shot_type: sh.shot_type,
          camera_lens: sh.camera_lens,
          framing: sh.framing,
          duration_sec: sh.duration_sec,
        })),
        official_output: officialTask
          ? {
              generation_task_id: officialTask.id,
              task_type: officialTask.task_type,
              attempt_number: officialTask.attempt_number,
              provider: officialTask.provider,
              model: officialTask.model,
              prompt: officialTask.prompt,
              result_uri: officialTask.result_uri,
              cost_amount: officialTask.cost_amount,
              cost_currency: officialTask.cost_currency,
              provider_metadata: officialTask.provider_metadata,
            }
          : null,
        approval: approval
          ? {
              review_id: approval.id,
              reviewer_id: approval.reviewer_id,
              reviewer_name: displayNameFor(reviewerProfiles, approval.reviewer_id),
              approved_at: approval.created_at,
              comments: approval.comments,
            }
          : null,
        linked_assets: sceneAssets,
      };
    });

    const willApproveNow =
      parsed.data.approveImmediately && canApproveContent(role);
    const initialStatus = willApproveNow ? "APPROVED" : "VALIDATING";

    const productionBundle = {
      schema_version: "1.0.0",
      studio: "AI Animation Studio",
      exported_at: nowIso,
      export_version: nextVersion,
      preset: {
        id: presetDef.id,
        label: presetDef.label,
        format: presetDef.format,
        resolution: presetDef.resolution,
        destination: parsed.data.destination,
      },
      workspace_id: workspaceId,
      project: {
        id: project.id,
        title: project.title,
        format: project.format,
        style: project.style,
      },
      episode: {
        id: episode.id,
        number: episode.number,
        title: episode.title,
        target_duration_sec: episode.target_duration_sec,
        assembled_duration_sec: totalDurationSec,
        creative_brief: parseCreativeBrief(episode.creative_brief),
      },
      approved_script: approvedScript
        ? {
            id: approvedScript.id,
            version_number: approvedScript.version_number,
            title: approvedScript.title,
            status: approvedScript.status,
            updated_at: approvedScript.updated_at,
            content: approvedScript.content,
          }
        : null,
      timeline: assembledTimeline,
      economics: {
        total_generation_tasks: tasks.length,
        total_ai_cost_usd: Number(totalAiCostUsd.toFixed(6)),
      },
      compliance_checklist: {
        rights_and_licenses_verified: true,
        no_unauthorized_voice_or_likeness_cloning: true,
        confirmed_by_user_id: user.id,
        confirmed_at: nowIso,
        editorial_notes: parsed.data.notes || null,
      },
      master_approval: willApproveNow
        ? {
            status: "APPROVED",
            approved_by: user.id,
            approved_at: nowIso,
          }
        : {
            status: "VALIDATING",
            approved_by: null,
            approved_at: null,
          },
    };

    const bundlePath = `${workspaceId}/exports/${episode.id}/export-v${nextVersion}-bundle.json`;
    const masterPath = `${workspaceId}/exports/${episode.id}/export-v${nextVersion}-master-slate.svg`;

    const bundleBytes = new Uint8Array(
      Buffer.from(JSON.stringify(productionBundle, null, 2), "utf8"),
    );
    const masterSlateBytes = buildMasterSlateSvg({
      projectTitle: project.title,
      episodeNumber: episode.number,
      episodeTitle: episode.title,
      versionNumber: nextVersion,
      presetLabel: presetDef.label,
      resolution: presetDef.resolution,
      destination: parsed.data.destination,
      totalDurationSec,
      scriptVersion: approvedScript?.version_number ?? null,
      scenes: assembledTimeline.map((sc) => ({
        orderIndex: sc.order_index,
        durationSec: sc.duration_sec,
        description: sc.description || `Escena #${sc.order_index}`,
        provider: sc.official_output?.provider ?? "manual",
      })),
      generatedAtIso: nowIso,
    });

    const [bundleUpload, masterUpload] = await Promise.all([
      supabase.storage
        .from(STUDIO_ASSETS_BUCKET)
        .upload(bundlePath, bundleBytes, {
          contentType: "application/json",
          upsert: true,
        }),
      supabase.storage
        .from(STUDIO_ASSETS_BUCKET)
        .upload(masterPath, masterSlateBytes, {
          contentType: "image/svg+xml",
          upsert: true,
        }),
    ]);

    if (bundleUpload.error) {
      return {
        error: `Error guardando paquete JSON en studio-assets: ${bundleUpload.error.message}`,
      };
    }

    if (masterUpload.error) {
      await supabase.storage.from(STUDIO_ASSETS_BUCKET).remove([bundlePath]);
      return {
        error: `Error guardando master slate en studio-assets: ${masterUpload.error.message}`,
      };
    }

    const metadataPayload = productionBundle as unknown as Json;

    const { data: exportRow, error: insertError } = await supabase
      .from("exports")
      .insert({
        workspace_id: workspaceId,
        project_id: project.id,
        episode_id: episode.id,
        version_number: nextVersion,
        preset: presetDef.id,
        format: presetDef.format,
        resolution: presetDef.resolution,
        destination: parsed.data.destination,
        status: initialStatus,
        master_uri: masterPath,
        bundle_uri: bundlePath,
        duration_sec: totalDurationSec,
        metadata: metadataPayload,
        approved_by: willApproveNow ? user.id : null,
        approved_at: willApproveNow ? nowIso : null,
        created_by: user.id,
      })
      .select("*")
      .single();

    if (insertError || !exportRow) {
      await supabase.storage
        .from(STUDIO_ASSETS_BUCKET)
        .remove([bundlePath, masterPath]);
      return {
        error: insertError?.message ?? "No se pudo registrar la exportación.",
      };
    }

    if (willApproveNow) {
      await supabase
        .from("episodes")
        .update({ status: "EXPORTED" })
        .eq("id", episode.id)
        .eq("project_id", project.id);

      await supabase.from("reviews").insert({
        workspace_id: workspaceId,
        target_type: "EXPORT",
        target_id: exportRow.id,
        reviewer_id: user.id,
        decision: "APPROVED",
        severity: "INFO",
        is_resolved: true,
        comments: `Master de exportación v${nextVersion} (${presetDef.id}) aprobado y entregado.`,
        created_by: user.id,
      });

      await logAuditEvent(supabase, {
        workspaceId,
        userId: user.id,
        action: "EXPORT_COMPLETED",
        entityType: "export",
        entityId: exportRow.id,
        metadata: {
          project_id: project.id,
          episode_id: episode.id,
          episode_number: episode.number,
          version_number: nextVersion,
          preset: presetDef.id,
          destination: parsed.data.destination,
          duration_sec: totalDurationSec,
          bundle_uri: bundlePath,
          master_uri: masterPath,
          status: "APPROVED",
        },
      });
    } else {
      await logAuditEvent(supabase, {
        workspaceId,
        userId: user.id,
        action: "EXPORT_CREATED",
        entityType: "export",
        entityId: exportRow.id,
        metadata: {
          project_id: project.id,
          episode_id: episode.id,
          episode_number: episode.number,
          version_number: nextVersion,
          preset: presetDef.id,
          destination: parsed.data.destination,
          status: "VALIDATING",
        },
      });
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/export");
    revalidatePath(`/dashboard/projects/${project.id}/export`);
    revalidatePath(`/dashboard/projects/${project.id}/episodes`);
    revalidatePath(`/dashboard/projects/${project.id}/episodes/${episode.id}`);

    return {
      success: true,
      exportId: exportRow.id,
      versionNumber: nextVersion,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al ensamblar la exportación." };
  }
}

/**
 * Aprueba una exportación en estado `VALIDATING`, pasa el episodio a `EXPORTED`
 * y registra `EXPORT_COMPLETED` en `audit_logs` (solo PRODUCER_ADMIN / CREATIVE_DIRECTOR).
 */
export async function approveExportMasterAction(input: {
  projectId: string;
  exportId: string;
}): Promise<ExportActionResult> {
  const parsed = approveExportSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  try {
    const { supabase, user, workspaceId, project } = await requireProjectAccess(
      parsed.data.projectId,
      APPROVAL_ROLES,
    );

    const { data: exportRow } = await supabase
      .from("exports")
      .select("*")
      .eq("id", parsed.data.exportId)
      .eq("project_id", project.id)
      .maybeSingle();

    if (!exportRow) {
      return { error: "Exportación no encontrada." };
    }

    if (exportRow.status === "APPROVED") {
      return { success: true, exportId: exportRow.id };
    }

    const nowIso = new Date().toISOString();
    const { error: updateErr } = await supabase
      .from("exports")
      .update({
        status: "APPROVED",
        approved_by: user.id,
        approved_at: nowIso,
      })
      .eq("id", exportRow.id);

    if (updateErr) {
      return { error: updateErr.message };
    }

    await supabase
      .from("episodes")
      .update({ status: "EXPORTED" })
      .eq("id", exportRow.episode_id)
      .eq("project_id", project.id);

    await supabase.from("reviews").insert({
      workspace_id: workspaceId,
      target_type: "EXPORT",
      target_id: exportRow.id,
      reviewer_id: user.id,
      decision: "APPROVED",
      severity: "INFO",
      is_resolved: true,
      comments: `Master de exportación v${exportRow.version_number} (${exportRow.preset}) aprobado para distribución.`,
      created_by: user.id,
    });

    await logAuditEvent(supabase, {
      workspaceId,
      userId: user.id,
      action: "EXPORT_COMPLETED",
      entityType: "export",
      entityId: exportRow.id,
      metadata: {
        project_id: project.id,
        episode_id: exportRow.episode_id,
        version_number: exportRow.version_number,
        preset: exportRow.preset,
        destination: exportRow.destination,
        status: "APPROVED",
      },
    });

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/export");
    revalidatePath(`/dashboard/projects/${project.id}/export`);
    revalidatePath(`/dashboard/projects/${project.id}/episodes`);
    revalidatePath(
      `/dashboard/projects/${project.id}/episodes/${exportRow.episode_id}`,
    );

    return {
      success: true,
      exportId: exportRow.id,
      versionNumber: exportRow.version_number,
    };
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return { error: err.message };
    }
    return { error: "Error inesperado al aprobar el master de exportación." };
  }
}
