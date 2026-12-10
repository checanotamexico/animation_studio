import { describe, expect, it } from "vitest";
import {
  canReviewScenePlan,
  canTransitionEpisode,
  canTransitionProject,
  EPISODE_STATUS_ORDER,
  isEpisodeLocked,
  nextEpisodeStatuses,
  nextProjectStatuses,
} from "@/lib/domain/lifecycle";
import { groupEpisodesByWeek } from "@/lib/domain/calendar";

// Estas reglas replican los triggers enforce_project_lifecycle y
// enforce_episode_lifecycle (supabase/tests/database/06 y 07).

describe("ciclo de vida del proyecto", () => {
  it("permite las transiciones del PRD", () => {
    expect(canTransitionProject("DRAFT", "ACTIVE")).toBe(true);
    expect(canTransitionProject("ACTIVE", "PAUSED")).toBe(true);
    expect(canTransitionProject("PAUSED", "ACTIVE")).toBe(true);
    expect(canTransitionProject("ACTIVE", "CLOSED")).toBe(true);
    expect(canTransitionProject("CLOSED", "ARCHIVED")).toBe(true);
    expect(canTransitionProject("DRAFT", "ARCHIVED")).toBe(true);
  });

  it("rechaza saltos y salidas de ARCHIVED", () => {
    expect(canTransitionProject("DRAFT", "CLOSED")).toBe(false);
    expect(canTransitionProject("CLOSED", "ACTIVE")).toBe(false);
    expect(canTransitionProject("ACTIVE", "ARCHIVED")).toBe(false);
    expect(nextProjectStatuses("ARCHIVED")).toEqual([]);
  });
});

describe("ciclo de vida del episodio", () => {
  it("avanza una etapa a la vez", () => {
    expect(canTransitionEpisode("DRAFT", "IN_PREP")).toBe(true);
    expect(canTransitionEpisode("DRAFT", "IN_PRODUCTION")).toBe(false);
    expect(canTransitionEpisode("IN_REVIEW", "APPROVED")).toBe(true);
    expect(canTransitionEpisode("IN_PRODUCTION", "APPROVED")).toBe(false);
  });

  it("retrocede solo hasta IN_REVIEW y EXPORTED es final", () => {
    expect(canTransitionEpisode("APPROVED", "IN_REVIEW")).toBe(true);
    expect(canTransitionEpisode("APPROVED", "DRAFT")).toBe(true);
    expect(canTransitionEpisode("IN_REVIEW", "IN_PREP")).toBe(true);
    for (const to of EPISODE_STATUS_ORDER) {
      if (to !== "EXPORTED") {
        expect(canTransitionEpisode("EXPORTED", to)).toBe(false);
      }
    }
  });

  it("ofrece solo transiciones válidas", () => {
    expect(nextEpisodeStatuses("IN_PREP")).toEqual(["DRAFT", "IN_PRODUCTION"]);
    expect(nextEpisodeStatuses("EXPORTED")).toEqual([]);
  });

  it("bloquea contenido aprobado y limita la revisión del plan", () => {
    expect(isEpisodeLocked("APPROVED")).toBe(true);
    expect(isEpisodeLocked("EXPORTED")).toBe(true);
    expect(isEpisodeLocked("IN_REVIEW")).toBe(false);
    expect(canReviewScenePlan("IN_PREP")).toBe(true);
    expect(canReviewScenePlan("IN_PRODUCTION")).toBe(true);
    expect(canReviewScenePlan("IN_REVIEW")).toBe(false);
  });
});

describe("calendario por semana", () => {
  it("agrupa por semana ISO y deja al final los episodios sin fecha", () => {
    const groups = groupEpisodesByWeek([
      { id: "c", due_date: null },
      { id: "b", due_date: "2026-12-13T12:00:00.000Z" }, // domingo
      { id: "a", due_date: "2026-12-07T12:00:00.000Z" }, // lunes
      { id: "d", due_date: "2026-12-14T12:00:00.000Z" }, // lunes siguiente
    ]);
    expect(groups.map((g) => g.key)).toEqual(["2026-12-07", "2026-12-14", "sin-fecha"]);
    expect(groups[0].episodes.map((e) => e.id)).toEqual(["a", "b"]);
    expect(groups[2].label).toBe("Sin fecha objetivo");
  });
});
