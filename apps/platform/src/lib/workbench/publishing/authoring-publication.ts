import { loadExecution } from '@metriccanvas/engine';
import { validatePublicationStructure } from '../../../../../../metriccanvas-authoring/contracts/authored/publication-contract';
import {
  assertPreviewMatchesCandidate,
  assertValidCandidateAgainstSource,
  assertValidCorrections,
  assertValidHumanConfirmation,
  assertValidOutcomeForRequest,
  type AuthoringPublicationOptions,
  type Candidate,
  type Corrections,
  type DraftRef,
  formatPublicationError,
  type HumanConfirmationPort,
  type LookupOutcome,
  type MutationRequest,
  type PublicationIdentity,
  type PublicationPort,
  type PublicationSnapshot,
  publicationStructureOptions,
  requireNoPublicationIssues,
  sameCanonicalJson,
  unavailableHumanConfirmation,
  unavailablePublicationPort,
} from './publication-protocol';

interface ManualPublicationContext {
  operationId: string;
  origin: { kind: 'manual' };
  actorId: string;
  workspaceId: string;
}
type AuthoringPublication = Pick<
  AuthoringPublicationController,
  | 'snapshot'
  | 'subscribe'
  | 'invalidate'
  | 'prepare'
  | 'revise'
  | 'clearPreview'
  | 'preview'
  | 'confirmAndPublish'
  | 'lookup'
  | 'cancel'
  | 'dispose'
>;

export {
  unavailableHumanConfirmation,
  unavailablePublicationPort,
  type AuthoringPublicationOptions,
  type Candidate,
  type Corrections,
  type HumanConfirmationPort,
  type PublicationPort,
  type PublicationSnapshot,
};

interface PublicationAnchor {
  scope: string;
  identity: PublicationIdentity;
  source: DraftRef;
}

class AuthoringPublicationController {
  private readonly options: AuthoringPublicationOptions;
  private readonly listeners = new Set<(value: PublicationSnapshot) => void>();
  private state: PublicationSnapshot = {
    phase: 'idle',
    message: '',
    candidate: null,
    preview: null,
    published: null,
  };
  private anchor: PublicationAnchor | null = null;
  private pending: MutationRequest | null = null;
  private disposed = false;
  private generation = 0;
  private controller: AbortController | null = null;
  private busy = false;

  constructor(options: AuthoringPublicationOptions) {
    this.options = options;
  }

  snapshot(): PublicationSnapshot {
    return {
      ...structuredClone({ ...this.state, preview: null }),
      preview: this.state.preview,
    };
  }

