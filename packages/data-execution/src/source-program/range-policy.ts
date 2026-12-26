import { debugWarn } from '../debug-warnings';
import { isObjectDqeItem, queryLeaves, isPagedJoinQuery } from '@metriccanvas/page/internal';
import {
  canonicalizeJson,
  declaredPaginationLimit,
  type DataSnapshot,
  type DataSource,
  type EffectiveQuery,
  type TableQueryView,
  type Row,
  type EmbeddedInitialRows,
} from '@metriccanvas/page/internal';
import type { QueryRunner } from '../query-runner';
import type { QueryDiagnosticContext } from '../ports';
import { rawSnapshot } from '../snapshots';
import type { ExportSourceDetails } from './export-diagnostics';

export const EXPORT_MAX_ROWS = Infinity;
export const DEFAULT_EXPORT_BATCH_SIZE = 1000;
export const DEFAULT_COMPLETE_READ_MAX_ROWS = 10_000;
export const COMPLETE_READ_TIMEOUT_MS = 5 * 60_000;
export const EXPORT_PREPARATION_TIMEOUT_MS = 30 * 60_000;
export class SourceRangeError extends Error {
  constructor(
    public readonly code: 'EXPORT_ROW_LIMIT' | 'EXPORT_INCOMPLETE_DATA',
    message: string,
  ) {
    super(message);
  }
}
function isInitialViewCompatible(
  source: DataSource,
  initial: EmbeddedInitialRows,
  view?: TableQueryView,
): boolean {
  if (source.source.type === 'pagedJoin' || source.source.type === 'pagedUnion') {
    return (
      view != null && 'view' in initial && canonicalizeJson(initial.view) === canonicalizeJson(view)
    );
  }
  return view == null || !changedInitialView(view);
}

export function reusableInitialSnapshot(
  source: DataSource,
  view?: TableQueryView,
  windowed = false,
): DataSnapshot | undefined {
  if (source.source.type === 'inline') {
    return rawSnapshot(source.source.rows);
  }
  if (
    source.source.type === 'pagedJoin' &&
    source.source.records != null &&
    !isPagedJoinQuery(source.source)
  ) {
    return undefined;
  }
  const initial = source.source.initial;
  if (!initial) {
    return undefined;
  }
  if (!isInitialViewCompatible(source, initial, view)) {
    return undefined;
  }
  if (incompleteInitialWindow(source, initial, windowed, view)) {
    return undefined;
  }
  return rawSnapshot(initial.rows, initial.totalCount, initial.cellFallbacks);
}
interface RangeReadOptions {
  allowZeroTotal?: boolean;
  describeSource?: () => ExportSourceDetails;
}
export function checkOrdinaryRange(
  source: DataSource,
  snapshot: DataSnapshot,
  limit?: number,
  diagnostics?: QueryDiagnosticContext & { pagination?: NonNullable<EffectiveQuery['pagination']> },
  options?: RangeReadOptions,
): DataSnapshot {
  if (
    snapshot.status === 'error' ||
    snapshot.status === 'loading' ||
    source.source.type !== 'query'
  ) {
    return snapshot;
  }
  const count = snapshot.status === 'ready' ? snapshot.rows.length : 0;
  if (
    snapshot.totalCount !== undefined &&
    (!Number.isSafeInteger(snapshot.totalCount) || snapshot.totalCount < 0)
  ) {
    return {
      status: 'error',
      error: { code: 'DQE_ROW_CONTRACT_ERROR', message: '查询结果 totalCount 必须是非负安全整数' },
    };
  }
  if (limit !== undefined && count > limit) {
    return {
      status: 'error',
      error: {
        code: 'DQE_ROW_CONTRACT_ERROR',
        message: `查询返回 ${count} 行，超过请求上限 ${limit} 行`,
      },
    };
  }
  if (incompleteObjectSource(source, count, snapshot.totalCount, options?.allowZeroTotal)) {
    return {
      status: 'error',
      error: {
        code: 'DQE_ROW_CONTRACT_ERROR',
        message: 'object complete 结果与 totalCount 不一致',
      },
    };
  }
  if (
    diagnostics &&
    snapshot.totalCount !== undefined &&
    totalCountMismatch(count, snapshot.totalCount, diagnostics, source.source.resultScope)
  ) {
    debugWarn(
      '[MetricCanvas][TOTAL_COUNT_MISMATCH] 查询结果总数与返回行数不一致；继续使用已返回数据',
      {
        code: 'TOTAL_COUNT_MISMATCH',
        ...diagnostics,
        ...options?.describeSource?.(),
        completeness: 'unverified',
        rowCount: count,
        totalCount: snapshot.totalCount,
        resultScope: source.source.resultScope,
      },
    );
  }
  return snapshot;
}
/** A static limit without offset is a business selection unless a table owns its window. */
export function isBusinessSelection(source: DataSource, mutableWindow: boolean): boolean {
  if (
    source.source.type !== 'query' ||
    mutableWindow ||
    declaredPaginationLimit(source.source.query) === undefined
  ) {
    return false;
  }
  return queryLeaves(source.source.query).every((query): boolean => {
    const order = query.body.dsl_list[0].order;
    return (
      typeof order === 'object' && order !== null && !Array.isArray(order) && !('offset' in order)
    );
  });
}
export function correctedPageIndex(
  query: EffectiveQuery,
  snapshot: DataSnapshot,
): number | undefined {
  if (!query.pagination || snapshot.status === 'error' || snapshot.status === 'loading') {
    return undefined;
  }
  // A stale total must never replace a non-empty returned window with another page.
  if (snapshot.status === 'ready' && snapshot.rows.length > 0) {
    return undefined;
  }
  const total = snapshot.totalCount;
  if (total === undefined || (total === 0 && query.pagination.offset === 0)) {
    return undefined;
  }
  if (total > 0 && query.pagination.offset < total) {
    return undefined;
  }
  return Math.max(0, Math.ceil(total / query.pagination.limit) - 1);
}
interface CompleteQueryOptions {
  trustedComplete?: boolean;
  describeSource?: () => ExportSourceDetails;
  allowPartial?: boolean;
  allowZeroTotal?: boolean;
  strictComplete?: boolean;
  maxRows?: number;
  batchSize?: number;
}
function appendChunkRows(target: Row[], items: readonly Row[]): void {
  if (items.length <= 1000) {
    target.push(...items);
    return;
  }
  for (let offset = 0; offset < items.length; offset += 1000) {
    target.push(...items.slice(offset, offset + 1000));
  }
}

