import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageRevision } from '../../src/lib/page-assets/contract';
import {
  type AuthoringPort,
  confirmedPageAssetCapabilities,
  createAuthoringCoordinator,
} from '../../src/lib/workbench/session/authoring-coordinator';
import {
  applyWorkbenchComponentEdit,
  applyWorkbenchDraftResult,
  applyWorkbenchDocumentEdit,
  applyWorkbenchReportDateEdit,
  changeWorkbenchComponentType,
  executeWorkbenchSaveRevision,
  handleWorkbenchNoticeAction,
  moveWorkbenchComponentFromList,
  redoWorkbenchEdit,
  reloadWorkbenchPage,
  selectWorkbenchComponentFromList,
  undoWorkbenchEdit,
  applyWorkbenchPropertyEdit,
  commitWorkbenchPageTitle,
  directPublishWorkbench,
  dispatchWorkbenchAuthoringIntent,
  readWorkbenchSavedPreview,
} from '../../src/lib/workbench/workbench-actions';
import {
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MAX,
  CHAT_WIDTH_MIN,
  WorkbenchStore,
} from '../../src/lib/workbench/workbench-store.svelte';
import { startWorkbenchAutoSave } from '../../src/lib/workbench/workbench-autosave';
import { unavailableStableSave } from '../../src/lib/workbench/session/authoring-sync';
import { buildWorkbenchNotices } from '../../src/lib/workbench/workbench-notices';
import documentFixture from './fixtures/document-edit.json';
import { requireFixtureValue } from '../support/require-fixture-value';

function fixtureRevision(id = 'r1', revisionNumber = 1, isDraft = true): PageRevision {
  const doc = structuredClone(documentFixture) as unknown as PageRevision['document'];
  return {
    pageId: String(doc.id),
    resourceId: 'res-store-1',
    revisionId: id,
    revisionNumber,
    isDraft,
    document: doc,
    baseRevisionId: null,
    contentHash: '',
    dataContextVersion: null,
    createdBy: 'tester',
    createdAt: '2026-12-04T00:00:00Z',
  };
}

interface StoreFixture {
  store: WorkbenchStore;
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
  port: AuthoringPort;
  revision: PageRevision;
  unsubscribe: () => void;
}

function setupStore(options?: { settingsOpen?: boolean }): StoreFixture {
  const revision = fixtureRevision();
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(async (): Promise<PageRevision> => revision),
    getRevision: vi.fn(async (): Promise<PageRevision> => revision),
    saveRevision: vi.fn<AuthoringPort['saveRevision']>(
      async (_pageId, input): Promise<PageRevision> => ({
        ...fixtureRevision('r2', 2, true),
        document: structuredClone(input.document) as PageRevision['document'],
      }),
    ),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: 'tester',
      workspaceId: 'ws-1',
    }),
    operationId: (): string => 'op-store-1',
  });
  const store = new WorkbenchStore(coordinator, options);
  const unsubscribe = coordinator.subscribe((snapshot): void => {
    store.authoring = snapshot;
  });
  return {
    store,
    coordinator,
    port,
    revision,
    unsubscribe,
  };
}

