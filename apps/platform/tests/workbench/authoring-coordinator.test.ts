import { setImmediate as flush } from 'node:timers/promises';
import { type Mock, describe, expect, it, vi } from 'vitest';
import { classifyPlatformError } from '../../src/lib/page-assets/error-guidance';
import {
  type DurableAuthoringState,
  unavailableStableSave,
} from '../../src/lib/workbench/session/authoring-sync';
import { listenForSavedDrafts, DRAFT_SAVED_EVENT } from '../../src/lib/dialogue/port';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
  type AuthoringPort,
} from '../../src/lib/workbench/session/authoring-coordinator';
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/editing/document-edit';
import { PageAssetsError, type PageRevision } from '../../src/lib/page-assets/contract';
import { requireFixtureValue } from '../support/require-fixture-value';
const document = {
  schemaVersion: '6.5',
  layout: 'report',
  id: 'p',
  dataSources: {},
  sections: [
    {
      id: 's',
      title: 's',
      container: 'panel',
      components: [
        { id: 't', type: 'text', layout: { span: 12 }, props: { title: '原标题', body: 'body' } },
      ],
    },
  ],
};
function revision(id = 'r1'): PageRevision {
  return {
    pageId: 'p',
    resourceId: 'resource',
    revisionId: id,
    revisionNumber: 1,
    document: document as PageRevision['document'],
    baseRevisionId: null,
    contentHash: '',
    dataContextVersion: null,
    createdBy: '',
    createdAt: '',
  };
}
interface CoordinatorFixture {
  port: AuthoringPort;
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
  save: Mock<() => Promise<PageRevision>>;
  identity: () => void;
}

