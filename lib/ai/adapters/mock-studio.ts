import crypto from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { adapterSignal, AIProviderError } from "@/lib/ai/types";
import { deflateSync } from "node:zlib";
import { estimateClientCostUsd } from "@/lib/ai/providers";
import type {
  AICostEstimate,
  AIExecutionInput,
  AIExecutionOutput,
  AIProviderAdapter,
} from "@/lib/ai/types";
import type { GenerationTaskType } from "@/types/database";

function hashSeed(input: string): number {
  const digest = crypto.createHash("sha256").update(input).digest();
  return digest.readUInt32BE(0);
}

// =============================================================================
// Generador de PNG válido en Node.js puro (cero dependencias externas)
// =============================================================================
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateConceptPng(seed: number, width = 320, height = 180): Uint8Array {
  // Paleta determinista estilizada derivada del seed del prompt
  const r1 = 30 + (seed % 90);
  const g1 = 35 + ((seed >>> 8) % 95);
  const b1 = 90 + ((seed >>> 16) % 120);

  const r2 = 160 + ((seed >>> 4) % 90);
  const g2 = 80 + ((seed >>> 12) % 120);
  const b2 = 130 + ((seed >>> 20) % 110);

  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);

  const cx = width * (0.35 + ((seed % 30) / 100));
  const cy = height * 0.45;
  const radius = Math.min(width, height) * 0.24;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter type None
    const ty = y / height;

    for (let x = 0; x < width; x++) {
      const tx = x / width;
      const idx = rowOffset + 1 + x * 3;

      let r = Math.round(r1 * (1 - tx) + r2 * tx * 0.7 + ty * 30);
      let g = Math.round(g1 * (1 - ty) + g2 * ty * 0.75);
      let b = Math.round(b1 * (1 - tx * 0.5) + b2 * (tx * 0.5));

      // Halo circular focal (iluminación de estudio)
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < radius) {
        const glow = 1 - dist / radius;
        r = Math.min(255, Math.round(r + glow * 95));
        g = Math.min(255, Math.round(g + glow * 85));
        b = Math.min(255, Math.round(b + glow * 65));
      }

      // Barras cinematográficas y retícula de tercios sutil
      if (y < 14 || y > height - 15) {
        r = 12;
        g = 12;
        b = 18;
      } else if (
        Math.abs(x - Math.round(width / 3)) === 0 ||
        Math.abs(x - Math.round((2 * width) / 3)) === 0 ||
        Math.abs(y - Math.round(height / 3)) === 0 ||
        Math.abs(y - Math.round((2 * height) / 3)) === 0
      ) {
        r = Math.min(255, r + 26);
        g = Math.min(255, g + 26);
        b = Math.min(255, b + 32);
      }

      raw[idx] = Math.max(0, Math.min(255, r));
      raw[idx + 1] = Math.max(0, Math.min(255, g));
      raw[idx + 2] = Math.max(0, Math.min(255, b));
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = deflateSync(raw, { level: 6 });

  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  return new Uint8Array(png);
}

// =============================================================================
// Generador de WAV PCM 16-bit reproducible en navegador
// =============================================================================
function generateStudioWav(seed: number, durationSec = 2.0): Uint8Array {
  const sampleRate = 22050;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  const notes = [261.63, 329.63, 392.0, 523.25];
  const baseIdx = seed % notes.length;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const step = Math.floor(t * 2) % notes.length;
    const freq = notes[(baseIdx + step) % notes.length];
    const env = Math.min(1, t * 8) * Math.min(1, (durationSec - t) * 4);
    const sample =
      (Math.sin(2 * Math.PI * freq * t) * 0.55 +
        Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.2) *
      env;
    buffer.writeInt16LE(Math.round(sample * 24000), 44 + i * 2);
  }

  return new Uint8Array(buffer);
}

