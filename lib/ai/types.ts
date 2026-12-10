import type { GenerationTaskType } from "@/types/database";

export interface AIExecutionInput {
  taskId: string;
  attempt: number;
  timeoutSec: number;
  signal: AbortSignal;
  workspaceId: string;
  taskType: GenerationTaskType;
  model: string;
  prompt: string;
  parameters?: Record<string, unknown>;
}

export interface AICostEstimate {
  amount: number;
  currency: string;
  breakdown?: string;
}

export interface AIGeneratedBinary {
  data: Uint8Array;
  contentType: string;
  extension: string;
}

export interface AIExecutionOutput {
  resultUri?: string;
  resultText?: string;
  generatedBinary?: AIGeneratedBinary;
  actualCostAmount?: number;
  costSource: "PROVIDER" | "CALCULATED" | "ESTIMATE";
  units?: number | Record<string, number>;
  costCurrency?: string;
  providerMetadata: Record<string, unknown>;
}

/**
 * Contrato normalizado de adaptadores sustituibles de IA (FR-015).
 * Nunca debe exponerse en código cliente ni filtrar claves de API (NFR-002).
 */
export interface AIProviderAdapter {
  readonly provider: string;
  readonly label: string;
  readonly supportedTaskTypes: readonly GenerationTaskType[];
  isConfigured(): boolean;
  estimateCost(input: {
    taskType: GenerationTaskType;
    model: string;
    prompt: string;
    parameters?: Record<string, unknown>;
  }): Promise<AICostEstimate>;
  execute(input: AIExecutionInput): Promise<AIExecutionOutput>;
}

export class AIProviderError extends Error {
  constructor(readonly code: string, readonly retryable: boolean, message: string) {
    super(message);
    this.name = "AIProviderError";
  }

  static fromHttp(status: number) {
    if (status === 408) return new AIProviderError("TIMEOUT", true, "El proveedor agotó su tiempo de espera.");
    return new AIProviderError(
      "HTTP_" + status,
      status === 429 || status >= 500,
      "El proveedor devolvió HTTP " + status + ".",
    );
  }
}

export function adapterSignal(input: AIExecutionInput) {
  return AbortSignal.any([input.signal, AbortSignal.timeout(input.timeoutSec * 1000)]);
}
