import { canonicalizeJson, type Page } from '@metriccanvas/page';
import { parseRuntimePage } from '@metriccanvas/page/internal';
import type { DisplayInputs, DisplaySnapshot } from '../../../runtime/src';
import { invalidateAiSummaryPage } from '../ai-summary/runtime/session';
import { type AuthRequiredEvent, notifyAuthRequired } from '../auth-required';
import { filterTextPage, periodFactPage } from '../filters/filter-text';
import { warnRuntimeFallback } from '../runtime-errors';
import type { RuntimeNavigation, RuntimeViewEvent } from '../types';
import { sameNavigationShape, samePageURLInput, sameURLSearch } from '../url-search';
import type { ActivePageSession } from './active-page-session';
import {
  computeDataSemanticSignature,
  type DocumentHotPatchResult,
  evaluateDocumentHotPatch,
} from './document-hot-patch';
import { prepareSessionFilters } from './initial-state/prepare-filters';
import {
  clearedAuthPatch,
  type ParseDocumentOutcome,
  parseAndValidateDocument,
} from './page-document-init';
import type {
  PageLifecycleDeps,
  PageRunInput,
  SessionBindingHost,
  SessionRunContext,
} from './session-context';
import {
  activateSessionFilterState,
  attachOrchestratorAndLoaders,
} from './session-runtime-binding';
import type { SessionInput, SurfaceLifecycleSnapshot } from './types';
import type { UrlParamSyncController } from './url-param-sync';

export interface SessionInputMatchContext {
  readonly appliedInput: SessionInput | undefined;
  readonly appliedNavigation: RuntimeNavigation | undefined;
  readonly authInvalidated: boolean;
  readonly session: ActivePageSession | undefined;
  readonly urlSync: UrlParamSyncController;
  readonly getDocumentSignature: () => string | undefined;
  readonly setDocumentSignature: (signature: string) => void;
}

function isSameDocument(
  prevDoc: unknown,
  nextDoc: unknown,
  getSignature: () => string | undefined,
  setSignature: (signature: string) => void,
): boolean {
  if (nextDoc === prevDoc) {
    return true;
  }
  try {
    let signature = getSignature();
    if (signature === undefined) {
      signature = canonicalizeJson(prevDoc);
      setSignature(signature);
    }
    return canonicalizeJson(nextDoc) === signature;
  } catch {
    return false;
  }
}

function resolveActivePageForSearch(
  session: ActivePageSession | undefined,
  document: unknown,
): Page | undefined {
  if (session?.declarationPage) {
    return session.declarationPage;
  }
  const parsed = parseRuntimePage(document);
  return parsed.ok ? parsed.page : undefined;
}

function isSameSessionTransport(
  ctx: SessionInputMatchContext,
  prev: SessionInput,
  next: SessionInput,
  adapter: RuntimeNavigation | undefined,
): boolean {
  return (
    !ctx.authInvalidated &&
    isSameDocument(prev.document, next.document, ctx.getDocumentSignature, ctx.setDocumentSignature) &&
    next.dataGateway === prev.dataGateway &&
    next.pageRevisionId === prev.pageRevisionId &&
    next.execution === prev.execution &&
    sameNavigationShape(adapter, ctx.appliedNavigation)
  );
}

/**
 * 判断新输入是否仅在等价地址参数或外部 URL 参数上变化，可复用当前会话。
 * 返回 `'keep'`（完全等价）、`'sync-host-search'`（仅外部保留参数变化）或 `'restart'`。
 */
