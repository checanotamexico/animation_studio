import Anthropic from "@anthropic-ai/sdk";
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
 * Precio público en USD por millón de tokens (entrada, salida). Si el modelo que
 * respondió no está aquí, el costo queda como estimado y no como calculado.
 */
const PRICE_PER_MTOK: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

const SYSTEM_PROMPT =
  "Eres guionista y asistente de preproducción de un estudio de animación en español de México. " +
  "Responde solo con el texto pedido (guion, desglose o prompt), sin preámbulos ni notas. " +
  "No incluyas datos personales de personas reales.";

export function claudeCostUsd(model: string, inputTokens: number, outputTokens: number) {
  const price = PRICE_PER_MTOK[model];
  if (!price) return undefined;
  return Number(((inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output).toFixed(6));
}

/** Adaptador de texto con Claude (PD-03, proveedor primario de texto). Solo servidor. */
export class AnthropicClaudeAdapter implements AIProviderAdapter {
  readonly provider = "anthropic-claude";
  readonly label = "Claude (Anthropic)";
  readonly supportedTaskTypes: readonly GenerationTaskType[] = ["TEXT_SCRIPT"];

  private apiKey(): string | null {
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    return key ? key : null;
  }

  isConfigured(): boolean {
    return this.apiKey() !== null;
  }

  async estimateCost(input: { taskType: GenerationTaskType; model: string; prompt: string }): Promise<AICostEstimate> {
    return {
      amount: estimateClientCostUsd(this.provider, input.model, input.taskType, input.prompt.length, resolveProviderCatalog()),
      currency: "USD",
      breakdown: `Estimación Claude (${input.model})`,
    };
  }

  async execute(input: AIExecutionInput): Promise<AIExecutionOutput> {
    const apiKey = this.apiKey();
    if (!apiKey) throw new AIProviderError("NOT_CONFIGURED", false, "ANTHROPIC_API_KEY no está configurada.");
    if (input.taskType !== "TEXT_SCRIPT") {
      throw new AIProviderError("UNSUPPORTED", false, `Claude no genera ${input.taskType} en este estudio.`);
    }

    // Los reintentos los gobierna la cola (WP-3.1), no el SDK.
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: input.timeoutSec * 1000 });
    const started = Date.now();
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create(
        {
          model: input.model,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          output_config: { effort: "medium" },
          // Si el modelo declina por política, la API reintenta con el respaldo que elija.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: [{ role: "user", content: input.prompt }],
        },
        { signal: adapterSignal(input) },
      );
    } catch (error) {
      if (error instanceof Anthropic.APIConnectionTimeoutError) {
        throw new AIProviderError("TIMEOUT", true, "Claude agotó su tiempo de espera.");
      }
      if (error instanceof Anthropic.APIError && typeof error.status === "number") {
        throw AIProviderError.fromHttp(error.status);
      }
      if (error instanceof Anthropic.APIConnectionError) {
        throw new AIProviderError("TRANSPORT", true, "No hubo conexión con Claude.");
      }
      throw error;
    }

    if (response.stop_reason === "refusal") {
      throw new AIProviderError("REFUSAL", false, "Claude declinó la solicitud; revisa el prompt.");
    }
    const resultText = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n")
      .trim();
    if (!resultText) throw new AIProviderError("EMPTY_OUTPUT", true, "Claude devolvió una respuesta vacía.");

    const inputTokens = response.usage.input_tokens;
    const outputTokens = response.usage.output_tokens;
    const cost = claudeCostUsd(response.model, inputTokens, outputTokens);
    return {
      resultText,
      actualCostAmount: cost,
      costSource: cost === undefined ? "ESTIMATE" : "CALCULATED",
      costCurrency: "USD",
      units: { input_tokens: inputTokens, output_tokens: outputTokens },
      providerMetadata: {
        model: response.model,
        requested_model: input.model,
        stop_reason: response.stop_reason,
        truncated: response.stop_reason === "max_tokens",
        latency_ms: Date.now() - started,
        prompt_tokens: inputTokens,
        completion_tokens: outputTokens,
        content_type: "text/plain",
      },
    };
  }
}
