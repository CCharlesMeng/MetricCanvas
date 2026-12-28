import { createHash } from 'node:crypto';
import { normalizePageDocument } from '@metriccanvas/page';
import { createPageInfoPort } from '../../src/lib/page-assets/info';
import { createSingleSavePort } from '../../src/lib/page-assets/single-save';
import type { PageAssets, PageRevision } from '../../src/lib/page-assets/contract';
import { describe, expect, it, vi } from 'vitest';
import {
  createAuthoringSync,
  type DurableAuthoringState,
  type DurableSaveCommand,
  type StrongSaved,
  type StableSavePort,
} from '../../src/lib/workbench/session/authoring-sync';
import type { AuthoringStorage } from '../../src/lib/workbench/session/authoring-storage';
import {
  type CanvasAuthoringDraft,
  createCanvasAuthoringDraft,
} from '../../src/lib/workbench/editing/document-edit';
import { requireFixtureValue } from '../support/require-fixture-value';
function draft(title: string): CanvasAuthoringDraft {
  const result = createCanvasAuthoringDraft({
    schemaVersion: '6.5',
    layout: 'report',
    id: 'sync-page',
    dataSources: {},
    sections: [
      {
        id: 's',
        title: 's',
        container: 'panel',
        components: [
          { id: 't', type: 'text', layout: { span: 12 }, props: { title, body: 'body' } },
        ],
      },
    ],
  });
  if (!result.ok) {
    throw Error(result.message);
  }
  return result.draft;
}
const hash = (command: DurableSaveCommand): string =>
  createHash('sha256').update(JSON.stringify(command.document)).digest('hex');
function saved(command: DurableSaveCommand, index: number): StrongSaved {
  return {
    status: 'saved',
    operationId: command.context.operationId,
    base: command.base,
    ref: { pageId: command.pageId, resourceId: 'resource', revisionId: `r${index}` },
    contentHash: hash(command),
    canonicalization: 'fixture-json/1',
    revisionNumber: index,
  };
}
interface SyncFixture {
  sync: ReturnType<typeof createAuthoringSync>;
  port: StableSavePort;
  writes: DurableAuthoringState[];
  failStorage: (value: boolean) => void;
  changeIdentity: () => void;
}

function setup(manualSave = false): SyncFixture {
  const writes: DurableAuthoringState[] = [];
  let failStorage = false;
  let identity = 'alice';
  const storage: AuthoringStorage<DurableAuthoringState> = {
    async read(): Promise<null> {
      return null;
    },
    async write(_scope, version, value): Promise<number> {
      if (failStorage) {
        throw Error('quota');
      }
      writes.push(structuredClone(value));
      return version + 1;
    },
  };
  let count = 1;
  let operation = 0;
  const port: StableSavePort = {
    stableSave: true,
    save: vi.fn<StableSavePort['save']>(async (command): Promise<StrongSaved> =>
      saved(command, ++count),
    ),
    lookup: vi.fn<StableSavePort['lookup']>(
      async (context): Promise<{ status: 'unknown'; operationId: string }> => ({
        status: 'unknown',
        operationId: context.operationId,
      }),
    ),
    async verifySaved(command, receipt): Promise<boolean> {
      return receipt.contentHash === hash(command);
    },
  };
  const sync = createAuthoringSync({
    manualSave,
    initial: {
      format: 1,
      scope: { actorId: 'alice', workspaceId: 'w', pageId: 'sync-page' },
      base: { pageId: 'sync-page', revisionId: 'r1', resourceId: 'resource' },
      draft: draft('initial'),
      queue: [],
    },
    storage,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: identity,
      workspaceId: 'w',
    }),
    operationId: (): string => `op-${++operation}`,
  });
  return {
    sync,
    port,
    writes,
    failStorage: (value: boolean): void => {
      failStorage = value;
    },
    changeIdentity: (): void => {
      identity = 'bob';
    },
  };
}
const settle = (): Promise<unknown> =>
  new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));
