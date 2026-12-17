import { DRAFT_SAVED_EVENT, listenForSavedDrafts, type SavedDraft } from '../../dialogue/port';
import type { PageRevision } from '../../page-assets/contract';
import { createAnalysisPageState } from './analysis-page-state';
import {
  assertPreparedContext,
  type AuthoringLanguageOptions,
  authoringDocumentHash,
  buildPrepareLanguageRequest,
  formatLanguageError,
  isSyncWaitSettled,
  type LanguageContext,
  type LanguageLease,
  type LanguageOperation,
  type LanguagePort,
  type LanguagePreparation,
  type LanguageResult,
  type LanguageSnapshot,
  type PrepareLanguageRequest,
  resolveSelectedComponentId,
  syncWaitFailure,
  unavailableLanguagePort,
  validateLanguageDelivery,
} from './language-protocol';

type AuthoringLanguage = Pick<
  AuthoringLanguageController,
  'snapshot' | 'subscribe' | 'start' | 'cancel' | 'lookup' | 'dispose'
>;

export {
  authoringDocumentHash,
  unavailableLanguagePort,
  type AuthoringLanguageOptions,
  type LanguageContext,
  type LanguageOperation,
  type LanguagePort,
  type LanguageResult,
  type LanguageSnapshot,
  type PrepareLanguageRequest,
};

interface ActiveLanguageTurn {
  context: LanguageContext;
  lease: LanguageLease;
  handle: symbol;
  cancelled: boolean;
}

class AuthoringLanguageController {
  private readonly options: AuthoringLanguageOptions;
  private readonly pageState = createAnalysisPageState();
  private readonly listeners = new Set<(value: LanguageSnapshot) => void>();
  private state: LanguageSnapshot = { phase: 'idle', message: '', operations: [], recovery: null };
  private disposed = false;
  private active: ActiveLanguageTurn | null = null;
  private startController: AbortController | null = null;
  private preparation: LanguagePreparation | null = null;
  private stopNotifications: (() => void) | null = null;
  private lookupPending = false;

  constructor(options: AuthoringLanguageOptions) {
    this.options = options;
  }

  private emit(value: Partial<LanguageSnapshot>): void {
    this.state = { ...this.state, ...value };
    for (const listener of this.listeners) {
      listener(structuredClone(this.state));
    }
  }

  private identityMatches(context: LanguageContext): boolean {
    const identity = this.options.identity();
    return context.actorId === identity.actorId && context.workspaceId === identity.workspaceId;
  }

  private isCurrent(turn: ActiveLanguageTurn): boolean {
    return (
      !this.disposed && this.active === turn && turn.lease.current() && this.identityMatches(turn.context)
    );
  }

  private finish(turn: ActiveLanguageTurn): void {
    if (this.active !== turn) {
      return;
    }
    this.stopNotifications?.();
    this.stopNotifications = null;
    turn.lease.release();
    this.active = null;
    this.startController?.abort();
    this.startController = null;
  }

  private validateDeliveryForTurn(
    turn: ActiveLanguageTurn,
    draftId: string,
    result: { binding: LanguageContext; draft: SavedDraft },
    signal: AbortSignal,
  ): SavedDraft {
    if (signal.aborted || !this.isCurrent(turn)) {
      throw Error('RESPONSE_MISMATCH：通知不属于当前可信操作，保留当前页面。');
    }
    return validateLanguageDelivery(turn.context, draftId, result);
  }

  private async trustedRead(
    turn: ActiveLanguageTurn,
    draftId: string,
    signal: AbortSignal,
  ): Promise<SavedDraft> {
    if (!this.isCurrent(turn) || turn.context.binding.access === 'read') {
      throw Error('语言操作身份、权限或工作范围已变化。');
    }
    const result = await this.options.port.read(draftId, signal);
    return this.validateDeliveryForTurn(turn, draftId, result, signal);
  }

