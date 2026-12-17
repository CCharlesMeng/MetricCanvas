import {
  canonicalizeJson,
  type DataSnapshot,
  type DataSource,
  declaredPaginationLimit,
  type EffectiveQuery,
  hasPeriodComparison,
  isBoundedResultSource,
  isObjectDqeItem,
  type QueryDataSource,
  queryResultDependencies,
  requiresQueryContext,
  selectQuerySource,
  type TableQueryView,
  tableHeaders,
} from '@metriccanvas/page/internal';
import type { QueryDiagnosticContext } from '../../ports';
import { bindQueryResultValues, composeEffectiveQuery } from '../../query/effective-query';
import { preservedQueryError } from '../../query/query-error';
import { projectCapturedQuery } from '../../query/query-projection';
import { resolveQueryResultInputs } from '../../query/query-result-inputs';
import { queryRowsFromPageRows } from '../../query/query-rows';
import { rawSnapshot } from '../../snapshots';
import { describeExportSource } from '../export-diagnostics';
import { applyPinnedQueryOverrides, pinnedPlanHasFilters } from '../pinned-views';
import {
  checkOrdinaryRange,
  correctedPageIndex,
  DEFAULT_EXPORT_BATCH_SIZE,
  fetchComplete,
  isBusinessSelection,
} from '../range-policy';
import { runWithOptionalScreenTimeout } from './read-policy';
import { mainTableSearch, selectSearchRows } from '../slot-search';
import { readSearchExportSlot } from '../slot-search-read';
import { automaticQueryPageSize } from '../table-pagination';
import type { ReadContext } from '../types';

function readyQueryInputs(
  ctx: ReadContext,
  source: QueryDataSource,
): Exclude<ReturnType<typeof resolveQueryResultInputs>, { status: 'waiting' }> {
  const inputLimits = new Map(ctx.limits);
  if (ctx.request.purpose === 'complete') {
    for (const id of queryResultDependencies(source)) {
      const snapshot = ctx.raw.get(id);
      if (snapshot?.status === 'ready' && snapshot.totalCount === snapshot.rows.length) {
        inputLimits.set(id, snapshot.rows.length);
      }
    }
  }
  const input = resolveQueryResultInputs(source, ctx.raw, ctx.sources, inputLimits);
  if (input.status === 'waiting') {
    throw new Error('页面查询依赖未就绪');
  }
  return input;
}

function objectCompleteSource(source: DataSource, query: EffectiveQuery): boolean {
  return (
    source.source.type === 'query' &&
    source.source.resultScope === 'complete' &&
    (isObjectDqeItem(query.body.dsl_list[0]) || hasPeriodComparison(source.source.query))
  );
}

function preserveBusinessWindow(ctx: ReadContext, id: string, source: DataSource): boolean {
  const { compiled, cascaded, page } = ctx.state;
  const windowed = compiled.limits.has(id) || compiled.automatic.has(id);
  if (isBusinessSelection(source, windowed)) {
    return true;
  }
  if (!cascaded.has(id)) {
    return false;
  }
  return !ctx.request.completeSources?.includes(id) || isBoundedResultSource(page.dataSources, id);
}

function requiresCompleteRead(
  ctx: ReadContext,
  preserveWindow: boolean,
  source: DataSource,
  query: EffectiveQuery,
): boolean {
  return (
    (ctx.request.purpose === 'complete' && !preserveWindow) || objectCompleteSource(source, query)
  );
}

function buildFreshQuery(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
  includePagination: boolean,
): EffectiveQuery {
  const pagination =
    includePagination && ctx.limits.has(id) ? { pagination: { limit: view.pageSize } } : {};
  return applyPinnedQueryOverrides(
    composeEffectiveQuery(
      {
        displayInputs: ctx.frozenInputs,
        filterRevision: ctx.frozenRevision,
        now: ctx.request.now,
        page: ctx.state.page,
        filters: ctx.state.page.filters,
        dataSource: source,
        ...pagination,
      },
      ctx.request.conditions,
      view.pageIndex,
      view.sort,
      tableHeaders(view.predicates),
      mainTableSearch(view.search),
    ),
    ctx.pinnedPlans.get(id),
  );
}

