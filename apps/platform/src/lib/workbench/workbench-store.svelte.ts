import type { PageRevision } from '../page-assets/contract';
import { WorkbenchPreview } from './workbench-preview.svelte';
import { WorkbenchSaveFeedback } from './workbench-save-feedback.svelte';
import { WorkbenchConfirmations } from './workbench-confirmations.svelte';
import type { PageDocument } from '@metriccanvas/page';
import type { DialogueMountContext } from '../dialogue/port';
import type { createWorkingCopyAgent, WorkingAgentState } from './ai-bridge/working-copy-agent';
import type {
  AuthoringSnapshot,
  createAuthoringCoordinator,
  DraftRef,
} from './session/authoring-coordinator';
import type { createAuthoringLanguage, LanguageSnapshot } from './ai-bridge/authoring-language';
import type {
  createAuthoringLanguageRecovery,
  LanguageRecoverySnapshot,
} from './ai-bridge/authoring-language-recovery';
import type { createAuthoringPublication } from './publishing/authoring-publication';
import type { ComponentDataSlotInfo } from './data-studio/data-source-studio';
import {
  catalogLabelOf,
  relocateComponentLocator,
  resolveAuthoringNode,
  type ResolvedAuthoringNode,
} from './editing/child-locator';
import { readComponentTitle } from './editing/component-editor-registry';
import {
  type CanvasAuthoringDraft,
  type ComponentLocator,
  componentCandidatesFor,
} from './editing/document-edit';
import { propertyControls } from './editing/property-edit';
import type { createInlineParameterPublication } from './publishing/inline-parameter-publication';
import type { createParameterInstanceSession } from './publishing/parameter-instance';
import { type PageComponentView, workbenchPageViewModel } from './transient-page';

export interface SelectedFieldRow {
  fieldId: string;
  label: string;
  role: string;
  type: string;
}

export interface ParameterInstanceViewState {
  document: PageDocument | null;
  error: string;
  loading: boolean;
}

const INITIAL_AUTHORING_SNAPSHOT: AuthoringSnapshot = {
  draft: null,
  ref: null,
  loading: false,
  languageLocked: false,
  dirty: false,
  save: null,
  error: '',
  sync: null,
};

function readValidMetaTitle(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object' || !('title' in meta)) {
    return null;
  }
  return typeof meta.title === 'string' ? meta.title : null;
}

export function readDisplayTitle(draft: CanvasAuthoringDraft | null): string {
  return (
    readValidMetaTitle(draft?.pageDocument.meta) ?? String(draft?.pageDocument.id ?? '新建页面')
  );
}

export function readMetaTitle(draft: CanvasAuthoringDraft | null): string {
  return readValidMetaTitle(draft?.pageDocument.meta) ?? '';
}

export function isDraftTitleBound(draft: CanvasAuthoringDraft | null): boolean {
  const meta = draft?.pageDocument.meta;
  return (
    !!meta &&
    typeof meta === 'object' &&
    'title' in meta &&
    typeof meta.title === 'object' &&
    meta.title !== null
  );
}

export function readSelectedSpan(
  canvasDocument: Record<string, unknown> | null,
  selectedComponent: ComponentLocator | null,
): number | null {
  if (!canvasDocument || !selectedComponent) {
    return null;
  }
  const resolved = resolveAuthoringNode(canvasDocument, selectedComponent);
  if (!resolved) {
    return null;
  }
  if (resolved.kind === 'header-control' || resolved.kind === 'tab') {
    return null;
  }
  if (resolved.kind === 'tab-child' && resolved.contentLayout !== 'grid') {
    return null;
  }
  const layout = resolved.component.layout;
  if (typeof layout === 'object' && layout !== null) {
    const span = (layout as { span?: unknown }).span;
    if (typeof span === 'number') {
      return span;
    }
  }
  return resolved.kind === 'composite-child' || resolved.kind === 'tab-child' ? 12 : null;
}

export function readSelectedColumnCount(
  canvasDocument: Record<string, unknown> | null,
  selectedComponent: ComponentLocator | null,
): number {
  if (!canvasDocument || !selectedComponent) {
    return 12;
  }
  if (selectedComponent.childPath?.length) {
    return 12;
  }
  const sections = Array.isArray(canvasDocument.sections)
    ? (canvasDocument.sections as Array<Record<string, unknown>>)
    : [];
  const section = sections.find((candidate): boolean => candidate.id === selectedComponent.sectionId);
  return Array.isArray(section?.columnTracks) ? section.columnTracks.length : 12;
}

