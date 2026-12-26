/**
 * Chart and visualization cross-node lint rules: plain-section bare charts,
 * dual-axis bar/line charts, duplicate axis values, pie table legends,
 * categoryBreakdown swatch pairing, and mapChart hierarchy filters.
 */
import { escapePointer } from '../../json-pointer';
import { BUILTIN_MAP_REGION_SETS } from '../map-region-names';
import {
  asString,
  bindingFieldName,
  getDataSourceFields,
  hasRowReshapingCompute,
  isRecord,
  rawRowsForAxisLint,
  type IndexedComponent,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from '../page-lint-index';

const BARE_CHART_TYPES = new Set([
  'lineChart',
  'barChart',
  'pieChart',
  'gaugeChart',
  'radarChart',
  'scatterChart',
]);

function findDuplicateRowValue(rows: readonly unknown[], rowKey: string): string | undefined {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    const value = row[rowKey];
    if (typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)) {
      continue;
    }
    const key = String(value);
    if (seen.has(key)) {
      return key;
    }
    seen.add(key);
  }
  return undefined;
}

function lintChartDuplicateAxis(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (entry.props.seriesField !== undefined) {
    return;
  }
  const sourceId = asString(entry.data.main);
  if (!sourceId || !isRecord(dataSources[sourceId])) {
    return;
  }
  const ds = dataSources[sourceId] as JsonObject;
  if (hasRowReshapingCompute(ds)) {
    return;
  }
  const raw = rawRowsForAxisLint(ds);
  if (!raw || raw.rows.length < 2) {
    return;
  }
  const axisProp = entry.type === 'barChart' ? 'categoryField' : 'xField';
  const axisField = bindingFieldName(entry.props[axisProp]);
  if (!axisField) {
    return;
  }
  const fieldDef = getDataSourceFields(dataSources, sourceId)[axisField];
  const rowKey =
    raw.isQuery && isRecord(fieldDef) ? (asString(fieldDef.queryField) ?? axisField) : axisField;
  const duplicate = findDuplicateRowValue(raw.rows, rowKey);
  if (duplicate === undefined) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'CHART_DUPLICATE_CATEGORY_WITHOUT_SERIES_FIELD',
    path: `${entry.path}/props/${axisProp}`,
    relatedPaths: [`/dataSources/${sourceId}`],
    message: `图表横轴字段 "${axisField}" 在数据行中出现重复值（如 "${duplicate}"），未声明 seriesField 时 X 轴会出现重复刻度。`,
    fixOptions: [
      `若为长表多系列，在 ${entry.path}/props 添加 seriesField 指向分类维度字段`,
      `或在 /dataSources/${sourceId}/compute 添加 pivot 算子转宽表`,
    ],
  });
}

function lintDualAxisChart(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (entry.props.dualAxis !== true) {
    return;
  }
  if (entry.type === 'barChart' && entry.props.order !== undefined) {
    warnings.push({
      severity: 'warning',
      code: 'BAR_DUAL_AXIS_CONFLICT_ORDER',
      path: `${entry.path}/props/order`,
      relatedPaths: [`${entry.path}/props/dualAxis`],
      message: 'barChart 开启 dualAxis:true（混合柱线双轴）时不可同时声明 props.order。',
      fixOptions: [
        `移除 ${entry.path}/props/order，改为在数据源排序`,
        `或关闭 ${entry.path}/props/dualAxis 改用单轴柱图排序`,
      ],
    });
  }
  const sourceId = asString(entry.data.main);
  const fields = getDataSourceFields(dataSources, sourceId);
  const series = Array.isArray(entry.props.series) ? entry.props.series : [];
  for (let i = 0; i < series.length; i++) {
    const item: unknown = series[i];
    if (!isRecord(item)) {
      continue;
    }
    const fieldName = bindingFieldName(item.field);
    if (!fieldName) {
      continue;
    }
    const fieldDef = isRecord(fields[fieldName]) ? fields[fieldName] : undefined;
    if (fieldDef && !asString(fieldDef.unit) && !asString(item.unit)) {
      warnings.push({
        severity: 'warning',
        code: 'CHART_DUAL_AXIS_MISSING_UNIT',
        path: `${entry.path}/props/series/${i}`,
        relatedPaths: [`/dataSources/${sourceId}/fields/${fieldName}`],
        message: `双轴图表系列 "${fieldName}" 缺少单位声明（字段契约 unit 或系列 unit）。`,
        fixOptions: [
          `在 /dataSources/${sourceId}/fields/${fieldName} 中补齐 unit（如 "元"、"%"、"单"）`,
        ],
      });
    }
  }
}

