import { consentProblem } from "@/lib/domain/metadata";
import { DURATION_TOLERANCE } from "@/lib/export/presets";
import type { ValidationCheck } from "@/lib/media/validation";
import type { Json } from "@/types/database";

/**
 * Lista de verificación automática previa a la exportación (WP-4.4).
 * Pura: recibe el plan del episodio y devuelve cada punto con su detalle.
 */

export interface ChecklistScene {
  orderIndex: number;
  durationSec: number;
  hasDialogue: boolean;
  hasOfficialVisual: boolean;
  hasAudio: boolean;
}

export interface ChecklistAsset {
  name: string;
  versionNumber: number;
  licenseInfo: Json;
}

export interface ChecklistInput {
  scenes: ChecklistScene[];
  assets: ChecklistAsset[];
  targetDurationSec: number | null;
  openCriticalDefects: number;
  today?: string;
}

export interface ChecklistReport {
  passed: boolean;
  checks: ValidationCheck[];
}

function list(items: string[], max = 4): string {
  return items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} y ${items.length - max} más`;
}

export function licenseGaps(info: Json): string[] {
  const obj = (info && typeof info === "object" && !Array.isArray(info) ? info : {}) as Record<string, unknown>;
  const gaps: string[] = [];
  for (const [key, label] of [
    ["origin", "origen"],
    ["license_type", "licencia"],
    ["source_attribution", "fuente"],
  ] as const) {
    if (typeof obj[key] !== "string" || !(obj[key] as string).trim()) gaps.push(label);
  }
  return gaps;
}

export function buildExportChecklist(input: ChecklistInput): ChecklistReport {
  const checks: ValidationCheck[] = [];

  const noVisual = input.scenes.filter((s) => !s.hasOfficialVisual).map((s) => `#${s.orderIndex}`);
  checks.push({
    id: "official_outputs",
    label: "Cada escena tiene su salida oficial aprobada",
    passed: input.scenes.length > 0 && noVisual.length === 0,
    detail:
      input.scenes.length === 0
        ? "el episodio no tiene escenas"
        : noVisual.length === 0
          ? `${input.scenes.length} escena(s) con salida oficial`
          : `sin salida oficial: escena(s) ${list(noVisual)}`,
  });

  const noAudio = input.scenes.filter((s) => s.hasDialogue && !s.hasAudio).map((s) => `#${s.orderIndex}`);
  checks.push({
    id: "dialogue_audio",
    label: "Las escenas con diálogo tienen voz",
    passed: noAudio.length === 0,
    detail: noAudio.length === 0 ? "voz presente donde hay diálogo" : `sin voz: escena(s) ${list(noAudio)}`,
  });

  const licenseIssues = input.assets
    .map((a) => ({ a, gaps: licenseGaps(a.licenseInfo) }))
    .filter((x) => x.gaps.length > 0)
    .map((x) => `${x.a.name} v${x.a.versionNumber} (${x.gaps.join("/")})`);
  checks.push({
    id: "licenses",
    label: "Licencias completas en los activos usados",
    passed: licenseIssues.length === 0,
    detail: licenseIssues.length === 0 ? `${input.assets.length} activo(s) con licencia completa` : list(licenseIssues),
  });

  const consentIssues = input.assets
    .map((a) => ({ a, problem: consentProblem(a.licenseInfo, input.today) }))
    .filter((x) => x.problem)
    .map((x) => `${x.a.name} v${x.a.versionNumber}: ${x.problem}`);
  checks.push({
    id: "consent",
    label: "Consentimientos de voz e imagen vigentes",
    passed: consentIssues.length === 0,
    detail: consentIssues.length === 0 ? "sin pendientes" : list(consentIssues, 2),
  });

  checks.push({
    id: "critical_defects",
    label: "Cero defectos críticos abiertos",
    passed: input.openCriticalDefects === 0,
    detail: `${input.openCriticalDefects} abierto(s)`,
  });

  const total = input.scenes.reduce((sum, s) => sum + Math.max(0, s.durationSec), 0);
  const target = input.targetDurationSec ?? 0;
  const durationOk = target <= 0 || Math.abs(total - target) / target <= DURATION_TOLERANCE;
  checks.push({
    id: "planned_duration",
    label: `Duración planeada dentro de ±${Math.round(DURATION_TOLERANCE * 100)} % del objetivo`,
    passed: durationOk,
    detail: target > 0 ? `${total} s planeados para ${target} s objetivo` : `${total} s (sin objetivo definido)`,
  });

  return { passed: checks.every((c) => c.passed), checks };
}
