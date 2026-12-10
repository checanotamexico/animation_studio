import { NextResponse } from "next/server";
import { isAuthorizedInternalRequest } from "@/lib/auth/internal-token";
import { retentionPurgeEnabled, runRetention } from "@/lib/ops/retention";
import { createWorkerSupabaseClient } from "@/lib/supabase/worker-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

/**
 * Retención PD-06 (WP-5.4). La dispara Supabase Cron a diario con el token interno.
 * Sin RETENTION_PURGE_ENABLED=true (o con ?dry_run=1) solo cuenta candidatos.
 */
export async function POST(request: Request) {
  if (!isAuthorizedInternalRequest(request)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const url = new URL(request.url);
  const dryRun = !retentionPurgeEnabled() || url.searchParams.get("dry_run") === "1";
  try {
    const result = await runRetention(createWorkerSupabaseClient(), { dryRun });
    console.info("[ops/retention]", JSON.stringify(result));
    return NextResponse.json(result);
  } catch (error) {
    console.error("[ops/retention]", error);
    return NextResponse.json({ error: "No se pudo aplicar la retención." }, { status: 503 });
  }
}

export const GET = POST;