export function matchEquivalentSessionSearch(
  ctx: SessionInputMatchContext,
  next: SessionInput,
  adapter: RuntimeNavigation | undefined,
): { kind: 'keep' } | { kind: 'sync-host-search'; page: Page } | { kind: 'restart' } {
  const prev = ctx.appliedInput;
  if (!prev || !isSameSessionTransport(ctx, prev, next, adapter)) {
    return { kind: 'restart' };
  }
  const hasSession = ctx.urlSync.hasSessionSearch();
  const sessionSearch = ctx.urlSync.getSessionSearch();
  if (
    sameURLSearch(next.initialSearch, prev.initialSearch) ||
    (hasSession && sameURLSearch(next.initialSearch, sessionSearch))
  ) {
    return { kind: 'keep' };
  }
  const page = resolveActivePageForSearch(ctx.session, next.document);
  if (!page) {
    return { kind: 'restart' };
  }
  const equivalent =
    samePageURLInput(page, next.initialSearch, prev.initialSearch) ||
    (hasSession && samePageURLInput(page, next.initialSearch, sessionSearch));
  return equivalent ? { kind: 'sync-host-search', page } : { kind: 'restart' };
}

export interface HotPatchExecutionPorts {
  readonly session: ActivePageSession;
  readonly getState: () => SurfaceLifecycleSnapshot;
  readonly urlSync: UrlParamSyncController;
  readonly getDisplaySnapshot: () => DisplaySnapshot | undefined;
  readonly closeDetail: (restoreFocus?: boolean) => void;
  readonly publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void;
  readonly syncPresentation: (page: Page) => void;
}

/** 原地执行纯呈现文档热更新，保持现有筛选、取数流与表格会话不被重建。 */
export function executeDocumentHotPatch(
  ports: HotPatchExecutionPorts,
  patch: DocumentHotPatchResult,
  next: SessionInput,
  adapter: RuntimeNavigation | undefined,
  emit: ((event: RuntimeViewEvent) => void) | undefined,
): void {
  const { session, urlSync } = ports;
  const state = ports.getState();
  ports.closeDetail(false);
  session.applyDocumentPatch({
    loaded: patch.loaded,
    rawDocument: next.document,
    params: patch.params,
    capabilities: patch.capabilities,
    textBindings: patch.textBindings,
    semanticSignature: patch.semanticSignature,
    navigationAdapter: adapter,
    emit,
  });
  urlSync.bindSession(
    patch.loaded,
    urlSync.getSessionSearch(),
    adapter,
    emit,
    (): Record<string, string> => ports.getState().tabSelections,
  );
  urlSync.syncPreservedHostSearch(patch.loaded, next.initialSearch);
  const tabsChanged =
    canonicalizeJson(patch.tabSelections) !== canonicalizeJson(state.tabSelections);
  const presentationPage = periodFactPage(
    filterTextPage(
      patch.loaded,
      patch.textBindings,
      state.filterValues,
      session.filterState?.preparation(),
    ),
    ports.getDisplaySnapshot(),
    session.filterState?.revision ?? state.filterRevision,
  );
  ports.publish({
    pageState: { phase: 'ready', page: presentationPage, capabilities: patch.capabilities },
    declarations: presentationPage.filters ?? [],
    initialTabs: patch.initialTabs,
    tabSelections: patch.tabSelections,
    selectedGroup: patch.selectedGroup,
  });
  if (tabsChanged) {
    session.stream?.setActiveTabs(patch.tabSelections);
  }
  ports.syncPresentation(presentationPage);
}

export interface SessionInputAbsorbPorts {
  readonly deps: Pick<PageLifecycleDeps, 'urlSync' | 'getDisplaySnapshot' | 'closeDetail'>;
  readonly authInvalidated: boolean;
  readonly session: ActivePageSession | undefined;
  readonly getState: () => SurfaceLifecycleSnapshot;
  readonly publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void;
  readonly syncPresentation: (page: Page) => void;
}

/** 跟踪已应用输入与文档签名，判定新输入可等价复用、纯呈现热更新，还是必须重启会话。 */
export class SessionInputTracker {
  appliedInput: SessionInput | undefined;
  private documentSignature: string | undefined;
  private navigation: RuntimeNavigation | undefined;

  resetForDispose(): void {
    this.documentSignature = undefined;
    this.navigation = undefined;
  }

  recordRestart(next: SessionInput, adapter: RuntimeNavigation | undefined): void {
    this.appliedInput = next;
    this.documentSignature = undefined;
    this.navigation = adapter;
  }

