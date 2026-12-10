import { adapterSignal, AIProviderError } from "@/lib/ai/types";
import { estimateClientCostUsd, resolveProviderCatalog } from "@/lib/ai/providers";
import type {
  AICostEstimate,
  AIExecutionInput,
  AIExecutionOutput,
  AIProviderAdapter,
} from "@/lib/ai/types";
import type { GenerationTaskType } from "@/types/database";

const MAX_CHARACTERS = 5000;

function allowedVoices(): string[] {
  return (process.env.ELEVENLABS_ALLOWED_VOICE_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * Adaptador de voz con ElevenLabs (PD-03). Solo servidor.
 * Solo usa voces de la lista ELEVENLABS_ALLOWED_VOICE_IDS: el administrador agrega
 * una voz clonada únicamente con el consentimiento firmado de su dueño (PD-03/PD-06).
 */
export class ElevenLabsAdapter implements AIProviderAdapter {
  readonly provider = "elevenlabs";
  readonly label = "ElevenLabs";
  readonly supportedTaskTypes: readonly GenerationTaskType[] = ["VOICE_AUDIO"];

  private apiKey(): string | null {
    const key = process.env.ELEVENLABS_API_KEY?.trim();
    return key ? key : null;
  }

  isConfigured(): boolean {
    return this.apiKey() !== null && allowedVoices().length > 0;
  }

  async estimateCost(input: { taskType: GenerationTaskType; model: string; prompt: string }): Promise<AICostEstimate> {
    const rate = Number(process.env.ELEVENLABS_USD_PER_1K_CHARS);
    const amount = Number.isFinite(rate) && rate > 0
      ? Number(((input.prompt.length / 1000) * rate).toFixed(6))
      : estimateClientCostUsd(this.provider, input.model, input.taskType, input.prompt.length, resolveProviderCatalog());
    return { amount, currency: "USD", breakdown: `Estimación ElevenLabs (${input.model})` };
  }

  async execute(input: AIExecutionInput): Promise<AIExecutionOutput> {
    const apiKey = this.apiKey();
    if (!apiKey) throw new AIProviderError("NOT_CONFIGURED", false, "ELEVENLABS_API_KEY no está configurada.");
    if (input.taskType !== "VOICE_AUDIO") {
      throw new AIProviderError("UNSUPPORTED", false, `ElevenLabs no genera ${input.taskType}.`);
    }

    const requested = typeof input.parameters?.voice_id === "string" ? input.parameters.voice_id.trim() : "";
    const voiceId = requested || process.env.ELEVENLABS_DEFAULT_VOICE_ID?.trim() || "";
    const voices = allowedVoices();
    if (!voiceId || !voices.includes(voiceId)) {
      throw new AIProviderError("VOICE_NOT_AUTHORIZED", false,
        "La voz no está autorizada para el estudio (ELEVENLABS_ALLOWED_VOICE_IDS).");
    }
    const text = input.prompt.trim();
    if (!text) throw new AIProviderError("EMPTY_INPUT", false, "No hay texto para locutar.");
    if (text.length > MAX_CHARACTERS) {
      throw new AIProviderError("INPUT_TOO_LONG", false, `El texto supera ${MAX_CHARACTERS} caracteres; divide la locución.`);
    }

    const started = Date.now();
    const url = new URL(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`);
    url.searchParams.set("output_format", "mp3_44100_128");
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        signal: adapterSignal(input),
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: input.model }),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw error;
      throw new AIProviderError("TRANSPORT", true, "No hubo conexión con ElevenLabs.");
    }
    if (!response.ok) throw AIProviderError.fromHttp(response.status);

    const data = new Uint8Array(await response.arrayBuffer());
    if (data.byteLength === 0) throw new AIProviderError("EMPTY_OUTPUT", true, "ElevenLabs devolvió audio vacío.");

    const rate = Number(process.env.ELEVENLABS_USD_PER_1K_CHARS);
    const calculated = Number.isFinite(rate) && rate > 0;
    return {
      generatedBinary: { data, contentType: "audio/mpeg", extension: "mp3" },
      actualCostAmount: calculated ? Number(((text.length / 1000) * rate).toFixed(6)) : undefined,
      costSource: calculated ? "CALCULATED" : "ESTIMATE",
      costCurrency: "USD",
      units: { characters: text.length },
      providerMetadata: {
        model: input.model,
        voice_id: voiceId,
        characters: text.length,
        request_id: response.headers.get("request-id"),
        latency_ms: Date.now() - started,
        content_type: "audio/mpeg",
      },
    };
  }
}
