import { markIntersection, recordFieldWarnings } from './inspection';
import { debugWarn } from '../debug-warnings';
import { resolvePeriodComparison, type DisplayInputsSnapshot } from '@metriccanvas/page/internal';
import { evaluateCondition } from '@metriccanvas/page/internal';
import {
  bindingOwnedDqeBody,
  normalizeDisplayQueryRows,
  restoreCellFallbacks,
} from '@metriccanvas/page/internal';
import {
  resolvePeriodQuery,
  resolvePeriodSelection,
  withPeriodQueryDefaults,
  type ResolvedPeriodQuery,
} from '@metriccanvas/page/internal';
import { intersectQueryFilters } from './intersect-filters';
import {
  selectQuerySource,
  requiresTimeValidation,
  timeFilterBoundaryError,
} from '@metriccanvas/page/internal';
import {
  numberRangeIssue,
  rangeContextIssue,
  selectedCase,
  dimensionSelectionIssue,
  bindingQueryField,
  hasQueryFieldMapping,
  timePointPredicateValue,
  resolveTimeWindow,
  type FilterDeclaration,
  type QueryDataSource,
  type EffectiveQuery,
  type DataSnapshot,
} from '@metriccanvas/page/internal';
import type { FilterValue, FilterValues } from './filter-values';
import type { DataGateway, QueryDiagnosticContext } from '../ports';
import { preservedQueryError } from './query-error';
import {
  filterOverrideTargets,
  overriddenFilterIds,
  isUnrestrictedIocRegion,
} from '@metriccanvas/page/internal';
import { rawSnapshot } from '../snapshots';
import { iocHeaderQuery } from '../ioc/ioc-header-query';
import { appliedPeriodAggregation, executePeriodAggregation } from './period-aggregation';

export type QueryHeaderFilters = import('@metriccanvas/page/internal').TableHeaderFilters;

export interface QueryBinding {
  page?: import('@metriccanvas/page/internal').Page;
  displayInputs?: DisplayInputsSnapshot;
  filterRevision?: number;
  now?: Date;
  filters?: readonly FilterDeclaration[];
  dataSource: QueryDataSource;
  pagination?: { limit: number };
}

function mappedQueryField(dataSource: QueryDataSource, fieldId: string): string | undefined {
  const field = dataSource.fields[fieldId];
  return field && hasQueryFieldMapping(field) ? field.queryField : undefined;
}

/** Select and validate one query branch before applying its runtime predicates. */
function resolveBoundQuery(
  binding: QueryBinding,
  values: FilterValues,
): {
  dataSource: QueryDataSource;
  query: QueryDataSource['source']['query'];
  bindings: Record<string, FilterBinding>;
} {
  const dataSource = selectQuerySource(binding.dataSource, values);
  const query = withPeriodQueryDefaults(iocHeaderQuery(dataSource.source.query, binding.page), {
    filters: binding.filters ?? binding.page?.filters,
  });
  const bindings = activeFilterBindings(query.filterBindings ?? {}, binding, values);
  validateOverrideBindings(binding.filters ?? [], values, bindings);
  return { dataSource, query, bindings };
}
function activeFilterBindings(
  bindings: Record<string, FilterBinding>,
  context: QueryBinding,
  values: FilterValues,
): Record<string, FilterBinding> {
  return Object.fromEntries(
    Object.entries(bindings).filter(([, binding]): boolean => {
      if (binding.target !== 'dimension' || !binding.when) {
        return true;
      }
      const result = evaluateCondition(binding.when, {
        declarations: context.filters ?? context.page?.filters ?? [],
        filters: values,
      });
      if (result.status === 'error' || result.status === 'pending') {
        throw Object.assign(new Error('查询绑定生效条件未就绪或无效'), {
          code: 'DQE_QUERY_REJECTED',
        });
      }
      return result.status === 'allow';
    }),
  );
}