interface CompletePageFailureContext {
  strict: boolean;
  allowPartial?: boolean;
  rows: Row[];
  diagnostics: QueryDiagnosticContext;
  describeSource?: CompleteQueryOptions['describeSource'];
  expected?: number;
  offset: number;
  limit: number;
}

function handleFailedCompletePage(
  result: DataSnapshot,
  ctx: CompletePageFailureContext,
): DataSnapshot {
  if (ctx.strict || !ctx.allowPartial || !ctx.rows.length) {
    return result;
  }
  debugWarn(
    '[MetricCanvas][EXPORT_PARTIAL_DATA] 后续分页取数失败；导出已取得的数据，完整性未确认',
    {
      code: 'EXPORT_PARTIAL_DATA',
      ...ctx.diagnostics,
      ...ctx.describeSource?.(),
      accumulatedRowCount: ctx.rows.length,
      expectedTotalCount: ctx.expected,
      pagination: { offset: ctx.offset, limit: ctx.limit },
      completeness: 'unverified',
    },
  );
  return rawSnapshot(ctx.rows, ctx.rows.length);
}

interface ExcessRowsContext {
  allowZeroTotal?: boolean;
  strict: boolean;
  rows: Row[];
  expected?: number;
  pageRowCount: number;
  paged: boolean;
  offset: number;
  limit: number;
  diagnostics: QueryDiagnosticContext;
  describeSource?: CompleteQueryOptions['describeSource'];
}

