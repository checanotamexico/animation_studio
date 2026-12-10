import type { PilotEpisodeMetricsRow } from "@/types/database";

/**
 * Criterios Go / Revisar / No-Go del piloto (PD-07). Umbrales por episodio de 90 s.
 * M2 (horas-persona) y M9 (panel) son insumos manuales; el resto sale de la base.
 */
export type MetricVerdict = "GO" | "REVISAR" | "NO_GO" | "SIN_DATOS";
export type PilotDecision = "GO" | "REVISAR" | "NO_GO" | "INCOMPLETO";

export type MetricKey = "M1" | "M2" | "M3" | "M4" | "M5" | "M6" | "M7" | "M8" | "M9";

export interface MetricDefinition {
  key: MetricKey;
  label: string;
  unit: string;
  /** Texto del umbral para mostrar en la interfaz. */
  thresholds: string;
  /** M7 y M8 son bloqueantes: cualquier episodio fuera de meta es No-Go. */
  blocking: boolean;
}

export const PILOT_METRICS: readonly MetricDefinition[] = [
  { key: "M1", label: "Costo de IA por episodio", unit: "USD", thresholds: "Go ≤ $14 · Revisar ≤ $21", blocking: false },
  { key: "M2", label: "Horas-persona por episodio", unit: "h", thresholds: "Go ≤ 16 · Revisar ≤ 32", blocking: false },
  { key: "M3", label: "Días hábiles del brief al master aprobado", unit: "días", thresholds: "Go ≤ 5 · Revisar ≤ 10", blocking: false },
  { key: "M4", label: "Intentos por toma aprobada", unit: "intentos", thresholds: "Go ≤ 2 · Revisar ≤ 3", blocking: false },
  { key: "M5", label: "Escenas aprobadas a la primera", unit: "%", thresholds: "Go ≥ 50 % · Revisar ≥ 30 %", blocking: false },
  { key: "M6", label: "Tareas de IA fallidas", unit: "%", thresholds: "Go ≤ 10 % · Revisar ≤ 25 %", blocking: false },
  { key: "M7", label: "Defectos críticos abiertos al exportar", unit: "defectos", thresholds: "Debe ser 0 (bloqueante)", blocking: true },
  { key: "M8", label: "Activos y tomas con procedencia", unit: "%", thresholds: "Debe ser 100 % (bloqueante)", blocking: true },
  { key: "M9", label: "Calificación del panel", unit: "de 5", thresholds: "Go ≥ 4.0 · Revisar ≥ 3.0", blocking: false },
] as const;

/** Indicador de control: segundos de video nuevos por episodio. */
export const NEW_VIDEO_SECONDS_LIMIT = 45;

function upTo(value: number | null | undefined, go: number, review: number): MetricVerdict {
  if (value === null || value === undefined || Number.isNaN(value)) return "SIN_DATOS";
  if (value <= go) return "GO";
  if (value <= review) return "REVISAR";
  return "NO_GO";
}

function atLeast(value: number | null | undefined, go: number, review: number): MetricVerdict {
  if (value === null || value === undefined || Number.isNaN(value)) return "SIN_DATOS";
  if (value >= go) return "GO";
  if (value >= review) return "REVISAR";
  return "NO_GO";
}

export function metricValue(row: PilotEpisodeMetricsRow, key: MetricKey): number | null {
  switch (key) {
    case "M1":
      return toNumber(row.ai_cost_usd);
    case "M2":
      return toNumber(row.person_hours);
    case "M3":
      return toNumber(row.business_days_to_master);
    case "M4":
      return toNumber(row.attempts_per_approved_take);
    case "M5":
      return toNumber(row.first_pass_pct);
    case "M6":
      return toNumber(row.failed_pct) ?? (toNumber(row.total_tasks) === 0 ? 0 : null);
    case "M7":
      return toNumber(row.open_critical);
    case "M8":
      return toNumber(row.provenance_pct);
    case "M9":
      return toNumber(row.panel_score);
  }
}

export function evaluateMetric(key: MetricKey, value: number | null): MetricVerdict {
  switch (key) {
    case "M1":
      return upTo(value, 14, 21);
    case "M2":
      return upTo(value, 16, 32);
    case "M3":
      return upTo(value, 5, 10);
    case "M4":
      return upTo(value, 2, 3);
    case "M5":
      return atLeast(value, 50, 30);
    case "M6":
      return upTo(value, 10, 25);
    case "M7":
      return value === null ? "SIN_DATOS" : value === 0 ? "GO" : "NO_GO";
    case "M8":
      return value === null ? "SIN_DATOS" : value >= 100 ? "GO" : "NO_GO";
    case "M9":
      return atLeast(value, 4, 3);
  }
}

export interface EpisodeEvaluation {
  row: PilotEpisodeMetricsRow;
  verdicts: Record<MetricKey, MetricVerdict>;
  values: Record<MetricKey, number | null>;
  newVideoSecondsOk: boolean;
}

export function evaluateEpisode(row: PilotEpisodeMetricsRow): EpisodeEvaluation {
  const values = {} as Record<MetricKey, number | null>;
  const verdicts = {} as Record<MetricKey, MetricVerdict>;
  for (const metric of PILOT_METRICS) {
    values[metric.key] = metricValue(row, metric.key);
    verdicts[metric.key] = evaluateMetric(metric.key, values[metric.key]);
  }
  return {
    row,
    values,
    verdicts,
    newVideoSecondsOk: (toNumber(row.new_video_seconds) ?? 0) <= NEW_VIDEO_SECONDS_LIMIT,
  };
}