export function composeEffectiveQuery(
  binding: QueryBinding,
  values: FilterValues,
  pageIndex: number,
  sortRules: ReadonlyArray<{ field: string; direction: 'asc' | 'desc' }>,
  headerFilters: QueryHeaderFilters,
  search?: { fields: readonly string[]; query: string; match?: 'equals' },
): EffectiveQuery {
  const { dataSource, query, bindings } = resolveBoundQuery(binding, values);
  const filterValues: EffectiveQuery['filterValues'] = [];
  const overridden = overriddenFilterIds(binding.filters ?? [], values);
  for (const [filterId, target] of Object.entries(bindings)) {
    if (overridden.has(filterId)) {
      continue;
    }
    const value = values.get(filterId);
    const declaration = binding.filters?.find((filter): boolean => filter.id === filterId);
    validateBindingValue({ declaration, value, values, now: binding.now });
    if (
      unrestrictedDimension(value, declaration) ||
      isUnrestrictedIocRegion(binding.page ?? null, filterId, value)
    ) {
      continue;
    }
    filterValues.push(...bindingPredicates({ binding: target, value, values, context: binding }));
  }
  const tableFilters: EffectiveQuery['filterValues'] = [];
  // Header fields without queryField mappings cannot be pushed down.
  for (const [fieldId, filter] of Object.entries(headerFilters)) {
    const queryField = mappedQueryField(dataSource, fieldId);
    if (queryField !== undefined) {
      tableFilters.push(...headerPredicates(queryField, filter));
    }
  }
  const sort = sortRules.flatMap(
    (rule): Array<{ queryField: string; direction: 'asc' | 'desc' }> => {
      const queryField = mappedQueryField(dataSource, rule.field);
      return queryField === undefined ? [] : [{ queryField, direction: rule.direction }];
    },
  );
  const searchPredicate = composeSearch(dataSource, search);
  // language 与查询体按数据源的查询定义分支原样透传,编排层不合成协议细节。
  return {
    language: query.language,
    ...(appliedPeriodAggregation(query, values)
      ? { periodAggregation: appliedPeriodAggregation(query, values) }
      : {}),
    ...(emptyBooleanMembership(bindings, values) ? { matchNone: true as const } : {}),
    body: bindingOwnedDqeBody(query),
    fieldMappings: dataSource.fields,
    ...(searchPredicate ? { search: searchPredicate } : {}),
    ...(sort.length > 0 ? { sort } : {}),
    ...(binding.pagination
      ? {
          pagination: {
            offset: pageIndex * binding.pagination.limit,
            limit: binding.pagination.limit,
          },
        }
      : {}),
    ...(tableFilters.length > 0 ? { tableFilters, bindingValues: filterValues } : {}),
    filterValues: [...filterValues, ...tableFilters],
  };
}

type FilterBinding = NonNullable<QueryDataSource['source']['query']['filterBindings']>[string];
type Predicates = EffectiveQuery['filterValues'];

export function emptyBooleanMembership(
  bindings: Record<string, FilterBinding>,
  values: FilterValues,
): boolean {
  return Object.entries(bindings).some(([id, binding]): boolean => {
    const value = values.get(id);
    return (
      binding.target === 'boolean' &&
      binding.whenTrue.length === 0 &&
      value?.type === 'boolean' &&
      value.value === true
    );
  });
}

function validateOverrideBindings(
  filters: readonly FilterDeclaration[],
  values: FilterValues,
  bindings: Record<string, FilterBinding>,
): void {
  for (const filter of filters) {
    if (
      filter.type !== 'boolean' ||
      !filterOverrideTargets(filter, filters).some((id): FilterBinding => bindings[id])
    ) {
      continue;
    }
    const value = values.get(filter.id);
    if (
      value?.type === 'boolean' &&
      value.value === true &&
      bindings[filter.id]?.target !== 'boolean'
    ) {
      throw Object.assign(new Error('覆盖筛选缺少替代查询条件'), { code: 'DQE_CONFIG_ERROR' });
    }
  }
}

interface BindingPredicateInput {
  readonly binding: FilterBinding;
  readonly value?: FilterValue;
  readonly values: FilterValues;
  readonly context: QueryBinding;
}

