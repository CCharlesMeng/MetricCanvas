import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './installed.mjs';

/**
 * 混合推理模型（如 deepseek-v4-flash）会把 reasoning_tokens 计入 max_tokens。
 * 4096 / 8192 会在整页 Dashboard JSON 工具调用中途触发 finish_reason=length 截断；
 * 默认放宽到 32768，同时显式拦截截断状态，避免误判为模型 JSON 解析失败。
 */
export const DEFAULT_PACK_MODEL_MAX_TOKENS = 32768;

/** DeepSeek 官方 deepseek-flash（原 deepseek-v4-flash 档位）峰谷单价（人民币 / 百万 tokens）。 */
export const DEEPSEEK_FLASH_PRICING_CNY_PER_1M = Object.freeze({
  peak: Object.freeze({ cacheHit: 0.04, cacheMiss: 2.0, output: 8.0 }),
  'off-peak': Object.freeze({ cacheHit: 0.02, cacheMiss: 1.0, output: 4.0 }),
});

const PEAK_WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

/** 判断指定时刻（北京时间 Asia/Shanghai）是否处于 DeepSeek 高峰 2× 计费时段（工作日 09:00–12:00 / 14:00–18:00）。 */
export function isDeepSeekPeakHour(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const hour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10) % 24;
  return PEAK_WEEKDAYS.has(weekday) && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
}

function emptyUsage() {
  return {
    promptTokens: 0,
    promptCacheHitTokens: 0,
    promptCacheMissTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };
}

function accumulateUsage(acc, raw) {
  const prompt = Number(raw?.prompt_tokens ?? 0);
  const hit = Number(raw?.prompt_cache_hit_tokens ?? 0);
  const miss =
    raw?.prompt_cache_miss_tokens !== undefined
      ? Number(raw.prompt_cache_miss_tokens)
      : Math.max(0, prompt - hit);
  const completion = Number(raw?.completion_tokens ?? 0);
  const reasoning = Number(raw?.completion_tokens_details?.reasoning_tokens ?? 0);
  const total = Number(raw?.total_tokens ?? prompt + completion);
  acc.promptTokens += prompt;
  acc.promptCacheHitTokens += hit;
  acc.promptCacheMissTokens += miss;
  acc.completionTokens += completion;
  acc.reasoningTokens += reasoning;
  acc.totalTokens += total;
}

function computeTierCostCny(usage, tier) {
  const rate = DEEPSEEK_FLASH_PRICING_CNY_PER_1M[tier];
  const cacheHit = (usage.promptCacheHitTokens / 1e6) * rate.cacheHit;
  const cacheMiss = (usage.promptCacheMissTokens / 1e6) * rate.cacheMiss;
  const output = (usage.completionTokens / 1e6) * rate.output;
  return {
    cacheHit: Number(cacheHit.toFixed(4)),
    cacheMiss: Number(cacheMiss.toFixed(4)),
    output: Number(output.toFixed(4)),
    total: Number((cacheHit + cacheMiss + output).toFixed(4)),
  };
}

export function estimateDeepSeekFlashCost(usage, now = new Date()) {
  const pricingTier = isDeepSeekPeakHour(now) ? 'peak' : 'off-peak';
  const active = computeTierCostCny(usage, pricingTier);
  const offPeak = computeTierCostCny(usage, 'off-peak');
  const peak = computeTierCostCny(usage, 'peak');
  const cacheHitRatePct =
    usage.promptTokens > 0
      ? Number(((usage.promptCacheHitTokens / usage.promptTokens) * 100).toFixed(1))
      : 0;
  return {
    pricingTier,
    costCny: Number(active.total.toFixed(2)),
    exactCostCny: active.total,
    offPeakCostCny: Number(offPeak.total.toFixed(2)),
    peakCostCny: Number(peak.total.toFixed(2)),
    cacheHitRatePct,
    breakdownCny: {
      cacheHit: active.cacheHit,
      cacheMiss: active.cacheMiss,
      output: active.output,
    },
  };
}

const ALLOWED_OPERATIONS = new Set([
  'content.read',
  'page.validate',
  'page.lint',
  'page.bind',
  'page.dry-run',
  'page.scan',
  'page.patch',
  'dataSource.build',
  'page.scaffold',
  'table.scaffold',
]);

