import type { PageRevision } from '../../src/lib/page-assets/contract';
import { expect, it, vi } from 'vitest';
import { normalizePageDocument, type PageDocument } from '@metriccanvas/page';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
  type AuthoringPort,
} from '../../src/lib/workbench/session/authoring-coordinator';
import {
  createAuthoringSync,
  type DurableAuthoringState,
  type StableSavePort,
} from '../../src/lib/workbench/session/authoring-sync';
import typeFixture from './fixtures/document-edit.json';
import {
  type CanvasAuthoringDraft,
  createCanvasAuthoringDraft,
  changeComponentType,
} from '../../src/lib/workbench/editing/document-edit';
import { validateAuthoringRecord } from '../../src/lib/workbench/session/authoring-recovery';
import {
  type RevisionHistoryPage,
  validateHistoryPage,
} from '../../src/lib/workbench/session/authoring-history';
import {
  createMultiStepHistoryController,
  createSingleStepHistoryController,
  DEFAULT_HISTORY_MAX_STEPS,
  type HistoryController,
} from '../../src/lib/workbench/session/history-controller';
import {
  isWorkbenchHistoryShortcutBlocked,
  resolveWorkbenchHistoryShortcut,
  resolveWorkbenchShortcut,
} from '../../src/lib/workbench/workbench-actions';
import type { AuthoringStorage } from '../../src/lib/workbench/session/authoring-storage';
type HistoryRevision = {
  document: PageDocument;
  revisionNumber: number;
  baseRevisionId: null;
  contentHash: string;
  dataContextVersion: null;
  createdBy: string;
  createdAt: string;
  revisionId: string;
  pageId: string;
  resourceId: string;
};

const scope = { actorId: 'alice', workspaceId: 'w', pageId: 'p' };
const ref = { pageId: 'p', revisionId: 'r1', resourceId: 'resource' };
function draft(title: string): CanvasAuthoringDraft {
  const parsed = createCanvasAuthoringDraft({
    schemaVersion: '6.5',
    id: 'p',
    layout: 'report',
    dataSources: {},
    sections: [
      {
        id: 's',
        components: [
          { id: 't', type: 'text', layout: { span: 12 }, props: { title, body: 'preserved' } },
        ],
      },
    ],
  });
  if (!parsed.ok) {
    throw Error(parsed.message);
  }
  return parsed.draft;
}
function setup(): {
  storage: AuthoringStorage<DurableAuthoringState>;
  port: StableSavePort;
  stored: () => { value: DurableAuthoringState; version: number };
} {
  let value: DurableAuthoringState = {
    format: 1,
    scope,
    base: ref,
    draft: draft('original'),
    queue: [],
  };
  let version = 1;
  let count = 1;
  const storage: AuthoringStorage<DurableAuthoringState> = {
    read: async (): Promise<{ value: DurableAuthoringState; version: number }> => ({
      value: structuredClone(value),
      version,
    }),
    write: vi.fn<AuthoringStorage<DurableAuthoringState>['write']>(
      async (_scope, _version, next): Promise<number> => {
        value = structuredClone(next);
        return ++version;
      },
    ),
  };
  const port: StableSavePort = {
    stableSave: true,
    save: vi.fn<StableSavePort['save']>(
      async (command): ReturnType<StableSavePort['save']> => ({
        status: 'saved',
        operationId: command.context.operationId,
        base: command.base,
        ref: { ...ref, revisionId: `r${++count}` },
        revisionNumber: count,
        contentHash: 'hash',
        canonicalization: 'test',
      }),
    ),
    lookup: vi.fn<StableSavePort['lookup']>(
      async (context): Promise<{ status: 'unknown'; operationId: string }> => ({
        status: 'unknown',
        operationId: context.operationId,
      }),
    ),
    verifySaved: async (): Promise<true> => true,
  };
  return {
    storage,
    port,
    stored: (): { value: DurableAuthoringState; version: number } => ({ value, version }),
  };
}
const settle = (): Promise<unknown> =>
  new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 15));
