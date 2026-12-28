import { normalizePageDocument, type PageDocument } from '@metriccanvas/page';
import type { PageRevision } from '../../page-assets/contract';
import type { CanvasAuthoringDraft } from '../editing/document-edit';
import { refOf } from './coordinator-helpers';
import type { AuthoringStorage, StorageScope } from './authoring-storage';
import { createMultiStepHistoryController, type HistoryController } from './history-controller';
import {
  buildSaveCommand,
  createInitialSyncStatus,
  type DurableAuthoringState,
  type DurableSaveCommand,
  isValidOutcomeEnvelope,
  matchesOperationLookup,
  normalizeInitialDurableState,
  type OperationLookup,
  projectDeclaredReceipt,
  type QueuedOperation,
  sameSyncValue,
  savedReceiptMatches,
  type StableSavePort,
  type StrongSaved,
  type StrongSaveOutcome,
  syncErrorMessage,
  type SyncSnapshot,
  unavailableStableSave,
} from './sync-protocol';

type AuthoringSync = Pick<
  AuthoringSyncController,
  | 'snapshot'
  | 'start'
  | 'setOnline'
  | 'subscribe'
  | 'enqueue'
  | 'commit'
  | 'protect'
  | 'rebase'
  | 'undo'
  | 'redo'
  | 'retry'
  | 'dispose'
>;

export {
  unavailableStableSave,
  type DurableAuthoringState,
  type DurableSaveCommand,
  type OperationLookup,
  type StableSavePort,
  type StrongSaved,
  type StrongSaveOutcome,
  type SyncSnapshot,
};

export interface AuthoringSyncOptions {
  initial: DurableAuthoringState;
  manualSave?: boolean;
  storage: AuthoringStorage<DurableAuthoringState>;
  port: StableSavePort;
  operationId?: () => string;
  restoredVersion?: number;
  online?: boolean;
  retryDelays?: readonly number[];
  history?: HistoryController;
  identity: () => Pick<StorageScope, 'actorId' | 'workspaceId'>;
}

interface EnqueueOptions {
  forceOperation?: boolean;
  intent?: NonNullable<QueuedOperation['intent']>;
  clearHistory?: boolean;
}

interface HistoryStep {
  direction: 'undo' | 'redo';
  requested: CanvasAuthoringDraft;
  targetDraft: CanvasAuthoringDraft;
  document: PageDocument;
  retainDimensionValues: boolean;
  label: string;
}

class AuthoringSyncController {
  private readonly options: AuthoringSyncOptions;
  private readonly delays: readonly number[];
  private readonly history: HistoryController;
  private readonly listeners = new Set<(value: SyncSnapshot) => void>();
  private state: DurableAuthoringState;
  private storageVersion: number;
  private durable: boolean;
  private disposed = false;
  private running = false;
  private online: boolean;
  private attempts = 0;
  private retryBlocked = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private historyBusy = false;
  private status: SyncSnapshot;
  private serial: Promise<unknown> = Promise.resolve();

  constructor(options: AuthoringSyncOptions) {
    this.options = options;
    this.delays = options.retryDelays ?? [1000, 3000, 10000];
    this.history = options.history ?? createMultiStepHistoryController();
    this.state = normalizeInitialDurableState(options.initial, {
      manualSave: options.manualSave,
      delivery: options.port.delivery,
      restoredVersion: options.restoredVersion,
    });
    this.storageVersion = options.restoredVersion ?? 0;
    this.durable = options.restoredVersion !== undefined;
    this.online = options.online ?? true;
    this.status = createInitialSyncStatus(this.state, this.durable);
  }

  snapshot(): SyncSnapshot {
    return structuredClone({
      ...this.status,
      pending: this.state.queue.length,
      base: this.state.base,
      canUndo: this.history.canUndo(this.state),
      canRedo: this.history.canRedo(this.state),
      dirty: !!this.state.localDirty || this.state.queue.length > 0,
    });
  }

  private emit(): void {
    if (this.disposed) {
      return;
    }
    for (const listener of this.listeners) {
      listener(this.snapshot());
    }
  }

  private pause(phase: SyncSnapshot['phase'], message: string, code?: string): void {
    this.status = { ...this.status, phase, message, code };
    this.emit();
  }

  private nextOperationId(): string {
    return this.options.operationId?.() ?? crypto.randomUUID();
  }