function assetsWithoutResourceId(): { assets: PageAssets; revision: PageRevision } {
  const parsed = normalizePageDocument(draft('source').pageDocument);
  if (!parsed.ok) {
    throw Error('fixture');
  }
  const revision: PageRevision = {
    pageId: 'sync-page',
    revisionId: 'r1',
    revisionNumber: 1,
    document: parsed.document,
    isDraft: true,
  };
  return {
    revision,
    assets: {
      read: vi.fn().mockResolvedValue(revision),
      save: vi.fn().mockResolvedValue({ status: 'confirmed', value: revision }),
      list: vi.fn(),
      resolve: vi.fn(),
      history: vi.fn(),
      restore: vi.fn(),
      remove: vi.fn(),
    },
  };
}

it('未确认资源 ID 的修订不能用来更新页面信息', async (): Promise<void> => {
  const { assets, revision } = assetsWithoutResourceId();
  const info = createPageInfoPort(assets);
  const target = { pageId: revision.pageId, revisionId: revision.revisionId, resourceId: 'target' };
  await expect(info.update(target, { title: '新页面标题' })).rejects.toThrow(/资源 ID 缺失/);
  expect(assets.save).not.toHaveBeenCalled();
  await expect(info.read(target)).rejects.toThrow(/资源 ID 缺失/);
});

it('单次保存回执缺少资源 ID 时保持原操作结果未确认，不重试', async (): Promise<void> => {
  const { assets, revision } = assetsWithoutResourceId();
  const result = await createSingleSavePort(assets).save({
    pageId: revision.pageId,
    document: revision.document,
    description: '',
    retainDimensionValues: false,
    base: null,
    context: {
      operationId: 'first',
      actorId: 'alice',
      workspaceId: 'w',
      origin: { kind: 'manual' },
    },
  });
  expect(result).toMatchObject({ status: 'unknown', operationId: 'first' });
  expect(assets.save).toHaveBeenCalledTimes(1);
});