export function lintPlainSectionBareCharts(
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (asString(index.document.layout) !== 'dashboard') {
    return;
  }
  const sections = Array.isArray(index.document.sections) ? index.document.sections : [];
  for (let i = 0; i < sections.length; i++) {
    const sec: unknown = sections[i];
    if (!isRecord(sec) || asString(sec.container) !== 'plain') {
      continue;
    }
    const comps = Array.isArray(sec.components) ? sec.components : [];
    const bareCharts = comps
      .filter(
        (c: unknown): c is JsonObject =>
          isRecord(c) && BARE_CHART_TYPES.has(asString(c.type) ?? ''),
      )
      .map((c): string => asString(c.type) ?? '');
    if (bareCharts.length === 0) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'PLAIN_SECTION_BARE_CHART',
      path: `/sections/${i}/container`,
      relatedPaths: [`/sections/${i}/components`],
      message: `看板分区 "${asString(sec.id) ?? i}" 使用了 container: "plain" 且直接放置了图表（${bareCharts.join(', ')}），图表会裸露在浅灰画布上没有白色底。`,
      fixOptions: [
        '若需每个图表各自拥有独立白色圆角卡片底（如双图并排 span:6+6），请删除该分区的 container: "plain"（省略即使用看板默认单元白卡）',
        '若需整个分区共用一张白色大卡片，请改为 container: "card"',
      ],
    });
  }
}

const LEGEND_EDGES = ['bottom', 'top', 'left', 'right'] as const;
type LegendEdge = (typeof LEGEND_EDGES)[number];

function lintLineSeriesAxisIgnored(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  if (entry.type !== 'lineChart' || !Array.isArray(entry.props.series)) {
    return;
  }
  for (let i = 0; i < entry.props.series.length; i++) {
    const item: unknown = entry.props.series[i];
    if (!isRecord(item) || item.axis === undefined) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'CHART_LINE_SERIES_AXIS_IGNORED',
      path: `${entry.path}/props/series/${i}/axis`,
      relatedPaths: [`${entry.path}/props/series/${i}`],
      message: 'lineChart 不支持在 props.series[] 中声明 axis 字段，运行时会忽略该配置。',
      fixOptions: [
        `删除 ${entry.path}/props/series/${i}/axis；若需按主/副轴分配多系列，改用 barChart（含 series[].kind 与 axis: "primary"|"secondary"）并开启 dualAxis: true`,
        '或保持 lineChart 展示（双轴折线直接开启 props.dualAxis: true，由统一运行时按系列顺序分配左右轴）',
      ],
    });
  }
}

function lintDualAxisSingleSeries(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  if (entry.props.dualAxis !== true || !Array.isArray(entry.props.series)) {
    return;
  }
  if (entry.props.series.length >= 2) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'CHART_DUAL_AXIS_SINGLE_SERIES',
    path: `${entry.path}/props/dualAxis`,
    relatedPaths: [`${entry.path}/props/series`],
    message: `${entry.type} 开启了 dualAxis: true，但 props.series 仅包含 ${entry.props.series.length} 条系列（双轴至少需要 2 条系列）。`,
    fixOptions: [
      `若确需双轴对比，在 ${entry.path}/props/series 补充第 2 条指标系列并声明对应单位`,
      `若仅展示单指标，删除 ${entry.path}/props/dualAxis 改用单轴图表`,
    ],
  });
}

function isExplicitLegendEdge(side: LegendEdge, value: unknown): boolean {
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === 'auto') {
    return false;
  }
  if ((side === 'left' || side === 'right') && normalized === 'center') {
    return false;
  }
  if ((side === 'top' || side === 'bottom') && normalized === 'middle') {
    return false;
  }
  return true;
}

function lintEchartsLegendGridOverlap(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  const option = isRecord(entry.props.echartsOption) ? entry.props.echartsOption : undefined;
  const legend = option && isRecord(option.legend) ? option.legend : undefined;
  if (!option || !legend || legend.show === false) {
    return;
  }
  const grid = isRecord(option.grid) ? option.grid : undefined;
  const missingSides = LEGEND_EDGES.filter(
    (side): boolean =>
      isExplicitLegendEdge(side, legend[side]) &&
      (grid === undefined || grid[side] === undefined || grid[side] === null),
  );
  if (missingSides.length === 0) {
    return;
  }
  const gridHints = missingSides.map((side): string => `"${side}": 44`).join(', ');
  warnings.push({
    severity: 'warning',
    code: 'CHART_ECHARTS_LEGEND_GRID_OVERLAP',
    path: `${entry.path}/props/echartsOption/legend`,
    relatedPaths: [`${entry.path}/props/echartsOption/grid`],
    message: `echartsOption.legend 显式指定了 ${missingSides.join('/')} 位置，但 echartsOption.grid 未声明对应方向留白，可能导致图例与坐标轴或图形重叠。`,
    fixOptions: [
      `在 ${entry.path}/props/echartsOption/grid 补齐对应方向留白（如 { ${gridHints}, "containLabel": true }），或执行 page.normalize / chart.patch 自动对齐`,
      `或移除 ${entry.path}/props/echartsOption/legend 的方向定位，保持图表默认图例位置`,
    ],
  });
}

