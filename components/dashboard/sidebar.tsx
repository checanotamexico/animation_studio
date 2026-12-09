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
import type { WorkspaceRole } from "@/types/database";

interface SidebarProps {
  activeWorkspaceId: string;
  workspaces: Array<{
    id: string;
    name: string;
    plan: string;
    role: WorkspaceRole;
  }>;
  userEmail: string;
  role: WorkspaceRole;
}

const ACTIVE_NAV_ITEMS = [
  { href: "/dashboard", label: "Resumen", icon: LayoutDashboard, exact: true },
  {
    href: "/dashboard/projects",
    label: "Proyectos",
    icon: FolderKanban,
    exact: false,
  },
];

const UPCOMING_NAV_ITEMS = [
  { label: "Episodios", icon: Film },
  { label: "Activos", icon: Box },
  { label: "Producción", icon: Sparkles },
  { label: "Revisión", icon: CheckCircle2 },
  { label: "Exportación", icon: Send },
];

export function DashboardSidebar({
  activeWorkspaceId,
  workspaces,
  userEmail,
  role,
}: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [isSwitching, startTransition] = useTransition();

  function handleWorkspaceChange(nextWorkspaceId: string) {
    if (nextWorkspaceId === activeWorkspaceId) return;
    startTransition(async () => {
      const result = await switchWorkspaceAction(nextWorkspaceId);
      if (!result.error) {
        router.refresh();
      }
    });
  }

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
            MVP · Fase 1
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
          {ACTIVE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-primary/15 text-indigo-200 ring-1 ring-primary/30"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>

        <div className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Pipeline (Fase 2+)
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
