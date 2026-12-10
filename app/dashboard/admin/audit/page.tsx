import { redirect } from "next/navigation";
import { Download, History, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { loadAuditEntries, parseAuditFilters } from "@/lib/analytics/audit";
import { canApproveContent, getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { displayNameFor, loadProfiles } from "@/lib/profiles";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 200;

const ENTITY_LABELS: Record<string, string> = {
  project: "Proyecto",
  episode: "Episodio",
  scene: "Escena",
  asset: "Activo",
  script: "Guion",
  export: "Exportación",
  generation_task: "Tarea de IA",
  workspace: "Workspace",
  workspace_member: "Miembro",
  user: "Usuario",
  review: "Revisión",
};

function describeMetadata(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return "";
  const text = Object.entries(metadata as Record<string, unknown>)
    .slice(0, 4)
    .map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
    .join(" · ");
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

/** Registro de auditoría con filtros y exportación CSV (PRD: trazabilidad). */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getActiveWorkspaceContext();
  if (!context) redirect("/onboarding");

  if (!canApproveContent(context.role)) {
    return (
      <Card>
        <CardContent className="flex items-start gap-3 p-6 text-sm text-amber-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Solo producción o dirección creativa pueden consultar el registro de auditoría.
        </CardContent>
      </Card>
    );
  }

  const params = await searchParams;
  const filters = parseAuditFilters(params);
  const supabase = await createClient();
  const workspaceId = context.activeWorkspace.id;

  const [entries, { data: members }, { data: actionRows }] = await Promise.all([
    loadAuditEntries(supabase, workspaceId, filters, PAGE_SIZE),
    supabase.from("workspace_members").select("user_id").eq("workspace_id", workspaceId),
    supabase
      .from("audit_logs")
      .select("action, entity_type")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);
  const profiles = await loadProfiles(supabase, (members ?? []).map((member) => member.user_id));
  const actions = Array.from(new Set((actionRows ?? []).map((row) => row.action))).sort();
  const entityTypes = Array.from(new Set((actionRows ?? []).map((row) => row.entity_type))).sort();
  const csvQuery = new URLSearchParams(
    Object.entries({
      action: filters.action,
      entity: filters.entityType,
      actor: filters.actorId,
      from: filters.from,
      to: filters.to,
    }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();

  const selectClass =
    "h-9 w-full rounded-md border border-border bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6B2B]/40";

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <History className="h-3.5 w-3.5" aria-hidden />
            Seguimiento
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Auditoría</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Quién hizo qué y cuándo en este workspace. El registro es inmutable y se conserva tres años.
          </p>
        </div>
        <a
          href={`/api/reports/audit${csvQuery ? `?${csvQuery}` : ""}`}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-semibold text-[#132238] hover:bg-secondary"
        >
          <Download className="h-3.5 w-3.5" aria-hidden />
          Descargar CSV
        </a>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent>
          <form method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <label htmlFor="audit-action" className="text-xs font-medium">Acción</label>
              <select id="audit-action" name="action" defaultValue={filters.action ?? ""} className={selectClass}>
                <option value="">Todas</option>
                {actions.map((action) => (
                  <option key={action} value={action}>{action}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="audit-entity" className="text-xs font-medium">Entidad</label>
              <select id="audit-entity" name="entity" defaultValue={filters.entityType ?? ""} className={selectClass}>
                <option value="">Todas</option>
                {entityTypes.map((entity) => (
                  <option key={entity} value={entity}>{ENTITY_LABELS[entity] ?? entity}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="audit-actor" className="text-xs font-medium">Usuario</label>
              <select id="audit-actor" name="actor" defaultValue={filters.actorId ?? ""} className={selectClass}>
                <option value="">Todos</option>
                {(members ?? []).map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {displayNameFor(profiles, member.user_id)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="audit-from" className="text-xs font-medium">Desde</label>
              <input id="audit-from" name="from" type="date" defaultValue={filters.from ?? ""} className={selectClass} />
            </div>
            <div className="space-y-1">
              <label htmlFor="audit-to" className="text-xs font-medium">Hasta</label>
              <input id="audit-to" name="to" type="date" defaultValue={filters.to ?? ""} className={selectClass} />
            </div>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
              <button
                type="submit"
                className="inline-flex h-9 items-center rounded-md bg-[#132238] px-4 text-sm font-semibold text-white hover:bg-[#132238]/90"
              >
                Aplicar filtros
              </button>
              <a href="/dashboard/admin/audit" className="inline-flex h-9 items-center rounded-md border border-border bg-white px-4 text-sm">
                Limpiar
              </a>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Eventos</CardTitle>
          <CardDescription>
            {entries.length === PAGE_SIZE
              ? `Se muestran los ${PAGE_SIZE} más recientes; descarga el CSV para ver hasta 5000.`
              : `${entries.length} evento(s).`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay eventos con estos filtros.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <caption className="sr-only">Eventos de auditoría</caption>
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">Fecha</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Usuario</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Acción</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Entidad</th>
                    <th scope="col" className="py-2 font-medium">Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id} className="border-b align-top last:border-0">
                      <td className="whitespace-nowrap py-2 pr-3 text-xs tabular-nums">
                        <time dateTime={entry.created_at}>
                          {new Date(entry.created_at).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}
                        </time>
                      </td>
                      <td className="py-2 pr-3">{entry.actor_name}</td>
                      <td className="py-2 pr-3 font-mono text-xs">{entry.action}</td>
                      <td className="py-2 pr-3 text-xs">
                        {ENTITY_LABELS[entry.entity_type] ?? entry.entity_type}
                        <span className="block font-mono text-[11px] text-muted-foreground">{entry.entity_id.slice(0, 8)}</span>
                      </td>
                      <td className="py-2 text-xs text-muted-foreground">{describeMetadata(entry.metadata)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
