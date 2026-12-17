import {
  cloneSortOrders,
  cloneValueSets,
  filterDataSourceSnapshot,
  freezeSortOrders,
  freezeValueSets,
  type ValueSets,
} from '@metriccanvas/data-execution/runtime';
import {
  hierarchyRows,
  prepareExportSnapshots,
  type HierarchySelection,
} from '../../../../runtime/src/internal';
import {
  flattenPageComponents,
  pinnedSnapshotError,
  projectSnapshotRows,
  tablePinnedFollowsFilters,
  tablePinnedSlots,
  tablePredicates,
} from '@metriccanvas/page/internal';
import type {
  EffectiveQuery,
  Page,
  TableComponent,
  TableQueryView,
} from '@metriccanvas/page/internal';
import { projectComponentFields, resolveDataSourceFields } from '@metriccanvas/page/internal';
import {
  DEFAULT_EXPORT_BATCH_SIZE,
  ExportViewError,
  EXPORT_MAX_ROWS,
  EXPORT_PREPARATION_TIMEOUT_MS,
  type RuntimeDataGateway,
} from '../../../../runtime/src';
import {
  cloneDisplayDictionaries,
  freezeDisplayDictionaries,
  type DisplayDictionaries,
  type NamedDataSlots,
} from '../../../../widgets/src/internal';
import { exportComponentData, type ExportRenderState } from '../../export/export-render-state';

interface TableExportInput {
  page: Page;
  component: TableComponent;
  queries: ReadonlyMap<string, EffectiveQuery>;
  gateway: RuntimeDataGateway;
  state: Pick<
    ExportRenderState,
    | 'filters'
    | 'tables'
    | 'headerFilters'
    | 'currentYear'
    | 'displaySnapshot'
    | 'filterRevision'
    | 'now'
    | 'displayDictionaries'
    | 'sortOrders'
    | 'valueSets'
  >;
  controller: AbortController;
  hierarchy?: HierarchySelection;
  views?: ReadonlyMap<string, TableQueryView>;
  program?: import('@metriccanvas/data-execution/runtime').SourceProgram;
}

function freezeTableExport(input: TableExportInput): {
  page: Page;
  component: TableComponent;
  declaration: TableComponent;
  queries: Map<string, EffectiveQuery>;
  state: TableExportInput['state'];
} {
  const page = JSON.parse(JSON.stringify(input.page)) as Page;
  const component = projectComponentFields(
    page,
    JSON.parse(JSON.stringify(input.component)),
    input.state.filters,
  ) as TableComponent;
  // Execution needs the original conditional columns even when the screen already projected them.
  const declaration =
    flattenPageComponents(page).find(
      (node): node is TableComponent => node.id === component.id && node.type === 'table',
    ) ?? component;
  page.sections = [{ id: 'table-export', components: [declaration] }];
  const queries = structuredClone(new Map(input.queries));
  const state = {
    ...input.state,
    displayDictionaries: cloneDisplayDictionaries(input.state.displayDictionaries),
    sortOrders: cloneSortOrders(input.state.sortOrders),
    valueSets: cloneValueSets(input.state.valueSets),
    filters: structuredClone(new Map(input.state.filters)),
    tables: JSON.parse(JSON.stringify(input.state.tables)),
    headerFilters: JSON.parse(JSON.stringify(input.state.headerFilters)),
  };
  return {
    page,
    component,
    declaration,
    queries,
    state,
  };
}

/** Freeze upstream inputs before any await. Fetch only this table's transitive dependency closure. */
export async function prepareTableExport(input: TableExportInput): Promise<NamedDataSlots> {
  const { page, component, declaration, queries, state } = freezeTableExport(input);
  const { signal } = input.controller;
  const timer = setTimeout(
    (): void =>
      input.controller.abort(
        new ExportViewError(
          'EXPORT_TIMEOUT',
          `导出准备超过 ${EXPORT_PREPARATION_TIMEOUT_MS / 60_000} 分钟`,
        ),
      ),
    EXPORT_PREPARATION_TIMEOUT_MS,
  );
  try {
    const pinnedViews = localPinnedViews(declaration, state);
    const snapshots = await abortable(
      prepareExportSnapshots(
        page,
        input.gateway,
        {
          queries,
          filters: state.filters,
          signal,
          currentYear: state.currentYear,
          completeSources: Object.values(component.data),
          views: input.views && structuredClone(new Map(input.views)),
          sharedProgram: input.program,
          options: {
            ordinaryQueryBatchSize: DEFAULT_EXPORT_BATCH_SIZE,
            completeReadMaxRows: EXPORT_MAX_ROWS,
            displayInputs: state.displaySnapshot,
            filterRevision: state.filterRevision,
            now: state.now,
            pinnedViews,
          },
        },
      ),
      signal,
    );
    signal.throwIfAborted();
    assertPinnedExport(component, snapshots);
    if (input.hierarchy) {
      const snapshot = snapshots.get(component.data.main);
      if (snapshot?.status === 'ready') {
        snapshots.set(
          component.data.main,
          projectSnapshotRows(snapshot, hierarchyRows(component, snapshot.rows, input.hierarchy)),
        );
      }
    }
    const displayDictionaries = freezeDisplayDictionaries(state.displayDictionaries ?? null, snapshots);
    const sortOrders = freezeSortOrders(state.sortOrders ?? null, snapshots);
    const valueSets = freezeValueSets(state.valueSets ?? null, snapshots);
    return exportComponentData(
      {
        ...state,
        displayDictionaries,
        sortOrders,
        valueSets,
        page,
        snapshots,
        summaries: {},
      },
      component,
    );
  } finally {
    clearTimeout(timer);
  }
}

