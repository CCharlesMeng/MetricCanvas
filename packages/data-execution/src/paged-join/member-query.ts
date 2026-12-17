import {
  type TableQueryView,
  dqeDimensionConditions,
  isObjectDqeItem,
  tableHeaders,
  type EffectiveQuery,
  type TablePredicate,
} from '@metriccanvas/page/internal';
import { composeEffectiveQuery, bindQueryResultValues } from '../query/effective-query';
import { joinMember, type PagedJoinPlan } from './plan';

export function memberQuery(plan: PagedJoinPlan, id: string, pageIndex?: number): EffectiveQuery {
  const sort =
    pageIndex === undefined
      ? []
      : plan.view.sort.map((rule): TableQueryView['sort'][number] => ({
          ...rule,
          field: plan.source.source.projection[rule.field].field,
        }));
  const predicates: TablePredicate[] =
    pageIndex === undefined
      ? []
      : plan.view.predicates.map((p): TableQueryView['predicates'][number] => ({
          ...p,
          field: plan.source.source.projection[p.field].field,
        }));
  const search =
    pageIndex === undefined || !plan.view.search?.query.trim()
      ? undefined
      : {
          ...plan.view.search,
          fields: plan.view.search.fields.map(
            (field): string => plan.source.source.projection[field].field,
          ),
        };
  return composeEffectiveQuery(
    {
      ...plan.context,
      now: plan.now,
      page: plan.page,
      filters: plan.page.filters,
      dataSource: joinMember(plan.members, id),
      ...(pageIndex === undefined ? {} : { pagination: { limit: plan.view.pageSize } }),
    },
    plan.conditions,
    pageIndex ?? 0,
    sort,
    tableHeaders(predicates),
    search,
  );
}
/** Explicit key intersection preserves static and page conditions. Empty never means unfiltered. */
export function restrictKeys(
  query: EffectiveQuery,
  queryField: string,
  keys: ReadonlyArray<string | number>,
): Array<string | number> {
  let allowed = [...keys];
  const item = query.body.dsl_list[0];
  for (const entry of dqeDimensionConditions(item)) {
    if (entry.dim_name === queryField) {
      assertKeyCondition(entry, isObjectDqeItem(item));
      const values = entry.dim_value_list as unknown[];
      if (values.length > 0) {
        allowed = allowed.filter((key): boolean => values.includes(key));
      }
    }
  }
  for (const value of query.filterValues) {
    if (value.target === 'dimension' && value.queryField === queryField && value.values.length > 0) {
      allowed = allowed.filter((key): boolean =>
        value.operator === '!=' ? !value.values.includes(key) : value.values.includes(key),
      );
    }
  }
  if (allowed.length > 0) {
    bindQueryResultValues(query, [{ target: 'dimension', queryField, values: allowed }]);
  }
  return allowed;
}

function assertKeyCondition(
  entry: import('@metriccanvas/page/internal').JsonObject,
  object: boolean,
): void {
  const validOperator = entry.operator === undefined || (object && entry.operator === '=');
  if (!validOperator || !Array.isArray(entry.dim_value_list)) {
    throw Object.assign(new Error('编码静态条件无法安全求交集'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (object && entry.is_exclude === true) {
    throw Object.assign(new Error('编码静态条件无法安全求交集'), { code: 'DQE_QUERY_REJECTED' });
  }
}
