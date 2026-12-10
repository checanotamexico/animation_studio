import { NextResponse } from "next/server";
import { AUDIT_CSV_HEADERS, auditCsvRow, loadAuditEntries, parseAuditFilters } from "@/lib/analytics/audit";
import { toCsv } from "@/lib/analytics/pilot";
import { canApproveContent, getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** CSV del registro de auditoría con los mismos filtros de la pantalla (máx. 5000 filas). */
export async function GET(request: Request) {
  const context = await getActiveWorkspaceContext();
  if (!context) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  if (!canApproveContent(context.role)) {
    return NextResponse.json({ error: "Solo producción o dirección creativa." }, { status: 403 });
  }

  const url = new URL(request.url);
  const filters = parseAuditFilters(Object.fromEntries(url.searchParams.entries()));
  try {
    const supabase = await createClient();
    const entries = await loadAuditEntries(supabase, context.activeWorkspace.id, filters, 5000);
    const csv = toCsv(AUDIT_CSV_HEADERS, entries.map(auditCsvRow));
    return new NextResponse("﻿" + csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="auditoria-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[reports/audit]", error);
    return NextResponse.json({ error: "No se pudo generar el CSV." }, { status: 500 });
  }
}