describe('durable serial authoring operations', (): void => {
  it('protects each operation before serial save, uses confirmed bases and ignores no-change', async (): Promise<void> => {
    const { sync, port, writes } = setup();
    let finish!: (receipt: StrongSaved) => void;
    const commands: DurableSaveCommand[] = [];
    port.save = vi.fn<StableSavePort['save']>((command): Promise<StrongSaved> => {
      commands.push(command);
      function containsCommand(state: DurableAuthoringState): boolean {
        return state.queue.some(
          (item): boolean => item.command?.context.operationId === command.context.operationId,
        );
      }
      expect(writes.some(containsCommand)).toBe(true);
      return commands.length === 1
        ? new Promise<StrongSaved>((resolve): void => {
            finish = resolve;
          })
        : Promise.resolve(saved(command, 3));
    });
    await sync.enqueue(draft('one'), 'one', true);
    await settle();
    await sync.enqueue(draft('two'), 'two', false);
    await sync.enqueue(draft('two'), 'no-change', false);
    expect(commands).toHaveLength(1);
    finish(saved(commands[0], 2));
    await settle();
    expect(commands).toHaveLength(2);
    expect(commands[1].base?.revisionId).toBe('r2');
    expect(commands[1].retainDimensionValues).toBe(false);
    expect(sync.snapshot()).toMatchObject({
      pending: 0,
      phase: 'idle',
      protection: 'protected',
      base: { revisionId: 'r3' },
    });
    expect(JSON.stringify(writes.at(-1)?.draft)).toContain('two');
    sync.dispose();
  });
  it('同一工作副本显式发布时保留发布意图，并按选项清理历史', async (): Promise<void> => {
    const { sync, port } = setup(true);
    await sync.enqueue(draft('changed'), '修改标题', true);
    expect(sync.snapshot().canUndo).toBe(true);
    expect(port.save).not.toHaveBeenCalled();
    await sync.enqueue(draft('changed'), '发布', false, {
      forceOperation: true,
      clearHistory: true,
      intent: 'publish',
    });
    await vi.waitFor((): void => expect(port.save).toHaveBeenCalledTimes(1));
    expect(sync.snapshot().canUndo).toBe(false);
    expect(vi.mocked(port.save).mock.calls[0][0]).toMatchObject({
      intent: 'publish',
      retainDimensionValues: false,
      description: '发布',
    });
    sync.dispose();
  });

  it('storage failure never sends unprotected work; explicit retry protects then sends', async (): Promise<void> => {
    const { sync, port, failStorage } = setup();
    failStorage(true);
    await sync.enqueue(draft('one'), 'one', true);
    await settle();
    expect(port.save).not.toHaveBeenCalled();
    expect(sync.snapshot()).toMatchObject({ protection: 'failed', pending: 1 });
    failStorage(false);
    await sync.retry();
    await settle();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(sync.snapshot().pending).toBe(0);
    sync.dispose();
  });
  it('lost acknowledgement queries original operation rather than creating another revision', async (): Promise<void> => {
    const { sync, port } = setup();
    let result!: StrongSaved;
    port.save = vi.fn<StableSavePort['save']>(async (command): Promise<never> => {
      result = saved(command, 2);
      throw Error('lost ack');
    });
    port.lookup = vi.fn(async (): Promise<StrongSaved> => result);
    await sync.enqueue(draft('one'), 'one', true);
    await settle();
    expect(sync.snapshot()).toMatchObject({
      phase: 'unknown',
      protection: 'protected',
      pending: 1,
    });
    await sync.retry();
    await settle();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(sync.snapshot().pending).toBe(0);
    sync.dispose();
  });
  it('unknown and expired dedup windows never resend; authoritative not-applied retries identical command', async (): Promise<void> => {
    const { sync, port } = setup();
    const commands: DurableSaveCommand[] = [];
    port.save = vi.fn<StableSavePort['save']>(async (command): Promise<StrongSaved> => {
      commands.push(command);
      if (commands.length === 1) {
        throw Error('offline');
      }
      return saved(command, 2);
    });
    await sync.enqueue(draft('one'), 'one', true);
    await settle();
    await sync.retry();
    expect(commands).toHaveLength(1);
    const next = draft('two');
    next.pageDocument.schemaVersion = '6.5';
    await sync.enqueue(next, 'newer schema operation', false);
    expect(commands[0].document.schemaVersion).toBe('6.5');
    port.lookup = async (
      context,
    ): Promise<{ status: 'not-applied'; operationId: string; retrySafe: false }> => ({
      status: 'not-applied',
      operationId: context.operationId,
      retrySafe: false,
    });
    await sync.retry();
    expect(commands).toHaveLength(1);
    port.lookup = async (
      context,
    ): Promise<{ status: 'not-applied'; operationId: string; retrySafe: true }> => ({
      status: 'not-applied',
      operationId: context.operationId,
      retrySafe: true,
    });
    await sync.retry();
    await settle();
    expect(commands).toHaveLength(3);
    expect(commands[1]).toEqual(commands[0]);
    expect(commands[1].document.schemaVersion).toBe('6.5');
    expect(commands[2].document.schemaVersion).toBe('6.5');
    sync.dispose();
  });
  it('conflict or bad integrity preserves queue and never advances base', async (): Promise<void> => {
    for (const kind of ['conflict', 'hash'] as const) {
      const { sync, port } = setup();
      port.save = vi.fn<StableSavePort['save']>(
        async (command): ReturnType<StableSavePort['save']> =>
          kind === 'conflict'
            ? {
                status: 'rejected',
                operationId: command.context.operationId,
                code: 'REVISION_CONFLICT',
                message: 'conflict',
                retryable: false,
              }
            : { ...saved(command, 2), contentHash: 'wrong' },
      );
      await sync.enqueue(draft('one'), 'one', true);
      await settle();
      await sync.retry();
      expect(port.save).toHaveBeenCalledTimes(1);
      expect(sync.snapshot().pending).toBe(1);
      expect(sync.snapshot().base?.revisionId).toBe('r1');
      sync.dispose();
    }
  });
  it('unavailable service does not send until enabled and disposed sync stops sending', async (): Promise<void> => {
    const { sync, port } = setup();
    port.stableSave = false;
    await sync.enqueue(draft('one'), 'one', true);
    expect(sync.snapshot()).toMatchObject({ phase: 'unavailable', protection: 'protected' });
    expect(port.save).not.toHaveBeenCalled();
    port.stableSave = true;
    sync.dispose();
    await sync.retry();
    expect(port.save).not.toHaveBeenCalled();
  });
});

