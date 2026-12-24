import type { AuthoringIntent } from '@metriccanvas/metric-canvas';
import type { DialogueAdapter, ReadSavedDraft } from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import type { PageRevision } from '../page-assets/contract';
import type { createAssetManagement } from '../page-assets/management';
import { pageListEntry, parseRuntimePage } from '../page-bridge';
import type { AuthoringPort } from './session/authoring-coordinator';
import type { createAuthoringLanguage, LanguagePort } from './ai-bridge/authoring-language';
import type {
  createAuthoringLanguageRecovery,
  TrustedLanguageRecoveryPort,
} from './ai-bridge/authoring-language-recovery';
import type { HumanConfirmationPort, PublicationPort } from './publishing/authoring-publication';
import type { StableSavePort } from './session/authoring-sync';
import {
  changeComponentType,
  type ComponentLocator,
  deleteChildItem,
  deleteComponent,
  type DocumentEditResult,
  editComponent,
  editPageTitle,
  locatorOfComponent,
  moveChildItem,
  moveComponent,
} from './editing/document-edit';
import { editProperty, type PropertyEdit } from './editing/property-edit';
import { editReportDate, type ReportDateEdit } from './editing/report-date-edit';
import type { ParameterSourcePort } from './publishing/inline-parameter-publication';
import type {
  createParameterInstanceSession,
  ParameterInstancePort,
} from './publishing/parameter-instance';
import type { NoticeActionKind } from './workbench-notices';
import {
  flushWorkbenchActiveInput,
  scrollComponentIntoView,
  scrollLocatorIntoView,
} from './workbench-dom';
import {
  isWorkbenchHistoryShortcutBlocked,
  resolveWorkbenchHistoryShortcut,
  resolveWorkbenchShortcut,
  type HistoryShortcutEventLike,
  type HistoryShortcutTargetLike,
  type WorkbenchActionShortcut,
  type WorkbenchHistoryShortcut,
} from './workbench-shortcuts';
import type { WorkbenchStore } from './workbench-store.svelte';

export {
  isWorkbenchHistoryShortcutBlocked,
  resolveWorkbenchHistoryShortcut,
  resolveWorkbenchShortcut,
  type HistoryShortcutEventLike,
  type HistoryShortcutTargetLike,
  type WorkbenchActionShortcut,
  type WorkbenchHistoryShortcut,
};

export interface PageAuthoringWorkbenchProps {
  taskUrl?: URL;
  active?: boolean;
  showPageInfo?: boolean;
  onBusyChange?: (busy: boolean) => void;
  parameterInstancePort?: ParameterInstancePort;
  parameterContextRef?: () => string;
  onParameterInstanceReady?: (api: ReturnType<typeof createParameterInstanceSession>) => void;
  parameterSourcePort?: ParameterSourcePort;
  publicationPort?: PublicationPort;
  humanConfirmation?: HumanConfirmationPort;
  languageRecoveryPort?: TrustedLanguageRecoveryPort;
  onLanguageRecoveryReady?: (api: ReturnType<typeof createAuthoringLanguageRecovery>) => void;
  languagePort?: LanguagePort;
  onLanguageReady?: (api: ReturnType<typeof createAuthoringLanguage>) => void;
  dialogueAdapter?: DialogueAdapter;
  readSavedDraft?: ReadSavedDraft;
  authoringPort?: AuthoringPort;
  stableSavePort?: StableSavePort;
}

export interface WorkbenchRecordActionContext {
  store: WorkbenchStore;
  services: PlatformServices;
  recordManager: ReturnType<typeof createAssetManagement>;
}

export function relocateWorkbenchSelection(store: WorkbenchStore): void {
  store.relocateSelection();
}

export function applyWorkbenchDocumentEdit(store: WorkbenchStore, result: DocumentEditResult): void {
  if (result.ok) {
    if (store.coordinator.replaceDraft(result.draft)) {
      store.relocateSelection();
      store.editError = '';
    }
  } else {
    store.editError = result.message;
  }
}

export function applyWorkbenchDraftResult(store: WorkbenchStore, result: DocumentEditResult): void {
  if ((!store.savePending || store.flushingInput) && store.currentDraft) {
    applyWorkbenchDocumentEdit(store, result);
  }
}

export function applyWorkbenchComponentEdit(
  store: WorkbenchStore,
  edit: Parameters<typeof editComponent>[2],
): void {
  const canApplySelectionEdit = !store.savePending || store.flushingInput;
  if (canApplySelectionEdit && store.currentDraft && store.selectedComponent) {
    applyWorkbenchDocumentEdit(
      store,
      editComponent(store.currentDraft, store.selectedComponent, edit),
    );
  }
}