function bindingPredicates(input: BindingPredicateInput): Predicates {
  const { binding, value, values, context } = input;
  switch (binding.target) {
    case 'dimension': {
      if (value?.type !== 'dimension') {
        return [];
      }
      // A missing hierarchy level never borrows another level's predicate field.
      const queryField = bindingQueryField(binding, value.level);
      if (queryField === undefined) {
        return [];
      }
      return [
        {
          target: 'dimension',
          queryField,
          values: value.values,
          ...(binding.operator ? { operator: binding.operator } : {}),
        },
      ];
    }
    case 'time':
      return timePredicates({ binding, value, context });
    case 'timePoint':
      return value?.type === 'timePoint'
        ? [
            {
              target: 'dimension',
              queryField: binding.queryField,
              values: [timePointPredicateValue(value.value, binding.valueFormat)],
            },
          ]
        : [];
    case 'boolean':
      return booleanPredicates(binding, value);
    case 'numberRange': {
      const metric = selectedMetric(binding, values);
      return value?.type === 'numberRange' ? metricRangePredicates(metric, value) : [];
    }
    default: {
      const exhaustive: never = binding;
      throw new Error(`未支持的查询筛选绑定类型: ${String(exhaustive)}`);
    }
  }
}

function periodRangeDates(resolved: ResolvedPeriodQuery): { from: string; to: string } {
  if (resolved.period === 'day') {
    return { from: resolved.from, to: resolved.to };
  }
  if (resolved.period === 'year') {
    return { from: `${resolved.from}-01-01`, to: `${resolved.to}-12-31` };
  }
  const anchor = new Date(2026, 0, 1);
  const first = resolvePeriodSelection({ mode: resolved.period, value: resolved.from }, anchor);
  const last = resolvePeriodSelection({ mode: resolved.period, value: resolved.to }, anchor);
  return { from: first.from, to: last.to };
}

interface TimePredicateInput {
  readonly binding: Extract<FilterBinding, { target: 'time' }>;
  readonly value?: FilterValue;
  readonly context: QueryBinding;
}

function timePredicates(input: TimePredicateInput): Predicates {
  const { binding, value, context } = input;
  if (binding.periodComparison) {
    return comparisonPredicates(binding, binding.periodComparison, context, value);
  }
  if (binding.periodPolicy) {
    if (value?.type !== 'timeRange' || !value.selection) {
      throw Object.assign(new Error('期间策略需要已应用的期间选择'), {
        code: 'DQE_QUERY_REJECTED',
      });
    }
    const resolved = resolvePeriodQuery(
      { ...value, selection: value.selection },
      binding.periodPolicy,
    );
    if (binding.queryField && binding.valueFormat) {
      return [
        {
          target: 'time',
          period: resolved.period,
          queryField: binding.queryField,
          valueFormat: binding.valueFormat,
          value: periodRangeDates(resolved),
        },
      ];
    }
    return [
      { target: 'time', period: resolved.period, value: { from: resolved.from, to: resolved.to } },
    ];
  }
  const target = binding.queryField
    ? { queryField: binding.queryField, valueFormat: binding.valueFormat }
    : {};
  if (value?.type === 'timeRange') {
    return [{ target: 'time', ...target, value: { from: value.from, to: value.to } }];
  }
  if (binding.window != null && value?.type === 'timePoint') {
    const range = resolveTimeWindow(value.value, binding.window);
    return [{ target: 'time', ...target, value: { from: range.start, to: range.end } }];
  }
  return [];
}

function booleanPredicates(
  binding: Extract<FilterBinding, { target: 'boolean' }>,
  value?: FilterValue,
): Predicates {
  if (value?.type !== 'boolean') {
    return [];
  }
  // False without whenFalse is unfiltered; it is never an implicit negation.
  const selected = value.value ? binding.whenTrue : binding.whenFalse;
  return selected === undefined
    ? []
    : [{ target: 'dimension', queryField: binding.queryField, values: [...selected] }];
}

function metricRangePredicates(metric: string, value: { from?: number; to?: number }): Predicates {
  if (value.from === undefined && value.to === undefined) {
    return [];
  }
  return [
    {
      target: 'metricRange',
      metric,
      ...(value.from !== undefined ? { from: value.from } : {}),
      ...(value.to !== undefined ? { to: value.to } : {}),
    },
  ];
}

