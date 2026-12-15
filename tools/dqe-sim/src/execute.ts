import customerActivityInspectionFixtureJson from '../fixtures/customer-activity-inspection.json';
import customerActivityRiskFixtureJson from '../fixtures/customer-activity-risk.json';
import customerActivityRiskTop100FixtureJson from '../fixtures/customer-activity-risk-top100.json';
import flowAnalysisReportFixtureJson from '../fixtures/flow-analysis-report.json';
import { iocHeaderFixture } from '../fixtures/ioc-header-query.mjs';
import { iocNameFilterItem } from '../fixtures/ioc-name-filters.mjs';
import iocOpportunityListFixtureJson from '../fixtures/ioc-opportunity-list.json';
import iocPageDatasetsJson from '../fixtures/ioc-page-datasets.json';
import salesAnalyticsFixture from '../fixtures/sales-analytics.json';
import { executeAuthorizationNorms } from './authorization-norms';
import { executeBusinessDecisionDetails } from './business-decision-details';
import { executeBusinessResultMetrics } from './business-result-metrics';
import { executeBusinessSdt } from './business-sdt';
import { executeChartLocalFilter } from './chart-local-filter';
import {
  type DimensionValueCandidate,
  dimensionValuesFor,
  narrowByParent,
  parentDimensionOf,
} from './dimension-value-surface';
import { executeHierarchySelection } from './hierarchy-selection';
import { executeLoadingStructure } from './loading-structure';
import { executeMultiQueryTable } from './multi-query-table';
import { executeNumericTolerance } from './numeric-tolerance';
import { executeObjectQuery } from './object-query';
import { executeQueryModes } from './query-modes';
import { executeQueryResultWhere } from './query-result-where';
import { executeRecordQueryParams } from './record-query-params';
import { executeRejectionDetails } from './rejection-details';
import { executeRowExpansion } from './row-expansion';
import { runSemanticSurface } from './semantic-surface-execute';
import { sortDqeRows } from './sort';
import { executeStoredCountMeasures } from './stored-count-measures';
import { executeTableEnhancements } from './table-enhancements';
import { executeTableSearchOptions } from './table-search-options';

type JsonRecord = Record<string, unknown>;
type CustomerActivityKey = 'inspection' | 'visit' | 'summit' | 'inactive';

interface DqeTimeRange {
  period: string;
  is_aggregate?: boolean;
  start: string;
  end: string;
}

interface CustomerActivityRiskFixture {
  id: string;
  query: {
    output_metrics: unknown[];
    output_dims: string[];
    time: DqeTimeRange;
    dimensions: Record<string, string[]>;
  };
  rows: JsonRecord[];
}

interface CustomerActivityInspectionFixture {
  nonTopRows: JsonRecord[];
  top100Rows: JsonRecord[];
}

interface FlowAnalysisQueryFixture {
  /** 趋势行的实际年月；独立于月份显示文字。 */
  rowMonths?: string[];
  output_dims: string[];
  output_metrics: string[];
  time: DqeTimeRange;
  filter?: {
    dims?: unknown[];
    metrics?: unknown[];
  };
  order?: JsonRecord;
  rows: JsonRecord[];
}

interface FlowAnalysisReportFixture {
  capturedAt: string;
  queries: Record<string, FlowAnalysisQueryFixture>;
}

interface IocOpportunityListFixture {
  capturedAt: string;
  output_dims: string[];
  output_metrics: string[];
  /** 可参与 `filter.dims` 谓词的列;行里的其余列只作为投影输出。 */
  filterableDims: string[];
  rows: JsonRecord[];
}

export interface DqeSimItemResult {
  code: 'SUCCESS' | 'DQE_SIM_UNSUPPORTED_QUERY';
  data: JsonRecord[];
  total_count: number;
  retDesc?: string;
  dqe: {
    columns: Array<{
      id: string;
      caption: string;
      data_type: 'STRING' | 'NUMBER';
      type: 'dimension' | 'metric';
    }>;
    orders: unknown[];
    limit: number;
    offset: number;
    sql: null;
  };
}

const customerActivityRiskFixtures = [
  customerActivityRiskFixtureJson,
  customerActivityRiskTop100FixtureJson,
] as CustomerActivityRiskFixture[];
const customerActivityInspectionFixture =
  customerActivityInspectionFixtureJson as CustomerActivityInspectionFixture;
const flowAnalysisReportFixture = flowAnalysisReportFixtureJson as FlowAnalysisReportFixture;
/**
 * IOC 四张页面的数据源夹具。机会点清单单独一份(它先落地、且被嵌入测试
 * 宿主直接读),其余三张页面的十四个数据源合在一份里;执行分支对它们
 * 一视同仁,按 output_dims/output_metrics 精确匹配认领。
 */
const iocDatasets: readonly IocOpportunityListFixture[] = [
  iocOpportunityListFixtureJson as IocOpportunityListFixture,
  ...Object.values(
    (iocPageDatasetsJson as { datasets: Record<string, IocOpportunityListFixture> }).datasets,
  ),
];
const inspectionProgressMetrics = [
  'NA客户数',
  '无公司考察客户数',
  '未考察占比',
  '当年未公司考察客户数',
  '当年未考察占比',
];
const inspectionDetailDimensions = ['客户名称', '代表处', '客户责任人', '最近一次公司考察时间'];
const customerActivityKeys: CustomerActivityKey[] = ['inspection', 'visit', 'summit', 'inactive'];
const customerActivityOffices = Array.from(
  { length: 153 },
  (_, index): string => `XX代表处${String(index + 1).padStart(2, '0')}`,
);
const customerActivityLevels = ['卓越', '战略', '核心'];
const customerActivityDetailDimensions = [
  'representative-office',
  'customer-scope',
  'customer-name',
  'customer-level',
  'owner-name',
  'owner-id',
  'last-inspection',
  'last-visit',
  'last-summit',
];

