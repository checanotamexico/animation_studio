import { describe, expect, it } from "vitest";
import {
  AI_PROVIDER_CATALOG,
  estimateClientCostUsd,
  getDefaultModelForProvider,
  interpolatePromptTemplate,
} from "@/lib/ai/providers";

describe("interpolatePromptTemplate (FR-014)", () => {
  it("reemplaza todas las variables conocidas", () => {
    const out = interpolatePromptTemplate(
      "{{episode_title}} | {{scene_description}} | {{scene_description}} | {{project_style}}",
      {
        episodeTitle: "Piloto",
        sceneDescription: "Apertura",
        projectStyle: "3D",
      },
    );
    expect(out).toBe("Piloto | Apertura | Apertura | 3D");
  });

  it("usa valores por defecto cuando falta contexto", () => {
    const out = interpolatePromptTemplate("{{scene_dialogue}} / {{linked_assets}}", {});
    expect(out).toBe("Sin diálogo / Sin activos vinculados");
  });
});

describe("estimateClientCostUsd (FR-019)", () => {
  it("usa la tarifa del catálogo para imagen", () => {
    expect(
      estimateClientCostUsd("mock-studio", "mock-studio-v1", "IMAGE_CONCEPT", 100),
    ).toBe(0.04);
  });

  it("escala el costo de texto con la longitud del prompt", () => {
    const short = estimateClientCostUsd("mock-studio", "mock-studio-v1", "TEXT_SCRIPT", 100);
    const long = estimateClientCostUsd("mock-studio", "mock-studio-v1", "TEXT_SCRIPT", 4000);
    expect(long).toBeGreaterThan(short);
  });

  it("aplica un costo base para modelos desconocidos", () => {
    expect(estimateClientCostUsd("desconocido", "x", "VIDEO_CLIP", 10)).toBe(0.02);
  });
});

describe("catálogo de proveedores (FR-015)", () => {
  it("cada modelo declara costo para todos sus tipos soportados", () => {
    for (const provider of AI_PROVIDER_CATALOG) {
      for (const model of provider.models) {
        for (const taskType of model.supportedTaskTypes) {
          expect(
            model.estimatedCostPerRunUsd[taskType],
            `${provider.provider}/${model.id}/${taskType}`,
          ).toBeTypeOf("number");
        }
      }
    }
  });

  it("elige un modelo compatible con el tipo de tarea", () => {
    expect(getDefaultModelForProvider("google-gemini", "IMAGE_CONCEPT")).toBe(
      "imagen-3.0-generate-002",
    );
    expect(getDefaultModelForProvider("google-gemini", "TEXT_SCRIPT")).toBe(
      "gemini-2.5-flash",
    );
  });
});
