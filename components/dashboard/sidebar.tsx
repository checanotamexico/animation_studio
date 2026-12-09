"use client";

import { useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Box,
  CheckCircle2,
  Clapperboard,
  Film,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Plus,
  Send,
  Shield,
  Sparkles,
} from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { switchWorkspaceAction } from "@/app/actions/workspaces";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ROLE_LABELS } from "@/lib/auth/roles";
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
  role: WorkspaceRole;
}

const UPCOMING_NAV_ITEMS = [
  { label: "Exportación", icon: Send },
];

export function DashboardSidebar({
  activeWorkspaceId,
  workspaces,
  projects,
  userEmail,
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
    } else {
      router.push(`/dashboard/projects/${nextProjectId}/episodes`);
    }
  }

  const navLinkClass = (active: boolean) =>
    `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      active
        ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/30"
        : "text-muted-foreground hover:bg-accent hover:text-foreground"
    }`;

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-border bg-card/80 md:h-screen md:sticky md:top-0 md:w-72 md:border-b-0 md:border-r">
      {/* Brand */}
      <div className="flex items-center gap-2.5 border-b border-border px-5 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
          <Clapperboard className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold tracking-tight">
            AI Animation Studio
          </p>
          <p className="text-[11px] font-mono text-muted-foreground">
            MVP · Fase 4
          </p>
        </div>
      </div>

      {/* Workspace Selector & Role */}
      <div className="space-y-3 border-b border-border p-4">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Workspace activo
          </span>
          <Link
            href="/onboarding?new=1"
            className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200"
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
          <SelectTrigger aria-label="Seleccionar workspace">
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

        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Shield className="h-3.5 w-3.5 text-indigo-400" />
            <span>Rol</span>
          </div>
          <Badge variant="default" className="font-mono text-[10px]">
            {role}
          </Badge>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Perfil: <span className="text-foreground">{ROLE_LABELS[role]}</span>
        </p>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-6 overflow-y-auto p-4">
        <div className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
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
          <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Producción y QA (Fases 2-4)
          </p>

          {projects.length > 0 && activeProject && (
            <div className="px-1">
              <Select
                value={activeProject.id}
                onValueChange={handleProjectSwitch}
              >
                <SelectTrigger
                  aria-label="Proyecto activo en navegación"
                  className="h-8 text-xs bg-background/70"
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
          </div>
        </div>

        <div className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Pipeline (Fase 5)
          </p>
          {UPCOMING_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                aria-disabled="true"
                className="flex items-center justify-between rounded-lg px-3 py-2 text-sm text-muted-foreground/55 select-none cursor-not-allowed"
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                <Badge
                  variant="outline"
                  className="border-border/60 text-[10px] text-muted-foreground/70"
                >
                  Próximamente
                </Badge>
              </div>
            );
          })}
        </div>
      </nav>

      {/* Footer / User */}
      <div className="border-t border-border p-4">
        <div className="mb-3 min-w-0">
          <p className="truncate text-xs font-medium text-foreground">
            {userEmail}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Sesión autenticada
          </p>
        </div>
        <form action={signOutAction}>
          <Button type="submit" variant="outline" size="sm" className="w-full">
            <LogOut className="h-3.5 w-3.5" />
            Cerrar sesión
          </Button>
        </form>
      </div>
    </aside>
  );
}