  tryAbsorb(
    ports: SessionInputAbsorbPorts,
    next: SessionInput,
    adapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): boolean {
    const matchCtx: SessionInputMatchContext = {
      appliedInput: this.appliedInput,
      appliedNavigation: this.navigation,
      authInvalidated: ports.authInvalidated,
      session: ports.session,
      urlSync: ports.deps.urlSync,
      getDocumentSignature: (): string | undefined => this.documentSignature,
      setDocumentSignature: (signature): void => {
        this.documentSignature = signature;
      },
    };
    const searchMatch = matchEquivalentSessionSearch(matchCtx, next, adapter);
    if (searchMatch.kind !== 'restart') {
      this.navigation = adapter;
      ports.session?.updateLiveNavigation(adapter, emit);
      ports.deps.urlSync.updateNavigation(adapter, emit);
      this.appliedInput = next;
      if (searchMatch.kind === 'sync-host-search') {
        ports.deps.urlSync.syncPreservedHostSearch(searchMatch.page, next.initialSearch);
      }
      return true;
    }
    const session = ports.session;
    if (!session) {
      return false;
    }
    const hotPatch = evaluateDocumentHotPatch({
      state: ports.getState(),
      prevInput: this.appliedInput,
      nextInput: next,
      prevNavigation: this.navigation,
      nextNavigation: adapter,
      authInvalidated: ports.authInvalidated,
      declarationPage: session.declarationPage,
      filterState: session.filterState,
      stream: session.stream,
      activeSemanticSignature: session.semanticSignature,
      sessionSearch: ports.deps.urlSync.getSessionSearch(),
      hasSessionSearch: ports.deps.urlSync.hasSessionSearch(),
    });
    if (!hotPatch) {
      return false;
    }
    this.recordRestart(next, adapter);
    executeDocumentHotPatch(
      {
        session,
        getState: ports.getState,
        urlSync: ports.deps.urlSync,
        getDisplaySnapshot: ports.deps.getDisplaySnapshot,
        closeDetail: ports.deps.closeDetail,
        publish: ports.publish,
        syncPresentation: ports.syncPresentation,
      },
      hotPatch,
      next,
      adapter,
      emit,
    );
    return true;
  }
}

export function publishParseFailure(
  outcome: Extract<ParseDocumentOutcome, { ok: false }>,
  publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void,
  emit: ((event: RuntimeViewEvent) => void) | undefined,
): void {
  if (outcome.phase === 'version-error') {
    publish({ pageState: { phase: 'version-error', error: outcome.error } });
    emit?.(outcome.error);
    return;
  }
  if (outcome.phase === 'configuration-error') {
    publish({ pageState: { phase: 'configuration-error', error: outcome.error } });
    emit?.({ type: 'configuration-error', ...outcome.error });
    return;
  }
  publish({ pageState: { phase: 'invalid', errors: outcome.visibleErrors } });
  emit?.({ type: 'invalid', errors: outcome.rawErrors });
}

export interface ExecutePageSessionInput {
  readonly session: ActivePageSession;
  readonly host: SessionBindingHost;
  readonly runInput: PageRunInput;
  readonly activeSearch: string;
  readonly onAuthRequired: (event: AuthRequiredEvent) => void;
  readonly onPageLoaded: (pageId: string) => void;
}

