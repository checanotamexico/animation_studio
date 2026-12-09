import { GoogleGeminiAdapter } from "@/lib/ai/adapters/google-gemini";
import { MockStudioAdapter } from "@/lib/ai/adapters/mock-studio";
import {
  AI_PROVIDER_CATALOG,
  type ProviderAvailabilityInfo,
} from "@/lib/ai/providers";
import type { AIProviderAdapter } from "@/lib/ai/types";

const ADAPTER_INSTANCES: Record<string, AIProviderAdapter> = {
  "mock-studio": new MockStudioAdapter(),
  "google-gemini": new GoogleGeminiAdapter(),
};

export function getAIAdapter(provider: string): AIProviderAdapter {
  const adapter = ADAPTER_INSTANCES[provider];
  if (!adapter) {
    throw new Error(`Proveedor de IA no soportado: "${provider}".`);
  }
  return adapter;
}

/**
 * Devuelve el catálogo de proveedores con su estado de configuración
 * evaluado exclusivamente en servidor (sin exponer jamás las API keys).
 */
export function getServerProviderAvailability(): ProviderAvailabilityInfo[] {
  return AI_PROVIDER_CATALOG.map((entry) => {
    const adapter = ADAPTER_INSTANCES[entry.provider];
    return {
      ...entry,
      configured: adapter ? adapter.isConfigured() : false,
    };
  });
}
