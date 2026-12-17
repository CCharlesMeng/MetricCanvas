import {
  assertVerifiedSavedDraft,
  type AuthoringLanguageRecoveryOptions,
  formatRecoveryError,
  isProtectionSettled,
  isRecoveryText,
  isTerminalRecovery,
  type LanguageRecoverySnapshot,
  protectionFailureMessage,
  type RecoveryCoordinator,
  type RecoveryIdentity,
  type RecoverySummary,
  recoverySummaryMessage,
  sameCanonicalJson,
  type TrustedLanguageRecoveryPort,
  validateRecoverySummary,
} from './language-recovery-protocol';

type AuthoringLanguageRecovery = Pick<
  AuthoringLanguageRecoveryController,
  'snapshot' | 'subscribe' | 'check' | 'recover' | 'cancel' | 'retryOriginal' | 'openSaved' | 'dispose'
>;

export {
  type AuthoringLanguageRecoveryOptions,
  type LanguageRecoverySnapshot,
  type RecoverySummary,
  type TrustedLanguageRecoveryPort,
};

class AuthoringLanguageRecoveryController {
  private readonly options: AuthoringLanguageRecoveryOptions;
  private readonly listeners = new Set<(snapshot: LanguageRecoverySnapshot) => void>();
  private state: LanguageRecoverySnapshot = {
    phase: 'idle',
    message: '',
    summary: null,
    locked: false,
    busy: false,
  };
  private lease: ReturnType<RecoveryCoordinator['beginLanguage']> | null = null;
  private expected: (RecoveryIdentity & { pageId: string | null }) | null = null;
  private requestedPageId: string | null = null;
  private controller: AbortController | null = null;
  private disposed = false;
  private generation = 0;

  constructor(options: AuthoringLanguageRecoveryOptions) {
    this.options = options;
  }

  private emit(value: Partial<LanguageRecoverySnapshot>): void {
    this.state = { ...this.state, ...value, locked: !!this.lease };
    for (const listener of this.listeners) {
      listener(this.snapshot());
    }
  }

  private identityMatches(): boolean {
    if (!this.expected) {
      return false;
    }
    const identity = this.options.identity();
    return identity.actorId === this.expected.actorId && identity.workspaceId === this.expected.workspaceId;
  }

  private isCurrent(signal: AbortSignal, version: number): boolean {
    if (this.disposed || signal.aborted || this.generation !== version) {
      return false;
    }
    if (!this.expected || !this.identityMatches()) {
      return false;
    }
    return !this.options.currentPageId || this.options.currentPageId() === this.requestedPageId;
  }

  private lock(pageId: string | null): void {
    if (!this.lease) {
      this.lease = this.options.coordinator.beginLanguage(pageId ?? undefined);
    }
  }

  private async consume(summary: RecoverySummary, signal: AbortSignal, version: number): Promise<void> {
    validateRecoverySummary(summary, this.expected, this.state.summary);
    this.expected.pageId = summary.pageId;
    this.emit({
      summary: structuredClone(summary),
      phase: 'pending',
      message: recoverySummaryMessage(summary),
    });
    if (!this.isCurrent(signal, version)) {
      return;
    }
    if (isTerminalRecovery(summary)) {
      this.lease?.release();
      this.lease = null;
      this.emit({ phase: 'ready', message: '服务已确认原操作结束，正在打开页面。' });
      await this.options.resume(summary.pageId);
      if (!this.isCurrent(signal, version)) {
        return;
      }
      this.emit({ message: '原操作已结束，可以继续编辑。' });
    }
  }

  private async runRequest(
    task: (signal: AbortSignal, version: number) => Promise<void>,
    phase: 'checking' | 'busy',
  ): Promise<void> {
    if (this.disposed || this.state.busy) {
      return;
    }
    const active = new AbortController();
    const version = ++this.generation;
    this.controller = active;
    this.emit({ busy: true, phase });
    try {
      await task(active.signal, version);
    } catch (error) {
      if (this.isCurrent(active.signal, version)) {
        this.emit({ phase: 'error', message: formatRecoveryError(error) });
      }
    } finally {
      if (this.controller === active) {
        this.controller = null;
        this.emit({ busy: false });
      }
    }
  }

