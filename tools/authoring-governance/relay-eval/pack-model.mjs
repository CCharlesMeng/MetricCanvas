import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './installed.mjs';

// The host owns authorization, request auditing, budget and transport. No endpoint or secrets on disk.
export async function runPackModel(pack, task, transport, limit = 6) {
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
      model: 'deepseek-v4-flash',
      temperature: 0,
      thinking: { type: 'disabled' },
      max_tokens: 4096,
      messages: structuredClone(messages),
    });
    if (!reply.usage?.total_tokens) {
      throw new Error('MISSING_USAGE');
    }
    tokens += reply.usage.total_tokens;
    const content = reply.choices[0].message.content;
    const action = JSON.parse(content);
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
    if (
      ![
        'content.read',
        'page.validate',
        'page.lint',
        'page.bind',
        'dataSource.build',
        'page.scaffold',
        'table.scaffold',
      ].includes(action.operation)
    ) {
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