/** Exact demo handlers retain their previous precedence. */
function executeLocalDemo(item: unknown): DqeSimItemResult | undefined {
  for (const execute of [
    executeBusinessResultMetrics,
    executeLoadingStructure,
    executeHierarchySelection,
    executeTableEnhancements,
    executeRejectionDetails,
    executeBusinessDecisionDetails,
    executeRecordQueryParams,
    executeAuthorizationNorms,
    executeObjectQuery,
    iocHeaderFixture,
    executeTableSearchOptions,
    executeRowExpansion,
    executeQueryModes,
    executeStoredCountMeasures,
    executeChartLocalFilter,
    executeNumericTolerance,
    executeMultiQueryTable,
    executeQueryResultWhere,
  ]) {
    const result = execute(item);
    if (result) {
      return result;
    }
  }
}

export function executeDqeItem(item: unknown): DqeSimItemResult {
  item = iocNameFilterItem(item);
  if (
    isRecord(item) &&
    isRecord(item.order) &&
    (item.order.by !== undefined || item.order.orderByField !== undefined)
  ) {
    return unsupported('DQE 不支持 order.by/orderByField；请使用 order_by_field/type');
  }
  const demo = executeLocalDemo(item);
  if (demo) {
    return demo;
  }
  const sdt = executeBusinessSdt(item, process.env.DQE_SDT_SCENARIO);
  if (sdt) {
    return sdt;
  }
  const exactResult = executeExactScenarios(item);
  if (exactResult.code === 'SUCCESS' || !isRecord(item)) {
    return exactResult;
  }
  // 维度候选值查询:只输出一个语义面维度、不取指标(issue #54)。
  const dimensionValuesResult = executeDimensionValuesQuery(item);
  if (dimensionValuesResult) {
    return dimensionValuesResult;
  }
  // 组合式语义面兜底分支:全部精确匹配分支之后才尝试,面外组合保留既有拒答。
  const surface = runSemanticSurface(item);
  if (surface.kind === 'out-of-surface') {
    return exactResult;
  }
  if (surface.kind === 'rejected') {
    return unsupported(surface.reason);
  }
  if (!validOrder(item.order)) {
    return unsupported('order 必须为 {} 或包含非负 offset/正整数 limit');
  }
  return successResult(item, surface.rows, {
    columns: surface.columns,
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  });
}

function executeExactScenarios(item: unknown): DqeSimItemResult {
  if (!isRecord(item)) {
    return unsupported('查询项必须是 JSON 对象');
  }
  const flowAnalysisResult = executeFlowAnalysisReport(item);
  if (flowAnalysisResult) {
    return flowAnalysisResult;
  }
  const iocOpportunityResult = executeIocOpportunityList(item);
  if (iocOpportunityResult) {
    return iocOpportunityResult;
  }
  const fixture = customerActivityRiskFixtures.find(
    (candidate): boolean =>
      equalJson(item.output_metrics, candidate.query.output_metrics) &&
      equalStrings(item.output_dims, candidate.query.output_dims),
  );
  if (!fixture) {
    return (
      executeInspectionRisk(item) ??
      executeCustomerActivityRisk(item) ??
      executeSalesAnalytics(item)
    );
  }
  return executeActivityByLevel(item, fixture);
}

function executeActivityByLevel(
  item: JsonRecord,
  fixture: CustomerActivityRiskFixture,
): DqeSimItemResult {
  if (!isRecord(item.filter)) {
    return unsupported('缺少 filter 对象');
  }
  if (!matchesTime(item.filter.time, fixture.query.time)) {
    return unsupported(`仅支持账期 ${fixture.query.time.start}`);
  }
  if (!equalJson(item.filter.metrics, [])) {
    return unsupported('仅支持 filter.metrics=[]');
  }
  if (!validOrder(item.order)) {
    return unsupported('order 必须为 {} 或包含非负 offset/正整数 limit');
  }
  if (!Array.isArray(item.filter.dims)) {
    return unsupported('filter.dims 必须是数组');
  }
  const dimensions = item.filter.dims.filter(isRecord);
  const expectedDimensionCount = Object.keys(fixture.query.dimensions).length + 1;
  if (
    dimensions.length !== item.filter.dims.length ||
    dimensions.length !== expectedDimensionCount
  ) {
    return unsupported(`仅支持场景定义的 ${expectedDimensionCount} 个维度筛选`);
  }

  for (const [name, expected] of Object.entries(fixture.query.dimensions)) {
    const values = dimensionValues(dimensions, name);
    if (!equalStrings(values, expected)) {
      return unsupported(`仅支持 ${name}=${JSON.stringify(expected)}`);
    }
  }

  const levels = dimensionValues(dimensions, '客户级别');
  if (!levels || levels.length === 0) {
    return unsupported('客户级别至少包含一个值');
  }
  return activityLevelResult(item, fixture, levels);
}

function activityLevelResult(
  item: JsonRecord,
  fixture: CustomerActivityRiskFixture,
  levels: string[],
): DqeSimItemResult {
  const rows = new Map(
    fixture.rows
      .filter((row): boolean => typeof row.客户级别 === 'string')
      .map((row): [string, JsonRecord] => [row.客户级别 as string, row]),
  );
  const unknown = levels.find((level): boolean => !rows.has(level));
  if (unknown) {
    return unsupported(`不支持的客户级别:${unknown}`);
  }

  return successResult(
    item,
    levels.map((level): { [x: string]: unknown } => ({ ...rows.get(level) })),
    metadata(fixture),
  );
}

/**
 * 维度候选值查询(issue #54):`output_dims` 恰好一个语义面维度且
 * `output_metrics` 为空。候选值从语义面声明的维度取值域(闭集)确定性
 * 合成:同名维度跨业务域时取并集去重,声明顺序即输出顺序。候选值是
 * 维度取值域而非某时间窗内的出现值,因此不要求 filter.time。
 * 每行以维度字段承载稳定值,`${dimension}__label` 承载显示名;没有独立
 * 显示名的语义维度仍返回与稳定值相同的显示名。
 * 面外维度返回 undefined,保留既有拒答(适配器据此判定能力不可用)。
 */
