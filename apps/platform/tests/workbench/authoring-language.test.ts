import type { LanguageLease } from '../../src/lib/workbench/session/coordinator-leases';
import type { AuthoringTurnBinding } from '../../../../metriccanvas-authoring/contracts/authored/authoring-turn-contract';
import type { DraftRef } from '../../src/lib/workbench/session/coordinator-helpers';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createAuthoringLanguage,
  authoringDocumentHash,
  type LanguagePort,
  type LanguageResult,
  type LanguageContext,
} from '../../src/lib/workbench/ai-bridge/authoring-language';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
  type AuthoringPort,
} from '../../src/lib/workbench/session/authoring-coordinator';
import { DRAFT_SAVED_EVENT, type SavedDraft } from '../../src/lib/dialogue/port';
import type { PageRevision } from '../../src/lib/page-assets/contract';
import { requireFixtureValue } from '../support/require-fixture-value';
const document: PageRevision['document'] = {
  schemaVersion: '6.5',
  layout: 'report',
  id: 'p',
  dataSources: {},
  sections: [
    {
      id: 'main',
      components: [
        {
          id: 'text',
          type: 'text',
          layout: { span: 12 },
          props: { title: 'Original', body: 'Private body' },
        },
      ],
    },
  ],
};
const base = { pageId: 'p', revisionId: 'opaque-old', resourceId: 'resource' };
const flush = (): Promise<unknown> =>
  new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));
const cleanups: Array<() => void> = [];
afterEach((): void => cleanups.splice(0).forEach((f): void => f()));
interface LanguageFixture {
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
  language: ReturnType<typeof createAuthoringLanguage>;
  port: LanguagePort;
  authoringPort: AuthoringPort;
  target: EventTarget;
  deliveries: Map<string, { binding: LanguageContext; draft: SavedDraft }>;
  context: () => LanguageContext;
  deliver: (
    id?: string,
    suppliedBinding?: LanguageContext,
  ) => Promise<{
    status: 'saved';
    draftId: string;
    operations: Array<{ id: string; status: string }>;
  }>;
  resolve: (value: LanguageResult) => Promise<void>;
  identity: () => void;
}

