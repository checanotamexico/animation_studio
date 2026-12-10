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

/**
 * Un modelo de proveedor real se define en configuración (PD-03): el ID viene de
 * `modelEnvKey` y, si no está, de `defaultId`. Sin ninguno de los dos, el modelo no
 * se ofrece (p. ej. video, cuyo modelo vigente cambia con frecuencia).
 */
interface AIModelSlot extends Omit<AIModelCatalogEntry, "id"> {
  modelEnvKey?: string;
  defaultId?: string;
  id?: string;
}

interface AIProviderSlot extends Omit<AIProviderCatalogEntry, "models"> {
  models: AIModelSlot[];
}

const PROVIDER_SLOTS: AIProviderSlot[] = [
  {
    provider: "mock-studio",
    label: "Mock Studio (Integrado)",
    description:
      "Adaptador local sin API keys externas. Simula latencia real (2-4s), genera salidas válidas (PNG, WAV, SVG animado, texto) y soporta [SIMULATE_ERROR].",
    models: [
      {
        id: "mock-studio-v1",
        label: "Mock Studio v1 (Multimodal)",
        supportedTaskTypes: ["IMAGE_CONCEPT", "TEXT_SCRIPT", "VOICE_AUDIO", "VIDEO_CLIP"],
        estimatedCostPerRunUsd: { TEXT_SCRIPT: 0.004, IMAGE_CONCEPT: 0.04, VOICE_AUDIO: 0.015, VIDEO_CLIP: 0.18 },
      },
      {
        id: "mock-studio-fast",
        label: "Mock Studio Fast (Draft)",
        supportedTaskTypes: ["IMAGE_CONCEPT", "TEXT_SCRIPT", "VOICE_AUDIO", "VIDEO_CLIP"],
        estimatedCostPerRunUsd: { TEXT_SCRIPT: 0.002, IMAGE_CONCEPT: 0.02, VOICE_AUDIO: 0.008, VIDEO_CLIP: 0.09 },
      },
    ],
  },
  {
    provider: "anthropic-claude",
    label: "Claude (Anthropic)",
    description:
      "Proveedor primario de texto (PD-03): guion, desglose y prompts. Requiere ANTHROPIC_API_KEY; el modelo se define con ANTHROPIC_TEXT_MODEL.",
    requiresEnvKey: "ANTHROPIC_API_KEY",
    models: [
      {
        modelEnvKey: "ANTHROPIC_TEXT_MODEL",
        defaultId: "claude-opus-5-5",
        label: "Claude (Texto / Guion)",
        supportedTaskTypes: ["TEXT_SCRIPT"],
        estimatedCostPerRunUsd: { TEXT_SCRIPT: 0.03 },
      },
    ],
  },
  {
    provider: "elevenlabs",
    label: "ElevenLabs",
    description:
      "Proveedor de voz por personaje (PD-03). Requiere ELEVENLABS_API_KEY y voces autorizadas en ELEVENLABS_ALLOWED_VOICE_IDS.",
    requiresEnvKey: "ELEVENLABS_API_KEY",
    models: [
      {
        modelEnvKey: "ELEVENLABS_MODEL",
        defaultId: "eleven_multilingual_v2",
        label: "ElevenLabs (Voz / TTS)",
        supportedTaskTypes: ["VOICE_AUDIO"],
        estimatedCostPerRunUsd: { VOICE_AUDIO: 0.05 },
      },
    ],
  },
  {
    provider: "google-gemini",
    label: "Google Gemini",
    description:
      "Imagen conceptual y video (PD-03), texto como alterno. Requiere GEMINI_API_KEY; modelos en GEMINI_TEXT_MODEL, GEMINI_IMAGE_MODEL y GEMINI_VIDEO_MODEL.",
    requiresEnvKey: "GEMINI_API_KEY",
    models: [
      {
        modelEnvKey: "GEMINI_TEXT_MODEL",
        defaultId: "gemini-2.5-flash",
        label: "Gemini (Texto / Guion)",
        supportedTaskTypes: ["TEXT_SCRIPT"],
        estimatedCostPerRunUsd: { TEXT_SCRIPT: 0.0035 },
      },
      {
        modelEnvKey: "GEMINI_IMAGE_MODEL",
        defaultId: "imagen-3.0-generate-002",
        label: "Gemini (Concepto Visual)",
        supportedTaskTypes: ["IMAGE_CONCEPT"],
        estimatedCostPerRunUsd: { IMAGE_CONCEPT: 0.04 },
      },
      {
        // Sin valor por defecto: Google retira modelos de video con frecuencia.
        modelEnvKey: "GEMINI_VIDEO_MODEL",
        label: "Gemini (Video / Toma)",
        supportedTaskTypes: ["VIDEO_CLIP"],
        estimatedCostPerRunUsd: { VIDEO_CLIP: 3.2 },
      },
    ],
  },
];

function envValue(key: string | undefined): string | undefined {
  if (!key || typeof process === "undefined") return undefined;
  const value = process.env[key]?.trim();
  return value ? value : undefined;
}

/** Resuelve el catálogo con los modelos configurados. Llamar solo en servidor. */
export function resolveProviderCatalog(): AIProviderCatalogEntry[] {
  return PROVIDER_SLOTS.map(({ models, ...provider }) => ({
    ...provider,
    models: models.flatMap(({ modelEnvKey, defaultId, id, ...model }) => {
      const resolved = id ?? envValue(modelEnvKey) ?? defaultId;
      return resolved ? [{ ...model, id: resolved }] : [];
    }),
  }));
}

/** Catálogo con los valores por defecto (sin variables de entorno). */
export const AI_PROVIDER_CATALOG: AIProviderCatalogEntry[] = PROVIDER_SLOTS.map(
  ({ models, ...provider }) => ({
    ...provider,
    models: models.flatMap(({ modelEnvKey: _key, defaultId, id, ...model }) => {
      void _key;
      const resolved = id ?? defaultId;
      return resolved ? [{ ...model, id: resolved }] : [];
    }),
  }),
);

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
  catalog: readonly AIProviderCatalogEntry[] = AI_PROVIDER_CATALOG,
): number {
  const providerEntry = catalog.find(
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
  catalog: readonly AIProviderCatalogEntry[] = AI_PROVIDER_CATALOG,
): string {
  const entry = catalog.find((p) => p.provider === provider);
  const matching = entry?.models.find((m) =>
    m.supportedTaskTypes.includes(taskType),
  );
  return matching?.id ?? entry?.models[0]?.id ?? "mock-studio-v1";
}