function preparedQuery(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
  values: EffectiveQuery['filterValues'],
): EffectiveQuery {
  const { page, native } = ctx.state;
  const captured = projectCapturedQuery(
    source,
    native.captured(id, ctx.request.conditions, ctx.request.queries?.get(id)),
  );
  const needsContext = requiresQueryContext(source.source.query, page.filters);
  if (captured != null && needsContext) {
    const expected = buildFreshQuery(ctx, id, source, view, false);
    if (canonicalizeJson(captured.body) !== canonicalizeJson(expected.body)) {
      throw Object.assign(new Error('捕获查询与已应用查询模式不匹配'), {
        code: 'DQE_QUERY_REJECTED',
      });
    }
  }
  const protectedConditions =
    needsContext ||
    ctx.pinnedPlans.has(id) ||
    ctx.state.overridesSource(id, ctx.request.conditions);
  let query: EffectiveQuery;
  if (!captured) {
    query = buildFreshQuery(ctx, id, source, view, true);
  } else if (protectedConditions) {
    // Captured views may be reused; their old predicates cannot authorize a different range.
    const fresh = buildFreshQuery(ctx, id, source, view, true);
    query = {
      ...structuredClone(captured),
      body: fresh.body,
      filterValues: fresh.filterValues,
      bindingValues: fresh.bindingValues,
      tableFilters: fresh.tableFilters,
      fieldMappings: fresh.fieldMappings,
      periodAggregation: fresh.periodAggregation,
    };
    if (fresh.search) {
      query.search = fresh.search;
    } else {
      delete query.search;
    }
  } else {
    query = structuredClone(captured);
  }
  bindQueryResultValues(query, values);
  ctx.queries.set(id, query);
  return query;
}

function completeQuerySnapshot(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  query: EffectiveQuery,
  diagnostics: QueryDiagnosticContext,
): Promise<DataSnapshot> {
  const comparison = hasPeriodComparison(source.source.query);
  return runWithOptionalScreenTimeout(
    ctx,
    comparison && ctx.request.purpose !== 'complete',
    (signal): Promise<DataSnapshot> =>
      fetchComplete(query, { runner: ctx.execution, scope: ctx.scope, signal }, diagnostics, {
        trustedComplete: source.source.resultScope === 'complete',
        describeSource: (): ReturnType<typeof describeExportSource> =>
          describeExportSource(ctx.state.page, id),
        allowPartial: !comparison && ctx.request.allowPartial,
        allowZeroTotal: !comparison && ctx.request.purpose !== 'complete',
        strictComplete: ctx.request.strictComplete,
        maxRows: ctx.request.completeReadMaxRows,
        batchSize: ctx.request.ordinaryQueryBatchSize,
      }),
  );
}

interface ConsistentInitialInput {
  count: number;
  total?: number;
  windowed: boolean;
  pageSize: number;
  strict: boolean;
}

/** Never freeze provisional zero-total rows as a trusted complete initial. */
function captureConsistentInitial({
  count,
  total,
  windowed,
  pageSize,
  strict,
}: ConsistentInitialInput): boolean {
  if (strict && total === 0 && count > 0) {
    return false;
  }
  return !windowed || (total !== undefined && count === Math.min(pageSize, total));
}

function defaultQueryView(ctx: ReadContext, id: string, view: TableQueryView): boolean {
  const { compiled } = ctx.state;
  const activeSource = ctx.sources.get(id);
  const compiledSource = compiled.sources.get(id);
  if (
    !activeSource ||
    !compiledSource ||
    Object.keys(activeSource.fields).length !== Object.keys(compiledSource.fields).length
  ) {
    return false;
  }
  return (
    !pinnedPlanHasFilters(ctx.pinnedPlans.get(id)) &&
    ctx.state.defaultConditions(id, ctx.request.conditions, false) &&
    view.pageIndex === 0 &&
    !view.sort.length &&
    !view.predicates.length &&
    !view.search?.query.trim() &&
    (!compiled.limits.has(id) || view.pageSize === compiled.limits.get(id))
  );
}