async function setup(empty = false, manualSave = false): Promise<LanguageFixture> {
  let identity = { actorId: 'alice', workspaceId: 'work' };
  let serial = 0;
  const revision: PageRevision = {
    ...base,
    document,
    revisionNumber: 1,
    baseRevisionId: null,
    contentHash: '',
    createdAt: '',
    createdBy: '',
    dataContextVersion: null,
  };
  const authoringPort: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, latestRead: true },
    getLatest: async (): Promise<PageRevision> => revision,
    getRevision: async (): Promise<PageRevision> => revision,
    saveRevision: async (_pageId, command): Promise<PageRevision> => ({
      ...revision,
      document: command.document as PageRevision['document'],
    }),
  };
  const coordinator = createAuthoringCoordinator({
    port: authoringPort,
    identity: (): { actorId: string; workspaceId: string } => identity,
    manualSave,
  });
  if (!empty) {
    await coordinator.load('p');
  }
  const target = new EventTarget();
  const deliveries = new Map<string, { binding: LanguageContext; draft: SavedDraft }>();
  let context!: LanguageContext;
  let resolve!: (value: LanguageResult) => void;
  const port: LanguagePort = {
    prepare: vi.fn<NonNullable<LanguagePort['prepare']>>(
      async (request): Promise<AuthoringTurnBinding> => ({
        version: '1.0',
        contextRef: request.turnId,
        actorId: request.actorId,
        workspaceId: request.workspaceId,
        requestId: request.requestId,
        runId: request.runId,
        turnId: request.turnId,
        pageId: request.pageId ?? 'p',
        capabilityVersion: '1.0',
        status: 'active',
        mode: request.mode,
        access: request.access,
        baseRef: request.latest
          ? {
              pageId: request.latest.pageId,
              revisionId: request.latest.revisionId,
              resourceId: requireFixtureValue(request.latest.resourceId, '最新修订资源标识'),
            }
          : null,
        documentSha256: request.latest
          ? await authoringDocumentHash(request.latest.document)
          : null,
        selectedComponentId: request.selectedComponentId,
      }),
    ),
    run: vi.fn<LanguagePort['run']>(async (value): Promise<LanguageResult> => {
      context = value;
      return new Promise<LanguageResult>((done): void => {
        resolve = done;
      });
    }),
    lookup: vi.fn(
      async (): Promise<{ status: 'not-applied'; operations: never[] }> => ({
        status: 'not-applied' as const,
        operations: [],
      }),
    ),
    read: vi.fn<LanguagePort['read']>(
      async (id): Promise<{ binding: LanguageContext; draft: SavedDraft }> => {
        const result = deliveries.get(id);
        if (!result) {
          throw Error('FORBIDDEN');
        }
        return structuredClone(result);
      },
    ),
  };
  const language = createAuthoringLanguage({
    coordinator,
    port,
    target,
    identity: (): { actorId: string; workspaceId: string } => identity,
    id: (): string => `id-${++serial}`,
  });
  cleanups.push((): void => {
    language.dispose();
    coordinator.dispose();
  });
  const deliver = async (
    id = 'notification',
    suppliedBinding?: LanguageContext,
  ): Promise<{
    status: 'saved';
    draftId: string;
    operations: Array<{ id: string; status: string }>;
  }> => {
    await vi.waitFor((): void => expect(suppliedBinding ?? context).toBeDefined());
    const binding = suppliedBinding ?? context;
    const updated = structuredClone(document);
    updated.sections[0].components[0].props.title = 'Changed';
    deliveries.set(id, {
      binding: structuredClone(binding),
      draft: { draftId: id, ref: { ...base, revisionId: 'opaque-new' }, document: updated },
    });
    return {
      status: 'saved' as const,
      draftId: id,
      operations: [{ id: 'title', status: 'applied' }],
    };
  };
  return {
    coordinator,
    language,
    port,
    authoringPort,
    target,
    deliveries,
    context: (): LanguageContext => context,
    deliver,
    resolve: async (value: LanguageResult): Promise<void> => {
      await vi.waitFor((): void => expect(resolve).toBeTypeOf('function'));
      resolve(value);
    },
    identity: (): void => {
      identity = { actorId: 'bob', workspaceId: 'work' };
    },
  };
}
it('manual-save mode rejects dirty AI preparation without saving or starting a provider turn', async (): Promise<void> => {
  const f = await setup(false, true);
  const save = vi.spyOn(f.authoringPort, 'saveRevision');
  const edited = structuredClone(
    requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本'),
  );
  edited.pageDocument.meta = { title: 'Unsaved manual title' };
  expect(f.coordinator.replaceDraft(edited)).toBe(true);
  await f.language.start('change title');
  expect(f.language.snapshot()).toMatchObject({
    phase: 'failed',
    message: expect.stringContaining('人工修改尚未明确保存'),
  });
  expect(save).not.toHaveBeenCalled();
  expect(f.port.prepare).not.toHaveBeenCalled();
  expect(f.port.run).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot()).toMatchObject({
    dirty: true,
    languageLocked: false,
    draft: edited,
  });
});
it('manual-save mode accepts an AI saved receipt without a second frontend save', async (): Promise<void> => {
  const f = await setup(false, true);
  const save = vi.spyOn(f.authoringPort, 'saveRevision');
  const running = f.language.start('change title');
  await vi.waitFor((): void => expect(f.port.run).toHaveBeenCalledTimes(1));
  await f.resolve(await f.deliver());
  await running;
  await vi.waitFor((): void => expect(f.language.snapshot().phase).toBe('saved'));
  expect(save).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot()).toMatchObject({
    dirty: false,
    languageLocked: false,
    ref: { revisionId: 'opaque-new' },
  });
});
it('waits for synchronization, locks all manual writes, then accepts only exact saved content', async (): Promise<void> => {
  const f = await setup();
  const draft = requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本');
  const edit = structuredClone(draft);
  edit.pageDocument.meta = { description: 'edit' };
  f.coordinator.replaceDraft(edit);
  let completeSave!: () => void;
  const save = f.authoringPort.saveRevision;
  f.authoringPort.saveRevision = async (...args): Promise<PageRevision> => {
    await new Promise<void>(
      (resolve): ((value: void | PromiseLike<void>) => void) => (completeSave = resolve),
    );
    return save(...args);
  };
  const running = f.language.start('change title');
  await vi.waitFor((): void => expect(completeSave).toBeTypeOf('function'));
  expect(f.port.run).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot().languageLocked).toBe(true);
  completeSave();
  await vi.waitFor((): void => expect(f.port.run).toHaveBeenCalledTimes(1));
  expect(f.coordinator.snapshot().languageLocked).toBe(true);
  expect(f.coordinator.replaceDraft(draft)).toBe(false);
  expect(await f.coordinator.save()).toBeNull();
  await f.coordinator.load('different');
  expect(f.coordinator.snapshot().ref).toEqual(base);
  expect((): DraftRef => f.coordinator.requireSynchronizedRef()).toThrow();
  await f.resolve(await f.deliver());
  await running;
  await flush();
  expect(f.language.snapshot().phase).toBe('saved');
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  expect(
    requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本').pageDocument,
  ).toMatchObject({
    sections: [{ components: [{ props: { title: 'Changed' } }] }],
  });
});
it('creates no asset or local page until a legal first saved reference is verified', async (): Promise<void> => {
  const f = await setup(true);
  const run = f.language.start('create', { mode: 'new' });
  await flush();
  await vi.waitFor((): void => expect(f.context()).toBeDefined());
  expect(f.context().base).toBeNull();
  expect(f.coordinator.snapshot().draft).toBeNull();
  await f.resolve(await f.deliver());
  await run;
  await flush();
  expect(f.coordinator.snapshot().ref?.revisionId).toBe('opaque-new');
});
for (const status of ['text', 'waiting', 'failed'] as const) {
  it(`${status} preserves the old page and releases editing`, async (): Promise<void> => {
    const f = await setup();
    const before = f.coordinator.snapshot().draft;
    const run = f.language.start(status);
    await flush();
    await f.resolve({ status, operations: [] });
    await run;
    expect(f.coordinator.snapshot().draft).toEqual(before);
    expect(f.coordinator.snapshot().languageLocked).toBe(false);
  });
}
it('unknown queries the exact original operation without another run or manufactured success', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('lost ack');
  await vi.waitFor((): void => expect(f.context()).toBeDefined());
  const original = structuredClone(f.context());
  await f.resolve({ status: 'unknown', operations: [] });
  await run;
  expect(f.coordinator.snapshot().ref).toEqual(base);
  expect(f.coordinator.snapshot().languageLocked).toBe(true);
  f.port.lookup = vi.fn(
    async (): Promise<{
      status: 'saved';
      draftId: string;
      operations: Array<{ id: string; status: string }>;
    }> => await f.deliver(),
  );
  await f.language.lookup();
  await flush();
  expect(f.port.lookup).toHaveBeenCalledWith(original, expect.any(AbortSignal));
  expect(f.port.run).toHaveBeenCalledTimes(1);
  expect(f.language.snapshot().phase).toBe('saved');
});
it('cancelled saved operation is recovered for explicit viewing without replacing the old page', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('slow');
  await flush();
  const saved = await f.deliver();
  f.language.cancel();
  await f.resolve(saved);
  await run;
  await flush();
  expect(f.coordinator.snapshot().ref).toEqual(base);
  f.port.lookup = vi.fn(
    async (): Promise<{
      status: 'saved';
      draftId: string;
      operations: Array<{ id: string; status: string }>;
    }> => saved,
  );
  await f.language.lookup();
  expect(f.language.snapshot()).toMatchObject({
    phase: 'recovered',
    recovery: { revisionId: 'opaque-new' },
  });
  expect(f.coordinator.snapshot().ref).toEqual(base);
  expect(f.coordinator.snapshot().languageLocked).toBe(true);
});
it('rejects old first notification after cancel → authoritative not-applied → new round, without parsing opaque IDs', async (): Promise<void> => {
  const f = await setup();
  const oldRun = f.language.start('old');
  await flush();
  const old = await f.deliver('zzzz');
  f.language.cancel();
  await f.resolve({ status: 'unknown', operations: [] });
  await oldRun;
  await f.language.lookup();
  const originalPrepare = requireFixtureValue(f.port.prepare, '对话准备接口');
  f.port.prepare = vi.fn<NonNullable<LanguagePort['prepare']>>(
    async (request, signal): Promise<AuthoringTurnBinding> => {
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 15));
      return originalPrepare(request, signal);
    },
  );
  const newRun = f.language.start('new');
  await vi.waitFor((): void => expect(f.port.run).toHaveBeenCalledTimes(2));
  f.target.dispatchEvent(new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: old.draftId } }));
  await vi.waitFor((): void =>
    expect(f.language.snapshot().message).toContain('RESPONSE_MISMATCH'),
  );
  expect(f.coordinator.snapshot().ref).toEqual(base);
  await f.resolve(await f.deliver('aaaa'));
  await newRun;
  await flush();
  expect(f.language.snapshot().phase).toBe('saved');
});
it('stops accepting an in-flight exact read after dispose', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('edit');
  await flush();
  const saved = await f.deliver();
  let complete!: () => void;
  const originalRead = f.port.read;
  f.port.read = vi.fn<LanguagePort['read']>(
    async (id, signal): Promise<{ binding: LanguageContext; draft: SavedDraft }> => {
      await new Promise<void>(
        (resolve): ((value: void | PromiseLike<void>) => void) => (complete = resolve),
      );
      return originalRead(id, signal);
    },
  );
  await f.resolve(saved);
  await run;
  await flush();
  f.language.dispose();
  await vi.waitFor((): void => expect(complete).toBeTypeOf('function'));
  complete();
  await flush();
  expect(f.coordinator.snapshot().ref).toEqual(base);
  await f.language.lookup();
  expect(f.port.lookup).not.toHaveBeenCalled();
});
for (const mismatch of [
  'runId',
  'operationId',
  'actorId',
  'workspaceId',
  'base',
  'invalid-page',
  'resource',
] as const) {
  it(`rejects trusted-read ${mismatch} mismatch`, async (): Promise<void> => {
    const f = await setup();
    const run = f.language.start('edit');
    await flush();
    const result = await f.deliver();
    const delivery = requireFixtureValue(f.deliveries.get(result.draftId), '已交付的工作副本');
    if (mismatch === 'base') {
      delivery.binding.base = null;
    } else if (mismatch === 'invalid-page') {
      delivery.draft.document.schemaVersion = '99.0';
    } else if (mismatch === 'resource') {
      delivery.draft.ref.resourceId = 'wrong';
    } else {
      delivery.binding[mismatch] = 'wrong';
    }
    await f.resolve(result);
    await run;
    await flush();
    expect(f.coordinator.snapshot().ref).toEqual(base);
    expect(f.language.snapshot().phase).toBe('unknown');
  });
}
it('read failure keeps a partial-success summary truthful and retries only the read through original lookup', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('partial');
  await flush();
  await f.resolve({
    status: 'saved',
    draftId: 'later',
    operations: [
      { id: 'a', status: 'applied' },
      { id: 'b', status: 'failed' },
    ],
  });
  await run;
  await flush();
  expect(f.language.snapshot().operations.map((o): string => o.status)).toEqual([
    'applied',
    'failed',
  ]);
  expect(f.coordinator.snapshot().ref).toEqual(base);
  f.port.lookup = vi.fn(
    async (): Promise<{
      status: 'saved';
      draftId: string;
      operations: Array<{ id: string; status: string }>;
    }> => await f.deliver('later'),
  );
  await f.language.lookup();
  await flush();
  expect(f.language.snapshot().phase).toBe('saved');
});
it('pending/accepted duplicate notifications and disposed late reads never apply twice', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('edit');
  await flush();
  const saved = await f.deliver();
  await f.resolve(saved);
  await run;
  f.target.dispatchEvent(
    new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: saved.draftId } }),
  );
  await flush();
  expect(f.port.read).toHaveBeenCalledTimes(1);
  f.target.dispatchEvent(
    new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: saved.draftId } }),
  );
  await flush();
  expect(f.port.read).toHaveBeenCalledTimes(1);
});
it('an accepted program notification wins over a later run failure and permits a new round', async (): Promise<void> => {
  const f = await setup();
  let reject!: (error: Error) => void;
  let binding!: LanguageContext;
  f.port.run = vi.fn<LanguagePort['run']>(async (context): Promise<LanguageResult> => {
    binding = context;
    return new Promise<LanguageResult>((_resolve, fail): typeof reject => (reject = fail));
  });
  const run = f.language.start('async');
  await flush();
  await vi.waitFor((): void => expect(binding).toBeDefined());
  const saved = await f.deliver('early', binding);
  f.target.dispatchEvent(
    new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: saved.draftId } }),
  );
  await flush();
  expect(f.language.snapshot().phase).toBe('saved');
  reject(Error('late transport failure'));
  await run;
  expect(f.language.snapshot().phase).toBe('saved');
  f.port.run = vi.fn<LanguagePort['run']>(
    async (): Promise<{ status: 'text'; operations: never[] }> => ({
      status: 'text' as const,
      operations: [],
    }),
  );
  await f.language.start('next');
  expect(f.port.run).toHaveBeenCalledTimes(1);
});
it('unmount aborts an unsettled exact read and keeps the old page', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('edit');
  await flush();
  const saved = await f.deliver();
  let complete!: () => void;
  const read = f.port.read;
  f.port.read = async (id, signal): Promise<{ binding: LanguageContext; draft: SavedDraft }> => {
    await new Promise<void>(
      (resolve): ((value: void | PromiseLike<void>) => void) => (complete = resolve),
    );
    return read(id, signal);
  };
  await f.resolve(saved);
  await run;
  await flush();
  f.language.dispose();
  await vi.waitFor((): void => expect(complete).toBeTypeOf('function'));
  complete();
  await flush();
  expect(f.coordinator.snapshot().ref).toEqual(base);
});
it('waits for durable browser protection before acquiring a language lease', async (): Promise<void> => {
  const f = await setup();
  let protect!: () => void;
  f.coordinator.enableAutoSync({
    storage: {
      read: async (): Promise<null> => null,
      write: async (): Promise<number> => {
        await new Promise<void>(
          (resolve): ((value: void | PromiseLike<void>) => void) => (protect = resolve),
        );
        return 1;
      },
    },
    port: {
      stableSave: false,
      save: async (): Promise<never> => {
        throw Error('not used');
      },
      lookup: async (): Promise<never> => {
        throw Error('not used');
      },
      verifySaved: async (): Promise<false> => false,
    },
  });
  await vi.waitFor((): void => expect(protect).toBeTypeOf('function'));
  const run = f.language.start('edit');
  await flush();
  expect(f.port.run).not.toHaveBeenCalled();
  protect();
  await vi.waitFor((): void => expect(f.port.run).toHaveBeenCalledTimes(1));
  await f.resolve({ status: 'text', operations: [] });
  await run;
});
it('storage failure leaves language pending and cancellation never invokes Relay', async (): Promise<void> => {
  const f = await setup();
  f.coordinator.enableAutoSync({
    storage: {
      read: async (): Promise<never> => {
        throw Error('denied');
      },
      write: async (): Promise<number> => 1,
    },
    port: {
      stableSave: false,
      save: async (): Promise<never> => {
        throw Error('not used');
      },
      lookup: async (): Promise<never> => {
        throw Error('not used');
      },
      verifySaved: async (): Promise<false> => false,
    },
  });
  await flush();
  const run = f.language.start('edit');
  await flush();
  f.language.cancel();
  await run;
  expect(f.port.run).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot().ref).toEqual(base);
});
for (const field of ['pageId', 'revisionId', 'resourceId'] as const) {
  it(`cancelled first creation rejects a saved recovery missing ${field}`, async (): Promise<void> => {
    const f = await setup(true);
    const run = f.language.start('create', { mode: 'new' });
    await flush();
    const saved = await f.deliver();
    const entry = requireFixtureValue(f.deliveries.get(saved.draftId), '已交付的工作副本');
    Reflect.deleteProperty(entry.draft.ref, field);
    f.language.cancel();
    await f.resolve(saved);
    await run;
    f.port.lookup = vi.fn(
      async (): Promise<{
        status: 'saved';
        draftId: string;
        operations: Array<{ id: string; status: string }>;
      }> => saved,
    );
    await f.language.lookup();
    expect(f.language.snapshot()).toMatchObject({ phase: 'unknown', recovery: null });
    expect(f.language.snapshot().message).toContain('RESPONSE_MISMATCH');
    expect(f.coordinator.snapshot().draft).toBeNull();
    expect(f.coordinator.snapshot().ref).toBeNull();
  });
}
for (const missing of ['prepare', 'latestRead'] as const) {
  it(`fails closed without ${missing}, preserving the local document`, async (): Promise<void> => {
    const f = await setup();
    const before = f.coordinator.snapshot().draft;
    if (missing === 'prepare') {
      f.port.prepare = undefined;
    } else {
      f.authoringPort.capabilities.latestRead = false;
    }
    await f.language.start('edit');
    expect(f.language.snapshot()).toMatchObject({
      phase: 'failed',
      message: expect.stringContaining('CAPABILITY_UNAVAILABLE'),
    });
    expect(f.port.run).not.toHaveBeenCalled();
    expect(f.coordinator.snapshot().draft).toEqual(before);
    expect(f.coordinator.snapshot().languageLocked).toBe(false);
  });
}
it('requires explicit new intent when no current page exists', async (): Promise<void> => {
  const f = await setup(true);
  await f.language.start('make something');
  expect(f.port.prepare).not.toHaveBeenCalled();
  expect(f.port.run).not.toHaveBeenCalled();
});
it('re-reads latest for clarification and read-only turns and updates the unlocked local baseline', async (): Promise<void> => {
  const f = await setup();
  let number = 1;
  const initial = await f.authoringPort.getLatest('p');
  f.authoringPort.getLatest = vi.fn(
    async (): Promise<PageRevision> => ({
      ...initial,
      revisionId: `revision-${++number}`,
      document: { ...document, meta: { description: `latest-${number}` } },
    }),
  );
  f.port.run = vi.fn<LanguagePort['run']>(
    async (): Promise<{ status: 'waiting'; operations: never[] }> => ({
      status: 'waiting',
      operations: [],
    }),
  );
  await f.language.start('clarify');
  const first = vi.mocked(requireFixtureValue(f.port.prepare, '对话准备接口')).mock.calls[0][0];
  await f.language.start('configuration question', { access: 'read' });
  const second = vi.mocked(requireFixtureValue(f.port.prepare, '对话准备接口')).mock.calls[1][0];
  expect(first.turnId).not.toBe(second.turnId);
  expect(second.access).toBe('read');
  expect(f.authoringPort.getLatest).toHaveBeenCalledTimes(2);
  expect(f.coordinator.snapshot().ref?.revisionId).toBe('revision-3');
  expect(f.coordinator.snapshot().draft?.pageDocument.meta).toEqual({ description: 'latest-3' });
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  expect(vi.mocked(f.port.run).mock.calls[1][0]).not.toHaveProperty('document');
  expect(second.documentJson).toContain('latest-3');
});
it('latest failure never uses cache or invokes prepare/run', async (): Promise<void> => {
  const f = await setup();
  const before = f.coordinator.snapshot().draft;
  f.authoringPort.getLatest = async (): Promise<never> => {
    throw Error('latest failed');
  };
  await f.language.start('edit');
  expect(f.port.prepare).not.toHaveBeenCalled();
  expect(f.port.run).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot().draft).toEqual(before);
});
for (const field of [
  'actorId',
  'workspaceId',
  'requestId',
  'runId',
  'turnId',
  'pageId',
  'documentSha256',
  'capabilityVersion',
  'selectedComponentId',
] as const) {
  it(`rejects prepare ${field} mismatch before content execution`, async (): Promise<void> => {
    const f = await setup();
    const prepare = requireFixtureValue(f.port.prepare, '对话准备接口');
    f.port.prepare = async (...args): ReturnType<typeof prepare> => ({
      ...(await prepare(...args)),
      [field]: 'wrong',
    });
    await f.language.start('edit');
    expect(f.port.run).not.toHaveBeenCalled();
    expect(f.language.snapshot().message).toContain('RESPONSE_MISMATCH');
  });
}
it('cancellation releases preparation lock and late prepare never runs content', async (): Promise<void> => {
  const f = await setup();
  let complete!: () => void;
  const prepare = requireFixtureValue(f.port.prepare, '对话准备接口');
  f.port.prepare = async (...args): Promise<AuthoringTurnBinding> => {
    await new Promise<void>(
      (resolve): ((value: void | PromiseLike<void>) => void) => (complete = resolve),
    );
    return prepare(...args);
  };
  const run = f.language.start('edit');
  await vi.waitFor((): void => expect(complete).toBeTypeOf('function'));
  expect(
    f.coordinator.replaceDraft(requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本')),
  ).toBe(false);
  f.language.cancel();
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  complete();
  await run;
  expect(f.port.run).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
});
it('flush admits preexisting input under the lock and synchronizes it before reading latest', async (): Promise<void> => {
  const f = await setup();
  const draft = requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本');
  draft.pageDocument.meta = { description: 'pending input' };
  const order: string[] = [];
  const revision = await f.authoringPort.getLatest('p');
  f.authoringPort.saveRevision = async (_id, command): Promise<PageRevision> => {
    order.push('save');
    return { ...revision, document: command.document as PageRevision['document'] };
  };
  f.authoringPort.getLatest = async (): Promise<PageRevision> => {
    order.push('latest');
    return { ...revision, document: { ...document, meta: { description: 'pending input' } } };
  };
  f.port.run = vi.fn<LanguagePort['run']>(
    async (): Promise<{ status: 'text'; operations: never[] }> => ({
      status: 'text',
      operations: [],
    }),
  );
  const language = createAuthoringLanguage({
    coordinator: f.coordinator,
    port: f.port,
    target: f.target,
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: 'alice',
      workspaceId: 'work',
    }),
    flushPendingInput: (): void => {
      expect(f.coordinator.snapshot().languageLocked).toBe(true);
      order.push('flush');
      expect(f.coordinator.replaceDraft(draft)).toBe(true);
    },
  });
  await language.start('edit');
  language.dispose();
  expect(order).toEqual(['flush', 'save', 'latest']);
  expect(f.coordinator.snapshot().draft?.pageDocument.meta).toEqual({
    description: 'pending input',
  });
});
it('read-only saved response never announces or reads an unauthorized save', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('explain configuration', { access: 'read' });
  await flush();
  await f.resolve(await f.deliver());
  await run;
  expect(f.language.snapshot()).toMatchObject({
    phase: 'unknown',
    message: expect.not.stringContaining('已保存'),
  });
  expect(f.port.read).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot().ref).toEqual(base);
});
for (const selection of [
  { pageId: 'other', componentId: 'text' },
  { pageId: 'p', componentId: 'deleted' },
  { pageId: 'p', componentId: 'text' },
]) {
  it(`binds only a live top-level selection ${JSON.stringify(selection)}`, async (): Promise<void> => {
    const f = await setup();
    f.port.run = vi.fn<LanguagePort['run']>(
      async (): Promise<{ status: 'text'; operations: never[] }> => ({
        status: 'text',
        operations: [],
      }),
    );
    const language = createAuthoringLanguage({
      coordinator: f.coordinator,
      port: f.port,
      target: f.target,
      identity: (): { actorId: string; workspaceId: string } => ({
        actorId: 'alice',
        workspaceId: 'work',
      }),
      selection: (): { pageId: string; componentId: string } => selection,
    });
    await language.start('this component');
    language.dispose();
    const binding = vi.mocked(f.port.run).mock.calls[0][0].binding;
    expect(binding.selectedComponentId).toBe(
      selection.pageId === 'p' && selection.componentId === 'text' ? 'text' : null,
    );
  });
}
it('unknown synchronization preserves the draft and recovery lock without requesting content', async (): Promise<void> => {
  const f = await setup();
  const draft = requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本');
  draft.pageDocument.meta = { description: 'local' };
  f.coordinator.replaceDraft(draft);
  f.authoringPort.saveRevision = async (): Promise<never> => {
    throw Error('lost save response');
  };
  await f.language.start('edit');
  expect(f.port.prepare).not.toHaveBeenCalled();
  expect(f.port.run).not.toHaveBeenCalled();
  expect(f.coordinator.snapshot()).toMatchObject({
    draft,
    languageLocked: true,
    save: { status: 'unknown' },
  });
  expect(f.coordinator.replaceDraft(draft)).toBe(false);
});
it('first creation rejects a returned page different from the allocated identity', async (): Promise<void> => {
  const f = await setup(true);
  const prepare = requireFixtureValue(f.port.prepare, '对话准备接口');
  f.port.prepare = async (...args): ReturnType<typeof prepare> => ({
    ...(await prepare(...args)),
    pageId: 'allocated-other',
  });
  const run = f.language.start('create', { mode: 'new' });
  await flush();
  await f.resolve(await f.deliver());
  await run;
  await flush();
  expect(f.coordinator.snapshot().draft).toBeNull();
  expect(f.language.snapshot().phase).toBe('unknown');
});
it('a failed preparation-to-language transition can release its temporary lock', async (): Promise<void> => {
  const f = await setup();
  const preparation = f.coordinator.beginPreparation();
  const draft = requireFixtureValue(f.coordinator.snapshot().draft, '当前工作副本');
  draft.pageDocument.meta = { description: 'unsynchronized' };
  preparation.flush((): boolean => f.coordinator.replaceDraft(draft));
  expect((): LanguageLease => preparation.acquire()).toThrow();
  preparation.release();
  expect(f.coordinator.snapshot().languageLocked).toBe(false);
  expect(f.coordinator.replaceDraft(draft)).toBe(true);
});
it('latest refuses a resource replacement for the current page', async (): Promise<void> => {
  const f = await setup();
  const revision = await f.authoringPort.getLatest('p');
  f.authoringPort.getLatest = async (): Promise<PageRevision> => ({
    ...revision,
    resourceId: 'another-resource',
  });
  await f.language.start('edit');
  expect(f.port.prepare).not.toHaveBeenCalled();
  expect(f.language.snapshot().message).toContain('RESPONSE_MISMATCH');
  expect(f.coordinator.snapshot().ref).toEqual(base);
});
for (const interruption of ['dispose', 'cancel'] as const) {
  it(`does not send a complete document after ${interruption} during hashing`, async (): Promise<void> => {
    const f = await setup();
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let complete!: () => void;
    const spy = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementation(async (...args): Promise<ArrayBuffer> => {
        await new Promise<void>(
          (resolve): ((value: void | PromiseLike<void>) => void) => (complete = resolve),
        );
        return digest(...args);
      });
    try {
      const run = f.language.start('edit');
      await flush();
      if (interruption === 'dispose') {
        f.language.dispose();
      } else {
        f.language.cancel();
      }
      await vi.waitFor((): void => expect(complete).toBeTypeOf('function'));
      complete();
      await run;
      expect(f.port.prepare).not.toHaveBeenCalled();
      expect(f.port.run).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
}

it('accepts a bound saved receipt directly without reading or saving the asset again', async (): Promise<void> => {
  const f = await setup();
  const save = vi.spyOn(f.authoringPort, 'saveRevision');
  const run = f.language.start('edit');
  await flush();
  const result = await f.deliver();
  await f.resolve({
    ...result,
    delivery: requireFixtureValue(f.deliveries.get(result.draftId), '已交付的工作副本'),
  });
  await run;
  await flush();
  expect(f.language.snapshot().phase).toBe('saved');
  expect(f.coordinator.snapshot().ref?.revisionId).toBe('opaque-new');
  expect(f.port.read).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('rejects an inline saved receipt bound to another resource', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('edit');
  await flush();
  const result = await f.deliver();
  const delivery = requireFixtureValue(f.deliveries.get(result.draftId), '已交付的工作副本');
  delivery.draft.ref.resourceId = 'another-resource';
  await f.resolve({ ...result, delivery });
  await run;
  await flush();
  expect(f.language.snapshot().phase).toBe('unknown');
  expect(f.coordinator.snapshot().ref).toEqual(base);
  expect(f.port.read).not.toHaveBeenCalled();
});

it('aborts an in-flight lookup signal when disposed', async (): Promise<void> => {
  const f = await setup();
  const run = f.language.start('edit');
  await flush();
  await f.resolve({ status: 'unknown', operations: [] });
  await run;
  let capturedSignal: AbortSignal | undefined;
  let finishLookup!: () => void;
  f.port.lookup = vi.fn<LanguagePort['lookup']>(async (_ctx, signal) => {
    capturedSignal = signal;
    await new Promise<void>((resolve): void => {
      finishLookup = resolve;
    });
    return { status: 'unknown', operations: [] };
  });
  const pendingLookup = f.language.lookup();
  await vi.waitFor((): void => expect(capturedSignal).toBeDefined());
  expect(capturedSignal?.aborted).toBe(false);
  f.language.dispose();
  expect(capturedSignal?.aborted).toBe(true);
  finishLookup();
  await pendingLookup;
});
