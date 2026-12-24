import { readInspectedColumn } from '../../../runtime/src/internal';
import type { ColumnCandidatesPage } from '@metriccanvas/data-execution';
import {
  type ColumnCandidatesRead,
  defaultSourceView,
  defaultTableView,
} from '@metriccanvas/data-execution/runtime';
import {
  canonicalizeJson,
  conditionSourceIds,
  type DataSnapshot,
  dataSourceRowFilter,
  hasHeaderDefaults,
  type Row,
  sourceFilterIds,
  type TableComponent,
} from '@metriccanvas/page/internal';
import {
  createColumnCandidatesSession,
  createHierarchySelectionSession,
  type HierarchySelection,
  hierarchyRows,
} from '../../../runtime/src/internal';
import type { FilterValue } from '../../../runtime/src';
import type { TableRenderBinding } from '../component-dispatch/component-render';
import {
  candidateViewForTable,
  isRemoteTable,
  localTableSession,
  pausedTableFields,
  preloadTableFields,
  tableColumns,
  tableConditionContext,
  type TableControllerContext,
} from './controller-context';

function valueSetsCacheKey(ctx: TableControllerContext, sourceId: string): unknown {
  const rules = dataSourceRowFilter(ctx.page.dataSources[sourceId]);
  if (!rules) {
    return null;
  }
  const sets = ctx.valueSets?.();
  if (!sets) {
    return null;
  }
  return rules.map((rule): Array<string | null> | Array<string | ReadonlyArray<string | number>> => {
    const entry = Object.hasOwn(sets, rule.in) ? sets[rule.in] : undefined;
    if (entry === undefined) {
      return [rule.in, null];
    }
    return [rule.in, typeof entry === 'function' ? 'fn' : entry];
  });
}

type CandidateCondition =
  | Exclude<FilterValue, { type: 'timeRange' }>
  | { type: 'timeRange'; from: string; to: string };

export function buildColumnCandidateKey(
  ctx: TableControllerContext,
  table: TableComponent,
  field: string,
): string {
  const current = candidateViewForTable(ctx, table, field);
  const ids = conditionSourceIds(ctx.page, table.data.main);
  const raw = ctx.stream()?.captureRawSnapshots();
  const filterIds = new Set(
    [...ids].flatMap((id): string[] => {
      const source = ctx.page.dataSources[id];
      const computeFilters = (source?.compute ?? []).flatMap((op): string[] => {
        if (op.op === 'selectField') {
          return [op.filter];
        }
        if (op.op === 'timeFill' && 'filter' in op.range) {
          return [op.range.filter];
        }
        return [];
      });
      return [...sourceFilterIds(source), ...computeFilters];
    }),
  );
  const inputs = [...ctx.conditions()]
    .filter(([id, value]): boolean => filterIds.has(id) || value.type === 'search')
    .map(([id, value]): Array<string | CandidateCondition> => [
      id,
      value.type === 'timeRange' ? { type: value.type, from: value.from, to: value.to } : value,
    ]);
  return canonicalizeJson({
    context: ctx.candidateContext(),
    conditions: inputs,
    predicates: current.predicates.filter((predicate): boolean => predicate.field !== field),
    search: current.search,
    dependencies: [...ids]
      .filter((id): boolean => id !== table.data.main)
      .map((id): Array<string | DataSnapshot | null> => [id, raw?.get(id) ?? null]),
    valueSets: valueSetsCacheKey(ctx, table.data.main),
  });
}

interface ColumnCandidateWindow {
  field: string;
  search: string;
  offset: number;
  signal: AbortSignal;
  preload?: boolean;
  onProgress: ColumnCandidatesRead['onProgress'];
}

async function readColumnCandidates(
  ctx: TableControllerContext,
  table: TableComponent,
  window: ColumnCandidateWindow,
): Promise<ColumnCandidatesPage> {
  const { field, search, offset, signal, preload, onProgress } = window;
  if (pausedTableFields(ctx, table).includes(field)) {
    return { kind: 'unavailable' as const };
  }
  const current = ctx.stream();
  const program = current?.getSourceProgram();
  if (!current || !program) {
    return { kind: 'unavailable' as const };
  }
  return readInspectedColumn(program, {
    ...ctx.candidateContext(),
    valueSets: ctx.valueSets?.(),
    sourceId: table.data.main,
    field,
    conditions: ctx.conditions(),
    view: candidateViewForTable(ctx, table, field),
    views: current.captureViews(),
    seeds: current.captureRawSnapshots(),
    candidateSearch: search,
    offset,
    pageSize: 50,
    currentYear: current.captureComputeYear(),
    signal,
    preload,
    onProgress,
  });
}

type ColumnCandidateReaderArgs = Parameters<Parameters<typeof createColumnCandidatesSession>[0]>;