describe('WorkbenchStore 响应式状态与派生投影', (): void => {
  it('按初始快照与配置项构建，并随 authoring/cloudState 派生保存门控与标题', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore({ settingsOpen: true });
    expect(store.settingsOpen).toBe(true);
    expect(store.currentDraft).toBeNull();
    expect(store.displayTitle).toBe('新建页面');
    expect(store.savePending).toBe(false);
    expect(store.saveBlocked).toBe(false);
    expect(store.saveNotice).toBe('');

    await coordinator.load(revision.pageId);
    expect(store.currentDraft).not.toBeNull();
    expect(store.baseRevisionId).toBe('r1');
    expect(store.displayTitle).toBe('ask-transient-0badc0de');
    expect(store.titleIsBound).toBe(false);
    expect(store.pageModel?.components.length).toBeGreaterThan(0);

    store.cloudState = { phase: 'preparing', message: '准备中' };
    expect(store.savePending).toBe(true);
    expect(store.saveBlocked).toBe(true);

    store.cloudState = null;
    expect(store.savePending).toBe(false);
    expect(store.saveBlocked).toBe(false);

    await coordinator.save();
    expect(store.saveNotice).toBe('已保存修订 R2');

    unsubscribe();
    coordinator.dispose();
  });

  async function verifyPreviewControls(
    store: WorkbenchStore,
    revision: PageRevision,
  ): Promise<void> {
    store.togglePreview();
    expect(store.previewOpen).toBe(true);
    expect(store.previewRef).toBeNull();

    store.setPreviewSource('saved');
    expect(store.previewRef).toEqual(store.authoring.ref);

    revision.document.meta = { title: '已存页' };
    await readWorkbenchSavedPreview(store, revision.pageId, revision.revisionId);
    expect(store.savedPreviewTitle).toBe('已存页');
    expect(store.savedPreviewNumber).toBe(1);
    expect(store.savedPreviewStatus).toBe('草稿');

    store.setPreviewSource('working');
    expect(store.previewRef).toBeNull();
    expect(store.savedPreviewTitle).toBe('');
    expect(store.savedPreviewNumber).toBeUndefined();
    expect(store.savedPreviewStatus).toBeUndefined();

    store.exitPreview();
    expect(store.previewOpen).toBe(false);
    expect(store.previewRef).toBeNull();
  }

  function verifyPanelLayoutControls(store: WorkbenchStore): void {
    expect(store.chatCollapsed).toBe(false);
    expect(store.inspectorCollapsed).toBe(true);
    expect(store.chatWidth).toBe(CHAT_WIDTH_DEFAULT);
    store.setChatWidth(560, 1400);
    expect(store.chatWidth).toBe(560);
    store.setChatWidth(999, 1400);
    expect(store.chatWidth).toBe(CHAT_WIDTH_MAX);
    store.setChatWidth(100, 1400);
    expect(store.chatWidth).toBe(CHAT_WIDTH_MIN);
    store.resetChatWidth();
    expect(store.chatWidth).toBe(CHAT_WIDTH_DEFAULT);

    store.toggleChatPanel();
    store.toggleInspectorPanel();
    expect(store.chatCollapsed).toBe(true);
    expect(store.inspectorCollapsed).toBe(false);
    store.toggleChatPanel();
    store.toggleInspectorPanel();
    expect(store.chatCollapsed).toBe(false);
    expect(store.inspectorCollapsed).toBe(true);

    store.openInspectorPanel();
    expect(store.inspectorCollapsed).toBe(false);
    store.toggleInspectorPanel();
    expect(store.inspectorCollapsed).toBe(true);

    store.workbenchElement = { clientWidth: 640 } as unknown as HTMLDivElement;
    store.openInspectorPanel();
    expect(store.mobilePanel).toBe('inspector');
    expect(store.inspectorCollapsed).toBe(true);
    store.workbenchElement = undefined;
    store.closeMobilePanel();

    expect(store.mobilePanel).toBeNull();
    store.toggleMobilePanel('chat');
    expect(store.mobilePanel).toBe('chat');
    store.toggleMobilePanel('inspector');
    expect(store.mobilePanel).toBe('inspector');
    store.closeMobilePanel();
    expect(store.mobilePanel).toBeNull();
  }

  it('选中组件后派生视图、候选类型、布局跨度、字段清单与属性控件，并支持预览与数据槽辅助', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);

    const first = requireFixtureValue(store.pageModel, '当前页面模型').components[0];
    store.selectedComponent = { sectionId: 'main', componentId: first.componentId };
    expect(store.selectedView?.componentId).toBe(first.componentId);
    expect(store.selectedSpan).toBe(12);
    expect(store.selectedColumnCount).toBe(12);
    expect(store.selectedFieldRows.length).toBeGreaterThan(0);
    expect(store.typeCandidates.length).toBeGreaterThan(0);
    expect(store.inspectorProperties.length).toBeGreaterThan(0);

    await verifyPreviewControls(store, revision);
    verifyPanelLayoutControls(store);

    store.dataStudioSlot = {
      slot: 'main',
      slotLabel: '主数据源',
      dataSourceId: 'region-tokens',
      sharedWith: [{ componentId: 'c2', title: '组件 2' }],
    };
    store.rebindDataStudioSlot('region_tokens_copy');
    expect(store.dataStudioSlot?.dataSourceId).toBe('region_tokens_copy');
    expect(store.dataStudioSlot?.sharedWith).toEqual([]);

    unsubscribe();
    coordinator.dispose();
  });
});