export interface PilotEvaluation {
  decision: PilotDecision;
  reasons: string[];
  episodes: EpisodeEvaluation[];
  averages: Record<MetricKey, number | null>;
  averageVerdicts: Record<MetricKey, MetricVerdict>;
}

/** Episodios mínimos para decidir (PD-07: promedio de 3 episodios). */
export const PILOT_MIN_EPISODES = 3;

/**
 * Decisión sobre el promedio de los episodios del piloto:
 * - No-Go: M7 o M8 fallan en algún episodio, M1 promedio en No-Go o ≥ 2 métricas en No-Go.
 * - Go: M7 y M8 se cumplen en todos, ≥ 6 de las 7 métricas meta en Go y M1 en Go o Revisar.
 * - Revisar: el resto (M7 y M8 cumplidos pero alguna métrica en Revisar).
 * - Incompleto: menos de 3 episodios o faltan datos para decidir.
 */
export function evaluatePilot(rows: readonly PilotEpisodeMetricsRow[]): PilotEvaluation {
  const episodes = rows.map(evaluateEpisode);
  const averages = {} as Record<MetricKey, number | null>;
  const averageVerdicts = {} as Record<MetricKey, MetricVerdict>;

  for (const metric of PILOT_METRICS) {
    const present = episodes
      .map((episode) => episode.values[metric.key])
      .filter((value): value is number => value !== null);
    averages[metric.key] = present.length > 0 ? round(present.reduce((a, b) => a + b, 0) / present.length, 2) : null;
    averageVerdicts[metric.key] = evaluateMetric(metric.key, averages[metric.key]);
  }

  const reasons: string[] = [];
  const blockingFailures = episodes.filter(
    (episode) => episode.verdicts.M7 === "NO_GO" || episode.verdicts.M8 === "NO_GO",
  );
  for (const episode of blockingFailures) {
    reasons.push(
      `Episodio ${episode.row.episode_number} (${episode.row.project_title}) incumple ` +
        [episode.verdicts.M7 === "NO_GO" ? "M7" : null, episode.verdicts.M8 === "NO_GO" ? "M8" : null]
          .filter(Boolean)
          .join(" y ") +
        ".",
    );
  }

  const goalKeys = PILOT_METRICS.filter((metric) => !metric.blocking).map((metric) => metric.key);
  const noGoKeys = goalKeys.filter((key) => averageVerdicts[key] === "NO_GO");
  const goCount = goalKeys.filter((key) => averageVerdicts[key] === "GO").length;
  const missing = goalKeys.filter((key) => averageVerdicts[key] === "SIN_DATOS");

  let decision: PilotDecision;
  if (blockingFailures.length > 0) {
    decision = "NO_GO";
  } else if (averageVerdicts.M1 === "NO_GO") {
    decision = "NO_GO";
    reasons.push("El costo de IA promedio (M1) está en No-Go.");
  } else if (noGoKeys.length >= 2) {
    decision = "NO_GO";
    reasons.push(`${noGoKeys.length} métricas promedio en No-Go: ${noGoKeys.join(", ")}.`);
  } else if (episodes.length < PILOT_MIN_EPISODES) {
    decision = "INCOMPLETO";
    reasons.push(`Se necesitan ${PILOT_MIN_EPISODES} episodios; hay ${episodes.length}.`);
  } else if (
    missing.length > 0 ||
    episodes.some((episode) => episode.verdicts.M7 === "SIN_DATOS" || episode.verdicts.M8 === "SIN_DATOS")
  ) {
    decision = "INCOMPLETO";
    if (missing.length > 0) reasons.push(`Faltan datos de ${missing.join(", ")}.`);
    else reasons.push("Faltan datos de M7 o M8 en algún episodio.");
  } else if (goCount >= 6 && (averageVerdicts.M1 === "GO" || averageVerdicts.M1 === "REVISAR")) {
    decision = "GO";
    reasons.push(`${goCount} de ${goalKeys.length} métricas meta en Go; M7 y M8 cumplidos en todos los episodios.`);
  } else {
    decision = "REVISAR";
    const review = goalKeys.filter((key) => averageVerdicts[key] !== "GO");
    reasons.push(`Métricas por revisar: ${review.join(", ")}.`);
  }

  return { decision, reasons, episodes, averages, averageVerdicts };
}

export const VERDICT_LABELS: Record<MetricVerdict, string> = {
  GO: "Go",
  REVISAR: "Revisar",
  NO_GO: "No-Go",
  SIN_DATOS: "Sin datos",
};

export const DECISION_LABELS: Record<PilotDecision, string> = {
  GO: "Go",
  REVISAR: "Revisar",
  NO_GO: "No-Go",
  INCOMPLETO: "Datos incompletos",
};

/** Convierte filas a CSV (RFC 4180) con neutralización de fórmulas para hojas de cálculo. */
export function toCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const escape = (value: unknown) => {
    if (value === null || value === undefined) return "";
    let text = typeof value === "string" ? value : String(value);
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(escape).join(",")).join("\r\n") + "\r\n";
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