function captureOrdinaryInitial(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
  snapshot: DataSnapshot,
): DataSnapshot {
  if (snapshot.status !== 'ready' && snapshot.status !== 'empty') {
    return snapshot;
  }
  if (
    source.source.query.queryModes != null ||
    source.source.query.periodAggregation != null
  ) {
    return snapshot;
  }
  try {
    const rows = queryRowsFromPageRows(
      snapshot.status === 'ready' ? snapshot.rows : [],
      source.fields,
    );
    // Keep inconsistent live rows visible without persisting an invalid first-page initial.
    const validInitialWindow = captureConsistentInitial({
      count: rows.length,
      total: snapshot.totalCount,
      windowed: ctx.state.compiled.limits.has(id),
      pageSize: view.pageSize,
      strict: isObjectDqeItem(source.source.query.body?.dsl_list[0]),
    });
    if (validInitialWindow && defaultQueryView(ctx, id, view)) {
      ctx.initials.set(id, {
        capturedAt: new Date().toISOString(),
        rows,
        ...(snapshot.totalCount === undefined ? {} : { totalCount: snapshot.totalCount }),
      });
    }
    return snapshot;
  } catch (cause) {
    return { status: 'error', error: preservedQueryError(cause) };
  }
}

function finishQueryRead(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
  snapshot: DataSnapshot,
): void {
  const { compiled } = ctx.state;
  // Embedded initials cannot identify a query branch or its raw response mapping.
  const finalized = captureOrdinaryInitial(ctx, id, source, view, snapshot);
  ctx.raw.set(id, finalized);
  const autoSize =
    compiled.automatic.has(id) && !compiled.limits.has(id)
      ? automaticQueryPageSize(source, finalized)
      : undefined;
  if (autoSize !== undefined) {
    compiled.limits.set(id, autoSize);
    ctx.corrections.set(id, { ...view, pageSize: autoSize });
  }
}

async function executeBoundExport(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
): Promise<boolean> {
  const bindings = selectQuerySource(source, ctx.request.conditions).source.query.resultBindings;
  if (bindings?.length !== 1) {
    return false;
  }
  const upstream = ctx.raw.get(bindings[0].source);
  if (upstream?.status !== 'ready') {
    return false;
  }
  const rows = await readSearchExportSlot(
    {
      page: ctx.state.page,
      sourceId: bindings[0].source,
      conditions: ctx.request.conditions,
      runner: ctx.execution,
      completeReadMaxRows: ctx.request.completeReadMaxRows,
      ordinaryQueryBatchSize: ctx.request.ordinaryQueryBatchSize,
      scope: `${ctx.scope}:export-slot:${id}`,
      signal: ctx.request.signal,
      now: ctx.request.now,
      displayInputs: ctx.frozenInputs,
      filterRevision: ctx.frozenRevision,
    },
    id,
    upstream.rows,
  );
  if (!rows) {
    return false;
  }
  ctx.raw.set(id, rawSnapshot(rows, rows.length));
  return true;
}