describe('workbench-actions 直接读写 WorkbenchStore', (): void => {
  it('标题编辑、意图分发与属性编辑直接通过 Store 完成，并遵守 savePending 与 flushingInput 门控', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);

    store.cloudState = { phase: 'preparing', message: '准备中' };
    commitWorkbenchPageTitle(store, '被阻塞的标题');
    expect(store.displayTitle).toBe('ask-transient-0badc0de');

    store.flushingInput = true;
    commitWorkbenchPageTitle(store, '刷新中写入标题');
    expect(store.displayTitle).toBe('刷新中写入标题');
    store.flushingInput = false;
    store.cloudState = null;

    applyWorkbenchDocumentEdit(store, { ok: false, message: '模拟改写失败' });
    expect(store.editError).toBe('模拟改写失败');

    const target = requireFixtureValue(store.pageModel, '当前页面模型').components[0];
    expect(store.inspectorCollapsed).toBe(true);
    store.togglePreview();
    dispatchWorkbenchAuthoringIntent(store, {
      type: 'select_component',
      locator: { sectionId: 'main', componentId: target.componentId },
    });
    expect(store.inspectorCollapsed).toBe(true);

    store.exitPreview();
    dispatchWorkbenchAuthoringIntent(store, {
      type: 'select_component',
      locator: { sectionId: 'main', componentId: target.componentId },
    });
    expect(store.selectedComponent?.componentId).toBe(target.componentId);
    expect(store.inspectorCollapsed).toBe(false);

    store.toggleInspectorPanel();
    expect(store.inspectorCollapsed).toBe(true);
    dispatchWorkbenchAuthoringIntent(store, {
      type: 'select_component',
      locator: { sectionId: 'main', componentId: target.componentId },
    });
    expect(store.inspectorCollapsed).toBe(false);

    dispatchWorkbenchAuthoringIntent(store, {
      type: 'edit_component',
      locator: { sectionId: 'main', componentId: target.componentId },
      edit: { title: '新图表标题' },
    });
    expect(store.selectedView?.title).toBe('新图表标题');
    expect(store.editError).toBe('');

    store.togglePreview();
    expect(
      applyWorkbenchPropertyEdit(store, { kind: 'property', name: 'stacked', value: true }),
    ).toBe('页面当前不可编辑。');

    store.exitPreview();
    expect(
      applyWorkbenchPropertyEdit(store, { kind: 'property', name: 'stacked', value: true }),
    ).toBeUndefined();

    unsubscribe();
    coordinator.dispose();
  });

  it('readWorkbenchSavedPreview 回填已保存修订元信息，目标变化时拒绝读取', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);

    await expect(readWorkbenchSavedPreview(store, revision.pageId, 'r1')).rejects.toThrow(
      '预览目标已变化',
    );

    store.setPreviewSource('saved');
    const loaded = await readWorkbenchSavedPreview(store, revision.pageId, 'r1');
    expect(loaded.revisionId).toBe('r1');
    expect(store.previewOpen).toBe(false);
    expect(store.savedPreviewTitle).toBe('ask-transient-0badc0de');
    expect(store.savedPreviewNumber).toBe(1);
    expect(store.savedPreviewStatus).toBe('草稿');

    unsubscribe();
    coordinator.dispose();
  });

  it('恢复预览 A→B→A 和同目标重读时，最晚到达的旧请求不能回填', async (): Promise<void> => {
    const { store, coordinator, port, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const a = requireFixtureValue(store.authoring.ref, '修订 A');
    const b = { ...a, revisionId: 'r2' };
    const read = (): Promise<PageRevision> =>
      readWorkbenchSavedPreview(store, a.pageId, a.revisionId);
    let resolve!: (value: PageRevision) => void;
    const late = new Promise<PageRevision>((done): void => {
      resolve = done;
    });
    vi.mocked(port.getRevision)
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce(fixtureRevision('r2', 2, false));
    store.openRecoveryPreview(a);
    const first = read();
    store.openRecoveryPreview(b);
    await readWorkbenchSavedPreview(store, b.pageId, b.revisionId);
    expect(store.savedPreviewNumber).toBe(2);
    expect(store.savedPreviewStatus).toBe('已发布');
    store.openRecoveryPreview(a);
    expect(store.savedPreviewNumber).toBeUndefined();
    expect(store.savedPreviewTitle).toBe('');
    vi.mocked(port.getRevision).mockReturnValueOnce(late);
    const second = read();
    await read();
    resolve(fixtureRevision('r1', 9, false));
    await expect(first).rejects.toThrow('预览目标已变化');
    await expect(second).rejects.toThrow('预览目标已变化');
    expect(store.savedPreviewNumber).toBe(1);
    expect(store.savedPreviewStatus).toBe('草稿');
    expect(Object.isFrozen(store.previewRef)).toBe(true);
    unsubscribe();
    coordinator.dispose();
  });

  it.each(['退出', '取消', '卸载', '切换工作范围'])(
    '%s 后在途预选请求不能回填',
    async (action): Promise<void> => {
      const { store, coordinator, revision, unsubscribe } = setupStore();
      await coordinator.load(revision.pageId);
      store.setPreviewSource('saved');
      const controller = new AbortController();
      const pending = readWorkbenchSavedPreview(store, revision.pageId, 'r1', controller.signal);
      if (action === '退出') {
        store.exitPreview();
      }
      if (action === '取消') {
        controller.abort();
      }
      if (action === '卸载') {
        coordinator.dispose();
      }
      if (action === '切换工作范围') {
        await coordinator.load(revision.pageId);
      }
      await expect(pending).rejects.toThrow('预览');
      expect(store.previewOpen).toBe(false);
      expect(store.savedPreviewNumber).toBeUndefined();
      expect(store.savedPreviewTitle).toBe('');
      unsubscribe();
      coordinator.dispose();
    },
  );

  it('发布确认期间工作范围变化或工作台关闭均取消发布', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const publish = vi.spyOn(coordinator, 'publish').mockResolvedValue(undefined);
    const pending = directPublishWorkbench(store);
    await coordinator.load(revision.pageId, { refreshCurrent: true });
    requireFixtureValue(store.confirmations.pending, '旧版本发布确认').answer(true);
    await pending;
    expect(publish).not.toHaveBeenCalled();
    const next = directPublishWorkbench(store);
    store.closeConfirmations();
    await next;
    expect(store.confirmations.pending).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    unsubscribe();
    coordinator.dispose();
  });

  it('直接发布期间阻止手动保存，迟到的失败不覆盖新的页面错误', async (): Promise<void> => {
    const { store, coordinator, revision, port, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    let rejectPublish!: (reason: Error) => void;
    const publish = vi.spyOn(coordinator, 'publish').mockImplementationOnce(
      (): Promise<void> =>
        new Promise((_resolve, reject): void => {
          rejectPublish = reject;
        }),
    );
    const pending = directPublishWorkbench(store);
    requireFixtureValue(store.confirmations.pending, '发布确认').answer(true);
    await Promise.resolve();
    expect(publish).toHaveBeenCalledOnce();
    expect(store.directPublishing).toBe(true);
    await executeWorkbenchSaveRevision(store);
    expect(port.saveRevision).not.toHaveBeenCalled();
    store.saveFeedback.reportError('新的页面错误');
    rejectPublish(new Error('先前发布失败'));
    await pending;
    expect(store.saveError).toBe('新的页面错误');
    expect(store.directPublishing).toBe(false);
    unsubscribe();
    coordinator.dispose();
  });

  it('directPublishWorkbench 使用工作台对话框：取消时不发布，确认后调用发布并捕获失败', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const publishSpy = vi.spyOn(coordinator, 'publish').mockResolvedValue(undefined);
    const confirmMock = vi.spyOn(store.confirmations, 'request');
    const cancelled = directPublishWorkbench(store);
    expect(confirmMock).toHaveBeenCalledWith(
      store,
      'publish',
      '发布当前页面？后续保存编辑会将当前记录改为草稿。',
    );
    const request = requireFixtureValue(store.confirmations.pending, '发布确认');
    expect(request.message).toBe('发布当前页面？后续保存编辑会将当前记录改为草稿。');
    request.answer(false);
    await cancelled;
    expect(publishSpy).not.toHaveBeenCalled();

    store.saveFeedback.reportError('旧错误');
    const submitted = directPublishWorkbench(store);
    await directPublishWorkbench(store);
    expect(confirmMock).toHaveBeenCalledTimes(2);
    request.answer(true);
    const second = requireFixtureValue(store.confirmations.pending, '第二次发布确认');
    expect(second).not.toBe(request);
    second.answer(true);
    second.answer(true);
    await submitted;
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(store.saveError).toBe('');

    publishSpy.mockRejectedValueOnce(new Error('发布失败'));
    const failed = directPublishWorkbench(store);
    requireFixtureValue(store.confirmations.pending, '发布确认').answer(true);
    await failed;
    expect(publishSpy).toHaveBeenCalledTimes(2);
    expect(store.saveError).toBe('发布失败');

    unsubscribe();
    coordinator.dispose();
  });
});