function viewFromResolvedNode(
  resolved: ResolvedAuthoringNode | null,
  pageModel: ReturnType<typeof workbenchPageViewModel> | null,
): PageComponentView | null {
  if (!resolved) {
    return null;
  }
  if (resolved.kind === 'component') {
    return (
      pageModel?.components.find(
        (candidate): boolean => candidate.componentId === resolved.component.id,
      ) ?? null
    );
  }
  if (resolved.kind === 'composite-child' || resolved.kind === 'tab-child') {
    const comp = resolved.component;
    const data =
      typeof comp.data === 'object' && comp.data !== null && !Array.isArray(comp.data)
        ? (comp.data as Record<string, unknown>)
        : {};
    return {
      componentId: comp.id,
      componentType: comp.type,
      componentLabel: catalogLabelOf(comp.type),
      dataSourceId: typeof data.main === 'string' ? data.main : null,
      title: readComponentTitle(comp),
    };
  }
  return null;
}

export function readSelectedFieldRows(
  currentDocument: CanvasAuthoringDraft['pageDocument'] | null,
  selectedView: PageComponentView | null,
): SelectedFieldRow[] {
  if (!currentDocument || !selectedView?.dataSourceId) {
    return [];
  }
  const dataSources = currentDocument.dataSources;
  if (typeof dataSources !== 'object' || dataSources === null) {
    return [];
  }
  const dataSource = (dataSources as Record<string, unknown>)[selectedView.dataSourceId];
  if (typeof dataSource !== 'object' || dataSource === null) {
    return [];
  }
  const fields = (dataSource as { fields?: unknown }).fields;
  if (typeof fields !== 'object' || fields === null) {
    return [];
  }
  return Object.entries(fields as Record<string, Record<string, unknown>>).map(
    ([fieldId, field]): { fieldId: string; label: string; role: string; type: string } => ({
      fieldId,
      label: typeof field.label === 'string' ? field.label : fieldId,
      role: typeof field.role === 'string' ? field.role : '',
      type: typeof field.type === 'string' ? field.type : '',
    }),
  );
}

/**
 * Svelte 5 响应式工作台状态容器：集中持有会话快照、弹窗/预览/选区状态与派生投影，
 * 替代 `PageAuthoringWorkbench.svelte` 中散落的 `$state` 与 40+ getter/setter 回调袋子。
 */
export const CHAT_WIDTH_DEFAULT = 400;
export const CHAT_WIDTH_MIN = 280;
export const CHAT_WIDTH_MAX = 720;
export const WORKBENCH_NARROW_BREAKPOINT = 760;

export function isNarrowWorkbenchWidth(width?: number): boolean {
  return typeof width === 'number' && width > 0 && width <= WORKBENCH_NARROW_BREAKPOINT;
}

export function clampChatWidth(width: number, containerWidth?: number): number {
  const dynamicMax =
    containerWidth && containerWidth > CHAT_WIDTH_MIN
      ? Math.max(CHAT_WIDTH_MIN, Math.min(CHAT_WIDTH_MAX, Math.floor(containerWidth * 0.6)))
      : CHAT_WIDTH_MAX;
  return Math.round(Math.min(dynamicMax, Math.max(CHAT_WIDTH_MIN, width)));
}

export class WorkbenchStore {
  readonly confirmations: WorkbenchConfirmations;
  confirmationsClosed = false;
  readonly saveFeedback: WorkbenchSaveFeedback;
  removed = false;
  readonly coordinator: ReturnType<typeof createAuthoringCoordinator>;

  authoring = $state.raw<AuthoringSnapshot>(INITIAL_AUTHORING_SNAPSHOT);
  cloudAgent = $state.raw<ReturnType<typeof createWorkingCopyAgent> | null>(null);
  cloudState = $state.raw<WorkingAgentState | null>(null);
  dialogueContext = $state.raw<DialogueMountContext | undefined>(undefined);
  activateTask = $state.raw<(() => void) | null>(null);
  activated = false;

