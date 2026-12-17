import {
  flattenPageComponents,
  hasQueryFieldMapping,
  selectQuerySource,
  tableSlotSearchPlan,
  type Page,
  type TableComponent,
  type TableQueryView,
  type EffectiveQuery,
  type TableSlotSearchPlan,
  type Row,
  type DisplayInputsSnapshot,
  type QueryDataSource,
} from '@metriccanvas/page/internal';
import type { FilterValues } from '../query/filter-values';
import type { QueryRunner } from '../query-runner';
import { composeEffectiveQuery } from '../query/effective-query';
import { restrictKeys } from '../paged-join/member-query';
import { DEFAULT_EXPORT_BATCH_SIZE, isBusinessSelection } from './range-policy';
import {
  SLOT_SEARCH_MAX_ROWS,
  readSearchBatches,
  searchFailure,
  searchKey,
  type SearchBudget,
} from './slot-search-batches';

export interface SlotSearchRead {
  page: Page;
  sourceId: string;
  view: TableQueryView;
  query: EffectiveQuery;
  conditions: FilterValues;
  runner: QueryRunner;
  scope: string;
  signal?: AbortSignal;
  completeReadMaxRows?: number;
  ordinaryQueryBatchSize?: number;
  now?: Date;
  displayInputs?: DisplayInputsSnapshot;
  filterRevision?: number;
}
export type BoundSearchRead = Omit<SlotSearchRead, 'query' | 'view'>;
export interface SearchPlan {
  table: TableComponent;
  binding: TableSlotSearchPlan;
  lookup: EffectiveQuery;
}
export interface SearchRows {
  rows: Row[];
  slots: Map<string, Row[]>;
  plan: SearchPlan;
}

export function searchPlan(input: SlotSearchRead): SearchPlan | undefined {
  const search = input.view.search;
  if (!search?.data || search.data === 'main' || !search.query.trim()) {
    return undefined;
  }
  if (search.fields.length !== 1) {
    return searchFailure('跨槽搜索仅支持单字段匹配');
  }
  const owners = flattenPageComponents(input.page).filter(
    (node): node is TableComponent => node.type === 'table' && node.data.main === input.sourceId,
  );
  if (owners.length !== 1) {
    return searchFailure('跨槽搜索要求主查询由一个表格独占');
  }
  const table = owners[0];
  const declared = table.props.toolbar?.search;
  if (
    !declared ||
    !('options' in declared) ||
    !declared.options.some(
      (option): boolean =>
        typeof option.field !== 'string' &&
        option.field.data === search.data &&
        option.field.field === search.fields[0],
    )
  ) {
    return searchFailure('跨槽搜索字段未在当前表格声明');
  }
  const binding = tableSlotSearchPlan(input.page, table, {
    data: search.data,
    field: search.fields[0],
  });
  const source = structuredClone(selectQuerySource(binding.source, input.conditions));
  delete source.source.query.resultBindings;
  // The supplementary query retains its own business conditions, never the main page's result binding.
  const lookup = composeEffectiveQuery(
    { ...input, filters: input.page.filters, dataSource: source },
    input.conditions,
    0,
    [{ field: binding.key, direction: 'asc' }],
    {},
    { fields: [binding.field], query: search.query, match: search.match },
  );
  return { table, binding, lookup };
}

interface KeyBatch {
  key: string;
  size: number;
}

function appendSearchRows(target: Row[], items: readonly Row[]): void {
  if (items.length <= 1000) {
    target.push(...items);
    return;
  }
  for (let index = 0; index < items.length; index += 1000) {
    target.push(...items.slice(index, index + 1000));
  }
}

async function rowsForKeys(
  input: BoundSearchRead,
  query: EffectiveQuery,
  keys: Array<string | number>,
  { key, size }: KeyBatch,
  budget: SearchBudget,
): Promise<Row[]> {
  const mapping = query.fieldMappings[key];
  if (!mapping || !hasQueryFieldMapping(mapping)) {
    return searchFailure('当前查询分支缺少关联行键映射');
  }
  const rows: Row[] = [];
  for (let offset = 0; offset < keys.length; offset += size) {
    const batch = structuredClone(query);
    const allowed = restrictKeys(batch, mapping.queryField, keys.slice(offset, offset + size));
    if (!allowed.length) {
      continue;
    }
    batch.sort = [{ queryField: mapping.queryField, direction: 'asc' }];
    const found = await readSearchBatches(batch, input.runner, input.scope, budget, {
      pageId: input.page.id,
      ids: [input.sourceId],
    });
    const scope = new Set(allowed);
    if (found.some((row): boolean => !scope.has(searchKey(row[key])))) {
      return searchFailure('跨槽搜索关联编号超出本批查询范围', 'DQE_ROW_CONTRACT_ERROR');
    }
    appendSearchRows(rows, found);
  }
  return rows;
}