function seriesMaxAbsValue(rows: readonly unknown[], rowKey: string): number {
  let maxAbs = 0;
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    const rawVal = row[rowKey];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      const absVal = Math.abs(rawVal);
      if (absVal > maxAbs) {
        maxAbs = absVal;
      }
    }
  }
  return maxAbs;
}

function collectSeriesMagnitudes(
  series: readonly unknown[],
  rows: readonly unknown[],
  fields: JsonObject,
  isQuery: boolean,
): Array<{ fieldName: string; maxAbs: number }> {
  const results: Array<{ fieldName: string; maxAbs: number }> = [];
  for (const item of series) {
    if (!isRecord(item) || item.value !== undefined) {
      continue;
    }
    const fieldName = bindingFieldName(item.field);
    if (!fieldName) {
      continue;
    }
    const fieldDef = fields[fieldName];
    const rowKey =
      isQuery && isRecord(fieldDef) ? (asString(fieldDef.queryField) ?? fieldName) : fieldName;
    const maxAbs = seriesMaxAbsValue(rows, rowKey);
    if (maxAbs > 0) {
      results.push({ fieldName, maxAbs });
    }
  }
  return results;
}

function lintChartSeriesScaleDisparity(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (entry.props.dualAxis === true || !Array.isArray(entry.props.series)) {
    return;
  }
  if (entry.props.series.length < 2) {
    return;
  }
  const sourceId = asString(entry.data.main);
  if (!sourceId || !isRecord(dataSources[sourceId])) {
    return;
  }
  const ds = dataSources[sourceId] as JsonObject;
  if (hasRowReshapingCompute(ds)) {
    return;
  }
  const raw = rawRowsForAxisLint(ds);
  if (!raw || raw.rows.length === 0) {
    return;
  }
  const fields = getDataSourceFields(dataSources, sourceId);
  const magnitudes = collectSeriesMagnitudes(entry.props.series, raw.rows, fields, raw.isQuery);
  if (magnitudes.length < 2) {
    return;
  }
  let largest = magnitudes[0];
  let smallest = magnitudes[0];
  for (const item of magnitudes) {
    if (item.maxAbs > largest.maxAbs) {
      largest = item;
    }
    if (item.maxAbs < smallest.maxAbs) {
      smallest = item;
    }
  }
  const ratio = largest.maxAbs / smallest.maxAbs;
  if (ratio < 10) {
    return;
  }
  const displayRatio = Math.round(ratio * 10) / 10;
  warnings.push({
    severity: 'warning',
    code: 'CHART_SERIES_SCALE_DISPARITY',
    path: `${entry.path}/props/series`,
    relatedPaths: [`/dataSources/${sourceId}`],
    message: `同轴系列 "${largest.fieldName}"（最大量级 ${largest.maxAbs}）与 "${smallest.fieldName}"（最大量级 ${smallest.maxAbs}）极值相差 ${displayRatio} 倍（≥ 10 倍）且未开启 dualAxis: true，小量级系列容易被压扁。`,
    fixOptions: [
      `在 ${entry.path}/props 开启 dualAxis: true（barChart 同步声明 series[].axis）并补齐单位，或拆分为两张独立图表`,
      '若需精确对比跨量级多指标，改用 table 明细表分列展示',
    ],
  });
}

export function lintBarOrLineChart(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  lintDualAxisChart(entry, index.dataSources, warnings);
  lintChartDuplicateAxis(entry, index.dataSources, warnings);
  lintLineSeriesAxisIgnored(entry, warnings);
  lintDualAxisSingleSeries(entry, warnings);
  lintEchartsLegendGridOverlap(entry, warnings);
  lintChartSeriesScaleDisparity(entry, index.dataSources, warnings);
}