  private async runStorageTransaction(change: () => void): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    change();
    this.durable = false;
    this.status.protection = 'pending';
    this.emit();
    try {
      this.storageVersion = await this.options.storage.write(
        this.state.scope,
        this.storageVersion,
        structuredClone(this.state),
      );
      if (this.disposed) {
        return false;
      }
      this.durable = true;
      this.status.protection = 'protected';
      this.emit();
      return true;
    } catch (error) {
      this.status = {
        ...this.status,
        phase: 'storage-failed',
        protection: 'failed',
        message: syncErrorMessage(error),
      };
      this.emit();
      return false;
    }
  }

  private transaction(change: () => void): Promise<boolean> {
    const result = this.serial.then((): Promise<boolean> => this.runStorageTransaction(change));
    this.serial = result.catch((): void => {});
    return result;
  }

  private supportsStableDelivery(): boolean {
    return !!this.options.port.stableSave || this.options.port.delivery === 'single';
  }

  private canStartSavingHead(): boolean {
    return (
      this.online &&
      this.supportsStableDelivery() &&
      this.state.queue.length > 0 &&
      !this.state.queue[0].outcome
    );
  }

  private markSavingIfReady(): void {
    if (this.canStartSavingHead() && this.status.phase === 'idle') {
      this.status = { ...this.status, phase: 'saving', message: '正在同步…', code: undefined };
    }
  }

  private canPump(): boolean {
    if (this.running || this.disposed || !this.durable) {
      return false;
    }
    return this.state.queue.length > 0 && this.online;
  }

  private canContinue(): boolean {
    if (this.disposed || !this.durable || !this.online) {
      return false;
    }
    return this.state.queue.length > 0;
  }

  private shouldPumpAgain(): boolean {
    if (!this.canContinue()) {
      return false;
    }
    return !this.state.queue[0].outcome && this.supportsStableDelivery();
  }

  private retryAvailable(): boolean {
    if (this.disposed || this.running) {
      return false;
    }
    return this.online;
  }

  private canScheduleAutomaticRetry(): boolean {
    if (this.options.manualSave || this.options.port.delivery === 'single') {
      return false;
    }
    if (this.timer || this.disposed || this.running) {
      return false;
    }
    if (!this.online || !this.durable || this.retryBlocked) {
      return false;
    }
    if (!this.options.port.stableSave || !this.state.queue.length) {
      return false;
    }
    return this.state.queue[0].outcome?.status !== 'rejected' && this.attempts < this.delays.length;
  }

  private scheduleRetry(): void {
    if (!this.canScheduleAutomaticRetry()) {
      return;
    }
    this.timer = setTimeout((): void => {
      this.timer = null;
      this.attempts++;
      void this.retry(false);
    }, this.delays[this.attempts]);
  }

  private resetRetry(manual: boolean): void {
    if (!manual) {
      return;
    }
    this.attempts = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private isSingleManualMode(): boolean {
    return this.options.port.delivery === 'single' && this.options.manualSave === true;
  }

  private async verifySaveOutcome(
    command: DurableSaveCommand,
    rawOutcome: StrongSaveOutcome,
  ): Promise<StrongSaveOutcome> {
    if (!isValidOutcomeEnvelope(command, rawOutcome)) {
      this.retryBlocked = true;
      return {
        status: 'unknown',
        operationId: command.context.operationId,
        message: 'RESPONSE_MISMATCH：操作回执不匹配。',
      };
    }
    if (rawOutcome.status !== 'saved') {
      return rawOutcome;
    }
    const matching = savedReceiptMatches(command, rawOutcome, this.options.port.delivery);
    let verified = false;
    try {
      verified = matching && (await this.options.port.verifySaved(command, rawOutcome));
    } catch {
      /* uncertain verification never acknowledges a save */
    }
    if (verified) {
      return rawOutcome;
    }
    this.retryBlocked = true;
    return {
      status: 'unknown',
      operationId: command.context.operationId,
      message: 'RESPONSE_MISMATCH：保存引用或完整性验证失败。',
    };
  }

  private async accept(
    command: DurableSaveCommand,
    rawOutcome: StrongSaveOutcome,
  ): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    const verifiedOutcome = await this.verifySaveOutcome(command, rawOutcome);
    if (this.disposed) {
      return false;
    }
    const result = projectDeclaredReceipt(command, verifiedOutcome);
    const restoreSingleManualDraft = this.isSingleManualMode() && result.status !== 'saved';
    const protectedResult = await this.transaction((): void => {
      const head = this.state.queue[0];
      if (!head || head.operationId !== command.context.operationId) {
        return;
      }
      if (result.status === 'saved') {
        this.state.base = result.ref;
        if (result.revision) {
          this.state.confirmed = result.revision;
        }
        this.state.queue.shift();
        this.status.lastSaved = result;
      } else if (restoreSingleManualDraft) {
        this.state.queue.shift();
        this.state.localDirty = true;
      } else {
        head.outcome = result;
      }
    });
    if (!protectedResult) {
      return false;
    }
    if (result.status === 'saved') {
      if (this.state.queue.length === 0 || !this.online) {
        this.pause('idle', '');
      }
      return true;
    }
    this.pause(
      result.status === 'rejected' ? 'rejected' : 'unknown',
      result.message ?? '保存结果未确定，已暂停同步。',
      result.status === 'rejected' ? result.code : undefined,
    );
    return false;
  }

  private async freezeCommand(operation: QueuedOperation): Promise<DurableSaveCommand | null> {
    if (operation.command) {
      return operation.command;
    }
    const protectedCommand = await this.transaction((): void => {
      operation.command = buildSaveCommand(this.state, operation);
    });
    if (!protectedCommand || this.disposed) {
      return null;
    }
    return operation.command ?? null;
  }

  private async sendOperation(operationId: string, frozen: DurableSaveCommand): Promise<boolean> {
    const command = structuredClone(frozen);
    if (this.status.phase !== 'saving' || this.status.message !== '正在同步…') {
      this.pause('saving', '正在同步…');
    }
    let outcome: StrongSaveOutcome;
    try {
      outcome = await this.options.port.save(command);
    } catch (error) {
      outcome = {
        status: 'unknown',
        operationId,
        message: syncErrorMessage(error),
      };
    }
    return this.accept(command, outcome);
  }

  private async pump(): Promise<void> {
    if (!this.canPump()) {
      if (!this.online && this.status.phase === 'saving') {
        this.pause('idle', '');
      }
      return;
    }
    if (!this.supportsStableDelivery()) {
      this.pause('unavailable', '服务尚未确认稳定幂等保存，工作已在浏览器保护。');
      return;
    }
    if (this.state.queue[0].outcome) {
      return;
    }
    this.running = true;
    if (this.status.phase !== 'saving' || this.status.message !== '正在同步…') {
      this.pause('saving', '正在同步…');
    }
    try {
      while (this.canContinue()) {
        const operation = this.state.queue[0];
        if (operation.outcome) {
          break;
        }
        const command = await this.freezeCommand(operation);
        if (!command || !(await this.sendOperation(operation.operationId, command))) {
          break;
        }
      }
    } finally {
      this.running = false;
      if (this.shouldPumpAgain()) {
        queueMicrotask((): undefined => void this.pump());
      } else {
        if (this.status.phase === 'saving') {
          this.pause('idle', '');
        }
        this.scheduleRetry();
      }
    }
  }

  start(): void {
    if (!this.durable) {
      void this.transaction((): void => {}).then((protectedWork): void => {
        if (protectedWork) {
          void this.pump();
        }
      });
      return;
    }
    if (this.options.manualSave && this.options.restoredVersion && this.state.queue.length) {
      this.pause('unknown', '恢复的原保存需要核实，不会自动重发。');
      return;
    }
    if (this.state.queue[0]?.outcome) {
      void this.retry(false);
    } else {
      void this.pump();
    }
  }

  setOnline(value: boolean): void {
    const reconnect = !this.online && value;
    this.online = value;
    if (!value) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      if (!this.running && this.status.phase === 'saving') {
        this.pause('idle', '');
      }
    }
    if (reconnect) {
      this.attempts = 0;
      if (!this.retryBlocked) {
        void this.retry(false);
      }
    }
  }

  subscribe(listener: (value: SyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  /** Exactly one call for one committed edit, never an input/drag intermediate. */
  async enqueue(
    draft: CanvasAuthoringDraft,
    description: string,
    retainDimensionValues: boolean,
    { forceOperation = false, intent, clearHistory = false }: EnqueueOptions = {},
  ): Promise<void> {
    if (this.disposed) {
      return;
    }
    const parsed = normalizePageDocument(draft.pageDocument);
    if (!parsed.ok || parsed.document.id !== this.state.scope.pageId) {
      throw new Error('无效页面操作，未加入保存队列。');
    }
    const operationId = this.nextOperationId();
    const persisted = await this.transaction((): void => {
      if (!forceOperation && sameSyncValue(this.state.draft.pageDocument, parsed.document)) {
        this.state.draft = structuredClone(draft);
        return;
      }
      if (clearHistory) {
        this.history.clear(this.state);
      } else {
        this.history.record(this.state, this.state.draft);
      }
      this.state.draft = structuredClone(draft);
      if (this.options.manualSave && !intent) {
        this.state.localDirty = true;
      } else {
        this.state.queue.push({
          operationId,
          document: parsed.document,
          description,
          retainDimensionValues,
          ...(intent ? { intent } : {}),
        });
        this.markSavingIfReady();
      }
    });
    if (persisted) {
      void this.pump();
    }
  }

  /** Freeze exactly the protected manual draft only after an explicit Save. */
  async commit(retainDimensionValues = true): Promise<void> {
    await this.serial;
    if (this.disposed) {
      throw Error('工作台已关闭。');
    }
    if (!this.options.manualSave || this.state.queue.length) {
      await this.retry();
      return;
    }
    if (!this.state.localDirty) {
      return;
    }
    const parsed = normalizePageDocument(this.state.draft.pageDocument);
    if (!parsed.ok) {
      throw Error('页面校验未通过，不能保存。');
    }
    const persisted = await this.transaction((): void => {
      this.state.queue.push({
        operationId: this.nextOperationId(),
        document: structuredClone(parsed.document),
        description: '人工明确保存',
        retainDimensionValues,
        intent: 'saveDraft',
      });
      this.state.localDirty = false;
      this.markSavingIfReady();
    });
    if (persisted) {
      await this.pump();
    }
  }

  async protect(): Promise<boolean> {
    await this.serial;
    return this.durable || (await this.transaction((): void => {}));
  }

  /** A direct metadata edit advances the remote base without sending local content. */
  async rebase(revision: PageRevision, draft: CanvasAuthoringDraft): Promise<void> {
    await this.serial;
    const cannotRebase = this.disposed || this.running || this.state.queue.length > 0;
    if (cannotRebase) {
      throw Error('当前工作不能采用外部页面修订。');
    }
    if (revision.pageId !== this.state.scope.pageId || draft.pageDocument.id !== revision.pageId) {
      throw Error('页面修订身份不匹配。');
    }
    const base = refOf(revision);
    const protectedRebase = await this.transaction((): void => {
      this.history.clear(this.state);
      this.state.base = base;
      this.state.confirmed = structuredClone(revision);
      this.state.draft = structuredClone(draft);
      this.state.localDirty = !sameSyncValue(draft.pageDocument, revision.document);
    });
    if (!protectedRebase) {
      throw Error('新页面基线未能在本地保护。');
    }
  }

  private async settleIssuedOperationsForHistory(label: string): Promise<void> {
    if (
      !this.running &&
      !this.state.queue.some((item): DurableSaveCommand | undefined => item.command)
    ) {
      return;
    }
    await this.retry();
    if (
      this.running ||
      this.state.queue.some((item): DurableSaveCommand | undefined => item.command)
    ) {
      throw Error(`原操作结果尚未确定或存在冲突，请先核实后${label}。`);
    }
  }

  private assertHistoryReady(label: string): void {
    if (this.disposed) {
      throw Error('工作台已关闭。');
    }
    if (!this.durable) {
      throw Error(`本地工作尚未保护，不能${label}。`);
    }
  }

  private async commitHistoryStep({
    direction,
    requested,
    targetDraft,
    document,
    retainDimensionValues,
    label,
  }: HistoryStep): Promise<void> {
    await this.transaction((): void => {
      if (!sameSyncValue(this.state.draft, requested)) {
        throw Error(`${label}期间工作副本已变化。`);
      }
      if (direction === 'undo') {
        this.history.applyUndo(this.state, targetDraft);
      } else {
        this.history.applyRedo(this.state, targetDraft);
      }
      if (this.options.manualSave) {
        this.state.localDirty = true;
      } else {
        this.state.queue.push({
          operationId: this.nextOperationId(),
          document,
          description: direction === 'undo' ? '撤销上一步完整操作' : '重做上一步完整操作',
          retainDimensionValues,
        });
        this.markSavingIfReady();
      }
    });
  }

  private async applyHistoryStep(
    direction: 'undo' | 'redo',
    retainDimensionValues: boolean,
  ): Promise<CanvasAuthoringDraft | null> {
    if (this.historyBusy) {
      return null;
    }
    this.historyBusy = true;
    const label = direction === 'undo' ? '撤销' : '重做';
    try {
      await this.serial;
      this.assertHistoryReady(label);
      const requested = structuredClone(this.state.draft);
      await this.settleIssuedOperationsForHistory(label);
      if (!sameSyncValue(this.state.draft, requested)) {
        throw Error(`${label}期间工作副本已变化，请重新选择操作。`);
      }
      const draft =
        direction === 'undo'
          ? this.history.peekUndo(this.state)
          : this.history.peekRedo(this.state);
      if (!draft) {
        return null;
      }
      const parsed = normalizePageDocument(draft.pageDocument);
      if (!parsed.ok) {
        throw Error(`${label}目标未通过页面校验。`);
      }
      await this.commitHistoryStep({
        direction,
        requested,
        targetDraft: draft,
        document: parsed.document,
        retainDimensionValues,
        label,
      });
      if (this.disposed) {
        throw Error('工作台已关闭，原操作已保留。');
      }
      void this.pump();
      return structuredClone(this.state.draft);
    } finally {
      this.historyBusy = false;
    }
  }

  undo(retainDimensionValues = true): Promise<CanvasAuthoringDraft | null> {
    return this.applyHistoryStep('undo', retainDimensionValues);
  }

  redo(retainDimensionValues = true): Promise<CanvasAuthoringDraft | null> {
    return this.applyHistoryStep('redo', retainDimensionValues);
  }

  private async lookupAndResolveHead(
    head: QueuedOperation,
    command: DurableSaveCommand,
  ): Promise<boolean> {
    const result = await this.options.port.lookup(command.context);
    if (this.disposed) {
      return false;
    }
    if (!matchesOperationLookup(result, head.operationId)) {
      this.retryBlocked = true;
      this.pause('unknown', '操作查询回执不匹配。');
      return false;
    }
    if (result.status === 'not-applied') {
      if (result.retrySafe !== true) {
        this.retryBlocked = true;
        this.pause('unknown', '服务无法保证幂等重试窗口，请保留工作并人工核实。');
        return false;
      }
      await this.transaction((): void => {
        delete head.outcome;
      });
      return true;
    }
    await this.accept(command, result);
    return true;
  }

  /** Explicit retry first resolves the original key; unknown is never treated as not applied. */
  async retry(manual = true): Promise<void> {
    this.resetRetry(manual);
    await this.serial;
    if (!this.retryAvailable()) {
      return;
    }
    if (!this.durable && !(await this.transaction((): void => {}))) {
      return;
    }
    const head = this.state.queue[0];
    if (!head) {
      return;
    }
    if (this.options.port.delivery === 'single') {
      if (!manual) {
        return;
      }
      await this.transaction((): void => {
        head.operationId = this.nextOperationId();
        delete head.command;
        delete head.outcome;
      });
      void this.pump();
      return;
    }
    if (!this.supportsStableDelivery() || !head.command || !head.outcome) {
      void this.pump();
      return;
    }
    if (head.outcome.status === 'rejected') {
      return;
    }
    this.running = true;
    let shouldPump = true;
    try {
      shouldPump = await this.lookupAndResolveHead(head, head.command);
    } catch (error) {
      this.pause('unknown', syncErrorMessage(error));
    } finally {
      this.running = false;
      this.scheduleRetry();
    }
    if (shouldPump) {
      void this.pump();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.history.clear(this.state);
    this.listeners.clear();
  }
}

export function createAuthoringSync(options: AuthoringSyncOptions): AuthoringSync {
  const controller = new AuthoringSyncController(options);
  return {
    snapshot: (): SyncSnapshot => controller.snapshot(),
    start: (): void => controller.start(),
    setOnline: (value: boolean): void => controller.setOnline(value),
    subscribe: (listener: (value: SyncSnapshot) => void): (() => void) =>
      controller.subscribe(listener),
    enqueue: controller.enqueue.bind(controller),
    commit: (retainDimensionValues = true): Promise<void> =>
      controller.commit(retainDimensionValues),
    protect: (): Promise<boolean> => controller.protect(),
    rebase: (revision: PageRevision, draft: CanvasAuthoringDraft): Promise<void> =>
      controller.rebase(revision, draft),
    undo: (retainDimensionValues = true): Promise<CanvasAuthoringDraft | null> =>
      controller.undo(retainDimensionValues),
    redo: (retainDimensionValues = true): Promise<CanvasAuthoringDraft | null> =>
      controller.redo(retainDimensionValues),
    retry: (manual = true): Promise<void> => controller.retry(manual),
    dispose: (): void => controller.dispose(),
  };
}
