import type { RevisionHistoryPage } from './authoring-history';
import { canonicalizeJson, type PageDocument } from '@metriccanvas/page';
import { type ReadSavedDraft, type SavedDraft, unavailableDraftReader } from '../../dialogue/port';
import type { PageRevision } from '../../page-assets/contract';
import { createCanvasAuthoringDraft, type CanvasAuthoringDraft } from '../editing/document-edit';
import type { createAuthoringSync } from './authoring-sync';
import {
  assertValidTemplatePublication,
  type AuthoringCapabilities,
  type AuthoringCoordinatorOptions,
  type AuthoringPort,
  type AuthoringSnapshot,
  confirmedPageAssetCapabilities,
  coordinatorErrorMessage,
  type DraftRef,
  identityScopeKey,
  isIncompatibleSavedDraft,
  type LocalWorkRecord,
  type OperationContext,
  parsePreviewDraftInput,
  refOf,
  sameCanonicalJson,
  samePagePreviousDraft,
  type SaveOutcome,
} from './coordinator-helpers';
import {
  type CoordinatorIoHost,
  runCoordinatorAttachSync,
  runCoordinatorListHistory,
  runCoordinatorLoad,
  runCoordinatorPreview,
  runCoordinatorRestoreRevision,
  runCoordinatorSave,
  type SyncConfig,
} from './coordinator-io';
import {
  type CoordinatorLeaseHost,
  createLanguageLease,
  createPreparationLease,
  type LanguageLease,
  type PreparationLease,
} from './coordinator-leases';

type AuthoringCoordinator = Pick<
  AuthoringCoordinatorController,
  | 'snapshot'
  | 'scope'
  | 'enableAutoSync'
  | 'setOnline'
  | 'setRetainDimensionValues'
  | 'retrySync'
  | 'requireSynchronizedRef'
  | 'beginLanguage'
  | 'beginPreparation'
  | 'protect'
  | 'subscribe'
  | 'replaceDraft'
  | 'applyPreview'
  | 'load'
  | 'acceptSavedDraft'
  | 'undo'
  | 'redo'
  | 'publish'
  | 'publishTemplate'
  | 'listHistory'
  | 'restoreRevision'
  | 'preview'
  | 'save'
  | 'dispose'
> & { capabilities: AuthoringCapabilities; readSavedDraft: ReadSavedDraft };

export {
  confirmedPageAssetCapabilities,
  type AuthoringCapabilities,
  type AuthoringCoordinatorOptions,
  type AuthoringPort,
  type AuthoringSnapshot,
  type DraftRef,
  type OperationContext,
  type SaveOutcome,
};

class AuthoringCoordinatorController implements CoordinatorLeaseHost, CoordinatorIoHost {
  readonly options: AuthoringCoordinatorOptions;
  private readonly listeners = new Set<(state: AuthoringSnapshot) => void>();
  state: AuthoringSnapshot = {
    draft: null,
    ref: null,
    loading: false,
    languageLocked: false,
    dirty: false,
    save: null,
    error: '',
    sync: null,
  };
  private epoch = 0;
  languageLease: symbol | null = null;
  preparation: symbol | null = null;
  private flushing = false;
  private unmodifiedPreview = false;
  owner: string | null = null;
  syncConfig: SyncConfig | null = null;
  sync: ReturnType<typeof createAuthoringSync> | null = null;
  retainDimensionValues = true;
  online = true;
  disposed = false;
  private read: AbortController | null = null;

  readSavedDraft: ReadSavedDraft = async (draftId, signal): Promise<SavedDraft> => {
    if (this.preparation || this.languageLease || this.languageBlocked()) {
      throw new Error('保存结果未确定或身份已变化，暂不能接收新的草稿。');
    }
    if (this.state.dirty) {
      throw new Error('工作副本有未保存修改，保留当前页面，请先保存后重试草稿通知。');
    }
    if (!this.options.port.capabilities.exactDraftRead || !this.options.port.readSavedDraft) {
      return unavailableDraftReader(draftId, signal);
    }
    const expected = this.scope();
    const result = await this.options.port.readSavedDraft(draftId, signal);
    const abortedOrStale = signal.aborted || this.scope() !== expected;
    if (abortedOrStale || this.languageBlocked() || this.state.dirty) {
      throw new Error('草稿读取期间工作范围已变化，保留当前工作副本。');
    }
    return result;
  };

