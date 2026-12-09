import { redirect } from "next/navigation";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import {
  getActiveWorkspaceContext,
  getUserActiveMemberships,
} from "@/lib/auth/permissions";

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

  const workspaceOptions = context.memberships.map((m) => ({
    id: m.workspace.id,
    name: m.workspace.name,
    plan: m.workspace.plan,
    role: m.role,
  }));

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <DashboardSidebar
        activeWorkspaceId={context.activeWorkspace.id}
        workspaces={workspaceOptions}
        userEmail={context.user.email ?? "usuario"}
        role={context.role}
      />
      <main className="flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-6xl px-6 py-8">{children}</div>
      </main>
    </div>
  );
}
