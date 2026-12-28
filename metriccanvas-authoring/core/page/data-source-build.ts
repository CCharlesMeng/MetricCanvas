/**
 * 面向 Dashboard 自由 DQE 接数场景的确定性数据源构造算子（`dataSource.build`）：
 * 无需标准 DataContext / PageBuildSpec，直接消费单条 DQE DSL 与可选样本行，
 * 确定性产出 100% 合规且零 `source.initial` 的页面 `dataSources.<id>` 契约，
 * 其 `data.sources` 可直接喂给 `page.bind`。
 */
import { isList, isRecord } from './analysis-types';
import { type TypedError, parsePage, versionPolicy } from '../../../packages/page/src/index';
import { enrichSemanticDiagnostics } from '../../../packages/page/src/validate/semantic-diagnostic-enrichment';
import { formatParseErrorDiagnostics, type PageAdjustment } from './authoring-tolerance';
import { collectDqeDslFilterErrors } from './dqe-filter-guards';
import {
  inferMeasureRateFormat,
  resolveMeasureMoneyCurrency,
  resolvePageCurrency,
  type PageCurrency,
} from './measure-semantics';

export interface FieldHint {
  id?: string;
  label?: string;
  type?: 'string' | 'number' | 'money' | 'boolean' | 'date';
  role?: 'dimension' | 'measure' | 'detail';
  unit?: string;
  currency?: 'CNY' | 'USD';
  format?: string;
  nullable?: boolean;
}

export interface DataSourceBuildInput {
  dataSourceId: string;
  dsl: Record<string, unknown>;
  sampleRows?: Array<Record<string, unknown>>;
  filterBindings?: Record<string, unknown>;
  paramBindings?: Record<string, unknown>;
  paginationMode?: 'none' | 'local' | 'query';
  pageSize?: number;
  resultScope?: 'complete';
  currency?: PageCurrency;
  fieldHints?: Record<string, FieldHint>;
}

export interface DataSourceBuildReceipt {
  status: 'ok' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

interface DeclaredQueryField {
  queryField: string;
  inferredRole: 'dimension' | 'measure';
}

const VALID_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}:\d{2})?/;

function unwrapSingleDsl(
  rawDsl: Record<string, unknown>,
  adjustments: PageAdjustment[],
): { dsl: Record<string, unknown> } | { error: Record<string, unknown> } {
  if (!Array.isArray(rawDsl.dsl_list)) {
    return { dsl: structuredClone(rawDsl) };
  }
  if (rawDsl.dsl_list.length !== 1 || !isRecord(rawDsl.dsl_list[0])) {
    return {
      error: {
        code: 'INVALID_REQUEST',
        path: '/dsl/dsl_list',
        message: 'dsl.dsl_list 必须且只能包含 1 条合法 DQE 查询对象；多条查询请拆分为多个数据源',
      },
    };
  }
  adjustments.push({
    code: 'DSL_LIST_UNWRAPPED',
    path: '/dsl',
    detail: '已自动解包 dsl.dsl_list[0] 并规范嵌套至 source.query.body.dsl_list',
  });
  return { dsl: structuredClone(rawDsl.dsl_list[0]) };
}

function collectDeclaredFields(
  dsl: Record<string, unknown>,
  sampleRows: readonly Record<string, unknown>[],
): DeclaredQueryField[] {
  const result: DeclaredQueryField[] = [];
  const seen = new Set<string>();
  const push = (name: unknown, role: 'dimension' | 'measure'): void => {
    if (typeof name !== 'string' || !name.trim() || seen.has(name)) {
      return;
    }
    seen.add(name);
    result.push({ queryField: name, inferredRole: role });
  };
  if (isList(dsl.output_dims)) {
    for (const dim of dsl.output_dims) {
      push(dim, 'dimension');
    }
  }
  if (isList(dsl.output_metrics)) {
    for (const metric of dsl.output_metrics) {
      push(metric, 'measure');
    }
  }
  if (isList(dsl.output_fields)) {
    for (const field of dsl.output_fields) {
      const inferredType = inferSampleValueType(field, sampleRows);
      push(field, inferredType === 'number' ? 'measure' : 'dimension');
    }
  }
  if (result.length === 0 && sampleRows.length > 0) {
    for (const key of Object.keys(sampleRows[0])) {
      const inferredType = inferSampleValueType(key, sampleRows);
      push(key, inferredType === 'number' ? 'measure' : 'dimension');
    }
  }
  return result;
}