it('undo is a new compensating operation, preserves the unsent original and survives reopening', async (): Promise<void> => {
  const f = setup();
  const first = createAuthoringSync({
    initial: f.stored().value,
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    online: false,
  });
  await first.enqueue(draft('changed'), 'change', false);
  first.dispose();
  const restored = validateAuthoringRecord(f.stored(), scope);
  const sync = createAuthoringSync({
    initial: restored.value,
    restoredVersion: restored.version,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    online: false,
  });
  const originalOperation = f.stored().value.queue[0].operationId;
  expect(sync.snapshot().canUndo).toBe(true);
  expect(JSON.stringify(await sync.undo(false))).toContain('original');
  expect(f.stored().value.queue).toHaveLength(2);
  expect(f.stored().value.queue[0].operationId).toBe(originalOperation);
  expect(f.stored().value.queue[1].operationId).not.toBe(originalOperation);
  expect(sync.snapshot().canUndo).toBe(false);
  sync.setOnline(true);
  await settle();
  expect(f.port.save).toHaveBeenCalledTimes(2);
  const calls = vi.mocked(f.port.save).mock.calls;
  expect(calls[1][0].base?.revisionId).toBe('r2');
  expect(calls[1][0].retainDimensionValues).toBe(false);
  sync.dispose();
});
it('undo queries an unknown issued operation and never deletes or overwrites a conflict', async (): Promise<void> => {
  const f = setup();
  f.port.save = vi.fn<StableSavePort['save']>(
    async (command): Promise<{ status: 'unknown'; operationId: string }> => ({
      status: 'unknown',
      operationId: command.context.operationId,
    }),
  );
  const sync = createAuthoringSync({
    initial: f.stored().value,
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    retryDelays: [],
  });
  await sync.enqueue(draft('changed'), 'change', true);
  await settle();
  const before = structuredClone(f.stored().value.queue[0].command);
  await expect(sync.undo()).rejects.toThrow(/先核实/);
  expect(f.port.lookup).toHaveBeenCalledTimes(1);
  expect(f.stored().value.queue).toHaveLength(1);
  f.port.lookup = async (
    context,
  ): Promise<{
    status: 'rejected';
    operationId: string;
    code: string;
    message: string;
    retryable: false;
  }> => ({
    status: 'rejected',
    operationId: context.operationId,
    code: 'REVISION_CONFLICT',
    message: 'conflict',
    retryable: false,
  });
  await expect(sync.undo()).rejects.toThrow();
  expect(f.stored().value.queue[0].command).toEqual(before);
  expect(f.port.save).toHaveBeenCalledTimes(1);
  sync.dispose();
});
it('restoring an exact old revision saves a new operation against current base and keeps source content', async (): Promise<void> => {
  const f = setup();
  let actorId = 'alice';
  const old = normalizePageDocument(draft('historical').pageDocument);
  if (!old.ok) {
    throw Error('fixture');
  }
  const oldRef = { ...ref, revisionId: 'old' };
  const history: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, exactRead: true, history: true },
    getLatest: vi.fn(),
    getRevision: vi.fn(
      async (): Promise<HistoryRevision> => ({
        ...oldRef,
        document: old.document,
        revisionNumber: 1,
        baseRevisionId: null,
        contentHash: 'fixture',
        dataContextVersion: null,
        createdBy: '',
        createdAt: '',
      }),
    ),
    saveRevision: vi.fn(),
    listRevisions: vi.fn(
      async (): Promise<{
        snapshot: { pageId: string; revisionId: string; resourceId: string };
        revisions: Array<{ ref: { revisionId: string; pageId: string; resourceId: string } }>;
        nextCursor: null;
      }> => ({
        snapshot: ref,
        revisions: [{ ref: oldRef }],
        nextCursor: null,
      }),
    ),
  };
  const coordinator = createAuthoringCoordinator({
    port: history,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId, workspaceId: 'w' }),
  });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  await coordinator.restoreRevision(oldRef);
  await settle();
  expect(f.port.save).toHaveBeenCalledTimes(1);
  expect(vi.mocked(f.port.save).mock.calls[0][0]).toMatchObject({
    base: ref,
    document: old.document,
    description: '恢复历史修订 old',
  });
  expect(coordinator.requireSynchronizedRef().revisionId).toBe('r2');
  expect(old.document).toEqual(vi.mocked(f.port.save).mock.calls[0][0].document);
  await coordinator.restoreRevision(oldRef);
  await settle();
  // explicit restore is an action even for equal content
  expect(f.port.save).toHaveBeenCalledTimes(2);
  actorId = 'bob';
  await expect(coordinator.listHistory()).rejects.toThrow();
  await expect(coordinator.restoreRevision(oldRef)).rejects.toThrow();
  coordinator.dispose();
});
it('history rejects unavailable capabilities, wrong resources, changed snapshots and duplicate entries', async (): Promise<void> => {
  const f = setup();
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  await expect(coordinator.listHistory()).rejects.toThrow(/尚未开放页面历史/);
  await expect(coordinator.restoreRevision(ref)).rejects.toThrow(/尚未开放历史精确读取/);
  expect(port.getRevision).not.toHaveBeenCalled();
  coordinator.dispose();
  expect(
    (): RevisionHistoryPage =>
      validateHistoryPage({ snapshot: ref, revisions: [{ ref }, { ref }], nextCursor: null }, 'p'),
  ).toThrow();
  expect(
    (): RevisionHistoryPage =>
      validateHistoryPage({ snapshot: ref, revisions: [], nextCursor: 'next' }, 'p', {
        ...ref,
        revisionId: 'different',
      }),
  ).toThrow();
  expect(
    (): RevisionHistoryPage =>
      validateHistoryPage(
        { snapshot: ref, revisions: [{ ref: { ...ref, resourceId: 'wrong' } }], nextCursor: null },
        'p',
      ),
  ).toThrow();
});
it('late historical reads cannot overwrite a new manual operation or a switched identity', async (): Promise<void> => {
  const f = setup();
  let resolve!: (value: Awaited<ReturnType<AuthoringPort['getRevision']>>) => void;
  const port: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, exactRead: true },
    getLatest: vi.fn(),
    getRevision: vi.fn<AuthoringPort['getRevision']>(
      (): Promise<PageRevision> =>
        new Promise((done): void => {
          resolve = done;
        }),
    ),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  const restoring = coordinator.restoreRevision(ref);
  await settle();
  coordinator.replaceDraft(draft('new manual'));
  const parsed = normalizePageDocument(draft('old read').pageDocument);
  if (!parsed.ok) {
    throw Error('fixture');
  }
  resolve({
    ...ref,
    document: parsed.document,
    revisionNumber: 1,
    baseRevisionId: null,
    contentHash: 'fixture',
    dataContextVersion: null,
    createdBy: '',
    createdAt: '',
  });
  await expect(restoring).rejects.toThrow(/已变化/);
  expect(JSON.stringify(coordinator.snapshot().draft)).toContain('new manual');
  coordinator.dispose();
});
it('restore waits for unknown save resolution and rejects a mismatched exact revision without overwriting', async (): Promise<void> => {
  const f = setup();
  const parsed = normalizePageDocument(draft('history').pageDocument);
  if (!parsed.ok) {
    throw Error('fixture');
  }
  const port: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, exactRead: true },
    getLatest: vi.fn(),
    getRevision: vi.fn(
      async (): Promise<HistoryRevision> => ({
        ...ref,
        revisionId: 'wrong',
        document: parsed.document,
        revisionNumber: 1,
        baseRevisionId: null,
        contentHash: '',
        dataContextVersion: null,
        createdBy: '',
        createdAt: '',
      }),
    ),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  await expect(coordinator.restoreRevision(ref)).rejects.toThrow(/预览引用不匹配/);
  expect(JSON.stringify(coordinator.snapshot().draft)).toContain('original');
  f.port.save = vi.fn<StableSavePort['save']>(
    async (command): Promise<{ status: 'unknown'; operationId: string }> => ({
      status: 'unknown',
      operationId: command.context.operationId,
    }),
  );
  coordinator.replaceDraft(draft('unconfirmed'));
  await settle();
  vi.mocked(port.getRevision).mockClear();
  await expect(coordinator.restoreRevision(ref)).rejects.toThrow(/尚未完成同步/);
  expect(f.port.lookup).toHaveBeenCalledTimes(1);
  expect(port.getRevision).not.toHaveBeenCalled();
  coordinator.dispose();
});
it('identity changes during a paginated history read discard the returned page', async (): Promise<void> => {
  const f = setup();
  let actorId = 'alice';
  let resolve!: (value: Awaited<ReturnType<NonNullable<AuthoringPort['listRevisions']>>>) => void;
  const port: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, history: true },
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
    listRevisions: vi.fn<NonNullable<AuthoringPort['listRevisions']>>(
      (): Promise<RevisionHistoryPage> =>
        new Promise((done): void => {
          resolve = done;
        }),
    ),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId, workspaceId: 'w' }),
  });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  const reading = coordinator.listHistory();
  actorId = 'bob';
  resolve({ snapshot: ref, revisions: [{ ref }], nextCursor: null });
  await expect(reading).rejects.toThrow(/范围已变化/);
  coordinator.dispose();
});