function headerPredicates(queryField: string, filter: QueryHeaderFilters[string]): Predicates {
  if (filter.mode === 'isNull') {
    throw Object.assign(new Error('数据网关未确认完整的为空查询能力'), {
      code: 'DQE_CONFIG_ERROR',
    });
  }
  if (filter.mode === 'select') {
    return filter.values.length > 0
      ? [{ target: 'dimension', queryField, values: [...filter.values] }]
      : [];
  }
  if (filter.mode === 'numberRange') {
    return metricRangePredicates(queryField, filter);
  }
  if (filter.from.length === 0 && filter.to.length === 0) {
    return [];
  }
  return [
    {
      target: 'dimensionRange',
      queryField,
      ...(filter.from.length > 0 ? { from: filter.from } : {}),
      ...(filter.to.length > 0 ? { to: filter.to } : {}),
    },
  ];
}

function composeSearch(
  dataSource: QueryDataSource,
  search?: { fields: readonly string[]; query: string; match?: 'equals' },
): EffectiveQuery['search'] {
  const term = search?.query.trim();
  const queryFields = search?.fields.map((field): string | undefined =>
    mappedQueryField(dataSource, field),
  );
  if (
    term &&
    (!queryFields?.length || queryFields.some((field): field is undefined => field === undefined))
  ) {
    throw new Error('表格搜索字段缺少查询字段映射');
  }
  if (!term || !queryFields) {
    return undefined;
  }
  return {
    queryFields: queryFields as string[],
    query: term,
    ...(search?.match ? { match: search.match } : {}),
  };
}

export async function executeQuery(
  query: EffectiveQuery,
  gateway: DataGateway,
  diagnosticContext: QueryDiagnosticContext,
  signal?: AbortSignal,
): Promise<DataSnapshot> {
  try {
    const combined = intersectQueryFilters(query);
    if (!combined) {
      markIntersection(diagnosticContext);
      return { status: 'empty', totalCount: 0 };
    }
    if (combined.periodAggregation) {
      return await executePeriodAggregation(
        combined,
        (monthly, bounded): Promise<DataSnapshot> =>
          executeQuery(monthly, gateway, diagnosticContext, bounded),
        signal,
      );
    }
    const result = await gateway.fetchData(combined, diagnosticContext, signal);
    recordFieldWarnings(combined.fieldMappings, diagnosticContext, result.warnings);
    if ((result.warnings?.length ?? 0) > 0) {
      debugWarn('[MetricCanvas][QUERY_VALUE_FALLBACK] 查询标量异常；保留可用数据', {
        ...diagnosticContext,
        warnings: result.warnings,
      });
    }
    if (
      query.pagination != null &&
      result.totalCount === undefined &&
      query.resultPolicy !== 'display'
    ) {
      throw Object.assign(new Error('查询分页结果缺少 totalCount'), {
        code: 'DQE_ROW_CONTRACT_ERROR',
      });
    }
    if (query.resultPolicy === 'display') {
      restoreCellFallbacks(result.rows, result.cellFallbacks);
      const normalized = normalizeDisplayQueryRows(result.rows, query.fieldMappings, true);
      return rawSnapshot(normalized.rows, result.totalCount, normalized.cellFallbacks);
    }
    return rawSnapshot(result.rows, result.totalCount, result.cellFallbacks);
  } catch (cause) {
    return { status: 'error', error: preservedQueryError(cause) };
  }
}

/** Keep complete legacy predicates and provenance synchronized when resolving result bindings. */
export function bindQueryResultValues(
  query: EffectiveQuery,
  values: EffectiveQuery['filterValues'],
): void {
  const targets = new Set(
    values.flatMap((value): string[] => (value.target === 'dimension' ? [value.queryField] : [])),
  );
  const bind = (current: EffectiveQuery['filterValues']): Predicates => [
    ...current.filter(
      (value): boolean => value.target !== 'dimension' || !targets.has(value.queryField),
    ),
    ...values,
  ];
  query.filterValues = bind(query.filterValues);
  if (query.bindingValues) {
    query.bindingValues = bind(query.bindingValues);
  }
}
interface BoundTimeInput {
  readonly declaration?: FilterDeclaration;
  readonly value?: FilterValue;
  readonly now?: Date;
}

function invalidBoundTime({ declaration, value, now }: BoundTimeInput): boolean {
  if (!declaration || (declaration.type !== 'timeRange' && declaration.type !== 'timePoint')) {
    return false;
  }
  if (!requiresTimeValidation(declaration)) {
    return false;
  }
  if (!value || (value.type !== 'timeRange' && value.type !== 'timePoint')) {
    return false;
  }
  return Boolean(timeFilterBoundaryError(declaration, value, now));
}

