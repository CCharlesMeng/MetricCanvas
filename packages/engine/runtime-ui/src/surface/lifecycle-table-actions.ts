import type { FilterValues, ValueSets } from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import type { Component } from '@metriccanvas/page/internal';
import type {
  DisplaySnapshot,
  PageParamValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import {
  type MetricRowAction,
  resolveFilterTableTarget,
} from '../component-dispatch/metric-row-action';
import { selectedSectionGroup, visibleSections } from '../section-navigation';
import { createTableController } from '../table/controller';
import type { ActivePageSession } from './active-page-session';
import type { CandidateTimeContext } from './filter-candidates';
import type { PageLifecycleDeps } from './session-context';
import type { PresentationResult, SurfaceLifecycleSnapshot } from './types';

interface TableHierarchyInputs {
  gateway: RuntimeDataGateway;
  filters: FilterValues;
  params: PageParamValues;
  blocked: string[];
  displaySnapshot: DisplaySnapshot | undefined;
  filterRevision: number;
}

export function initSessionTableController(input: {
  session: ActivePageSession;
  loaded: Page;
  deps: Pick<PageLifecycleDeps, 'getDisplaySnapshot' | 'getValueSets'>;
  getState: () => SurfaceLifecycleSnapshot;
  candidateTimeContext: () => CandidateTimeContext;
  syncTableState: (loaded: Page) => void;
}): void {
  const { session, loaded, deps, getState } = input;
  const controller = createTableController(
    loaded,
    (): PageSnapshotStream | null => session.stream,
    (): void => input.syncTableState(session.declarationPage ?? loaded),
    {
      conditions: (): FilterValues => getState().filterValues,
      candidateContext: input.candidateTimeContext,
      hierarchyContext: (): TableHierarchyInputs => {
        const state = getState();
        return {
          gateway: session.gateway,
          filters: state.filterValues,
          params: state.pageParams,
          blocked: state.initializing
            ? state.declarations.map((filter): string => filter.id)
            : state.blockedFilters,
          displaySnapshot: deps.getDisplaySnapshot(),
          filterRevision: state.filterRevision,
        };
      },
      valueSets: (): ValueSets | undefined => deps.getValueSets?.(),
    },
  );
  session.attachTableController(controller);
}

export function syncSessionTableState(
  session: ActivePageSession | undefined,
  state: SurfaceLifecycleSnapshot,
  loaded: Page,
  publish: (patch: Partial<SurfaceLifecycleSnapshot>) => void,
): void {
  const tableController = session?.tableController;
  if (!tableController) {
    return;
  }
  const captured = tableController.captureTables(loaded.sections);
  publish({
    tableViews: captured.views,
    appliedTableHeaderFilters: captured.headers,
    tablePageSizes: captured.pageSizes,
    tableRevision: state.tableRevision + 1,
  });
}

export function activePageSections(
  page: Page,
  sections: Page['sections'],
  presentation: PresentationResult | null,
  selectedGroup: string | undefined,
): Page['sections'] {
  const sectionGroups = page.sectionGroups?.filter(
    (group): boolean => presentation?.groups.get(group.id)?.eligible !== false,
  );
  return visibleSections({ ...page, sections, sectionGroups }, selectedGroup);
}

export function nextReconciledSectionGroup(
  state: SurfaceLifecycleSnapshot,
  presentation: PresentationResult | null,
): string | undefined {
  if (state.pageState.phase !== 'ready' || !state.pageState.page.sectionGroups) {
    return state.selectedGroup;
  }
  const groups = state.pageState.page.sectionGroups.filter(
    (group): boolean => presentation?.groups.get(group.id)?.eligible !== false,
  );
  return selectedSectionGroup({ ...state.pageState.page, sectionGroups: groups }, state.selectedGroup);
}

export function selectTabFromMetricAction(input: {
  state: SurfaceLifecycleSnapshot;
  presentation: PresentationResult | null;
  sourceId: string;
  componentId: string;
  tabId: string;
  selectTab: (componentId: string, tabId: string) => void;
}): void {
  const { state, presentation, sourceId, componentId, tabId } = input;
  if (
    state.initializing ||
    state.pageState.phase !== 'ready' ||
    presentation?.component(sourceId).enabled === false ||
    presentation?.component(componentId).enabled === false
  ) {
    return;
  }
  const sections = activePageSections(
    state.pageState.page,
    presentation?.sections ?? state.pageState.page.sections,
    presentation,
    state.selectedGroup,
  );
  const target = sections
    .flatMap((section): Component[] => section.components)
    .find((component): boolean => component.id === componentId);
  if (
    target?.type === 'tabContainer' &&
    target.props.tabs.some((tab): boolean => tab.id === tabId)
  ) {
    input.selectTab(componentId, tabId);
  }
}

export function dispatchMetricRowAction(input: {
  state: SurfaceLifecycleSnapshot;
  presentation: PresentationResult | null;
  tableController: ReturnType<typeof createTableController> | undefined;
  sourceId: string;
  action: MetricRowAction;
  selectTabFromMetric: (sourceId: string, componentId: string, tabId: string) => void;
  scrollToTarget?: (page: Page, targetId: string, sourceId: string) => void;
}): void {
  const { state, presentation, tableController, sourceId, action } = input;
  if (
    state.initializing ||
    state.pageState.phase !== 'ready' ||
    presentation?.component(sourceId).enabled === false
  ) {
    return;
  }
  if ('selectTab' in action && action.selectTab) {
    input.selectTabFromMetric(sourceId, action.selectTab.componentId, action.selectTab.tabId);
  }
  if ('filterTable' in action && action.filterTable && tableController != null) {
    const target = resolveFilterTableTarget(
      state.pageState.page,
      presentation,
      tableController,
      action.filterTable.componentId,
      action.filterTable.field,
    );
    if (target) {
      tableController.header(target, action.filterTable.field, {
        mode: 'select',
        values: [...action.filterTable.values],
      });
    }
  }
  if (action.scrollTo !== undefined) {
    input.scrollToTarget?.(state.pageState.page, action.scrollTo, sourceId);
  }
}