  constructor(options: AuthoringCoordinatorOptions) {
    this.options = options;
  }

  get port(): AuthoringPort {
    return this.options.port;
  }

  get manualSave(): boolean | null {
    return this.options.manualSave ?? null;
  }

  get hasSyncConfig(): boolean {
    return this.syncConfig !== null;
  }

  get activeReadSignal(): AbortSignal | undefined {
    return this.read?.signal;
  }

  identity(): { actorId: string; workspaceId: string } {
    return this.options.identity();
  }

  snapshot(): AuthoringSnapshot {
    return structuredClone(this.state);
  }

  emit(): void {
    for (const listener of this.listeners) {
      listener(this.snapshot());
    }
  }

  identityKey(): string {
    return identityScopeKey(this.options.identity());
  }

  scope(): string {
    return `${this.epoch}:${this.identityKey()}`;
  }

  setOwnerToCurrentIdentity(): void {
    this.owner = this.identityKey();
  }

  setFlushing(value: boolean): void {
    this.flushing = value;
  }

  setLanguageLease(token: symbol | null): void {
    this.languageLease = token;
  }

  setPreparation(token: symbol | null): void {
    this.preparation = token;
  }

  patchState(patch: Partial<AuthoringSnapshot>): void {
    if (patch.dirty === false) {
      this.unmodifiedPreview = false;
    }
    this.state = { ...this.state, ...patch };
  }

  startNewRead(): AbortSignal {
    this.epoch++;
    this.read?.abort();
    this.read = new AbortController();
    return this.read.signal;
  }

  advanceEpochAndAbortRead(): void {
    this.epoch++;
    this.read?.abort();
  }

  recoveryLocked(): boolean {
    return (
      this.state.sync?.phase === 'rejected' ||
      this.state.save?.status === 'unknown' ||
      this.state.save?.status === 'pending' ||
      this.state.sync?.phase === 'unknown'
    );
  }

  private unresolved(): boolean {
    return (
      this.state.loading ||
      this.state.sync?.protection === 'failed' ||
      this.state.save?.status === 'pending' ||
      this.state.save?.status === 'unknown' ||
      (this.state.sync?.pending ?? 0) > 0
    );
  }

  languageBlocked(): boolean {
    return (
      this.disposed ||
      this.unresolved() ||
      (this.owner !== null && this.owner !== this.identityKey()) ||
      (!!this.syncConfig && !!this.state.draft && this.state.sync?.protection !== 'protected')
    );
  }

  workBlocked(): boolean {
    return !!this.preparation || !!this.languageLease || this.disposed || this.unresolved();
  }

  restorationBlocked(): boolean {
    return !!this.preparation || !!this.languageLease || this.disposed || this.owner !== this.identityKey();
  }

  savePermitted(permit?: symbol): boolean {
    return !(this.preparation && this.preparation !== permit) && !this.languageLease && !this.disposed;
  }

  saveBlockedByReceipt(): boolean {
    const syncBlocking = !!this.sync && this.state.sync?.protection === 'failed';
    const pendingOrUnknown =
      this.state.loading ||
      syncBlocking ||
      this.state.save?.status === 'pending' ||
      this.state.save?.status === 'unknown' ||
      (this.state.sync?.pending ?? 0) > 0;
    return (
      pendingOrUnknown ||
      (this.state.save?.status === 'rejected' && this.state.save.code === 'REVISION_CONFLICT')
    );
  }

