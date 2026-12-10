import { describe, expect, it } from "vitest";
import { evaluateMetric, evaluatePilot, toCsv } from "@/lib/analytics/pilot";
import { pilotEpisodeCsvRow } from "@/lib/analytics/pilot-data";
import type { PilotEpisodeMetricsRow } from "@/types/database";

function episode(overrides: Partial<PilotEpisodeMetricsRow> = {}, n = 1): PilotEpisodeMetricsRow {
  return {
    workspace_id: "ws",
    project_id: "p",
    project_title: "Piloto",
    episode_id: `e${n}`,
    episode_number: n,
    episode_title: `Episodio ${n}`,
    episode_status: "EXPORTED",
    budget_usd: 20,
    created_at: "2026-12-01T00:00:00Z",
    ai_cost_usd: 10,
    budget_used_pct: 50,
    person_hours: 12,
    master_approved_at: "2026-12-04T00:00:00Z",
    business_days_to_master: 3,
    scenes_total: 6,
    scenes_approved: 6,
    approved_takes: 6,
    attempts_per_approved_take: 1.5,
    first_pass_scenes: 4,
    first_pass_pct: 66.7,
    total_tasks: 20,
    failed_tasks: 1,
    failed_pct: 5,
    open_critical: 0,
    provenance_items: 10,
    provenance_ok: 10,
    provenance_pct: 100,
    panel_score: 4.3,
    pilot_notes: null,
    new_video_seconds: 40,
    ...overrides,
  };
}

const three = (overrides: Partial<PilotEpisodeMetricsRow> = {}) => [1, 2, 3].map((n) => episode(overrides, n));

describe("PD-07 umbrales por métrica", () => {
  it("aplica los cortes Go / Revisar / No-Go", () => {
    expect(evaluateMetric("M1", 14)).toBe("GO");
    expect(evaluateMetric("M1", 18)).toBe("REVISAR");
    expect(evaluateMetric("M1", 21.5)).toBe("NO_GO");
    expect(evaluateMetric("M5", 50)).toBe("GO");
    expect(evaluateMetric("M5", 29.9)).toBe("NO_GO");
    expect(evaluateMetric("M7", 1)).toBe("NO_GO");
    expect(evaluateMetric("M8", 99.9)).toBe("NO_GO");
    expect(evaluateMetric("M9", 3.5)).toBe("REVISAR");
    expect(evaluateMetric("M2", null)).toBe("SIN_DATOS");
  });
});

describe("Decisión del piloto", () => {
  it("es Go con 3 episodios en meta", () => {
    expect(evaluatePilot(three()).decision).toBe("GO");
  });

  it("es No-Go si un episodio tiene un crítico abierto (M7 bloqueante)", () => {
    const rows = three();
    rows[1] = episode({ open_critical: 1 }, 2);
    const result = evaluatePilot(rows);
    expect(result.decision).toBe("NO_GO");
    expect(result.reasons[0]).toContain("M7");
  });

  it("es No-Go si falta procedencia en un episodio (M8 bloqueante)", () => {
    const rows = three();
    rows[2] = episode({ provenance_pct: 90 }, 3);
    expect(evaluatePilot(rows).decision).toBe("NO_GO");
  });

  it("es No-Go si el costo promedio supera $21", () => {
    expect(evaluatePilot(three({ ai_cost_usd: 25 })).decision).toBe("NO_GO");
  });

  it("es No-Go con dos métricas promedio en No-Go", () => {
    expect(evaluatePilot(three({ person_hours: 40, business_days_to_master: 12 })).decision).toBe("NO_GO");
  });

  it("es Revisar con M1 en Revisar y otra métrica en Revisar", () => {
    expect(evaluatePilot(three({ ai_cost_usd: 18, panel_score: 3.5 })).decision).toBe("REVISAR");
  });

  it("sigue siendo Go con 6 de 7 metas en Go y M1 en Revisar", () => {
    expect(evaluatePilot(three({ ai_cost_usd: 18 })).decision).toBe("GO");
  });

  it("queda incompleto con menos de 3 episodios o sin insumos manuales", () => {
    expect(evaluatePilot([episode()]).decision).toBe("INCOMPLETO");
    expect(evaluatePilot(three({ panel_score: null })).decision).toBe("INCOMPLETO");
  });

  it("promedia los valores de los episodios", () => {
    const rows = [episode({ ai_cost_usd: 10 }, 1), episode({ ai_cost_usd: 12 }, 2), episode({ ai_cost_usd: 14 }, 3)];
    expect(evaluatePilot(rows).averages.M1).toBe(12);
  });
});

describe("CSV", () => {
  it("exporta M2 y M9 con dos decimales", () => {
    const row = pilotEpisodeCsvRow(episode({ person_hours: 14.5, panel_score: 4.2 }));
    expect(row[7]).toBe("14.50");
    expect(row[14]).toBe("4.20");
  });

  it("escapa comillas y neutraliza fórmulas", () => {
    const csv = toCsv(["a", "b"], [["=HYPERLINK(1)", 'di "hola", ya'], [-3, null]]);
    expect(csv).toBe(`a,b\r\n'=HYPERLINK(1),"di ""hola"", ya"\r\n-3,\r\n`);
  });
});
