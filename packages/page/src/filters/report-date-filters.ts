import { isFinalizationDefault } from '../period/finalization-default';
import { iocHeaderDeclaration } from '../ioc/header-binding';
import { withPeriodQueryDefaults } from '../period/period-query-defaults';
import {
  isObjectDqeItem,
  isObjectPeriodBinding,
  isObjectPeriodRangeBinding,
} from '../query/dqe-object';
import { ordinaryQuery } from '../period/time-mode';
import { isPeriodSelection, resolvePeriodSelection } from '../period/period-filter';
import type { Component, Page } from '../page';
import type { FilterDeclaration } from './filter';
import type { DqeQueryDefinition } from '../query';
import type { TypedError } from '../errors';
import { semanticSchemaError } from '../semantic-schema-error';
import { walkPageComponents } from '../components/component-walk';
import { timeWindowCompatible } from '../period/time-param';

type ReportHeader = Extract<Component, { type: 'reportHeader' }>;
type DateFilter = Extract<FilterDeclaration, { type: 'timePoint' | 'timeRange' }>;
type RangeFilter = Extract<DateFilter, { type: 'timeRange' }>;
type TimeBinding = Extract<
  NonNullable<DqeQueryDefinition['filterBindings']>[string],
  { target: 'time' }
>;
type ErrorReporter = (path: string, message: string, code?: string) => void;

/** Header references own placement only; all query ownership stays in filterBindings. */
export function reportDateFilterErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const error: ErrorReporter = (path, message, code): number =>
    errors.push(semanticSchemaError(path, message, code));
  const filters = new Map((page.filters ?? []).map((f): [string, FilterDeclaration] => [f.id, f]));
  const placed = new Set<string>();
  walkPageComponents(page, (component, path): void => {
    if (component.type !== 'reportHeader') {
      return;
    }
    const invalidPlacement =
      page.layout === 'dashboard' || !/^\/sections\/\d+\/components\/\d+$/.test(path);
    headerExportErrors(component, path, invalidPlacement, error);
    headerFilterErrors(component, path, invalidPlacement, { filters, placed, error });
  });
  for (const [index, filter] of (page.filters ?? []).entries()) {
    if (filter.type === 'timePoint' || filter.type === 'timeRange') {
      dateDeclarationErrors(page, filter, `/filters/${index}`, error);
    }
  }
  for (const [id, source] of Object.entries(page.dataSources)) {
    if (source.source.type === 'query') {
      queryDateFilterErrors(
        withPeriodQueryDefaults(source.source.query, page),
        `/dataSources/${id}/source/query/filterBindings`,
        filters,
        error,
      );
    }
  }
  return errors;
}

function headerExportErrors(
  header: ReportHeader,
  path: string,
  invalidPlacement: boolean,
  error: ErrorReporter,
): void {
  const buttons = header.props.exportButtons;
  if (buttons) {
    if (header.props.pdfExport || header.props.pngExport) {
      error(`${path}/props/exportButtons`, 'exportButtons 不能与旧 pdfExport/pngExport 混用');
    }
    if (invalidPlacement) {
      error(`${path}/props/exportButtons`, '导出按钮只允许放在报表的顶层页头');
    }
    if (new Set(buttons.map((button): 'pdf' | 'png' => button.format)).size !== buttons.length) {
      error(`${path}/props/exportButtons`, '每种格式只能配置一个导出按钮');
    }
  }
  if (header.props.pdfExport && invalidPlacement) {
    error(`${path}/props/pdfExport`, 'PDF 下载工具带只允许放在报表的顶层页头');
  }
  if (header.props.pngExport && invalidPlacement) {
    error(`${path}/props/pngExport`, '导出图片只允许放在报表的顶层页头');
  }
}

interface HeaderFilterValidation {
  filters: ReadonlyMap<string, FilterDeclaration>;
  placed: Set<string>;
  error: ErrorReporter;
}

function isDeclaredDateFilter(filter?: FilterDeclaration): filter is DateFilter {
  return filter?.type === 'timePoint' || filter?.type === 'timeRange';
}

function headerFilterErrors(
  header: ReportHeader,
  path: string,
  invalidPlacement: boolean,
  { filters, placed, error }: HeaderFilterValidation,
): void {
  if (!header.props.filterIds) {
    return;
  }
  if (invalidPlacement) {
    error(`${path}/props/filterIds`, '日期工具带只允许放在报表的顶层页头');
  }
  for (const [index, id] of header.props.filterIds.entries()) {
    const ref = `${path}/props/filterIds/${index}`;
    const filter = filters.get(id);
    if (!isDeclaredDateFilter(filter)) {
      error(ref, '页头只能引用已声明的日期筛选器');
    }
    if (isDeclaredDateFilter(filter) && filter.visible === false) {
      error(ref, '页头日期筛选器不能声明为隐藏');
    }
    if (placed.has(id)) {
      error(ref, '一个日期筛选器只能在一个页头出现一次');
    }
    placed.add(id);
  }
}

