import { supportedVersions } from '@metriccanvas/page';
import { vi } from 'vitest';
import type { DisplaySnapshot } from '../../../runtime/src';
import { compilePresentation } from '../../../runtime/src/internal';
import type { HeaderSharedState } from '../../src/header-shared-state';
import { IocNavigationController } from '../../src/surface/ioc-navigation-controller';
import { PageLifecycleController } from '../../src/surface/page-lifecycle';
import type { SurfaceLifecycleSnapshot, UrlSyncSnapshot } from '../../src/surface/types';
import { UrlParamSyncController } from '../../src/surface/url-param-sync';
import type { AuthRequiredEvent, RuntimeNavigation, RuntimeViewEvent } from '../../src/types';

export function validInlineDocument() {
  return {
    schemaVersion: supportedVersions().at(-1)!,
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

export function createLifecycleHarness(
  options: {
    onAuthRequired?: (e: AuthRequiredEvent) => void;
    navigation?: RuntimeNavigation;
    withPresentation?: boolean;
    getLocale?: () => string;
    headerSharedState?: HeaderSharedState;
  } = {},
) {
  const events: RuntimeViewEvent[] = [];
  let lifecycleState!: SurfaceLifecycleSnapshot;
  let navState: UrlSyncSnapshot = { navigationMessage: '', targetInputs: new Map() };
  let displaySnapshot: DisplaySnapshot | undefined;
  const closeDetail = vi.fn();
  const resetExports = vi.fn();
  const clearSummaryCapture = vi.fn();
  const scrollToTarget = vi.fn();

  const currentPresentation = () => {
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
    getDisplaySnapshot: () => displaySnapshot ?? lifecycleState.sourceSnapshot,
    getFilterEditingReadOnly: () => false,
    getAiSummary: () => undefined,
    getHeaderSharedState: () => options.headerSharedState,
    getOnAuthRequired: () => options.onAuthRequired,
    getOnEvent: () => (e) => events.push(e),
    getPresentation: currentPresentation,
    getLocale: options.getLocale,
    urlSync,
    iocNav,
    closeDetail,
    resetExports,
    scrollToTarget,
    cancelBlockedExports: () => {},
    clearSummaryCapture,
    onChange: (next) => {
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
    getState: () => lifecycleState,
    getPresentation: currentPresentation,
    setDisplaySnapshot: (next: DisplaySnapshot | undefined) => {
      displaySnapshot = next;
    },
  };
}
