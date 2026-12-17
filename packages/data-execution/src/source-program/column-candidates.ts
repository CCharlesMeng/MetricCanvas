import { unionCandidates } from '../paged-union/candidates';
import { type DataSource, type Row, isPagedJoinQuery } from '@metriccanvas/page/internal';
import { queryJoinCandidates } from '../paged-join/candidates';
import { candidateQueryRunner } from './candidate-priority';
import { createCandidateValidator } from '../candidates/candidate-validation';
import {
  selectQuerySource,
  canonicalizeJson,
  type DisplayInputsSnapshot,
} from '@metriccanvas/page/internal';
import type { RuntimeDataGateway } from '../ports';
import { compilePagedJoin } from '../paged-join/plan';
import { executePagedJoin } from '../paged-join/execute';
import {
  hasQueryFieldMapping,
  tableHeaders,
  type Page,
  type TableQueryView,
  type DataSnapshot,
  type EffectiveQuery,
  type QueryDataSource,
  type PagedJoinDataSource,
} from '@metriccanvas/page/internal';
import type { ColumnCandidateProgress, ColumnCandidatesPage } from '../ports';
import type { FilterValues } from '../query/filter-values';
import type { QueryRunner } from '../query-runner';
import type { SourceRead, SourceUpdate } from './session';
import { candidateView, localColumnCandidates } from '../candidates/column-candidates';
import { composeEffectiveQuery, bindQueryResultValues } from '../query/effective-query';
import { resolveQueryResultInputs } from '../query/query-result-inputs';
import { mainTableSearch, type TableSlotSearchReader } from './slot-search';
import { cloneValueSets, filterDataSourceRows, type ValueSets } from '../value-sets';

function appliedInputSources(
  page: Page,
  source: QueryDataSource,
  conditions: FilterValues,
): Map<string, DataSource> {
  const sources = new Map(Object.entries(page.dataSources));
  for (const binding of source.source.query.resultBindings ?? []) {
    const upstream = sources.get(binding.source);
    if (upstream?.source.type === 'query') {
      sources.set(binding.source, selectQuerySource(upstream as QueryDataSource, conditions));
    }
  }
  return sources;
}

export interface ColumnCandidatesRead {
  /** Idle speculative work; ordinary reads and explicit menu requests take precedence. */
  preload?: boolean;
  onProgress?: ColumnCandidateProgress;
  displayInputs?: DisplayInputsSnapshot;
  filterRevision?: number;
  now?: Date;
  valueSets?: ValueSets;
  sourceId: string;
  field: string;
  conditions: FilterValues;
  view: TableQueryView;
  views?: ReadonlyMap<string, TableQueryView>;
  seeds?: ReadonlyMap<string, DataSnapshot>;
  candidateSearch?: string;
  offset?: number;
  pageSize?: number;
  currentYear?: number;
  signal?: AbortSignal;
}
type Read = (request: SourceRead) => AsyncGenerator<SourceUpdate>;
interface CandidateContext {
  gateway: RuntimeDataGateway;
  slotSearch?: TableSlotSearchReader;
  displayInputs?: () => DisplayInputsSnapshot | undefined;
  filterRevision?: () => number;
  now?: Date;
  clock?: () => Date;
}

