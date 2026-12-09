import type { GenerationTaskType } from "@/types/database";

export interface AIModelCatalogEntry {
  id: string;
  label: string;
  supportedTaskTypes: readonly GenerationTaskType[];
  estimatedCostPerRunUsd: Partial<Record<GenerationTaskType, number>>;
}

export interface AIProviderCatalogEntry {
  provider: string;
  label: string;
  description: string;
  requiresEnvKey?: string;
  models: AIModelCatalogEntry[];
}

export interface ProviderAvailabilityInfo extends AIProviderCatalogEntry {
  configured: boolean;
}

export const AI_PROVIDER_CATALOG: AIProviderCatalogEntry[] = [
  {
    provider: "mock-studio",
    label: "Mock Studio (Integrado)",
    description:
      "Adaptador local sin API keys externas. Simula latencia real (2-4s), genera salidas válidas (PNG, WAV, SVG animado, texto) y soporta [SIMULATE_ERROR].",
    models: [
      {
        id: "mock-studio-v1",
        label: "Mock Studio v1 (Multimodal)",
        supportedTaskTypes: [
          "IMAGE_CONCEPT",
          "TEXT_SCRIPT",
          "VOICE_AUDIO",
          "VIDEO_CLIP",
        ],
        estimatedCostPerRunUsd: {
          TEXT_SCRIPT: 0.004,
          IMAGE_CONCEPT: 0.04,
          VOICE_AUDIO: 0.015,
          VIDEO_CLIP: 0.18,
        },
      },
      {
        id: "mock-studio-fast",
        label: "Mock Studio Fast (Draft)",
        supportedTaskTypes: [
          "IMAGE_CONCEPT",
          "TEXT_SCRIPT",
          "VOICE_AUDIO",
          "VIDEO_CLIP",
        ],
        estimatedCostPerRunUsd: {
          TEXT_SCRIPT: 0.002,
          IMAGE_CONCEPT: 0.02,
          VOICE_AUDIO: 0.008,
          VIDEO_CLIP: 0.09,
        },
      },
    ],
  },
  {
    provider: "google-gemini",
    label: "Google Gemini",
    description:
      "Adaptador oficial de servidor con GEMINI_API_KEY para guiones (gemini-2.5-flash) e imagen conceptual (imagen-3.0-generate-002).",
    requiresEnvKey: "GEMINI_API_KEY",
    models: [
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash (Texto / Guion)",
        supportedTaskTypes: ["TEXT_SCRIPT"],
        estimatedCostPerRunUsd: {
          TEXT_SCRIPT: 0.0035,
        },
      },
      {
        id: "imagen-3.0-generate-002",
        label: "Imagen 3 (Concepto Visual)",
        supportedTaskTypes: ["IMAGE_CONCEPT"],
        estimatedCostPerRunUsd: {
          IMAGE_CONCEPT: 0.04,
        },
      },
    ],
  },
];

export const PROMPT_TEMPLATE_VARIABLES = [
  { key: "{{scene_description}}", label: "Descripción de escena" },
  { key: "{{scene_action}}", label: "Acción visual" },
  { key: "{{scene_dialogue}}", label: "Diálogo / Locución" },
  { key: "{{character_traits}}", label: "Rasgos bloqueados de personajes" },
  { key: "{{linked_assets}}", label: "Activos vinculados (v#)" },
  { key: "{{episode_title}}", label: "Título del episodio" },
  { key: "{{project_style}}", label: "Estilo visual del proyecto" },
] as const;

export interface PromptInterpolationContext {
  sceneDescription?: string;
  sceneAction?: string;
  sceneDialogue?: string;
  characterTraits?: string;
  linkedAssets?: string;
  episodeTitle?: string;
  projectStyle?: string;
}

export function interpolatePromptTemplate(
  templateBody: string,
  context: PromptInterpolationContext,
): string {
  return templateBody
    .replaceAll(
      "{{scene_description}}",
      context.sceneDescription || "Sin descripción",
    )
    .replaceAll("{{scene_action}}", context.sceneAction || "Sin acción")
    .replaceAll("{{scene_dialogue}}", context.sceneDialogue || "Sin diálogo")
    .replaceAll(
      "{{character_traits}}",
      context.characterTraits || "Sin personajes con rasgos bloqueados",
    )
    .replaceAll(
      "{{linked_assets}}",
      context.linkedAssets || "Sin activos vinculados",
    )
    .replaceAll("{{episode_title}}", context.episodeTitle || "Episodio")
    .replaceAll(
      "{{project_style}}",
      context.projectStyle || "Estilo del proyecto",
    );
}

export function estimateClientCostUsd(
  provider: string,
  model: string,
  taskType: GenerationTaskType,
  promptLength: number,
): number {
  const providerEntry = AI_PROVIDER_CATALOG.find(
    (p) => p.provider === provider,
  );
  const modelEntry = providerEntry?.models.find((m) => m.id === model);
  const base = modelEntry?.estimatedCostPerRunUsd[taskType] ?? 0.02;

  if (taskType === "TEXT_SCRIPT") {
    const tokenFactor = Math.max(1, Math.ceil(promptLength / 400));
    return Number((base * (1 + (tokenFactor - 1) * 0.25)).toFixed(6));
  }

  return Number(base.toFixed(6));
}

export function getDefaultModelForProvider(
  provider: string,
  taskType: GenerationTaskType,
): string {
  const entry = AI_PROVIDER_CATALOG.find((p) => p.provider === provider);
  const matching = entry?.models.find((m) =>
    m.supportedTaskTypes.includes(taskType),
  );
  return matching?.id ?? entry?.models[0]?.id ?? "mock-studio-v1";
}
