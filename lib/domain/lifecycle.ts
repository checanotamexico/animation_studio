import type { EpisodeStatus, ProjectStatus } from "@/types/database";

/**
 * Reglas de ciclo de vida (S2 · WP-2.3 y WP-2.4).
 *
 * La autoridad es la base de datos (triggers `enforce_project_lifecycle` y
 * `enforce_episode_lifecycle`). Estas funciones replican las mismas reglas
 * para que la UI solo ofrezca transiciones válidas y dé mensajes claros.
 */

export const PROJECT_STATUS_ORDER: readonly ProjectStatus[] = [
  "DRAFT",
  "ACTIVE",
  "PAUSED",
  "CLOSED",
  "ARCHIVED",
] as const;

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  DRAFT: "Borrador",
  ACTIVE: "Activo",
  PAUSED: "En pausa",
  CLOSED: "Cerrado",
  ARCHIVED: "Archivado",
};

const PROJECT_TRANSITIONS: Record<ProjectStatus, readonly ProjectStatus[]> = {
  DRAFT: ["ACTIVE", "ARCHIVED"],
  ACTIVE: ["PAUSED", "CLOSED"],
  PAUSED: ["ACTIVE", "CLOSED"],
  CLOSED: ["ARCHIVED"],
  ARCHIVED: [],
};

export function nextProjectStatuses(from: ProjectStatus): readonly ProjectStatus[] {
  return PROJECT_TRANSITIONS[from];
}

export function canTransitionProject(
  from: ProjectStatus,
  to: ProjectStatus,
): boolean {
  return from === to || PROJECT_TRANSITIONS[from].includes(to);
}

export const EPISODE_STATUS_ORDER: readonly EpisodeStatus[] = [
  "DRAFT",
  "IN_PREP",
  "IN_PRODUCTION",
  "IN_REVIEW",
  "APPROVED",
  "EXPORTED",
] as const;

export const EPISODE_STATUS_LABELS: Record<EpisodeStatus, string> = {
  DRAFT: "Borrador",
  IN_PREP: "Preproducción",
  IN_PRODUCTION: "Producción",
  IN_REVIEW: "Revisión",
  APPROVED: "Aprobado",
  EXPORTED: "Exportado",
};

function episodeRank(status: EpisodeStatus): number {
  return EPISODE_STATUS_ORDER.indexOf(status);
}

/**
 * Se avanza una etapa a la vez; se puede retroceder a cualquier etapa hasta
 * IN_REVIEW. EXPORTED es final.
 */
export function canTransitionEpisode(
  from: EpisodeStatus,
  to: EpisodeStatus,
): boolean {
  if (from === to) return true;
  if (from === "EXPORTED") return false;
  const f = episodeRank(from);
  const t = episodeRank(to);
  if (t === f + 1) return true;
  return t < f && t <= episodeRank("IN_REVIEW");
}

export function nextEpisodeStatuses(from: EpisodeStatus): EpisodeStatus[] {
  return EPISODE_STATUS_ORDER.filter(
    (to) => to !== from && canTransitionEpisode(from, to),
  );
}

/** Estados en los que el contenido del episodio ya no se puede editar. */
export function isEpisodeLocked(status: EpisodeStatus): boolean {
  return status === "APPROVED" || status === "EXPORTED";
}

/**
 * Estados en los que se revisa (aprueba o rechaza) el plan de escenas. En
 * producción también, porque editar una escena invalida el plan (S3) y la
 * generación exige un plan vigente.
 */
export function canReviewScenePlan(status: EpisodeStatus): boolean {
  return status === "DRAFT" || status === "IN_PREP" || status === "IN_PRODUCTION";
}