  private emit(change: Partial<PublicationSnapshot>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) {
      listener(this.snapshot());
    }
  }

  private stillCurrent(expected = this.anchor): boolean {
    try {
      return (
        !this.disposed &&
        !!expected &&
        sameCanonicalJson(this.options.identity(), expected.identity) &&
        this.options.scope() === expected.scope &&
        sameCanonicalJson(this.options.synchronizedRef(), expected.source)
      );
    } catch {
      return false;
    }
  }

  private requireCurrent(): PublicationAnchor {
    const anchor = this.anchor;
    if (!anchor || !this.stillCurrent(anchor)) {
      throw Error('来源修订、身份或同步状态已变化，请重新准备候选。');
    }
    return anchor;
  }

  private makeContext(): ManualPublicationContext {
    const nextId = this.options.id ?? ((): ReturnType<Crypto['randomUUID']> => crypto.randomUUID());
    return {
      ...this.options.identity(),
      operationId: nextId(),
      origin: { kind: 'manual' as const },
    };
  }

  private releaseCandidateQuietly(candidate: Candidate | null): void {
    if (candidate) {
      void this.options.port.release(candidate.ref).catch((): void => {});
    }
  }

  private async verifyCandidate(candidate: Candidate, signal: AbortSignal): Promise<void> {
    const anchor = this.requireCurrent();
    requireNoPublicationIssues(
      validatePublicationStructure('Candidate', candidate, publicationStructureOptions),
    );
    if (!sameCanonicalJson(candidate.ref.source, anchor.source)) {
      throw Error('SOURCE_MISMATCH');
    }
    const source = await this.options.port.readSource(structuredClone(candidate.ref.source), signal);
    this.requireCurrent();
    signal.throwIfAborted();
    assertValidCandidateAgainstSource(candidate, source);
    if (!(await this.options.port.verifyCandidate(structuredClone(candidate), source, signal))) {
      throw Error('候选完整性、权限或租约校验失败。');
    }
    this.requireCurrent();
    signal.throwIfAborted();
  }

  private isOutcomeApplicable(
    request: MutationRequest,
    signal: AbortSignal,
    expectedGeneration: number,
  ): boolean {
    const currentIdentity = this.options.identity();
    return (
      !this.disposed &&
      !signal.aborted &&
      expectedGeneration === this.generation &&
      sameCanonicalJson(request.context.actorId, currentIdentity.actorId) &&
      sameCanonicalJson(request.context.workspaceId, currentIdentity.workspaceId)
    );
  }

  private consumeUnresolved(result: LookupOutcome): void {
    if (result.status === 'pending' || result.status === 'unknown') {
      this.emit({ phase: 'unknown', message: '操作结果待确认，请查询原操作；不会自动换键重发。' });
      return;
    }
    if (result.status === 'not-applied' && !result.retrySafe) {
      this.emit({ phase: 'unknown', message: '原操作去重保证不足，保持待确认，不能重新发布。' });
      return;
    }
    if (result.status === 'not-applied') {
      this.pending = null;
      this.emit({
        phase: 'error',
        message: '服务确认原操作未生效；可重新准备评审。',
        candidate: null,
        preview: null,
      });
      return;
    }
    this.releaseCandidateQuietly(this.state.candidate);
    this.pending = null;
    const reason = 'code' in result ? result.code : result.status;
    this.emit({
      phase: 'error',
      message: `发布服务拒绝：${reason}`,
      candidate: null,
      preview: null,
    });
  }

  private async consume(
    request: MutationRequest,
    result: LookupOutcome,
    signal: AbortSignal,
    expectedGeneration: number,
  ): Promise<void> {
    assertValidOutcomeForRequest(request, result);
    if (
      !(await this.options.port.verifyResult(structuredClone(request), structuredClone(result), signal))
    ) {
      throw Error('发布操作回执未通过可信核验。');
    }
    if (!this.isOutcomeApplicable(request, signal, expectedGeneration)) {
      return;
    }
    if (result.status === 'completed' && result.operationKind === 'publish') {
      this.pending = null;
      this.emit({
        phase: 'published',
        published: result.template,
        candidate: null,
        preview: null,
        message: '已发布不可变模板；后续草稿修改不会改变该版本。',
      });
      return;
    }
    if (result.status === 'completed' && 'candidate' in result) {
      await this.verifyCandidate(result.candidate, signal);
      if (expectedGeneration !== this.generation) {
        return;
      }
      this.pending = null;
      this.emit({
        phase: 'review',
        candidate: structuredClone(result.candidate),
        preview: null,
        message: '请核对候选差异、作用范围与取值，再预览和人工确认。',
      });
      return;
    }
    this.consumeUnresolved(result);
  }

  private async perform(task: (signal: AbortSignal, expected: number) => Promise<void>): Promise<void> {
    if (this.disposed || this.busy) {
      return;
    }
    this.busy = true;
    const active = new AbortController();
    const expected = this.generation;
    this.controller = active;
    this.emit({ phase: 'busy', message: '正在核验当前发布操作…' });
    try {
      await task(active.signal, expected);
    } catch (error) {
      if (!this.disposed && expected === this.generation && !active.signal.aborted) {
        this.emit({
          phase: this.pending ? 'unknown' : 'error',
          message: formatPublicationError(error),
          preview: null,
        });
      }
    } finally {
      if (this.controller === active) {
        this.busy = false;
        this.controller = null;
      }
    }
  }

  private async submit(request: MutationRequest, signal: AbortSignal, expected: number): Promise<void> {
    this.requireCurrent();
    requireNoPublicationIssues(
      validatePublicationStructure('Request', request, publicationStructureOptions),
    );
    this.pending = structuredClone(request);
    const outcome = await this.options.port.mutate(structuredClone(request), signal);
    await this.consume(request, outcome, signal, expected);
  }

  subscribe(listener: (value: PublicationSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  invalidate(): void {
    if (!this.anchor || this.stillCurrent()) {
      return;
    }
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.busy = false;
    this.releaseCandidateQuietly(this.state.candidate);
    this.emit({
      phase: 'stale',
      candidate: null,
      preview: null,
      published: sameCanonicalJson(this.anchor.identity, this.options.identity())
        ? this.state.published
        : null,
      message: '来源或身份已变化，旧候选和确认已失效。',
    });
  }

  async prepare(retainDimensionValues: boolean): Promise<void> {
    if (this.pending || this.busy) {
      return;
    }
    if (!this.options.port.available) {
      this.emit({ phase: 'error', message: 'CAPABILITY_UNAVAILABLE：发布管理服务尚未接通。' });
      return;
    }
    try {
      const identity = this.options.identity();
      if (!identity.actorId || !identity.workspaceId) {
        throw Error('身份失效');
      }
      this.anchor = {
        scope: this.options.scope(),
        identity: { ...identity },
        source: structuredClone(this.options.synchronizedRef()),
      };
    } catch (error) {
      this.emit({ phase: 'error', message: String(error) });
      return;
    }
    const { source } = this.anchor;
    this.releaseCandidateQuietly(this.state.candidate);
    this.generation++;
    this.emit({ candidate: null, preview: null });
    await this.perform(
      (signal, expected): Promise<void> =>
        this.submit(
          {
            kind: 'prepare',
            context: this.makeContext(),
            source,
            retainDimensionValues,
          },
          signal,
          expected,
        ),
    );
  }

  async revise(corrections: Corrections): Promise<void> {
    const candidate = this.state.candidate;
    if (!candidate || this.pending || this.busy) {
      return;
    }
    await this.perform(async (signal, expected): Promise<void> => {
      this.requireCurrent();
      assertValidCorrections(corrections, candidate);
      this.emit({ preview: null });
      await this.submit(
        {
          kind: 'revise',
          context: this.makeContext(),
          ref: candidate.ref,
          corrections: structuredClone(corrections),
        },
        signal,
        expected,
      );
    });
  }

  clearPreview(): void {
    if (!this.busy) {
      this.emit({ preview: null });
    }
  }

  async preview(explicitInputs: Record<string, unknown> = {}): Promise<void> {
    const candidate = this.state.candidate;
    if (!candidate || this.pending || this.busy) {
      return;
    }
    await this.perform(async (signal, expected): Promise<void> => {
      await this.verifyCandidate(candidate, signal);
      const result = await loadExecution(
        {
          target: { kind: 'candidate', ref: candidate.ref },
          operationId: this.makeContext().operationId,
          explicitInputs,
        },
        this.options.port.execution,
        signal,
      );
      this.requireCurrent();
      assertPreviewMatchesCandidate(candidate, result);
      if (expected === this.generation) {
        this.emit({
          phase: 'review',
          preview: result,
          message: '已预览当前候选；请再次确认是否保留具体维度取值。',
        });
      }
    });
  }

  private async releaseFailedPublishCandidate(candidate: Candidate, expected: number): Promise<void> {
    if (expected !== this.generation || this.pending || this.state.phase !== 'error') {
      return;
    }
    this.emit({ candidate: null, preview: null });
    try {
      await this.options.port.release(candidate.ref);
    } catch {
      if (!this.disposed && expected === this.generation && this.state.phase === 'error') {
        this.emit({ message: `${this.state.message} 服务租约释放未确认。` });
      }
    }
  }

  async confirmAndPublish(): Promise<void> {
    const candidate = this.state.candidate;
    if (this.pending || this.busy) {
      return;
    }
    if (!candidate || !this.state.preview) {
      return;
    }
    const expected = this.generation;
    await this.perform(async (signal, expectedGeneration): Promise<void> => {
      await this.verifyCandidate(candidate, signal);
      if (!candidate.validation.valid) {
        throw Error('候选存在阻断问题，不能发布。');
      }
      const identity = { ...this.options.identity() };
      const human = await this.options.human.confirm(structuredClone(candidate), identity, signal);
      this.requireCurrent();
      signal.throwIfAborted();
      assertValidHumanConfirmation(human.confirmation, human.token, candidate, identity);
      if (!(await this.options.human.verify(human.confirmation, candidate, identity, signal))) {
        throw Error('人工证明、有效期或权限核验失败。');
      }
      await this.verifyCandidate(candidate, signal);
      await this.submit(
        {
          kind: 'publish',
          context: this.makeContext(),
          ref: candidate.ref,
          confirmationToken: human.token,
        },
        signal,
        expectedGeneration,
      );
    });
    await this.releaseFailedPublishCandidate(candidate, expected);
  }

  async lookup(): Promise<void> {
    const request = this.pending;
    if (!request || this.busy) {
      return;
    }
    const identity = this.options.identity();
    if (
      request.context.actorId !== identity.actorId ||
      request.context.workspaceId !== identity.workspaceId
    ) {
      this.invalidate();
      return;
    }
    await this.perform(async (signal, expected): Promise<void> => {
      const outcome = await this.options.port.lookup(structuredClone(request), signal);
      await this.consume(request, outcome, signal, expected);
    });
  }

  async cancel(): Promise<void> {
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.busy = false;
    const candidate = this.state.candidate;
    const expected = this.generation;
    this.emit({
      candidate: null,
      preview: null,
      phase: this.pending ? 'unknown' : 'idle',
      message: this.pending ? '已停止本地接收，已发操作仍需查询。' : '已取消本次评审。',
    });
    if (!candidate) {
      return;
    }
    try {
      await this.options.port.release(candidate.ref);
    } catch {
      if (!this.disposed && expected === this.generation) {
        if (!this.busy && !this.state.candidate) {
          this.emit({ message: '本地评审已取消，服务租约释放未确认。' });
        }
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.controller?.abort();
    this.releaseCandidateQuietly(this.state.candidate);
    this.listeners.clear();
  }
}

export function createAuthoringPublication(options: AuthoringPublicationOptions): AuthoringPublication {
  const controller = new AuthoringPublicationController(options);
  return {
    snapshot: (): PublicationSnapshot => controller.snapshot(),
    subscribe: (listener: (value: PublicationSnapshot) => void): (() => void) =>
      controller.subscribe(listener),
    invalidate: (): void => controller.invalidate(),
    prepare: (retainDimensionValues: boolean): Promise<void> => controller.prepare(retainDimensionValues),
    revise: (corrections: Corrections): Promise<void> => controller.revise(corrections),
    clearPreview: (): void => controller.clearPreview(),
    preview: (explicitInputs: Record<string, unknown> = {}): Promise<void> =>
      controller.preview(explicitInputs),
    confirmAndPublish: (): Promise<void> => controller.confirmAndPublish(),
    lookup: (): Promise<void> => controller.lookup(),
    cancel: (): Promise<void> => controller.cancel(),
    dispose: (): void => controller.dispose(),
  };
}