function inferSampleValueType(
  queryField: unknown,
  sampleRows: readonly Record<string, unknown>[],
): 'string' | 'number' | 'boolean' | 'date' | undefined {
  if (typeof queryField !== 'string') {
    return undefined;
  }
  for (const row of sampleRows) {
    const val = row[queryField];
    if (val === null || val === undefined) {
      continue;
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return 'number';
    }
    if (typeof val === 'boolean') {
      return 'boolean';
    }
    if (typeof val === 'string') {
      return ISO_DATE_RE.test(val) ? 'date' : 'string';
    }
  }
  return undefined;
}

function hasNullInSample(
  queryField: string,
  sampleRows: readonly Record<string, unknown>[],
): boolean {
  return sampleRows.some((row): boolean => queryField in row && row[queryField] === null);
}

function slugifyFieldId(
  queryField: string,
  role: 'dimension' | 'measure' | 'detail',
  used: Set<string>,
  counters: { dim: number; metric: number; detail: number },
  hintId?: string,
): string {
  let raw: string | undefined;
  if (typeof hintId === 'string' && VALID_ID_RE.test(hintId)) {
    raw = hintId;
  } else if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(queryField)) {
    raw = queryField
      .replace(/(?<lower>[a-z0-9])(?<upper>[A-Z])/g, '$<lower>-$<upper>')
      .replaceAll('_', '-')
      .toLowerCase();
  } else {
    raw = undefined;
  }
  let candidate = raw;
  if (!candidate || !VALID_ID_RE.test(candidate)) {
    let counterKey: keyof typeof counters;
    if (role === 'measure') {
      counterKey = 'metric';
    } else if (role === 'detail') {
      counterKey = 'detail';
    } else {
      counterKey = 'dim';
    }
    counters[counterKey] += 1;
    candidate = `${counterKey}-${counters[counterKey]}`;
  }
  let unique = candidate;
  let suffix = 2;
  while (used.has(unique)) {
    unique = `${candidate}-${suffix}`;
    suffix += 1;
  }
  used.add(unique);
  return unique;
}

function resolveDefaultFormat(
  queryField: string,
  role: 'dimension' | 'measure' | 'detail',
  type: string,
  hintFormat?: string,
): string | undefined {
  if (hintFormat) {
    return hintFormat;
  }
  if (role !== 'measure' || type !== 'number') {
    return undefined;
  }
  return inferMeasureRateFormat(queryField);
}

function resolveContractNullable(
  queryField: string,
  sampleRows: readonly Record<string, unknown>[],
  hint?: FieldHint,
): boolean | undefined {
  if (hint?.nullable !== undefined) {
    return hint.nullable;
  }
  return sampleRows.length > 0 && hasNullInSample(queryField, sampleRows) ? true : undefined;
}

function resolveContractTypeAndCurrency({
  queryField,
  role,
  sampleType,
  pageCurrency,
  hint,
}: {
  queryField: string;
  role: 'dimension' | 'measure' | 'detail';
  sampleType?: string;
  pageCurrency: PageCurrency;
  hint?: FieldHint;
}): { type: string; currency?: PageCurrency } {
  const defaultType = role === 'measure' ? 'number' : 'string';
  const canInferMoney = role === 'measure' && (sampleType === undefined || sampleType === 'number');
  const moneyCurrency = canInferMoney
    ? resolveMeasureMoneyCurrency(queryField, pageCurrency, {
        type: hint?.type,
        currency: hint?.currency,
        unit: hint?.unit,
        format: hint?.format,
      })
    : undefined;
  if (moneyCurrency) {
    return { type: 'money', currency: moneyCurrency };
  }
  const type = hint?.type ?? sampleType ?? defaultType;
  return type === 'money' ? { type, currency: hint?.currency ?? pageCurrency } : { type };
}

