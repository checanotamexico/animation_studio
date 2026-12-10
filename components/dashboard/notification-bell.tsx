"use client";

import { useEffect, useMemo, useState } from "react";
import { Bell } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";

const labels: Record<string, string> = {
  TASK_COMPLETED: "Generación completada",
  TASK_FAILED: "Falló un intento de generación",
  SCENE_IN_REVIEW: "Escena pendiente de revisión",
  SCENE_CHANGES_REQUESTED: "Se solicitaron cambios en tu escena",
  MASTER_VALIDATING: "Master pendiente de aprobación",
};

function notificationUrl(item: Tables<"notifications">) {
  const payload = item.payload;
  const project = payload && typeof payload === "object" && !Array.isArray(payload)
    && typeof payload.project_id === "string" ? payload.project_id : null;
  if (!project) return "/dashboard/production";
  const prefix = "/dashboard/projects/" + encodeURIComponent(project);
  if (item.entity_type === "exports") return prefix + "/export";
  if (item.entity_type === "scenes") return prefix + "/review/scenes/" + encodeURIComponent(item.entity_id);
  return prefix + "/production";
}

export function NotificationBell({ userId, initial, initialUnread }: {
  userId: string; initial: Tables<"notifications">[]; initialUnread: number;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [entries, setEntries] = useState(initial);
  const [unread, setUnread] = useState(initialUnread);

  useEffect(() => {
    let active = true;
    let version = 0;
    async function refresh() {
      const request = ++version;
      const [items, count] = await Promise.all([
        supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(15),
        supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
      ]);
      if (!active || request !== version) return;
      if (!items.error) setEntries(items.data);
      if (!count.error) setUnread(count.count ?? 0);
    }
    const channel = supabase.channel("notifications:" + userId)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: "user_id=eq." + userId }, refresh)
      .subscribe((status) => { if (status === "SUBSCRIBED") void refresh(); });
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      void supabase.removeChannel(channel);
    };
  }, [supabase, userId]);

  async function markRead(item: Tables<"notifications">) {
    if (item.read_at) return;
    const readAt = new Date().toISOString();
    const { data } = await supabase.from("notifications").update({ read_at: readAt })
      .eq("id", item.id).is("read_at", null).select("id");
    if (data?.length) {
      setEntries((current) => current.map((entry) => entry.id === item.id ? { ...entry, read_at: readAt } : entry));
      const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
      if (count !== null) setUnread(count);
    }
  }

  return (
    <details className="relative z-20">
      <summary
        className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium text-[#132238] shadow-2xs transition-colors hover:bg-[#EFECE4]"
        aria-label={unread + " notificaciones sin leer"}
      >
        <Bell className="size-4 text-[#B84312]" aria-hidden />
        <span>Avisos</span>
        {unread > 0 && (
          <span className="rounded-full bg-[#B84312] px-2 py-0.5 font-mono text-xs font-bold text-white">
            {unread}
          </span>
        )}
      </summary>
      <div className="absolute right-0 mt-2 w-72 rounded-xl border border-border bg-white p-2 shadow-xl">
        {entries.length === 0 && (
          <p className="p-3 text-sm text-muted-foreground">Aún no hay avisos.</p>
        )}
        {entries.map((item) => (
          <Link
            key={item.id}
            href={notificationUrl(item)}
            onClick={() => { void markRead(item); }}
            className={
              "block rounded-lg p-2 text-sm transition-colors hover:bg-[#EFECE4] " +
              (item.read_at ? "text-muted-foreground" : "font-semibold text-[#132238]")
            }
          >
            {labels[item.type] ?? item.type}
            <time dateTime={item.created_at} className="block text-xs font-normal text-muted-foreground">
              {new Intl.DateTimeFormat("es-MX", { dateStyle: "short", timeStyle: "short", timeZone: "America/Mexico_City" })
                .format(new Date(item.created_at))}
            </time>
          </Link>
        ))}
      </div>
    </details>
  );
}
