import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRight, Users } from "lucide-react";
import { ProjectTeamClient } from "@/components/projects/project-team-client";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AuthorizationError,
  canManageProjectTeam,
  requireProjectAccess,
} from "@/lib/auth/permissions";
import { loadProfiles } from "@/lib/profiles";

export const dynamic = "force-dynamic";

export default async function ProjectTeamPage({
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

  const { supabase, project, workspaceId, role } = access;

  const [teamRes, membersRes] = await Promise.all([
    supabase
      .from("project_members")
      .select("user_id, responsibility")
      .eq("project_id", project.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("workspace_members")
      .select("user_id, role")
      .eq("workspace_id", workspaceId)
      .eq("status", "ACTIVE"),
  ]);

  const members = membersRes.data ?? [];
  const roleByUser = new Map(members.map((m) => [m.user_id, m.role]));
  const profiles = await loadProfiles(supabase, [
    ...members.map((m) => m.user_id),
    ...(teamRes.data ?? []).map((t) => t.user_id),
  ]);

  const team = (teamRes.data ?? []).map((t) => ({
    userId: t.user_id,
    responsibility: t.responsibility,
    displayName: profiles.get(t.user_id)?.displayName ?? "Usuario",
    role: roleByUser.get(t.user_id) ?? "WRITER",
  }));

  const candidates = members.map((m) => ({
    userId: m.user_id,
    role: m.role,
    displayName: profiles.get(m.user_id)?.displayName ?? "Usuario",
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/dashboard/projects" className="hover:text-foreground">
          Proyectos
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground">{project.title}</span>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-indigo-300">Equipo</span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-indigo-300" />
            Equipo de {project.title}
          </CardTitle>
          <CardDescription>
            Personas del workspace asignadas a este proyecto y su
            responsabilidad. Lo administran PRODUCER_ADMIN y CREATIVE_DIRECTOR.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProjectTeamClient
            projectId={project.id}
            canManage={canManageProjectTeam(role)}
            team={team}
            candidates={candidates}
          />
        </CardContent>
      </Card>
    </div>
  );
}