function parseModelChoice(choice, reply, base, turn, tokens, maxTokens) {
  const finishReason = choice?.finish_reason ?? null;
  if (finishReason === 'length') {
    return {
      blocked: {
        ...base,
        model: reply.model,
        turn,
        tokens,
        finishReason,
        completionTokens: reply.usage.completion_tokens,
        reasoningTokens: reply.usage.completion_tokens_details?.reasoning_tokens,
        maxTokens,
        status: 'blocked',
        reason: 'OUTPUT_TRUNCATED_MAX_TOKENS',
      },
    };
  }
  const content = choice?.message?.content;
  try {
    return { content, action: JSON.parse(content) };
  } catch (error) {
    return {
      blocked: {
        ...base,
        model: reply.model,
        turn,
        tokens,
        finishReason,
        status: 'blocked',
        reason: 'INVALID_MODEL_JSON',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

// The host owns authorization, request auditing, budget and transport. No endpoint or secrets on disk.
export async function runPackModel(pack, task, transport, limit = 6, options = {}) {
  const { root, releaseId, sha256 } = pack.identity.profiles.dashboard;
  const reads = [];
  const guides = ['mc-content.md', 'mc-tools.md'].map((name) => {
    const text = readFileSync(join(root, name), 'utf8');
    reads.push({ name, sha256: digest(text) });
    return text;
  });
  const result = {
    releaseId,
    sha256,
    root,
    reads,
    caseId: task.id,
  };
  if (!transport) {
    return { ...result, status: 'blocked', reason: 'MODEL_TRANSPORT_UNAVAILABLE' };
  }
  const model = options.model ?? 'deepseek-v4-flash';
  const maxTokens = options.maxTokens ?? DEFAULT_PACK_MODEL_MAX_TOKENS;
  const thinking = options.thinking ?? { type: 'disabled' };
  const now = options.now ?? new Date();
  const messages = [
    {
      role: 'system',
      content: `${guides.join('\n')}\nReply with JSON {operation,input} or {document}. No save or publish.`,
    },
    {
      role: 'user',
      content: JSON.stringify({
        prompt: task.userPrompt,
        context: task.dqeContext,
        seed: task.mode === 'edit' ? task.seedPage : undefined,
      }),
    },
  ];
  const usage = emptyUsage();
  for (let turn = 1; turn <= limit; turn++) {
    const reply = await transport({
      model,
      temperature: 0,
      thinking,
      max_tokens: maxTokens,
      messages: structuredClone(messages),
    });
    if (!reply.usage?.total_tokens) {
      throw new Error('MISSING_USAGE');
    }
    accumulateUsage(usage, reply.usage);
    const parsed = parseModelChoice(
      reply.choices?.[0],
      reply,
      result,
      turn,
      usage.totalTokens,
      maxTokens,
    );
    if (parsed.blocked) {
      return { ...parsed.blocked, usage, cost: estimateDeepSeekFlashCost(usage, now) };
    }
    const { content, action } = parsed;
    if (action.document) {
      const validation = pack.invoke('page.validate', { document: action.document });
      return {
        ...result,
        model: reply.model,
        turn,
        tokens: usage.totalTokens,
        usage,
        cost: estimateDeepSeekFlashCost(usage, now),
        document: action.document,
        validation,
        status: 'delivered',
      };
    }
    if (!ALLOWED_OPERATIONS.has(action.operation)) {
      throw new Error('UNSUPPORTED_OPERATION');
    }
    const response = pack.invoke(action.operation, action.input);
    const payload = JSON.stringify(response);
    reads.push({
      name: action.operation,
      topic: action.input?.topic,
      key: action.input?.key,
      sha256: digest(payload),
      status: response.status,
    });
    messages.push({ role: 'assistant', content }, { role: 'user', content: payload });
  }
  return {
    ...result,
    tokens: usage.totalTokens,
    usage,
    cost: estimateDeepSeekFlashCost(usage, now),
    status: 'blocked',
    reason: 'TURN_BUDGET',
  };
}