export function applyWorkbenchReportDateEdit(store: WorkbenchStore, edit: ReportDateEdit): void {
  const draft = store.currentDraft;
  if (!draft || store.previewOpen || store.loading) {
    return;
  }
  if (draft.pageDocument.layout !== 'dashboard' && !store.selectedComponent) {
    return;
  }
  applyWorkbenchDocumentEdit(
    store,
    editReportDate(
      draft,
      draft.pageDocument.layout === 'dashboard' ? null : store.selectedComponent,
      edit,
    ),
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function undoWorkbenchEdit(store: WorkbenchStore): Promise<void> {
  try {
    await store.coordinator.undo();
    store.relocateSelection();
    store.editError = '';
  } catch (error) {
    store.editError = errorText(error);
  }
}

export async function redoWorkbenchEdit(store: WorkbenchStore): Promise<void> {
  try {
    await store.coordinator.redo();
    store.relocateSelection();
    store.editError = '';
  } catch (error) {
    store.editError = errorText(error);
  }
}

function isPublishTargetStale(
  store: WorkbenchStore,
  expectedScope: string,
  expectedRevision?: string | null,
): boolean {
  return (
    store.confirmationsClosed ||
    expectedScope !== store.coordinator.scope() ||
    expectedRevision !== store.baseRevisionId
  );
}

function isPublishStateBlocked(store: WorkbenchStore): boolean {
  return (
    store.authoring.dirty ||
    store.saveBlocked ||
    store.authoring.sync?.phase === 'saving'
  );
}

export async function directPublishWorkbench(store: WorkbenchStore): Promise<void> {
  if (store.directPublishing || store.confirmationsClosed) {
    return;
  }
  const scope = store.coordinator.scope();
  const revision = store.baseRevisionId;
  store.directPublishing = true;
  try {
    const accepted = await store.confirmations.request(
      store,
      'publish',
      '发布当前页面？后续保存编辑会将当前记录改为草稿。',
    );
    if (!accepted || isPublishTargetStale(store, scope, revision) || isPublishStateBlocked(store)) {
      return;
    }
    store.silentAutoSave = false;
    store.autoSavedLabel = '';
    store.saveError = '';
    await store.coordinator.publish();
  } catch (error) {
    if (!store.confirmationsClosed && scope === store.coordinator.scope()) {
      store.saveError = errorText(error);
    }
  } finally {
    store.directPublishing = false;
  }
}

function formatSavedPreviewStatus(
  isDraft?: boolean | null,
): '草稿' | '已发布' | '状态待核实' {
  if (isDraft === false) {
    return '已发布';
  }
  if (isDraft === true) {
    return '草稿';
  }
  return '状态待核实';
}

export async function readWorkbenchSavedPreview(
  store: WorkbenchStore,
  pageId: string,
  revisionId: string,
  signal?: AbortSignal,
): Promise<PageRevision> {
  const ref = store.previewRef;
  if (!ref || ref.pageId !== pageId || ref.revisionId !== revisionId) {
    throw Error('预览目标已变化。');
  }
  const revision = await store.coordinator.preview(ref, signal);
  if (!signal?.aborted && store.previewRef === ref) {
    const parsed = parseRuntimePage(revision.document);
    store.setSavedPreview({
      title: parsed.ok ? pageListEntry(parsed.page).title : pageId,
      revisionNumber: revision.revisionNumber,
      status: formatSavedPreviewStatus(revision.isDraft),
    });
  }
  return revision;
}

export function commitWorkbenchPageTitle(store: WorkbenchStore, value: string): void {
  const draft = store.currentDraft;
  if (!draft || (store.savePending && !store.flushingInput)) {
    return;
  }
  applyWorkbenchDocumentEdit(store, editPageTitle(draft, value));
}

export function isWorkbenchCloudAgentBusy(store: WorkbenchStore): boolean {
  const phase = store.cloudState?.phase;
  return phase === 'preparing' || phase === 'running' || phase === 'unknown';
}

export function isWorkbenchSaveGateBlocked(store: WorkbenchStore): boolean {
  if (!store.currentDocument || !store.pageModel || store.saveBlocked) {
    return true;
  }
  if (store.savePending || store.loading || store.directPublishing) {
    return true;
  }
  return (
    store.authoring.languageLocked ||
    store.authoring.sync?.phase === 'saving' ||
    isWorkbenchCloudAgentBusy(store)
  );
}

function isWorkbenchCloudSaveBlocked(store: WorkbenchStore): boolean {
  if (!store.currentDocument || !store.pageModel || store.flushingInput) {
    return true;
  }
  return (
    store.saveBlocked ||
    store.loading ||
    store.authoring.sync?.phase === 'saving' ||
    isWorkbenchCloudAgentBusy(store)
  );
}

function isWorkbenchSaveExecutionBlocked(store: WorkbenchStore): boolean {
  if (store.cloudAgent) {
    return isWorkbenchCloudSaveBlocked(store);
  }
  return store.flushingInput || isWorkbenchSaveGateBlocked(store);
}

function hasPendingWorkbenchSaveWork(store: WorkbenchStore): boolean {
  const ref = store.authoring.ref;
  const hasPersistedRef = Boolean(ref?.resourceId && ref.revisionId);
  return store.authoring.dirty || !hasPersistedRef;
}

export async function executeWorkbenchSaveRevision(
  store: WorkbenchStore,
  options?: { requireDirty?: boolean },
): Promise<void> {
  if (isWorkbenchSaveExecutionBlocked(store)) {
    return;
  }
  flushWorkbenchActiveInput(store, { trackFlushing: true });
  if (isWorkbenchSaveExecutionBlocked(store)) {
    return;
  }
  if (options?.requireDirty && !hasPendingWorkbenchSaveWork(store)) {
    return;
  }
  store.silentAutoSave = false;
  store.autoSavedLabel = '';
  if (store.cloudAgent) {
    await store.cloudAgent.start('确认保存当前页面元数据。', 'confirm-save');
    return;
  }
  store.saveError = '';
  await store.coordinator.save();
}

export async function reloadWorkbenchPage(
  store: WorkbenchStore,
  fallbackPageId?: string | null,
  fallbackResourceId?: string | null,
): Promise<void> {
  const snapshot = store.coordinator.snapshot();
  const pageId =
    snapshot.ref?.pageId ?? String(snapshot.draft?.pageDocument.id ?? fallbackPageId ?? '');
  const resourceId = snapshot.ref?.resourceId ?? fallbackResourceId ?? undefined;
  const hasUnsettledSync =
    snapshot.sync?.protection === 'failed' || (snapshot.sync?.pending ?? 0) > 0;
  if ((!pageId && !resourceId) || hasUnsettledSync || snapshot.save?.status === 'unknown') {
    window.location.reload();
    return;
  }
  store.saveError = '';
  store.editError = '';
  await store.coordinator.load(pageId, { resourceId });
}

export async function handleWorkbenchNoticeAction(
  store: WorkbenchStore,
  kind: NoticeActionKind,
  fallbackPageId?: string | null,
  navigateToManage?: () => unknown,
  fallbackResourceId?: string | null,
): Promise<void> {
  switch (kind) {
    case 'save':
      await executeWorkbenchSaveRevision(store);
      break;
    case 'retry-sync':
      await store.coordinator.retrySync();
      break;
    case 'reload-latest':
      await reloadWorkbenchPage(store, fallbackPageId, fallbackResourceId);
      break;
    case 'refresh-window':
      window.location.reload();
      break;
    case 'go-manage':
      await navigateToManage?.();
      break;
    case 'dismiss-edit':
      store.editError = '';
      break;
    case 'dismiss-save':
      store.saveError = '';
      break;
    default:
      break;
  }
}

/** 画布创作意图分发:选中进检查器并自动展开配置栏,重排与标题/宽度编辑走本地文档改写。 */
export function dispatchWorkbenchAuthoringIntent(store: WorkbenchStore, intent: AuthoringIntent): void {
  if (intent.type === 'select_component') {
    store.selectedComponent = intent.locator;
    if (!store.previewOpen) {
      store.openInspectorPanel();
    }
    return;
  }
  const draft = store.currentDraft;
  if ((store.savePending && !store.flushingInput) || !draft) {
    return;
  }
  switch (intent.type) {
    case 'move_component': {
      const result = moveComponent(draft, intent.locator, intent.destination);
      applyWorkbenchDocumentEdit(store, result);
      if (result.ok) {
        store.selectedComponent = locatorOfComponent(
          result.draft.canvasDocument,
          intent.locator.componentId,
        );
      }
      break;
    }
    case 'delete_component':
      applyWorkbenchDocumentEdit(store, deleteComponent(draft, intent.locator));
      break;
    case 'edit_component':
      applyWorkbenchDocumentEdit(store, editComponent(draft, intent.locator, intent.edit));
      break;
    case 'move_child':
      applyWorkbenchDocumentEdit(store, moveChildItem(draft, intent.locator, intent.toIndex));
      break;
    case 'delete_child':
      applyWorkbenchDocumentEdit(store, deleteChildItem(draft, intent.locator));
      break;
    default:
      break;
  }
}

/** 组件形态切换通过浏览器局部构造即时改写工作副本。 */
export function changeWorkbenchComponentType(store: WorkbenchStore, type: string): void {
  const draft = store.currentDraft;
  const selected = store.selectedComponent;
  if (store.savePending || !draft) {
    return;
  }
  if (!selected || !store.selectedView?.dataSourceId) {
    return;
  }
  applyWorkbenchDocumentEdit(
    store,
    changeComponentType(draft, selected, type as Parameters<typeof changeComponentType>[2]),
  );
}

export function selectWorkbenchComponentFromList(store: WorkbenchStore, componentId: string): void {
  const canvasDocument = store.canvasDocument;
  if (!canvasDocument) {
    return;
  }
  store.selectedComponent = locatorOfComponent(canvasDocument, componentId);
  scrollComponentIntoView(store, componentId);
}

export function selectWorkbenchLocator(
  store: WorkbenchStore,
  locator: ComponentLocator | null,
): void {
  store.selectedComponent = locator;
  if (locator) {
    scrollLocatorIntoView(store, locator);
  }
}

export function moveWorkbenchChild(
  store: WorkbenchStore,
  locator: ComponentLocator,
  toIndex: number,
): void {
  const draft = store.currentDraft;
  if (!draft || store.savePending || store.previewOpen || store.loading) {
    return;
  }
  applyWorkbenchDocumentEdit(store, moveChildItem(draft, locator, toIndex));
}

export function deleteWorkbenchChild(
  store: WorkbenchStore,
  locator: ComponentLocator,
): void {
  const draft = store.currentDraft;
  if (!draft || store.savePending || store.previewOpen || store.loading) {
    return;
  }
  applyWorkbenchDocumentEdit(store, deleteChildItem(draft, locator));
}

export function applyWorkbenchPropertyEdit(
  store: WorkbenchStore,
  edit: PropertyEdit,
): string | undefined {
  const draft = store.currentDraft;
  if (!draft || store.previewOpen || store.loading) {
    return '页面当前不可编辑。';
  }
  if (store.savePending && !store.flushingInput) {
    return '页面当前不可编辑。';
  }
  const selected = store.selectedComponent;
  if (!selected && edit.kind !== 'presentation') {
    return '请先选择组件。';
  }
  const result = editProperty(draft, selected ?? { sectionId: '', componentId: '' }, edit);
  if (!result.ok && edit.kind === 'presentation') {
    return result.message;
  }
  applyWorkbenchDocumentEdit(store, result);
  if (!result.ok) {
    return result.message;
  }
  return undefined;
}

export function moveWorkbenchComponentFromList(
  store: WorkbenchStore,
  intent: Extract<AuthoringIntent, { type: 'move_component' }>,
): void {
  const draft = store.currentDraft;
  if (!draft || store.savePending) {
    return;
  }
  if (store.previewOpen || store.loading) {
    return;
  }
  applyWorkbenchDocumentEdit(store, moveComponent(draft, intent.locator, intent.destination));
}

function requiredDraftVersion(version?: number): number {
  if (version === undefined || !Number.isInteger(version) || version < 1) {
    throw Error('必须选择草稿版本。');
  }
  return version;
}

export async function manageWorkbenchPageRecord(
  ctx: WorkbenchRecordActionContext,
  action: 'remove' | 'restore',
  version?: number,
): Promise<void> {
  const { coordinator } = ctx.store;
  if (action === 'remove') {
    const ref = coordinator.snapshot().ref;
    if (!ref) {
      throw Error('当前页面尚未保存，无法删除远端记录。');
    }
    const outcome = await ctx.recordManager.remove(ref);
    if (outcome.status !== 'confirmed') {
      throw Error(outcome.message);
    }
    ctx.store.removed = true;
    coordinator.dispose();
    await ctx.services.workSession.forgetAsset(ref);
    await ctx.services.navigation.navigate(ctx.services.workSession.snapshot().directory);
    return;
  }
  const ref = coordinator.requireSynchronizedRef();
  const result = ctx.recordManager.restore(ref, requiredDraftVersion(version));
  const preparation = coordinator.beginPreparation();
  let outcome: Awaited<typeof result>;
  try {
    outcome = await result;
  } finally {
    preparation.release();
  }
  if (outcome.status !== 'confirmed') {
    throw Error(outcome.message);
  }
  await coordinator.load(ref.pageId, { resourceId: ref.resourceId, refreshCurrent: true });
}
