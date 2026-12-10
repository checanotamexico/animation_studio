import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { ExportStatus } from "@/types/database";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const states: Record<ExportStatus, string> = {
  PENDING: "queued",
  PROCESSING: "processing",
  VALIDATING: "completed",
  APPROVED: "completed",
  FAILED: "failed",
};

export async function GET(_request: Request, { params }: { params: Promise<{ exportId: string }> }) {
  const { exportId } = await params;
  if (!UUID.test(exportId)) return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión para consultar." }, { status: 401 });

  const { data: row, error } = await supabase.from("exports")
    .select("status, stage, progress, attempt, available_at, started_at, finished_at, created_at, updated_at, failure_reason, request_key, version_number")
    .eq("id", exportId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "No se pudo consultar la exportación." }, { status: 503 });
  if (!row) return NextResponse.json({ error: "Exportación no encontrada." }, { status: 404 });

  return NextResponse.json({
    exportId,
    versionNumber: row.version_number,
    status: row.status,
    state: states[row.status],
    stage: row.stage,
    progress: states[row.status] === "completed" ? 100 : row.progress,
    attempt: row.attempt,
    availableAt: row.status === "PENDING" ? row.available_at : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    error: row.request_key ? row.failure_reason
      : row.failure_reason ? "La exportación falló." : null,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