  private replacementBlocked(): boolean {
    const manualPending = !!this.options.manualSave && (this.state.sync?.pending ?? 0) > 0;
    const syncLoading = !!this.syncConfig && this.state.loading;
    return !!(
      (this.preparation && !this.flushing) ||
      this.languageLease ||
      this.recoveryLocked() ||
      this.disposed ||
      syncLoading ||
      this.state.save?.status === 'pending' ||
      manualPending
    );
  }

  currentScopeMatches(expected: string): boolean {
    return !this.disposed && this.scope() === expected;
  }

  change(draft: CanvasAuthoringDraft): void {
    this.epoch++;
    this.read?.abort();
    this.state = { ...this.state, draft: structuredClone(draft), loading: false, error: '' };
  }

  adoptLoadedRevision(revision: PageRevision, pageId: string): void {
    if (revision.pageId !== pageId || revision.document.id !== pageId) {
      throw new Error('RESPONSE_MISMATCH：页面身份不匹配。');
    }
    const ref = refOf(revision);
    const parsed = createCanvasAuthoringDraft({ ...revision.document });
    if (!parsed.ok) {
      throw new Error(parsed.message);
    }
    this.owner = this.identityKey();
    this.unmodifiedPreview = false;
    this.change(parsed.draft);
    this.state = { ...this.state, ref, dirty: false, save: null };
  }

  disposeActiveSync(): void {
    this.sync?.dispose();
    this.sync = null;
  }

  bindSyncInstance(active: ReturnType<typeof createAuthoringSync>): void {
    this.sync = active;
    active.subscribe((value): void => {
      if (this.disposed || this.sync !== active) {
        return;
      }
      if (this.owner !== this.identityKey()) {
        this.state = { ...this.state, error: '身份已变化，原队列已停写停发，请重新打开页面。' };
        this.emit();
        return;
      }
      const nextDirty = value.dirty ?? value.pending > 0;
      if (!nextDirty) {
        this.unmodifiedPreview = false;
      }
      this.state = {
        ...this.state,
        sync: value,
        ref: value.base,
        dirty: nextDirty,
        languageLocked: !!this.preparation || !!this.languageLease || value.phase === 'unknown',
      };
      this.emit();
    });
  }

  attachSync(
    prepared?: LocalWorkRecord | null,
    incoming = false,
    receipt?: PageRevision,
    undoDraft?: CanvasAuthoringDraft,
  ): Promise<void> {
    return runCoordinatorAttachSync(this, prepared, incoming, receipt, undoDraft);
  }

  enableAutoSync(config: SyncConfig): void {
    // 即使调用方复用配置对象，每次启用也要区分上一次尚未结束的读取。
    this.syncConfig = { storage: config.storage, port: config.port };
    if (this.state.draft) {
      void this.attachSync();
    }
  }

  setOnline(value: boolean): void {
    this.online = value;
    this.sync?.setOnline(value);
  }

  setRetainDimensionValues(value: boolean): void {
    const readyWithoutPreparation = !this.preparation || this.flushing;
    if (readyWithoutPreparation && !this.languageLease && !this.recoveryLocked()) {
      this.retainDimensionValues = value;
    }
  }

  async retrySync(): Promise<void> {
    await this.sync?.retry();
  }

  /** Shared gate for consumers that require fully synchronized content (including publication). */
  requireSynchronizedRef(): DraftRef {
    if (this.preparation || this.languageLease || this.languageBlocked()) {
      throw new Error('工作尚未完成同步，暂不能进入语言修改或发布。');
    }
    if (!this.state.ref || this.state.dirty || this.owner !== this.identityKey()) {
      throw new Error('工作尚未完成同步，暂不能进入语言修改或发布。');
    }
    return structuredClone(this.state.ref);
  }