function setup(
  save = vi.fn(async (): Promise<PageRevision> => revision('r2')),
): CoordinatorFixture {
  let identity = { actorId: 'alice', workspaceId: 'work' };
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(async (): Promise<PageRevision> => revision()),
    getRevision: vi.fn(async (): Promise<PageRevision> => revision()),
    saveRevision: save,
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => identity,
    operationId: (): string => 'op-1',
  });
  return {
    port,
    coordinator,
    save,
    identity: (): void => {
      identity = { actorId: 'bob', workspaceId: 'work' };
    },
  };
}
describe('authoring coordination public boundary', (): void => {
  it('opens, edits through one working copy, saves once against exact resource/base and preserves provider limits', async (): Promise<void> => {
    const { coordinator, save } = setup();
    await coordinator.load('p');
    const draft = requireFixtureValue(coordinator.snapshot().draft, '当前工作副本');
    expect(coordinator.replaceDraft(draft)).toBe(true);
    const outcome = await coordinator.save();
    expect(outcome).toMatchObject({
      status: 'saved',
      assurance: 'provider-response',
      context: { operationId: 'op-1' },
      ref: { pageId: 'p', revisionId: 'r2', resourceId: 'resource' },
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]).toMatchObject([
      'p',
      { baseRevisionId: 'r1', resourceId: 'resource', idempotencyKey: 'op-1' },
    ]);
    expect(coordinator.capabilities).toMatchObject({
      history: false,
      stableSave: false,
      exactRead: false,
    });
    await expect(
      coordinator.readSavedDraft('opaque', new AbortController().signal),
    ).rejects.toThrow('CAPABILITY_UNAVAILABLE');
  });
  it('unknown save result blocks new sends, writes and loads while preserving local content', async (): Promise<void> => {
    const { coordinator, save } = setup(
      vi.fn(async (): Promise<never> => {
        throw Error('offline');
      }),
    );
    await coordinator.load('p');
    expect(await coordinator.save()).toMatchObject({ status: 'unknown' });
    const draft = requireFixtureValue(coordinator.snapshot().draft, '当前工作副本');
    expect(coordinator.replaceDraft(draft)).toBe(false);
    await coordinator.save();
    await coordinator.load('other');
    expect(save).toHaveBeenCalledTimes(1);
    expect(coordinator.snapshot().draft?.pageDocument.id).toBe('p');
    expect(coordinator.snapshot().ref?.revisionId).toBe('r1');
  });
  it('pending duplicates and manual edits do not issue another request; dispose ignores a late receipt', async (): Promise<void> => {
    let resolveSave!: (nextRevision: PageRevision) => void;
    const save = vi.fn(
      (): Promise<PageRevision> =>
        new Promise<PageRevision>((done): void => {
          resolveSave = done;
        }),
    );
    const { coordinator, port } = setup(save);
    await coordinator.load('p');
    const pending = coordinator.save();
    expect(await coordinator.save()).toMatchObject({ status: 'pending' });
    await coordinator.load('p', { refreshCurrent: true });
    expect(coordinator.snapshot().error).toContain('当前操作尚未结束');
    expect(port.getLatest).toHaveBeenCalledTimes(1);
    expect(
      coordinator.replaceDraft(requireFixtureValue(coordinator.snapshot().draft, '当前工作副本')),
    ).toBe(false);
    coordinator.dispose();
    resolveSave(revision('r2'));
    await pending;
    expect(coordinator.snapshot().ref?.revisionId).toBe('r1');
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('known conflict stays rejected and preserves the working copy without resending', async (): Promise<void> => {
    const { coordinator, save } = setup(
      vi.fn(async (): Promise<never> => {
        throw new PageAssetsError('REVISION_CONFLICT', 'conflict', 409);
      }),
    );
    await coordinator.load('p');
    expect(await coordinator.save()).toMatchObject({
      status: 'rejected',
      code: 'REVISION_CONFLICT',
    });
    await coordinator.save();
    expect(save).toHaveBeenCalledTimes(1);
    expect(coordinator.snapshot().draft?.pageDocument).toEqual(document);
  });
  it('mismatched save receipt is unknown, preview refuses a different revision', async (): Promise<void> => {
    const { coordinator } = setup(
      vi.fn(async (): Promise<PageRevision> => ({ ...revision('r2'), pageId: 'other' })),
    );
    await coordinator.load('p');
    expect(await coordinator.save()).toMatchObject({ status: 'unknown' });
    await expect(
      coordinator.preview({ pageId: 'p', resourceId: 'resource', revisionId: 'old' }),
    ).rejects.toThrow('RESPONSE_MISMATCH');
  });
  it('切换身份后拒绝在途修订和原身份的后续预览读取', async (): Promise<void> => {
    const { coordinator, port, identity } = setup();
    await coordinator.load('p');
    const ref = requireFixtureValue(coordinator.snapshot().ref, '预览修订');
    const reading = coordinator.preview(ref);
    identity();
    await expect(reading).rejects.toThrow('预览身份');
    await expect(coordinator.preview(ref)).rejects.toThrow('预览身份');
    expect(port.getRevision).toHaveBeenCalledTimes(1);
    coordinator.dispose();
  });
  it('a late load cannot replace manual changes and invalid pages keep the current document', async (): Promise<void> => {
    const { coordinator, port } = setup();
    await coordinator.load('p');
    let resolveLoad!: (nextRevision: PageRevision) => void;
    port.getLatest = vi.fn(
      (): Promise<PageRevision> =>
        new Promise<PageRevision>((done): void => {
          resolveLoad = done;
        }),
    );
    const loading = coordinator.load('p');
    const edited = structuredClone(document);
    edited.sections[0].components[0].props.title = '手工标题';
    const parsed = createCanvasAuthoringDraft(edited);
    if (!parsed.ok) {
      throw Error(parsed.message);
    }
    coordinator.replaceDraft(parsed.draft);
    resolveLoad(revision());
    await loading;
    expect(JSON.stringify(coordinator.snapshot().draft)).toContain('手工标题');
    port.getLatest = async (): Promise<PageRevision> => ({
      ...revision(),
      document: { ...revision().document, sections: [] },
    });
    await coordinator.load('p');
    expect(JSON.stringify(coordinator.snapshot().draft)).toContain('手工标题');
    coordinator.dispose();
  });
});

it('sends save directly without frontend identity pre-check', async (): Promise<void> => {
  const { coordinator, identity, save } = setup();
  await coordinator.load('p');
  identity();
  expect(await coordinator.save()).toMatchObject({ status: 'saved', ref: { revisionId: 'r2' } });
  expect(save).toHaveBeenCalledTimes(1);
});

it('preserves unsaved work and rejects a notification for a different page', async (): Promise<void> => {
  const { coordinator } = setup();
  await coordinator.load('p');
  expect(
    coordinator.acceptSavedDraft({
      draftId: 'x',
      ref: { pageId: 'other', revisionId: 'r3', resourceId: 'm' },
      document: { ...revision().document, id: 'other' },
    }),
  ).toBe(false);
  const edited = structuredClone(document);
  edited.sections[0].components[0].props.title = '未保存';
  const parsed = createCanvasAuthoringDraft(edited);
  if (!parsed.ok) {
    throw Error(parsed.message);
  }
  coordinator.replaceDraft(parsed.draft);
  await expect(coordinator.readSavedDraft('r3', new AbortController().signal)).rejects.toThrow(
    '未保存修改',
  );
  expect(coordinator.snapshot().dirty).toBe(true);
  expect(JSON.stringify(coordinator.snapshot().draft)).toContain('未保存');
});

it('refuses valid documents whose page ID differs from the requested asset', async (): Promise<void> => {
  const { coordinator, port } = setup();
  await coordinator.load('p');
  port.getLatest = async (): Promise<PageRevision> => ({
    ...revision(),
    document: { ...revision().document, id: 'foreign' },
  });
  await coordinator.load('p');
  expect(coordinator.snapshot().draft?.pageDocument.id).toBe('p');
  expect(coordinator.snapshot().error).toContain('RESPONSE_MISMATCH');
  port.getRevision = (pageId): Promise<PageRevision> => port.getLatest(pageId);
  await expect(
    coordinator.preview({ pageId: 'p', revisionId: 'r1', resourceId: 'resource' }),
  ).rejects.toThrow('RESPONSE_MISMATCH');
});

it('does not advance the base when a PUT receipt changes the opened resource', async (): Promise<void> => {
  const { coordinator } = setup(
    vi.fn(
      async (): Promise<PageRevision> => ({ ...revision('r2'), resourceId: 'different-resource' }),
    ),
  );
  await coordinator.load('p');
  expect(await coordinator.save()).toMatchObject({ status: 'unknown' });
  expect(coordinator.snapshot().ref).toEqual({
    pageId: 'p',
    revisionId: 'r1',
    resourceId: 'resource',
  });
});

it('retries an ID after workbench rejection, then deduplicates successful delivery', async (): Promise<void> => {
  const { coordinator, port } = setup();
  await coordinator.load('p');
  const target = new EventTarget();
  const read = vi.fn(
    async (): Promise<{
      draftId: string;
      ref: { pageId: string; revisionId: string; resourceId: string };
      document: PageRevision['document'];
    }> => ({
      draftId: 'draft-other',
      ref: { pageId: 'other', revisionId: 'r2', resourceId: 'other-resource' },
      document: { ...revision().document, id: 'other' },
    }),
  );
  const stop = listenForSavedDrafts({
    target,
    read,
    onpage: coordinator.acceptSavedDraft,
    onerror: vi.fn(),
  });
  const notify = (): boolean =>
    target.dispatchEvent(
      new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: 'draft-other' } }),
    );
  const settle = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  notify();
  await settle();
  expect(coordinator.snapshot().ref?.pageId).toBe('p');
  port.getLatest = async (): Promise<PageRevision> => ({
    ...revision(),
    pageId: 'other',
    resourceId: 'other-resource',
    document: { ...revision().document, id: 'other' },
  });
  await coordinator.load('other');
  notify();
  await settle();
  expect(coordinator.snapshot().ref?.revisionId).toBe('r2');
  notify();
  await settle();
  expect(read).toHaveBeenCalledTimes(2);
  stop();
});