// =============================================================================
// Generador de Storyboard Animado SVG para VIDEO_CLIP
// =============================================================================
function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function generateAnimatedVideoStoryboardSvg(
  prompt: string,
  seed: number,
): Uint8Array {
  const hue1 = seed % 360;
  const hue2 = (hue1 + 48) % 360;
  const snippet = escapeXml(prompt.replace(/\s+/g, " ").slice(0, 88));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="hsl(${hue1}, 55%, 18%)" />
      <stop offset="100%" stop-color="hsl(${hue2}, 60%, 26%)" />
    </linearGradient>
  </defs>
  <rect width="640" height="360" fill="url(#bg)" />
  <g opacity="0.22" stroke="#ffffff" stroke-width="1">
    <line x1="213" y1="0" x2="213" y2="360" />
    <line x1="426" y1="0" x2="426" y2="360" />
    <line x1="0" y1="120" x2="640" y2="120" />
    <line x1="0" y1="240" x2="640" y2="240" />
  </g>
  <circle cx="140" cy="180" r="56" fill="hsl(${hue2}, 85%, 65%)" opacity="0.45">
    <animate attributeName="cx" values="140;500;140" dur="4.5s" repeatCount="indefinite" />
  </circle>
  <rect x="0" y="0" width="640" height="32" fill="#132238" opacity="0.94" />
  <rect x="0" y="0" width="8" height="32" fill="#FF6B2B" />
  <rect x="0" y="316" width="640" height="44" fill="#132238" opacity="0.94" />
  <text x="18" y="21" fill="#F7F4EE" font-family="monospace" font-size="12" font-weight="bold">MICHIESTUDIO · VIDEO_CLIP PREVIEW · 16:9 · SEED ${seed}</text>
  <text x="16" y="342" fill="#F7F4EE" font-family="sans-serif" font-size="13">${snippet}</text>
  <rect x="16" y="320" width="0" height="4" fill="#FF6B2B">
    <animate attributeName="width" values="0;608;0" dur="4.5s" repeatCount="indefinite" />
  </rect>
</svg>`;

  return new Uint8Array(Buffer.from(svg, "utf8"));
}

export class MockStudioAdapter implements AIProviderAdapter {
  readonly provider = "mock-studio";
  readonly label = "Mock Studio (Integrado)";
  readonly supportedTaskTypes: readonly GenerationTaskType[] = [
    "TEXT_SCRIPT",
    "IMAGE_CONCEPT",
    "VIDEO_CLIP",
    "VOICE_AUDIO",
  ];

  isConfigured(): boolean {
    return true;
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
      breakdown: `Tarifa simulada ${input.model} para ${input.taskType}`,
    };
  }

  async execute(input: AIExecutionInput): Promise<AIExecutionOutput> {
    const started = Date.now();
    const seed = hashSeed(`${input.taskId}:${input.prompt}`);

    // Simular latencia realista (2.0s - 3.5s)
    const simulatedLatencyMs = 2000 + (seed % 1500);
    const signal = adapterSignal(input);
    if (input.attempt === 1 && input.prompt.includes("[SIMULATE_TIMEOUT]")) {
      try {
        await sleep(1000, undefined, { signal: AbortSignal.any([signal, AbortSignal.timeout(25)]) });
      } catch {
        throw new AIProviderError("TIMEOUT", true, "Tiempo de espera simulado.");
      }
    }
    await sleep(simulatedLatencyMs, undefined, { signal });
    if (input.attempt === 1 && input.prompt.includes("[SIMULATE_429]")) {
      throw AIProviderError.fromHttp(429);
    }

    // Fallo controlado para probar resiliencia y reintentos (FR-017)
    if (input.prompt.includes("[SIMULATE_ERROR]")) {
      throw new AIProviderError("SIMULATED", false,
        "Fallo simulado del proveedor mock-studio ([SIMULATE_ERROR] detectado en el prompt). Reintenta corrigiendo el prompt sin perder el historial.",
      );
    }

    const elapsedMs = Date.now() - started;

    if (input.taskType === "TEXT_SCRIPT") {
      const resultText = [
        `=== BORRADOR GENERADO POR MOCK STUDIO (${input.model}) ===`,
        `Seed: ${seed} | Latencia: ${elapsedMs}ms`,
        "",
        "PROPUESTA DE ESCENA Y DIÁLOGO:",
        `[CONTEXTO RECIBIDO] ${input.prompt.slice(0, 260)}`,
        "",
        "INT. SET PRINCIPAL - CONTINUO",
        "- Plano general de establecimiento (35mm): iluminación cálida de estudio, movimiento sutil de cámara.",
        "- Acción: El personaje principal ajusta su postura y mira directamente a lente con expresión decidida.",
        '- Diálogo sugerido: "¡Atención audiencia! Confirmamos los últimos reportes en vivo desde el estudio central."',
        "- Cierre: Corte rápido a plano medio (50mm) listo para transición a la siguiente escena.",
      ].join("\n");

      return {
        resultText,
        costSource: "ESTIMATE",
        costCurrency: "USD",
        providerMetadata: {
          simulated: true,
          seed,
          latency_ms: elapsedMs,
          prompt_tokens: Math.ceil(input.prompt.length / 4),
          completion_tokens: Math.ceil(resultText.length / 4),
          result_text: resultText,
          content_type: "text/plain",
        },
      };
    }

    if (input.taskType === "IMAGE_CONCEPT") {
      const pngBytes = generateConceptPng(seed, 320, 180);
      return {
        generatedBinary: {
          data: pngBytes,
          contentType: "image/png",
          extension: "png",
        },
        costSource: "ESTIMATE",
        costCurrency: "USD",
        providerMetadata: {
          simulated: true,
          seed,
          latency_ms: elapsedMs,
          resolution: "320x180",
          aspect_ratio: "16:9",
          content_type: "image/png",
        },
      };
    }

    if (input.taskType === "VOICE_AUDIO") {
      const wavBytes = generateStudioWav(seed, 2.0);
      return {
        generatedBinary: {
          data: wavBytes,
          contentType: "audio/wav",
          extension: "wav",
        },
        costSource: "ESTIMATE",
        costCurrency: "USD",
        providerMetadata: {
          simulated: true,
          seed,
          latency_ms: elapsedMs,
          duration_sec: 2.0,
          sample_rate: 22050,
          content_type: "audio/wav",
        },
      };
    }

    // VIDEO_CLIP
    const svgBytes = generateAnimatedVideoStoryboardSvg(input.prompt, seed);
    return {
      generatedBinary: {
        data: svgBytes,
        contentType: "image/svg+xml",
        extension: "svg",
      },
      costSource: "ESTIMATE",
      costCurrency: "USD",
      providerMetadata: {
        simulated: true,
        seed,
        latency_ms: elapsedMs,
        duration_sec: 4.5,
        resolution: "640x360",
        fps: 24,
        content_type: "image/svg+xml",
      },
    };
  }
}
