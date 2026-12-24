export const DEFAULT_PACK_MODEL_MAX_TOKENS: number;

export const DEEPSEEK_FLASH_PRICING_CNY_PER_1M: Readonly<{
  peak: Readonly<{ cacheHit: number; cacheMiss: number; output: number }>;
  'off-peak': Readonly<{ cacheHit: number; cacheMiss: number; output: number }>;
}>;

export interface PackModelUsage {
  promptTokens: number;
  promptCacheHitTokens: number;
  promptCacheMissTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export interface PackModelCost {
  pricingTier: 'peak' | 'off-peak';
  costCny: number;
  exactCostCny: number;
  offPeakCostCny: number;
  peakCostCny: number;
  cacheHitRatePct: number;
  breakdownCny: {
    cacheHit: number;
    cacheMiss: number;
    output: number;
  };
}

export function isDeepSeekPeakHour(now?: Date): boolean;
export function estimateDeepSeekFlashCost(usage: PackModelUsage, now?: Date): PackModelCost;

export interface PackModelOptions {
  model?: string;
  maxTokens?: number;
  thinking?: { type: 'enabled' | 'disabled' };
  now?: Date;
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
  usage?: PackModelUsage;
  cost?: PackModelCost;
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
