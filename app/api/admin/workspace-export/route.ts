import { NextResponse } from "next/server";
import { canManageMembers, getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { STUDIO_ASSETS_BUCKET } from "@/lib/domain/metadata";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const PAGE = 1000;
const MAX_ROWS = 50000;

type Row = Record<string, unknown>;

/**
 * Exportación completa de los datos del workspace en JSON (WP-5.4, portabilidad).
 * Solo producción. Usa la sesión del usuario: la RLS decide qué sale. Incluye un
 * manifiesto de los archivos de Storage referenciados (no los binarios).
 * No incluye correos de perfiles ni tokens de invitación.
 */
export async function GET() {
  const context = await getActiveWorkspaceContext();
  if (!context) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  if (!canManageMembers(context.role)) {
    return NextResponse.json({ error: "Solo producción puede exportar el workspace." }, { status: 403 });
  }

  const supabase = await createClient();
  const workspaceId = context.activeWorkspace.id;

  async function readAll(
    table: string,
    columns: string,
    filter: { column: string; values: string[] } | { column: string; value: string },
  ): Promise<Row[]> {
    if ("values" in filter && filter.values.length === 0) return [];
    const rows: Row[] = [];
    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      // Tablas leídas por nombre dinámico: el cliente tipado no las acepta como string.
      let query = (supabase as unknown as { from: (t: string) => any }) // eslint-disable-line @typescript-eslint/no-explicit-any
        .from(table)
        .select(columns)
        .order("created_at", { ascending: true })
        .range(from, from + PAGE - 1);
      query = "values" in filter ? query.in(filter.column, filter.values) : query.eq(filter.column, filter.value);
      const { data, error } = await query;
      if (error) throw new Error(`${table}: ${error.message}`);
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < PAGE) break;
    }
    return rows;
  }

  try {
    const byWorkspace = { column: "workspace_id", value: workspaceId };
    const [workspace, members, projects, generationTasks, reviews, exportsRows, auditLogs, pilotInputs] =
      await Promise.all([
        supabase.from("workspaces").select("*").eq("id", workspaceId).maybeSingle(),
        readAll("workspace_members", "id, user_id, role, status, created_at", byWorkspace),
        readAll("projects", "*", byWorkspace),
        readAll("generation_tasks", "*", byWorkspace),
        readAll("reviews", "*", byWorkspace),
        readAll("exports", "*", byWorkspace),
        readAll("audit_logs", "*", byWorkspace),
        supabase.from("pilot_episode_inputs").select("*").eq("workspace_id", workspaceId),
      ]);

    const projectIds = projects.map((row) => String(row.id));
    const [episodes, characters, assets, projectMembers] = await Promise.all([
      readAll("episodes", "*", { column: "project_id", values: projectIds }),
      readAll("characters", "*", { column: "project_id", values: projectIds }),
      readAll("assets", "*", { column: "project_id", values: projectIds }),
      readAll("project_members", "*", { column: "project_id", values: projectIds }),
    ]);
    const episodeIds = episodes.map((row) => String(row.id));
    const [scripts, scenes] = await Promise.all([
      readAll("scripts", "*", { column: "episode_id", values: episodeIds }),
      readAll("scenes", "*", { column: "episode_id", values: episodeIds }),
    ]);

    const userIds = Array.from(new Set(members.map((row) => String(row.user_id))));
    const { data: profiles } = userIds.length
      ? await supabase.from("profiles").select("user_id, display_name").in("user_id", userIds)
      : { data: [] };

    const stripSearch = (rows: Row[]) =>
      rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "search_vector")));
    const storagePaths = new Set<string>();
    const addPath = (value: unknown) => {
      if (typeof value === "string" && value.startsWith(`${workspaceId}/`)) storagePaths.add(value);
    };
    assets.forEach((row) => addPath(row.uri));
    generationTasks.forEach((row) => addPath(row.result_uri));
    exportsRows.forEach((row) => {
      addPath(row.master_uri);
      addPath(row.bundle_uri);
      const files = (row.metadata as { files?: Record<string, unknown> } | null)?.files;
      if (files && typeof files === "object") Object.values(files).forEach(addPath);
    });

    const payload = {
      format: "michiestudio-workspace-export",
      version: 1,
      generated_at: new Date().toISOString(),
      workspace: workspace.data,
      members: members.map((row) => ({
        ...row,
        display_name: profiles?.find((profile) => profile.user_id === row.user_id)?.display_name ?? null,
      })),
      projects: stripSearch(projects),
      project_members: projectMembers,
      episodes: stripSearch(episodes),
      scripts,
      scenes: stripSearch(scenes),
      characters,
      assets: stripSearch(assets),
      generation_tasks: generationTasks,
      reviews,
      exports: exportsRows,
      pilot_episode_inputs: pilotInputs.data ?? [],
      audit_logs: auditLogs,
      storage_manifest: {
        bucket: STUDIO_ASSETS_BUCKET,
        note: "Rutas de archivos referenciados; descárgalos con la API de Storage o desde el panel de Supabase.",
        paths: Array.from(storagePaths).sort(),
      },
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="workspace-${workspaceId.slice(0, 8)}-${payload.generated_at.slice(0, 10)}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[admin/workspace-export]", error);
    return NextResponse.json({ error: "No se pudo exportar el workspace." }, { status: 500 });
  }
}