  publication = $state.raw<ReturnType<typeof createAuthoringPublication> | null>(null);
  publicationOpen = $state(false);
  publicationBusy = $state(false);

  parameterReview = $state.raw<ReturnType<typeof createInlineParameterPublication> | null>(null);
  parameterReviewOpen = $state(false);
  parameterInstance = $state.raw<ReturnType<typeof createParameterInstanceSession> | null>(null);
  instanceState = $state.raw<ParameterInstanceViewState>({
    document: null,
    error: '',
    loading: false,
  });

  language = $state.raw<ReturnType<typeof createAuthoringLanguage> | null>(null);
  languageState = $state.raw<LanguageSnapshot | null>(null);
  languageRecovery = $state.raw<ReturnType<typeof createAuthoringLanguageRecovery> | null>(null);
  recoveryState = $state.raw<LanguageRecoverySnapshot | null>(null);

  editError = $state('');
  retainDimensionValues = $state(true);
  replaceBoundTitle = $state(false);

  metadataOpen = $state(false);
  readonly #preview = new WorkbenchPreview();
  historyOpen = $state(false);
  #settingsOpen = $state(false);
  chatCollapsed = $state(false);
  chatWidth = $state(CHAT_WIDTH_DEFAULT);
  inspectorCollapsed = $state(true);
  mobilePanel = $state<'chat' | 'inspector' | null>(null);

  selectedComponent = $state.raw<ComponentLocator | null>(null);
  dataStudioSlot = $state.raw<ComponentDataSlotInfo | null>(null);

  metadataEntryEl = $state.raw<HTMLButtonElement | null>(null);
  workbenchElement = $state.raw<HTMLDivElement | undefined>(undefined);
  flushingInput = false;

  readonly currentDraft = $derived(this.authoring.draft);
  readonly baseRevisionId = $derived(this.authoring.ref?.revisionId ?? null);
  readonly savePending = $derived(
    this.cloudState?.phase === 'preparing' ||
      this.authoring.save?.status === 'pending' ||
      this.authoring.languageLocked ||
      this.publicationBusy,
  );
  readonly hasBackgroundWork = $derived(
    this.authoring.dirty ||
      (this.authoring.sync?.pending ?? 0) > 0 ||
      this.authoring.save?.status === 'unknown' ||
      this.cloudState?.phase === 'running' ||
      this.savePending,
  );
  readonly saveBlocked = $derived(
    this.authoring.sync?.phase === 'unknown' ||
      this.authoring.sync?.phase === 'identity-changed' ||
      this.savePending ||
      this.authoring.save?.status === 'unknown' ||
      (this.authoring.save?.status === 'rejected' && this.authoring.save.code === 'REVISION_CONFLICT'),
  );
  readonly loading = $derived(this.authoring.loading);
  readonly saveNotice = $derived(
    this.authoring.save?.status === 'saved'
      ? `已保存修订 R${this.authoring.save.revision.revisionNumber}`
      : '',
  );
  readonly titleIsBound = $derived(isDraftTitleBound(this.currentDraft));
  readonly displayTitle = $derived(readDisplayTitle(this.currentDraft));
  readonly currentDocument = $derived(this.currentDraft?.pageDocument ?? null);
  readonly canvasDocument = $derived(this.currentDraft?.canvasDocument ?? null);
  readonly pageModel = $derived(this.currentDocument ? workbenchPageViewModel(this.currentDocument) : null);
  readonly selectedNode = $derived(
    this.canvasDocument && this.selectedComponent
      ? resolveAuthoringNode(this.canvasDocument, this.selectedComponent)
      : null,
  );
  readonly selectedView = $derived(viewFromResolvedNode(this.selectedNode, this.pageModel));
  readonly typeCandidates = $derived(
    this.currentDocument && this.selectedView?.dataSourceId
      ? componentCandidatesFor(this.currentDocument, this.selectedView.dataSourceId)
      : [],
  );
  readonly selectedSpan = $derived(readSelectedSpan(this.canvasDocument, this.selectedComponent));
  readonly selectedColumnCount = $derived(
    readSelectedColumnCount(this.canvasDocument, this.selectedComponent),
  );
  readonly selectedFieldRows = $derived(readSelectedFieldRows(this.currentDocument, this.selectedView));
  readonly inspectorProperties = $derived(propertyControls(this.currentDraft, this.selectedComponent));