  private waitForProtection(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject): void => {
      let unsubscribe = (): void => {};
      const done = (error?: Error): void => {
        unsubscribe();
        signal.removeEventListener('abort', check);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const check = (): void => {
        const value = this.options.coordinator.snapshot();
        if (signal.aborted || this.disposed) {
          done(Error('恢复读取已取消。'));
          return;
        }
        const failure = protectionFailureMessage(value);
        if (failure) {
          done(Error(failure));
          return;
        }
        if (isProtectionSettled(value)) {
          done();
        }
      };
      unsubscribe = this.options.coordinator.subscribe((): void => queueMicrotask(check));
      signal.addEventListener('abort', check, { once: true });
    });
  }

  private async runOperation(kind: 'recover' | 'cancel' | 'retryOriginal'): Promise<void> {
    const summary = this.state.summary;
    if (this.disposed || this.state.busy) {
      return;
    }
    if (!summary || !this.expected) {
      return;
    }
    try {
      this.lock(this.expected.pageId);
    } catch (error) {
      this.emit({ phase: 'error', message: formatRecoveryError(error) });
      return;
    }
    await this.runRequest(async (signal, version): Promise<void> => {
      if (!this.isCurrent(signal, version)) {
        return;
      }
      const result =
        kind === 'cancel'
          ? await this.options.port.cancel(summary.recoveryRef, signal)
          : await this.options.port[kind](
              summary.recoveryRef,
              (this.options.id ?? ((): ReturnType<Crypto['randomUUID']> => crypto.randomUUID()))(),
              signal,
            );
      if (this.isCurrent(signal, version)) {
        await this.consume(result, signal, version);
      }
    }, 'busy');
  }

  private isScopeStale(): boolean {
    if (!this.expected) {
      return false;
    }
    if (!this.identityMatches()) {
      return true;
    }
    return Boolean(this.options.currentPageId && this.options.currentPageId() !== this.requestedPageId);
  }

  snapshot(): LanguageRecoverySnapshot {
    if (this.isScopeStale()) {
      return {
        ...this.state,
        summary: null,
        phase: 'error',
        message: '身份或页面已变化，请重新打开页面。',
      };
    }
    return structuredClone(this.state);
  }

  subscribe(listener: (snapshot: LanguageRecoverySnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  async check(pageId: string | null): Promise<void> {
    if (this.disposed || this.state.busy) {
      return;
    }
    if (this.lease && this.expected && this.requestedPageId !== pageId) {
      this.emit({ phase: 'error', message: '原操作尚未核实，不能切换页面。' });
      return;
    }
    if (this.lease && this.state.summary) {
      return;
    }
    this.requestedPageId = pageId;
    const expected = { ...this.options.identity(), pageId };
    this.expected = expected;
    try {
      this.lock(pageId);
    } catch (error) {
      this.emit({ phase: 'error', message: formatRecoveryError(error) });
      return;
    }
    await this.runRequest(async (signal, version): Promise<void> => {
      if (
        ![expected.actorId, expected.workspaceId].every(isRecoveryText) ||
        (pageId !== null && !isRecoveryText(pageId))
      ) {
        throw Error('请先打开需要恢复的页面。');
      }
      const result = await this.options.port.loadPending({ ...expected }, signal);
      if (!this.isCurrent(signal, version)) {
        return;
      }
      if (result === null) {
        this.lease?.release();
        this.lease = null;
        this.emit({ phase: 'ready', summary: null, message: '未发现未决操作，正在打开页面。' });
        await this.options.resume(pageId);
      } else {
        await this.consume(result, signal, version);
      }
    }, 'checking');
  }

  async recover(): Promise<void> {
    await this.runOperation('recover');
  }

  async cancel(): Promise<void> {
    await this.runOperation('cancel');
  }

  async retryOriginal(): Promise<void> {
    await this.runOperation('retryOriginal');
  }

  async openSaved(): Promise<void> {
    const summary = this.state.summary;
    const lease = this.lease;
    const ref = summary?.ref;
    if (!summary || summary.status !== 'saved') {
      return;
    }
    if (!ref || !lease) {
      return;
    }
    await this.runRequest(async (signal, version): Promise<void> => {
      if (!this.isCurrent(signal, version)) {
        return;
      }
      const draft = await this.options.port.readVerified(summary.recoveryRef, structuredClone(ref), signal);
      if (!this.isCurrent(signal, version)) {
        return;
      }
      assertVerifiedSavedDraft(draft, summary);
      this.options.protectSaved?.();
      if (signal.aborted || this.lease !== lease) {
        return;
      }
      if (!lease.accept(draft)) {
        throw Error('当前工作副本存在冲突，保留本地内容与恢复锁。');
      }
      await this.waitForProtection(signal);
      if (!this.isCurrent(signal, version)) {
        return;
      }
      if (!sameCanonicalJson(this.options.coordinator.snapshot().ref, summary.ref)) {
        throw Error('本地队列与已保存修订不同，保留本地内容与恢复锁。');
      }
      this.lease?.release();
      this.lease = null;
      this.emit({ phase: 'opened', message: '已打开并保护该精确修订，可以继续编辑。' });
    }, 'busy');
  }

  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.controller?.abort();
    this.lease?.release();
    this.lease = null;
    this.listeners.clear();
  }
}

export function createAuthoringLanguageRecovery(
  options: AuthoringLanguageRecoveryOptions,
): AuthoringLanguageRecovery {
  const controller = new AuthoringLanguageRecoveryController(options);
  return {
    snapshot: (): LanguageRecoverySnapshot => controller.snapshot(),
    subscribe: (listener: (snapshot: LanguageRecoverySnapshot) => void): (() => void) =>
      controller.subscribe(listener),
    check: (pageId: string | null): Promise<void> => controller.check(pageId),
    recover: (): Promise<void> => controller.recover(),
    cancel: (): Promise<void> => controller.cancel(),
    retryOriginal: (): Promise<void> => controller.retryOriginal(),
    openSaved: (): Promise<void> => controller.openSaved(),
    dispose: (): void => controller.dispose(),
  };
}
