import { NextResponse } from "next/server";
import { toCsv } from "@/lib/analytics/pilot";
import {
  PILOT_EPISODE_CSV_HEADERS,
  PILOT_SCENE_CSV_HEADERS,
  loadPilotEpisodeMetrics,
  loadPilotSceneMetrics,
  pilotEpisodeCsvRow,
  pilotSceneCsvRow,
} from "@/lib/analytics/pilot-data";
import { getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/** CSV del reporte del piloto (por episodio o por escena). La RLS limita los datos. */
export async function GET(request: Request) {
  const context = await getActiveWorkspaceContext();
  if (!context) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  const url = new URL(request.url);
  const type = url.searchParams.get("type") === "scenes" ? "scenes" : "episodes";
  const project = url.searchParams.get("project");
  const episode = url.searchParams.get("episode");
  const supabase = await createClient();
  const workspaceId = context.activeWorkspace.id;
  const stamp = new Date().toISOString().slice(0, 10);

  try {
    let csv: string;
    if (type === "scenes") {
      if (!episode || !UUID.test(episode)) {
        return NextResponse.json({ error: "Falta el episodio." }, { status: 400 });
      }
      const rows = await loadPilotSceneMetrics(supabase, workspaceId, episode);
      csv = toCsv(PILOT_SCENE_CSV_HEADERS, rows.map(pilotSceneCsvRow));
    } else {
      const rows = await loadPilotEpisodeMetrics(supabase, workspaceId, project && UUID.test(project) ? project : null);
      csv = toCsv(PILOT_EPISODE_CSV_HEADERS, rows.map(pilotEpisodeCsvRow));
    }
    return new NextResponse("﻿" + csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="piloto-${type === "scenes" ? "escenas" : "episodios"}-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[reports/pilot]", error);
    return NextResponse.json({ error: "No se pudo generar el reporte." }, { status: 500 });
  }
}
