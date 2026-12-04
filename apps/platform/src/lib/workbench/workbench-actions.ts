import type { AuthoringIntent } from '@metriccanvas/metric-canvas';
import { pageListEntry, parseRuntimePage } from '../page-bridge';
import type { DialogueAdapter, ReadSavedDraft } from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import type { PageRevision } from '../page-assets/contract';
import type { createAssetManagement } from '../page-assets/management';
import type { AuthoringPort, createAuthoringCoordinator, DraftRef } from './authoring-coordinator';
import type { createAuthoringLanguage, LanguagePort } from './authoring-language';
import type { createAuthoringLanguageRecovery, TrustedLanguageRecoveryPort } from './authoring-language-recovery';
import type { HumanConfirmationPort, PublicationPort } from './authoring-publication';
import type { StableSavePort } from './authoring-sync';
import {
  changeComponentType,
  deleteComponent,
  editComponent,
  editPageTitle,
  locatorOfComponent,
  moveComponent,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './editing/document-edit';
import type { ParameterSourcePort } from './inline-parameter-publication';
import type { createParameterInstanceSession, ParameterInstancePort } from './parameter-instance';
import { editProperty, type PropertyEdit } from './editing/property-edit';
import type { WorkbenchPageViewModel } from './transient-page';
import { flushWorkbenchActiveInput, scrollComponentIntoView } from './workbench-session';
import type { createWorkingCopyAgent } from './ai-bridge/working-copy-agent';

export interface PageAuthoringWorkbenchProps {
  taskUrl?: URL;
  active?: boolean;
  showPageInfo?: boolean;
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

export interface WorkbenchActionState {
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
  services: PlatformServices;
  recordManager: ReturnType<typeof createAssetManagement>;
  getWorkbenchElement: () => HTMLDivElement | undefined;
  getCurrentDraft: () => CanvasAuthoringDraft | null;
  getCurrentDocument: () => CanvasAuthoringDraft['pageDocument'] | null;
  getCanvasDocument: () => CanvasAuthoringDraft['canvasDocument'] | null;
  getPageModel: () => WorkbenchPageViewModel | null;
  getSelectedComponent: () => ComponentLocator | null;
  setSelectedComponent: (locator: ComponentLocator | null) => void;
  getSelectedViewDataSourceId: () => string | null;
  getCloudAgent: () => ReturnType<typeof createWorkingCopyAgent> | null;
  getSavePending: () => boolean;
  getSaveBlocked: () => boolean;
  getFlushingInput: () => boolean;
  getPreviewOpen: () => boolean;
  getLoading: () => boolean;
  getPreviewRef: () => DraftRef | null;
  setSaveError: (message: string) => void;
  setEditError: (message: string) => void;
  setSavedPreview: (info: {
    title: string;
    revisionNumber: number;
    status: '草稿' | '已发布' | '状态待核实';
  }) => void;
}

export function relocateWorkbenchSelection(state: WorkbenchActionState) {
  const selected = state.getSelectedComponent();
  const draft = state.getCurrentDraft();
  if (selected && draft) {
    state.setSelectedComponent(locatorOfComponent(draft.canvasDocument, selected.componentId));
  }
}

export function applyWorkbenchDocumentEdit(state: WorkbenchActionState, result: DocumentEditResult) {
  if (result.ok) {
    if (state.coordinator.replaceDraft(result.draft)) {
      relocateWorkbenchSelection(state);
      state.setEditError('');
    }
  } else {
    state.setEditError(result.message);
  }
}

export async function readWorkbenchSavedPreview(
  state: WorkbenchActionState,
  pageId: string,
  revisionId: string,
  signal?: AbortSignal,
): Promise<PageRevision> {
  const ref = state.getPreviewRef();
  if (!ref || ref.pageId !== pageId || ref.revisionId !== revisionId) {
    throw Error('预览目标已变化。');
  }
  const revision = await state.coordinator.preview(ref, signal);
  if (!signal?.aborted && state.getPreviewRef() === ref) {
    const parsed = parseRuntimePage(revision.document);
    state.setSavedPreview({
      title: parsed.ok ? pageListEntry(parsed.page).title : pageId,
      revisionNumber: revision.revisionNumber,
      status: revision.isDraft === false ? '已发布' : revision.isDraft === true ? '草稿' : '状态待核实',
    });
  }
  return revision;
}

export function commitWorkbenchPageTitle(state: WorkbenchActionState, value: string) {
  const draft = state.getCurrentDraft();
  if (!draft || (state.getSavePending() && !state.getFlushingInput())) return;
  applyWorkbenchDocumentEdit(state, editPageTitle(draft, value));
}

export async function executeWorkbenchSaveRevision(state: WorkbenchActionState) {
  const cloudAgent = state.getCloudAgent();
  if (cloudAgent) {
    await cloudAgent.start('确认保存当前页面元数据。', 'confirm-save');
    return;
  }
  if (!state.getCurrentDocument() || !state.getPageModel() || state.getSaveBlocked()) return;
  flushWorkbenchActiveInput(state.getWorkbenchElement());
  state.setSaveError('');
  await state.coordinator.save();
}

/** 画布创作意图分发:选中进检查器,重排与标题/宽度编辑走本地文档改写。 */
export function dispatchWorkbenchAuthoringIntent(state: WorkbenchActionState, intent: AuthoringIntent) {
  if (intent.type === 'select_component') {
    state.setSelectedComponent(intent.locator);
    return;
  }
  const draft = state.getCurrentDraft();
  if ((state.getSavePending() && !state.getFlushingInput()) || !draft) return;
  if (intent.type === 'move_component') {
    const result = moveComponent(draft, intent.locator, intent.destination);
    applyWorkbenchDocumentEdit(state, result);
    if (result.ok) {
      state.setSelectedComponent(locatorOfComponent(result.draft.canvasDocument, intent.locator.componentId));
    }
  } else if (intent.type === 'delete_component') {
    applyWorkbenchDocumentEdit(state, deleteComponent(draft, intent.locator));
  } else if (intent.type === 'edit_component') {
    applyWorkbenchDocumentEdit(state, editComponent(draft, intent.locator, intent.edit));
  }
}

/** 组件形态切换通过浏览器局部构造即时改写工作副本。 */
export function changeWorkbenchComponentType(state: WorkbenchActionState, type: string) {
  const draft = state.getCurrentDraft();
  const selected = state.getSelectedComponent();
  if (state.getSavePending() || !draft || !selected || !state.getSelectedViewDataSourceId()) return;
  applyWorkbenchDocumentEdit(
    state,
    changeComponentType(draft, selected, type as Parameters<typeof changeComponentType>[2]),
  );
}

export function selectWorkbenchComponentFromList(state: WorkbenchActionState, componentId: string) {
  const canvasDocument = state.getCanvasDocument();
  if (!canvasDocument) return;
  state.setSelectedComponent(locatorOfComponent(canvasDocument, componentId));
  scrollComponentIntoView(state.getWorkbenchElement(), state.getSelectedComponent, componentId);
}

export function applyWorkbenchPropertyEdit(state: WorkbenchActionState, edit: PropertyEdit): string | undefined {
  const draft = state.getCurrentDraft();
  if ((state.getSavePending() && !state.getFlushingInput()) || state.getPreviewOpen() || state.getLoading() || !draft) {
    return '页面当前不可编辑。';
  }
  const selected = state.getSelectedComponent();
  if (!selected && edit.kind !== 'presentation') return '请先选择组件。';
  const result = editProperty(draft, selected ?? { sectionId: '', componentId: '' }, edit);
  if (!result.ok && edit.kind === 'presentation') return result.message;
  applyWorkbenchDocumentEdit(state, result);
  if (!result.ok) return result.message;
}

export function moveWorkbenchComponentFromList(
  state: WorkbenchActionState,
  intent: Extract<AuthoringIntent, { type: 'move_component' }>,
) {
  const draft = state.getCurrentDraft();
  if (state.getSavePending() || state.getPreviewOpen() || state.getLoading() || !draft) return;
  applyWorkbenchDocumentEdit(state, moveComponent(draft, intent.locator, intent.destination));
}

export async function manageWorkbenchPageRecord(
  state: WorkbenchActionState,
  action: 'remove' | 'restore',
  version?: number,
) {
  const ref = state.coordinator.requireSynchronizedRef();
  const result = action === 'remove' ? state.recordManager.remove(ref) : state.recordManager.restore(ref, version!);
  const preparation = state.coordinator.beginPreparation();
  let outcome: Awaited<typeof result>;
  try {
    outcome = await result;
  } finally {
    preparation.release();
  }
  if (outcome.status !== 'confirmed') throw Error(outcome.message);
  if (action === 'remove') {
    await state.services.workSession.forgetAsset(ref);
    await state.services.navigation.navigate(state.services.workSession.snapshot().directory);
  } else {
    await state.coordinator.load(ref.pageId, { resourceId: ref.resourceId, refreshCurrent: true });
  }
}
