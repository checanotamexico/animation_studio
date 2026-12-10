import { adapterSignal, AIProviderError } from "@/lib/ai/types";
import { estimateClientCostUsd, resolveProviderCatalog } from "@/lib/ai/providers";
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
    "VIDEO_CLIP",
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
      resolveProviderCatalog(),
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
      // Solo se marca como calculado cuando Producción configura tarifas para
      // este modelo. Los precios cambian por modelo/versión y no deben suponerse.
      const inputRate = Number(process.env.GEMINI_TEXT_USD_PER_M_INPUT_TOKENS);
      const outputRate = Number(process.env.GEMINI_TEXT_USD_PER_M_OUTPUT_TOKENS);
      const hasConfiguredRates = Number.isFinite(inputRate) && inputRate > 0
        && Number.isFinite(outputRate) && outputRate > 0;
      const costAmount = hasConfiguredRates
        ? Number(((promptTokens / 1_000_000) * inputRate
          + (outputTokens / 1_000_000) * outputRate).toFixed(6))
        : undefined;

      return {
        resultText,
        actualCostAmount: json.usageMetadata && hasConfiguredRates ? costAmount : undefined,
        costSource: json.usageMetadata && hasConfiguredRates ? "CALCULATED" : "ESTIMATE",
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
        // No se inventa una tarifa universal: puede variar según el modelo Imagen.
        actualCostAmount: Number(process.env.GEMINI_IMAGE_USD_PER_IMAGE) > 0
          ? Number((images.length * Number(process.env.GEMINI_IMAGE_USD_PER_IMAGE)).toFixed(6))
          : undefined,
        costSource: Number(process.env.GEMINI_IMAGE_USD_PER_IMAGE) > 0 ? "CALCULATED" : "ESTIMATE",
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

    if (input.taskType === "VIDEO_CLIP") {
      return this.generateVideo(input, apiKey, started);
    }

    throw new Error(
      `GoogleGeminiAdapter no soporta el tipo de tarea ${input.taskType}. Usa mock-studio para este tipo.`,
    );
  }

  /**
   * Video por operación larga (predictLongRunning + sondeo). El ID del modelo viene
   * de GEMINI_VIDEO_MODEL. Se deja de esperar unos segundos antes del límite de la
   * tarea y se falla SIN reintento: la operación sigue cobrando en el proveedor y un
   * reintento automático pagaría dos veces la misma toma.
   */
  private async generateVideo(input: AIExecutionInput, apiKey: string, started: number): Promise<AIExecutionOutput> {
    if (!input.model) {
      throw new AIProviderError("NOT_CONFIGURED", false, "GEMINI_VIDEO_MODEL no está configurado.");
    }
    const base = "https://generativelanguage.googleapis.com/v1beta";
    const signal = adapterSignal(input);
    const headers = { "Content-Type": "application/json", "x-goog-api-key": apiKey };
    const aspectRatio = input.parameters?.aspect_ratio === "9:16" ? "9:16" : "16:9";

    const submit = await fetch(`${base}/models/${encodeURIComponent(input.model)}:predictLongRunning`, {
      method: "POST",
      signal,
      headers,
      body: JSON.stringify({ instances: [{ prompt: input.prompt }], parameters: { aspectRatio } }),
    });
    if (!submit.ok) throw AIProviderError.fromHttp(submit.status);
    let operation = (await submit.json()) as GeminiOperation;
    if (!operation.name) throw new AIProviderError("PROVIDER_ERROR", false, "Gemini no devolvió la operación de video.");

    const giveUpAt = started + Math.max(5, input.timeoutSec - 8) * 1000;
    const pollMs = Number(process.env.GEMINI_VIDEO_POLL_MS) > 0 ? Number(process.env.GEMINI_VIDEO_POLL_MS) : 10_000;
    while (!operation.done) {
      if (Date.now() + pollMs > giveUpAt) {
        throw new AIProviderError("VIDEO_TIMEOUT", false,
          `El video no terminó a tiempo (operación ${operation.name}); revisa antes de reintentar para no pagar doble.`);
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, pollMs);
        signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
      });
      const poll = await fetch(`${base}/${operation.name}`, { signal, headers: { "x-goog-api-key": apiKey } });
      if (!poll.ok) throw AIProviderError.fromHttp(poll.status);
      operation = (await poll.json()) as GeminiOperation;
    }

    if (operation.error) {
      throw new AIProviderError("PROVIDER_ERROR", false, operation.error.message || "Gemini no generó el video.");
    }
    const video = operation.response?.generateVideoResponse;
    const uri = video?.generatedSamples?.[0]?.video?.uri;
    if (!uri) {
      const filtered = video?.raiMediaFilteredReasons?.join("; ");
      throw new AIProviderError(filtered ? "CONTENT_FILTERED" : "EMPTY_OUTPUT", false,
        filtered ? `El proveedor filtró el video: ${filtered}` : "Gemini no devolvió el video.");
    }
    const download = await fetch(uri, { signal, headers: { "x-goog-api-key": apiKey }, redirect: "follow" });
    if (!download.ok) throw AIProviderError.fromHttp(download.status);
    const data = new Uint8Array(await download.arrayBuffer());
    if (data.byteLength === 0) throw new AIProviderError("EMPTY_OUTPUT", false, "El video descargado está vacío.");

    const seconds = Number(input.parameters?.duration_seconds) > 0 ? Number(input.parameters?.duration_seconds) : 8;
    const rate = Number(process.env.GEMINI_VIDEO_USD_PER_SECOND);
    const calculated = Number.isFinite(rate) && rate > 0;
    return {
      generatedBinary: { data, contentType: "video/mp4", extension: "mp4" },
      actualCostAmount: calculated ? Number((seconds * rate).toFixed(6)) : undefined,
      costSource: calculated ? "CALCULATED" : "ESTIMATE",
      costCurrency: "USD",
      units: { seconds },
      providerMetadata: {
        model: input.model,
        operation: operation.name,
        aspect_ratio: aspectRatio,
        latency_ms: Date.now() - started,
        content_type: "video/mp4",
      },
    };
  }
}

interface GeminiOperation {
  name?: string;
  done?: boolean;
  error?: { code?: number; message?: string };
  response?: {
    generateVideoResponse?: {
      generatedSamples?: Array<{ video?: { uri?: string } }>;
      raiMediaFilteredReasons?: string[];
    };
  };
}