function freezeCandidateRequest(
  input: ColumnCandidatesRead,
  context: CandidateContext,
): ColumnCandidatesRead {
  const cloned = structuredClone({
    ...input,
    signal: undefined,
    onProgress: undefined,
    valueSets: undefined,
    now: input.now ?? context.now ?? context.clock?.() ?? new Date(),
    displayInputs: input.displayInputs ?? context.displayInputs?.(),
    filterRevision: input.filterRevision ?? context.filterRevision?.(),
  });
  return { ...cloned, ...(input.valueSets ? { valueSets: cloneValueSets(input.valueSets) } : {}) };
}
function candidateSource(page: Page, request: ColumnCandidatesRead): DataSource | undefined {
  const offset = request.offset ?? 0;
  const limit = request.pageSize ?? 50;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('候选分页范围不合法');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error('候选分页范围不合法');
  }
  const source = page.dataSources[request.sourceId];
  const field = source?.fields[request.field];
  if (!source || !field) {
    return undefined;
  }
  if (field.role !== 'dimension' || !['string', 'number', 'date', 'datetime'].includes(field.type)) {
    return undefined;
  }
  return source;
}
function pageSearchRows(
  rows: readonly import('@metriccanvas/page/internal').Row[],
  conditions: FilterValues,
  fields: Page['dataSources'][string]['fields'],
): Row[] {
  const terms = [...conditions.values()]
    .filter((value): value is Extract<typeof value, { type: 'search' }> => value.type === 'search')
    .map((value): string => value.query.trim().toLowerCase())
    .filter(Boolean);
  const textFields = Object.entries(fields)
    .filter(([, field]): boolean => field.type === 'string')
    .map(([id]): string => id);
  return rows.filter((row): boolean =>
    terms.every((term): boolean =>
      textFields.some((id): boolean =>
        String(row[id] ?? '')
          .toLowerCase()
          .includes(term),
      ),
    ),
  );
}
/** Complete local results and verified remote DISTINCT share one source-owned read interface. */
export function createColumnCandidatesReader(
  page: Page,
  runner: QueryRunner,
  read: Read,
  limits: ReadonlyMap<string, number>,
  context: CandidateContext,
): (input: ColumnCandidatesRead) => Promise<ColumnCandidatesPage> {
  return async (input): Promise<ColumnCandidatesPage> => {
    const request = freezeCandidateRequest(input, context);
    const signal = input.signal;
    request.onProgress = input.onProgress;
    const execution = candidateQueryRunner(runner, request.preload);
    signal?.throwIfAborted();
    const source = candidateSource(page, request);
    if (!source) {
      return { kind: 'unavailable' };
    }
    const validation = createCandidateValidator(page, context.gateway, {
      now: request.now,
      displayInputs: (): DisplayInputsSnapshot | undefined => request.displayInputs,
      filterRevision: (): number => request.filterRevision ?? 0,
    });
    if (validation.requires(request.sourceId)) {
      await validation.verify(
        request.sourceId,
        request.conditions,
        signal ?? new AbortController().signal,
      );
    }
    signal?.throwIfAborted();
    const scope = request.displayInputs
      ? `context:${canonicalizeJson([request.displayInputs, request.filterRevision ?? null])}`
      : 'session';
    const view = candidateView(request.view, request.field);
    const views = new Map(request.views);
    views.set(request.sourceId, view);
    if (source.source.type === 'query' && source.source.resultScope !== 'complete') {
      return ordinaryCandidates(
        page,
        source as QueryDataSource,
        { request, view },
        limits,
        { runner: execution, scope, signal, slotSearch: context.slotSearch },
      );
    }
    if (source.source.type === 'pagedUnion') {
      return unionCandidates(page, request, execution, scope, signal);
    }
    if (source.source.type === 'pagedJoin') {
      return isPagedJoinQuery(source.source)
        ? queryJoinCandidates(page, source as PagedJoinDataSource, request, {
            runner: execution,
            scope,
            signal,
          })
        : joinedCandidates(page, { request, view }, { runner: execution, scope, signal });
    }
    return localCandidates(page, { request, view }, views, read, signal);
  };
}

interface CandidateExecution {
  runner: QueryRunner;
  scope: string;
  signal?: AbortSignal;
  slotSearch?: TableSlotSearchReader;
}

interface CandidateView {
  request: ColumnCandidatesRead;
  view: TableQueryView;
}

async function joinedCandidates(
  page: Page,
  { request, view }: CandidateView,
  { runner, scope, signal }: CandidateExecution,
): Promise<ColumnCandidatesPage> {
  const plan = compilePagedJoin(page, request.sourceId, request.conditions, view, {
    now: request.now,
    context: {
      displayInputs: request.displayInputs,
      filterRevision: request.filterRevision,
    },
  });
  const result = await executePagedJoin(
    { ...plan, selection: undefined, strategy: 'completeJoin' },
    runner,
    scope,
    { signal, complete: true },
  );
  const snapshot = result.snapshot;
  if (snapshot.status !== 'ready' && snapshot.status !== 'empty') {
    return { kind: 'unavailable' };
  }
  const rows = snapshot.status === 'ready' ? snapshot.rows : [];
  if (snapshot.totalCount !== rows.length) {
    return { kind: 'unavailable' };
  }
  return localColumnCandidates(
    pageSearchRows(rows, request.conditions, page.dataSources[request.sourceId].fields),
    request.field,
    view,
    request.candidateSearch ?? '',
    request.offset ?? 0,
    request.pageSize ?? 50,
  );
}