  /** Local lease; trusted Relay association is separately verified by authoring-language. */
  beginLanguage(newPageId?: string, workingCopy = false): LanguageLease {
    if (this.preparation || this.languageLease || this.languageBlocked()) {
      throw Error('等待当前工作保护后再进行语言修改。');
    }
    if (this.state.dirty && !workingCopy) {
      throw Error('等待当前工作保护后再进行语言修改。');
    }
    const identity = this.options.identity();
    if (!identity.actorId || !identity.workspaceId) {
      throw Error('身份失效。');
    }
    const token = Symbol('language');
    this.languageLease = token;
    this.state = { ...this.state, languageLocked: true };
    this.emit();
    return createLanguageLease(this, token, identity, newPageId, workingCopy);
  }

  /** Locks new writers before draining already-started input. Sync itself remains live. */
  beginPreparation(): PreparationLease {
    if (this.preparation || this.languageLease || this.disposed) {
      throw Error('当前轮次尚未结束。');
    }
    const token = Symbol('preparation');
    const identity = this.identityKey();
    this.preparation = token;
    this.state = { ...this.state, languageLocked: true };
    this.emit();
    return createPreparationLease(this, token, identity);
  }

  async protect(): Promise<boolean> {
    return this.sync ? this.sync.protect() : !this.state.dirty;
  }