describe('工作副本同步挂接', (): void => {
  it('同步挂接期间拒绝覆盖，保留原稿且不误报身份变化，挂接后允许刷新', async (): Promise<void> => {
    const { coordinator, port } = setup();
    await coordinator.load('p');
    const gate = new AbortController();
    const release = new Promise<null>((resolve): void => {
      gate.signal.addEventListener('abort', (): void => resolve(null), { once: true });
    });
    coordinator.enableAutoSync({
      storage: { read: (): Promise<null> => release, write: async (): Promise<number> => 1 },
      port: unavailableStableSave,
    });
    try {
      expect(coordinator.snapshot().loading).toBe(true);
      await coordinator.load('p', { refreshCurrent: true });
      expect(port.getLatest).toHaveBeenCalledTimes(1);
      expect(coordinator.snapshot().ref?.revisionId).toBe('r1');
      expect(coordinator.snapshot().error).toContain('正在加载');
      expect(classifyPlatformError(coordinator.snapshot().error).kind).toBe('other');
      gate.abort();
      await flush();
      expect(coordinator.snapshot().loading).toBe(false);
      await coordinator.load('p', { refreshCurrent: true });
      expect(port.getLatest).toHaveBeenCalledTimes(2);
      expect(coordinator.snapshot().error).toBe('');
    } finally {
      gate.abort();
      coordinator.dispose();
    }
  });

  it.each(['empty', 'failed', 'reused'] as const)(
    '旧读取结束后不得覆盖当前保护状态或重复写入同一版本，场景 %s',
    async (scenario): Promise<void> => {
      const { coordinator } = setup();
      await coordinator.load('p');
      const gate = new AbortController();
      const write = vi.fn(async (): Promise<number> => 1);
      const released = new Promise<void>((resolve): void => {
        gate.signal.addEventListener('abort', (): void => resolve(), { once: true });
      });
      const oldRead = vi.fn(async (): Promise<null> => {
        await released;
        if (scenario === 'failed') {
          throw new Error('旧存储读取失败');
        }
        return null;
      });
      const current = {
        storage: { read: vi.fn(async (): Promise<null> => null), write },
        port: unavailableStableSave,
      };
      const previous = {
        storage: { read: oldRead, write: vi.fn() },
        port: unavailableStableSave,
      };
      if (scenario === 'reused') {
        current.storage.read.mockImplementationOnce(oldRead);
      }
      try {
        coordinator.enableAutoSync(scenario === 'reused' ? current : previous);
        expect(oldRead).toHaveBeenCalledTimes(1);
        coordinator.enableAutoSync(current);
        await flush();
        expect(write).toHaveBeenCalledTimes(1);
        expect(coordinator.snapshot().sync?.protection).toBe('protected');
        gate.abort();
        await flush();
        expect(previous.storage.write).not.toHaveBeenCalled();
        expect(write).toHaveBeenCalledTimes(1);
        expect(coordinator.snapshot().sync?.protection).toBe('protected');
        expect(coordinator.snapshot().loading).toBe(false);
      } finally {
        gate.abort();
        coordinator.dispose();
      }
    },
  );

  it('仅传入 resourceId 时先按资源读取页面并恢复未保存本地工作副本', async (): Promise<void> => {
    const records = new Map<string, { version: number; value: DurableAuthoringState }>();
    const storage = {
      read: async (scope: unknown): Promise<{ version: number; value: DurableAuthoringState } | null> =>
        structuredClone(records.get(JSON.stringify(scope)) ?? null),
      write: async (
        scope: unknown,
        version: number,
        value: DurableAuthoringState,
      ): Promise<number> => {
        records.set(JSON.stringify(scope), { version: version + 1, value: structuredClone(value) });
        return version + 1;
      },
    };
    const createResourceCoordinator = (): ReturnType<typeof setup> => {
      const base = setup();
      const coordinator = createAuthoringCoordinator({
        manualSave: true,
        storageTarget: (): string => 'https://assets.test',
        port: {
          ...base.port,
          assets: {} as NonNullable<AuthoringPort['assets']>,
        },
        identity: (): { actorId: string; workspaceId: string } => ({
          actorId: 'alice',
          workspaceId: 'work',
        }),
      });
      coordinator.enableAutoSync({ storage, port: unavailableStableSave });
      return { ...base, coordinator };
    };

    const first = createResourceCoordinator();
    await first.coordinator.load('', { resourceId: 'resource' });
    expect(first.port.getLatest).toHaveBeenCalledWith('', expect.any(AbortSignal), 'resource');
    expect(first.coordinator.snapshot().ref).toMatchObject({ pageId: 'p', resourceId: 'resource' });

    const edited = structuredClone(document);
    edited.sections[0].components[0].props.title = '仅按资源恢复的草稿';
    const parsed = createCanvasAuthoringDraft(edited);
    if (!parsed.ok) {
      throw Error(parsed.message);
    }
    first.coordinator.replaceDraft(parsed.draft);
    await flush();
    first.coordinator.dispose();

    const reopened = createResourceCoordinator();
    await reopened.coordinator.load('', { resourceId: 'resource' });
    expect(reopened.coordinator.snapshot().error).toBe('');
    expect(JSON.stringify(reopened.coordinator.snapshot().draft)).toContain('仅按资源恢复的草稿');
    reopened.coordinator.dispose();
  });

  it('协调器对外仅暴露受控契约，准备与语言租约的状态转移及锁定通知由协调器原子收敛', async (): Promise<void> => {
    const { coordinator } = setup();
    const exposedKeys = Object.keys(coordinator);
    for (const forbiddenWriter of [
      'patchState',
      'emit',
      'change',
      'setLanguageLease',
      'setPreparation',
      'setOwnerToCurrentIdentity',
    ]) {
      expect(exposedKeys).not.toContain(forbiddenWriter);
    }

    await coordinator.load('p');
    const lockStates: boolean[] = [];
    const unsubscribe = coordinator.subscribe((snapshot): void => {
      lockStates.push(snapshot.languageLocked);
    });

    const preparation = coordinator.beginPreparation();
    expect(coordinator.snapshot().languageLocked).toBe(true);

    preparation.flush((): void => {
      const next = structuredClone(document);
      next.sections[0].components[0].props.title = '准备阶段刷入';
      const parsed = createCanvasAuthoringDraft(next);
      if (!parsed.ok) {
        throw Error(parsed.message);
      }
      expect(coordinator.replaceDraft(parsed.draft)).toBe(true);
    });
    expect(coordinator.snapshot().dirty).toBe(true);

    const lease = preparation.acquire(undefined, true);
    expect(preparation.current()).toBe(false);
    expect(lease.current()).toBe(true);
    expect(coordinator.snapshot().languageLocked).toBe(true);

    const agentDoc = structuredClone(document);
    agentDoc.sections[0].components[0].props.title = '租约更新工作副本';
    await lease.applyDocument(agentDoc);
    expect(lease.current()).toBe(true);
    expect(JSON.stringify(coordinator.snapshot().draft)).toContain('租约更新工作副本');

    lease.release();
    expect(coordinator.snapshot().languageLocked).toBe(false);
    expect(lockStates[0]).toBe(false);
    expect(lockStates.at(-1)).toBe(false);

    unsubscribe();
    coordinator.dispose();
  });
});