  private waitForSync(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject): void => {
      let unsubscribe = (): void => {};
      const check = (): void => {
        const state = this.options.coordinator.snapshot();
        if (signal.aborted || this.disposed) {
          unsubscribe();
          reject(Error('已取消等待同步。'));
          return;
        }
        const failure = syncWaitFailure(state);
        if (failure) {
          unsubscribe();
          reject(Error(failure));
          return;
        }
        if (isSyncWaitSettled(state)) {
          unsubscribe();
          resolve();
        }
      };
      unsubscribe = this.options.coordinator.subscribe((): void => {
        queueMicrotask(check);
      });
      signal.addEventListener('abort', check, { once: true });
    });
  }

  private async handleSavedOutcome(
    turn: ActiveLanguageTurn,
    result: Extract<LanguageResult, { status: 'saved' }>,
  ): Promise<void> {
    if (turn.context.binding.access === 'read') {
      this.emit({
        phase: 'unknown',
        message: 'RESPONSE_MISMATCH：只读轮次收到写入回执，需核实服务结果。',
      });
      return;
    }
    if (result.delivery) {
      const draft = this.validateDeliveryForTurn(
        turn,
        result.draftId,
        result.delivery,
        new AbortController().signal,
      );
      if (
        this.pageState.acceptVerifiedPage(turn.handle, draft.document) !== 'accepted' ||
        !turn.lease.accept(draft)
      ) {
        throw Error('保存回执不能应用到当前工作副本。');
      }
      this.emit({ phase: 'saved', message: '已核对保存回执并更新页面。' });
      this.finish(turn);
      return;
    }
    this.emit({ phase: 'reading', message: '已保存，正在读取可信程序回执。' });
    this.options.target.dispatchEvent(
      new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: result.draftId } }),
    );
  }

  private async handleOutcome(turn: ActiveLanguageTurn, result: LanguageResult): Promise<void> {
    if (!this.isCurrent(turn) || turn.cancelled) {
      return;
    }
    this.emit({
      operations: result.operations.map(({ id, status }): { id: string; status: string } => ({
        id,
        status,
      })),
    });
    if (result.status === 'saved') {
      await this.handleSavedOutcome(turn, result);
      return;
    }
    if (result.status === 'unknown' || result.status === 'pending') {
      this.emit({
        phase: 'unknown',
        message: '保存结果未确认，当前页面与程序候选保留；不会自动重发。',
      });
      return;
    }
    if (result.status === 'waiting') {
      this.pageState.waitForConfirmation(turn.handle);
    } else {
      this.pageState.finishWithoutPage(turn.handle, result.status === 'text' ? 'text' : 'failed');
    }
    this.emit({
      phase: result.status === 'not-applied' ? 'failed' : result.status,
      message: '本轮没有保存新修订，当前页面保留。',
    });
    this.finish(turn);
  }

  private preparationCurrent(controller: AbortController, preparing: LanguagePreparation): boolean {
    return !controller.signal.aborted && !this.disposed && preparing.current();
  }

  private startBlocked(prompt: string): boolean {
    return this.disposed || !!this.active || !!this.startController || !prompt.trim();
  }

  private reportStartFailure(controller: AbortController, error: unknown): void {
    if (this.disposed || controller.signal.aborted) {
      return;
    }
    if (this.active && !this.isCurrent(this.active)) {
      return;
    }
    this.emit({ phase: this.active ? 'unknown' : 'failed', message: formatLanguageError(error) });
  }

  private releasePreparation(controller: AbortController): void {
    if (this.startController === controller) {
      this.preparation?.release();
      this.preparation = null;
      this.startController = null;
    }
  }

  private bindNotifications(turn: ActiveLanguageTurn): () => void {
    return listenForSavedDrafts({
      target: this.options.target,
      captureScope: this.options.coordinator.scope,
      captureIdentity: (): string => JSON.stringify(this.options.identity()),
      read: (draftId, signal): Promise<SavedDraft> => this.trustedRead(turn, draftId, signal),
      onpage: (draft): boolean => {
        if (
          !this.isCurrent(turn) ||
          turn.cancelled ||
          this.pageState.acceptVerifiedPage(turn.handle, draft.document) !== 'accepted'
        ) {
          return false;
        }
        if (!turn.lease.accept(draft)) {
          return false;
        }
        this.emit({ phase: 'saved', message: '已核对保存结果并更新页面。' });
        this.finish(turn);
        return true;
      },
      onerror: (error): void => {
        if (this.isCurrent(turn) && !turn.cancelled) {
          this.emit({ phase: 'unknown', message: error });
        }
      },
    });
  }

  private async prepareActiveTurn(
    controller: AbortController,
    preparing: LanguagePreparation,
    intent: { mode?: 'new' | 'existing'; access?: 'read' | 'write' },
  ): Promise<ActiveLanguageTurn | null> {
    if (!this.options.port.prepare) {
      throw Error('CAPABILITY_UNAVAILABLE：可信本轮上下文服务尚未接通。');
    }
    const mode = intent.mode ?? 'existing';
    const latest: PageRevision | null =
      mode === 'existing' ? await preparing.latest(controller.signal) : null;
    const selectedComponentId = resolveSelectedComponentId(latest, this.options.selection?.());
    const nextId = this.options.id ?? ((): ReturnType<Crypto['randomUUID']> => crypto.randomUUID());
    const request = buildPrepareLanguageRequest(this.options.identity(), nextId, {
      mode,
      latest,
      access: intent.access ?? 'write',
      selectedComponentId,
    });
    const expectedHash = latest ? await authoringDocumentHash(latest.document) : null;
    if (!this.preparationCurrent(controller, preparing)) {
      return null;
    }
    const binding = await this.options.port.prepare(structuredClone(request), controller.signal);
    if (!this.preparationCurrent(controller, preparing)) {
      return null;
    }
    assertPreparedContext(binding, request, latest, expectedHash, selectedComponentId);
    if (latest) {
      await preparing.adoptLatest(latest);
      await this.waitForSync(controller.signal);
    }
    if (!this.preparationCurrent(controller, preparing)) {
      return null;
    }
    const lease = preparing.acquire(mode === 'new' ? binding.pageId : undefined);
    this.preparation = null;
    const context: LanguageContext = {
      ...lease.identity,
      base: binding.baseRef,
      binding,
      retainDimensionValues: lease.retainDimensionValues,
      runId: request.runId,
      operationId: request.requestId,
    };
    return { context, lease, handle: this.pageState.begin(), cancelled: false };
  }

  snapshot(): LanguageSnapshot {
    if (this.active && !this.identityMatches(this.active.context)) {
      return {
        phase: 'unknown',
        message: '身份已变化，请重新打开页面。',
        operations: [],
        recovery: null,
      };
    }
    return structuredClone(this.state);
  }

  subscribe(listener: (value: LanguageSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  async start(
    prompt: string,
    intent: { mode?: 'new' | 'existing'; access?: 'read' | 'write' } = {},
  ): Promise<void> {
    if (this.startBlocked(prompt)) {
      return;
    }
    const controller = new AbortController();
    this.startController = controller;
    this.emit({
      phase: 'synchronizing',
      message: '等待当前工作同步完成。',
      operations: [],
      recovery: null,
    });
    try {
      const preparing = this.options.coordinator.beginPreparation();
      this.preparation = preparing;
      preparing.flush((): void => this.options.flushPendingInput?.());
      await preparing.synchronize();
      await this.waitForSync(controller.signal);
      if (!this.preparationCurrent(controller, preparing)) {
        return;
      }
      const turn = await this.prepareActiveTurn(controller, preparing, intent);
      if (!turn) {
        return;
      }
      this.active = turn;
      this.stopNotifications = this.bindNotifications(turn);
      this.emit({ phase: 'running', message: '语言修改处理中，暂不能手工修改当前页面。' });
      const result = await this.options.port.run(structuredClone(turn.context), prompt, controller.signal);
      await this.handleOutcome(turn, result);
    } catch (error) {
      this.reportStartFailure(controller, error);
    } finally {
      this.releasePreparation(controller);
    }
  }

  cancel(): void {
    this.startController?.abort();
    this.startController = null;
    this.preparation?.release();
    this.preparation = null;
    if (this.active) {
      this.active.cancelled = true;
      this.pageState.cancel(this.active.handle);
      this.stopNotifications?.();
      this.stopNotifications = null;
      this.emit({ phase: 'cancelled', message: '已停止本地接收；已发保存仍需查询实际结果。' });
      return;
    }
    this.emit({ phase: 'cancelled', message: '已取消等待，当前页面保留。' });
  }

  private async handleCancelledLookup(
    turn: ActiveLanguageTurn,
    result: LanguageResult,
    signal: AbortSignal,
  ): Promise<void> {
    if (result.status === 'saved') {
      const draft = result.delivery
        ? this.validateDeliveryForTurn(turn, result.draftId, result.delivery, signal)
        : await this.trustedRead(turn, result.draftId, signal);
      if (this.pageState.snapshot().phase !== 'cancelled') {
        return;
      }
      this.emit({
        phase: 'recovered',
        recovery: draft.ref,
        message: '取消后服务已保存；当前页面保留，可查看该精确修订。',
      });
      // Keep the lease: the service head advanced, so old local content is not a synchronized base.
      return;
    }
    if (['not-applied', 'failed', 'text', 'waiting'].includes(result.status)) {
      this.emit({ phase: 'cancelled', message: '已确认本轮未保存，当前页面保留。' });
      this.finish(turn);
      return;
    }
    this.emit({ phase: 'unknown', message: '取消后的保存结果仍待确认，请继续查询原操作。' });
  }

  async lookup(): Promise<void> {
    const turn = this.active;
    if (!turn || this.lookupPending) {
      return;
    }
    if (!this.isCurrent(turn)) {
      this.emit({
        phase: 'unknown',
        message: '身份或工作范围已变化，请重新打开页面。',
        operations: [],
        recovery: null,
      });
      return;
    }
    this.lookupPending = true;
    try {
      const controller = new AbortController();
      const result = await this.options.port.lookup(structuredClone(turn.context), controller.signal);
      if (!this.isCurrent(turn)) {
        return;
      }
      if (!turn.cancelled) {
        await this.handleOutcome(turn, result);
      } else {
        await this.handleCancelledLookup(turn, result, controller.signal);
      }
    } catch (error) {
      if (this.isCurrent(turn)) {
        this.emit({ phase: 'unknown', message: formatLanguageError(error) });
      }
    } finally {
      this.lookupPending = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.startController?.abort();
    this.preparation?.release();
    this.stopNotifications?.();
    this.active?.lease.release();
    this.active = null;
    this.pageState.reset();
    this.listeners.clear();
  }
}

export function createAuthoringLanguage(options: AuthoringLanguageOptions): AuthoringLanguage {
  const controller = new AuthoringLanguageController(options);
  return {
    snapshot: (): LanguageSnapshot => controller.snapshot(),
    subscribe: (listener: (value: LanguageSnapshot) => void): (() => void) =>
      controller.subscribe(listener),
    start: (
      prompt: string,
      intent: { mode?: 'new' | 'existing'; access?: 'read' | 'write' } = {},
    ): Promise<void> => controller.start(prompt, intent),
    cancel: (): void => controller.cancel(),
    lookup: (): Promise<void> => controller.lookup(),
    dispose: (): void => controller.dispose(),
  };
}