/** 驱动单次页面运行会话从文档校验、网关装配、筛选准备到编排接入的全流程。 */
export async function executePageSession(input: ExecutePageSessionInput): Promise<void> {
  const { session, host, runInput } = input;
  const parsed = parseAndValidateDocument(
    runInput.document,
    input.activeSearch,
    runInput.dataGateway,
    runInput.execution,
  );
  if (!parsed.ok) {
    publishParseFailure(parsed, host.publish, session.emit);
    return;
  }
  const { loaded, paramDeclarations, params, initialTabs, tabSelections, selectedGroup } = parsed;
  input.onPageLoaded(loaded.id);
  host.publish({ pageParams: params.values, initialTabs, tabSelections, selectedGroup });
  host.urlSync.bindSession(
    loaded,
    input.activeSearch,
    session.navigationAdapter,
    session.emit,
    (): Record<string, string> => host.getState().tabSelections,
  );

  const { capabilities, textBindings } = session.setupGateways({
    raw: runInput.document,
    loaded,
    params,
    gatewayOverride: runInput.dataGateway,
    getDisplaySnapshot: host.getDisplaySnapshot,
    getFilterRevision: (): number => host.getState().filterRevision,
    getCandidateClock: (): Date => host.getState().candidateClock,
    getLocale: host.getLocale,
    onAuthRequired: input.onAuthRequired,
  });
  host.retainedScreenData.select(loaded, runInput.dataGateway, runInput.pageRevisionId);
  session.semanticSignature = computeDataSemanticSignature(loaded, params, textBindings);
  host.publish({
    fetchMetricDefinitions: session.gateway.fetchMetricDefinitions,
    declarations: loaded.filters ?? [],
  });

  const ctx: SessionRunContext = {
    session,
    initialPage: loaded,
    initialCapabilities: capabilities,
    search: input.activeSearch,
    revisionId: runInput.pageRevisionId,
    bootstrap: runInput.execution,
    previousPageId: runInput.previousPageId,
    previousExplicitURLIds: runInput.previousExplicitURLIds,
  };
  const prepared = await prepareSessionFilters(host, ctx, paramDeclarations);
  // Re-check session currency: promise unwrapping yields a microtask where dispose() may run.
  if (!prepared || !session.isCurrent()) {
    return;
  }
  const filterState = activateSessionFilterState(host, ctx, prepared, session.emit);
  if (!filterState) {
    return;
  }
  attachOrchestratorAndLoaders(host, ctx, filterState, prepared);
}

export function bindDisplayInputs(
  source: DisplayInputs | undefined,
  callbacks: {
    isAuthInvalidated: () => boolean;
    onClear: () => void;
    onSnapshot: (snapshot: DisplaySnapshot) => void;
  },
): () => void {
  if (!source) {
    callbacks.onClear();
    return (): void => {};
  }
  let stopped = false;
  const update = (snapshot: DisplaySnapshot): void => {
    if (stopped || callbacks.isAuthInvalidated()) {
      return;
    }
    if (
      !snapshot ||
      typeof snapshot.permissionRevision !== 'string' ||
      !snapshot.permissionRevision
    ) {
      callbacks.onClear();
      return;
    }
    callbacks.onSnapshot(snapshot);
  };
  let unsubscribe = (): void => {};
  try {
    unsubscribe = source.subscribe(update);
    update(source.getSnapshot());
  } catch (cause) {
    warnRuntimeFallback('DISPLAY_INPUTS', '订阅展示上下文快照失败', cause);
    callbacks.onClear();
  }
  return (): void => {
    stopped = true;
    unsubscribe();
  };
}

export interface AuthInvalidationPorts {
  readonly event: AuthRequiredEvent;
  readonly authPageId: string;
  readonly deps: Pick<
    PageLifecycleDeps,
    'getAiSummary' | 'getOnAuthRequired' | 'getOnEvent' | 'clearSummaryCapture' | 'urlSync'
  >;
  readonly disposeSession: () => void;
  readonly clearOwnedState: () => void;
  readonly publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void;
  readonly isNotified: () => boolean;
  readonly markInvalidated: () => void;
  readonly markNotified: () => void;
}

export function processAuthRequired(ports: AuthInvalidationPorts): void {
  const callback = ports.deps.getOnAuthRequired();
  if (callback) {
    ports.markInvalidated();
    ports.disposeSession();
    invalidateAiSummaryPage(ports.deps.getAiSummary(), ports.authPageId);
    ports.clearOwnedState();
    ports.deps.clearSummaryCapture();
    ports.deps.urlSync.clearTargetInputs();
    ports.publish({ ...clearedAuthPatch(), pageState: { phase: 'auth-required' } });
  }
  if (!ports.isNotified()) {
    ports.markNotified();
    notifyAuthRequired(ports.deps.getOnEvent(), ports.event);
  }
  if (callback) {
    notifyAuthRequired(callback, ports.event);
  }
}
