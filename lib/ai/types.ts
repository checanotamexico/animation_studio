import type { GenerationTaskType } from "@/types/database";

export interface AIExecutionInput {
  taskId: string;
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
  costAmount: number;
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