const MISSING_DETAIL_RESULTS = '详情表格缺少完整结果';

interface DetailExportSlot {
  fields: ReturnType<typeof resolveDataSourceFields>;
  snapshot: ReturnType<typeof detailSnapshot>;
  displayDictionaries?: NonNullable<ReturnType<typeof freezeDisplayDictionaries>>;
}

function isCompleteDetailSnapshot(
  snapshot?: import('@metriccanvas/page/internal').DataSnapshot,
): snapshot is Extract<
  import('@metriccanvas/page/internal').DataSnapshot,
  { status: 'ready' | 'empty' }
> {
  if (!snapshot || (snapshot.status !== 'ready' && snapshot.status !== 'empty')) {
    return false;
  }
  const count = snapshot.status === 'ready' ? snapshot.rows.length : 0;
  return snapshot.totalCount === undefined || snapshot.totalCount === count;
}

/** Complete detail snapshots are already bound to the clicked row's query scope. */
export function detailExportData(
  page: Page,
  component: TableComponent,
  snapshots: ReadonlyMap<string, import('@metriccanvas/page/internal').DataSnapshot>,
  displayDictionaries?: DisplayDictionaries,
  valueSets?: ValueSets,
): NamedDataSlots & { main: NonNullable<NamedDataSlots['main']> } {
  const frozen = freezeDisplayDictionaries(displayDictionaries ?? null, snapshots);
  const frozenSets = freezeValueSets(valueSets ?? null, snapshots);
  const data = Object.fromEntries(
    Object.entries(component.data).map(([slot, id]): [string, DetailExportSlot] => {
      const snapshot = snapshots.get(id);
      if (!isCompleteDetailSnapshot(snapshot)) {
        throw new ExportViewError('EXPORT_INCOMPLETE_DATA', MISSING_DETAIL_RESULTS);
      }
      const source = page.dataSources[id];
      if (
        source?.source.type === 'query' &&
        snapshot.totalCount === undefined &&
        source.source.resultScope !== 'complete'
      ) {
        throw new ExportViewError('EXPORT_INCOMPLETE_DATA', '详情表格缺少完整性证明');
      }
      const filtered = filterDataSourceSnapshot(source ?? null, snapshot, frozenSets);
      const ready =
        filtered.status === 'ready' || filtered.status === 'empty'
          ? filtered
          : { status: 'empty' as const };
      return [
        slot,
        {
          fields: resolveDataSourceFields(source),
          snapshot: detailSnapshot(ready),
          ...(frozen ? { displayDictionaries: frozen } : {}),
        },
      ];
    }),
  );
  if (!data.main) {
    throw new ExportViewError('EXPORT_INCOMPLETE_DATA', MISSING_DETAIL_RESULTS);
  }
  return { ...data, main: data.main };
}

export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject): void => {
    const aborted = (): void => reject(signal.reason);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) {
      aborted();
    }
    work.then(resolve, reject).finally((): void => signal.removeEventListener('abort', aborted));
  });
}

function localPinnedViews(
  declaration: TableComponent,
  state: Pick<ExportRenderState, 'tables' | 'headerFilters'>,
): Map<string, TableQueryView> | undefined {
  if (
    !tablePinnedFollowsFilters(declaration.props) ||
    declaration.props.pagination?.mode === 'query'
  ) {
    return undefined;
  }
  const predicates = tablePredicates(state.headerFilters[declaration.id] ?? {});
  const search = state.tables[declaration.id]?.search;
  if (!predicates.length && !search?.query.trim()) {
    return undefined;
  }
  return new Map([
    [
      declaration.data.main,
      {
        pageIndex: 0,
        pageSize: 20,
        sort: [],
        predicates,
        ...(search?.query.trim() ? { search } : {}),
      },
    ],
  ]);
}

function assertPinnedExport(
  component: TableComponent,
  snapshots: ReadonlyMap<string, import('@metriccanvas/page/internal').DataSnapshot>,
): void {
  if (!component.props.pinnedTop) {
    return;
  }
  for (const name of tablePinnedSlots(component.props)) {
    const snapshot = snapshots.get(component.data[name]);
    if (!snapshot || snapshot.status === 'loading' || pinnedSnapshotError(snapshot)) {
      throw new ExportViewError('EXPORT_INCOMPLETE_DATA', '置顶汇总不可用，不能导出完整表格');
    }
  }
}

function detailSnapshot(
  snapshot: Extract<
    import('@metriccanvas/page/internal').DataSnapshot,
    { status: 'ready' | 'empty' }
  >,
): Extract<import('@metriccanvas/page/internal').DataSnapshot, { status: 'ready' }> {
  return snapshot.status === 'ready'
    ? projectSnapshotRows(snapshot, snapshot.rows)
    : { status: 'ready', rows: [], warnings: snapshot.warnings };
}
