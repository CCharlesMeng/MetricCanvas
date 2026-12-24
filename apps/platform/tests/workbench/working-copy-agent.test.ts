import { type Mock, expect, it, vi } from 'vitest';
import { canonicalizeJson, type PageDocument } from '@metriccanvas/page';
import type { SourceInspection } from '@metriccanvas/engine';
import { readFileSync } from 'node:fs';
import {
  captureBody,
  complete,
  createRepairPlan,
  type RepairContext,
} from '../../src/lib/workbench/ai-bridge/repair-turn';
import { concise, issueOf, repairTargets } from '../../src/lib/workbench/ai-bridge/repair-evidence';
import type { DialogueAgentPort, DialoguePageRequest } from '../../src/lib/integration/contract';
import { createWorkingCopyAgent } from '../../src/lib/workbench/ai-bridge/working-copy-agent';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
} from '../../src/lib/workbench/session/authoring-coordinator';
import {
  type CanvasAuthoringDraft,
  createCanvasAuthoringDraft,
} from '../../src/lib/workbench/editing/document-edit';
import type { PageRevision } from '../../src/lib/page-assets/contract';
import { requireFixtureValue } from '../support/require-fixture-value';

const document: PageDocument = {
  schemaVersion: '6.5',
  id: 'p',
  layout: 'dashboard',
  dataSources: {},
  sections: [
    {
      id: 's',
      components: [
        {
          id: 't',
          type: 'text',
          layout: { span: 12 },
          props: { title: '服务端旧标题', body: '内容' },
        },
      ],
    },
  ],
};
interface AgentFixture {
  revision: PageRevision;
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
  getLatest: Mock<() => Promise<PageRevision>>;
  saveRevision: Mock<() => Promise<PageRevision>>;
  identity: { actorId: string; workspaceId: string };
}

function fixture(): AgentFixture {
  const revision: PageRevision = {
    pageId: 'p',
    resourceId: 'r',
    revisionId: 'v1',
    revisionNumber: 1,
    isDraft: true,
    document,
  };
  const getLatest = vi.fn(async (): Promise<PageRevision> => revision);
  const saveRevision = vi.fn(async (): Promise<PageRevision> => revision);
  const identity = { actorId: 'a', workspaceId: 'w' };
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    identity: (): { actorId: string; workspaceId: string } => identity,
    port: {
      capabilities: confirmedPageAssetCapabilities,
      getLatest,
      getRevision: getLatest,
      saveRevision,
    },
  });
  return {
    revision,
    coordinator,
    getLatest,
    saveRevision,
    identity,
  };
}
function edited(title: string): CanvasAuthoringDraft {
  const next = structuredClone(document);
  next.sections[0].components[0].props.title = title;
  const parsed = createCanvasAuthoringDraft({ ...next });
  if (!parsed.ok) {
    throw Error(parsed.message);
  }
  return parsed.draft;
}