function hasDateFilterInitialValue(filter: DateFilter): boolean {
  if (filter.default !== undefined || filter.initialParam || filter.availability?.initial) {
    return true;
  }
  return filter.type === 'timeRange' && filter.display === 'modes';
}

function isExplicitMonthRangeFilter(filter: DateFilter): filter is RangeFilter {
  return (
    filter.type === 'timeRange' && filter.display !== 'period' && filter.precision === 'month'
  );
}

function hasInvalidMonthRangeDefault(filter: DateFilter): boolean {
  if (!isExplicitMonthRangeFilter(filter) || filter.default === undefined) {
    return false;
  }
  if (isFinalizationDefault(filter.default)) {
    return false;
  }
  return typeof filter.default === 'string' || !('from' in filter.default);
}

function dateDeclarationErrors(
  page: Page,
  filter: DateFilter,
  path: string,
  error: ErrorReporter,
): void {
  if (filter.type === 'timeRange') {
    periodDeclarationErrors(page, filter, path, error);
  }
  if (filter.required && !hasDateFilterInitialValue(filter)) {
    error(path, '必需日期筛选器需要 default 或 initialParam 初值');
  }
  if (hasInvalidMonthRangeDefault(filter)) {
    error(`${path}/default`, '月份范围使用显式 YYYY-MM 起止值');
  }
}

function periodDeclarationErrors(
  page: Page,
  filter: RangeFilter,
  path: string,
  error: ErrorReporter,
): void {
  if (filter.display !== 'period') {
    if (isPeriodSelection(filter.default) || filter.initialMode || filter.periodModes) {
      error(path, '期间选择只能用于 display=period');
    }
    return;
  }
  if (page.layout !== 'dashboard' && !iocHeaderDeclaration(page)?.filterIds?.includes(filter.id)) {
    error(path, '期间筛选仅支持 Dashboard 顶部筛选或 IOC 页头');
  }
  if (filter.precision === 'datetime') {
    error(path, '期间筛选不支持 datetime');
  }
  if (!filter.initialParam && !isPeriodSelection(filter.default)) {
    error(`${path}/default`, '期间筛选需要期间默认选择或参数初值');
  }
  if (filter.initialParam && !filter.initialMode) {
    error(`${path}/initialMode`, '参数初始化期间筛选必须显式声明模式');
  }
  if (filter.initialMode && !filter.initialParam) {
    error(`${path}/initialMode`, 'initialMode 只用于参数初始化');
  }
  periodModeErrors(filter, path, error);
  periodDefaultErrors(filter, path, error);
}

function periodDefaultErrors(filter: RangeFilter, path: string, error: ErrorReporter): void {
  if (!isPeriodSelection(filter.default)) {
    return;
  }
  try {
    resolvePeriodSelection(
      filter.default,
      new Date(2026, 0, 1),
      filter.precision === 'month' ? 'month' : 'date',
    );
  } catch {
    error(`${path}/default`, '期间默认选择不合法');
  }
}

function queryTimeConfig(query: DqeQueryDefinition): Record<string, unknown> | undefined {
  const filter = ordinaryQuery(query).body.dsl_list[0].filter;
  const value =
    filter && typeof filter === 'object' && !Array.isArray(filter) ? filter.time : undefined;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}

function isDatetimeRangeFilter(declaration?: FilterDeclaration): boolean {
  return declaration?.type === 'timeRange' && declaration.precision === 'datetime';
}

function queryDateFilterErrors(
  query: DqeQueryDefinition,
  path: string,
  filters: ReadonlyMap<string, FilterDeclaration>,
  error: ErrorReporter,
): void {
  const times = Object.entries(query.filterBindings ?? {}).filter(
    ([, b]): boolean => b.target === 'time',
  );
  if (times.length > 1) {
    error(path, '查询时间目标只能由一个筛选器控制', 'QUERY_TIME_MULTIPLE_BINDINGS');
  }
  for (const [filterId, binding] of times) {
    if (binding.target !== 'time') {
      continue;
    }
    const declaration = filters.get(filterId);
    const isObject = isObjectDqeItem(ordinaryQuery(query).body.dsl_list[0]);
    if (binding.queryField && !isObject && isDatetimeRangeFilter(declaration)) {
      error(`${path}/${filterId}`, '字段时间绑定仅支持日或月精度筛选');
    }
    if (binding.queryField || isObject) {
      objectDateFilterErrors(binding, `${path}/${filterId}`, error, isObject, declaration);
    } else {
      boundDateFilterErrors({
        binding,
        declaration,
        config: queryTimeConfig(query),
        path: `${path}/${filterId}`,
        error,
      });
    }
  }
}

function hasFixedTime(config: Record<string, unknown>): boolean {
  return 'start' in config || 'end' in config || 'param' in config;
}

function hasConflictingPeriodConfig(config?: Record<string, unknown>): boolean {
  if (!config) {
    return false;
  }
  return 'period' in config || 'window' in config || hasFixedTime(config);
}

