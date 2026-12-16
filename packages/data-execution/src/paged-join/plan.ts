import {
  dqeDefaultSort,
  isObjectDqeItem,
  isPagedJoinQuery,
  pagedJoinViewOwner,
  reconcilePagedJoinView,
  pagedJoinUnavailable,
  selectQuerySource,
  hasQueryFieldMapping,
  type Page,
  type PagedJoinDataSource,
  type QueryDataSource,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import type { FilterValues } from '../query/filter-values';
import { composeEffectiveQuery, type QueryBinding } from '../query/effective-query';
import { autoPageEligible } from './auto-plan';

type ComparisonContext = Pick<QueryBinding, 'displayInputs' | 'filterRevision'>;
export interface PagedJoinPlan {
  page: Page;
  sourceId: string;
  source: PagedJoinDataSource;
  conditions: FilterValues;
  now?: Date;
  context?: ComparisonContext;
  view: TableQueryView;
  strategy: 'autoPage' | 'queryPage' | 'selectPageThenFill' | 'completeJoin' | 'recordJoin';
  reason:
    | 'single-owner'
    | 'multiple-owners'
    | 'capability-or-field-contract'
    | 'search'
    | 'predicate-target-conflict'
    | 'records';
  selection?: string;
  members: Map<string, QueryDataSource>;
}

export function joinMember(
  members: ReadonlyMap<string, QueryDataSource>,
  id: string,
): QueryDataSource {
  const member = members.get(id);
  if (!member) {
    throw pagedJoinUnavailable('组合查询缺少成员定义');
  }
  return member;
}

export function pageSelection(plan: PagedJoinPlan): string {
  if (!plan.selection) {
    throw pagedJoinUnavailable('查询分页计划无效');
  }
  return plan.selection;
}

export function recordConfig(
  plan: PagedJoinPlan,
): NonNullable<PagedJoinDataSource['source']['records']> {
  const { records } = plan.source.source;
  if (!records) {
    throw pagedJoinUnavailable('记录关联缺少读取配置');
  }
  return records;
}

/** Dynamic execution order stays private; resultBindings are never rewritten. */
export function compilePagedJoin(
  page: Page,
  sourceId: string,
  conditions: FilterValues,
  input: TableQueryView,
  { now, context }: { now?: Date; context?: ComparisonContext } = {},
): PagedJoinPlan {
  const source = page.dataSources[sourceId] as PagedJoinDataSource;
  const view = structuredClone(input);
  if (!view.sort.length && (!isPagedJoinQuery(source.source) || !view.predicates.length)) {
    view.sort = structuredClone(source.source.ordering.default);
  }
  if (view.pageSize > 1000) {
    throw Object.assign(new Error('组合查询窗口超过 1000 行'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (
    view.sort.some(
      (rule): boolean =>
        ![
          ...source.source.ordering.sortableFields,
          ...source.source.ordering.default.map((sortRule): string => sortRule.field),
        ].includes(rule.field),
    )
  ) {
    throw Object.assign(new Error('未声明的全局排序字段'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (view.predicates.some((p): boolean => !source.source.projection[p.field])) {
    throw Object.assign(new Error('未声明的组合筛选字段'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (
    view.predicates.some((predicate): boolean => {
      const field = source.fields[predicate.field];
      return predicate.op === 'gte' || predicate.op === 'lte'
        ? field.role !== 'measure' || !['number', 'money'].includes(field.type)
        : field.role !== 'dimension';
    })
  ) {
    throw Object.assign(new Error('组合筛选与最终字段类型不相容'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (
    view.search?.fields.some(
      (field): boolean => !source.source.projection[field] || source.fields[field]?.type !== 'string',
    )
  ) {
    throw Object.assign(new Error('组合搜索字段必须为已投影文本'), { code: 'DQE_QUERY_REJECTED' });
  }
  const members = new Map(
    Object.entries(source.source.members).map(([id, member]): [string, QueryDataSource] => [
      id,
      selectQuerySource(page.dataSources[member.source] as QueryDataSource, conditions),
    ]),
  );
  if (isPagedJoinQuery(source.source)) {
    return queryPagePlan({
      now,
      context,
      page,
      sourceId,
      source,
      conditions,
      view,
      members,
      strategy: 'queryPage',
      reason: 'single-owner',
    });
  }
  if (source.source.records) {
    return recordPlan({
      now,
      context,
      page,
      sourceId,
      source,
      conditions,
      view,
      members,
      strategy: 'recordJoin',
      reason: 'records',
    });
  }
  const { selection, reason } = selectPageMember(page, source, members, { conditions, view, now });
  return {
    now,
    page,
    sourceId,
    source,
    conditions,
    view,
    selection,
    members,
    strategy: selection ? 'selectPageThenFill' : 'completeJoin',
    reason,
  };
}

function recordPlan(plan: PagedJoinPlan): PagedJoinPlan {
  const pagination = plan.source.source.pagination;
  if ('mode' in pagination && pagination.mode === 'auto' && autoPageEligible(plan)) {
    return {
      ...plan,
      selection: plan.source.source.domainMember,
      strategy: 'autoPage',
      reason: 'single-owner',
    };
  }
  return plan;
}

function queryPagePlan(plan: PagedJoinPlan): PagedJoinPlan {
  const view = reconcilePagedJoinView(plan.source, plan.view);
  const selection = pagedJoinViewOwner(plan.source, view);
  const definition = joinMember(plan.members, selection);
  const query = composeEffectiveQuery(
    {
      ...plan.context,
      now: plan.now,
      page: plan.page,
      filters: plan.page.filters,
      dataSource: definition,
    },
    plan.conditions,
    0,
    [],
    {},
  );
  const sort: Array<{ queryField?: string }> =
    view.sort.length > 0
      ? view.sort.map((rule): { queryField: string | undefined } => {
          const field = definition.fields[plan.source.source.projection[rule.field].field];
          return { queryField: hasQueryFieldMapping(field) ? field.queryField : undefined };
        })
      : dqeDefaultSort(query.body.dsl_list[0]);
  if (!sort.length) {
    sort.push({ queryField: plan.source.source.members[selection].key.queryField });
  }
  if (sort.length > 1 && !isObjectDqeItem(query.body.dsl_list[0])) {
    throw pagedJoinUnavailable('指标查询暂不支持同时按多列排序，请选择单列');
  }
  validateQueryPageSort(definition, sort);
  return { ...plan, view, selection };
}

function validateQueryPageSort(
  definition: QueryDataSource,
  sort: ReadonlyArray<{ queryField?: string }>,
): void {
  for (const rule of sort) {
    const field = Object.values(definition.fields).find(
      (candidate): boolean =>
        hasQueryFieldMapping(candidate) && candidate.queryField === rule.queryField,
    );
    if (!field) {
      throw pagedJoinUnavailable('排序字段缺少结果字段映射，暂不支持查询分页');
    }
  }
}

interface PageSelection {
  conditions: FilterValues;
  view: TableQueryView;
  now?: Date;
}

function selectPageMember(
  page: Page,
  source: PagedJoinDataSource,
  members: Map<string, QueryDataSource>,
  { conditions, view, now }: PageSelection,
): Pick<PagedJoinPlan, 'selection' | 'reason'> {
  const owners = new Set(view.sort.map((rule): string => source.source.projection[rule.field]?.member));
  let selection = owners.size === 1 ? [...owners][0] : undefined;
  let reason: PagedJoinPlan['reason'] = selection ? 'single-owner' : 'multiple-owners';
  if (selection) {
    const member = source.source.members[selection];
    const definition = joinMember(members, selection);
    const fields = [...view.sort.map((r): string => r.field), ...view.predicates.map((p): string => p.field)];
    if (
      !member.canSelectPage ||
      Boolean(view.search?.query.trim()) ||
      fields.some((field): boolean => {
        const projection = source.source.projection[field];
        const raw = projection && definition.fields[projection.field];
        return (
          projection?.member !== selection ||
          !raw ||
          !hasQueryFieldMapping(raw) ||
          (view.sort.some((r): boolean => r.field === field) && raw.nullable !== false)
        );
      })
    ) {
      selection = undefined;
      reason = planSearchReason(view);
    } else {
      const query = composeEffectiveQuery(
        { now, page, filters: page.filters, dataSource: definition },
        conditions,
        0,
        [],
        {},
      );
      const item = query.body.dsl_list[0];
      // Existing predicates cannot be replaced by table-local predicates.
      const filter = item.filter as
        | { dims?: Array<{ dim_name?: string }>; metrics?: Array<{ metric_name?: string }> }
        | undefined;
      const controlled = new Set(
        view.predicates.map((p): string => {
          const field = definition.fields[source.source.projection[p.field].field];
          return hasQueryFieldMapping(field) ? field.queryField : '';
        }),
      );
      const hasControlledFilter = [...query.filterValues, ...(query.tableFilters ?? [])].some(
        (v): boolean => {
          if (v.target === 'dimension') {
            return controlled.has(v.queryField);
          }
          return v.target === 'metricRange' ? controlled.has(v.metric) : false;
        },
      );
      if (
        hasControlledFilter ||
        filter?.dims?.some((v): boolean => controlled.has(v.dim_name ?? '')) === true ||
        filter?.metrics?.some((v): boolean => controlled.has(v.metric_name ?? '')) === true
      ) {
        selection = undefined;
        reason = 'predicate-target-conflict';
      }
    }
  }
  return { selection, reason };
}

function planSearchReason(view: TableQueryView): PagedJoinPlan['reason'] {
  return view.search?.query.trim() ? 'search' : 'capability-or-field-contract';
}