function handleExcessCompleteRows(ctx: ExcessRowsContext): DataSnapshot {
  // Screen reads retain the contradictory total; strict full reads still fail.
  if (ctx.allowZeroTotal === true && ctx.expected === 0) {
    return rawSnapshot(ctx.rows, ctx.expected);
  }
  if (ctx.strict) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', 'object 完整结果行数超过 totalCount');
  }
  const sourceDetails = ctx.describeSource?.();
  const location = sourceDetails
    ? ` [数据源 ${sourceDetails.dataSourceId}；组件 ${
        sourceDetails.components
          .map(
            (component): string =>
              `${component.componentTitle ?? component.componentType} (${component.componentId})`,
          )
          .join('、') || '无组件引用'
      }]`
    : '';
  debugWarn(
    `[MetricCanvas][EXPORT_TOTAL_COUNT_MISMATCH]${location} 导出行数超出结果总数；继续导出已取得的数据，完整性未确认`,
    {
      code: 'EXPORT_TOTAL_COUNT_MISMATCH',
      pageId: ctx.diagnostics.pageId,
      pageRevisionId: ctx.diagnostics.pageRevisionId,
      dataSourceIds: ctx.diagnostics.dataSourceIds,
      ...sourceDetails,
      expectedTotalCount: ctx.expected,
      accumulatedRowCount: ctx.rows.length,
      pageRowCount: ctx.pageRowCount,
      pagination: ctx.paged ? { offset: ctx.offset, limit: ctx.limit } : undefined,
      completeness: 'unverified',
    },
  );
  // The reported total cannot guide further reads. Retain received rows without
  // truncating or guessing row identity, and stop before repeating more pages.
  return rawSnapshot(ctx.rows, ctx.rows.length);
}

export async function fetchComplete(
  query: EffectiveQuery,
  { runner, scope, signal }: { runner: QueryRunner; scope: string; signal?: AbortSignal },
  diagnostics: QueryDiagnosticContext,
  options: CompleteQueryOptions,
): Promise<DataSnapshot> {
  const { trustedComplete, describeSource, allowPartial, allowZeroTotal, strictComplete, maxRows } =
    options;
  const { frozen, initiallyPaged, limit } = exportReadWindow(query, options);
  const strict = strictComplete === true || isObjectDqeItem(query.body.dsl_list[0]);
  let paged = initiallyPaged;
  let offset = 0;
  let expected: number | undefined;
  const rows: Row[] = [];
  let completed: DataSnapshot | undefined;
  while (completed === undefined) {
    signal?.throwIfAborted();
    const result = await runner.run(
      { ...frozen, ...(paged ? { pagination: { offset, limit } } : {}) },
      diagnostics,
      scope,
      signal,
    );
    signal?.throwIfAborted();
    if (result.status === 'error' || result.status === 'loading') {
      return handleFailedCompletePage(result, {
        strict,
        allowPartial,
        rows,
        diagnostics,
        describeSource,
        expected,
        offset,
        limit,
      });
    }
    const chunk = result.status === 'ready' ? result.rows : [];
    assertExportTotal(result.totalCount, expected, maxRows);
    expected ??= result.totalCount;
    if (requiresPagedRead(paged, chunk.length, expected)) {
      paged = true;
      continue;
    }
    assertExportChunk(paged, chunk.length, limit, expected);
    assertCompleteRowLimit(rows.length + chunk.length, maxRows);
    appendChunkRows(rows, chunk);
    if (expected !== undefined && rows.length > expected) {
      return handleExcessCompleteRows({
        allowZeroTotal,
        strict,
        rows,
        expected,
        pageRowCount: chunk.length,
        paged,
        offset,
        limit,
        diagnostics,
        describeSource,
      });
    }
    assertExportCompleteness(paged, !!trustedComplete, expected);
    if (!paged || rows.length === expected) {
      completed = rawSnapshot(rows, rows.length);
      continue;
    }
    if (!chunk.length) {
      throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '导出分页提前结束');
    }
    offset = rows.length;
  }
  return completed;
}