function hasNumberRangeBindingIssue(
  declaration: Extract<FilterDeclaration, { type: 'numberRange' }>,
  values: FilterValues,
  value?: FilterValue,
): boolean {
  if (value?.type === 'numberRange' && numberRangeIssue(declaration, value)) {
    return true;
  }
  return Boolean(rangeContextIssue(declaration, values));
}

interface BindingValidationInput {
  readonly declaration?: FilterDeclaration;
  readonly value?: FilterValue;
  readonly values: FilterValues;
  readonly now?: Date;
}

function validateBindingValue({ declaration, value, values, now }: BindingValidationInput): void {
  if (invalidBoundTime({ declaration, value, now })) {
    throw Object.assign(new Error('日期或时间模式不符合声明'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (
    declaration?.type === 'timeRange' &&
    declaration.display === 'modes' &&
    value?.type !== 'timeRange'
  ) {
    throw Object.assign(new Error('模式范围必须选择'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (
    declaration?.type === 'dimension' &&
    dimensionSelectionIssue(declaration, value?.type === 'dimension' ? value.values : [])
  ) {
    throw Object.assign(new Error('筛选值不符合已声明选择规则'), { code: 'DQE_QUERY_REJECTED' });
  }
  if (
    declaration?.type === 'numberRange' &&
    hasNumberRangeBindingIssue(declaration, values, value)
  ) {
    throw Object.assign(new Error('金额范围或币种不符合声明'), { code: 'DQE_QUERY_REJECTED' });
  }
}

function unrestrictedDimension(value?: FilterValue, declaration?: FilterDeclaration): boolean {
  if (value?.type === 'dimension' && !value.values.length) {
    return true;
  }
  if (value?.type !== 'dimension' || declaration?.type !== 'dimension') {
    return false;
  }
  const isUnrestrictedMultiSelect =
    declaration.selection?.mode === 'multiple' &&
    declaration.selection.allBehavior === 'unrestricted';
  if (!isUnrestrictedMultiSelect || !declaration.options) {
    return false;
  }
  const enabled = declaration.options.filter((option): boolean => !option.disabled);
  return (
    !!enabled.length &&
    enabled.length === value.values.length &&
    enabled.every((option): boolean => value.values.includes(option.value))
  );
}
function selectedMetric(
  binding: Extract<FilterBinding, { target: 'numberRange' }>,
  values: FilterValues,
): string {
  let metric = binding.metric;
  if (binding.metricByFilter) {
    const filterValue = values.get(binding.metricByFilter.filterId);
    const selectedValues = filterValue?.type === 'dimension' ? filterValue.values : undefined;
    metric = selectedCase(binding.metricByFilter.cases, selectedValues);
  }
  if (!metric) {
    throw Object.assign(new Error('金额metric未配置'), { code: 'DQE_CONFIG_ERROR' });
  }
  return metric;
}

function comparisonTarget(
  binding: Extract<FilterBinding, { target: 'time' }>,
  comparison: NonNullable<Extract<FilterBinding, { target: 'time' }>['periodComparison']>,
): {
  queryField?: string;
  valueFormat?: NonNullable<typeof binding.valueFormat>;
  period?: 'day';
} {
  if (binding.queryField) {
    return { queryField: binding.queryField, valueFormat: binding.valueFormat };
  }
  if (comparison.fact) {
    return { period: 'day' as const };
  }
  return {};
}

function comparisonPredicates(
  binding: Extract<FilterBinding, { target: 'time' }>,
  comparison: NonNullable<typeof binding.periodComparison>,
  context: QueryBinding,
  value?: FilterValue,
): Predicates {
  if (value?.type !== 'timeRange' || !value.selection) {
    throw Object.assign(new Error('期间比较需要已应用的期间选择'), { code: 'DQE_QUERY_REJECTED' });
  }
  const range = resolvePeriodComparison(
    { ...value, selection: value.selection },
    comparison,
    context.displayInputs,
    context.filterRevision,
  );
  const target = comparisonTarget(binding, comparison);
  const time =
    !binding.queryField && !comparison.fact
      ? { from: range.from.slice(0, 7), to: range.to.slice(0, 7) }
      : range;
  return [{ target: 'time', ...target, value: time }];
}
