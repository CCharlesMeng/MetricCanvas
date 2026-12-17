import {
  filterDataSourceSnapshot,
  type SortOrders,
  type ValueSets,
} from '@metriccanvas/data-execution/runtime';
import {
  setOwnEntry,
  tablePinnedSlots,
  restoreCellFallbacks,
  snapshotCellFallbacks,
  pinnedSnapshotError,
} from '@metriccanvas/page/internal';
import { projectPresentationRows } from '../../../runtime/src/internal';
import type { Page, Component, DataSnapshot, Row } from '@metriccanvas/page/internal';
import { resolveDataSourceFields } from '@metriccanvas/page/internal';
import type { DisplaySnapshot, PageDataSnapshots, FilterValues } from '../../../runtime/src';
import type {
  DisplayDictionaries,
  NamedDataSlots,
  TableViewState,
} from '../../../widgets/src/internal';
import { applyTableSearch } from '../table/search';
import { applySearchFilters } from '../filters/inline-search';
import {
  filterMapRows,
  isHierarchyDeclaration,
  resolveMapBasemap,
} from '../region-map/map-hierarchy';
import { sortTableRows, filterTableRowsByHeaders } from '../table/state';
import { tableBaselineSort } from '../table/sort-orders';
import { renderableDataSnapshot, hostRenderSnapshot } from '../component-dispatch/widget-host-state';
import type { AiSummarySnapshot } from '../ai-summary';

export const SUMMARY_EXPORT_CAPTURE = Symbol('metriccanvas.summaryCapture');
export type SummaryCapture = Map<string, () => AiSummarySnapshot>;
export interface ExportRenderState {
  geography?: NonNullable<Page['mapOverrides']>;
  displayNames?: import('../region-map').RegionMapDisplayNames;
  displayDictionaries?: DisplayDictionaries;
  sortOrders?: SortOrders;
  valueSets?: ValueSets;
  regionSelection?: Pick<import('../region-map').RegionMapViewportRequest, 'level' | 'value'>;
  viewports?: Map<string, import('../region-map').MapViewport | undefined>;
  page: Page;
  locale?: string;
  currentYear: number;
  now?: Date;
  filters: FilterValues;
  sourceCandidates?: ReadonlyMap<string, import('../../../runtime/src').DimensionValuesSnapshot>;
  filterRevision?: number;
  displaySnapshot?: DisplaySnapshot;
  snapshots: PageDataSnapshots;
  tables: Record<string, TableViewState>;
  headerFilters: Record<string, import('@metriccanvas/page/internal').TableHeaderFilters>;
  sourceViews?: ReadonlyMap<string, import('@metriccanvas/page/internal').TableQueryView>;
  summaries: Record<string, AiSummarySnapshot>;
}
export function exportComponentSlots(
  state: ExportRenderState,
  component: Component,
): Map<string, DataSnapshot> {
  return new Map(
    Object.entries(component.data ?? {}).map(([slot, id]): [string, DataSnapshot] => [
      slot,
      filterDataSourceSnapshot(
        state.page.dataSources[id] ?? null,
        state.snapshots.get(id) ?? { status: 'loading' },
        state.valueSets,
      ),
    ]),
  );
}
export function exportComponentSnapshot(
  state: ExportRenderState,
  component: Component,
): DataSnapshot {
  const slots = exportComponentSlots(state, component);
  // A failed comparison slot must not erase the successfully downloaded main data.
  const available = new Map(
    [...slots].map(([slot, snapshot]): [string, Exclude<DataSnapshot, { status: 'error' }>] => [
      slot,
      snapshot.status === 'error' ? { status: 'empty' as const } : snapshot,
    ]),
  );
  if (
    [...slots.values()].some(
      (snapshot): snapshot is Extract<DataSnapshot, { status: 'ready' | 'empty' }> =>
        snapshot.status === 'ready' || snapshot.status === 'empty',
    )
  ) {
    return hostRenderSnapshot(component, available);
  }
  return hostRenderSnapshot(component, slots);
}
function exportTableRows(
  state: ExportRenderState,
  component: Extract<Component, { type: 'table' }>,
  source: Page['dataSources'][string],
  fields: ReturnType<typeof resolveDataSourceFields>,
  rawRows: readonly Row[],
): Row[] {
  let rows = projectPresentationRows(component, rawRows, {
    declarations: state.page.filters ?? [],
    filters: state.filters,
    filterRevision: state.filterRevision,
    displaySnapshot: state.displaySnapshot,
  });
  if (
    source.source.type === 'inline' ||
    (source.source.type === 'query' && source.source.resultScope === 'complete')
  ) {
    rows = applyTableSearch(
      rows,
      component,
      state.tables[component.id]?.searchQuery,
      state.tables[component.id]?.search,
    );
  }
  if (component.props.pagination?.mode === 'query') {
    return rows;
  }
  rows = filterTableRowsByHeaders(
    applySearchFilters(rows, state.filters, fields),
    state.headerFilters[component.id] ?? {},
  );
  const userSort = state.tables[component.id]?.sort ?? [];
  const activeSort = userSort.length > 0 ? userSort : (tableBaselineSort(component) ?? []);
  return sortTableRows(rows, activeSort, state.sortOrders);
}
export function exportComponentData(
  state: ExportRenderState,
  component: Component,
): NamedDataSlots {
  const data: NamedDataSlots = {};
  for (const [slot, id] of Object.entries(component.data ?? {})) {
    const source = state.page.dataSources[id];
    const snapshot = exportSlotSnapshot(
      component,
      slot,
      filterDataSourceSnapshot(
        source ?? null,
        state.snapshots.get(id) ?? { status: 'loading' },
        state.valueSets,
      ),
    );
    if (!source || !snapshot) {
      continue;
    }
    const fields = resolveDataSourceFields(source);
    const ready = renderableDataSnapshot(snapshot);
    if (!ready) {
      continue;
    }
    let rows: Row[] =
      component.type === 'table' && slot === 'main'
        ? exportTableRows(state, component, source, fields, ready.rows)
        : ready.rows;
    if (component.type === 'mapChart' && slot === 'main' && component.props.hierarchyFilter) {
      const declaration = state.page.filters?.find((f): boolean => f.id === component.props.hierarchyFilter);
      if (isHierarchyDeclaration(declaration)) {
        rows = filterMapRows(rows, component.props, declaration, state.filters.get(declaration.id));
      }
    }
    setOwnEntry(data, slot, {
      fields,
      sourceStatus: snapshot.status,
      snapshot: { status: 'ready', rows, ...snapshotCellFallbacks(rows) },
      displayDictionaries: state.displayDictionaries,
      diagnostics: { componentId: component.id, sourceId: id, snapshot },
    });
  }
  return data;
}

export function exportComponentMap(
  state: ExportRenderState,
  component: Component,
): 'china' | 'world' | undefined {
  if (component.type !== 'mapChart') {
    return undefined;
  }
  const declaration = state.page.filters?.find((f): boolean => f.id === component.props.hierarchyFilter);
  return resolveMapBasemap(
    component.props,
    isHierarchyDeclaration(declaration) ? declaration : undefined,
    state.filters.get(declaration?.id ?? ''),
  );
}

function exportSlotSnapshot(
  component: Component,
  slot: string,
  snapshot?: DataSnapshot,
): DataSnapshot | undefined {
  if (!snapshot) {
    return undefined;
  }
  if (
    component.type === 'table' &&
    tablePinnedSlots(component.props).includes(slot) &&
    pinnedSnapshotError(snapshot)
  ) {
    return undefined;
  }
  if (snapshot.status === 'ready') {
    restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
  }
  return snapshot;
}