interface BoundDateFilterInput {
  readonly binding: TimeBinding;
  readonly declaration?: FilterDeclaration;
  readonly config?: Record<string, unknown>;
  readonly path: string;
  readonly error: ErrorReporter;
}

function boundDateFilterErrors(input: BoundDateFilterInput): void {
  const { binding, declaration, config, path, error } = input;
  // Dedicated comparison validation owns day-level cutoffs.
  if (binding.periodComparison) {
    return;
  }
  if (binding.periodPolicy) {
    periodPolicyErrors(input);
    return;
  }
  if (declaration?.type === 'timeRange' && declaration.display === 'period') {
    if (!config || config.period !== (declaration.precision === 'month' ? 'month' : 'day')) {
      error(path, '期间筛选需要精度匹配的查询时间配置', 'PERIOD_TIME_PRECISION_MISMATCH');
    }
    if (config && hasFixedTime(config)) {
      error(path, '期间筛选不能另有固定时间来源', 'PERIOD_TIME_FIXED_CONFLICT');
    }
  }
  if (binding.window && declaration?.type === 'timePoint') {
    windowBindingErrors(binding.window, declaration, path, error, config);
    return;
  }
  if (
    declaration?.type === 'timeRange' &&
    declaration.precision === 'month' &&
    config?.period !== 'month'
  ) {
    error(path, '月份范围需要查询 period=month', 'PERIOD_TIME_PRECISION_MISMATCH');
  }
}

function periodPolicyErrors(input: BoundDateFilterInput): void {
  const { binding, declaration, config, path, error } = input;
  if (declaration?.type !== 'timeRange' || declaration.display !== 'period') {
    error(path, '期间策略只能消费 display=period 的期间选择');
  }
  if (binding.window || binding.queryField || binding.valueFormat) {
    error(path, '期间策略不能与时间窗口或对象时间字段混用');
  }
  if (!config) {
    error(path, '期间策略需要保留显式 filter.time 配置', 'PERIOD_POLICY_TIME_REQUIRED');
  }
  if (hasConflictingPeriodConfig(config)) {
    error(
      path,
      '期间策略独占 period/start/end，查询体不能重复声明时间来源',
      'PERIOD_POLICY_TIME_CONFLICT',
    );
  }
}

function windowBindingErrors(
  window: NonNullable<TimeBinding['window']>,
  declaration: Extract<DateFilter, { type: 'timePoint' }>,
  path: string,
  error: ErrorReporter,
  config?: Record<string, unknown>,
): void {
  if (!timeWindowCompatible(declaration.granularity, window)) {
    error(path, '时间窗口单位与筛选器精度不相容');
  }
  if (!config || config.period !== (declaration.granularity === 'month' ? 'month' : 'day')) {
    error(path, '时间窗口需要精度匹配的显式 filter.time.period');
  }
  if (config && hasFixedTime(config)) {
    error(path, '筛选时间窗口不能另有固定时间来源');
  }
}

function periodModeErrors(filter: RangeFilter, path: string, error: ErrorReporter): void {
  if (filter.periodModes) {
    if (new Set(filter.periodModes).size !== filter.periodModes.length) {
      error(`${path}/periodModes`, '期间模式不能重复');
    }
    if (isPeriodSelection(filter.default) && !filter.periodModes.includes(filter.default.mode)) {
      error(`${path}/default/mode`, '默认期间模式必须在 periodModes 中');
    }
    if (filter.initialMode && !filter.periodModes.includes(filter.initialMode)) {
      error(`${path}/initialMode`, '参数初始化期间模式必须在 periodModes 中');
    }
  }
}

function objectDateFilterErrors(
  binding: TimeBinding,
  path: string,
  error: ErrorReporter,
  isObject: boolean,
  declaration?: FilterDeclaration,
): void {
  if (isObjectPeriodBinding(binding) || (isObject && isObjectPeriodRangeBinding(binding))) {
    objectPeriodErrors(binding, path, error, declaration);
    return;
  }
  if (binding.periodPolicy) {
    error(path, '对象查询不支持指标期间策略');
  }
  if (
    binding.window &&
    declaration?.type === 'timePoint' &&
    !timeWindowCompatible(declaration.granularity, binding.window)
  ) {
    error(path, '时间窗口单位与筛选器精度不相容');
  }
}

function objectPeriodErrors(
  binding: TimeBinding,
  path: string,
  error: ErrorReporter,
  declaration?: FilterDeclaration,
): void {
  if (declaration?.type !== 'timeRange' || declaration.display !== 'period') {
    error(path, '对象账期绑定必须消费 display=period；自定义日期范围须声明 queryField/valueFormat');
  }
  const policy = binding.periodPolicy;
  if (!policy) {
    return;
  }
  const periods = policy.kind === 'fixed' ? [policy.period] : policy.supportedPeriods;
  if (periods.includes('day')) {
    error(path, '对象账期策略仅支持 year/quarter/month；日范围须显式绑定时间字段');
  }
}