function buildFieldContract(
  item: DeclaredQueryField,
  sampleRows: readonly Record<string, unknown>[],
  pageCurrency: PageCurrency,
  hint?: FieldHint,
): Record<string, unknown> {
  const role = hint?.role ?? item.inferredRole;
  const sampleType = inferSampleValueType(item.queryField, sampleRows);
  const { type, currency } = resolveContractTypeAndCurrency({
    queryField: item.queryField,
    role,
    sampleType,
    pageCurrency,
    hint,
  });
  const contract: Record<string, unknown> = {
    type,
    role,
    label: hint?.label ?? item.queryField,
    queryField: item.queryField,
  };
  if (currency) {
    contract.currency = currency;
  }
  if (hint?.unit) {
    contract.unit = hint.unit;
  }
  const defaultFormat = resolveDefaultFormat(item.queryField, role, type, hint?.format);
  if (defaultFormat) {
    contract.defaultFormat = defaultFormat;
  }
  const nullable = resolveContractNullable(item.queryField, sampleRows, hint);
  if (nullable !== undefined) {
    contract.nullable = nullable;
  }
  return contract;
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function alignQueryPagination(
  dsl: Record<string, unknown>,
  adjustments: PageAdjustment[],
  pageSize?: number,
): { tableHints: Record<string, unknown> } {
  const order = isRecord(dsl.order) ? { ...dsl.order } : {};
  const limit = positiveInt(pageSize) ?? positiveInt(order.limit) ?? 20;
  if (order.offset !== 0 || order.limit !== limit) {
    adjustments.push({
      code: 'QUERY_PAGINATION_ORDER_ALIGNED',
      path: '/source/query/body/dsl_list/0/order',
      detail: `已按查询分页要求对齐 order.offset=0 与 order.limit=${limit}`,
    });
  }
  order.offset = 0;
  order.limit = limit;
  dsl.order = order;
  return {
    tableHints: {
      pagination: { mode: 'query' },
      forbiddenTableProps: ['pagination.pageSize', 'defaultSort'],
      note: '查询分页下 table.props.pagination 仅写 { mode: "query" }（禁止 pageSize 与 defaultSort），页大小由 DQE order.limit 控制',
    },
  };
}

interface PaginationOptions {
  paginationMode: 'none' | 'local' | 'query';
  pageSize?: number;
  requestedScope?: 'complete';
}

function applyPaginationToDsl(
  dsl: Record<string, unknown>,
  options: PaginationOptions,
  adjustments: PageAdjustment[],
): { resultScope?: 'complete'; tableHints: Record<string, unknown> | null } {
  const { paginationMode, pageSize, requestedScope } = options;
  if (paginationMode === 'query') {
    return alignQueryPagination(dsl, adjustments, pageSize);
  }
  if (paginationMode === 'local') {
    if (isRecord(dsl.order) && ('offset' in dsl.order || 'limit' in dsl.order)) {
      const cleanedOrder = { ...dsl.order };
      delete cleanedOrder.offset;
      delete cleanedOrder.limit;
      dsl.order = cleanedOrder;
      adjustments.push({
        code: 'LOCAL_PAGINATION_WINDOW_REMOVED',
        path: '/source/query/body/dsl_list/0/order',
        detail: '本地分页要求完整结果集，已移除 DQE order.offset/limit 分页窗口',
      });
    }
    return {
      resultScope: 'complete',
      tableHints: {
        pagination: { mode: 'local', pageSize: pageSize ?? 20 },
        note: '本地分页已自动为数据源声明 resultScope: "complete"',
      },
    };
  }
  return { resultScope: requestedScope, tableHints: null };
}

function buildSyntheticFilter(
  id: string,
  binding: unknown,
  dslTimePeriod?: string,
): Record<string, unknown> {
  const target = isRecord(binding) ? binding.target : undefined;
  if (target === 'time') {
    if (dslTimePeriod === 'month' || dslTimePeriod === 'day') {
      return { id, type: 'timeRange', precision: dslTimePeriod, label: id };
    }
    return {
      id,
      type: 'timeRange',
      display: 'period',
      precision: 'month',
      label: id,
      required: true,
      default: { mode: 'month' },
    };
  }
  if (target === 'timePoint') {
    return { id, type: 'timePoint', granularity: 'month', label: id };
  }
  if (target === 'boolean') {
    return { id, type: 'boolean', label: id, default: false };
  }
  if (target === 'numberRange') {
    return { id, type: 'numberRange', label: id };
  }
  if (target === 'search') {
    return { id, type: 'search', label: id };
  }
  if (isRecord(binding) && isRecord(binding.levelQueryFields)) {
    const levels = Object.keys(binding.levelQueryFields);
    if (levels.length > 0) {
      return {
        id,
        type: 'dimension',
        dimension: id,
        label: id,
        hierarchy: levels.map((lvl): { id: string; dimension: string; label: string } => ({
          id: lvl,
          dimension: lvl,
          label: lvl,
        })),
        defaultLevel: levels[0],
      };
    }
  }
  return { id, type: 'dimension', dimension: id, label: id };
}

function validateConstructedSource(
  dataSourceId: string,
  dataSource: Record<string, unknown>,
  {
    fields,
    paginationMode,
    filterBindings,
    paramBindings,
    dslTimePeriod,
  }: {
    fields: Record<string, unknown>;
    paginationMode: 'none' | 'local' | 'query';
    filterBindings?: Record<string, unknown>;
    paramBindings?: Record<string, unknown>;
    dslTimePeriod?: string;
  },
): TypedError[] {
  const firstField = Object.keys(fields)[0];
  if (!firstField) {
    return [];
  }
  const syntheticFilters = Object.entries(filterBindings ?? {}).map(
    ([id, binding]): Record<string, unknown> => buildSyntheticFilter(id, binding, dslTimePeriod),
  );
  const syntheticParams =
    paramBindings && Object.keys(paramBindings).length > 0
      ? {
          query: {
            dimensions: Object.keys(paramBindings).map((id): { id: string; dim_name: string } => ({
              id,
              dim_name: id,
            })),
          },
        }
      : undefined;
  let pagination: { mode: 'query' } | { mode: 'local'; pageSize: number } | undefined;
  if (paginationMode === 'query') {
    pagination = { mode: 'query' };
  } else if (paginationMode === 'local') {
    pagination = { mode: 'local', pageSize: 20 };
  } else {
    pagination = undefined;
  }
  const syntheticPage: Record<string, unknown> = {
    schemaVersion: versionPolicy.current,
    id: 'synthetic-source-check',
    layout: 'dashboard',
    ...(syntheticFilters.length > 0 ? { filters: syntheticFilters } : {}),
    ...(syntheticParams ? { params: syntheticParams } : {}),
    dataSources: { [dataSourceId]: dataSource },
    sections: [
      {
        id: 'check',
        components: [
          {
            id: 'check-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: dataSourceId },
            props: {
              ...(pagination ? { pagination } : {}),
              columns: [{ field: firstField, title: firstField }],
            },
          },
        ],
      },
    ],
  };
  const parsed = parsePage(syntheticPage);
  return parsed.ok
    ? []
    : parsed.errors.filter((error): boolean =>
        error.path.startsWith(`/dataSources/${dataSourceId}`),
      );
}

function buildFieldsAndMap(
  declared: readonly DeclaredQueryField[],
  sampleRows: readonly Record<string, unknown>[],
  pageCurrency: PageCurrency,
  fieldHints?: Record<string, FieldHint>,
): { fields: Record<string, unknown>; fieldMap: Record<string, string> } {
  const fields = new Map<string, Record<string, unknown>>();
  const fieldMap = new Map<string, string>();
  const usedIds = new Set<string>();
  const counters = { dim: 0, metric: 0, detail: 0 };
  for (const item of declared) {
    const hint =
      fieldHints && Object.hasOwn(fieldHints, item.queryField)
        ? fieldHints[item.queryField]
        : undefined;
    const fieldId = slugifyFieldId(
      item.queryField,
      hint?.role ?? item.inferredRole,
      usedIds,
      counters,
      hint?.id,
    );
    fields.set(fieldId, buildFieldContract(item, sampleRows, pageCurrency, hint));
    fieldMap.set(item.queryField, fieldId);
  }
  return { fields: Object.fromEntries(fields), fieldMap: Object.fromEntries(fieldMap) };
}

const FIXED_DSL_TIME_KEYS = ['period', 'start', 'end', 'window', 'param'] as const;

function hasPlainPeriodTimeBinding(filterBindings?: Record<string, unknown>): boolean {
  if (!filterBindings) {
    return false;
  }
  return Object.values(filterBindings).some(
    (binding): boolean =>
      isRecord(binding) &&
      binding.target === 'time' &&
      binding.periodComparison === undefined &&
      binding.queryField === undefined &&
      binding.valueFormat === undefined &&
      binding.window === undefined,
  );
}

function alignDslTimeForPeriodBinding(
  dsl: Record<string, unknown>,
  adjustments: PageAdjustment[],
  filterBindings?: Record<string, unknown>,
): void {
  if (!hasPlainPeriodTimeBinding(filterBindings)) {
    return;
  }
  if (!isRecord(dsl.filter)) {
    dsl.filter = { dims: [], metrics: [], time: { is_aggregate: 0 } };
    adjustments.push({
      code: 'PERIOD_FILTER_TIME_INITIALIZED',
      path: '/source/query/body/dsl_list/0/filter/time',
      detail: '绑定期间筛选器时已自动补齐 filter.time: { is_aggregate: 0 }',
    });
    return;
  }
  if (!isRecord(dsl.filter.time)) {
    dsl.filter.time = { is_aggregate: 0 };
    adjustments.push({
      code: 'PERIOD_FILTER_TIME_INITIALIZED',
      path: '/source/query/body/dsl_list/0/filter/time',
      detail: '绑定期间筛选器时已自动补齐 filter.time: { is_aggregate: 0 }',
    });
    return;
  }
  const timeObj = dsl.filter.time;
  const removed = FIXED_DSL_TIME_KEYS.filter((key): boolean => key in timeObj);
  if (removed.length === 0) {
    return;
  }
  for (const key of removed) {
    delete timeObj[key];
  }
  if (!('is_aggregate' in timeObj)) {
    timeObj.is_aggregate = 0;
  }
  adjustments.push({
    code: 'PERIOD_FILTER_FIXED_TIME_STRIPPED',
    path: '/source/query/body/dsl_list/0/filter/time',
    detail: `绑定期间筛选器时已自动剥离查询体 filter.time 中互斥的 ${removed.join('/')}，仅保留 is_aggregate`,
  });
}

function assembleQueryDataSource(
  dsl: Record<string, unknown>,
  fields: Record<string, unknown>,
  input: DataSourceBuildInput,
  resultScope?: 'complete',
): Record<string, unknown> {
  const queryObj: Record<string, unknown> = { language: 'dqe', body: { dsl_list: [dsl] } };
  if (input.filterBindings && Object.keys(input.filterBindings).length > 0) {
    queryObj.filterBindings = structuredClone(input.filterBindings);
  }
  if (input.paramBindings && Object.keys(input.paramBindings).length > 0) {
    queryObj.paramBindings = structuredClone(input.paramBindings);
  }
  return {
    fields,
    source: {
      type: 'query',
      ...(resultScope ? { resultScope } : {}),
      query: queryObj,
    },
  };
}

export function buildDashboardDataSource(input: DataSourceBuildInput): DataSourceBuildReceipt {
  if (typeof input.dataSourceId !== 'string' || !VALID_ID_RE.test(input.dataSourceId)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        {
          code: 'INVALID_REQUEST',
          path: '/dataSourceId',
          message: 'dataSourceId 必须匹配 ^[a-z0-9][a-z0-9-]*$（如 "region-table"）',
        },
      ],
    };
  }
  const adjustments: PageAdjustment[] = [];
  const unwrapped = unwrapSingleDsl(input.dsl, adjustments);
  if ('error' in unwrapped) {
    return { status: 'error', data: {}, diagnostics: [unwrapped.error] };
  }
  const dsl = unwrapped.dsl;
  const dqeFilterErrors = collectDqeDslFilterErrors(dsl, '/dsl');
  if (dqeFilterErrors.length > 0) {
    return {
      status: 'error',
      data: { ok: false, dataSourceId: input.dataSourceId, errors: dqeFilterErrors },
      diagnostics: dqeFilterErrors.map((e): typeof e => ({ ...e })),
    };
  }
  const sampleRows = Array.isArray(input.sampleRows) ? input.sampleRows.filter(isRecord) : [];
  const declared = collectDeclaredFields(dsl, sampleRows);
  if (declared.length === 0) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        {
          code: 'INVALID_REQUEST',
          path: '/dsl',
          message:
            '无法从 dsl 或 sampleRows 识别任何输出字段；请提供 output_dims/output_metrics、output_fields 或 sampleRows',
        },
      ],
    };
  }

  const pageCurrency = resolvePageCurrency(input.currency);
  const { fields, fieldMap } = buildFieldsAndMap(
    declared,
    sampleRows,
    pageCurrency,
    input.fieldHints,
  );
  const paginationMode = input.paginationMode ?? 'none';
  const { resultScope, tableHints } = applyPaginationToDsl(
    dsl,
    { paginationMode, pageSize: input.pageSize, requestedScope: input.resultScope },
    adjustments,
  );
  alignDslTimeForPeriodBinding(dsl, adjustments, input.filterBindings);
  const dataSource = assembleQueryDataSource(dsl, fields, input, resultScope);

  const dslTimePeriod =
    isRecord(dsl.filter) && isRecord(dsl.filter.time) && typeof dsl.filter.time.period === 'string'
      ? dsl.filter.time.period
      : undefined;
  const rawValidationErrors = validateConstructedSource(input.dataSourceId, dataSource, {
    fields,
    paginationMode,
    filterBindings: input.filterBindings,
    paramBindings: input.paramBindings,
    dslTimePeriod,
  });
  const validationErrors = enrichSemanticDiagnostics(rawValidationErrors);
  if (validationErrors.length > 0) {
    return {
      status: 'error',
      data: { ok: false, dataSourceId: input.dataSourceId, dataSource, errors: validationErrors },
      diagnostics: formatParseErrorDiagnostics(validationErrors),
    };
  }

  return {
    status: 'ok',
    data: {
      ok: true,
      dataSourceId: input.dataSourceId,
      dataSource,
      sources: { [input.dataSourceId]: dataSource },
      fieldMap,
      tableHints,
      adjustments,
    },
    diagnostics: [],
  };
}