async function executeSlotSearch(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
  values: EffectiveQuery['filterValues'],
): Promise<boolean> {
  if (!view.search?.data || view.search.data === 'main' || !view.search.query.trim()) {
    return false;
  }
  const query = composeEffectiveQuery(
    {
      page: ctx.state.page,
      filters: ctx.state.page.filters,
      dataSource: source,
      now: ctx.request.now,
      displayInputs: ctx.frozenInputs,
      filterRevision: ctx.frozenRevision,
    },
    ctx.request.conditions,
    0,
    [],
    {},
  );
  bindQueryResultValues(query, values);
  const input = {
    page: ctx.state.page,
    sourceId: id,
    query,
    view,
    completeReadMaxRows: ctx.request.completeReadMaxRows,
    ordinaryQueryBatchSize:
      ctx.request.purpose === 'complete'
        ? (ctx.request.ordinaryQueryBatchSize ?? DEFAULT_EXPORT_BATCH_SIZE)
        : ctx.request.ordinaryQueryBatchSize,
    conditions: ctx.request.conditions,
    runner: ctx.execution,
    scope: ctx.scope,
    signal: ctx.request.signal,
    now: ctx.request.now,
    displayInputs: ctx.frozenInputs,
    filterRevision: ctx.frozenRevision,
  };
  const data = await ctx.state.slotSearch.read(input);
  if (!data) {
    return false;
  }
  const result = selectSearchRows(input, data, ctx.request.purpose === 'complete');
  ctx.request.signal.throwIfAborted();
  for (const [sourceId, snapshot] of result.snapshots) {
    ctx.raw.set(sourceId, snapshot);
  }
  if (result.pageIndex !== view.pageIndex) {
    ctx.corrections.set(id, { ...view, pageIndex: result.pageIndex });
  }
  ctx.queries.set(id, query);
  return true;
}

async function runSingleOrdinaryQuery(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
  values: EffectiveQuery['filterValues'],
): Promise<{ snapshot: DataSnapshot; resultLimit?: number }> {
  let resultLimit = ctx.limits.get(id) ?? declaredPaginationLimit(source.source.query);
  let query = preparedQuery(ctx, id, source, view, values);
  const diagnostics = {
    ...ctx.state.config.diagnostics,
    pageId: ctx.state.page.id,
    dataSourceIds: [id],
  };
  const preserveWindow = preserveBusinessWindow(ctx, id, source);
  if (requiresCompleteRead(ctx, preserveWindow, source, query)) {
    resultLimit = undefined;
    const completeSnapshot = await completeQuerySnapshot(ctx, id, source, query, diagnostics);
    return { snapshot: completeSnapshot, resultLimit };
  }
  let snapshot = await ctx.execution.run(query, diagnostics, ctx.scope, ctx.request.signal);
  const corrected = correctedPageIndex(query, snapshot);
  if (corrected !== undefined && ctx.request.purpose !== 'complete') {
    ctx.corrections.set(id, { ...view, pageIndex: corrected });
    query = { ...query, pagination: { offset: corrected * view.pageSize, limit: view.pageSize } };
    ctx.queries.set(id, query);
    snapshot = await ctx.execution.run(query, diagnostics, ctx.scope, ctx.request.signal);
  }
  return { snapshot, resultLimit };
}

export async function executeOrdinary(
  ctx: ReadContext,
  id: string,
  source: QueryDataSource,
  view: TableQueryView,
): Promise<void> {
  if (
    ctx.request.purpose === 'complete' &&
    queryResultDependencies(source).length > 0 &&
    (await executeBoundExport(ctx, id, source))
  ) {
    return;
  }
  const input = readyQueryInputs(ctx, source);
  let snapshot: DataSnapshot;
  let resultLimit = ctx.limits.get(id) ?? declaredPaginationLimit(source.source.query);
  if (input.status === 'terminal') {
    snapshot = input.snapshot;
  } else {
    if (view.search?.data && (await executeSlotSearch(ctx, id, source, view, input.values))) {
      return;
    }
    const outcome = await runSingleOrdinaryQuery(ctx, id, source, view, input.values);
    snapshot = outcome.snapshot;
    resultLimit = outcome.resultLimit;
  }
  ctx.request.signal.throwIfAborted();
  snapshot = checkOrdinaryRange(
    source,
    snapshot,
    resultLimit,
    {
      ...ctx.state.config.diagnostics,
      pageId: ctx.state.page.id,
      dataSourceIds: [id],
      pagination: ctx.queries.get(id)?.pagination,
    },
    {
      allowZeroTotal: ctx.request.purpose !== 'complete',
      describeSource: (): ReturnType<typeof describeExportSource> =>
        describeExportSource(ctx.state.page, id),
    },
  );
  finishQueryRead(ctx, id, source, view, snapshot);
}
