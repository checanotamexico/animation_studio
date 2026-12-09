import { redirect } from "next/navigation";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import {
  getActiveWorkspaceContext,
  getUserActiveMemberships,
} from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, memberships, error } = await getUserActiveMemberships();

  if (!user) {
    redirect("/login");
  }

  if (error) {
    redirect("/onboarding");
  }

  if (memberships.length === 0) {
    redirect("/onboarding");
  }

  const context = await getActiveWorkspaceContext();
  if (!context) {
    redirect("/onboarding");
  }

  const supabase = await createClient();
  const [{ data: projectRows }, { data: profile }] = await Promise.all([
    supabase
      .from("projects")
      .select("id, title, status")
      .eq("workspace_id", context.activeWorkspace.id)
      .neq("status", "ARCHIVED")
      .order("created_at", { ascending: false }),
    supabase
      .from("profiles")
      .select("display_name")
      .eq("user_id", context.user.id)
      .maybeSingle(),
  ]);

  const workspaceOptions = context.memberships.map((m) => ({
    id: m.workspace.id,
    name: m.workspace.name,
    plan: m.workspace.plan,
    role: m.role,
  }));

  const projects = (projectRows ?? []).map((p) => ({
    id: p.id,
    title: p.title,
    status: p.status,
  }));

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <DashboardSidebar
        activeWorkspaceId={context.activeWorkspace.id}
        workspaces={workspaceOptions}
        projects={projects}
        userEmail={context.user.email ?? "usuario"}
        displayName={profile?.display_name ?? null}
        role={context.role}
      />
      <main className="flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-6xl px-6 py-8">{children}</div>
      </main>
    </div>
  );
}
