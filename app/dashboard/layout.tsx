import { redirect } from "next/navigation";
import { NotificationBell } from "@/components/dashboard/notification-bell";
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
  const [{ data: projectRows }, { data: profile }, { data: notifications }, { count: unread }] = await Promise.all([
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
    supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(15),
    supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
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
    <div className="flex min-h-screen flex-col bg-[#F7F4EE] md:flex-row">
      <DashboardSidebar
        activeWorkspaceId={context.activeWorkspace.id}
        workspaces={workspaceOptions}
        projects={projects}
        userEmail={context.user.email ?? "usuario"}
        displayName={profile?.display_name ?? null}
        role={context.role}
      />
      <main className="flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-6xl px-6 py-7">
          <div className="mb-5 flex items-center justify-between border-b border-border/80 pb-3.5">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#2D3748]/80">
              <span className="inline-block h-2 w-2 rounded-full bg-[#FF6B2B]" />
              <span className="font-semibold text-[#132238]">
                Michiestudio IA Animacion
              </span>
              <span className="hidden sm:inline text-[#2D3748]/50">·</span>
              <span className="hidden sm:inline">by Checa Nota México</span>
            </div>
            <div className="flex items-center gap-2">
            <form action="/dashboard/search" method="get" role="search" className="hidden sm:block">
              <label htmlFor="global-search" className="sr-only">
                Buscar en el workspace
              </label>
              <input
                id="global-search"
                name="q"
                type="search"
                minLength={2}
                maxLength={200}
                placeholder="Buscar proyectos, episodios, escenas…"
                className="h-8 w-64 rounded-md border border-border bg-white px-3 text-xs text-[#132238] placeholder:text-[#2D3748]/70 focus:outline-none focus:ring-2 focus:ring-[#FF6B2B]/40"
              />
            </form>
            <NotificationBell
              key={user.id}
              userId={user.id}
              initial={notifications ?? []}
              initialUnread={unread ?? 0}
            />
            </div>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
