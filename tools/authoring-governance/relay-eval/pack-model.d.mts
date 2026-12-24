export const DEFAULT_PACK_MODEL_MAX_TOKENS: number;

export interface PackModelOptions {
  model?: string;
  maxTokens?: number;
  thinking?: { type: 'enabled' | 'disabled' };
}

export interface PackModelResult {
  releaseId: string;
  sha256: string;
  root: string;
  reads: Array<Record<string, unknown>>;
  caseId: string;
  status: 'delivered' | 'blocked';
  reason?: string;
  model?: string;
  turn?: number;
  tokens?: number;
  finishReason?: string | null;
  completionTokens?: number;
  reasoningTokens?: number;
  maxTokens?: number;
  detail?: string;
  document?: unknown;
  validation?: unknown;
}

export function runPackModel(
  pack: {
    identity: { profiles: { dashboard: { root: string; releaseId: string; sha256: string } } };
    invoke: (operation: string, input: unknown) => Record<string, unknown>;
  },
  task: { id: string; userPrompt: string; dqeContext?: unknown; mode?: string; seedPage?: unknown },
  transport?: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  limit?: number,
  options?: PackModelOptions,
): Promise<PackModelResult>;
