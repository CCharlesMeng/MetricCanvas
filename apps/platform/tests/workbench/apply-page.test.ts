import type { PageRevision, SavePageRevision } from '../../src/lib/page-assets/contract';
import { expect, it, vi } from 'vitest';
import {
  APPLY_PAGE_EVENT,
  listenForApplyPage,
  pageIdOf,
} from '../../src/lib/workbench/ai-bridge/apply-page';
import { createApplyPageFixture } from '../../src/lib/workbench/ai-bridge/apply-page-fixture';
import { createAuthoringCoordinator } from '../../src/lib/workbench/session/authoring-coordinator';
import {
  unavailableStableSave,
  type DurableAuthoringState,
  type DurableSaveCommand,
  type StrongSaveOutcome,
} from '../../src/lib/workbench/session/authoring-sync';
import { requireFixtureValue } from '../support/require-fixture-value';
import type { StoredRecord } from '../../src/lib/workbench/session/authoring-storage';

it('validates event payloads and removes the listener on disposal', async (): Promise<void> => {
  for (const detail of [
    null,
    [],
    {},
    { pageId: '' },
    { pageId: ' x' },
    { pageId: 'x\n' },
    { pageId: 'x'.repeat(513) },
    { pageId: 'p', extra: true },
  ]) {
    expect(pageIdOf(detail)).toBeNull();
  }
  expect(pageIdOf({ pageId: 'p' })).toBe('p');
  const target = new EventTarget();
  const onapply = vi.fn(async (): Promise<void> => {});
  const onerror = vi.fn();
  let identity = 'a';
  const stop = listenForApplyPage({
    target,
    onapply,
    onpreview: vi.fn(),
    onerror,
    captureIdentity: (): string => identity,
  });
  const send = (): boolean =>
    target.dispatchEvent(new CustomEvent(APPLY_PAGE_EVENT, { detail: { pageId: 'p' } }));
  send();
  await Promise.resolve();
  send();
  await Promise.resolve();
  expect(onapply).toHaveBeenCalledTimes(2);
  identity = 'b';
  send();
  await Promise.resolve();
  expect(onapply).toHaveBeenCalledTimes(2);
  identity = 'a';
  stop();
  send();
  await Promise.resolve();
  expect(onapply).toHaveBeenCalledTimes(2);
});

it('refreshes past a protected local snapshot and preserves the refreshed content in storage', async (): Promise<void> => {
  const { port } = createApplyPageFixture(new EventTarget());
  const revision = await port.getLatest('mock-page-001');
  const getLatest = vi.fn(async (): Promise<PageRevision> => structuredClone(revision));
  port.getLatest = getLatest;
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  let stored: StoredRecord<DurableAuthoringState> | null = null;
  coordinator.enableAutoSync({
    port: unavailableStableSave,
    storage: {
      async read(): Promise<StoredRecord<DurableAuthoringState> | null> {
        return structuredClone(stored);
      },
      async write(_scope, expected, value): Promise<number> {
        expect(expected).toBe(stored?.version ?? 0);
        stored = { version: expected + 1, value: structuredClone(value) };
        return stored.version;
      },
    },
  });
  await coordinator.load('mock-page-001');
  await vi.waitFor((): void => expect(coordinator.snapshot().sync?.protection).toBe('protected'));
  revision.revisionId = 'mock-r2';
  await coordinator.load('mock-page-001', { refreshCurrent: true });
  expect(getLatest).toHaveBeenCalledTimes(2);
  expect(coordinator.snapshot().ref?.revisionId).toBe('mock-r2');
  await coordinator.load('mock-page-001');
  expect(getLatest).toHaveBeenCalledTimes(2);
  expect(coordinator.snapshot().ref?.revisionId).toBe('mock-r2');
  coordinator.dispose();
});