export function lintPieChart(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const legend = isRecord(entry.props.legend) ? entry.props.legend : undefined;
  if (!legend || legend.type !== 'table' || !Array.isArray(legend.columns)) {
    return;
  }
  const sourceId = asString(entry.data.main);
  const fields = getDataSourceFields(index.dataSources, sourceId);
  for (let i = 0; i < legend.columns.length; i++) {
    const col: unknown = legend.columns[i];
    const fieldName = isRecord(col) ? bindingFieldName(col.field) : undefined;
    if (fieldName && !isRecord(fields[fieldName])) {
      warnings.push({
        severity: 'warning',
        code: 'PIE_LEGEND_TABLE_MISSING_FIELD',
        path: `${entry.path}/props/legend/columns/${i}/field`,
        relatedPaths: [`/dataSources/${sourceId}/fields`],
        message: `pieChart 表格图例列引用了未在数据源 "${sourceId}" 中声明的字段 "${fieldName}"。`,
        fixOptions: [
          `在 /dataSources/${sourceId}/fields 中声明 "${fieldName}"`,
          `或修正 ${entry.path}/props/legend/columns/${i}/field 为已有字段名`,
        ],
      });
    }
  }
}

export function lintCategoryBreakdown(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (entry.props.swatches !== true) {
    return;
  }
  const sourceId = asString(entry.data.main);
  const catField = bindingFieldName(entry.props.categoryField);
  if (!sourceId || !catField) {
    return;
  }
  const hasPairedPie = index.components.some(
    (other): boolean =>
      other.detailViewPath === entry.detailViewPath &&
      other.type === 'pieChart' &&
      asString(other.data.main) === sourceId &&
      bindingFieldName(other.props.categoryField) === catField,
  );
  if (!hasPairedPie) {
    warnings.push({
      severity: 'warning',
      code: 'CATEGORY_BREAKDOWN_SWATCHES_WITHOUT_PIE',
      path: `${entry.path}/props/swatches`,
      relatedPaths: [`${entry.path}/props/categoryField`],
      message: `categoryBreakdown 开启 swatches:true 需要同页存在绑定同一数据源 "${sourceId}" 与分类字段 "${catField}" 的 pieChart。`,
      fixOptions: [
        `若无需与饼图扇区同色，删除 ${entry.path}/props/swatches`,
        `或在同页补配绑定 ${sourceId}.${catField} 的 pieChart`,
      ],
    });
  }
}

function lintMapNameMapTargets(entry: IndexedComponent, warnings: TableLintFinding[]): void {
  const mapKind = asString(entry.props.map);
  if (mapKind !== 'china' && mapKind !== 'world') {
    return;
  }
  const nameMap = isRecord(entry.props.nameMap) ? entry.props.nameMap : undefined;
  if (!nameMap) {
    return;
  }
  const regionSet = BUILTIN_MAP_REGION_SETS[mapKind];
  for (const [alias, target] of Object.entries(nameMap)) {
    if (typeof target !== 'string' || regionSet.has(target)) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'MAP_NAME_MAP_UNKNOWN_TARGET',
      path: `${entry.path}/props/nameMap/${escapePointer(alias)}`,
      relatedPaths: [`${entry.path}/props/map`],
      message: `mapChart.props.nameMap["${alias}"] 映射目标 "${target}" 不在 "${mapKind}" 底图标准地名集合中，运行时将无法着色。`,
      fixOptions: [
        `通过 content.read(topic="protocols", key="map-regions") 核对 "${mapKind}" 底图标准地名并修正 "${target}"`,
        '若业务维度粒度为大区/组织片区/代表处而非底图物理层级，请改用 barChart / rankingCard / table 呈现',
      ],
    });
  }
}

function lintChinaMapRegionDeptRowFilter(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (asString(entry.props.map) !== 'china') {
    return;
  }
  const sourceId = asString(entry.data.main);
  const ds = sourceId && isRecord(dataSources[sourceId]) ? dataSources[sourceId] : undefined;
  if (!sourceId || !ds || !Array.isArray(ds.rowFilter)) {
    return;
  }
  for (let i = 0; i < ds.rowFilter.length; i++) {
    const rule: unknown = ds.rowFilter[i];
    if (!isRecord(rule) || asString(rule.in) !== 'region-dept') {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'CHINA_MAP_REGION_DEPT_ROW_FILTER',
      path: `${entry.path}/data/main`,
      relatedPaths: [`/dataSources/${sourceId}/rowFilter/${i}/in`, `${entry.path}/props/map`],
      message: `中国地图 "${asString(entry.component.id) ?? entry.path}" 绑定的主数据源 "${sourceId}" 声明了 rowFilter.in: "region-dept"；中国地图按省份聚合，地区部级行过滤会导致省份数据被误滤为空。`,
      fixOptions: [
        `移除 /dataSources/${sourceId}/rowFilter/${i}，改由查询筛选绑定承接地域范围`,
      ],
    });
  }
}

