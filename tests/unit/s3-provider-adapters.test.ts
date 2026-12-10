// WP-3.5 (M-04, FR-015, PD-03): adaptadores reales con fetch simulado. Ninguna
// prueba sale a la red.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnthropicClaudeAdapter, claudeCostUsd } from "@/lib/ai/adapters/anthropic-claude";
import { ElevenLabsAdapter } from "@/lib/ai/adapters/elevenlabs";
import { GoogleGeminiAdapter } from "@/lib/ai/adapters/google-gemini";
import { resolveProviderCatalog } from "@/lib/ai/providers";
import { AIProviderError, type AIExecutionInput } from "@/lib/ai/types";

function input(overrides: Partial<AIExecutionInput>): AIExecutionInput {
  return {
    taskId: "t1", attempt: 1, timeoutSec: 60, signal: new AbortController().signal,
    workspaceId: "w1", taskType: "TEXT_SCRIPT", model: "m", prompt: "Hola", ...overrides,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("catálogo resuelto en servidor", () => {
  it("toma los modelos de la configuración y omite video sin modelo", () => {
    vi.stubEnv("ANTHROPIC_TEXT_MODEL", "claude-sonnet-5-5");
    vi.stubEnv("GEMINI_VIDEO_MODEL", "");
    const catalog = resolveProviderCatalog();
    const claude = catalog.find((entry) => entry.provider === "anthropic-claude");
    expect(claude?.models.map((model) => model.id)).toEqual(["claude-sonnet-5-5"]);
    const gemini = catalog.find((entry) => entry.provider === "google-gemini");
    expect(gemini?.models.some((model) => model.supportedTaskTypes.includes("VIDEO_CLIP"))).toBe(false);
  });

  it("ofrece video cuando GEMINI_VIDEO_MODEL está definido", () => {
    vi.stubEnv("GEMINI_VIDEO_MODEL", "modelo-video-x");
    const gemini = resolveProviderCatalog().find((entry) => entry.provider === "google-gemini");
    expect(gemini?.models.find((model) => model.supportedTaskTypes.includes("VIDEO_CLIP"))?.id)
      .toBe("modelo-video-x");
  });
});

describe("Claude (texto)", () => {
  it("calcula el costo con la tarifa pública del modelo que respondió", () => {
    expect(claudeCostUsd("claude-opus-5-5", 1_000_000, 100_000)).toBe(6);
    expect(claudeCostUsd("modelo-desconocido", 10, 10)).toBeUndefined();
  });

  it("devuelve el texto y el costo calculado", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetchMock = vi.fn(async () => json({
      id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5",
      content: [{ type: "text", text: "ESCENA 1" }], stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 500 },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await new AnthropicClaudeAdapter().execute(input({ model: "claude-opus-5-5" }));
    expect(out.resultText).toBe("ESCENA 1");
    expect(out.costSource).toBe("CALCULATED");
    expect(out.actualCostAmount).toBe(0.014);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("una negativa del modelo falla sin reintento", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubGlobal("fetch", vi.fn(async () => json({
      id: "msg_2", type: "message", role: "assistant", model: "claude-opus-5-5", content: [],
      stop_reason: "refusal", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 },
    })));
    await expect(new AnthropicClaudeAdapter().execute(input({ model: "claude-opus-5-5" })))
      .rejects.toMatchObject({ code: "REFUSAL", retryable: false });
  });

  it("un 429 del proveedor se reintenta por la cola", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubGlobal("fetch", vi.fn(async () => json({ type: "error", error: { type: "rate_limit_error", message: "x" } }, 429)));
    const error = await new AnthropicClaudeAdapter().execute(input({ model: "claude-opus-5-5" })).catch((e) => e);
    expect(error).toBeInstanceOf(AIProviderError);
    expect(error).toMatchObject({ code: "HTTP_429", retryable: true });
  });
});

describe("ElevenLabs (voz)", () => {
  it("no está configurado sin voces autorizadas", () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "xi");
    vi.stubEnv("ELEVENLABS_ALLOWED_VOICE_IDS", "");
    expect(new ElevenLabsAdapter().isConfigured()).toBe(false);
  });

  it("rechaza una voz fuera de la lista autorizada", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "xi");
    vi.stubEnv("ELEVENLABS_ALLOWED_VOICE_IDS", "voz-a");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(new ElevenLabsAdapter().execute(input({
      taskType: "VOICE_AUDIO", parameters: { voice_id: "voz-clonada" },
    }))).rejects.toMatchObject({ code: "VOICE_NOT_AUTHORIZED", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("genera MP3 con la voz por defecto y calcula costo por caracteres", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "xi");
    vi.stubEnv("ELEVENLABS_ALLOWED_VOICE_IDS", "voz-a, voz-b");
    vi.stubEnv("ELEVENLABS_DEFAULT_VOICE_ID", "voz-b");
    vi.stubEnv("ELEVENLABS_USD_PER_1K_CHARS", "0.2");
    const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
      expect(String(url)).toContain("/v1/text-to-speech/voz-b?output_format=mp3_44100_128");
      expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("xi");
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await new ElevenLabsAdapter().execute(input({
      taskType: "VOICE_AUDIO", model: "eleven_multilingual_v2", prompt: "x".repeat(500),
    }));
    expect(out.generatedBinary?.extension).toBe("mp3");
    expect(out.actualCostAmount).toBe(0.1);
    expect(out.costSource).toBe("CALCULATED");
  });
});