it('sends the flushed unsaved frontend document without saving or reading a remote latest revision', async (): Promise<void> => {
  const f = fixture();
  await f.coordinator.load('p');
  let finish!: (value: { requestId: string; status: 'completed' }) => void;
  let captured: DialoguePageRequest | undefined;
  const send = vi.fn(
    (request: DialoguePageRequest): Promise<{ requestId: string; status: 'completed' }> => {
      captured = request;
      return new Promise<{ requestId: string; status: 'completed' }>(
        (
          resolve,
        ): ((
          value:
            | { requestId: string; status: 'completed' }
            | PromiseLike<{ requestId: string; status: 'completed' }>,
        ) => void) => (finish = resolve),
      );
    },
  );
  const port: DialogueAgentPort = { openSession: vi.fn(), send };
  const agent = createWorkingCopyAgent({
    coordinator: f.coordinator,
    port,
    sessionId: 's1',
    flushInput: (): void => {
      f.coordinator.replaceDraft(edited('输入框中的最后修改'));
    },
    readPage: f.getLatest,
  });
  const pending = agent.start('补充分析');
  await vi.waitFor((): void => expect(send).toHaveBeenCalledTimes(1));
  expect(captured?.input.documentJson).toContain('输入框中的最后修改');
  expect(captured?.input.persistedRef?.revisionId).toBe('v1');
  expect(captured?.input.documentSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(f.getLatest).toHaveBeenCalledTimes(1);
  expect(f.saveRevision).not.toHaveBeenCalled();
  expect(f.coordinator.replaceDraft(edited('执行中不允许修改'))).toBe(false);
  await agent.start('重复点击');
  expect(send).toHaveBeenCalledTimes(1);
  await agent.applyPreview(edited('现有组件更新的内容').pageDocument);
  finish({
    requestId: requireFixtureValue(captured, '已捕获的对话请求').requestId,
    status: 'completed',
  });
  await pending;
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  expect(JSON.stringify(f.coordinator.snapshot().draft)).toContain('现有组件更新的内容');
  expect(f.saveRevision).not.toHaveBeenCalled();
  agent.dispose();
  f.coordinator.dispose();
});

it('keeps the manual working copy after a failed Agent turn and rejects late component updates', async (): Promise<void> => {
  const f = fixture();
  await f.coordinator.load('p');
  f.coordinator.replaceDraft(edited('未保存的本地内容'));
  const port: DialogueAgentPort = {
    openSession: vi.fn(),
    send: async (request): Promise<{ requestId: string; status: 'failed' }> => ({
      requestId: request.requestId,
      status: 'failed',
    }),
  };
  const agent = createWorkingCopyAgent({
    coordinator: f.coordinator,
    port,
    sessionId: 's',
    flushInput: (): void => {},
    readPage: f.getLatest,
  });
  await agent.start('调整');
  expect(agent.snapshot().phase).toBe('failed');
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  expect(JSON.stringify(f.coordinator.snapshot().draft)).toContain('未保存的本地内容');
  await expect(agent.applyPreview(document)).rejects.toThrow('不属于');
  agent.dispose();
  f.coordinator.dispose();
});

it('allows an empty new session to receive its first page through the existing pageId notification', async (): Promise<void> => {
  const f = fixture();
  let agent: ReturnType<typeof createWorkingCopyAgent>;
  const port: DialogueAgentPort = {
    openSession: vi.fn(),
    send: async (request): Promise<{ requestId: string; status: 'completed' }> => {
      expect(request.input.documentJson).toBeNull();
      await agent.applyPage('p');
      return { requestId: request.requestId, status: 'completed' };
    },
  };
  agent = createWorkingCopyAgent({
    coordinator: f.coordinator,
    port,
    sessionId: 'new-session',
    flushInput: (): void => {},
    readPage: f.getLatest,
  });
  await agent.start('创建页面', 'create');
  expect(f.coordinator.snapshot().ref?.pageId).toBe('p');
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  agent.dispose();
  f.coordinator.dispose();
});

it.each(['unknown', 'mismatch', 'network'] as const)(
  'keeps the lock and never resends an uncertain %s turn',
  async (kind): Promise<void> => {
    const f = fixture();
    await f.coordinator.load('p');
    f.coordinator.replaceDraft(edited('需要保护的内容'));
    const send = vi.fn(
      async (
        request: DialoguePageRequest,
      ): Promise<{ requestId: string; status: 'unknown' | 'completed' }> => {
        if (kind === 'network') {
          throw Error('网络断开');
        }
        return {
          requestId: kind === 'mismatch' ? 'other' : request.requestId,
          status: kind === 'unknown' ? ('unknown' as const) : ('completed' as const),
        };
      },
    );
    const agent = createWorkingCopyAgent({
      coordinator: f.coordinator,
      port: { openSession: vi.fn(), send },
      sessionId: 's',
      flushInput: (): void => {},
      readPage: f.getLatest,
    });
    await agent.start('调整');
    await agent.start('不能重发');
    expect(agent.snapshot().phase).toBe('unknown');
    expect(send).toHaveBeenCalledTimes(1);
    expect(f.coordinator.snapshot().languageLocked).toBe(true);
    expect(JSON.stringify(f.coordinator.snapshot().draft)).toContain('需要保护的内容');
    agent.dispose();
    expect(f.coordinator.snapshot().languageLocked).toBe(false);
    f.coordinator.dispose();
  },
);

it('aborts on disposal and rejects the stale component and send receipts', async (): Promise<void> => {
  const f = fixture();
  await f.coordinator.load('p');
  let finish!: (value: { requestId: string; status: 'completed' }) => void;
  let captured: DialoguePageRequest | undefined;
  let cancel: AbortSignal | undefined;
  const send = vi.fn(
    (
      request: DialoguePageRequest,
      signal: AbortSignal,
    ): Promise<{ requestId: string; status: 'completed' }> => {
      captured = request;
      cancel = signal;
      return new Promise<{ requestId: string; status: 'completed' }>(
        (
          resolve,
        ): ((
          value:
            | { requestId: string; status: 'completed' }
            | PromiseLike<{ requestId: string; status: 'completed' }>,
        ) => void) => (finish = resolve),
      );
    },
  );
  const agent = createWorkingCopyAgent({
    coordinator: f.coordinator,
    port: { openSession: vi.fn(), send },
    sessionId: 's',
    flushInput: (): void => {},
    readPage: f.getLatest,
  });
  const pending = agent.start('调整');
  await vi.waitFor((): void => expect(send).toHaveBeenCalledOnce());
  agent.dispose();
  expect(cancel?.aborted).toBe(true);
  await expect(agent.applyPage('p')).rejects.toThrow('不属于');
  finish({
    requestId: requireFixtureValue(captured, '已捕获的对话请求').requestId,
    status: 'completed',
  });
  await pending;
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  expect(f.getLatest).toHaveBeenCalledTimes(1);
  f.coordinator.dispose();
});

it('waits for title confirmation before freezing or sending the page', async (): Promise<void> => {
  const f = fixture();
  await f.coordinator.load('p');
  const send = vi.fn();
  const agent = createWorkingCopyAgent({
    coordinator: f.coordinator,
    port: { openSession: vi.fn(), send },
    sessionId: 's',
    beforeStart: async (): Promise<never> => {
      throw Error('标题保存失败');
    },
    flushInput: (): void => {},
    readPage: f.getLatest,
  });
  await agent.start('发布', 'publish');
  expect(send).not.toHaveBeenCalled();
  expect(agent.snapshot().phase).toBe('failed');
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  agent.dispose();
  f.coordinator.dispose();
});

it('stops applying a receipt after dispose and preserves the original page', async (): Promise<void> => {
  const f = fixture();
  await f.coordinator.load('p');
  const port: DialogueAgentPort = {
    openSession: vi.fn(),
    send: async (request): Promise<{ requestId: string; status: 'completed' }> => {
      f.coordinator.dispose();
      return { requestId: request.requestId, status: 'completed' };
    },
  };
  const agent = createWorkingCopyAgent({
    coordinator: f.coordinator,
    port,
    sessionId: 's',
    flushInput: (): void => {},
    readPage: f.getLatest,
  });
  await agent.start('调整');
  expect(agent.snapshot().phase).toBe('failed');
  expect(JSON.stringify(f.coordinator.snapshot().draft)).toContain('服务端旧标题');
  agent.dispose();
  f.coordinator.dispose();
});

const chart = JSON.parse(
  readFileSync(new URL('./fixtures/document-edit.json', import.meta.url), 'utf8'),
) as PageDocument;

function repairFixture(): {
  ctx: RepairContext;
  token: object;
  source: SourceInspection;
  chosen: Map<string, object>;
  f: AgentFixture;
} {
  const f = fixture();
  const page = structuredClone(chart);
  page.id = 'p';
  for (const entry of Object.values(page.dataSources)) {
    if (entry.source.type === 'query') {
      delete entry.source.initial;
    }
  }
  const id = 'region-tokens';
  const token = {};
  const issue = { dataSourceId: id, code: 'DQE_FIELD_MAPPING_ERROR', message: 'private' } as const;
  const source: SourceInspection = {
    id,
    status: 'error',
    origin: 'dqe',
    warnings: [],
    dependencies: [],
    error: issue,
    fact: {
      sourceIds: [id],
      startedAt: 1,
      origin: 'dqe',
      errorCode: issue.code,
      stage: 'mapping',
      dispatch: 'responded',
      fieldId: 'region',
      httpStatus: 200,
      shape: {
        resultIndex: 0,
        rows: 1,
        checked: 1,
        kind: 'array',
        invalidRows: 0,
        extra: 1,
        omitted: 0,
        columns: [],
      },
    },
  };
  f.revision.document = page;
  const ctx: RepairContext = {
    document: page,
    sessionId: 'session',
    port: {
      supportsDataRepair: true,
      repairEvidence: 'authorized-body',
      allowRepairBody: () => true,
      maxChatRequestBytes: 100000,
      openSession: vi.fn(),
      send: vi.fn(),
    },
    reader: {
      read: () => ({
        pageId: 'p',
        components: [],
        sources: [source],
        history: [],
        fieldLabels: {},
        dropped: 0,
      }),
      currentIssues: () => [issue],
      issueToken: () => token,
      subscribe: () => (): void => {},
    },
  };
  return { ctx, f, source, token, chosen: new Map([[id, token]]) };
}

it('keeps pre-transport failures distinct from missing network observations', (): void => {
  const { ctx, source } = repairFixture();
  const fact = requireFixtureValue(source.fact, 'query');
  const issue = { dataSourceId: source.id, code: 'DQE_CONFIG_ERROR', message: 'private' } as const;
  const target = { token: {}, issue, consumers: 1 };
  expect(issueOf(target, 5).evidence?.dispatch).toBe('unknown');
  const local = issueOf(
    {
      ...target,
      fact: { ...fact, stage: 'encode', dispatch: 'not_sent', path: 'filter.time.start' },
    },
    5,
  );
  expect(local.evidence).toMatchObject({
    stage: 'encode',
    dispatch: 'not_sent',
    request: { state: 'not_built' },
    response: { state: 'not_received' },
  });
  expect(JSON.stringify(local)).not.toMatch(/private|httpStatus/);
  fact.upstreamCode = 'NO_PERMISSION';
  expect(repairTargets(ctx.reader, 'p').size).toBe(0);
});

it('rejects stale selections, disabled full disclosure, injected credentials and oversize messages before sending', (): void => {
  const { ctx, token, chosen, source } = repairFixture();
  const request: DialoguePageRequest = {
    requestId: 'request',
    sessionId: 'session',
    intent: 'adjust',
    question: 'test',
    input: {
      pageId: 'p',
      documentJson: canonicalizeJson(ctx.document),
      documentSha256: null,
      persistedRef: null,
    },
  };
  const target = requireFixtureValue(
    repairTargets(ctx.reader, 'p').get(source.id),
    'current failure',
  );
  captureBody(token, '{"dsl_list":[{}]}', { results: [{ authorization: 'private' }] }, 5000);
  expect(() => complete(ctx, target)).toThrow(/不可用/);
  captureBody(
    token,
    '{"dsl_list":[{}]}',
    { results: [{ code: 'SUCCESS', data: [{ amount: 50 }] }] },
    5000,
  );
  const full = createRepairPlan(ctx, () => ctx, chosen, JSON.stringify([complete(ctx, target)]));
  const normal = createRepairPlan(ctx, () => ctx, chosen);
  expect(full.build(request, ctx.port)[0].evidence?.response.state).toBe('complete');
  expect(normal.build(request, ctx.port)[0].evidence?.response.state).toBe('partial');
  Object.assign(ctx.port, { allowRepairBody: () => false });
  expect(() => full.build(request, ctx.port)).toThrow(/未获授权/);
  Object.assign(ctx.port, { maxChatRequestBytes: 32 });
  expect(() => normal.build(request, ctx.port)).toThrow(/大小限制/);
  expect(() =>
    concise([{ ...target, issue: { ...target.issue, dataSourceId: '多'.repeat(6000) } }], true),
  ).toThrow(/16 KiB/);
  ctx.reader.issueToken = () => ({});
  expect(() => normal.build(request, ctx.port)).toThrow(/变化/);
  expect(ctx.port.send).not.toHaveBeenCalled();
});

it.each(['mapping', 'title', 'other', 'expired'] as const)(
  'limits repair replies to current selected query mappings (%s)',
  async (mode) => {
    const { ctx, f, chosen } = repairFixture();
    await f.coordinator.load('p');
    ctx.document = requireFixtureValue(f.coordinator.snapshot().draft, 'draft')
      .pageDocument as unknown as PageDocument;
    const candidate = structuredClone(ctx.document);
    const id = mode === 'other' ? 'monthly-tokens' : 'region-tokens';
    const entry = candidate.dataSources[id] as unknown as {
      fields: { tokens: { queryField: string } };
      source: { query: { body: { dsl_list: Array<{ output_metrics: string[] }> } } };
    };
    entry.fields.tokens.queryField = '新字段';
    entry.source.query.body.dsl_list[0].output_metrics = ['新字段'];
    if (mode === 'title') {
      candidate.sections[0].components[0].props.title = '越界';
    }
    const send = vi.fn(async (request: DialoguePageRequest) => {
      if (mode === 'expired') {
        ctx.reader.issueToken = () => ({});
      }
      return {
        requestId: request.requestId,
        status: 'completed' as const,
        repairPreviewJson: JSON.stringify(candidate),
      };
    });
    ctx.port.send = send;
    const agent = createWorkingCopyAgent({
      coordinator: f.coordinator,
      port: ctx.port,
      sessionId: ctx.sessionId,
      flushInput: () => {},
      readPage: f.getLatest,
    });
    await agent.startDataRepair(createRepairPlan(ctx, () => ctx, chosen));
    expect(send, agent.snapshot().message).toHaveBeenCalledTimes(1);
    expect(agent.snapshot().phase, agent.snapshot().message).toBe(
      mode === 'mapping' ? 'completed' : 'failed',
    );
    expect(JSON.stringify(f.coordinator.snapshot().draft).includes('新字段')).toBe(
      mode === 'mapping',
    );
    expect(f.saveRevision).not.toHaveBeenCalled();
    await agent.start('普通对话');
    expect(send.mock.calls[1][0]).not.toHaveProperty('dataErrors');
  },
);