/** Supplementary slots with the same single key binding can be filled without a >1000-value query. */
function boundSlot(
  input: BoundSearchRead,
  id: string,
  key: string,
): { query: EffectiveQuery; size: number } | undefined {
  const definition = input.page.dataSources[id];
  if (definition?.source.type !== 'query') {
    return undefined;
  }
  const source = selectQuerySource(definition as QueryDataSource, input.conditions);
  const bindings = source.source.query.resultBindings;
  if (isBusinessSelection(source, false)) {
    return undefined;
  }
  if (bindings?.length !== 1) {
    return undefined;
  }
  const binding = bindings[0];
  const field = source.fields[key];
  if (binding.source !== input.sourceId || binding.field !== key || binding.where != null) {
    return undefined;
  }
  if (!field || !hasQueryFieldMapping(field) || binding.queryField !== field.queryField) {
    return undefined;
  }
  const query = composeEffectiveQuery(
    { ...input, filters: input.page.filters, dataSource: source },
    input.conditions,
    0,
    [],
    {},
  );
  return { query, size: binding.maxValues };
}

export async function collectSearchRows(
  input: SlotSearchRead,
  plan: SearchPlan,
  budget: SearchBudget,
): Promise<SearchRows> {
  const lookup = await readSearchBatches(plan.lookup, input.runner, input.scope, budget, {
    pageId: input.page.id,
    ids: [input.sourceId, plan.binding.sourceId],
  });
  const keys = [...new Set(lookup.map((row): string | number => searchKey(row[plan.binding.key])))];
  const rows = await rowsForKeys(
    input,
    input.query,
    keys,
    { key: plan.binding.key, size: plan.binding.maxValues },
    budget,
  );
  const slots = new Map<string, Row[]>([[plan.binding.sourceId, lookup]]);
  const selectedKeys = [...new Set(rows.map((row): string | number => searchKey(row[plan.binding.key])))];
  for (const id of new Set(Object.values(plan.table.data))) {
    if (id === input.sourceId || slots.has(id)) {
      continue;
    }
    const bound = boundSlot(input, id, plan.binding.key);
    if (bound) {
      slots.set(
        id,
        await rowsForKeys(
          input,
          bound.query,
          selectedKeys,
          { key: plan.binding.key, size: bound.size },
          budget,
        ),
      );
    }
  }
  return { rows, slots, plan };
}

function exportBinding(input: BoundSearchRead, sourceId: string): TableSlotSearchPlan | undefined {
  const owners = flattenPageComponents(input.page).filter(
    (node): node is TableComponent => node.type === 'table' && node.data.main === input.sourceId,
  );
  if (owners.length !== 1) {
    return undefined;
  }
  const table = owners[0];
  const search = table.props.toolbar?.search;
  if (!Object.values(table.data).includes(sourceId)) {
    return undefined;
  }
  if (!search || !('options' in search)) {
    return undefined;
  }
  const option = search.options.find(
    (searchOption): boolean =>
      typeof searchOption.field !== 'string' && searchOption.field.data !== 'main',
  );
  if (!option || typeof option.field === 'string') {
    return undefined;
  }
  return tableSlotSearchPlan(input.page, table, option.field);
}

/** Complete table exports partition this supplementary binding, including when the search was cleared. */
export async function readSearchExportSlot(
  input: BoundSearchRead,
  sourceId: string,
  mainRows: Row[],
): Promise<Row[] | undefined> {
  const plan = exportBinding(input, sourceId);
  if (!plan) {
    return undefined;
  }
  const bound = boundSlot(input, sourceId, plan.key);
  if (!bound) {
    return undefined;
  }
  const keys = [...new Set(mainRows.map((row): string | number => searchKey(row[plan.key])))];
  if (keys.length <= bound.size) {
    return undefined;
  }
  const signal = input.signal ?? new AbortController().signal;
  try {
    return await rowsForKeys(input, bound.query, keys, { key: plan.key, size: bound.size }, {
      rows: 0,
      bytes: 0,
      signal,
      maxRows: input.completeReadMaxRows ?? SLOT_SEARCH_MAX_ROWS,
      batchSize: input.ordinaryQueryBatchSize ?? DEFAULT_EXPORT_BATCH_SIZE,
    });
  } finally {
    input.runner.forgetScope(input.scope);
  }
}
