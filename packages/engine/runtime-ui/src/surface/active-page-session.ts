import {
  createSourceCandidateSession,
  inheritFinalizationCache,
} from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import {
  collectFilterTextValueReferences,
  derivePageCapabilities,
  type FilterTextValueUsage,
  resolveParamTextValues,
} from '@metriccanvas/page/internal';
import type {
  createDimensionValuesLoader,
  DisplaySnapshot,
  PageParamValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import { type AuthRequiredEvent, createAuthRequiredGateway } from '../auth-required';
import type { createTableController } from '../table/controller';
import type { RuntimeNavigation, RuntimeViewEvent } from '../types';
import { withLocaleGateway } from './locale-gateway';
import {
  inlineGateway,
  type PageCapabilities,
  type RuntimeFilterState,
} from './types';

export interface SessionGatewaySetupInput {
  raw: unknown;
  loaded: Page;
  params: { values: PageParamValues; missing: string[] };
  gatewayOverride: RuntimeDataGateway | undefined;
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getFilterRevision: () => number;
  getCandidateClock: () => Date;
  getLocale?: () => string | undefined;
  onAuthRequired: (event: AuthRequiredEvent) => void;
}

export interface SessionDocumentPatch {
  loaded: Page;
  rawDocument: unknown;
  params: { values: PageParamValues; missing: string[] };
  capabilities: PageCapabilities;
  textBindings: readonly FilterTextValueUsage[];
  semanticSignature: string;
  navigationAdapter: RuntimeNavigation | undefined;
  emit: ((event: RuntimeViewEvent) => void) | undefined;
}

/**
 * 承载单次页面运行会话的身份令牌、请求取消信号、数据网关链与幂等资源回收。
 * 销毁时先断开会话身份再执行 disposer 与中止在途请求，且绝不销毁外部借用的集成应用资源。
 */
export class ActivePageSession {
  private readonly abortController = new AbortController();
  private disposers: Array<() => void> = [];
  private disposedFlag = false;
  private gatewayValue: RuntimeDataGateway = inlineGateway;
  private candidateSessionValue: ReturnType<typeof createSourceCandidateSession> | undefined;
  private filterStateValue: RuntimeFilterState | null = null;
  private streamValue: PageSnapshotStream | null = null;
  private candidatesLoaderValue: ReturnType<typeof createDimensionValuesLoader> | null = null;
  private tableControllerValue: ReturnType<typeof createTableController> | undefined;
  private refreshPeriodFactsHandler:
    | ((snapshot: DisplaySnapshot | undefined) => void)
    | undefined;

  declarationPage: Page | undefined;
  rawDocument: unknown;
  resolvedParams: { values: PageParamValues; missing: string[] } | undefined;
  capabilities: PageCapabilities | undefined;
  textBindings: readonly FilterTextValueUsage[] = [];
  semanticSignature: string | undefined;
  navigationAdapter: RuntimeNavigation | undefined;
  emit: ((event: RuntimeViewEvent) => void) | undefined;

  constructor(
    readonly id: number,
    private readonly checkCurrent: () => boolean,
    navigationAdapter?: RuntimeNavigation,
    emit?: (event: RuntimeViewEvent) => void,
  ) {
    this.navigationAdapter = navigationAdapter;
    this.emit = emit;
  }

  get signal(): AbortSignal {
    return this.abortController.signal;
  }

  get disposed(): boolean {
    return this.disposedFlag;
  }

  get gateway(): RuntimeDataGateway {
    return this.gatewayValue;
  }

  get candidateSession(): ReturnType<typeof createSourceCandidateSession> | undefined {
    return this.candidateSessionValue;
  }

  get filterState(): RuntimeFilterState | null {
    return this.filterStateValue;
  }

  get stream(): PageSnapshotStream | null {
    return this.streamValue;
  }

  get candidatesLoader(): ReturnType<typeof createDimensionValuesLoader> | null {
    return this.candidatesLoaderValue;
  }

  get tableController(): ReturnType<typeof createTableController> | undefined {
    return this.tableControllerValue;
  }

  isCurrent(): boolean {
    return !this.disposedFlag && this.checkCurrent();
  }

  addDisposer(fn: () => void): void {
    if (this.disposedFlag) {
      fn();
      return;
    }
    this.disposers.push(fn);
  }

  attachFilterState(state: RuntimeFilterState | null): void {
    this.filterStateValue = state;
  }

  attachStream(stream: PageSnapshotStream | null): void {
    this.streamValue = stream;
  }

  attachCandidatesLoader(
    loader: ReturnType<typeof createDimensionValuesLoader> | null,
  ): void {
    this.candidatesLoaderValue = loader;
  }

  attachTableController(
    controller: ReturnType<typeof createTableController> | undefined,
  ): void {
    this.tableControllerValue = controller;
  }

  setRefreshPeriodFactsHandler(
    handler: ((snapshot: DisplaySnapshot | undefined) => void) | undefined,
  ): void {
    this.refreshPeriodFactsHandler = handler;
  }

  notifyDisplaySnapshot(snapshot: DisplaySnapshot | undefined): void {
    this.refreshPeriodFactsHandler?.(snapshot);
  }

  updateLiveNavigation(
    adapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): void {
    this.navigationAdapter = adapter;
    this.emit = emit;
  }

  setupGateways(input: SessionGatewaySetupInput): {
    candidateSession: ReturnType<typeof createSourceCandidateSession>;
    capabilities: PageCapabilities;
    textBindings: readonly FilterTextValueUsage[];
  } {
    const authGateway = createAuthRequiredGateway(
      input.gatewayOverride ?? inlineGateway,
      input.onAuthRequired,
    );
    this.addDisposer((): void => authGateway.dispose());
    const localeAuthGateway = withLocaleGateway(authGateway.gateway, input.getLocale);
    const nextCandidateSession = createSourceCandidateSession(input.loaded, localeAuthGateway, {
      displayInputs: input.getDisplaySnapshot,
      filterRevision: input.getFilterRevision,
      clock: input.getCandidateClock,
    });
    const sessionGateway = withLocaleGateway(nextCandidateSession.gateway, input.getLocale);
    inheritFinalizationCache(sessionGateway, authGateway.gateway);
    this.candidateSessionValue = nextCandidateSession;
    this.gatewayValue = sessionGateway;
    this.addDisposer((): void => {
      nextCandidateSession.dispose();
      if (this.candidateSessionValue === nextCandidateSession) {
        this.candidateSessionValue = undefined;
      }
    });
    this.declarationPage = input.loaded;
    this.rawDocument = input.raw;
    this.resolvedParams = input.params;
    const capabilities = derivePageCapabilities(input.loaded);
    const textBindings = collectFilterTextValueReferences(
      resolveParamTextValues(input.raw, {
        values: input.params.values,
        missingParams: new Set(input.params.missing),
      }),
    );
    this.capabilities = capabilities;
    this.textBindings = textBindings;
    return { candidateSession: nextCandidateSession, capabilities, textBindings };
  }

  applyDocumentPatch(patch: SessionDocumentPatch): void {
    this.declarationPage = patch.loaded;
    this.rawDocument = patch.rawDocument;
    this.resolvedParams = patch.params;
    this.capabilities = patch.capabilities;
    this.textBindings = patch.textBindings;
    this.semanticSignature = patch.semanticSignature;
    this.navigationAdapter = patch.navigationAdapter;
    this.emit = patch.emit;
    this.filterStateValue?.configurePage(patch.loaded);
    this.tableControllerValue?.updatePage(patch.loaded);
  }

  dispose(): void {
    if (this.disposedFlag) {
      return;
    }
    // 先断开旧会话身份，避免中止信号或退订回调同步重入。
    this.disposedFlag = true;
    const pendingDisposers = this.disposers;
    this.disposers = [];
    const table = this.tableControllerValue;
    this.tableControllerValue = undefined;
    this.filterStateValue = null;
    this.streamValue = null;
    this.candidatesLoaderValue = null;
    this.candidateSessionValue = undefined;
    this.refreshPeriodFactsHandler = undefined;
    this.declarationPage = undefined;
    this.rawDocument = undefined;
    this.resolvedParams = undefined;
    this.capabilities = undefined;
    this.textBindings = [];
    this.semanticSignature = undefined;
    this.gatewayValue = inlineGateway;

    table?.dispose();
    for (const dispose of pendingDisposers) {
      dispose();
    }
    this.abortController.abort();
  }
}
