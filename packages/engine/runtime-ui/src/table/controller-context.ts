import {
  type ColumnCandidatesRead,
  defaultSourceView,
  defaultTableView,
  tableColumnPresentation,
  tableDefaultInputsPending,
  type ValueSets,
} from '@metriccanvas/data-execution/runtime';
import {
  type ConditionContext,
  conditionSourceIds,
  type DataSource,
  type TableComponent as DeclaredTable,
  flattenPageComponents,
  hasHeaderDefaults,
  isPagedJoinQuery,
  mainColumnField,
  normalizeTableSelectView,
  type Page,
  type PagedJoinDataSource,
  pagedJoinCandidateView,
  pagedJoinPausedFields,
  resolvePageCompatibility,
  type TableComponent,
  type TableHeaderFilters,
  type TableQueryView,
  type UnionKeysOperator,
  tableColumnLeaves,
  tableDefaultsRemote,
} from '@metriccanvas/page/internal';
import type { DataGateway, FilterValues, PageSnapshotStream } from '../../../runtime/src';
import {
  type createColumnCandidatesSession,
  type createHierarchySelectionSession,
  createTableSession,
  type HierarchyContext,
  type TableSession,
} from '../../../runtime/src/internal';
import {
  shouldApplyTableHeaderFilter,
  type TableHeaderFilterValue,
} from '../../../widgets/src/internal';
import type { TableRenderBinding } from '../component-dispatch/component-render';
import { remoteTableSearch } from './search';

export type TableCandidateContextGetter = () => Pick<
  ColumnCandidatesRead,
  'now' | 'displayInputs' | 'filterRevision'
>;

export type TableHierarchyContextGetter = () => HierarchyContext & { gateway: DataGateway };

export interface TableControllerContext {
  page: Page;
  compat: ReturnType<typeof resolvePageCompatibility>;
  declarations: Map<string, DeclaredTable>;
  stream: () => PageSnapshotStream | null;
  changed: () => void;
  conditions: () => FilterValues;
  candidateContext: TableCandidateContextGetter;
  hierarchyContext?: TableHierarchyContextGetter;
  valueSets?: () => ValueSets | undefined;
  hierarchies: Map<string, ReturnType<typeof createHierarchySelectionSession>>;
  sessions: Map<string, TableSession>;
  sortTouched: Set<string>;
  pendingDefaults: Set<string>;
  candidates: Map<string, ReturnType<typeof createColumnCandidatesSession>>;
  notices: Map<string, string>;
  headers: Map<string, Record<string, TableHeaderFilterValue>>;
  searches: Map<string, string>;
  searchOptions: Map<string, string>;
}

type TableControllerInputs = Pick<
  TableControllerContext,
  'page' | 'stream' | 'changed' | 'conditions' | 'candidateContext' | 'hierarchyContext' | 'valueSets'
>;

export function createTableControllerContext(input: TableControllerInputs): TableControllerContext {
  const { page, stream, changed, conditions, candidateContext, hierarchyContext, valueSets } = input;
  const declarations = new Map(
    flattenPageComponents(page)
      .filter((node): node is DeclaredTable => node.type === 'table')
      .map((node): [string, DeclaredTable] => [node.id, node]),
  );
  return {
    page,
    compat: resolvePageCompatibility(page),
    declarations,
    stream,
    changed,
    conditions,
    candidateContext,
    hierarchyContext,
    valueSets,
    hierarchies: new Map(),
    sessions: new Map(),
    sortTouched: new Set(),
    pendingDefaults: new Set(),
    candidates: new Map(),
    notices: new Map(),
    headers: new Map(),
    searches: new Map(),
    searchOptions: new Map(),
  };
}

/** Syncs pure-presentation page updates without resetting local pagination, sort, or filter state. */
export function updateTableControllerPage(ctx: TableControllerContext, page: Page): void {
  ctx.page = page;
  ctx.compat = resolvePageCompatibility(page);
  ctx.declarations = new Map(
    flattenPageComponents(page)
      .filter((node): node is DeclaredTable => node.type === 'table')
      .map((node): [string, DeclaredTable] => [node.id, node]),
  );
}