  subscribe(listener: (state: AuthoringSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  replaceDraft(
    draft: CanvasAuthoringDraft,
    description = '手工页面修改',
    forceOperation = false,
    clearHistory = false,
  ): boolean {
    if (this.replacementBlocked()) {
      return false;
    }
    if (this.owner && this.owner !== this.identityKey()) {
      this.state = { ...this.state, error: '身份已变化，请重新打开页面后编辑。' };
      this.emit();
      return false;
    }
    if (this.state.ref && draft.pageDocument.id !== this.state.ref.pageId) {
      this.state = { ...this.state, error: 'RESPONSE_MISMATCH：编辑不能改变页面身份。' };
      this.emit();
      return false;
    }
    this.owner ??= this.identityKey();
    this.unmodifiedPreview = false;
    const changed = !sameCanonicalJson(this.state.draft?.pageDocument, draft.pageDocument);
    this.change(draft);
    if (changed || forceOperation) {
      this.state = { ...this.state, dirty: true };
    }
    if (this.state.save?.status === 'saved') {
      this.state = { ...this.state, save: null };
    }
    this.emit();
    if (this.sync) {
      void this.sync
        .enqueue(draft, description, this.retainDimensionValues, { forceOperation, clearHistory })
        .catch((error: unknown): void => {
          this.state = { ...this.state, error: coordinatorErrorMessage(error) };
          this.emit();
        });
    }
    return true;
  }

  /** Supplied metadata has no saved-revision receipt; apply locally without provider requests. */
  applyPreview(previewJson: unknown): boolean {
    const hasLeaseOrLock = Boolean(this.preparation || this.languageLease || this.recoveryLocked());
    const hasPendingOrForeignOwner =
      (this.state.sync?.pending ?? 0) > 0 ||
      (this.owner !== null && this.owner !== this.identityKey());
    if (hasLeaseOrLock || this.disposed || hasPendingOrForeignOwner) {
      throw new Error('当前有未完成操作或身份已变化，暂不能应用页面文档。');
    }
    if (this.state.dirty && !this.unmodifiedPreview) {
      throw new Error('工作副本有未保存修改，保留当前页面，请先保存后再应用页面文档。');
    }
    const draft = parsePreviewDraftInput(previewJson);
    this.sync?.dispose();
    this.sync = null;
    this.owner = this.identityKey();
    this.change(draft);
    this.unmodifiedPreview = true;
    this.state = {
      ...this.state,
      ref: null,
      dirty: true,
      save: null,
      sync: null,
    };
    this.emit();
    if (this.syncConfig) {
      void this.attachSync(undefined, true).then(async (): Promise<void> => {
        await this.sync?.enqueue(draft, '应用页面工作副本', this.retainDimensionValues, { forceOperation: true });
      });
    }
    return true;
  }

  load(
    pageId: string,
    optionsForLoad?: { refreshCurrent?: boolean; resourceId?: string; localOnly?: boolean },
  ): Promise<void> {
    return runCoordinatorLoad(this, pageId, optionsForLoad);
  }

  acceptSavedDraft(draft: SavedDraft, lease?: symbol, newPage = false): boolean {
    const conflictingLanguageLease = Boolean(this.languageLease && this.languageLease !== lease);
    if (this.preparation || conflictingLanguageLease || this.languageBlocked()) {
      return false;
    }
    const dirtyConflict = this.state.dirty && lease !== this.languageLease;
    if (dirtyConflict || isIncompatibleSavedDraft(draft, newPage, this.state.ref, this.state.draft)) {
      this.state = { ...this.state, error: '草稿通知与当前工作副本不兼容，保留当前页面。' };
      this.emit();
      return false;
    }
    const invalidAssetDraftRevision =
      !Number.isSafeInteger(draft.revisionNumber) ||
      Number(draft.revisionNumber) < 1 ||
      draft.isDraft !== true;
    if (this.options.port.assets && invalidAssetDraftRevision) {
      return false;
    }
    const receipt: PageRevision | undefined = draft.revisionNumber
      ? {
          ...draft.ref,
          document: draft.document,
          revisionNumber: draft.revisionNumber,
          isDraft: draft.isDraft,
        }
      : undefined;
    const parsed = createCanvasAuthoringDraft({ ...draft.document });
    if (!parsed.ok) {
      this.state = { ...this.state, error: parsed.message };
      this.emit();
      return false;
    }
    const previousDraft = samePagePreviousDraft(this.state.draft, parsed.draft, newPage);
    this.owner = this.identityKey();
    this.unmodifiedPreview = false;
    this.change(parsed.draft);
    this.state = { ...this.state, ref: structuredClone(draft.ref), dirty: false, save: null };
    void this.attachSync(undefined, true, receipt, previousDraft);
    this.emit();
    return true;
  }

  private async applyHistoryDirection(direction: 'undo' | 'redo'): Promise<void> {
    const label = direction === 'undo' ? '撤销' : '重做';
    const leaseOrDisposed = Boolean(this.preparation || this.languageLease || this.disposed);
    if (leaseOrDisposed || this.state.loading) {
      throw Error(`当前工作副本不能${label}。`);
    }
    if (!this.sync || this.owner !== this.identityKey()) {
      throw Error(`当前工作副本不能${label}。`);
    }
    const expected = this.scope();
    const draft =
      direction === 'undo'
        ? await this.sync.undo(this.retainDimensionValues)
        : await this.sync.redo(this.retainDimensionValues);
    if (this.disposed || this.scope() !== expected) {
      return;
    }
    if (draft) {
      this.unmodifiedPreview = false;
      this.change(draft);
      this.emit();
    }
  }

  undo(): Promise<void> {
    return this.applyHistoryDirection('undo');
  }

  redo(): Promise<void> {
    return this.applyHistoryDirection('redo');
  }

  async publish(): Promise<void> {
    this.requireSynchronizedRef();
    if (!this.sync || !this.state.draft) {
      throw Error('工作尚未保护。');
    }
    await this.sync.enqueue(this.state.draft, '发布页面', true, { forceOperation: true, intent: 'publish' });
  }

  async publishTemplate(
    document: PageDocument,
    expectedSource: string,
    selectedIds: readonly string[],
  ): Promise<void> {
    const ref = this.requireSynchronizedRef();
    if (expectedSource !== canonicalizeJson({ ref, scope: this.scope() })) {
      throw Error('发布来源已变化');
    }
    if (!this.sync || !this.state.draft || document.id !== ref.pageId) {
      throw Error('工作尚未保护或页面不匹配');
    }
    assertValidTemplatePublication(document, selectedIds);
    const draft = createCanvasAuthoringDraft({ ...document });
    if (!draft.ok) {
      throw Error(draft.message);
    }
    await this.sync.enqueue(draft.draft, '发布参数模板', false, { forceOperation: true, intent: 'publish' });
  }

  listHistory(
    cursor: string | null = null,
    expectedSnapshot?: DraftRef,
    signal?: AbortSignal,
  ): Promise<RevisionHistoryPage> {
    return runCoordinatorListHistory(this, cursor, expectedSnapshot, signal);
  }

  restoreRevision(ref: DraftRef, signal?: AbortSignal): Promise<void> {
    return runCoordinatorRestoreRevision(this, ref, signal);
  }

  /** Current-match preview remains available; false exactRead explicitly forbids claiming historical availability. */
  preview(ref: DraftRef, signal?: AbortSignal): Promise<PageRevision> {
    return runCoordinatorPreview(this, ref, signal);
  }

  save(preparationPermit?: symbol): Promise<SaveOutcome | null> {
    return runCoordinatorSave(this, preparationPermit);
  }

  dispose(): void {
    this.disposed = true;
    this.epoch++;
    this.read?.abort();
    this.sync?.dispose();
    this.listeners.clear();
  }
}

export function createAuthoringCoordinator(options: AuthoringCoordinatorOptions): AuthoringCoordinator {
  const controller = new AuthoringCoordinatorController(options);
  return {
    snapshot: (): AuthoringSnapshot => controller.snapshot(),
    scope: (): string => controller.scope(),
    enableAutoSync: (config: SyncConfig): void => controller.enableAutoSync(config),
    setOnline: (value: boolean): void => controller.setOnline(value),
    setRetainDimensionValues: (value: boolean): void => controller.setRetainDimensionValues(value),
    retrySync: (): Promise<void> => controller.retrySync(),
    requireSynchronizedRef: (): DraftRef => controller.requireSynchronizedRef(),
    beginLanguage: (newPageId?: string, workingCopy = false): LanguageLease =>
      controller.beginLanguage(newPageId, workingCopy),
    beginPreparation: (): PreparationLease => controller.beginPreparation(),
    protect: (): Promise<boolean> => controller.protect(),
    capabilities: options.port.capabilities,
    subscribe: (listener: (state: AuthoringSnapshot) => void): (() => void) =>
      controller.subscribe(listener),
    replaceDraft: (
      draft: CanvasAuthoringDraft,
      description = '手工页面修改',
      forceOperation = false,
    ): boolean => controller.replaceDraft(draft, description, forceOperation),
    applyPreview: (previewJson: unknown): boolean => controller.applyPreview(previewJson),
    load: (
      pageId: string,
      optionsForLoad?: { refreshCurrent?: boolean; resourceId?: string; localOnly?: boolean },
    ): Promise<void> => controller.load(pageId, optionsForLoad),
    readSavedDraft: controller.readSavedDraft,
    acceptSavedDraft: (draft: SavedDraft, lease?: symbol, newPage = false): boolean =>
      controller.acceptSavedDraft(draft, lease, newPage),
    undo: (): Promise<void> => controller.undo(),
    redo: (): Promise<void> => controller.redo(),
    publish: (): Promise<void> => controller.publish(),
    publishTemplate: (
      document: PageDocument,
      expectedSource: string,
      selectedIds: readonly string[],
    ): Promise<void> => controller.publishTemplate(document, expectedSource, selectedIds),
    listHistory: (
      cursor: string | null = null,
      expectedSnapshot?: DraftRef,
      signal?: AbortSignal,
    ): Promise<RevisionHistoryPage> => controller.listHistory(cursor, expectedSnapshot, signal),
    restoreRevision: (ref: DraftRef, signal?: AbortSignal): Promise<void> =>
      controller.restoreRevision(ref, signal),
    preview: (ref: DraftRef, signal?: AbortSignal): Promise<PageRevision> =>
      controller.preview(ref, signal),
    save: (preparationPermit?: symbol): Promise<SaveOutcome | null> => controller.save(preparationPermit),
    dispose: (): void => controller.dispose(),
  };
}