function collectDqeBodies(query: JsonObject): Array<{ body: JsonObject; label: string }> {
  const leaves: Array<{ body: JsonObject; label: string }> = [];
  if (isRecord(query.body)) {
    leaves.push({ body: query.body, label: 'source/query/body' });
  }
  for (const modeKey of ['queryModes', 'timeModes'] as const) {
    const mode = query[modeKey];
    if (!isRecord(mode) || !isRecord(mode.cases)) {
      continue;
    }
    for (const [caseKey, leaf] of Object.entries(mode.cases)) {
      if (isRecord(leaf) && isRecord(leaf.body)) {
        leaves.push({ body: leaf.body, label: `source/query/${modeKey}/cases/${caseKey}/body` });
      }
    }
  }
  return leaves;
}

function isComputeProducedField(ds: JsonObject, fieldName: string): boolean {
  if (!Array.isArray(ds.compute)) {
    return false;
  }
  return ds.compute.some((step: unknown): boolean => {
    if (!isRecord(step)) {
      return false;
    }
    if (asString(step.output) === fieldName) {
      return true;
    }
    return (
      Array.isArray(step.values) &&
      step.values.some((v: unknown): boolean => isRecord(v) && asString(v.output) === fieldName)
    );
  });
}

function hasEmptyMetricDqeOutput(body: JsonObject): boolean {
  const first = Array.isArray(body.dsl_list) ? body.dsl_list[0] : undefined;
  if (!isRecord(first) || 'object_type' in first || 'select_fields' in first) {
    return false;
  }
  const metrics = first.output_metrics;
  return !Array.isArray(metrics) || metrics.length === 0;
}

function getQueryObjectForMap(ds: JsonObject): JsonObject | undefined {
  const source = isRecord(ds.source) ? ds.source : undefined;
  if (!source || asString(source.type) !== 'query') {
    return undefined;
  }
  return isRecord(source.query) ? source.query : undefined;
}

function lintMapQueryOutputMetrics(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (entry.props.value !== undefined) {
    return;
  }
  const sourceId = asString(entry.data.main);
  const valueField = bindingFieldName(entry.props.valueField);
  const ds = sourceId && isRecord(dataSources[sourceId]) ? dataSources[sourceId] : undefined;
  if (!sourceId || !valueField || !ds || isComputeProducedField(ds, valueField)) {
    return;
  }
  const query = getQueryObjectForMap(ds);
  if (!query) {
    return;
  }
  const mapLabel = asString(entry.component.id) ?? entry.path;
  for (const { body, label } of collectDqeBodies(query)) {
    if (!hasEmptyMetricDqeOutput(body)) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'MAP_QUERY_EMPTY_OUTPUT_METRICS',
      path: `${entry.path}/props/valueField`,
      relatedPaths: [`/dataSources/${sourceId}/${label}/dsl_list/0/output_metrics`],
      message: `地图 "${mapLabel}" 依赖 valueField "${valueField}" 着色，但数据源 "${sourceId}" 的 DQE 查询 output_metrics 为空，运行时区域将无值且无法点亮。`,
      fixOptions: [
        `在 /dataSources/${sourceId}/${label}/dsl_list/0/output_metrics 补充目标数值指标，并在 /dataSources/${sourceId}/fields 声明对应 queryField 后绑定到 valueField`,
        '若仅展示静态区域标注，请改用常量 props.value 分支',
      ],
    });
  }
}

export function lintMapChart(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  lintMapNameMapTargets(entry, warnings);
  lintChinaMapRegionDeptRowFilter(entry, index.dataSources, warnings);
  lintMapQueryOutputMetrics(entry, index.dataSources, warnings);
  const hfId = asString(entry.props.hierarchyFilter);
  if (!hfId) {
    return;
  }
  const filterDef = index.visibilityFilters.get(hfId);
  const isHierarchy =
    asString(filterDef?.type) === 'dimension' &&
    Array.isArray(filterDef?.hierarchy) &&
    filterDef.hierarchy.length >= 2;
  if (!isHierarchy) {
    warnings.push({
      severity: 'warning',
      code: 'MAP_HIERARCHY_FILTER_MISMATCH',
      path: `${entry.path}/props/hierarchyFilter`,
      relatedPaths: ['/filters'],
      message: `mapChart.props.hierarchyFilter "${hfId}" 必须指向顶层声明了 hierarchy（至少 2 级）的 dimension 筛选器。`,
      fixOptions: [
        `在 /filters 中声明 id:"${hfId}"、type:"dimension" 且含 hierarchy:[...] 的层级筛选器`,
        '或移除 hierarchyFilter 配置',
      ],
    });
  }
}
