import type { QueryResultBinding } from '../query/query-primitives';
import type { Page, TableComponent } from '../page';
import type { QueryDataSource } from '../query/data-source';
import type { FieldReference } from '../fields/field';
import { hasQueryFieldMapping } from '../fields/field';
import { queryLeaves } from '../query/query-selection';
import { MAX_QUERY_RESULT_VALUES } from '../query/query-result-limits';

export interface TableSlotSearchPlan {
  mainId: string;
  sourceId: string;
  source: QueryDataSource;
  field: string;
  key: string;
  maxValues: number;
}

const unavailable = (message: string): never => {
  throw Object.assign(new Error(message), { code: 'DQE_QUERY_REJECTED' });
};

/** A supplementary slot is searched independently; its existing key binding defines the join. */
export function tableSlotSearchPlan(
  page: Page,
  table: TableComponent,
  reference: Exclude<FieldReference, string>,
): TableSlotSearchPlan {
  const mainId = table.data.main;
  const sourceId = table.data[reference.data];
  const main = page.dataSources[mainId];
  const source = page.dataSources[sourceId];
  if (!sourceId || sourceId === mainId) {
    return unavailable('跨槽搜索必须引用独立的补充数据槽');
  }
  if (main?.source.type !== 'query' || source?.source.type !== 'query') {
    return unavailable('跨槽搜索要求主表与补充槽均为普通查询');
  }
  if (table.props.pagination?.mode !== 'query' || main.source.resultScope === 'complete') {
    return unavailable('跨槽搜索要求主表使用查询分页');
  }
  const key = table.props.rowKey;
  if (!key) {
    return unavailable('跨槽搜索要求表格声明 rowKey');
  }
  const mainKey = main.fields[key];
  const sourceKey = source.fields[key];
  const field = source.fields[reference.field];
  const mapped = mappedSlotKeys(mainKey, sourceKey);
  if (!field || field.type !== 'string' || !hasQueryFieldMapping(field)) {
    return unavailable('跨槽搜索必须引用有 queryField 映射的文本字段');
  }
  const bindings = queryLeaves(source.source.query).map(
    (query): QueryResultBinding[] | undefined => query.resultBindings,
  );
  validateLookupWindow(source as QueryDataSource);
  return {
    mainId,
    sourceId,
    source: source as QueryDataSource,
    field: reference.field,
    key,
    maxValues: lookupValueLimit(bindings, mainId, key, mapped.source),
  };
}

function matchesMainKeyBinding(
  binding: QueryResultBinding,
  mainId: string,
  key: string,
  queryField: string,
): boolean {
  if (binding.source !== mainId || binding.field !== key) {
    return false;
  }
  return (
    binding.target === 'dimension' &&
    binding.queryField === queryField &&
    binding.where === undefined
  );
}

function lookupValueLimit(
  bindings: Array<QueryResultBinding[] | undefined>,
  mainId: string,
  key: string,
  queryField: string,
): number {
  let maxValues = MAX_QUERY_RESULT_VALUES;
  for (const items of bindings) {
    if (items?.length !== 1 || !matchesMainKeyBinding(items[0], mainId, key, queryField)) {
      return unavailable('跨槽搜索要求补充查询仅通过主表行键声明一条无附加行条件的 resultBinding');
    }
    maxValues = Math.min(maxValues, items[0].maxValues);
  }
  return maxValues;
}

function validateLookupWindow(source: QueryDataSource): void {
  const bounded = queryLeaves(source.source.query).some((query): boolean => {
    const order = query.body.dsl_list[0].order;
    return (
      order !== null &&
      typeof order === 'object' &&
      !Array.isArray(order) &&
      order.limit !== undefined &&
      order.offset === undefined
    );
  });
  if (bounded) {
    unavailable('补充查询包含固定 TopN，不能作为跨槽全量搜索范围');
  }
}

function isMappedKeyField(
  field?: QueryDataSource['fields'][string],
): field is QueryDataSource['fields'][string] & { queryField: string } {
  return Boolean(
    field && hasQueryFieldMapping(field) && ['string', 'number'].includes(field.type),
  );
}

function mappedSlotKeys(
  main?: QueryDataSource['fields'][string],
  source?: QueryDataSource['fields'][string],
): { main: string; source: string } {
  if (!isMappedKeyField(main) || !isMappedKeyField(source) || main.type !== source.type) {
    return unavailable('跨槽搜索要求两槽具有同类型且映射到查询字段的行键');
  }
  return { main: main.queryField, source: source.queryField };
}
