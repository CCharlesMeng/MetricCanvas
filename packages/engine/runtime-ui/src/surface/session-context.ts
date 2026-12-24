import type { ValueSets } from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import type { DisplaySnapshot, ExecutionBootstrap } from '../../../runtime/src';
import type { AuthRequiredEvent } from '../auth-required';
import type { RetainedScreenData } from '../component-dispatch/retained-screen-data';
import type { HeaderSharedState } from '../header-shared-state';
import type { AiSummaryConfig, RuntimeNavigation, RuntimeViewEvent } from '../types';
import type { ActivePageSession } from './active-page-session';
import type { IocNavigationController } from './ioc-navigation-controller';
import type {
  PageCapabilities,
  PresentationResult,
  SessionInput,
  SurfaceLifecycleSnapshot,
} from './types';
import type { UrlParamSyncController } from './url-param-sync';

export type PageRunInput = SessionInput & {
  navigationAdapter?: RuntimeNavigation;
  emit?: (event: RuntimeViewEvent) => void;
  previousPageId?: string;
  previousExplicitURLIds?: ReadonlySet<string>;
};

export interface PageLifecycleDeps {
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getValueSets?: () => ValueSets | undefined;
  getFilterEditingReadOnly: () => boolean | undefined;
  getAiSummary: () => AiSummaryConfig | undefined;
  getHeaderSharedState?: () => HeaderSharedState | undefined;
  getOnAuthRequired: () => ((event: AuthRequiredEvent) => void) | undefined;
  getOnEvent: () => ((event: RuntimeViewEvent) => void) | undefined;
  getPresentation: () => PresentationResult | null;
  getDataInspector?: () => import('../../../runtime/src').DataInspector | undefined;
  getLocale?: () => string | undefined;
  urlSync: UrlParamSyncController;
  iocNav: IocNavigationController;
  closeDetail: (restoreFocus?: boolean) => void;
  resetExports: () => void;
  scrollToTarget?: (page: Page, targetId: string, sourceId: string) => void;
  cancelBlockedExports: (page: Page) => void;
  clearSummaryCapture: () => void;
  onChange: (snapshot: SurfaceLifecycleSnapshot, patch: Partial<SurfaceLifecycleSnapshot>) => void;
}

export interface SessionRunContext {
  readonly session: ActivePageSession;
  readonly initialPage: Page;
  readonly initialCapabilities: PageCapabilities;
  readonly search: string;
  readonly revisionId?: string;
  readonly bootstrap?: ExecutionBootstrap;
  readonly previousPageId?: string;
  readonly previousExplicitURLIds?: ReadonlySet<string>;
}

export function sessionPage(ctx: SessionRunContext): Page {
  return ctx.session.declarationPage ?? ctx.initialPage;
}

export function sessionCapabilities(ctx: SessionRunContext): PageCapabilities {
  return ctx.session.capabilities ?? ctx.initialCapabilities;
}

/**
 * 面向首屏准备与运行时绑定的窄端口：只暴露只读状态/环境读取与明确动作，
 * 单次运行会话的令牌、取消信号、网关与内部资源均归 ActivePageSession 持有。
 */
export interface SessionBindingHost {
  // 只读状态与协作者
  readonly retainedScreenData: RetainedScreenData;
  readonly urlSync: UrlParamSyncController;
  readonly iocNav: IocNavigationController;
  readonly getState: () => SurfaceLifecycleSnapshot;
  readonly getDisplaySnapshot: () => DisplaySnapshot | undefined;
  readonly getHeaderSharedState: () => HeaderSharedState;
  readonly getFilterEditingReadOnly: () => boolean | undefined;
  readonly getDataInspector?: PageLifecycleDeps['getDataInspector'];
  readonly getLocale?: () => string | undefined;
  // 明确动作端口
  readonly publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void;
  readonly updateExplicitURLFilterIds: (ids: ReadonlySet<string>, mode: 'replace' | 'add') => void;
  readonly initTableController: (loaded: Page) => void;
  readonly syncTableState: (loaded: Page) => void;
  readonly closeDetail: (restoreFocus?: boolean) => void;
  readonly cancelBlockedExports: (page: Page) => void;
}

export function createSessionBindingHost(input: {
  deps: PageLifecycleDeps;
  retainedScreenData: RetainedScreenData;
  getState: () => SurfaceLifecycleSnapshot;
  getHeaderSharedState: () => HeaderSharedState;
  publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void;
  updateExplicitURLFilterIds: (ids: ReadonlySet<string>, mode: 'replace' | 'add') => void;
  initTableController: (loaded: Page) => void;
  syncTableState: (loaded: Page) => void;
}): SessionBindingHost {
  return {
    retainedScreenData: input.retainedScreenData,
    urlSync: input.deps.urlSync,
    iocNav: input.deps.iocNav,
    getState: input.getState,
    getDisplaySnapshot: input.deps.getDisplaySnapshot,
    getHeaderSharedState: input.getHeaderSharedState,
    getFilterEditingReadOnly: input.deps.getFilterEditingReadOnly,
    getDataInspector: input.deps.getDataInspector,
    getLocale: input.deps.getLocale,
    publish: input.publish,
    updateExplicitURLFilterIds: input.updateExplicitURLFilterIds,
    initTableController: input.initTableController,
    syncTableState: input.syncTableState,
    closeDetail: input.deps.closeDetail,
    cancelBlockedExports: input.deps.cancelBlockedExports,
  };
}
