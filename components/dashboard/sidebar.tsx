"use client";

import { useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Box,
  BarChart3,
  CheckCircle2,
  Cpu,
  History,
  Film,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Plus,
  Send,
  Shield,
  Sparkles,
  UserCircle,
  Users,
} from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { switchWorkspaceAction } from "@/app/actions/workspaces";
import { MichiBrandLockup } from "@/components/brand/michi-brand";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { canApproveContent, canManageMembers, ROLE_LABELS } from "@/lib/auth/roles";
import type { ProjectStatus, WorkspaceRole } from "@/types/database";

interface SidebarProps {
  activeWorkspaceId: string;
  workspaces: Array<{
    id: string;
    name: string;
    plan: string;
    role: WorkspaceRole;
  }>;
  projects: Array<{
    id: string;
    title: string;
    status: ProjectStatus;
  }>;
  userEmail: string;
  displayName: string | null;
  role: WorkspaceRole;
}

export function DashboardSidebar({
  activeWorkspaceId,
  workspaces,
  projects,
  userEmail,
  displayName,
  role,
}: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [isSwitching, startTransition] = useTransition();

  const projectMatch = pathname.match(/^\/dashboard\/projects\/([^/]+)/);
  const urlProjectId = projectMatch?.[1];
  const activeProject =
    projects.find((p) => p.id === urlProjectId) ?? projects[0] ?? null;

  const episodesHref = activeProject
    ? `/dashboard/projects/${activeProject.id}/episodes`
    : "/dashboard/episodes";
  const assetsHref = activeProject
    ? `/dashboard/projects/${activeProject.id}/assets`
    : "/dashboard/assets";
  const productionHref = activeProject
    ? `/dashboard/projects/${activeProject.id}/production`
    : "/dashboard/production";
  const reviewHref = activeProject
    ? `/dashboard/projects/${activeProject.id}/review`
    : "/dashboard/review";
  const exportHref = activeProject
    ? `/dashboard/projects/${activeProject.id}/export`
    : "/dashboard/export";

  const isOverviewActive = pathname === "/dashboard";
  const isProjectsActive = pathname === "/dashboard/projects";
  const isEpisodesActive =
    pathname === "/dashboard/episodes" ||
    /^\/dashboard\/projects\/[^/]+\/episodes(\/|$)/.test(pathname);
  const isAssetsActive =
    pathname === "/dashboard/assets" ||
    /^\/dashboard\/projects\/[^/]+\/assets(\/|$)/.test(pathname);
  const isProductionActive =
    pathname === "/dashboard/production" ||
    pathname.startsWith("/dashboard/production/") ||
    /^\/dashboard\/projects\/[^/]+\/production(\/|$)/.test(pathname);
  const isReviewActive =
    pathname === "/dashboard/review" ||
    pathname.startsWith("/dashboard/review/") ||
    /^\/dashboard\/projects\/[^/]+\/review(\/|$)/.test(pathname);
  const isMembersActive = pathname.startsWith("/dashboard/admin/members");
  const isProvidersActive = pathname.startsWith("/dashboard/admin/providers");
  const isAuditActive = pathname.startsWith("/dashboard/admin/audit");
  const isPilotActive = pathname.startsWith("/dashboard/pilot");
  const isExportActive =
    pathname === "/dashboard/export" ||
    pathname.startsWith("/dashboard/export/") ||
    /^\/dashboard\/projects\/[^/]+\/export(\/|$)/.test(pathname);

  function handleWorkspaceChange(nextWorkspaceId: string) {
    if (nextWorkspaceId === activeWorkspaceId) return;
    startTransition(async () => {
      const result = await switchWorkspaceAction(nextWorkspaceId);
      if (!result.error) {
        router.push("/dashboard");
        router.refresh();
      }
    });
  }

  function handleProjectSwitch(nextProjectId: string) {
    if (isAssetsActive) {
      router.push(`/dashboard/projects/${nextProjectId}/assets`);
    } else if (isProductionActive) {
      router.push(`/dashboard/projects/${nextProjectId}/production`);
    } else if (isReviewActive) {
      router.push(`/dashboard/projects/${nextProjectId}/review`);
    } else if (isExportActive) {
      router.push(`/dashboard/projects/${nextProjectId}/export`);
    } else {
      router.push(`/dashboard/projects/${nextProjectId}/episodes`);
    }
  }

  const navLinkClass = (active: boolean) =>
    `relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      active
        ? "bg-[#FF6B2B]/18 text-white font-semibold ring-1 ring-[#FF6B2B]/45 before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-full before:bg-[#FF6B2B]"
        : "text-[#F7F4EE]/75 hover:bg-white/8 hover:text-white"
    }`;

  return (
    <aside className="flex w-full shrink-0 flex-col bg-[#132238] text-[#F7F4EE] border-b border-white/10 md:h-screen md:sticky md:top-0 md:w-72 md:border-b-0 md:border-r md:border-[#0B1626] shadow-[2px_0_16px_rgba(19,34,56,0.14)]">
      {/* Top editorial brand accent bar */}
      <div className="flex h-1.5 w-full shrink-0">
        <div className="w-2/5 bg-[#FF6B2B]" />
        <div className="flex-1 bg-[#1D3557]" />
        <div className="w-1/5 bg-[#1E9E6A]" />
      </div>

      {/* Brand */}
      <div className="border-b border-white/10 px-4 py-4">
        <Link href="/dashboard" className="block focus:outline-none">
          <MichiBrandLockup variant="sidebar" />
        </Link>
      </div>

      {/* Workspace Selector & Role */}
      <div className="space-y-3 border-b border-white/10 p-4">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#F7F4EE]/60">
            Workspace activo
          </span>
          <Link
            href="/onboarding?new=1"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF8A54] hover:text-[#FF6B2B] transition-colors"
          >
            <Plus className="h-3 w-3" />
            Nuevo
          </Link>
        </div>

        <Select
          value={activeWorkspaceId}
          onValueChange={handleWorkspaceChange}
          disabled={isSwitching}
        >
          <SelectTrigger
            aria-label="Seleccionar workspace"
            className="border-white/15 bg-[#0E1A2B] text-[#F7F4EE] focus:ring-[#FF6B2B]"
          >
            <SelectValue placeholder="Selecciona un workspace" />
          </SelectTrigger>
          <SelectContent>
            {workspaces.map((ws) => (
              <SelectItem key={ws.id} value={ws.id}>
                {ws.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0E1A2B]/80 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs text-[#F7F4EE]/75">
            <Shield className="h-3.5 w-3.5 text-[#1E9E6A]" />
            <span>Rol</span>
          </div>
          <span className="inline-flex items-center rounded-md border border-[#1E9E6A]/40 bg-[#1E9E6A]/18 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#6EE7B7]">
            {role}
          </span>
        </div>
        <p className="text-[11px] text-[#F7F4EE]/65">
          Perfil: <span className="font-medium text-[#F7F4EE]">{ROLE_LABELS[role]}</span>
        </p>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-6 overflow-y-auto p-4">
        <div className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#F7F4EE]/55">
            Estudio
          </p>
          <Link href="/dashboard" className={navLinkClass(isOverviewActive)}>
            <LayoutDashboard className="h-4 w-4 shrink-0" />
            <span>Resumen</span>
          </Link>
          <Link
            href="/dashboard/projects"
            className={navLinkClass(isProjectsActive)}
          >
            <FolderKanban className="h-4 w-4 shrink-0" />
            <span>Proyectos</span>
          </Link>
        </div>

        <div className="space-y-2">
          <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[#F7F4EE]/55">
            Pipeline Editorial IA
          </p>

          {projects.length > 0 && activeProject && (
            <div className="px-1">
              <Select
                value={activeProject.id}
                onValueChange={handleProjectSwitch}
              >
                <SelectTrigger
                  aria-label="Proyecto activo en navegación"
                  className="h-8 border-white/15 bg-[#0E1A2B] text-xs text-[#F7F4EE] focus:ring-[#FF6B2B]"
                >
                  <SelectValue placeholder="Selecciona proyecto" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1">
            <Link
              href={episodesHref}
              className={navLinkClass(isEpisodesActive)}
            >
              <Film className="h-4 w-4 shrink-0" />
              <span>Episodios</span>
            </Link>
            <Link href={assetsHref} className={navLinkClass(isAssetsActive)}>
              <Box className="h-4 w-4 shrink-0" />
              <span>Activos</span>
            </Link>
            <Link
              href={productionHref}
              className={navLinkClass(isProductionActive)}
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>Producción</span>
            </Link>
            <Link href={reviewHref} className={navLinkClass(isReviewActive)}>
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Revisión</span>
            </Link>
            <Link href={exportHref} className={navLinkClass(isExportActive)}>
              <Send className="h-4 w-4 shrink-0" />
              <span>Exportación</span>
            </Link>
          </div>
        </div>

        <div className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Seguimiento
          </p>
          <Link href="/dashboard/pilot" className={navLinkClass(isPilotActive)}>
            <BarChart3 className="h-4 w-4 shrink-0" />
            <span>Reporte del piloto</span>
          </Link>
          {canApproveContent(role) && (
            <Link href="/dashboard/admin/audit" className={navLinkClass(isAuditActive)}>
              <History className="h-4 w-4 shrink-0" />
              <span>Auditoría</span>
            </Link>
          )}
        </div>

        {canManageMembers(role) && (
          <div className="space-y-1">
            <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Administración
            </p>
            <Link
              href="/dashboard/admin/members"
              className={navLinkClass(isMembersActive)}
            >
              <Users className="h-4 w-4 shrink-0" />
              <span>Miembros</span>
            </Link>
            <Link
              href="/dashboard/admin/providers"
              className={navLinkClass(isProvidersActive)}
            >
              <Cpu className="h-4 w-4 shrink-0" />
              <span>Proveedores IA</span>
            </Link>
          </div>
        )}
      </nav>

      {/* Footer / User */}
      <div className="border-t border-white/10 bg-[#0E1A2B]/65 p-4">
        <Link
          href="/dashboard/profile"
          className="mb-3 flex min-w-0 items-center gap-2 rounded-md p-1 hover:bg-white/10"
        >
          <UserCircle className="h-5 w-5 shrink-0 text-[#F7F4EE]/70" />
          <span className="min-w-0">
            <span className="block truncate text-xs font-medium text-[#F7F4EE]">
              {displayName ?? userEmail}
            </span>
            <span className="flex items-center gap-1.5 truncate text-[11px] text-[#F7F4EE]/60">
              <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#1E9E6A]" />
              {displayName ? userEmail : "Sesión verificada"}
            </span>
          </span>
        </Link>
        <form action={signOutAction}>
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="w-full border-white/20 bg-transparent text-[#F7F4EE] hover:bg-white/10 hover:text-white hover:border-white/30"
          >
            <LogOut className="h-3.5 w-3.5" />
            Cerrar sesión
          </Button>
        </form>
      </div>
    </aside>
  );
}