  constructor(
    coordinator: ReturnType<typeof createAuthoringCoordinator>,
    options?: { settingsOpen?: boolean; confirmations?: WorkbenchConfirmations },
  ) {
    this.coordinator = coordinator;
    this.saveFeedback = new WorkbenchSaveFeedback(coordinator.scope);
    this.confirmations = options?.confirmations ?? new WorkbenchConfirmations();
    this.authoring = coordinator.snapshot();
    this.settingsOpen = options?.settingsOpen ?? false;
  }

  get directPublishing(): boolean {
    return this.saveFeedback.directPublishing;
  }

  get silentAutoSave(): boolean {
    return this.saveFeedback.silentAutoSave;
  }

  get autoSavedLabel(): string {
    return this.saveFeedback.autoSavedLabel;
  }

  get saveError(): string {
    return this.saveFeedback.saveError;
  }

  closeConfirmations(): void {
    this.saveFeedback.close();
    this.confirmationsClosed = true;
    this.confirmations.cancel(this);
  }

  relocateSelection(): void {
    if (this.selectedComponent && this.currentDraft) {
      this.selectedComponent = relocateComponentLocator(
        this.currentDraft.canvasDocument,
        this.selectedComponent,
      );
    }
  }

  get previewOpen(): boolean {
    return this.#preview.open;
  }

  get previewRef(): Readonly<DraftRef> | null {
    return this.#preview.ref;
  }

  get savedPreviewTitle(): string {
    return this.#preview.info?.title ?? '';
  }

  get savedPreviewNumber(): number | undefined {
    return this.#preview.info?.revisionNumber;
  }

  get savedPreviewStatus(): '草稿' | '已发布' | '状态待核实' | undefined {
    return this.#preview.info?.status;
  }

  readSavedPreview(pageId: string, revisionId: string, signal?: AbortSignal): Promise<PageRevision> {
    return this.#preview.read(this.coordinator, pageId, revisionId, signal);
  }

  get settingsOpen(): boolean {
    return this.#settingsOpen;
  }

  set settingsOpen(value: boolean) {
    this.#settingsOpen = value;
    if (!value) {
      this.historyOpen = false;
    }
  }

  openSettings(): void {
    this.settingsOpen = true;
  }

  closeSettings(): void {
    this.settingsOpen = false;
  }

  exitPreview(): void {
    this.#preview.select(false, null);
  }

  togglePreview(): void {
    const nextOpen = !this.previewOpen;
    if (nextOpen) {
      this.closeSettings();
      this.closeMobilePanel();
      this.dataStudioSlot = null;
    }
    this.#preview.select(nextOpen, null);
  }

  toggleChatPanel(): void {
    this.chatCollapsed = !this.chatCollapsed;
  }

  setChatWidth(width: number, containerWidth?: number): void {
    this.chatWidth = clampChatWidth(width, containerWidth ?? this.workbenchElement?.clientWidth);
  }

  resetChatWidth(): void {
    this.chatWidth = CHAT_WIDTH_DEFAULT;
  }

  toggleInspectorPanel(): void {
    this.inspectorCollapsed = !this.inspectorCollapsed;
  }

  openInspectorPanel(): void {
    if (isNarrowWorkbenchWidth(this.workbenchElement?.clientWidth)) {
      this.mobilePanel = 'inspector';
    } else {
      this.inspectorCollapsed = false;
    }
  }

  toggleMobilePanel(panel: 'chat' | 'inspector'): void {
    this.mobilePanel = this.mobilePanel === panel ? null : panel;
  }

  closeMobilePanel(): void {
    this.mobilePanel = null;
  }

  setPreviewSource(source: string): void {
    this.#preview.select(this.previewOpen, source === 'saved' ? this.authoring.ref : null);
  }

  openRecoveryPreview(ref: DraftRef): void {
    this.closeSettings();
    this.closeMobilePanel();
    this.dataStudioSlot = null;
    this.#preview.select(true, ref);
  }

  rebindDataStudioSlot(newId: string): void {
    if (this.dataStudioSlot) {
      this.dataStudioSlot = { ...this.dataStudioSlot, dataSourceId: newId, sharedWith: [] };
    }
  }
}
