import { validateAuthoringTurn, type AuthoringTurnBinding } from '../../../../../metriccanvas-authoring/contracts/authored/authoring-turn-contract';
import type { PageRevision } from '../page-assets/contract';
import { canonicalizeJson, validate } from '@metriccanvas/page';
import { listenForSavedDrafts, DRAFT_SAVED_EVENT, draftIdOf, type SavedDraft } from '../dialogue/port';
import { createAnalysisPageState } from './ai-bridge/analysis-page-state';
import type { createAuthoringCoordinator, DraftRef } from './session/authoring-coordinator';

/** Internal trusted program port, not a Java/Relay wire contract. No document in run results. */
export interface LanguageContext {
  actorId: string; workspaceId: string; runId: string; operationId: string;
  base: DraftRef | null; retainDimensionValues: boolean;
  binding: AuthoringTurnBinding;
}
export interface LanguageOperation { id: string; status: string }
export type LanguageResult =
  | { status: 'saved'; draftId: string; operations: LanguageOperation[]; delivery?: {binding: LanguageContext; draft: SavedDraft} }
  | { status: 'text' | 'waiting' | 'failed' | 'not-applied'; operations: LanguageOperation[] }
  | { status: 'unknown' | 'pending'; operations: LanguageOperation[] };
export interface PrepareLanguageRequest {
  actorId: string; workspaceId: string; requestId: string; runId: string; turnId: string;
  mode: 'new' | 'existing'; access: 'read' | 'write'; pageId: string | null;
  selectedComponentId: string | null; latest: PageRevision | null; documentJson: string | null;
}
export async function authoringDocumentHash(document: unknown) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalizeJson(document)));
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}
export interface LanguagePort {
  /** Trusted authenticated program channel: registers latest complete document, never model input. */
  prepare?(request: PrepareLanguageRequest, signal: AbortSignal): Promise<AuthoringTurnBinding>;
  /** Provider adapter must persist the original command before sending and authenticate each call. */
  run(context: LanguageContext, prompt: string, signal: AbortSignal): Promise<LanguageResult>;
  lookup(context: LanguageContext, signal: AbortSignal): Promise<LanguageResult>;
  /** Authenticated original integrity check precedes return; binding comes from trusted program output. */
  read(draftId: string, signal: AbortSignal): Promise<{ binding: LanguageContext; draft: SavedDraft }>;
}
export const unavailableLanguagePort: LanguagePort = {
  run: async () => { throw Error('CAPABILITY_UNAVAILABLE：语言创作服务尚未接通。'); },
  lookup: async () => { throw Error('CAPABILITY_UNAVAILABLE：原操作查询尚未接通。'); },
  read: async () => { throw Error('CAPABILITY_UNAVAILABLE：可信草稿关联尚未接通。'); }
};
export interface LanguageSnapshot {
  phase: 'idle' | 'synchronizing' | 'running' | 'reading' | 'saved' | 'text' | 'waiting' | 'failed' | 'unknown' | 'cancelled' | 'recovered';
  message: string; operations: LanguageOperation[]; recovery: SavedDraft['ref'] | null;
}
type Coordinator = ReturnType<typeof createAuthoringCoordinator>;
type Lease = ReturnType<Coordinator['beginLanguage']>;
const sameRef = (a: DraftRef | null, b: DraftRef | null) => a === null || b === null ? a === b :
  a.pageId === b.pageId && a.revisionId === b.revisionId && a.resourceId === b.resourceId;
