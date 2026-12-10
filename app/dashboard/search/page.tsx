import Link from "next/link";
import { redirect } from "next/navigation";
import { Box, Clapperboard, Film, FolderKanban, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getActiveWorkspaceContext } from "@/lib/auth/permissions";
import { EPISODE_STATUS_LABELS, PROJECT_STATUS_LABELS } from "@/lib/domain/lifecycle";
import { ASSET_STATUS_LABELS, SCENE_STATUS_LABELS } from "@/lib/domain/metadata";
import { createClient } from "@/lib/supabase/server";
import type { SearchResultRow } from "@/types/database";

export const dynamic = "force-dynamic";

const KIND_META: Record<SearchResultRow["kind"], { label: string; icon: typeof Box }> = {
  PROJECT: { label: "Proyecto", icon: FolderKanban },
  EPISODE: { label: "Episodio", icon: Film },
  SCENE: { label: "Escena", icon: Clapperboard },
  ASSET: { label: "Activo", icon: Box },
};

function hrefFor(row: SearchResultRow) {
  switch (row.kind) {
    case "PROJECT":
      return `/dashboard/projects/${row.id}/episodes`;
    case "EPISODE":
      return `/dashboard/projects/${row.project_id}/episodes/${row.id}`;
    case "SCENE":
      return `/dashboard/projects/${row.project_id}/review/scenes/${row.id}`;
    case "ASSET":
      return `/dashboard/projects/${row.project_id}/assets/${row.id}`;
  }
}

function statusLabel(row: SearchResultRow) {
  const labels: Record<string, string> = {
    ...(row.kind === "PROJECT" ? PROJECT_STATUS_LABELS : {}),
    ...(row.kind === "EPISODE" ? EPISODE_STATUS_LABELS : {}),
    ...(row.kind === "SCENE" ? SCENE_STATUS_LABELS : {}),
    ...(row.kind === "ASSET" ? ASSET_STATUS_LABELS : {}),
  };
  return labels[row.status] ?? row.status;
}

/** Búsqueda global del workspace (WP-5.3): texto completo en español, respeta la RLS. */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; kind?: string }>;
}) {
  const context = await getActiveWorkspaceContext();
  if (!context) redirect("/onboarding");
  const params = await searchParams;
  const q = (params.q ?? "").trim().slice(0, 200);
  const kind = params.kind && params.kind in KIND_META ? (params.kind as SearchResultRow["kind"]) : null;

  let results: SearchResultRow[] = [];
  let error: string | null = null;
  if (q.length >= 2) {
    const supabase = await createClient();
    const { data, error: rpcError } = await supabase.rpc("search_workspace", {
      p_workspace_id: context.activeWorkspace.id,
      p_query: q,
      p_limit: 60,
    });
    if (rpcError) error = "No se pudo completar la búsqueda.";
    results = (data ?? []) as SearchResultRow[];
  }
  const visible = kind ? results.filter((row) => row.kind === kind) : results;
  const counts = results.reduce<Record<string, number>>((acc, row) => {
    acc[row.kind] = (acc[row.kind] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Buscar</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Proyectos, episodios, escenas y activos del workspace activo.
        </p>
      </div>

      <form method="get" role="search" className="flex gap-2">
        <label htmlFor="search-page-q" className="sr-only">
          Texto a buscar
        </label>
        <input
          id="search-page-q"
          name="q"
          type="search"
          defaultValue={q}
          minLength={2}
          maxLength={200}
          autoFocus
          placeholder="Ej. noticiero, apertura, conductor…"
          className="h-10 flex-1 rounded-md border border-border bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6B2B]/40"
        />
        <button
          type="submit"
          className="inline-flex h-10 items-center gap-2 rounded-md bg-[#132238] px-4 text-sm font-semibold text-white hover:bg-[#132238]/90"
        >
          <Search className="h-4 w-4" aria-hidden />
          Buscar
        </button>
      </form>

      {q.length >= 2 && results.length > 0 && (
        <nav aria-label="Filtrar resultados por tipo" className="flex flex-wrap gap-2 text-xs">
          <Link
            href={`/dashboard/search?q=${encodeURIComponent(q)}`}
            className={`rounded-full border px-3 py-1 ${kind ? "border-border bg-white" : "border-[#132238] bg-[#132238] text-white"}`}
          >
            Todo ({results.length})
          </Link>
          {(Object.keys(KIND_META) as SearchResultRow["kind"][])
            .filter((key) => counts[key])
            .map((key) => (
              <Link
                key={key}
                href={`/dashboard/search?q=${encodeURIComponent(q)}&kind=${key}`}
                className={`rounded-full border px-3 py-1 ${kind === key ? "border-[#132238] bg-[#132238] text-white" : "border-border bg-white"}`}
              >
                {KIND_META[key].label} ({counts[key]})
              </Link>
            ))}
        </nav>
      )}

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {q.length < 2 ? (
        <p className="text-sm text-muted-foreground">Escribe al menos 2 caracteres.</p>
      ) : visible.length === 0 && !error ? (
        <p className="text-sm text-muted-foreground">Sin resultados para «{q}».</p>
      ) : (
        <ul className="space-y-2" aria-label="Resultados">
          {visible.map((row) => {
            const meta = KIND_META[row.kind];
            const Icon = meta.icon;
            return (
              <li key={`${row.kind}-${row.id}`}>
                <Card className="transition-colors hover:border-[#FF6B2B]/50">
                  <CardContent className="p-0">
                    <Link href={hrefFor(row)} className="flex items-start gap-3 p-4">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#2D3748]" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{row.title}</span>
                        {row.subtitle && (
                          <span className="block truncate text-xs text-muted-foreground">{row.subtitle}</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <Badge variant="outline">{meta.label}</Badge>
                        <Badge variant="secondary">{statusLabel(row)}</Badge>
                      </span>
                    </Link>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