async function ordinaryCandidates(
  page: Page,
  source: QueryDataSource,
  candidate: CandidateView,
  limits: ReadonlyMap<string, number>,
  execution: CandidateExecution,
): Promise<ColumnCandidatesPage> {
  const { request, view } = candidate;
  const { runner, scope, signal } = execution;
  const views = new Map(request.views);
  views.set(request.sourceId, view);
  const offset = request.offset ?? 0;
  const limit = request.pageSize ?? 50;
  const query: EffectiveQuery = composeEffectiveQuery(
    {
      now: request.now,
      displayInputs: request.displayInputs,
      filterRevision: request.filterRevision,
      page,
      filters: page.filters,
      dataSource: source as QueryDataSource,
    },
    request.conditions,
    0,
    [],
    tableHeaders(view.predicates),
    mainTableSearch(view.search),
  );
  const mappedField = query.fieldMappings[request.field];
  if (!hasQueryFieldMapping(mappedField)) {
    return { kind: 'unavailable' };
  }
  const windows = new Map(limits);
  for (const [id, current] of views) {
    if (windows.has(id)) {
      windows.set(id, current.pageSize);
    }
  }
  const inputs = resolveQueryResultInputs(
    source,
    new Map(request.seeds),
    appliedInputSources(page, source as QueryDataSource, request.conditions),
    windows,
  );
  if (inputs.status === 'waiting') {
    return { kind: 'unavailable' };
  }
  if (inputs.status === 'terminal') {
    if (inputs.snapshot.status === 'empty') {
      return { kind: 'values', candidates: [], totalCount: 0 };
    }
    throw Object.assign(new Error('候选查询的业务输入不可用'), { code: 'DQE_QUERY_REJECTED' });
  }
  bindQueryResultValues(query, inputs.values);
  const materialized = await searchCandidates(
    page,
    candidate,
    query,
    execution,
  );
  if (materialized) {
    return materialized;
  }
  return runner.runCandidates(
    {
      query,
      field: request.field,
      queryField: mappedField.queryField,
      search: request.candidateSearch ?? '',
      offset,
      limit,
    },
    { pageId: page.id, dataSourceIds: [request.sourceId] },
    scope,
    signal,
    { background: false, onProgress: request.onProgress },
  );
}

async function searchCandidates(
  page: Page,
  { request, view }: CandidateView,
  query: EffectiveQuery,
  { runner, scope, signal, slotSearch: reader }: CandidateExecution,
): Promise<ColumnCandidatesPage | undefined> {
  if (!reader || !view.search?.data) {
    return undefined;
  }
  if (view.search.data === 'main' || !view.search.query.trim()) {
    return undefined;
  }
  const base = {
    ...query,
    filterValues: query.bindingValues ?? query.filterValues,
    bindingValues: undefined,
    tableFilters: undefined,
  };
  const data = await reader.read({
    page,
    sourceId: request.sourceId,
    view,
    query: base,
    conditions: request.conditions,
    runner,
    scope,
    signal,
    now: request.now,
    displayInputs: request.displayInputs,
    filterRevision: request.filterRevision,
  });
  if (!data) {
    return undefined;
  }
  return localColumnCandidates(
    data.rows,
    request.field,
    { ...view, search: undefined },
    request.candidateSearch ?? '',
    request.offset ?? 0,
    request.pageSize ?? 50,
  );
}

function hasIncompleteEvidenceCount(rawRows: number, evidence?: DataSnapshot): boolean {
  if (!evidence || !('totalCount' in evidence) || evidence.totalCount === undefined) {
    return false;
  }
  return evidence.totalCount !== rawRows;
}

async function localCandidates(
  page: Page,
  { request, view }: CandidateView,
  views: Map<string, TableQueryView>,
  read: Read,
  signal?: AbortSignal,
): Promise<ColumnCandidatesPage> {
  const source = page.dataSources[request.sourceId];
  const offset = request.offset ?? 0;
  const limit = request.pageSize ?? 50;
  // Preserve upstream declared windows. Only the target local view loses table predicates.
  views.set(request.sourceId, { ...view, predicates: [], search: undefined });
  const seeds = new Map(request.seeds);
  seeds.delete(request.sourceId);
  // Compute dependencies must retain their own captured snapshots and windows.
  let finalSnapshot: DataSnapshot | undefined;
  let evidence: DataSnapshot | undefined;
  for await (const update of read({
    roots: [request.sourceId],
    conditions: request.conditions,
    views,
    seeds,
    currentYear: request.currentYear,
    now: request.now,
    displayInputs: request.displayInputs,
    filterRevision: request.filterRevision,
    signal,
    background: request.preload,
  })) {
    if (update.sourceId === request.sourceId) {
      finalSnapshot = update.snapshot;
      evidence = update.raw;
    }
  }
  signal?.throwIfAborted();
  if (!finalSnapshot || finalSnapshot.status === 'loading') {
    return { kind: 'unavailable' };
  }
  if (finalSnapshot.status === 'error') {
    throw Object.assign(new Error(finalSnapshot.error.message), { code: finalSnapshot.error.code });
  }
  const rows =
    finalSnapshot.status === 'ready'
      ? filterDataSourceRows(source, finalSnapshot.rows, request.valueSets)
      : [];
  const rawRows = evidence?.status === 'ready' ? evidence.rows.length : 0;
  if (hasIncompleteEvidenceCount(rawRows, evidence)) {
    return { kind: 'unavailable' };
  }
  return localColumnCandidates(
    pageSearchRows(rows, request.conditions, source.fields),
    request.field,
    view,
    request.candidateSearch ?? '',
    offset,
    limit,
  );
}
