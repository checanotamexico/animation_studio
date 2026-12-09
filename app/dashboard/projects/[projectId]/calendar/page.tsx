import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarDays, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AuthorizationError,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { groupEpisodesByWeek } from "@/lib/domain/calendar";
import { EPISODE_STATUS_LABELS } from "@/lib/domain/lifecycle";

export const dynamic = "force-dynamic";

export default async function ProjectCalendarPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;

  let access;
  try {
    access = await requireProjectAccess(projectId);
  } catch (err) {
    if (err instanceof AuthorizationError && err.code === "UNAUTHENTICATED") {
      redirect("/login");
    }
    notFound();
  }

  const { supabase, project } = access;
  const { data: episodes } = await supabase
    .from("episodes")
    .select("id, number, title, status, due_date")
    .eq("project_id", project.id)
    .order("due_date", { ascending: true, nullsFirst: false });

  const groups = groupEpisodesByWeek(episodes ?? []);
  const now = Date.now();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/dashboard/projects" className="hover:text-foreground">
          Proyectos
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground">{project.title}</span>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-indigo-300">Calendario</span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="h-4 w-4 text-indigo-300" />
            Calendario de entregas
          </CardTitle>
          <CardDescription>
            Episodios agrupados por semana de su fecha objetivo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {groups.length === 0 && (
            <p className="text-sm text-muted-foreground">Este proyecto aún no tiene episodios.</p>
          )}
          {groups.map((group) => (
            <section key={group.key} className="space-y-2">
              <h2 className="text-sm font-semibold">{group.label}</h2>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {group.episodes.map((ep) => {
                  const overdue =
                    ep.due_date !== null &&
                    new Date(ep.due_date).getTime() < now &&
                    ep.status !== "APPROVED" &&
                    ep.status !== "EXPORTED";
                  return (
                    <li key={ep.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <Link
                        href={`/dashboard/projects/${project.id}/episodes/${ep.id}`}
                        className="font-medium hover:text-indigo-200"
                      >
                        EP #{ep.number} · {ep.title}
                      </Link>
                      <span className="flex items-center gap-2">
                        {overdue && <Badge variant="destructive">Atrasado</Badge>}
                        <Badge variant="secondary">{EPISODE_STATUS_LABELS[ep.status]}</Badge>
                        <span className="font-mono text-xs text-muted-foreground">
                          {ep.due_date
                            ? new Date(ep.due_date).toLocaleDateString("es-MX", { dateStyle: "medium" })
                            : "Sin fecha"}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