export function columnCandidateSession(
  ctx: TableControllerContext,
  table: TableComponent,
): ReturnType<typeof createColumnCandidatesSession> {
  let session = ctx.candidates.get(table.id);
  if (!session) {
    session = createColumnCandidatesSession(
      (...args: ColumnCandidateReaderArgs): Promise<ColumnCandidatesPage> => {
        const [field, search, offset, signal, preload, onProgress] = args;
        return readColumnCandidates(ctx, table, {
          field,
          search,
          offset,
          signal,
          preload,
          onProgress,
        });
      },
      (field): string => buildColumnCandidateKey(ctx, table, field),
      ctx.changed,
      { fields: (): string[] => preloadTableFields(ctx, table) },
    );
    ctx.candidates.set(table.id, session);
  }
  return session;
}

function isCandidateFieldAllowed(
  ctx: TableControllerContext,
  table: TableComponent,
  field: string,
): boolean {
  const model = tableColumns(ctx, table);
  return !model.enabled || model.fields.has(field);
}

type CandidateBinding = Required<
  Pick<
    TableRenderBinding,
    | 'columnCandidates'
    | 'oncandidatepreloadvisible'
    | 'oncandidateopen'
    | 'oncandidatesearch'
    | 'oncandidatemore'
    | 'oncandidateretry'
  >
>;

export function buildCandidateBinding(
  ctx: TableControllerContext,
  table: TableComponent,
): CandidateBinding {
  const session = columnCandidateSession(ctx, table);
  return {
    columnCandidates: session.snapshots(),
    oncandidatepreloadvisible: session.preloadVisible,
    oncandidateopen: (field: string, open: boolean): void =>
      open && isCandidateFieldAllowed(ctx, table, field)
        ? session.open(field)
        : session.close(field),
    oncandidatesearch: (field: string, query: string): void => {
      if (isCandidateFieldAllowed(ctx, table, field)) {
        session.search(field, query);
      }
    },
    oncandidatemore: (field: string): void => {
      if (isCandidateFieldAllowed(ctx, table, field)) {
        session.more(field);
      }
    },
    oncandidateretry: (field: string): void => {
      if (isCandidateFieldAllowed(ctx, table, field)) {
        session.retry(field);
      }
    },
  };
}

export function syncAllCandidates(ctx: TableControllerContext): void {
  for (const session of ctx.candidates.values()) {
    session.sync();
  }
}

export function syncTableHierarchy(ctx: TableControllerContext, table: TableComponent): void {
  if (!table.props.rowExpansion?.selection || !ctx.hierarchyContext) {
    return;
  }
  let session = ctx.hierarchies.get(table.id);
  if (!session) {
    session = createHierarchySelectionSession(
      ctx.page,
      table,
      ctx.hierarchyContext().gateway,
      ctx.changed,
    );
    ctx.hierarchies.set(table.id, session);
  }
  session.sync(ctx.hierarchyContext());
}

export function readTableHierarchy(
  ctx: TableControllerContext,
  table: TableComponent,
): HierarchySelection | undefined {
  return ctx.hierarchies.get(table.id)?.snapshot();
}

export function resolveHierarchySnapshot(
  ctx: TableControllerContext,
  table: TableComponent,
  snapshot: DataSnapshot,
): DataSnapshot {
  const selection = readTableHierarchy(ctx, table);
  if (!selection) {
    return snapshot;
  }
  if (selection.status === 'pending') {
    return { status: 'loading' as const };
  }
  if (selection.status === 'ambiguous' || selection.status === 'error') {
    return {
      status: 'error' as const,
      error: {
        code: 'DQE_QUERY_REJECTED' as const,
        message: selection.message ?? '父级定位未完成',
      },
    };
  }
  if (snapshot.status === 'ready') {
    try {
      // Screen reads retain zero-total rows; complete exports verify them separately.
      if (
        snapshot.totalCount !== undefined &&
        snapshot.totalCount !== 0 &&
        snapshot.totalCount !== snapshot.rows.length
      ) {
        throw new Error('父汇总结果不完整');
      }
      hierarchyRows(table, snapshot.rows, selection);
    } catch (cause) {
      return {
        status: 'error' as const,
        error: {
          code: 'DQE_QUERY_REJECTED' as const,
          message: cause instanceof Error ? cause.message : '父级匹配失败',
        },
      };
    }
  }
  return snapshot;
}

export function resolveHierarchyRows(
  ctx: TableControllerContext,
  table: TableComponent,
  rows: readonly Row[],
): Row[] {
  const selection = readTableHierarchy(ctx, table);
  return selection ? hierarchyRows(table, rows, selection) : [...rows];
}

export function resetHierarchyDefault(ctx: TableControllerContext, table: TableComponent): void {
  ctx.sortTouched.delete(table.id);
  if (!hasHeaderDefaults(table.props.columns)) {
    localTableSession(ctx, table).resetDefault();
    return;
  }
  const size =
    table.props.pagination?.mode === 'local' ? table.props.pagination.pageSize : undefined;
  const baseline = defaultTableView(
    ctx.page,
    table,
    tableConditionContext(ctx),
    defaultSourceView(ctx.page, table.data.main, size),
  );
  if (isRemoteTable(ctx, table)) {
    ctx.stream()?.resetQueryDefault?.(table.data.main, baseline);
  } else {
    localTableSession(ctx, table).resetDefault(baseline);
  }
}