afterEach((): void => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('工作台工作副本与保存状态', (): void => {
  const locator = { sectionId: 'main', componentId: 'region-tokens-bar-chart' };
  const move = {
    type: 'move_component',
    locator,
    destination: { sectionId: 'main', index: 2 },
  } as const;
  const edit = { kind: 'property', name: 'stacked', value: true } as const;

  it('未打开工作副本时不执行选择、修改、移动和保存', async (): Promise<void> => {
    const { coordinator, store, port, unsubscribe } = setupStore();
    const save = vi.spyOn(coordinator, 'save');
    selectWorkbenchComponentFromList(store, locator.componentId);
    applyWorkbenchDraftResult(store, { ok: false, message: '没有页面' });
    applyWorkbenchComponentEdit(store, { title: '不会写入' });
    applyWorkbenchReportDateEdit(store, { filterId: 'date', remove: true });
    moveWorkbenchComponentFromList(store, move);
    dispatchWorkbenchAuthoringIntent(store, move);
    changeWorkbenchComponentType(store, 'table');
    expect(applyWorkbenchPropertyEdit(store, edit)).toBe('页面当前不可编辑。');
    await executeWorkbenchSaveRevision(store);
    expect(save).not.toHaveBeenCalled();
    expect(port.saveRevision).not.toHaveBeenCalled();
    expect(store.selectedComponent).toBeNull();
    expect(store.editError).toBe('');
    unsubscribe();
    coordinator.dispose();
  });

  it('移动和删除后按组件身份维护选择，撤销重做时清除过时错误', async (): Promise<void> => {
    const { coordinator, store, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    expect(applyWorkbenchPropertyEdit(store, edit)).toBe('请先选择组件。');
    selectWorkbenchComponentFromList(store, locator.componentId);
    expect(store.selectedComponent).toEqual(locator);
    const before = store.currentDraft;
    dispatchWorkbenchAuthoringIntent(store, move);
    expect(store.pageModel?.components.at(-1)?.componentId).toBe(locator.componentId);
    expect(store.selectedComponent).toEqual(locator);
    const moved = store.currentDraft;
    if (!before || !moved) {
      throw new Error('缺少前后草稿');
    }
    await undoWorkbenchEdit(store);
    expect(store.editError).toContain('不能撤销');
    expect(store.currentDraft).toBe(moved);
    vi.spyOn(coordinator, 'undo').mockImplementationOnce(async (): Promise<void> => {
      coordinator.replaceDraft(before);
    });
    vi.spyOn(coordinator, 'redo').mockImplementationOnce(async (): Promise<void> => {
      coordinator.replaceDraft(moved);
    });
    await undoWorkbenchEdit(store);
    expect(store.currentDraft?.canvasDocument).toEqual(before?.canvasDocument);
    expect(store.editError).toBe('');
    await redoWorkbenchEdit(store);
    expect(store.pageModel?.components.at(-1)?.componentId).toBe(locator.componentId);
    moveWorkbenchComponentFromList(store, {
      ...move,
      destination: { sectionId: 'main', index: 0 },
    });
    expect(store.pageModel?.components[0]?.componentId).toBe(locator.componentId);
    dispatchWorkbenchAuthoringIntent(store, { type: 'delete_component', locator });
    expect(store.selectedComponent).toBeNull();
    expect(store.pageModel?.components).toHaveLength(1);
    unsubscribe();
    coordinator.dispose();
  });

  it('只在刷新输入时接收保存期间的编辑，保留选中组件的最新标题', async (): Promise<void> => {
    const { coordinator, store, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    store.selectedComponent = locator;
    store.cloudState = { phase: 'preparing', message: '准备中' };
    const before = store.currentDraft;
    dispatchWorkbenchAuthoringIntent(store, move);
    applyWorkbenchComponentEdit(store, { title: '忽略编辑' });
    applyWorkbenchDraftResult(store, { ok: false, message: '忽略错误' });
    changeWorkbenchComponentType(store, 'table');
    expect(store.currentDraft).toBe(before);
    expect(store.editError).toBe('');
    store.flushingInput = true;
    applyWorkbenchDraftResult(store, { ok: false, message: '待处理错误' });
    expect(store.editError).toBe('待处理错误');
    applyWorkbenchComponentEdit(store, { title: '确认标题' });
    expect(store.selectedView?.title).toBe('确认标题');
    expect(store.editError).toBe('');
    store.flushingInput = false;
    store.cloudState = null;
    const failure = applyWorkbenchPropertyEdit(store, {
      kind: 'series-label',
      index: 99,
      value: '不存在',
    });
    expect(failure).toBeTruthy();
    expect(store.editError).toBe(failure);
    unsubscribe();
    coordinator.dispose();
  });

  it('保存、重试、管理和分别关闭错误只调用相应入口', async (): Promise<void> => {
    const { coordinator, store, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const save = vi.spyOn(coordinator, 'save');
    const retry = vi.spyOn(coordinator, 'retrySync');
    const manage = vi.fn();
    store.saveFeedback.reportError('写入失败');
    store.editError = '编辑失败';
    await handleWorkbenchNoticeAction(store, 'dismiss-edit');
    expect(store.saveError).toBe('写入失败');
    expect(store.editError).toBe('');
    await handleWorkbenchNoticeAction(store, 'dismiss-save');
    expect(store.saveError).toBe('');
    await handleWorkbenchNoticeAction(store, 'retry-sync');
    await handleWorkbenchNoticeAction(store, 'go-manage', null, manage);
    expect(manage).toHaveBeenCalledOnce();
    expect(retry).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    await handleWorkbenchNoticeAction(store, 'save');
    expect(save).toHaveBeenCalledOnce();
    unsubscribe();
    coordinator.dispose();
  });

  it('刷新有明确版本目标时加载当前记录，缺少目标时请求刷新窗口', async (): Promise<void> => {
    const { coordinator, store, revision, unsubscribe } = setupStore();
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    await handleWorkbenchNoticeAction(store, 'reload-latest');
    await handleWorkbenchNoticeAction(store, 'refresh-window');
    expect(reload).toHaveBeenCalledTimes(2);
    await coordinator.load(revision.pageId);
    const load = vi.spyOn(coordinator, 'load');
    store.editError = '过时错误';
    await reloadWorkbenchPage(store, 'ignored');
    expect(load).toHaveBeenCalledWith(revision.pageId, { resourceId: revision.resourceId });
    expect(store.editError).toBe('');
    expect(reload).toHaveBeenCalledTimes(2);
    unsubscribe();
    coordinator.dispose();
  });

  it('撤销和重做失败保留草稿，非 Error 拒绝也显示原因', async (): Promise<void> => {
    const { coordinator, store, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const original = store.currentDraft;
    vi.spyOn(coordinator, 'undo').mockRejectedValueOnce('撤销冲突');
    vi.spyOn(coordinator, 'redo').mockRejectedValueOnce(new Error('重做冲突'));
    await undoWorkbenchEdit(store);
    expect(store.editError).toBe('撤销冲突');
    await redoWorkbenchEdit(store);
    expect(store.editError).toBe('重做冲突');
    expect(store.currentDraft).toBe(original);
    unsubscribe();
    coordinator.dispose();
  });

  it('手动保存已完成后，晚到的自动保存回调不能改写反馈', async (): Promise<void> => {
    vi.useFakeTimers();
    const { store, coordinator, revision, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const stop = startWorkbenchAutoSave({
      store,
      stableSavePort: unavailableStableSave,
      isDisposed: (): boolean => false,
    });
    try {
      let finish!: () => void;
      const save = vi.spyOn(coordinator, 'save').mockImplementationOnce(
        (): Promise<null> =>
          new Promise((resolve): void => {
            finish = (): void => resolve(null);
          }),
      );
      commitWorkbenchPageTitle(store, '手动确认');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(store.silentAutoSave).toBe(true);
      await executeWorkbenchSaveRevision(store);
      expect(store.silentAutoSave).toBe(false);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.autoSavedLabel).toBe('');
      expect(store.silentAutoSave).toBe(false);
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      unsubscribe();
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it('仅停止自动保存也会使在途反馈失效，不影响已发出的保存请求', async (): Promise<void> => {
    vi.useFakeTimers();
    const { store, coordinator, revision, port, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);
    const stop = startWorkbenchAutoSave({
      store,
      stableSavePort: unavailableStableSave,
      isDisposed: (): boolean => false,
    });
    try {
      let finish!: () => void;
      vi.mocked(port.saveRevision).mockImplementationOnce(
        (_pageId, input): Promise<PageRevision> =>
          new Promise((resolve): void => {
            finish = (): void =>
              resolve({
                ...fixtureRevision('r2', 2),
                document: input.document as PageRevision['document'],
              });
          }),
      );
      commitWorkbenchPageTitle(store, '停止前发出');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(store.silentAutoSave).toBe(true);
      stop();
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.authoring.ref?.revisionId).toBe('r2');
      expect(store.autoSavedLabel).toBe('');
      expect(store.silentAutoSave).toBe(false);
      expect(port.saveRevision).toHaveBeenCalledOnce();
    } finally {
      stop();
      unsubscribe();
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it('每 30s 静默自动保存未保存修改，且不弹出保存成功横幅', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const { coordinator, store, revision, port, unsubscribe } = setupStore();
      await coordinator.load(revision.pageId);
      const stop = startWorkbenchAutoSave({
        store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        now: (): Date => new Date(2026, 11, 16, 17, 52, 0),
      });

      // Clean document: advancing 30s does not trigger save.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).not.toHaveBeenCalled();

      // Edit title -> dirty -> 30s triggers silent auto-save.
      commitWorkbenchPageTitle(store, '自动保存标题');
      expect(store.authoring.dirty).toBe(true);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).toHaveBeenCalledTimes(1);
      expect(store.authoring.dirty).toBe(false);
      expect(store.silentAutoSave).toBe(true);
      expect(store.autoSavedLabel).toBe('已自动保存 17:52');

      // Banner is suppressed during silent auto-save.
      const suppressed = buildWorkbenchNotices({
        authoring: store.authoring,
        saveNotice: store.saveNotice,
        saveError: '',
        editError: '',
        suppressSavedNotice: store.silentAutoSave,
      });
      expect(suppressed).toEqual([]);

      // Manual save resets silent mode so explicit save feedback still renders.
      commitWorkbenchPageTitle(store, '手动保存标题');
      await executeWorkbenchSaveRevision(store);
      expect(store.silentAutoSave).toBe(false);
      expect(store.autoSavedLabel).toBe('');

      stop();
      unsubscribe();
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存失败后复位 silentAutoSave 并有界退避重试，撤销回同内容且 dirty 时仍正常保存', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const { coordinator, store, revision, unsubscribe } = setupStore();
      await coordinator.load(revision.pageId);
      const stop = startWorkbenchAutoSave({
        store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        now: (): Date => new Date(2026, 11, 16, 18, 15, 0),
      });

      // 1. Auto-save throws twice -> silentAutoSave resets to false each time, bounded backoff skips 1 tick after 2nd failure, then recovers.
      commitWorkbenchPageTitle(store, '标题 A');
      const saveSpy = vi.spyOn(coordinator, 'save');
      saveSpy
        .mockRejectedValueOnce(new Error('transient error 1'))
        .mockRejectedValueOnce(new Error('transient error 2'));

      // Tick 1 (+30s): 1st failure -> silentAutoSave resets to false; retries on next cycle (cooldown=0).
      await vi.advanceTimersByTimeAsync(30_000);
      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(store.authoring.dirty).toBe(true);
      expect(store.silentAutoSave).toBe(false);

      // Tick 2 (+60s): 2nd failure -> silentAutoSave resets to false; enters backoff (cooldown=1 skipped tick).
      await vi.advanceTimersByTimeAsync(30_000);
      expect(saveSpy).toHaveBeenCalledTimes(2);
      expect(store.authoring.dirty).toBe(true);
      expect(store.silentAutoSave).toBe(false);

      // Tick 3 (+90s): skipped due to bounded backoff.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(saveSpy).toHaveBeenCalledTimes(2);

      // Tick 4 (+120s): retries identical content A and succeeds (no permanent deadlock).
      await vi.advanceTimersByTimeAsync(30_000);
      expect(saveSpy).toHaveBeenCalledTimes(3);
      expect(store.authoring.dirty).toBe(false);
      expect(store.autoSavedLabel).toBe('已自动保存 18:15');

      // 2. Auto-saved A -> edit to B -> undo back to A while dirty=true: must NOT be falsely skipped.
      commitWorkbenchPageTitle(store, '标题 B');
      expect(store.authoring.dirty).toBe(true);
      commitWorkbenchPageTitle(store, '标题 A');
      expect(store.authoring.dirty).toBe(true);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(saveSpy).toHaveBeenCalledTimes(4);
      expect(store.authoring.dirty).toBe(false);

      stop();
      unsubscribe();
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存受统一写操作闸门保护：非活动任务与云端忙碌态跳过，云端空闲态与普通模式均在保存前提交聚焦输入', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const { coordinator, store, revision, port, unsubscribe } = setupStore();
      await coordinator.load(revision.pageId);
      let active = false;
      const stop = startWorkbenchAutoSave({
        store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        getActive: (): boolean => active,
      });

      commitWorkbenchPageTitle(store, '未保存草稿');
      // Inactive task -> skipped
      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).not.toHaveBeenCalled();

      // Active with cloudAgent present, while cloudState phase is 'unknown' or 'running' -> skipped
      active = true;
      store.cloudAgent = {
        start: vi.fn(),
        applyPreview: vi.fn(),
        applyPage: vi.fn(),
        subscribe: (): (() => void) => (): void => {},
        dispose: vi.fn(),
      } as unknown as WorkbenchStore['cloudAgent'];
      store.cloudState = {
        phase: 'unknown',
        message: '结果待核实',
      } as unknown as WorkbenchStore['cloudState'];
      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).not.toHaveBeenCalled();

      // CloudAgent present and idle with focused input inside workbench -> flushes active input and saves directly.
      store.cloudState = { phase: 'idle', message: '' };
      class FakeInput extends EventTarget {}
      vi.stubGlobal('HTMLInputElement', FakeInput);
      vi.stubGlobal('HTMLTextAreaElement', class FakeTextArea extends EventTarget {});
      const focusedInput = new FakeInput();
      const changeSpy = vi.fn();
      focusedInput.addEventListener('change', changeSpy);
      store.workbenchElement = {
        contains: (node: unknown): boolean => node === focusedInput,
      } as unknown as HTMLDivElement;
      vi.stubGlobal('document', { activeElement: focusedInput });

      await vi.advanceTimersByTimeAsync(30_000);
      expect(changeSpy).toHaveBeenCalledTimes(1);
      expect(port.saveRevision).toHaveBeenCalledTimes(1);
      expect(store.authoring.dirty).toBe(false);

      stop();
      unsubscribe();
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存对在途请求不重入，遇到未知保存结果（unknown）不盲重试', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const { coordinator, store, revision, port, unsubscribe } = setupStore();
      await coordinator.load(revision.pageId);
      const stop = startWorkbenchAutoSave({
        store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        getActive: (): boolean => true,
        now: (): Date => new Date(2026, 11, 16, 19, 30, 0),
      });
      const flushMicrotasks = async (): Promise<void> => {
        for (let i = 0; i < 6; i += 1) {
          await Promise.resolve();
        }
      };

      // 1. In-flight save must not re-enter on subsequent ticks.
      let resolveFirstSave!: (value: typeof revision) => void;
      vi.mocked(port.saveRevision).mockImplementationOnce(
        (): Promise<typeof revision> =>
          new Promise((resolve): void => {
            resolveFirstSave = resolve;
          }),
      );
      commitWorkbenchPageTitle(store, '在途防重入标题');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).toHaveBeenCalledTimes(1);

      resolveFirstSave({
        ...revision,
        revisionId: 'rev-in-flight-1',
        revisionNumber: 2,
        document: { ...revision.document, meta: { title: '在途防重入标题' } },
      });
      await flushMicrotasks();
      expect(store.authoring.dirty).toBe(false);
      expect(store.autoSavedLabel).toBe('已自动保存 19:30');

      // 2. Unknown save outcome (save.status='unknown') must NOT blindly retry.
      commitWorkbenchPageTitle(store, '未知结果标题');
      vi.mocked(port.saveRevision).mockRejectedValueOnce(
        Object.assign(new Error('network timeout'), {
          code: 'UNKNOWN_SAVE_RESULT',
          ambiguous: true,
        }),
      );
      await vi.advanceTimersByTimeAsync(30_000);
      expect(port.saveRevision).toHaveBeenCalledTimes(2);
      expect(store.authoring.save?.status).toBe('unknown');
      expect(store.silentAutoSave).toBe(false);
      expect(store.autoSavedLabel).toBe('');

      await vi.advanceTimersByTimeAsync(120_000);
      expect(port.saveRevision).toHaveBeenCalledTimes(2);

      stop();
      unsubscribe();
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存在任务失活或身份切换后收到旧回执时无副作用', async (): Promise<void> => {
    vi.useFakeTimers();
    const flushMicrotasks = async (): Promise<void> => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };
    try {
      // 1. Task becomes inactive while save is in-flight: no late label or silentAutoSave leak.
      const switchCase = setupStore();
      await switchCase.coordinator.load(switchCase.revision.pageId);
      let switchActive = true;
      const stopSwitch = startWorkbenchAutoSave({
        store: switchCase.store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        getActive: (): boolean => switchActive,
        now: (): Date => new Date(2026, 11, 16, 19, 31, 0),
      });
      let resolveSwitchSave!: (value: typeof switchCase.revision) => void;
      vi.mocked(switchCase.port.saveRevision).mockImplementationOnce(
        (): Promise<typeof switchCase.revision> =>
          new Promise((resolve): void => {
            resolveSwitchSave = resolve;
          }),
      );
      commitWorkbenchPageTitle(switchCase.store, '切换任务标题');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(switchCase.port.saveRevision).toHaveBeenCalledTimes(1);

      switchActive = false;
      resolveSwitchSave({
        ...switchCase.revision,
        revisionId: 'rev-switched-1',
        revisionNumber: 2,
        document: { ...switchCase.revision.document, meta: { title: '切换任务标题' } },
      });
      await flushMicrotasks();
      expect(switchCase.store.autoSavedLabel).toBe('');
      expect(switchCase.store.silentAutoSave).toBe(false);
      stopSwitch();
      switchCase.unsubscribe();
      switchCase.coordinator.dispose();

      // 2. Draft changes while save is in-flight: outcome becomes unknown with no label or retry leak.
      const editCase = setupStore();
      let resolveStaleSave!: (value: PageRevision) => void;
      vi.mocked(editCase.port.saveRevision).mockImplementationOnce(
        (): Promise<PageRevision> =>
          new Promise((resolve): void => {
            resolveStaleSave = resolve;
          }),
      );
      await editCase.coordinator.load(editCase.revision.pageId);
      const stopStaleSave = startWorkbenchAutoSave({
        store: editCase.store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        getActive: (): boolean => true,
        now: (): Date => new Date(2026, 11, 16, 19, 33, 0),
      });
      commitWorkbenchPageTitle(editCase.store, '修改标题 A');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(editCase.port.saveRevision).toHaveBeenCalledTimes(1);

      editCase.coordinator.dispose();
      resolveStaleSave({
        ...editCase.revision,
        revisionId: 'rev-late',
        revisionNumber: 2,
        document: { ...editCase.revision.document, meta: { title: '修改标题 A' } },
      });
      await flushMicrotasks();
      expect(editCase.store.autoSavedLabel).toBe('');
      expect(editCase.store.silentAutoSave).toBe(false);
      await vi.advanceTimersByTimeAsync(90_000);
      expect(editCase.port.saveRevision).toHaveBeenCalledTimes(1);
      stopStaleSave();
      editCase.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存在销毁后收到旧回执时无副作用', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const disposeCase = setupStore();
      await disposeCase.coordinator.load(disposeCase.revision.pageId);
      let caseDisposed = false;
      const stopDisposed = startWorkbenchAutoSave({
        store: disposeCase.store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => caseDisposed,
        getActive: (): boolean => true,
        now: (): Date => new Date(2026, 11, 16, 19, 32, 0),
      });
      let resolveDisposedSave!: (value: typeof disposeCase.revision) => void;
      vi.mocked(disposeCase.port.saveRevision).mockImplementationOnce(
        (): Promise<typeof disposeCase.revision> =>
          new Promise((resolve): void => {
            resolveDisposedSave = resolve;
          }),
      );
      commitWorkbenchPageTitle(disposeCase.store, '销毁前标题');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(disposeCase.port.saveRevision).toHaveBeenCalledTimes(1);

      caseDisposed = true;
      stopDisposed();
      expect(disposeCase.store.silentAutoSave).toBe(true);
      resolveDisposedSave({
        ...disposeCase.revision,
        revisionId: 'rev-disposed-1',
        revisionNumber: 2,
        document: { ...disposeCase.revision.document, meta: { title: '销毁前标题' } },
      });
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
      expect(disposeCase.store.autoSavedLabel).toBe('');
      expect(disposeCase.store.silentAutoSave).toBe(true);

      disposeCase.unsubscribe();
      disposeCase.coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存仅对已持久化修订触发更新，新建未保存草稿不会触发静默自动保存', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const { coordinator, store, port, unsubscribe } = setupStore();
      coordinator.applyPreview({
        schemaVersion: '6.146',
        id: 'new-unsaved-dashboard',
        layout: 'dashboard',
        meta: { title: '新建未保存看板' },
        dataSources: {},
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'note',
                type: 'text',
                layout: { span: 12 },
                props: { title: '说明', body: '内容' },
              },
            ],
          },
        ],
      });
      expect(store.authoring.ref).toBeNull();
      expect(store.authoring.dirty).toBe(true);
      const stop = startWorkbenchAutoSave({
        store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        now: (): Date => new Date(2026, 11, 16, 19, 45, 0),
      });

      await vi.advanceTimersByTimeAsync(90_000);
      expect(port.saveRevision).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);

      stop();
      unsubscribe();
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('自动保存仅在存在已持久化未保存修改时持有定时器，保存完成或清理后立即清空定时器并更新后台状态', async (): Promise<void> => {
    vi.useFakeTimers();
    try {
      const { coordinator, store, revision, unsubscribe } = setupStore();
      await coordinator.load(revision.pageId);
      const stop = startWorkbenchAutoSave({
        store,
        stableSavePort: unavailableStableSave,
        isDisposed: (): boolean => false,
        now: (): Date => new Date(2026, 11, 16, 20, 0, 0),
      });

      expect(store.hasBackgroundWork).toBe(false);
      expect(vi.getTimerCount()).toBe(0);

      commitWorkbenchPageTitle(store, '按需定时保存标题');
      expect(store.hasBackgroundWork).toBe(true);
      expect(vi.getTimerCount()).toBe(1);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(store.authoring.dirty).toBe(false);
      expect(store.hasBackgroundWork).toBe(false);
      expect(vi.getTimerCount()).toBe(0);

      stop();
      unsubscribe();
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('关闭设置或进入预览时自动清理内嵌历史面板幽灵状态', async (): Promise<void> => {
    const { store, coordinator, revision, unsubscribe } = setupStore({ settingsOpen: true });
    await coordinator.load(revision.pageId);

    store.historyOpen = true;
    expect(store.settingsOpen).toBe(true);
    expect(store.historyOpen).toBe(true);

    store.settingsOpen = false;
    expect(store.historyOpen).toBe(false);

    store.openSettings();
    store.historyOpen = true;
    store.togglePreview();
    expect(store.previewOpen).toBe(true);
    expect(store.settingsOpen).toBe(false);
    expect(store.historyOpen).toBe(false);

    store.exitPreview();
    expect(store.previewOpen).toBe(false);
    expect(store.settingsOpen).toBe(false);
    expect(store.historyOpen).toBe(false);

    unsubscribe();
    coordinator.dispose();
  });

  it('executeWorkbenchSaveRevision 在本地与云端模式下共享前置输入刷新、requireDirty 判定与防重入保护', async (): Promise<void> => {
    const { store, coordinator, revision, port, unsubscribe } = setupStore();
    await coordinator.load(revision.pageId);

    const cloudStart = vi.fn(async (): Promise<void> => {});
    store.cloudAgent = {
      snapshot: () => ({ phase: 'idle' as const, message: '' }),
      start: cloudStart,
      startDataRepair: vi.fn(),
      applyPreview: vi.fn(),
      applyPage: vi.fn(),
      subscribe: (): (() => void) => (): void => {},
      dispose: vi.fn(),
    };

    // 1. 云端模式下工作副本未修改（dirty === false）时，requireDirty 快捷键保存不调用 cloudAgent.start
    expect(store.authoring.dirty).toBe(false);
    await executeWorkbenchSaveRevision(store, { requireDirty: true });
    expect(cloudStart).not.toHaveBeenCalled();
    expect(port.saveRevision).not.toHaveBeenCalled();

    // 2. 聚焦输入框存在未失焦修改且 change 处理器尝试同步重入时，先刷新再保存，且仅发起一次云端保存
    class FakeInput extends EventTarget {}
    vi.stubGlobal('HTMLInputElement', FakeInput);
    vi.stubGlobal('HTMLTextAreaElement', class FakeTextArea extends EventTarget {});
    const focusedInput = new FakeInput();
    store.workbenchElement = {
      contains: (node: unknown): boolean => node === focusedInput,
    } as unknown as HTMLDivElement;
    vi.stubGlobal('document', { activeElement: focusedInput });

    let pendingInputTitle = '云端未失焦标题';
    const onInputCommit = vi.fn((): void => {
      commitWorkbenchPageTitle(store, pendingInputTitle);
      void executeWorkbenchSaveRevision(store, { requireDirty: true });
    });
    focusedInput.addEventListener('change', onInputCommit);

    await executeWorkbenchSaveRevision(store, { requireDirty: true });
    expect(onInputCommit).toHaveBeenCalledTimes(1);
    expect(store.displayTitle).toBe('云端未失焦标题');
    expect(store.authoring.dirty).toBe(false);
    expect(cloudStart).not.toHaveBeenCalled();
    expect(port.saveRevision).toHaveBeenCalledTimes(1);
    expect(vi.mocked(port.saveRevision).mock.calls[0]?.[1]?.document).toMatchObject({
      meta: { title: '云端未失焦标题' },
    });

    // 3. 切回本地协调器模式，再模拟下一次未失焦输入修改并带同步重入
    store.cloudAgent = null;
    expect(store.authoring.dirty).toBe(false);

    pendingInputTitle = '本地未失焦标题';
    await executeWorkbenchSaveRevision(store, { requireDirty: true });
    expect(onInputCommit).toHaveBeenCalledTimes(2);
    expect(store.displayTitle).toBe('本地未失焦标题');
    expect(port.saveRevision).toHaveBeenCalledTimes(2);
    expect(vi.mocked(port.saveRevision).mock.calls[1]?.[1]?.document).toMatchObject({
      meta: { title: '本地未失焦标题' },
    });

    unsubscribe();
    coordinator.dispose();
  });
});
