/**
 * Agrupa episodios por semana ISO (lunes a domingo, UTC) de su fecha objetivo
 * para la vista "Calendario" del proyecto (WP-2.3). Los episodios sin fecha
 * van al final.
 */
export interface CalendarEpisode {
  id: string;
  due_date: string | null;
}

export interface CalendarGroup<T extends CalendarEpisode> {
  key: string;
  label: string;
  episodes: T[];
}

function startOfIsoWeekUtc(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // domingo = 7
  d.setUTCDate(d.getUTCDate() - (day - 1));
  return d;
}

function formatDay(date: Date): string {
  return date.toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function groupEpisodesByWeek<T extends CalendarEpisode>(
  episodes: readonly T[],
): CalendarGroup<T>[] {
  const groups = new Map<string, CalendarGroup<T>>();
  const undated: T[] = [];

  const sorted = [...episodes].sort((a, b) => {
    if (!a.due_date) return 1;
    if (!b.due_date) return -1;
    return new Date(a.due_date).getTime() - new Date(b.due_date).getTime();
  });

  for (const ep of sorted) {
    if (!ep.due_date || Number.isNaN(new Date(ep.due_date).getTime())) {
      undated.push(ep);
      continue;
    }
    const monday = startOfIsoWeekUtc(new Date(ep.due_date));
    const key = monday.toISOString().slice(0, 10);
    if (!groups.has(key)) {
      const sunday = new Date(monday);
      sunday.setUTCDate(sunday.getUTCDate() + 6);
      groups.set(key, {
        key,
        label: `Semana del ${formatDay(monday)} al ${formatDay(sunday)} ${sunday.getUTCFullYear()}`,
        episodes: [],
      });
    }
    groups.get(key)!.episodes.push(ep);
  }

  const result = Array.from(groups.values());
  if (undated.length > 0) {
    result.push({ key: "sin-fecha", label: "Sin fecha objetivo", episodes: undated });
  }
  return result;
}