function executeDimensionValuesQuery(item: JsonRecord): DqeSimItemResult | undefined {
  const dimensions = stringArray(item.output_dims);
  const metrics = stringArray(item.output_metrics);
  if (!dimensions || dimensions.length !== 1 || !metrics || metrics.length !== 0) {
    return undefined;
  }
  const name = dimensions[0];
  const values = dimensionValuesFor(name);
  if (!values) {
    return undefined;
  }
  let constraints: Array<{ dimension: string; values: string[] }> = [];
  if (item.filter !== undefined) {
    if (!isRecord(item.filter)) {
      return unsupported('候选值查询的 filter 必须是对象');
    }
    if (Object.hasOwn(item.filter, 'metrics') && !equalJson(item.filter.metrics, [])) {
      return unsupported('候选值查询仅支持 filter.metrics=[]');
    }
    const parsed = dimensionValueConstraints(item.filter.dims);
    if ('error' in parsed) {
      return parsed.error;
    }
    constraints = parsed.constraints;
  }
  if (item.order !== undefined && !validOrder(item.order)) {
    return unsupported('order 必须为 {} 或包含非负 offset/正整数 limit');
  }
  const narrowed = narrowDimensionValues(name, values, constraints);
  if ('error' in narrowed) {
    return narrowed.error;
  }
  return successResult(
    item,
    narrowed.values.map((candidate): { [x: string]: string } => ({
      [name]: candidate.value,
      [`${name}__label`]: candidate.label,
    })),
    {
      columns: [
        { id: `dqe-sim.${name}`, caption: name, data_type: 'STRING', type: 'dimension' },
        {
          id: `dqe-sim.${name}__label`,
          caption: `${name}显示名`,
          data_type: 'STRING',
          type: 'dimension',
        },
      ],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  );
}

type FilteredRows = { rows: JsonRecord[] } | { error: DqeSimItemResult };

/**
 * 数值区间谓词:`filter.metrics` 上的比较条目(ADR-0085)。只认封闭的四个
 * 比较算子与单值列表;算子看不懂、指标不在输出里都拒答,不静默放行。
 */
function applyMetricRangeFilters(
  rows: JsonRecord[],
  metrics: unknown,
  known: ReadonlySet<string>,
): FilteredRows {
  if (metrics === undefined) {
    return { rows };
  }
  if (!Array.isArray(metrics)) {
    return { error: unsupported('filter.metrics 必须是数组') };
  }
  const compare: Record<string, (left: number, right: number) => boolean> = {
    '>=': (left, right): boolean => left >= right,
    '<=': (left, right): boolean => left <= right,
    '>': (left, right): boolean => left > right,
    '<': (left, right): boolean => left < right,
  };
  let filtered = rows;
  for (const entry of metrics) {
    if (!isRecord(entry) || typeof entry.metric_name !== 'string') {
      return { error: unsupported('指标筛选格式无效') };
    }
    if (!known.has(entry.metric_name)) {
      return { error: unsupported(`不支持的指标筛选:${entry.metric_name}`) };
    }
    const operator = typeof entry.operator === 'string' ? compare[entry.operator] : undefined;
    if (!operator) {
      return { error: unsupported(`不支持的比较算子:${String(entry.operator)}`) };
    }
    const bounds = Array.isArray(entry.metric_value_list) ? entry.metric_value_list : [];
    if (bounds.length !== 1 || typeof bounds[0] !== 'number') {
      return { error: unsupported(`指标筛选 ${entry.metric_name} 需要单个数值端点`) };
    }
    const bound = bounds[0];
    filtered = filtered.filter((row): boolean => {
      const value = row[entry.metric_name as string];
      return typeof value === 'number' && operator(value, bound);
    });
  }
  return { rows: filtered };
}

/** 候选值查询的级联约束:形状不合法直接拒答,不静默丢弃一条约束。 */
function dimensionValueConstraints(
  dims: unknown,
): { constraints: Array<{ dimension: string; values: string[] }> } | { error: DqeSimItemResult } {
  if (dims === undefined) {
    return { constraints: [] };
  }
  if (!Array.isArray(dims)) {
    return { error: unsupported('候选值查询的 filter.dims 必须是数组') };
  }
  const constraints: Array<{ dimension: string; values: string[] }> = [];
  for (const entry of dims) {
    if (!isRecord(entry) || typeof entry.dim_name !== 'string') {
      return { error: unsupported('候选值查询的级联约束格式无效') };
    }
    const values = stringArray(entry.dim_value_list);
    if (!values) {
      return {
        error: unsupported(`级联约束 ${entry.dim_name} 必须是字符串数组`),
      };
    }
    constraints.push({ dimension: entry.dim_name, values });
  }
  return { constraints };
}

/**
 * 按级联约束收窄候选值。约束的维度必须是目标维度登记过的上游,否则拒答:
 * 忽略一条看不懂的约束会把全量候选值当成"收窄后的结果"送回去。
 */
function narrowDimensionValues(
  name: string,
  values: readonly DimensionValueCandidate[],
  constraints: Array<{ dimension: string; values: string[] }>,
): { values: readonly DimensionValueCandidate[] } | { error: DqeSimItemResult } {
  let narrowed = values;
  for (const constraint of constraints) {
    if (constraint.values.length === 0) {
      continue;
    }
    if (parentDimensionOf(name) !== constraint.dimension) {
      return {
        error: unsupported(`维度 ${name} 不接受来自 ${constraint.dimension} 的级联约束`),
      };
    }
    narrowed = narrowByParent(name, narrowed, constraint.values);
  }
  return { values: narrowed };
}

function executeFlowAnalysisReport(item: JsonRecord): DqeSimItemResult | undefined {
  const query = Object.values(flowAnalysisReportFixture.queries).find(
    (candidate): boolean =>
      equalStrings(item.output_dims, candidate.output_dims) &&
      equalStrings(item.output_metrics, candidate.output_metrics),
  );
  if (!query) {
    return undefined;
  }
  if (!isRecord(item.filter)) {
    return unsupported('流水分析报告查询缺少 filter 对象');
  }
  const expectedMetrics = reportFilter(query, 'metrics');
  const expectedDims = reportFilter(query, 'dims');
  if (!equalJson(item.filter.metrics, expectedMetrics)) {
    return unsupported('流水分析报告 filter.metrics 与已验证查询不一致');
  }
  // 参数报告走受控扩展：样本属于北京代表处及夹具注明的期间。
  // 接受合法但无样本的条件并返回空，不能把旧行换个日期冒充新数据。
  const office = reportOffice(item.filter.dims);
  if (office !== undefined && (expectedDims === undefined || equalJson(expectedDims, []))) {
    return officeReport(item, query, office, item.filter.time);
  }
  if (!equalJson(item.filter.dims, expectedDims)) {
    return unsupported('流水分析报告 filter.dims 与已验证查询不一致');
  }
  if (!matchesTime(item.filter.time, query.time)) {
    return unsupported(`流水分析报告仅支持账期 ${query.time.start} 至 ${query.time.end}`);
  }
  if (query.order ? !equalJson(item.order, query.order) : !validOrder(item.order)) {
    return unsupported('order 必须为 {} 或包含非负 offset/正整数 limit');
  }
  return successResult(
    item,
    query.rows.map((row): { [x: string]: unknown } => ({ ...row })),
    flowAnalysisMetadata(query),
  );
}

function reportFilter(
  query: FlowAnalysisQueryFixture,
  key: 'metrics' | 'dims',
): unknown[] | undefined {
  if (query.filter && !Object.hasOwn(query.filter, key)) {
    return undefined;
  }
  return query.filter?.[key] ?? [];
}

function reportOffice(dims: unknown): string | undefined {
  if (!Array.isArray(dims) || dims.length !== 1 || !isRecord(dims[0])) {
    return undefined;
  }
  const dimension = dims[0];
  if (
    dimension.dim_name !== '代表处' ||
    !Object.keys(dimension).every((key): boolean => ['dim_name', 'dim_value_list'].includes(key))
  ) {
    return undefined;
  }
  const values = dimension.dim_value_list;
  return Array.isArray(values) &&
    values.length === 1 &&
    typeof values[0] === 'string' &&
    values[0].length > 0
    ? values[0]
    : undefined;
}

function officeReport(
  item: JsonRecord,
  query: FlowAnalysisQueryFixture,
  office: string,
  time: unknown,
): DqeSimItemResult {
  const month = (v: unknown): v is string =>
    typeof v === 'string' && /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/.test(v);
  if (
    !isRecord(time) ||
    !month(time.start) ||
    !month(time.end) ||
    time.start > time.end ||
    !matchesTime(time, { ...query.time, start: time.start, end: time.end })
  ) {
    return unsupported('参数报告要求有效且有序的月份范围，并保留既有聚合粒度');
  }
  if (query.order ? !equalJson(item.order, query.order) : !validOrder(item.order)) {
    return unsupported('流水分析报告排序与已验证查询不一致');
  }
  const rows = officeReportRows(query, office, time.start, time.end);
  return successResult(
    item,
    rows.map((row): { [x: string]: unknown } => ({ ...row })),
    flowAnalysisMetadata(query),
  );
}

function officeReportRows(
  query: FlowAnalysisQueryFixture,
  office: string,
  start: string,
  end: string,
): JsonRecord[] {
  const normalizeMonth = (v: string): string =>
    /^\d{6}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4)}` : v;
  const hasSample =
    office === '北京代表处' &&
    start === normalizeMonth(query.time.start) &&
    end === normalizeMonth(query.time.end);
  // 非聚合趋势按显式年月筛选已有行；跨年和缺失月份不补造、不换期。
  if (office === '北京代表处' && query.time.is_aggregate === false && query.rowMonths) {
    return query.rows.filter((_, index): boolean => {
      const rowMonth = query.rowMonths?.[index];
      return rowMonth !== undefined && rowMonth >= start && rowMonth <= end;
    });
  }
  return hasSample ? query.rows : [];
}

/**
 * IOC 机会点清单:页面数据源把筛选器下推为 `filter.dims` 谓词后走这一支。
 *
 * 行存放的是采集副本,另带各级区域编码等谓词列;返回只投影
 * `output_dims`/`output_metrics`,谓词列不外溢。层级区域筛选器按当前层级
 * 送来不同的 `dim_name`(geo_pc_code / region_dept_code / rep_office_code),
 * 这里据此各自命中——这正是层级绑定逐级声明谓词字段要验的东西。
 */
function executeIocOpportunityList(item: JsonRecord): DqeSimItemResult | undefined {
  const fixture = iocDatasets.find(
    (candidate): boolean =>
      equalStrings(item.output_dims, candidate.output_dims) &&
      equalStrings(item.output_metrics, candidate.output_metrics),
  );
  if (!fixture) {
    return undefined;
  }
  if (!isRecord(item.filter)) {
    return unsupported('机会点清单缺少 filter 对象');
  }
  if (!Array.isArray(item.filter.dims)) {
    return unsupported('filter.dims 必须是数组');
  }
  if (!validOrder(item.order)) {
    return unsupported('order 必须为 {} 或包含非负 offset/正整数 limit');
  }
  const filtered = filterOpportunityDimensions(fixture, item.filter.dims);
  if ('error' in filtered) {
    return filtered.error;
  }
  const sorted = sortDqeRows(filtered.rows, item.order, [
    ...fixture.output_dims,
    ...fixture.output_metrics,
  ]);
  if (!sorted) {
    return unsupported('排序须使用已输出字段的 order_by_field/type 单字段格式');
  }
  const metricFiltered = applyMetricRangeFilters(
    sorted,
    item.filter.metrics,
    new Set(fixture.output_metrics),
  );
  if ('error' in metricFiltered) {
    return metricFiltered.error;
  }
  const rows = metricFiltered.rows;
  const projected = rows.map((row): { [k: string]: {} | null } =>
    Object.fromEntries(
      [...fixture.output_dims, ...fixture.output_metrics].map((field): [string, {} | null] => [
        field,
        row[field] ?? null,
      ]),
    ),
  );
  return successResult(item, projected, {
    columns: [
      ...fixture.output_dims.map(
        (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'STRING' as const,
          type: 'dimension' as const,
        }),
      ),
      ...fixture.output_metrics.map(
        (caption): { id: string; caption: string; data_type: 'NUMBER'; type: 'metric' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'NUMBER' as const,
          type: 'metric' as const,
        }),
      ),
    ],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  });
}

function filterOpportunityDimensions(
  fixture: IocOpportunityListFixture,
  dimensions: unknown[],
): FilteredRows {
  const filterable = new Set([...fixture.filterableDims, ...fixture.output_dims]);
  let rows = fixture.rows;
  for (const entry of dimensions) {
    if (!isRecord(entry) || typeof entry.dim_name !== 'string') {
      return { error: unsupported('维度筛选格式无效') };
    }
    const name = entry.dim_name;
    if (!filterable.has(name)) {
      return { error: unsupported(`机会点清单不支持的维度筛选:${name}`) };
    }
    const values = stringArray(entry.dim_value_list);
    if (!values) {
      return { error: unsupported(`维度筛选 ${name} 必须是字符串数组`) };
    }
    if (values.length === 0) {
      continue;
    }
    // 带 operator 的维度谓词是表头区间筛选(ADR-0086);不带即集合包含。
    if (entry.operator !== undefined) {
      if (values.length !== 1) {
        return { error: unsupported(`维度区间筛选 ${name} 需要单个端点`) };
      }
      const bound = values[0];
      let passes: ((value: string) => boolean) | undefined;
      if (entry.operator === '>=') {
        passes = (value: string): boolean => value >= bound;
      } else if (entry.operator === '<=') {
        passes = (value: string): boolean => value <= bound;
      } else {
        passes = undefined;
      }
      if (!passes) {
        return { error: unsupported(`不支持的维度比较算子:${String(entry.operator)}`) };
      }
      rows = rows.filter((row): boolean => passes(String(row[name] ?? '')));
      continue;
    }
    rows = rows.filter((row): boolean => values.includes(String(row[name] ?? '')));
  }
  return { rows };
}

function flowAnalysisMetadata(query: FlowAnalysisQueryFixture): DqeSimItemResult['dqe'] {
  return {
    columns: [
      ...query.output_dims.map(
        (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'STRING' as const,
          type: 'dimension' as const,
        }),
      ),
      ...query.output_metrics.map(
        (
          caption,
        ): { id: string; caption: string; data_type: 'STRING' | 'NUMBER'; type: 'metric' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: query.rows.some((row): boolean => typeof row[caption] === 'string')
            ? ('STRING' as const)
            : ('NUMBER' as const),
          type: 'metric' as const,
        }),
      ),
    ],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  };
}

function executeInspectionRisk(item: JsonRecord): DqeSimItemResult | undefined {
  if (
    equalStrings(item.output_dims, ['代表处']) &&
    equalStrings(item.output_metrics, inspectionProgressMetrics)
  ) {
    return executeInspectionProgress(item);
  }
  if (
    equalStrings(item.output_dims, inspectionDetailDimensions) &&
    equalStrings(item.output_metrics, [])
  ) {
    return executeInspectionDetail(item);
  }
  return undefined;
}

function executeInspectionProgress(item: JsonRecord): DqeSimItemResult {
  if (!isRecord(item.filter) || !equalJson(item.filter.metrics, [])) {
    return unsupported('公司考察进展要求 filter.metrics=[]');
  }
  if (
    !matchesTime(item.filter.time, {
      period: 'month',
      is_aggregate: true,
      start: '2026-01-01',
      end: '2026-06-01',
    })
  ) {
    return unsupported('公司考察进展仅支持 2026-01-01 至 2026-06-01');
  }
  if (!Array.isArray(item.filter.dims) || !validOrder(item.order)) {
    return unsupported('公司考察进展筛选或排序格式无效');
  }
  const dimensions = item.filter.dims.filter(isRecord);
  if (dimensions.length !== 3 || dimensions.length !== item.filter.dims.length) {
    return unsupported('公司考察进展要求三个维度筛选');
  }
  if (!equalStrings(dimensionValues(dimensions, '地区部'), ['中国地区部'])) {
    return unsupported('公司考察进展仅支持中国地区部');
  }
  if (!equalStrings(dimensionValues(dimensions, '活动类型'), ['公司考察'])) {
    return unsupported('公司考察进展仅支持活动类型=公司考察');
  }
  const top100 = dimensionValues(dimensions, '是否TOP100项目客户');
  if (!top100 || top100.length !== 1 || !['是', '否'].includes(top100[0])) {
    return unsupported('是否TOP100项目客户必须为是或否');
  }
  const rows =
    top100[0] === '是'
      ? customerActivityInspectionFixture.top100Rows
      : customerActivityInspectionFixture.nonTopRows;
  return successResult(
    item,
    rows.map((row): { [x: string]: unknown } => ({ ...row })),
    inspectionMetadata(),
  );
}

function executeInspectionDetail(item: JsonRecord): DqeSimItemResult {
  if (!isRecord(item.filter) || !equalJson(item.filter.metrics, [])) {
    return unsupported('公司考察明细要求 filter.metrics=[]');
  }
  if (
    !matchesTime(item.filter.time, {
      period: 'month',
      is_aggregate: true,
      start: '2026-07',
      end: '2026-07',
    })
  ) {
    return unsupported('公司考察明细仅支持账期 2026-07');
  }
  if (!Array.isArray(item.filter.dims) || !validOrder(item.order)) {
    return unsupported('公司考察明细筛选或排序格式无效');
  }
  const dimensions = item.filter.dims.filter(isRecord);
  if (dimensions.length !== 3 || dimensions.length !== item.filter.dims.length) {
    return unsupported('公司考察明细要求代表处、TOP100标记和截止日期');
  }
  const office = dimensionValues(dimensions, '代表处')?.[0];
  const top100 = dimensionValues(dimensions, '是否TOP100项目客户')?.[0];
  const cutoff = dimensionValues(dimensions, '最近一次公司考察时间')?.[0];
  const cutoffFilter = dimensions.find(
    (entry): boolean => entry.dim_name === '最近一次公司考察时间',
  );
  if (!office || !['是', '否'].includes(top100 ?? '')) {
    return unsupported('公司考察明细的代表处和TOP100标记无效');
  }
  if (!cutoff || !['2024-01-01', '2026-01-01'].includes(cutoff) || cutoffFilter?.operator !== '<') {
    return unsupported('公司考察明细截止日期必须使用 < 运算符');
  }
  const rows = inspectionDetailRows(office, top100 === '是', cutoff);
  return successResult(item, rows, inspectionDetailMetadata());
}

function inspectionDetailRows(office: string, top100: boolean, cutoff: string): JsonRecord[] {
  const progressRows = top100
    ? customerActivityInspectionFixture.top100Rows
    : customerActivityInspectionFixture.nonTopRows;
  const progress = progressRows.find((row): boolean => row.代表处 === office);
  const countField = cutoff === '2024-01-01' ? '无公司考察客户数' : '当年未公司考察客户数';
  const count = typeof progress?.[countField] === 'number' ? Number(progress[countField]) : 0;
  return Array.from(
    { length: count },
    (
      _,
      index,
    ): {
      客户名称: string;
      代表处: string;
      客户责任人: string;
      最近一次公司考察时间: string | null;
    } => ({
      客户名称: `${office}客户${String(index + 1).padStart(3, '0')}`,
      代表处: office,
      客户责任人: `客户责任人${(index % 8) + 1} ${String(10900001 + index)}`,
      最近一次公司考察时间:
        index % 4 === 3
          ? null
          : `${cutoff === '2024-01-01' ? '2023' : '2025'}-${String((index % 12) + 1).padStart(2, '0')}-01`,
    }),
  );
}

function inspectionMetadata(): DqeSimItemResult['dqe'] {
  return {
    columns: [
      {
        id: 'dqe-sim.代表处',
        caption: '代表处',
        data_type: 'STRING',
        type: 'dimension',
      },
      ...inspectionProgressMetrics.map(
        (
          caption,
        ): { id: string; caption: string; data_type: 'STRING' | 'NUMBER'; type: 'metric' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: caption.includes('占比') ? ('STRING' as const) : ('NUMBER' as const),
          type: 'metric' as const,
        }),
      ),
    ],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  };
}

function inspectionDetailMetadata(): DqeSimItemResult['dqe'] {
  return {
    columns: inspectionDetailDimensions.map(
      (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
        id: `dqe-sim.${caption}`,
        caption,
        data_type: 'STRING' as const,
        type: 'dimension' as const,
      }),
    ),
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  };
}

function executeCustomerActivityRisk(item: JsonRecord): DqeSimItemResult | undefined {
  const dimensions = stringArray(item.output_dims);
  const metrics = stringArray(item.output_metrics);
  if (!dimensions || !metrics) {
    return undefined;
  }

  const annualKey = customerActivityKeys.find(
    (key): boolean =>
      key !== 'inactive' &&
      equalStrings(dimensions, []) &&
      equalStrings(metrics, [
        `${key}-annual-count`,
        `${key}-monthly-change`,
        `${key}-completion-rate`,
      ]),
  );
  if (annualKey) {
    const rejected = validateCustomerActivityEnvelope(item, []);
    if (rejected) {
      return rejected;
    }
    return customerActivitySuccess(item, [
      {
        [`${annualKey}-annual-count`]: 2000,
        [`${annualKey}-monthly-change`]: annualKey === 'summit' ? 888 : -888,
        [`${annualKey}-completion-rate`]: 98.2,
      },
    ]);
  }

  const progressKey = customerActivityKeys.find(
    (key): boolean =>
      equalStrings(dimensions, ['representative-office']) &&
      equalStrings(metrics, progressMetrics(key)),
  );
  if (progressKey) {
    const rejected = validateCustomerActivityEnvelope(item, []);
    if (rejected) {
      return rejected;
    }
    return customerActivitySuccess(item, progressRows(progressKey));
  }

  const detailKey = customerActivityKeys.find(
    (key): boolean =>
      equalStrings(dimensions, customerActivityDetailDimensions) &&
      equalStrings(metrics, [`${key}-detail-row`]),
  );
  if (detailKey) {
    return activityDetailResult(item, detailKey, metrics[0]);
  }

  const topKey = customerActivityKeys.find(
    (key): boolean =>
      equalStrings(dimensions, customerActivityDetailDimensions) &&
      (equalStrings(metrics, [`${key}-na-top-row`]) ||
        equalStrings(metrics, [`${key}-project-top-row`])),
  );
  if (topKey) {
    return activityTopResult(item, topKey, metrics[0]);
  }

  return undefined;
}

function activityDetailResult(
  item: JsonRecord,
  detailKey: CustomerActivityKey,
  metric: string,
): DqeSimItemResult {
  const filters = customerActivityFilters(item);
  if ('error' in filters) {
    return filters.error;
  }
  const office = filters.values['representative-office']?.[0] ?? customerActivityOffices[0];
  const scope = filters.values['customer-scope']?.[0] ?? 'NA';
  return customerActivitySuccess(item, detailRows(detailKey, metric, office, scope));
}

function activityTopResult(
  item: JsonRecord,
  topKey: CustomerActivityKey,
  metric: string,
): DqeSimItemResult {
  const rejected = validateCustomerActivityEnvelope(item, []);
  if (rejected) {
    return rejected;
  }
  const project = metric.endsWith('-project-top-row');
  return customerActivitySuccess(
    item,
    detailRows(
      topKey,
      metric,
      project ? customerActivityOffices[2] : customerActivityOffices[1],
      project ? 'TOP100' : 'NA',
    ).slice(0, 10),
  );
}

function progressMetrics(key: CustomerActivityKey): string[] {
  return [
    `${key}-na-total`,
    `${key}-na-missing`,
    `${key}-na-missing-rate`,
    `${key}-na-year-missing`,
    `${key}-na-year-missing-rate`,
    `${key}-top-total`,
    `${key}-top-missing`,
    `${key}-top-missing-rate`,
    `${key}-top-year-missing`,
    `${key}-top-year-missing-rate`,
  ];
}

function progressRows(key: CustomerActivityKey): JsonRecord[] {
  const activityOffset = customerActivityKeys.indexOf(key) * 7;
  return customerActivityOffices.map(
    (office, index): { [x: string]: string | number; 'representative-office': string } => {
      const naTotal = 1320 + ((index * 37 + activityOffset) % 780);
      const naMissing = 180 + ((index * 29 + activityOffset) % 540);
      const naYearMissing = 90 + ((index * 17 + activityOffset) % 320);
      const topTotal = 640 + ((index * 23 + activityOffset) % 480);
      const topMissing = 80 + ((index * 19 + activityOffset) % 260);
      const topYearMissing = 40 + ((index * 13 + activityOffset) % 180);
      return {
        'representative-office': office,
        [`${key}-na-total`]: naTotal,
        [`${key}-na-missing`]: naMissing,
        [`${key}-na-missing-rate`]: Number(((naMissing / naTotal) * 100).toFixed(1)),
        [`${key}-na-year-missing`]: naYearMissing,
        [`${key}-na-year-missing-rate`]: Number(((naYearMissing / naTotal) * 100).toFixed(1)),
        [`${key}-top-total`]: topTotal,
        [`${key}-top-missing`]: topMissing,
        [`${key}-top-missing-rate`]: Number(((topMissing / topTotal) * 100).toFixed(1)),
        [`${key}-top-year-missing`]: topYearMissing,
        [`${key}-top-year-missing-rate`]: Number(((topYearMissing / topTotal) * 100).toFixed(1)),
      };
    },
  );
}

function detailRows(
  key: CustomerActivityKey,
  metric: string,
  office: string,
  scope: string,
): JsonRecord[] {
  type InspectionRow = {
    [x: string]: string | number;
    'customer-name': string;
    'customer-level': string;
    'representative-office': string;
    'customer-scope': string;
    'owner-name': string;
    'owner-id': string;
    'last-inspection': string;
    'last-visit': string;
    'last-summit': string;
  };
  return Array.from({ length: 153 }, (_, index): InspectionRow => {
    const sequence = index + 1;
    return {
      [metric]: sequence,
      'customer-name': `XX客户名称${String(sequence).padStart(3, '0')}`,
      'customer-level': customerActivityLevels[index % customerActivityLevels.length],
      'representative-office': office,
      'customer-scope': scope,
      'owner-name': '李四',
      'owner-id': `00${String(123456 + (index % 20)).padStart(6, '0')}`,
      'last-inspection': key === 'inspection' && sequence % 5 === 0 ? '无考察' : 'XXXX',
      'last-visit': 'XXXX',
      'last-summit': 'XXXX',
    };
  });
}

function customerActivityFilters(
  item: JsonRecord,
): { values: Record<string, string[]> } | { error: DqeSimItemResult } {
  if (!isRecord(item.filter) || !equalJson(item.filter.metrics, [])) {
    return { error: unsupported('仅支持 filter.metrics=[]') };
  }
  if (!validOrder(item.order)) {
    return { error: unsupported('order 必须为 {} 或包含非负 offset/正整数 limit') };
  }
  if (!Array.isArray(item.filter.dims)) {
    return { error: unsupported('filter.dims 必须是数组') };
  }
  const values: Record<string, string[]> = {};
  for (const entry of item.filter.dims) {
    if (!isRecord(entry) || typeof entry.dim_name !== 'string') {
      return { error: unsupported('维度筛选格式无效') };
    }
    if (entry.dim_name !== 'representative-office' && entry.dim_name !== 'customer-scope') {
      return { error: unsupported(`不支持的维度筛选:${entry.dim_name}`) };
    }
    const dimensionValues = stringArray(entry.dim_value_list);
    if (!dimensionValues || dimensionValues.length === 0) {
      return {
        error: unsupported(`维度筛选 ${entry.dim_name} 必须是非空字符串数组`),
      };
    }
    values[entry.dim_name] = dimensionValues;
  }
  return { values };
}

function validateCustomerActivityEnvelope(
  item: JsonRecord,
  expectedDimensions: string[],
): DqeSimItemResult | undefined {
  const filters = customerActivityFilters(item);
  if ('error' in filters) {
    return filters.error;
  }
  return equalStrings(Object.keys(filters.values), expectedDimensions)
    ? undefined
    : unsupported(`仅支持维度筛选 ${JSON.stringify(expectedDimensions)}`);
}

function customerActivitySuccess(item: JsonRecord, data: JsonRecord[]): DqeSimItemResult {
  const dimensions = stringArray(item.output_dims) ?? [];
  const metrics = stringArray(item.output_metrics) ?? [];
  return successResult(item, data, {
    columns: [
      ...dimensions.map(
        (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'STRING' as const,
          type: 'dimension' as const,
        }),
      ),
      ...metrics.map(
        (caption): { id: string; caption: string; data_type: 'NUMBER'; type: 'metric' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'NUMBER' as const,
          type: 'metric' as const,
        }),
      ),
    ],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  });
}

function executeSalesAnalytics(item: JsonRecord): DqeSimItemResult {
  const fields = salesFields(item);
  if (!fields) {
    return unsupported('不支持的 output_metrics/output_dims 组合');
  }
  if (!isRecord(item.filter) || !Array.isArray(item.filter.dims)) {
    return unsupported('filter.dims 必须是数组');
  }
  if (!validOrder(item.order)) {
    return unsupported('order 必须为 {} 或包含非负 offset/正整数 limit');
  }
  const filtered = filterSalesRows(item.filter.dims, item.filter.time);
  if ('error' in filtered) {
    return filtered.error;
  }
  const { dimensions, metrics } = fields;
  const data = groupSalesRows(filtered.rows, dimensions, metrics);
  return successResult(item, data, {
    columns: [
      ...dimensions.map(
        (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'STRING' as const,
          type: 'dimension' as const,
        }),
      ),
      ...metrics.map(
        (caption): { id: string; caption: string; data_type: 'NUMBER'; type: 'metric' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'NUMBER' as const,
          type: 'metric' as const,
        }),
      ),
    ],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  });
}

function salesFields(item: JsonRecord): { dimensions: string[]; metrics: string[] } | undefined {
  const dimensions = stringArray(item.output_dims);
  const rawMetrics = Array.isArray(item.output_metrics) ? item.output_metrics : undefined;
  const metrics = rawMetrics?.flatMap((metric): string[] => {
    const name = outputMetricName(metric);
    return name ? [name] : [];
  });
  const supportedDimensions = new Set(['mtime', 'region', 'channel', 'city']);
  const supportedMetrics = new Set(['gmv', 'order-count']);
  if (
    !dimensions ||
    !metrics ||
    rawMetrics?.length !== metrics.length ||
    dimensions.some((field): boolean => !supportedDimensions.has(field)) ||
    metrics.some((field): boolean => !supportedMetrics.has(field))
  ) {
    return undefined;
  }
  return { dimensions, metrics };
}

function filterSalesRows(dimensions: unknown[], time: unknown): FilteredRows {
  let rows = salesAnalyticsFixture.rows as JsonRecord[];
  for (const entry of dimensions) {
    if (!isRecord(entry) || typeof entry.dim_name !== 'string') {
      return { error: unsupported('维度筛选格式无效') };
    }
    const dimensionName = entry.dim_name;
    const values = stringArray(entry.dim_value_list);
    if (!values) {
      return { error: unsupported(`维度筛选 ${dimensionName} 必须是字符串数组`) };
    }
    rows = rows.filter((row): boolean => values.includes(String(row[dimensionName] ?? '')));
  }
  if (isRecord(time)) {
    const start = typeof time.start === 'string' ? time.start : '';
    const end = typeof time.end === 'string' ? time.end : '';
    rows = rows.filter((row): boolean => {
      const value = String(row.mtime ?? '');
      return (!start || value >= start) && (!end || value <= end);
    });
  }

  return { rows };
}

function groupSalesRows(rows: JsonRecord[], dimensions: string[], metrics: string[]): JsonRecord[] {
  const grouped = new Map<string, JsonRecord>();
  for (const row of rows) {
    const key = JSON.stringify(dimensions.map((field): unknown => row[field]));
    const target =
      grouped.get(key) ??
      Object.fromEntries(dimensions.map((field): [string, unknown] => [field, row[field]]));
    for (const metric of metrics) {
      target[metric] = Number(target[metric] ?? 0) + Number(row[metric] ?? 0);
    }
    grouped.set(key, target);
  }
  return [...grouped.values()];
}

function unsupported(retDesc: string): DqeSimItemResult {
  return {
    code: 'DQE_SIM_UNSUPPORTED_QUERY',
    retDesc,
    data: [],
    total_count: 0,
    dqe: emptyMetadata(),
  };
}

function successResult(
  item: JsonRecord,
  data: JsonRecord[],
  dqe: DqeSimItemResult['dqe'],
): DqeSimItemResult {
  const page = pageOrder(item.order, data.length);
  return {
    code: 'SUCCESS',
    data: data.slice(page.offset, page.offset + page.limit),
    total_count: data.length,
    dqe: {
      ...dqe,
      limit: page.paginated ? page.limit : -1,
      offset: page.paginated ? page.offset : -1,
    },
  };
}

/**
 * `order` 承载分页与排序两件事(ADR-0086):分页要么整体缺席,要么 offset
 * 与 limit 成对且合法;单字段排序的形状由 `sortDqeRows` 单独判定。
 */
function validOrder(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  const paginated = Object.hasOwn(value, 'offset') || Object.hasOwn(value, 'limit');
  if (!paginated) {
    return true;
  }
  return (
    Number.isInteger(value.offset) &&
    Number(value.offset) >= 0 &&
    Number.isInteger(value.limit) &&
    Number(value.limit) > 0
  );
}

function pageOrder(
  value: unknown,
  rowCount: number,
): { offset: number; limit: number; paginated: boolean } {
  // 只声明了排序没声明分页时,整份结果都要返回(ADR-0086)。
  if (!isRecord(value) || !Object.hasOwn(value, 'limit')) {
    return { offset: 0, limit: rowCount, paginated: false };
  }
  return {
    offset: Number(value.offset),
    limit: Number(value.limit),
    paginated: true,
  };
}

function metadata(fixture: CustomerActivityRiskFixture): DqeSimItemResult['dqe'] {
  return {
    columns: [
      ...fixture.query.output_dims.map(
        (caption): { id: string; caption: string; data_type: 'STRING'; type: 'dimension' } => ({
          id: `dqe-sim.${caption}`,
          caption,
          data_type: 'STRING' as const,
          type: 'dimension' as const,
        }),
      ),
      ...fixture.query.output_metrics.flatMap(
        (metric): Array<{ id: string; caption: string; data_type: 'NUMBER'; type: 'metric' }> => {
          const caption = outputMetricName(metric);
          return caption === undefined
            ? []
            : [
                {
                  id: `dqe-sim.${caption}`,
                  caption,
                  data_type: 'NUMBER' as const,
                  type: 'metric' as const,
                },
              ];
        },
      ),
    ],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  };
}

function emptyMetadata(): DqeSimItemResult['dqe'] {
  return {
    columns: [],
    orders: [],
    limit: -1,
    offset: -1,
    sql: null,
  };
}

function outputMetricName(metric: unknown): string | undefined {
  if (typeof metric === 'string') {
    return metric;
  }
  return isRecord(metric) && typeof metric.alias === 'string' ? metric.alias : undefined;
}

function matchesTime(value: unknown, expected: DqeTimeRange): boolean {
  return (
    isRecord(value) &&
    value.period === expected.period &&
    (expected.is_aggregate === undefined
      ? !Object.hasOwn(value, 'is_aggregate')
      : value.is_aggregate === expected.is_aggregate) &&
    value.start === expected.start &&
    value.end === expected.end
  );
}

function dimensionValues(dimensions: JsonRecord[], name: string): string[] | undefined {
  const dimension = dimensions.find((entry): boolean => entry.dim_name === name);
  return dimension ? stringArray(dimension.dim_value_list) : undefined;
}

function equalStrings(value: unknown, expected: string[]): boolean {
  const actual = stringArray(value);
  return (
    actual !== undefined &&
    actual.length === expected.length &&
    actual.every((entry, index): boolean => entry === expected[index])
  );
}

function equalJson(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((entry, index): boolean => equalJson(entry, right[index]))
    );
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key): boolean => Object.hasOwn(right, key) && equalJson(left[key], right[key]),
      )
    );
  }
  return false;
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? value
    : undefined;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
