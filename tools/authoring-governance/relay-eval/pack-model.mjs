import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './installed.mjs';

/**
 * 混合推理模型（如 deepseek-v4-flash）会把 reasoning_tokens 计入 max_tokens。
 * 4096 / 8192 会在整页 Dashboard JSON 工具调用中途触发 finish_reason=length 截断；
 * 默认放宽到 32768，同时显式拦截截断状态，避免误判为模型 JSON 解析失败。
 */
export const DEFAULT_PACK_MODEL_MAX_TOKENS = 32768;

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
  let tokens = 0;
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
    tokens += reply.usage.total_tokens;
    const parsed = parseModelChoice(reply.choices?.[0], reply, result, turn, tokens, maxTokens);
    if (parsed.blocked) {
      return parsed.blocked;
    }
    const { content, action } = parsed;
    if (action.document) {
      const validation = pack.invoke('page.validate', { document: action.document });
      return {
        ...result,
        model: reply.model,
        turn,
        tokens,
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
  return { ...result, tokens, status: 'blocked', reason: 'TURN_BUDGET' };
}