export function normalizeHeaderDraft(
  value: TableHeaderFilterValue,
): TableHeaderFilters[string] | undefined {
  if (!shouldApplyTableHeaderFilter(value)) {
    return undefined;
  }
  if (value.mode === 'select' && value.all) {
    return undefined;
  }
  if (value.mode !== 'numberRange') {
    return value;
  }
  const from = value.from.trim() ? Number(value.from) : undefined;
  const to = value.to.trim() ? Number(value.to) : undefined;
  return {
    mode: 'numberRange',
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

type NumberRangeDraft = Extract<TableHeaderFilterValue, { mode: 'numberRange' }>;
type HeaderEntry =
  | [string, NumberRangeDraft]
  | [string, Exclude<TableHeaderFilterValue, NumberRangeDraft>];

export function renderTableHeaders(
  headers: TableHeaderFilters,
): Record<string, TableHeaderFilterValue> {
  return Object.fromEntries(
    Object.entries(headers).map(([field, value]): HeaderEntry => {
      if (value.mode === 'numberRange') {
        return [
          field,
          {
            mode: 'numberRange',
            from: value.from === undefined ? '' : String(value.from),
            to: value.to === undefined ? '' : String(value.to),
          },
        ];
      }
      return [field, value.mode === 'select' ? { ...value, values: [...value.values] } : value];
    }),
  );
}

/** The query can be unrestricted while the control still shows the user's explicit all-selection. */
export function isAllSelection(value: TableHeaderFilterValue): boolean {
  return value.mode === 'select' && value.all === true;
}

export function tableConditionContext(ctx: TableControllerContext): ConditionContext {
  const candidate = ctx.candidateContext();
  return {
    declarations: ctx.page.filters ?? [],
    filters: ctx.conditions(),
    displaySnapshot: candidate.displayInputs,
    filterRevision: candidate.filterRevision,
  };
}

export function tableColumns(
  ctx: TableControllerContext,
  table: TableComponent,
): ReturnType<typeof tableColumnPresentation> {
  return tableColumnPresentation(
    ctx.page,
    ctx.declarations.get(table.id) ?? table,
    tableConditionContext(ctx),
  );
}

export function isRemoteTable(ctx: TableControllerContext, table: TableComponent): boolean {
  const currentStream = ctx.stream();
  if (currentStream?.getQueryView(table.data.main) === undefined) {
    return false;
  }
  if (hasHeaderDefaults(table.props.columns)) {
    return tableDefaultsRemote(ctx.page, table);
  }
  return (
    table.props.pagination?.mode === 'query' ||
    currentStream.getQueryPageSize(table.data.main) !== undefined ||
    remoteTableSearch(ctx.page.dataSources[table.data.main])
  );
}

export function localTableSession(
  ctx: TableControllerContext,
  table: TableComponent,
): TableSession {
  const declaration = ctx.declarations.get(table.id) ?? table;
  const conditionContext = tableConditionContext(ctx);
  let session = ctx.sessions.get(table.id);
  if (!session) {
    const base = defaultSourceView(
      ctx.page,
      table.data.main,
      table.props.pagination?.mode === 'local' ? table.props.pagination.pageSize : 20,
    );
    if (tableDefaultInputsPending(declaration.props.columns, conditionContext)) {
      ctx.pendingDefaults.add(table.id);
    }
    session = createTableSession(
      defaultTableView(ctx.page, declaration, conditionContext, base),
      ctx.changed,
      (view): TableQueryView =>
        normalizeTableSelectView(ctx.page, table.data.main, declaration.props.columns, view),
    );
    ctx.sessions.set(table.id, session);
  }
  if (
    ctx.pendingDefaults.has(table.id) &&
    !tableDefaultInputsPending(declaration.props.columns, conditionContext)
  ) {
    session.initializeDefaults(
      defaultTableView(
        ctx.page,
        declaration,
        conditionContext,
        defaultSourceView(ctx.page, table.data.main, session.snapshot().pageSize),
      ),
    );
    ctx.pendingDefaults.delete(table.id);
  }
  return session;
}

export function currentTableView(
  ctx: TableControllerContext,
  table: TableComponent,
): TableQueryView {
  if (isRemoteTable(ctx, table)) {
    return (
      ctx.stream()?.getQueryView(table.data.main) ?? defaultSourceView(ctx.page, table.data.main)
    );
  }
  return localTableSession(ctx, table).snapshot();
}

export function operateRemoteTable(
  ctx: TableControllerContext,
  table: TableComponent,
  run: () => void,
): void {
  try {
    run();
    ctx.notices.delete(table.id);
    ctx.headers.set(
      table.id,
      Object.fromEntries(
        Object.entries(ctx.headers.get(table.id) ?? {}).filter(([, value]): boolean =>
          isAllSelection(value),
        ),
      ),
    );
  } catch (cause) {
    ctx.notices.set(table.id, cause instanceof Error ? cause.message : '该操作暂不可用');
    ctx.headers.delete(table.id);
  }
  ctx.changed();
}

export function pausedTableFields(ctx: TableControllerContext, table: TableComponent): string[] {
  const source = ctx.page.dataSources[table.data.main];
  return source.source.type === 'pagedJoin' && isPagedJoinQuery(source.source)
    ? pagedJoinPausedFields(source as PagedJoinDataSource, currentTableView(ctx, table))
    : [];
}

export function candidateViewForTable(
  ctx: TableControllerContext,
  table: TableComponent,
  field: string,
): TableQueryView {
  const view = currentTableView(ctx, table);
  if (pausedTableFields(ctx, table).includes(field)) {
    return view;
  }
  const source = ctx.page.dataSources[table.data.main];
  return source.source.type === 'pagedJoin' && isPagedJoinQuery(source.source)
    ? pagedJoinCandidateView(source as PagedJoinDataSource, view, field)
    : view;
}

export function preloadTableFields(ctx: TableControllerContext, table: TableComponent): string[] {
  const source = ctx.page.dataSources[table.data.main]?.source;
  if (
    source?.type === 'pagedJoin' &&
    'mode' in source.pagination &&
    source.pagination.mode === 'auto'
  ) {
    return [];
  }
  const paused = new Set(pausedTableFields(ctx, table));
  return tableColumnLeaves(tableColumns(ctx, table).component.props.columns)
    .filter((column): boolean => column.filterable?.mode === 'select' && !column.enumValues)
    .flatMap((column): string[] => {
      const field = mainColumnField(column.field);
      return field === undefined ? [] : [field];
    })
    .filter((field): boolean => !paused.has(field));
}

export function computedFailureBinding(
  ctx: TableControllerContext,
  table: TableComponent,
): Pick<TableRenderBinding, 'onretry'> {
  const source = ctx.page.dataSources[table.data.main];
  if (source?.source.type === 'pagedJoin' && source.compute?.length) {
    return { onretry: (): void => ctx.stream()?.refreshQuery(table.data.main) };
  }
  if (!source?.compute?.some((op): op is UnionKeysOperator => op.op === 'unionKeys')) {
    return {};
  }
  return {
    onretry: (): void => {
      for (const id of conditionSourceIds(ctx.page, table.data.main)) {
        if (ctx.page.dataSources[id]?.source.type === 'query') {
          ctx.stream()?.refreshQuery(id);
        }
      }
    },
  };
}

export function tableFailureNotice(source: DataSource | undefined): string | undefined {
  if (source?.source.type === 'pagedJoin' && source.compute?.length) {
    return '比较期数据加载或计算失败，结果暂不可用。请重试。';
  }
  if (source?.compute?.some((op): op is UnionKeysOperator => op.op === 'unionKeys')) {
    return '关联数据加载或计算失败，结果暂不可用。请重试。';
  }
  return source?.source.type === 'pagedUnion' ? '多来源数据加载失败，请刷新重试。' : undefined;
}
