import { adapterSignal, AIProviderError } from "@/lib/ai/types";
import { estimateClientCostUsd } from "@/lib/ai/providers";
import type {
  AICostEstimate,
  AIExecutionInput,
  AIExecutionOutput,
  AIProviderAdapter,
} from "@/lib/ai/types";
import type { GenerationTaskType } from "@/types/database";

/**
 * Adaptador real para Google Gemini (servidor exclusivo - NFR-002).
 * Se activa automáticamente cuando `process.env.GEMINI_API_KEY` está configurada.
 */
export class GoogleGeminiAdapter implements AIProviderAdapter {
  readonly provider = "google-gemini";
  readonly label = "Google Gemini";
  readonly supportedTaskTypes: readonly GenerationTaskType[] = [
    "TEXT_SCRIPT",
    "IMAGE_CONCEPT",
  ];

  private getApiKey(): string | null {
    const key = process.env.GEMINI_API_KEY?.trim();
    return key && key.length > 0 ? key : null;
  }

  isConfigured(): boolean {
    return this.getApiKey() !== null;
  }

  async estimateCost(input: {
    taskType: GenerationTaskType;
    model: string;
    prompt: string;
  }): Promise<AICostEstimate> {
    const amount = estimateClientCostUsd(
      this.provider,
      input.model,
      input.taskType,
      input.prompt.length,
    );
    return {
      amount,
      currency: "USD",
      breakdown: `Estimación Google Gemini (${input.model})`,
    };
  }

  async execute(input: AIExecutionInput): Promise<AIExecutionOutput> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY no está configurada en el servidor. Configúrala en .env.local o utiliza el proveedor mock-studio.",
      );
    }

    const started = Date.now();

    if (input.taskType === "TEXT_SCRIPT") {
      const modelName = input.model || "gemini-2.5-flash";
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;

      const response = await fetch(endpoint, {
        method: "POST",
        signal: adapterSignal(input),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: input.prompt }],
            },
          ],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1200,
          },
        }),
      });

      if (!response.ok) throw AIProviderError.fromHttp(response.status);

      const json = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
          thoughtsTokenCount?: number;
        };
      };

      const resultText =
        json.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join("\n")
          .trim() ?? "";

      if (!resultText) {
        throw new Error(
          "Google Gemini devolvió una respuesta vacía para la generación de texto.",
        );
      }

      const promptTokens = json.usageMetadata?.promptTokenCount ?? 0;
      const outputTokens = (json.usageMetadata?.candidatesTokenCount ?? 0) + (json.usageMetadata?.thoughtsTokenCount ?? 0);
      // Estimación estándar Gemini Flash ($0.30/1M in, $2.50/1M out)
      const costAmount = Number(
        (
          (promptTokens / 1_000_000) * 0.30 +
          (outputTokens / 1_000_000) * 2.50
        ).toFixed(6),
      );

      return {
        resultText,
        actualCostAmount: json.usageMetadata ? costAmount : undefined,
        costSource: json.usageMetadata ? "CALCULATED" : "ESTIMATE",
        units: { input_tokens: promptTokens, output_tokens: outputTokens },
        costCurrency: "USD",
        providerMetadata: {
          model: modelName,
          latency_ms: Date.now() - started,
          prompt_tokens: promptTokens,
          completion_tokens: outputTokens,
          total_tokens: json.usageMetadata?.totalTokenCount ?? promptTokens + outputTokens,
          result_text: resultText,
          content_type: "text/plain",
        },
      };
    }

    if (input.taskType === "IMAGE_CONCEPT") {
      const modelName = input.model || "imagen-3.0-generate-002";
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:predict`;

      const response = await fetch(endpoint, {
        method: "POST",
        signal: adapterSignal(input),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          instances: [{ prompt: input.prompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: "16:9",
          },
        }),
      });

      if (!response.ok) throw AIProviderError.fromHttp(response.status);

      const json = (await response.json()) as {
        predictions?: Array<{
          bytesBase64Encoded?: string;
          mimeType?: string;
        }>;
      };

      const images = json.predictions?.filter((item) => item.bytesBase64Encoded) ?? [];
      const prediction = images[0];
      if (!prediction?.bytesBase64Encoded) {
        throw new Error(
          "Google Imagen no devolvió bytes de imagen válidos en la respuesta.",
        );
      }

      const mimeType = prediction.mimeType || "image/png";
      const extension = mimeType.includes("jpeg") ? "jpg" : "png";
      const bytes = new Uint8Array(
        Buffer.from(prediction.bytesBase64Encoded, "base64"),
      );

      return {
        generatedBinary: {
          data: bytes,
          contentType: mimeType,
          extension,
        },
        actualCostAmount: images.length * 0.04,
        costSource: "CALCULATED",
        units: images.length,
        costCurrency: "USD",
        providerMetadata: {
          model: modelName,
          latency_ms: Date.now() - started,
          aspect_ratio: "16:9",
          content_type: mimeType,
        },
      };
    }

    throw new Error(
      `GoogleGeminiAdapter no soporta el tipo de tarea ${input.taskType}. Usa mock-studio para este tipo.`,
    );
  }
}