describe("Gemini (video)", () => {
  it("sondea la operación y descarga el MP4", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_VIDEO_POLL_MS", "1");
    vi.stubEnv("GEMINI_VIDEO_USD_PER_SECOND", "0.4");
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith(":predictLongRunning")) return json({ name: "models/v/operations/op1" });
      if (String(url).endsWith("operations/op1") && calls.length === 2) return json({ name: "models/v/operations/op1", done: false });
      if (String(url).endsWith("operations/op1")) {
        return json({ name: "models/v/operations/op1", done: true, response: {
          generateVideoResponse: { generatedSamples: [{ video: { uri: "https://files.example/video" } }] },
        } });
      }
      return new Response(new Uint8Array([0, 0, 0, 1]), { status: 200 });
    }));
    const out = await new GoogleGeminiAdapter().execute(input({ taskType: "VIDEO_CLIP", model: "v" }));
    expect(calls).toHaveLength(4);
    expect(out.generatedBinary?.contentType).toBe("video/mp4");
    expect(out.actualCostAmount).toBe(3.2);
  });

  it("un video filtrado falla sin reintento", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubGlobal("fetch", vi.fn(async () => json({ name: "op", done: true, response: {
      generateVideoResponse: { raiMediaFilteredReasons: ["persona real"] },
    } })));
    await expect(new GoogleGeminiAdapter().execute(input({ taskType: "VIDEO_CLIP", model: "v" })))
      .rejects.toMatchObject({ code: "CONTENT_FILTERED", retryable: false });
  });

  it("deja de esperar antes del límite y no reintenta (evita pagar doble)", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_VIDEO_POLL_MS", "60000");
    vi.stubGlobal("fetch", vi.fn(async () => json({ name: "op", done: false })));
    await expect(new GoogleGeminiAdapter().execute(input({ taskType: "VIDEO_CLIP", model: "v", timeoutSec: 30 })))
      .rejects.toMatchObject({ code: "VIDEO_TIMEOUT", retryable: false });
  });

  it("registra texto como estimado si no se configuran tarifas del modelo", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_TEXT_USD_PER_M_INPUT_TOKENS", "");
    vi.stubEnv("GEMINI_TEXT_USD_PER_M_OUTPUT_TOKENS", "");
    vi.stubGlobal("fetch", vi.fn(async () => json({
      candidates: [{ content: { parts: [{ text: "Guion" }] } }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500, totalTokenCount: 1500 },
    })));
    const out = await new GoogleGeminiAdapter().execute(input({ model: "gemini-2.5-flash" }));
    expect(out.actualCostAmount).toBeUndefined();
    expect(out.costSource).toBe("ESTIMATE");
    expect(out.units).toEqual({ input_tokens: 1000, output_tokens: 500 });
  });

  it("calcula texto solo con tarifas configuradas para el modelo", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_TEXT_USD_PER_M_INPUT_TOKENS", "0.3");
    vi.stubEnv("GEMINI_TEXT_USD_PER_M_OUTPUT_TOKENS", "2.5");
    vi.stubGlobal("fetch", vi.fn(async () => json({
      candidates: [{ content: { parts: [{ text: "Guion" }] } }],
      usageMetadata: { promptTokenCount: 1000000, candidatesTokenCount: 100000, totalTokenCount: 1100000 },
    })));
    const out = await new GoogleGeminiAdapter().execute(input({ model: "gemini-2.5-flash" }));
    expect(out.actualCostAmount).toBe(0.55);
    expect(out.costSource).toBe("CALCULATED");
  });

  it("registra imagen como estimada si no se configura su tarifa", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_IMAGE_USD_PER_IMAGE", "");
    vi.stubGlobal("fetch", vi.fn(async () => json({
      predictions: [{ bytesBase64Encoded: "AQID", mimeType: "image/png" }],
    })));
    const out = await new GoogleGeminiAdapter().execute(input({ taskType: "IMAGE_CONCEPT", model: "imagen-3.0-generate-002" }));
    expect(out.actualCostAmount).toBeUndefined();
    expect(out.costSource).toBe("ESTIMATE");
    expect(out.generatedBinary?.contentType).toBe("image/png");
  });

  it("calcula imagen solo con tarifa configurada", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_IMAGE_USD_PER_IMAGE", "0.04");
    vi.stubGlobal("fetch", vi.fn(async () => json({
      predictions: [{ bytesBase64Encoded: "AQID", mimeType: "image/png" }],
    })));
    const out = await new GoogleGeminiAdapter().execute(input({ taskType: "IMAGE_CONCEPT", model: "imagen-3.0-generate-002" }));
    expect(out.actualCostAmount).toBe(0.04);
    expect(out.costSource).toBe("CALCULATED");
  });

  it("sin modelo de video configurado no llama al proveedor", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GoogleGeminiAdapter().execute(input({ taskType: "VIDEO_CLIP", model: "" })))
      .rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
