import { type Mock, vi } from 'vitest';
import { type PageDocument, supportedVersions } from '@metriccanvas/page';
import type { DisplaySnapshot } from '../../../runtime/src';
import { type Presentation, compilePresentation } from '../../../runtime/src/internal';
import type { HeaderSharedState } from '../../src/header-shared-state';
import { IocNavigationController } from '../../src/surface/ioc-navigation-controller';
import { PageLifecycleController } from '../../src/surface/page-lifecycle';
import type { SurfaceLifecycleSnapshot, UrlSyncSnapshot } from '../../src/surface/types';
import { UrlParamSyncController } from '../../src/surface/url-param-sync';
import type { AuthRequiredEvent, RuntimeNavigation, RuntimeViewEvent } from '../../src/types';
import { requiredFixture } from '../../../runtime/tests/required-fixture';

export function validInlineDocument(): PageDocument {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
    id: 'lifecycle-demo',
    layout: 'dashboard',
    meta: { title: 'Lifecycle Demo' },
    dataSources: {
      sales: {
        fields: {
          amount: { type: 'number', role: 'measure', nullable: false, label: '金额' },
        },
        source: { type: 'inline', rows: [{ amount: 42 }] },
      },
    },
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'tbl-1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: { title: '销售额', columns: [{ field: 'amount', title: '金额' }] },
          },
        ],
      },
    ],
  };
}

interface LifecycleHarness {
  lifecycle: PageLifecycleController;
  events: RuntimeViewEvent[];
  closeDetail: Mock;
  resetExports: Mock;
  clearSummaryCapture: Mock;
  scrollToTarget: Mock;
  getState: () => SurfaceLifecycleSnapshot;
  getPresentation: () => Presentation | null;
  setDisplaySnapshot: (next: DisplaySnapshot | undefined) => void;
}

export function createLifecycleHarness(
  options: {
    onAuthRequired?: (e: AuthRequiredEvent) => void;
    navigation?: RuntimeNavigation;
    withPresentation?: boolean;
    getLocale?: () => string;
    headerSharedState?: HeaderSharedState;
  } = {},
): LifecycleHarness {
  const events: RuntimeViewEvent[] = [];
  let lifecycleState: SurfaceLifecycleSnapshot;
  let navState: UrlSyncSnapshot = { navigationMessage: '', targetInputs: new Map() };
  let displaySnapshot: DisplaySnapshot | undefined;
  const closeDetail = vi.fn();
  const resetExports = vi.fn();
  const clearSummaryCapture = vi.fn();
  const scrollToTarget = vi.fn();

  const currentPresentation = (): Presentation | null => {
    if (!options.withPresentation || lifecycleState.pageState.phase !== 'ready') {
      return null;
    }
    return compilePresentation(lifecycleState.pageState.page).evaluate({
      filters: lifecycleState.filterValues,
      filterRevision: lifecycleState.filterRevision,
      displaySnapshot: displaySnapshot ?? lifecycleState.sourceSnapshot,
    });
  };

  const urlSync: UrlParamSyncController = new UrlParamSyncController({
    getPageState: () => lifecycleState.pageState,
    getDeclarationPage: () => lifecycle.currentDeclarationPage,
    getDeclarations: () => lifecycleState.declarations,
    getPreparingFilters: () => lifecycleState.preparingFilters,
    getBlockedFilters: () => lifecycleState.blockedFilters,
    getFilterValues: () => lifecycleState.filterValues,
    getPageParams: () => lifecycleState.pageParams,
    getCandidateClock: () => lifecycleState.candidateClock,
    getFilterState: () => lifecycle.currentFilterState,
    getInitialSearch: () => lifecycle.currentAppliedInput?.initialSearch ?? '',
    getNavigation: () => options.navigation,
    getEmit: () => (e) => events.push(e),
    getSnapshot: () => navState,
    setPendingOffice: (office) => iocNav.setPendingOffice(office),
    onChange: (next) => {
      navState = next;
    },
  });

  const iocNav: IocNavigationController = new IocNavigationController({
    getPageState: () => lifecycleState.pageState,
    getInitializing: () => lifecycleState.initializing,
    getDeclarations: () => lifecycleState.declarations,
    getFilterValues: () => lifecycleState.filterValues,
    getFilterEditingReadOnly: () => false,
    getRegionMap: () => undefined,
    getPresentation: currentPresentation,
    getEmit: () => (e) => events.push(e),
    sourceFilterCandidates: () => ({ status: 'empty' }),
    writeDimension: () => {},
    targetResult: (target) => ({ ok: true, href: target.href }),
    navigate: () => {},
    textLink: (link) => ({ label: link.label, href: link.href, onclick: () => {} }),
    setNavigationMessage: (msg) => urlSync.setNavigationMessage(msg),
    onChange: () => {},
  });

  const lifecycle: PageLifecycleController = new PageLifecycleController({
    getDisplaySnapshot: (): DisplaySnapshot | undefined => displaySnapshot ?? lifecycleState.sourceSnapshot,
    getFilterEditingReadOnly: (): boolean => false,
    getAiSummary: (): undefined => undefined,
    getHeaderSharedState: (): HeaderSharedState | undefined => options.headerSharedState,
    getOnAuthRequired: (): typeof options.onAuthRequired => options.onAuthRequired,
    getOnEvent: (): ((event: RuntimeViewEvent) => number) => (e): number => events.push(e),
    getPresentation: currentPresentation,
    getLocale: options.getLocale,
    urlSync,
    iocNav,
    closeDetail,
    resetExports,
    scrollToTarget,
    cancelBlockedExports: (): void => {},
    clearSummaryCapture,
    onChange: (next): void => {
      lifecycleState = next;
    },
  });
  lifecycleState = lifecycle.snapshot;

  return {
    lifecycle,
    events,
    closeDetail,
    resetExports,
    clearSummaryCapture,
    scrollToTarget,
    getState: (): SurfaceLifecycleSnapshot => lifecycleState,
    getPresentation: currentPresentation,
    setDisplaySnapshot: (next: DisplaySnapshot | undefined): void => {
      displaySnapshot = next;
    },
  };
}