it('preserves the page on foreign notifications, failed reads and unsaved edits', async (): Promise<void> => {
  const { port } = createApplyPageFixture(new EventTarget());
  const revision = await port.getLatest('mock-page-001');
  port.getLatest = vi.fn(async (): Promise<PageRevision> => revision);
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  await coordinator.load('mock-page-001', { refreshCurrent: true });
  await coordinator.load('foreign', { refreshCurrent: true });
  expect(coordinator.snapshot().error).toContain('通知属于其他页面');
  expect(coordinator.snapshot().error).not.toContain('身份已变化');
  expect(port.getLatest).toHaveBeenCalledTimes(1);
  port.getLatest = vi.fn(async (): Promise<never> => {
    throw Error('network failure');
  });
  await coordinator.load('mock-page-001', { refreshCurrent: true });
  expect(coordinator.snapshot().error).toContain('network failure');
  expect(coordinator.snapshot().ref?.revisionId).toBe('mock-r0');
  const draft = requireFixtureValue(coordinator.snapshot().draft, '当前工作副本');
  coordinator.replaceDraft(draft, 'edit', true);
  await coordinator.load('mock-page-001', { refreshCurrent: true });
  expect(port.getLatest).toHaveBeenCalledTimes(1);
  expect(coordinator.snapshot().dirty).toBe(true);
  expect(coordinator.snapshot().error).toContain('未保存修改');
  coordinator.dispose();
});

it('applies previewJson without reading or saving and gives it precedence over pageId', async (): Promise<void> => {
  const target = new EventTarget();
  const { port } = createApplyPageFixture(target);
  const { document } = await port.getLatest('mock-page-001');
  port.getLatest = vi.fn();
  port.saveRevision = vi.fn();
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  const onapply = vi.fn(async (): Promise<void> => {});
  const onerror = vi.fn();
  const stop = listenForApplyPage({
    target,
    onapply,
    onpreview: (value): void => {
      coordinator.applyPreview(value);
    },
    onerror,
    captureIdentity: (): string => 'a',
  });
  for (const previewJson of [document, JSON.stringify(document)]) {
    target.dispatchEvent(
      new CustomEvent(APPLY_PAGE_EVENT, { detail: { pageId: 'ignored', previewJson } }),
    );
    await Promise.resolve();
    expect(coordinator.snapshot().draft?.pageDocument).toEqual(document);
  }
  expect(onapply).not.toHaveBeenCalled();
  expect(port.getLatest).not.toHaveBeenCalled();
  expect(port.saveRevision).not.toHaveBeenCalled();
  expect(coordinator.snapshot().ref).toBeNull();
  for (const previewJson of [null, undefined, '{invalid', {}]) {
    target.dispatchEvent(
      new CustomEvent(APPLY_PAGE_EVENT, { detail: { pageId: 'fallback', previewJson } }),
    );
  }
  await vi.waitFor((): void => expect(onerror).toHaveBeenCalledTimes(4));
  expect(onapply).not.toHaveBeenCalled();
  expect(coordinator.snapshot().draft?.pageDocument).toEqual(document);
  stop();
  coordinator.dispose();
});

it('rejects applyPreview when manualSave working copy has unsaved manual edits', async (): Promise<void> => {
  const { port } = createApplyPageFixture(new EventTarget());
  const revision = await port.getLatest('mock-page-001');
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  await coordinator.load('mock-page-001');
  const current = requireFixtureValue(coordinator.snapshot().draft, '当前工作副本');
  const editedDoc = structuredClone(current.pageDocument);
  editedDoc.meta = { title: '本地未保存人工修改' };
  const editedDraft = {
    ...current,
    canvasDocument: structuredClone(editedDoc),
    pageDocument: editedDoc,
  };
  expect(coordinator.replaceDraft(editedDraft, '手工编辑')).toBe(true);
  expect(coordinator.snapshot().dirty).toBe(true);

  const incomingPreview = structuredClone(revision.document);
  incomingPreview.meta = { title: '外部覆盖预览' };
  expect((): boolean => coordinator.applyPreview(incomingPreview)).toThrow('未保存修改');
  expect(coordinator.snapshot().dirty).toBe(true);
  expect((coordinator.snapshot().draft?.pageDocument.meta as { title?: string })?.title).toBe(
    '本地未保存人工修改',
  );
  coordinator.dispose();
});