it('undo of a chart type switch restores the exact hidden option tree', async (): Promise<void> => {
  const f = setup();
  const document = structuredClone(typeFixture);
  document.id = 'p';
  document.schemaVersion = '6.32';
  Object.assign(document.sections[0].components[0].props, {
    echartsOption: { color: ['#7c3aed'] },
  });
  const created = createCanvasAuthoringDraft(document);
  if (!created.ok) {
    throw Error(created.message);
  }
  const initial = { ...f.stored().value, draft: created.draft };
  const sync = createAuthoringSync({
    initial,
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    online: false,
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation((): void => {});
  const changed = changeComponentType(
    created.draft,
    { sectionId: 'main', componentId: 'region-tokens-bar-chart' },
    'lineChart',
  );
  if (!changed.ok) {
    throw Error(changed.message);
  }
  await sync.enqueue(changed.draft, 'change chart', false);
  const restored = await sync.undo(false);
  expect(restored).toEqual(created.draft);
  warn.mockRestore();
  sync.dispose();
});

it('authoring-sync delegates local undo history through the injectable HistoryController seam', async (): Promise<void> => {
  const f = setup();
  const baseController = createSingleStepHistoryController();
  const calls: string[] = [];
  const spyHistory: HistoryController = {
    canUndo: (state): boolean => baseController.canUndo(state),
    canRedo: (state): boolean => baseController.canRedo(state),
    record: (state, previousDraft): void => {
      calls.push('record');
      baseController.record(state, previousDraft);
    },
    peekUndo: (state): CanvasAuthoringDraft | null => {
      calls.push('peekUndo');
      return baseController.peekUndo(state);
    },
    applyUndo: (state, targetDraft): void => {
      calls.push('applyUndo');
      baseController.applyUndo(state, targetDraft);
    },
    peekRedo: (state): CanvasAuthoringDraft | null => baseController.peekRedo(state),
    applyRedo: (state, targetDraft): void => baseController.applyRedo(state, targetDraft),
    clear: (state): void => baseController.clear(state),
  };
  const sync = createAuthoringSync({
    initial: f.stored().value,
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    online: false,
    history: spyHistory,
  });
  expect(sync.snapshot().canUndo).toBe(false);
  await sync.enqueue(draft('edited'), 'edit', true);
  expect(sync.snapshot().canUndo).toBe(true);
  const undone = await sync.undo(true);
  expect(JSON.stringify(undone)).toContain('original');
  expect(sync.snapshot().canUndo).toBe(false);
  expect(calls).toEqual(['record', 'peekUndo', 'applyUndo']);
  sync.dispose();
});

function titleOf(value: ReturnType<typeof draft> | null | undefined): string {
  const sections = value?.pageDocument.sections as
    | Array<{ components?: Array<{ props?: { title?: string } }> }>
    | undefined;
  return String(sections?.[0]?.components?.[0]?.props?.title ?? '');
}

it('supports multi-step undo/redo and clears redo stack on a new edit after undo', async (): Promise<void> => {
  const f = setup();
  const sync = createAuthoringSync({
    manualSave: true,
    initial: { ...f.stored().value, format: 3, localDirty: false },
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  expect(sync.snapshot()).toMatchObject({ canUndo: false, canRedo: false });

  await sync.enqueue(draft('step-1'), 'step 1', true);
  await sync.enqueue(draft('step-2'), 'step 2', true);
  await sync.enqueue(draft('step-3'), 'step 3', true);
  expect(sync.snapshot()).toMatchObject({ canUndo: true, canRedo: false });
  expect(titleOf(f.stored().value.undoDraft)).toBe('step-2');

  expect(titleOf(await sync.undo())).toBe('step-2');
  expect(sync.snapshot()).toMatchObject({ canUndo: true, canRedo: true });
  expect(titleOf(f.stored().value.undoDraft)).toBe('step-1');

  expect(titleOf(await sync.undo())).toBe('step-1');
  expect(titleOf(f.stored().value.undoDraft)).toBe('original');

  expect(titleOf(await sync.undo())).toBe('original');
  expect(sync.snapshot()).toMatchObject({ canUndo: false, canRedo: true });
  expect(f.stored().value.undoDraft).toBeUndefined();
  expect(await sync.undo()).toBeNull();

  expect(titleOf(await sync.redo())).toBe('step-1');
  expect(sync.snapshot()).toMatchObject({ canUndo: true, canRedo: true });
  expect(titleOf(f.stored().value.undoDraft)).toBe('original');

  expect(titleOf(await sync.redo())).toBe('step-2');
  expect(titleOf(await sync.redo())).toBe('step-3');
  expect(sync.snapshot()).toMatchObject({ canUndo: true, canRedo: false });
  expect(await sync.redo()).toBeNull();

  expect(titleOf(await sync.undo())).toBe('step-2');
  expect(sync.snapshot().canRedo).toBe(true);
  await sync.enqueue(draft('branch-edit'), 'branch', true);
  expect(sync.snapshot()).toMatchObject({ canUndo: true, canRedo: false });
  expect(await sync.redo()).toBeNull();
  expect(titleOf(await sync.undo())).toBe('step-2');
  sync.dispose();
});

it('caps in-memory undo history at the default 30-step bound by dropping the oldest entries', async (): Promise<void> => {
  const f = setup();
  const sync = createAuthoringSync({
    manualSave: true,
    initial: { ...f.stored().value, format: 3, localDirty: false },
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    history: createMultiStepHistoryController(DEFAULT_HISTORY_MAX_STEPS),
  });
  for (let i = 1; i <= DEFAULT_HISTORY_MAX_STEPS + 5; i++) {
    await sync.enqueue(draft(`edit-${i}`), `edit ${i}`, true);
  }
  const undoneTitles: string[] = [];
  while (sync.snapshot().canUndo) {
    const result = await sync.undo();
    if (!result) {
      break;
    }
    undoneTitles.push(titleOf(result));
  }
  expect(undoneTitles).toHaveLength(DEFAULT_HISTORY_MAX_STEPS);
  expect(undoneTitles[0]).toBe('edit-34');
  expect(undoneTitles.at(-1)).toBe('edit-5');
  expect(sync.snapshot()).toMatchObject({ canUndo: false, canRedo: true });
  sync.dispose();
});

it('preserves multi-step undo/redo across manual save and marks localDirty again on undo/redo', async (): Promise<void> => {
  const f = setup();
  const sync = createAuthoringSync({
    manualSave: true,
    initial: { ...f.stored().value, format: 3, localDirty: false },
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  await sync.enqueue(draft('one'), 'one', true);
  await sync.enqueue(draft('two'), 'two', true);
  await sync.commit();
  expect(f.port.save).toHaveBeenCalledTimes(1);
  expect(sync.snapshot()).toMatchObject({ dirty: false, canUndo: true, canRedo: false });

  expect(titleOf(await sync.undo())).toBe('one');
  expect(sync.snapshot()).toMatchObject({ dirty: true, canUndo: true, canRedo: true });
  expect(f.stored().value.localDirty).toBe(true);

  expect(titleOf(await sync.undo())).toBe('original');
  expect(sync.snapshot()).toMatchObject({ dirty: true, canUndo: false, canRedo: true });

  expect(titleOf(await sync.redo())).toBe('one');
  expect(titleOf(await sync.redo())).toBe('two');
  expect(sync.snapshot()).toMatchObject({ dirty: true, canUndo: true, canRedo: false });
  expect(f.stored().value.localDirty).toBe(true);
  sync.dispose();
});

it('external rebase clears in-memory undo/redo stacks and persisted undoDraft', async (): Promise<void> => {
  const f = setup();
  const sync = createAuthoringSync({
    manualSave: true,
    initial: { ...f.stored().value, format: 3, localDirty: false },
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  await sync.enqueue(draft('one'), 'one', true);
  await sync.enqueue(draft('two'), 'two', true);
  await sync.undo();
  expect(sync.snapshot()).toMatchObject({ canUndo: true, canRedo: true });

  const rebasedDraft = draft('rebased');
  const parsed = normalizePageDocument(rebasedDraft.pageDocument);
  if (!parsed.ok) {
    throw Error('fixture');
  }
  await sync.rebase(
    {
      ...ref,
      revisionId: 'r9',
      revisionNumber: 9,
      document: parsed.document,
      baseRevisionId: 'r1',
      contentHash: 'h',
      dataContextVersion: null,
      createdAt: '',
      createdBy: '',
    },
    rebasedDraft,
  );
  expect(sync.snapshot()).toMatchObject({ canUndo: false, canRedo: false, dirty: false });
  expect(f.stored().value.undoDraft).toBeUndefined();
  expect(await sync.undo()).toBeNull();
  expect(await sync.redo()).toBeNull();
  sync.dispose();
});

it('reload recovery keeps one durable undo fallback step without changing format 3 and allows redo', async (): Promise<void> => {
  const f = setup();
  const first = createAuthoringSync({
    manualSave: true,
    initial: { ...f.stored().value, format: 3, localDirty: false },
    restoredVersion: 1,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  await first.enqueue(draft('step-1'), 'step 1', true);
  await first.enqueue(draft('step-2'), 'step 2', true);
  first.dispose();

  const restored = validateAuthoringRecord(f.stored(), scope);
  expect(restored.value.format).toBe(3);
  expect(titleOf(restored.value.undoDraft)).toBe('step-1');

  const second = createAuthoringSync({
    manualSave: true,
    initial: restored.value,
    restoredVersion: restored.version,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  expect(second.snapshot()).toMatchObject({ canUndo: true, canRedo: false });
  expect(titleOf(await second.undo())).toBe('step-1');
  expect(second.snapshot()).toMatchObject({ canUndo: false, canRedo: true, dirty: true });
  expect(validateAuthoringRecord(f.stored(), scope).value.undoDraft).toBeUndefined();

  expect(titleOf(await second.redo())).toBe('step-2');
  expect(second.snapshot()).toMatchObject({ canUndo: true, canRedo: false, dirty: true });
  expect(titleOf(validateAuthoringRecord(f.stored(), scope).value.undoDraft)).toBe('step-1');
  second.dispose();
});

it('拒绝资源标识缺失的标题回执时，不写工作副本也不清除撤销和重做历史', async (): Promise<void> => {
  const f = setup();
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    port: {
      capabilities: confirmedPageAssetCapabilities,
      getLatest: vi.fn(),
      getRevision: vi.fn(),
      saveRevision: vi.fn(),
    },
    identity: (): typeof scope => scope,
  });
  await f.storage.write(scope, 1, { ...f.stored().value, format: 3, localDirty: false });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  coordinator.replaceDraft(draft('one'));
  coordinator.replaceDraft(draft('two'));
  await coordinator.undo();
  expect(coordinator.snapshot().sync).toMatchObject({ canUndo: true, canRedo: true });
  const parsed = normalizePageDocument(draft('remote').pageDocument);
  if (!parsed.ok) {
    throw Error('fixture');
  }
  const before = structuredClone(f.stored());
  vi.mocked(f.storage.write).mockClear();
  const preparation = coordinator.beginPreparation();
  try {
    await expect(
      preparation.rebaseTitle(
        { pageId: 'p', revisionId: 'r2', revisionNumber: 2, document: parsed.document },
        '新标题',
      ),
    ).rejects.toThrow(/资源 ID 缺失/);
  } finally {
    preparation.release();
  }
  expect(f.storage.write).not.toHaveBeenCalled();
  expect(f.port.save).not.toHaveBeenCalled();
  expect(f.stored()).toEqual(before);
  expect(coordinator.snapshot()).toMatchObject({ ref, sync: { canUndo: true, canRedo: true } });
  expect(titleOf(coordinator.snapshot().draft)).toBe('one');
  await coordinator.redo();
  expect(titleOf(coordinator.snapshot().draft)).toBe('two');
  coordinator.dispose();
});

it('coordinator.redo enforces lease/identity gates and restoreRevision clears undo/redo history', async (): Promise<void> => {
  const f = setup();
  let actorId = 'alice';
  const old = normalizePageDocument(draft('historical').pageDocument);
  if (!old.ok) {
    throw Error('fixture');
  }
  const oldRef = { ...ref, revisionId: 'old' };
  const port: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, exactRead: true, history: true },
    getLatest: vi.fn(),
    getRevision: vi.fn(
      async (): Promise<HistoryRevision> => ({
        ...oldRef,
        document: old.document,
        revisionNumber: 1,
        baseRevisionId: null,
        contentHash: 'fixture',
        dataContextVersion: null,
        createdBy: '',
        createdAt: '',
      }),
    ),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId, workspaceId: 'w' }),
  });
  const initialRecord: DurableAuthoringState = {
    ...f.stored().value,
    format: 3,
    localDirty: false,
  };
  await f.storage.write(scope, 1, initialRecord);
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  await settle();

  coordinator.replaceDraft(draft('first'));
  coordinator.replaceDraft(draft('second'));
  await settle();
  await coordinator.undo();
  expect(titleOf(coordinator.snapshot().draft)).toBe('first');
  expect(coordinator.snapshot().sync).toMatchObject({ canUndo: true, canRedo: true });

  const preparation = coordinator.beginPreparation();
  await expect(coordinator.redo()).rejects.toThrow(/不能重做/);
  preparation.release();

  const lease = coordinator.beginLanguage(undefined, true);
  await expect(coordinator.redo()).rejects.toThrow(/不能重做/);
  lease.release();

  actorId = 'bob';
  await expect(coordinator.redo()).rejects.toThrow(/不能重做/);
  actorId = 'alice';

  await coordinator.redo();
  expect(titleOf(coordinator.snapshot().draft)).toBe('second');
  expect(coordinator.snapshot().sync).toMatchObject({ canUndo: true, canRedo: false });

  await coordinator.save();
  await settle();
  await coordinator.restoreRevision(oldRef);
  await settle();
  expect(titleOf(coordinator.snapshot().draft)).toBe('historical');
  expect(coordinator.snapshot().sync).toMatchObject({ canUndo: false, canRedo: false });
  coordinator.dispose();
});

it('same-page acceptSavedDraft clears stale redo and preserves previous draft as undo fallback', async (): Promise<void> => {
  const f = setup();
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  await f.storage.write(scope, 1, { ...f.stored().value, format: 3, localDirty: false });
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  await settle();

  coordinator.replaceDraft(draft('manual-1'));
  await settle();
  await coordinator.undo();
  await coordinator.save();
  await settle();
  await coordinator.redo();
  await coordinator.save();
  await settle();
  await coordinator.undo();
  await coordinator.save();
  await settle();
  expect(coordinator.snapshot().sync?.canRedo).toBe(true);

  const aiDoc = normalizePageDocument(draft('ai-saved').pageDocument);
  if (!aiDoc.ok) {
    throw Error('fixture');
  }
  expect(
    coordinator.acceptSavedDraft({
      draftId: 'ai-1',
      ref: { ...ref, revisionId: 'r99' },
      document: aiDoc.document,
    }),
  ).toBe(true);
  await settle();
  expect(titleOf(coordinator.snapshot().draft)).toBe('ai-saved');
  expect(coordinator.snapshot().sync).toMatchObject({ canUndo: true, canRedo: false });
  await coordinator.undo();
  expect(titleOf(coordinator.snapshot().draft)).toBe('original');
  coordinator.dispose();
});

it('resolveWorkbenchHistoryShortcut matches platform keys and never hijacks editable targets or blocked overlays', (): void => {
  const canvasTarget = { tagName: 'DIV', isContentEditable: false };
  const inputTarget = { tagName: 'INPUT', isContentEditable: false };
  const textareaTarget = { tagName: 'TEXTAREA', isContentEditable: false };
  const selectTarget = { tagName: 'SELECT', isContentEditable: false };
  const contentEditableChild = {
    tagName: 'SPAN',
    isContentEditable: false,
    closest: (selector: string): {} | null => (selector.includes('contenteditable') ? {} : null),
  };

  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'z',
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: canvasTarget,
      },
      false,
      true,
    ),
  ).toBe('undo');
  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'Z',
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
        target: canvasTarget,
      },
      false,
      true,
    ),
  ).toBe('redo');
  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'y',
        metaKey: false,
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        target: canvasTarget,
      },
      false,
      true,
    ),
  ).toBeNull();
  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'z',
        metaKey: false,
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        target: canvasTarget,
      },
      false,
      false,
    ),
  ).toBe('undo');
  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'z',
        metaKey: false,
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        target: canvasTarget,
      },
      false,
      false,
    ),
  ).toBe('redo');
  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'y',
        metaKey: false,
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        target: canvasTarget,
      },
      false,
      false,
    ),
  ).toBe('redo');

  for (const target of [inputTarget, textareaTarget, selectTarget, contentEditableChild]) {
    expect(
      resolveWorkbenchHistoryShortcut(
        {
          key: 'z',
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          target,
        },
        false,
        true,
      ),
    ).toBeNull();
  }
  expect(
    resolveWorkbenchHistoryShortcut(
      {
        key: 'z',
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: canvasTarget,
      },
      true,
      true,
    ),
  ).toBeNull();

  expect(
    resolveWorkbenchShortcut(
      {
        key: 's',
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: inputTarget,
      },
      false,
      true,
    ),
  ).toBe('save');
  expect(
    resolveWorkbenchShortcut(
      {
        key: 's',
        metaKey: false,
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        target: textareaTarget,
      },
      false,
      false,
    ),
  ).toBe('save');
  expect(
    resolveWorkbenchShortcut(
      {
        key: 'Escape',
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: canvasTarget,
      },
      false,
      true,
    ),
  ).toBe('deselect');
  expect(
    resolveWorkbenchShortcut(
      {
        key: 'Escape',
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: inputTarget,
      },
      false,
      true,
    ),
  ).toBeNull();

  const baseStore = {
    previewOpen: false,
    metadataOpen: false,
    settingsOpen: false,
    historyOpen: false,
    publicationOpen: false,
    parameterReviewOpen: false,
    dataStudioSlot: null,
    instanceState: { document: null, error: '', loading: false },
    loading: false,
    savePending: false,
  };
  expect(isWorkbenchHistoryShortcutBlocked(baseStore, true)).toBe(false);
  expect(isWorkbenchHistoryShortcutBlocked(baseStore, false)).toBe(true);
  expect(isWorkbenchHistoryShortcutBlocked({ ...baseStore, previewOpen: true }, true)).toBe(true);
  expect(isWorkbenchHistoryShortcutBlocked({ ...baseStore, metadataOpen: true }, true)).toBe(true);
  expect(isWorkbenchHistoryShortcutBlocked({ ...baseStore, settingsOpen: true }, true)).toBe(true);
  expect(
    isWorkbenchHistoryShortcutBlocked(
      {
        ...baseStore,
        dataStudioSlot: {
          slot: 'dataSource',
          slotLabel: '数据源',
          dataSourceId: 'ds1',
          sharedWith: [],
        },
      },
      true,
    ),
  ).toBe(true);
  expect(isWorkbenchHistoryShortcutBlocked({ ...baseStore, savePending: true }, true)).toBe(true);
});