function sameBinding(a: LanguageContext, b: LanguageContext) {
  return a.actorId === b.actorId && a.workspaceId === b.workspaceId && a.runId === b.runId &&
    canonicalizeJson(a.binding) === canonicalizeJson(b.binding) && a.operationId === b.operationId && a.retainDimensionValues === b.retainDimensionValues && sameRef(a.base, b.base);
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function createAuthoringLanguage(options: {
  coordinator: Coordinator; port: LanguagePort; target: EventTarget;
  identity(): { actorId: string; workspaceId: string }; id?: () => string;
  /** Synchronous flush of input captured before the lock. No asynchronous/new edits are admitted. */
  flushPendingInput?(): void;
  selection?(): { pageId: string; componentId: string } | null;
}) {
  let snapshot: LanguageSnapshot = { phase: 'idle', message: '', operations: [], recovery: null };
  let disposed = false;
  let active: { context: LanguageContext; lease: Lease; handle: symbol; cancelled: boolean } | null = null;
  let startController: AbortController | null = null;
  let preparation: ReturnType<Coordinator['beginPreparation']> | null = null;
  let stopNotifications: (() => void) | null = null;
  let lookupPending = false;
  const pageState = createAnalysisPageState();
  const listeners = new Set<(value: LanguageSnapshot) => void>();
  const emit = (value: Partial<LanguageSnapshot>) => {
    snapshot = { ...snapshot, ...value }; for (const listener of listeners) listener(structuredClone(snapshot));
  };
  function identityMatches(context: LanguageContext) {
    const identity = options.identity();
    return context.actorId === identity.actorId && context.workspaceId === identity.workspaceId;
  }
  function current(turn: NonNullable<typeof active>) {
    return !disposed && active === turn && turn.lease.current() && identityMatches(turn.context);
  }
  function finish(turn: NonNullable<typeof active>) {
    if (active !== turn) return;
    stopNotifications?.(); stopNotifications = null; turn.lease.release(); active = null;
    startController?.abort(); startController = null;
  }
  async function trustedRead(turn: NonNullable<typeof active>, draftId: string, signal: AbortSignal) {
    if (!current(turn) || turn.context.binding.access === 'read') throw Error('语言操作身份、权限或工作范围已变化。');
    const result = await options.port.read(draftId, signal);
    return validateDelivery(turn, draftId, result, signal);
  }
  function validateDelivery(turn: NonNullable<typeof active>, draftId: string, result: { binding: LanguageContext; draft: SavedDraft }, signal: AbortSignal) {
    if (signal.aborted || !current(turn) || !sameBinding(result.binding, turn.context) ||
      result.draft.draftId !== draftId || !result.draft.ref || result.draft.ref.pageId !== turn.context.binding.pageId || ![result.draft.ref.pageId, result.draft.ref.revisionId, result.draft.ref.resourceId].every((value) => draftIdOf({ draftId: value })) ||
      validate(result.draft.document).length > 0 || result.draft.document.id !== result.draft.ref.pageId ||
      (turn.context.base && (result.draft.ref.pageId !== turn.context.base.pageId || result.draft.ref.resourceId !== turn.context.base.resourceId || result.draft.ref.revisionId === turn.context.base.revisionId))) {
      throw Error('RESPONSE_MISMATCH：通知不属于当前可信操作，保留当前页面。');
    }
    return result.draft;
  }
  async function waitForSync(signal: AbortSignal) {
    await new Promise<void>((resolve, reject) => {
      let unsubscribe = () => { };
      const check = () => {
        const state = options.coordinator.snapshot();
        if (signal.aborted || disposed) { unsubscribe(); reject(Error('已取消等待同步。')); return; }
        if (state.sync?.protection === 'failed' || ['unavailable', 'rejected', 'unknown', 'identity-changed'].includes(state.sync?.phase ?? '') || state.save?.status === 'rejected' || state.save?.status === 'unknown') {
          unsubscribe(); reject(Error(state.sync?.message || '同步失败，保留当前工作。')); return;
        }
        if (!state.loading && !state.dirty &&
          (!state.sync || (state.sync.protection === 'protected' && state.sync.pending === 0)) &&
          state.save?.status !== 'pending') {
          unsubscribe(); resolve();
        }
      };
      unsubscribe = options.coordinator.subscribe(() => { queueMicrotask(check); });
      signal.addEventListener('abort', check, { once: true });
    });
  }
  async function outcome(turn: NonNullable<typeof active>, result: LanguageResult) {
    if (!current(turn) || turn.cancelled) return;
    emit({ operations: result.operations.map(({ id, status }) => ({ id, status })) });
    if (result.status === 'saved') {
      if (turn.context.binding.access === 'read') { emit({ phase: 'unknown', message: 'RESPONSE_MISMATCH：只读轮次收到写入回执，需核实服务结果。' }); return; }
      if (result.delivery) {
        const draft = validateDelivery(turn, result.draftId, result.delivery, new AbortController().signal);
        if (pageState.acceptVerifiedPage(turn.handle, draft.document) !== 'accepted' || !turn.lease.accept(draft)) throw Error('保存回执不能应用到当前工作副本。');
        emit({ phase: 'saved', message: '已核对保存回执并更新页面。' }); finish(turn); return;
      }
      emit({ phase: 'reading', message: '已保存，正在读取可信程序回执。' });
      options.target.dispatchEvent(new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: result.draftId } }));
    } else if (result.status === 'unknown' || result.status === 'pending') {
      emit({ phase: 'unknown', message: '保存结果未确认，当前页面与程序候选保留；不会自动重发。' });
    } else {
      if (result.status === 'waiting') pageState.waitForConfirmation(turn.handle);
      else pageState.finishWithoutPage(turn.handle, result.status === 'text' ? 'text' : 'failed');
      emit({ phase: result.status === 'not-applied' ? 'failed' : result.status, message: '本轮没有保存新修订，当前页面保留。' });
      finish(turn);
    }
  }
  function preparationCurrent(controller: AbortController, preparing: ReturnType<Coordinator['beginPreparation']>): boolean {
    return !controller.signal.aborted && !disposed && preparing.current();
  }
  function selectedId(latest: PageRevision | null): string | null {
    const selection = options.selection?.();
    return latest && selection?.pageId === latest.pageId && latest.document.sections.some(section => section.components.some(component => component.id === selection.componentId)) ? selection.componentId : null;
  }
  function prepareRequest(mode: 'new' | 'existing', latest: PageRevision | null, intent: { access?: 'read' | 'write' }, selectedComponentId: string | null): PrepareLanguageRequest {
    const id = options.id ?? (() => crypto.randomUUID());
    return { ...options.identity(), requestId: id(), runId: id(), turnId: id(), mode, access: intent.access ?? 'write', pageId: latest?.pageId ?? null, latest, documentJson: latest ? canonicalizeJson(latest.document) : null, selectedComponentId };
  }
  function assertPreparedContext(binding: AuthoringTurnBinding, request: PrepareLanguageRequest, latest: PageRevision | null, hash: string | null, selected: string | null): void {
    if (!validateAuthoringTurn(binding) || binding.status !== 'active' || binding.capabilityVersion !== '1.0' || !matchingPreparedRequest(binding, request, hash, selected) || !matchingPreparedSource(binding, latest)) throw Error('RESPONSE_MISMATCH：本轮上下文绑定不匹配。');
  }
  function matchingPreparedRequest(binding: AuthoringTurnBinding, request: PrepareLanguageRequest, hash: string | null, selected: string | null): boolean {
    return !['actorId', 'workspaceId', 'requestId', 'runId', 'turnId', 'mode', 'access'].some(key => binding[key as keyof AuthoringTurnBinding] !== request[key as keyof PrepareLanguageRequest]) && binding.documentSha256 === hash && binding.selectedComponentId === selected;
  }
  function matchingPreparedSource(binding: AuthoringTurnBinding, latest: PageRevision | null): boolean {
    return !((latest && (binding.pageId !== latest.pageId || !sameRef(binding.baseRef, { pageId: latest.pageId, revisionId: latest.revisionId, resourceId: latest.resourceId! }))) || (!latest && (binding.baseRef !== null || binding.documentSha256 !== null)));
  }
  function startBlocked(prompt: string): boolean {
    return disposed || !!active || !!startController || !prompt.trim();
  }
  function reportStartFailure(controller: AbortController, error: unknown): void {
    if (!disposed && !controller.signal.aborted && (!active || current(active))) emit({ phase: active ? 'unknown' : 'failed', message: message(error) });
  }
  function releasePreparation(controller: AbortController): void {
    if (startController === controller) { preparation?.release(); preparation = null; startController = null; }
  }
  const api = {
    snapshot: (): LanguageSnapshot => active && !identityMatches(active.context) ? { phase: 'unknown', message: '身份已变化，请重新打开页面。', operations: [], recovery: null } : structuredClone(snapshot),
    subscribe(listener: (value: LanguageSnapshot) => void) { listeners.add(listener); listener(api.snapshot()); return () => { listeners.delete(listener); }; },
    async start(prompt: string, intent: { mode?: 'new' | 'existing'; access?: 'read' | 'write' } = {}) {
      if (startBlocked(prompt)) return;
      const controller = new AbortController(); startController = controller;
      emit({ phase: 'synchronizing', message: '等待当前工作同步完成。', operations: [], recovery: null });
      try {
        preparation = options.coordinator.beginPreparation();
        const preparing = preparation;
        preparing.flush(() => options.flushPendingInput?.());
        await preparing.synchronize();
        await waitForSync(controller.signal);
        if (!preparationCurrent(controller, preparing)) return;
        if (!options.port.prepare) throw Error('CAPABILITY_UNAVAILABLE：可信本轮上下文服务尚未接通。');
        const mode = intent.mode ?? 'existing';
        const latest = mode === 'existing' ? await preparing.latest(controller.signal) : null;
        const selectedComponentId = selectedId(latest);
        const request = prepareRequest(mode, latest, intent, selectedComponentId);
        const expectedHash = latest ? await authoringDocumentHash(latest.document) : null;
        if (!preparationCurrent(controller, preparing)) return;
        const binding = await options.port.prepare(structuredClone(request), controller.signal);
        if (!preparationCurrent(controller, preparing)) return;
        assertPreparedContext(binding, request, latest, expectedHash, selectedComponentId);
        if (latest) { await preparing.adoptLatest(latest); await waitForSync(controller.signal); }
        if (!preparationCurrent(controller, preparing)) return;
        const lease = preparing.acquire(mode === 'new' ? binding.pageId : undefined); preparation = null;
        const context: LanguageContext = { ...lease.identity, base: binding.baseRef, binding, retainDimensionValues: lease.retainDimensionValues, runId: request.runId, operationId: request.requestId };
        const turn = { context, lease, handle: pageState.begin(), cancelled: false }; active = turn;
        stopNotifications = listenForSavedDrafts({
          target: options.target, captureScope: options.coordinator.scope,
          captureIdentity: () => JSON.stringify(options.identity()),
          read: (draftId, signal) => trustedRead(turn, draftId, signal),
          onpage(draft) {
            if (!current(turn) || turn.cancelled || pageState.acceptVerifiedPage(turn.handle, draft.document) !== 'accepted') return false;
            if (!lease.accept(draft)) return false;
            emit({ phase: 'saved', message: '已核对保存结果并更新页面。' }); finish(turn); return true;
          },
          onerror(error) { if (current(turn) && !turn.cancelled) emit({ phase: 'unknown', message: error }); }
        });
        emit({ phase: 'running', message: '语言修改处理中，暂不能手工修改当前页面。' });
        await outcome(turn, await options.port.run(structuredClone(context), prompt, controller.signal));
      } catch (error) {
        reportStartFailure(controller, error);
      } finally { releasePreparation(controller); }
    },
    cancel() {
      startController?.abort(); startController = null; preparation?.release(); preparation = null;
      if (active) {
        active.cancelled = true; pageState.cancel(active.handle); stopNotifications?.(); stopNotifications = null;
        emit({ phase: 'cancelled', message: '已停止本地接收；已发保存仍需查询实际结果。' });
      } else emit({ phase: 'cancelled', message: '已取消等待，当前页面保留。' });
    },
    async lookup() {
      const turn = active;
      if (!turn || lookupPending) return;
      if (!current(turn)) { emit({ phase: 'unknown', message: '身份或工作范围已变化，请重新打开页面。', operations: [], recovery: null }); return; }
      lookupPending = true;
      try {
        const controller = new AbortController();
        const result = await options.port.lookup(structuredClone(turn.context), controller.signal);
        if (!current(turn)) return;
        if (!turn.cancelled) await outcome(turn, result);
        else if (result.status === 'saved') {
          const draft = result.delivery ? validateDelivery(turn, result.draftId, result.delivery, controller.signal) : await trustedRead(turn, result.draftId, controller.signal);
          if (pageState.snapshot().phase !== 'cancelled') return;
          emit({ phase: 'recovered', recovery: draft.ref, message: '取消后服务已保存；当前页面保留，可查看该精确修订。' });
          // Keep the lease: the service head advanced, so old local content is not a synchronized base.
        } else if (['not-applied', 'failed', 'text', 'waiting'].includes(result.status)) {
          emit({ phase: 'cancelled', message: '已确认本轮未保存，当前页面保留。' }); finish(turn);
        } else emit({ phase: 'unknown', message: '取消后的保存结果仍待确认，请继续查询原操作。' });
      } catch (error) { if (current(turn)) emit({ phase: 'unknown', message: message(error) }); }
      finally { lookupPending = false; }
    },
    dispose() { disposed = true; startController?.abort(); preparation?.release(); stopNotifications?.(); active?.lease.release(); active = null; pageState.reset(); listeners.clear(); }
  };
  return api;
}