it('malformed transport results become unknown without a retry loop', async (): Promise<void> => {
  const { sync, port } = setup();
  port.save = vi.fn(async (): ReturnType<StableSavePort['save']> => JSON.parse('null'));
  await sync.enqueue(draft('one'), 'one', true);
  await settle();
  expect(sync.snapshot()).toMatchObject({ phase: 'unknown', pending: 1 });
  expect(port.save).toHaveBeenCalledTimes(1);
  sync.dispose();
});

it('does not advance or discard an issued command when disposed during verification', async (): Promise<void> => {
  const { sync, port, writes } = setup();
  let resolve!: (value: boolean) => void;
  port.verifySaved = vi.fn(
    (): Promise<boolean> =>
      new Promise<boolean>((done): void => {
        resolve = done;
      }),
  );
  await sync.enqueue(draft('one'), 'one', true);
  await settle();
  const before = structuredClone(writes.at(-1));
  sync.dispose();
  resolve(true);
  await settle();
  expect(sync.snapshot()).toMatchObject({
    pending: 1,
    base: { revisionId: 'r1' },
  });
  expect(writes.at(-1)).toEqual(before);
  expect(writes.at(-1)?.queue[0].command?.context.operationId).toBe('op-1');
});

it('does not write edits after dispose', async (): Promise<void> => {
  const { sync, port, writes } = setup();
  port.stableSave = false;
  await sync.enqueue(draft('old-user'), 'old', true);
  const before = structuredClone(writes);
  sync.dispose();
  await sync.enqueue(draft('new-user'), 'new', true);
  await sync.retry();
  expect(writes).toEqual(before);
  expect(port.save).not.toHaveBeenCalled();
});