function changedInitialView(view: TableQueryView): boolean {
  return !!(
    view.pageIndex !== 0 ||
    view.sort.length ||
    view.predicates.length ||
    view.search?.query.trim()
  );
}
function totalCountMismatch(
  count: number,
  total: number,
  diagnostics: QueryDiagnosticContext & { pagination?: NonNullable<EffectiveQuery['pagination']> },
  resultScope?: 'complete',
): boolean {
  return (
    (count > 0 && total < (diagnostics.pagination?.offset ?? 0) + count) ||
    (resultScope === 'complete' && total !== count)
  );
}
function exportReadWindow(
  query: EffectiveQuery,
  options: CompleteQueryOptions,
): { frozen: EffectiveQuery; initiallyPaged: boolean; limit: number } {
  const frozen = structuredClone(query);
  const declared =
    frozen.pagination?.limit ??
    declaredPaginationLimit({ language: frozen.language, body: frozen.body });
  const limit =
    options.batchSize ?? Math.min(declared ?? DEFAULT_EXPORT_BATCH_SIZE, DEFAULT_EXPORT_BATCH_SIZE);
  const initiallyPaged =
    declared !== undefined || (options.batchSize !== undefined && !options.trustedComplete);
  return { frozen, initiallyPaged, limit };
}
function assertExportTotal(total?: number, expected?: number, maxRows?: number): void {
  if (total !== undefined && (!Number.isSafeInteger(total) || total < 0)) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '导出结果总数不合法');
  }
  if (total !== undefined) {
    assertCompleteRowLimit(total, maxRows);
  }
  if (expected !== undefined && total !== expected) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '导出分页期间结果总数发生变化');
  }
}
function requiresPagedRead(paged: boolean, count: number, expected?: number): boolean {
  return !paged && expected !== undefined && expected > count;
}
function assertExportChunk(paged: boolean, count: number, limit: number, expected?: number): void {
  if (paged && expected === undefined) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '完整导出分页需要 totalCount');
  }
  if (paged && count > limit) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '导出分页返回行数超出请求范围');
  }
}
export function assertCompleteRowLimit(
  count: number,
  maxRows = DEFAULT_COMPLETE_READ_MAX_ROWS,
): void {
  if (count > maxRows) {
    throw new SourceRangeError('EXPORT_ROW_LIMIT', `完整读取超过 ${maxRows} 行`);
  }
}
function assertExportCompleteness(paged: boolean, trusted: boolean, expected?: number): void {
  if (!paged && expected === undefined && !trusted) {
    throw new SourceRangeError(
      'EXPORT_INCOMPLETE_DATA',
      '完整导出需要 totalCount 或显式完整结果契约',
    );
  }
}

function incompleteObjectSource(
  source: DataSource,
  count: number,
  total?: number,
  allowZeroTotal?: boolean,
): boolean {
  if (allowZeroTotal === true && total === 0 && count > 0) {
    return false;
  }
  return (
    source.source.type === 'query' &&
    source.source.resultScope === 'complete' &&
    total !== undefined &&
    count !== total &&
    queryLeaves(source.source.query).some((query): boolean =>
      isObjectDqeItem(query.body.dsl_list[0]),
    )
  );
}

const reportedInitialWarnings = new WeakSet<object>();
export function reportInitialWarnings(
  source: DataSource,
  diagnostics: QueryDiagnosticContext,
): void {
  if (source.source.type !== 'query') {
    return;
  }
  const initial = source.source.initial;
  if (!initial?.warnings?.length || reportedInitialWarnings.has(initial)) {
    return;
  }
  reportedInitialWarnings.add(initial);
  debugWarn('[MetricCanvas][QUERY_VALUE_FALLBACK] 初始查询标量异常；保留可用数据', {
    ...diagnostics,
    warnings: initial.warnings,
  });
}

export function reportInitialSnapshotWarnings(
  source: DataSource,
  diagnostics: QueryDiagnosticContext,
  snapshot?: DataSnapshot,
): void {
  if (source.source.type !== 'query' || snapshot?.status !== 'ready') {
    return;
  }
  if (snapshot.rows[0] === source.source.initial?.rows[0]) {
    reportInitialWarnings(source, diagnostics);
  }
}

function incompleteInitialWindow(
  source: DataSource,
  initial: EmbeddedInitialRows,
  windowed: boolean,
  view?: TableQueryView,
): boolean {
  const combined = source.source.type === 'pagedJoin' || source.source.type === 'pagedUnion';
  return !!(
    (windowed || combined) &&
    view &&
    initial.totalCount !== undefined &&
    initial.rows.length !== Math.min(view.pageSize, initial.totalCount)
  );
}