it('retains ref on same-page applyPreview and sends baseRevisionId for update', async (): Promise<void> => {
  const { port } = createApplyPageFixture(new EventTarget());
  const revision = await port.getLatest('mock-page-001');
  const updatedDoc = structuredClone(revision.document);
  updatedDoc.meta = { title: 'AI 更新内容' };
  const saveRevision = vi.fn(
    async (_pageId: string, _input: SavePageRevision): Promise<PageRevision> => ({
      ...revision,
      document: structuredClone(updatedDoc),
      revisionId: 'mock-r2',
      revisionNumber: 2,
    }),
  );
  port.saveRevision = saveRevision;
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  await coordinator.load('mock-page-001');
  const beforeRef = requireFixtureValue(coordinator.snapshot().ref, '已有页面基线 ref');
  expect(beforeRef.revisionId).toBe('mock-r0');

  expect(coordinator.applyPreview(updatedDoc)).toBe(true);
  expect(coordinator.snapshot().ref).toEqual(beforeRef);

  const outcome = await coordinator.save();
  expect(outcome?.status).toBe('saved');
  expect(saveRevision).toHaveBeenCalledTimes(1);
  expect(saveRevision.mock.calls[0]?.[1]).toMatchObject({
    baseRevisionId: 'mock-r0',
    resourceId: beforeRef.resourceId,
  });
  coordinator.dispose();
});

it('clears ref on cross-page applyPreview and sends null baseRevisionId for creation', async (): Promise<void> => {
  const { port } = createApplyPageFixture(new EventTarget());
  const revision = await port.getLatest('mock-page-001');
  const newDoc = structuredClone(revision.document);
  newDoc.id = 'brand-new-page';
  const saveRevision = vi.fn(
    async (_pageId: string, _input: SavePageRevision): Promise<PageRevision> => ({
      pageId: 'brand-new-page',
      resourceId: 'new-resource',
      revisionId: 'new-rev-1',
      revisionNumber: 1,
      document: structuredClone(newDoc),
      baseRevisionId: null,
      contentHash: '',
      dataContextVersion: null,
      createdBy: '',
      createdAt: '',
    }),
  );
  port.saveRevision = saveRevision;
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  await coordinator.load('mock-page-001');
  expect(coordinator.snapshot().ref).not.toBeNull();

  expect(coordinator.applyPreview(newDoc)).toBe(true);
  expect(coordinator.snapshot().ref).toBeNull();

  const outcome = await coordinator.save();
  expect(outcome?.status).toBe('saved');
  expect(saveRevision).toHaveBeenCalledTimes(1);
  expect(saveRevision.mock.calls[0]?.[1].baseRevisionId).toBeNull();
  coordinator.dispose();
});

it('preserves base ref through manualSave sync commit after same-page applyPreview', async (): Promise<void> => {
  const { port } = createApplyPageFixture(new EventTarget());
  const revision = await port.getLatest('mock-page-001');
  const updatedDoc = structuredClone(revision.document);
  updatedDoc.meta = { title: 'AI 同步更新内容' };
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
  });
  const saveCommand = vi.fn(
    async (command: DurableSaveCommand): Promise<StrongSaveOutcome> => ({
      status: 'saved',
      operationId: command.context.operationId,
      ref: {
        pageId: command.pageId,
        resourceId: command.base?.resourceId ?? 'unexpected-new-resource',
        revisionId: 'mock-r2',
      },
      base: command.base,
      contentHash: '',
      canonicalization: 'canonical-json-v1',
      revisionNumber: 2,
    }),
  );
  let stored: StoredRecord<DurableAuthoringState> | null = null;
  coordinator.enableAutoSync({
    port: {
      ...unavailableStableSave,
      stableSave: true,
      delivery: 'single',
      save: saveCommand,
      verifySaved: async (): Promise<boolean> => true,
    },
    storage: {
      async read(): Promise<StoredRecord<DurableAuthoringState> | null> {
        return structuredClone(stored);
      },
      async write(_scope, expected, value): Promise<number> {
        expect(expected).toBe(stored?.version ?? 0);
        stored = { version: expected + 1, value: structuredClone(value) };
        return stored.version;
      },
    },
  });
  await coordinator.load('mock-page-001');
  await vi.waitFor((): void => expect(coordinator.snapshot().sync?.protection).toBe('protected'));
  const beforeRef = requireFixtureValue(coordinator.snapshot().ref, '已有页面基线 ref');

  expect(coordinator.applyPreview(updatedDoc)).toBe(true);
  await vi.waitFor((): void => {
    expect(coordinator.snapshot().dirty).toBe(true);
    expect(coordinator.snapshot().sync?.base).toEqual(beforeRef);
  });

  await coordinator.save();
  expect(saveCommand).toHaveBeenCalledTimes(1);
  expect(saveCommand.mock.calls[0]?.[0].base).toEqual(beforeRef);
  coordinator.dispose();
});