describe('explicit manual save', (): void => {
  it('protects repeated edits and local undo without any network write, then saves one final snapshot', async (): Promise<void> => {
    const { sync, port, writes } = setup(true);
    sync.start();
    await settle();
    await sync.enqueue(draft('one'), 'first input', true);
    await sync.enqueue(draft('two'), 'last input', true);
    expect(port.save).not.toHaveBeenCalled();
    expect(sync.snapshot()).toMatchObject({ dirty: true, pending: 0, protection: 'protected' });
    expect(writes.at(-1)).toMatchObject({ format: 3, localDirty: true, queue: [] });
    const previous = await sync.undo();
    expect(JSON.stringify(previous)).toContain('one');
    expect(port.save).not.toHaveBeenCalled();
    await sync.enqueue(draft('final'), 'last unblurred input', true);
    await sync.commit();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(port.save).mock.calls[0][0].document)).toContain('final');
    expect(sync.snapshot()).toMatchObject({ dirty: false, pending: 0, protection: 'protected' });
    await sync.commit();
    expect(port.save).toHaveBeenCalledTimes(1);
    sync.dispose();
  });
  it('storage failure cannot send an unprotected draft; retrying protection still requires explicit Save', async (): Promise<void> => {
    const { sync, port, failStorage } = setup(true);
    failStorage(true);
    await sync.enqueue(draft('protected later'), 'input', true);
    expect(await sync.protect()).toBe(false);
    expect(port.save).not.toHaveBeenCalled();
    failStorage(false);
    expect(await sync.protect()).toBe(true);
    sync.setOnline(false);
    sync.setOnline(true);
    await settle();
    expect(port.save).not.toHaveBeenCalled();
    await sync.commit();
    expect(port.save).toHaveBeenCalledTimes(1);
    sync.dispose();
  });
  it('refresh restores local dirty content without sending and keeps a lost acknowledgement on its original operation', async (): Promise<void> => {
    const { sync, port, writes } = setup(true);
    await sync.enqueue(draft('local'), 'input', true);
    const local = structuredClone(requireFixtureValue(writes.at(-1), '最后写入的工作副本'));
    sync.dispose();
    const write = vi.fn<AuthoringStorage<DurableAuthoringState>['write']>(
      async (_scope, version, _value): Promise<number> => version + 1,
    );
    const restored = createAuthoringSync({
      manualSave: true,
      initial: local,
      restoredVersion: 1,
      storage: {
        async read(): Promise<null> {
          return null;
        },
        write,
      },
      port,
      identity: (): { actorId: string; workspaceId: string } => ({
        actorId: 'alice',
        workspaceId: 'w',
      }),
    });
    restored.start();
    await settle();
    expect(port.save).not.toHaveBeenCalled();
    expect(restored.snapshot().dirty).toBe(true);
    port.save = vi.fn<StableSavePort['save']>(
      async (command): Promise<{ status: 'unknown'; operationId: string }> => ({
        status: 'unknown',
        operationId: command.context.operationId,
      }),
    );
    await restored.commit();
    const calls = vi.mocked(port.save).mock.calls;
    expect(calls).toHaveLength(1);
    await restored.commit();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(restored.snapshot()).toMatchObject({ phase: 'unknown', pending: 1 });
    restored.dispose();
  });
  it('single-delivery manual save restores dirty draft after unknown and allows explicit retry', async (): Promise<void> => {
    const save = vi.fn<StableSavePort['save']>(
      async (command): Promise<{ status: 'unknown'; operationId: string }> => ({
        status: 'unknown',
        operationId: command.context.operationId,
      }),
    );
    const port: StableSavePort = {
      stableSave: false,
      delivery: 'single',
      save,
      lookup: async (context): Promise<{ status: 'unknown'; operationId: string }> => ({
        status: 'unknown',
        operationId: context.operationId,
      }),
      verifySaved: async (): Promise<boolean> => true,
    };
    const sync = createAuthoringSync({
      manualSave: true,
      initial: {
        format: 3,
        localDirty: true,
        scope: { actorId: 'alice', workspaceId: 'w', pageId: 'p' },
        base: { pageId: 'p', revisionId: 'r1', resourceId: 'res' },
        draft: draft('retryable'),
        queue: [],
      },
      storage: {
        read: async (): Promise<null> => null,
        write: async (_s, v): Promise<number> => v + 1,
      },
      port,
      identity: (): { actorId: string; workspaceId: string } => ({
        actorId: 'alice',
        workspaceId: 'w',
      }),
    });
    sync.start();
    await settle();
    await sync.commit();
    expect(save).toHaveBeenCalledTimes(1);
    expect(sync.snapshot()).toMatchObject({ phase: 'unknown', pending: 0, dirty: true });
    await sync.commit();
    expect(save).toHaveBeenCalledTimes(2);
    sync.dispose();
  });
  it('online manual commit stays in saving phase across local protection writes and only reports idle when offline', async (): Promise<void> => {
    const { sync, port } = setup(true);
    await sync.enqueue(draft('online-save'), 'edit', true);
    const observed: Array<{ pending: number; phase: string; protection: string }> = [];
    const unsubscribe = sync.subscribe((snap): void => {
      observed.push({ pending: snap.pending, phase: snap.phase, protection: snap.protection });
    });
    await sync.commit();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(observed.some((item): boolean => item.pending > 0 && item.phase === 'idle')).toBe(false);
    expect(sync.snapshot()).toMatchObject({ pending: 0, phase: 'idle', protection: 'protected' });

    sync.setOnline(false);
    await sync.enqueue(draft('offline-save'), 'edit-offline', true);
    await sync.commit();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(sync.snapshot()).toMatchObject({ pending: 1, phase: 'idle', protection: 'protected' });
    unsubscribe();
    sync.dispose();
  });
});
