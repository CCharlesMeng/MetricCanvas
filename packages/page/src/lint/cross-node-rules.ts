/**
 * Cross-node semantic lint rules for non-table and extended table capabilities.
 * Complements `table-linter.ts` by catching high-frequency multi-node mistakes
 * with structured `relatedPaths` and actionable `fixOptions`.
 */
import type { QueryDataSourceFieldDefinition } from '../fields/field';
import { normalizeQueryRows } from '../query/query-rows';
import { isBuiltinIocNamedSetId, suggestBuiltinNamedSetId } from '../validate/row-filter-validation';
import type { TableLintFinding } from './table-linter';

type JsonObject = Record<string, unknown>;

interface IndexedComponent {
  path: string;
  component: JsonObject;
  type: string;
  props: JsonObject;
  data: JsonObject;
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function bindingFieldName(binding: unknown): string | undefined {
  if (typeof binding === 'string') return binding;
  if (isRecord(binding) && typeof binding.field === 'string') return binding.field;
  return undefined;
}

function collectComponents(node: unknown, path: string, out: IndexedComponent[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) collectComponents(node[i], `${path}/${i}`, out);
    return;
  }
  const obj = node as JsonObject;
  const type = asString(obj.type);
  const props = isRecord(obj.props) ? obj.props : {};
  const data = isRecord(obj.data) ? obj.data : {};
  if (type && ('props' in obj || 'layout' in obj)) {
    out.push({ path, component: obj, type, props, data });
  }
  if (Array.isArray(obj.components)) collectComponents(obj.components, `${path}/components`, out);
  if (Array.isArray(props.components)) collectComponents(props.components, `${path}/props/components`, out);
  if (Array.isArray(props.tabs)) collectComponents(props.tabs, `${path}/props/tabs`, out);
}

function indexFilters(document: JsonObject): Map<string, JsonObject> {
  const map = new Map<string, JsonObject>();
  if (!Array.isArray(document.filters)) return map;
  for (const item of document.filters) {
    if (isRecord(item) && typeof item.id === 'string') map.set(item.id, item);
  }
  return map;
}

function indexSectionPaths(document: JsonObject): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(document.sections)) return map;
  for (let i = 0; i < document.sections.length; i++) {
    const sec = document.sections[i];
    if (isRecord(sec) && typeof sec.id === 'string') map.set(sec.id, `/sections/${i}`);
  }
  return map;
}

function indexComponentPaths(allComponents: IndexedComponent[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of allComponents) {
    const id = asString(entry.component.id);
    if (id && !map.has(id)) map.set(id, entry.path);
  }
  return map;
}

function getDataSourceFields(dataSources: JsonObject, sourceId: string | undefined): JsonObject {
  if (!sourceId || !isRecord(dataSources[sourceId])) return {};
  const ds = dataSources[sourceId] as JsonObject;
  return isRecord(ds.fields) ? ds.fields : {};
}

function hasRowReshapingCompute(ds: JsonObject): boolean {
  if (!Array.isArray(ds.compute)) return false;
  return ds.compute.some(
    (op) =>
      isRecord(op) &&
      (op.op === 'distinct' || op.op === 'pivot' || op.op === 'unionKeys' || op.op === 'groupSubtotal' || op.op === 'grandTotal'),
  );
}

function rawRowsForAxisLint(ds: JsonObject): { rows: unknown[]; isQuery: boolean } | undefined {
  if (!isRecord(ds.source)) return undefined;
  if (ds.source.type === 'inline' && Array.isArray(ds.source.rows)) {
    return { rows: ds.source.rows, isQuery: false };
  }
  if (ds.source.type === 'query' && isRecord(ds.source.initial) && Array.isArray(ds.source.initial.rows)) {
    return { rows: ds.source.initial.rows, isQuery: true };
  }
  return undefined;
}

function findDuplicateRowValue(rows: readonly unknown[], rowKey: string): string | undefined {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const value = row[rowKey];
    if (value === undefined || value === null) continue;
    const key = String(value);
    if (seen.has(key)) return key;
    seen.add(key);
  }
  return undefined;
}

function lintChartDuplicateAxis(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (entry.props.seriesField !== undefined) return;
  const sourceId = asString(entry.data.main);
  if (!sourceId || !isRecord(dataSources[sourceId])) return;
  const ds = dataSources[sourceId] as JsonObject;
  if (hasRowReshapingCompute(ds)) return;
  const raw = rawRowsForAxisLint(ds);
  if (!raw || raw.rows.length < 2) return;
  const axisProp = entry.type === 'barChart' ? 'categoryField' : 'xField';
  const axisField = bindingFieldName(entry.props[axisProp]);
  if (!axisField) return;
  const fieldDef = getDataSourceFields(dataSources, sourceId)[axisField];
  const rowKey = raw.isQuery && isRecord(fieldDef) ? (asString(fieldDef.queryField) ?? axisField) : axisField;
  const duplicate = findDuplicateRowValue(raw.rows, rowKey);
  if (duplicate === undefined) return;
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

function lintDualAxisChart(entry: IndexedComponent, dataSources: JsonObject, warnings: TableLintFinding[]): void {
  if (entry.props.dualAxis !== true) return;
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
    const item = series[i];
    if (!isRecord(item)) continue;
    const fieldName = bindingFieldName(item.field);
    if (!fieldName) continue;
    const fieldDef = isRecord(fields[fieldName]) ? fields[fieldName] : undefined;
    if (fieldDef && !asString(fieldDef.unit) && !asString(item.unit)) {
      warnings.push({
        severity: 'warning',
        code: 'CHART_DUAL_AXIS_MISSING_UNIT',
        path: `${entry.path}/props/series/${i}`,
        relatedPaths: [`/dataSources/${sourceId}/fields/${fieldName}`],
        message: `双轴图表系列 "${fieldName}" 缺少单位声明（字段契约 unit 或系列 unit）。`,
        fixOptions: [`在 /dataSources/${sourceId}/fields/${fieldName} 中补齐 unit（如 "元"、"%"、"单"）`],
      });
    }
  }
}

function lintPieChart(entry: IndexedComponent, dataSources: JsonObject, warnings: TableLintFinding[]): void {
  const legend = isRecord(entry.props.legend) ? entry.props.legend : undefined;
  if (!legend || legend.type !== 'table' || !Array.isArray(legend.columns)) return;
  const sourceId = asString(entry.data.main);
  const fields = getDataSourceFields(dataSources, sourceId);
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

function lintCategoryBreakdown(
  entry: IndexedComponent,
  allComponents: IndexedComponent[],
  warnings: TableLintFinding[],
): void {
  if (entry.props.swatches !== true) return;
  const sourceId = asString(entry.data.main);
  const catField = bindingFieldName(entry.props.categoryField);
  if (!sourceId || !catField) return;
  const hasPairedPie = allComponents.some(
    (other) =>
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

const IOC_KEY_OFFICE_FILTER_IDS = new Set(['key-office', 'key-national-only', 'key-rep-only']);

function collectQueryFilterBindings(query: JsonObject, out: Set<string>): void {
  if (isRecord(query.filterBindings)) {
    for (const id of Object.keys(query.filterBindings)) out.add(id);
  }
  if (isRecord(query.modes)) walkFilterRefs(query.modes, out);
  for (const modeKey of ['queryModes', 'timeModes'] as const) {
    const modeObj = query[modeKey];
    if (!isRecord(modeObj)) continue;
    if (typeof modeObj.filterId === 'string') out.add(modeObj.filterId);
    if (!isRecord(modeObj.cases)) continue;
    for (const caseDef of Object.values(modeObj.cases)) {
      if (isRecord(caseDef) && isRecord(caseDef.filterBindings)) {
        for (const id of Object.keys(caseDef.filterBindings)) out.add(id);
      }
    }
  }
}

function isFilterConsumedByAnyQuery(filterId: string, dataSources: JsonObject): boolean {
  const consumed = new Set<string>();
  for (const ds of Object.values(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source)) continue;
    const query = isRecord(ds.source.query) ? ds.source.query : undefined;
    if (!query) continue;
    collectQueryFilterBindings(query, consumed);
    if (consumed.has(filterId)) return true;
  }
  return false;
}

function lintFilterGroup(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  const filterId = asString(entry.props.filterId);
  if (!filterId) return;
  if (!filterMap.has(filterId)) {
    warnings.push({
      severity: 'warning',
      code: 'FILTER_GROUP_UNDECLARED_FILTER',
      path: `${entry.path}/props/filterId`,
      relatedPaths: ['/filters'],
      message: `filterGroup 引用的 filterId "${filterId}" 未在顶层 filters[] 中声明。`,
      fixOptions: [`在顶层 /filters 补齐 id:"${filterId}" 的维度筛选器`, '或将 filterId 改为已有筛选器 ID'],
    });
    return;
  }
  if (!isFilterConsumedByAnyQuery(filterId, dataSources)) {
    warnings.push({
      severity: 'warning',
      code: 'FILTER_GROUP_NO_QUERY_CONSUMER',
      path: `${entry.path}/props/filterId`,
      relatedPaths: ['/dataSources'],
      message: `filterGroup 绑定的筛选器 "${filterId}" 未被任何查询数据源的 filterBindings 消费。`,
      fixOptions: [`在目标查询数据源的 source.query.filterBindings 中添加 "${filterId}" 绑定`],
    });
  }
}

function collectIocHeaderFilterIds(props: JsonObject): string[] {
  const seen = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === 'string') seen.add(id);
  };
  if (Array.isArray(props.filterIds)) props.filterIds.forEach(add);
  if (Array.isArray(props.filterRows)) {
    for (const row of props.filterRows) {
      if (isRecord(row) && Array.isArray(row.filterIds)) row.filterIds.forEach(add);
    }
  }
  if (Array.isArray(props.components)) {
    for (const ctrl of props.components) {
      if (isRecord(ctrl) && ctrl.type === 'filterControl' && isRecord(ctrl.props)) {
        add(ctrl.props.filterId);
      }
    }
  }
  return [...seen];
}

const STRING_FILTER_REF_KEYS = ['filter', 'hierarchyFilter', 'dependsOn', 'writeFilter'] as const;

function addStringItems(items: unknown, out: Set<string>): void {
  if (!Array.isArray(items)) return;
  for (const id of items) {
    if (typeof id === 'string') out.add(id);
  }
}

function collectObjectFilterRefs(obj: JsonObject, out: Set<string>): void {
  for (const key of STRING_FILTER_REF_KEYS) {
    if (typeof obj[key] === 'string') out.add(obj[key] as string);
  }
  if (obj.source === 'filter' && typeof obj.id === 'string') out.add(obj.id);
  addStringItems(obj.overridesFilters, out);
  if (isRecord(obj.candidateContext)) addStringItems(obj.candidateContext.filterIds, out);
}

function walkFilterRefs(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkFilterRefs(item, out);
    return;
  }
  const obj = node as JsonObject;
  collectObjectFilterRefs(obj, out);
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'filterIds' || key === 'filterRows') continue;
    walkFilterRefs(value, out);
  }
}

function collectConsumedFilterIds(document: JsonObject, dataSources: JsonObject): Set<string> {
  const consumed = new Set<string>();
  for (const ds of Object.values(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source)) continue;
    const query = isRecord(ds.source.query) ? ds.source.query : undefined;
    if (!query) continue;
    collectQueryFilterBindings(query, consumed);
  }
  walkFilterRefs(document.sections, consumed);
  walkFilterRefs(document.detailViews, consumed);
  walkFilterRefs(document.sectionGroups, consumed);
  walkFilterRefs(document.filters, consumed);
  return consumed;
}

function isIocKeyOfficeHostConsumed(filterId: string, consumedFilters: ReadonlySet<string>): boolean {
  return IOC_KEY_OFFICE_FILTER_IDS.has(filterId) && consumedFilters.has('region');
}

function lintIocHeaderFilterEntry(
  headerPath: string,
  filterId: string,
  filterDef: JsonObject,
  consumedFilters: ReadonlySet<string>,
  warnings: TableLintFinding[],
): void {
  if (!consumedFilters.has(filterId) && !isIocKeyOfficeHostConsumed(filterId, consumedFilters)) {
    warnings.push({
      severity: 'warning',
      code: 'IOC_HEADER_FILTER_NO_CONSUMER',
      path: `${headerPath}/props/filterIds`,
      relatedPaths: ['/dataSources', '/filters'],
      message: `页头筛选器 "${filterId}" 未被任何数据源 filterBindings、visibleWhen 或联动动作消费，用户操作不会触发页面变化。`,
      fixOptions: [
        `在受控查询数据源的 source.query.filterBindings 中添加 "${filterId}" 绑定`,
        `或在目标分区/组件上通过 visibleWhen 消费 "${filterId}"；若不需要请从页头移除`,
      ],
    });
  }
  const isFlatDimension =
    asString(filterDef.type) === 'dimension' && !Array.isArray(filterDef.hierarchy);
  if (isFlatDimension && !isRecord(filterDef.candidates) && !Array.isArray(filterDef.options)) {
    warnings.push({
      severity: 'warning',
      code: 'IOC_HEADER_DIMENSION_NO_CANDIDATES',
      path: '/filters',
      relatedPaths: [`${headerPath}/props/filterIds`, '/dataSources'],
      message: `页头维度筛选器 "${filterId}" 未声明 candidates（动态候选数据源）也未声明 options，可能导致筛选下拉可选项为空或不全。`,
      fixOptions: [
        `推荐为 "${filterId}" 配置 candidates: { dataSource, valueField, labelField } + searchable: true，从 DQE 查询动态拉取全量候选项`,
        `若确为固定少量枚举，显式声明 options: [{ label, value }]`,
      ],
    });
  }
}

const BARE_CHART_TYPES = new Set([
  'lineChart',
  'barChart',
  'pieChart',
  'gaugeChart',
  'radarChart',
  'scatterChart',
]);

function lintIocHeaderFilterRowsPrimary(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  const props = entry.props;
  const declaredIds = Array.isArray(props.filterIds)
    ? props.filterIds.filter((id): id is string => typeof id === 'string')
    : [];
  const rows = Array.isArray(props.filterRows) ? props.filterRows : [];
  if (rows.length === 0 || declaredIds.length === 0) return;
  const moved = new Set<string>();
  for (const row of rows) {
    if (isRecord(row) && Array.isArray(row.filterIds)) {
      for (const id of row.filterIds) if (typeof id === 'string') moved.add(id);
    }
  }
  if (!declaredIds.every((id) => moved.has(id))) return;
  warnings.push({
    severity: 'warning',
    code: 'IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY',
    path: `${entry.path}/props/filterRows`,
    relatedPaths: [`${entry.path}/props/filterIds`],
    message:
      'iocHeader 的 filterRows 将全部筛选器移出了标题主行，导致筛选栏整体折到标题下方。请将核心主筛选（组织/区域维度 + 时间）留在 filterIds 主行紧跟标题，仅在筛选器过多时把额外次要筛选放入 filterRows。',
    fixOptions: [
      '常规 1–4 个筛选器直接移除 filterRows，全部放 filterIds 并配合 presentation.layout: "inline" 紧跟标题单行展示',
      '若确需两行筛选，仅将次要补充筛选放入 filterRows，确保至少 2 个核心主筛选留在 filterIds 主行',
    ],
  });
}

function lintIocHeaderSelectLabels(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  const presentation = isRecord(entry.props.presentation) ? entry.props.presentation : undefined;
  if (asString(presentation?.layout) === 'stacked') return;
  const unlabeledSelects: string[] = [];
  for (const id of collectIocHeaderFilterIds(entry.props)) {
    const def = filterMap.get(id);
    if (!def || asString(def.type) !== 'dimension') continue;
    const display = asString(def.display) ?? 'select';
    if ((display === 'select' || display === 'tree') && !asString(def.emptyLabel)) {
      unlabeledSelects.push(id);
    }
  }
  if (unlabeledSelects.length < 2) return;
  warnings.push({
    severity: 'warning',
    code: 'IOC_HEADER_AMBIGUOUS_SELECT_LABELS',
    path: `${entry.path}/props/filterIds`,
    relatedPaths: ['/filters'],
    message: `iocHeader 在 inline 模式下并排存在 ${unlabeledSelects.length} 个未声明 emptyLabel 的维度下拉筛选器（${unlabeledSelects.join(', ')}），未选时会全部显示「全部」难以区分。`,
    fixOptions: [
      '为每个维度下拉筛选器显式声明 emptyLabel（如 "全部区域"、"全部云服务"），让未选态一目了然',
    ],
  });
}

function isQueryScopeBoolean(filterId: string, def: JsonObject, dataSources: JsonObject): boolean {
  if (asString(def.type) !== 'boolean') return false;
  if (IOC_KEY_OFFICE_FILTER_IDS.has(filterId)) return true;
  const label = asString(def.label) ?? '';
  if (label.includes('重点国代') || /key[-_]?rep|key[-_]?only/i.test(filterId)) return true;
  return isFilterConsumedByAnyQuery(filterId, dataSources);
}

function headerSlotRank(filterId: string, def: JsonObject, dataSources: JsonObject): number {
  if (isQueryScopeBoolean(filterId, def, dataSources)) return 0;
  const t = asString(def.type);
  if (t === 'timeRange' || t === 'timePoint') return 1;
  return 2;
}

function lintIocHeaderFilterOrder(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  const declaredIds = Array.isArray(entry.props.filterIds)
    ? entry.props.filterIds.filter((id): id is string => typeof id === 'string')
    : [];
  const rows = Array.isArray(entry.props.filterRows) ? entry.props.filterRows : [];
  const moved = new Set<string>();
  for (const row of rows) {
    if (isRecord(row) && Array.isArray(row.filterIds)) {
      for (const id of row.filterIds) if (typeof id === 'string') moved.add(id);
    }
  }
  const primary = declaredIds.filter((id) => !moved.has(id));
  let maxRank = -1;
  let outOfOrder = false;
  for (const id of primary) {
    const def = filterMap.get(id);
    if (!def) continue;
    const rank = headerSlotRank(id, def, dataSources);
    if (rank < maxRank) {
      outOfOrder = true;
      break;
    }
    maxRank = rank;
  }
  if (!outOfOrder) return;
  warnings.push({
    severity: 'warning',
    code: 'IOC_HEADER_FILTER_ORDER_MISMATCH',
    path: `${entry.path}/props/filterIds`,
    relatedPaths: ['/filters'],
    message:
      'iocHeader 页头筛选顺序不符合规范：有「仅看重点国代」等范围布尔开关时必须排第 1 格，时间筛选（timeRange/timePoint）紧随其后排第 2 格（无开关时排第 1 格），其余维度/区间筛选统一放后面。',
    fixOptions: [
      '调整 iocHeader.props.filterIds 顺序为：[重点国代开关（如有）, 时间筛选（如有）, 其余维度/区间筛选...]',
    ],
  });
}

function lintIocHeaderRowsAndLabels(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  lintIocHeaderFilterRowsPrimary(entry, warnings);
  lintIocHeaderSelectLabels(entry, filterMap, warnings);
  lintIocHeaderFilterOrder(entry, filterMap, dataSources, warnings);
}

function lintPlainSectionBareCharts(document: JsonObject, warnings: TableLintFinding[]): void {
  if (asString(document.layout) !== 'dashboard') return;
  const sections = Array.isArray(document.sections) ? document.sections : [];
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    if (!isRecord(sec) || asString(sec.container) !== 'plain') continue;
    const comps = Array.isArray(sec.components) ? sec.components : [];
    const bareCharts = comps
      .filter((c) => isRecord(c) && BARE_CHART_TYPES.has(asString(c.type) ?? ''))
      .map((c) => asString((c as JsonObject).type) ?? '');
    if (bareCharts.length === 0) continue;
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

function lintIocHeader(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  consumedFilters: ReadonlySet<string>,
  warnings: TableLintFinding[],
): void {
  if (entry.path !== '/sections/0/components/0') {
    warnings.push({
      severity: 'warning',
      code: 'IOC_HEADER_POSITION_NOT_FIRST',
      path: entry.path,
      relatedPaths: ['/sections/0/components/0'],
      message: 'iocHeader 必须位于首 section 的首组件（/sections/0/components/0）。',
      fixOptions: ['将 iocHeader 移动到 /sections/0/components/0'],
    });
  }
  lintIocHeaderRowsAndLabels(entry, filterMap, dataSources, warnings);
  for (const filterId of collectIocHeaderFilterIds(entry.props)) {
    const filterDef = filterMap.get(filterId);
    if (!filterDef) {
      warnings.push({
        severity: 'warning',
        code: 'IOC_HEADER_FILTER_NOT_DECLARED',
        path: `${entry.path}/props/filterIds`,
        relatedPaths: ['/filters'],
        message: `iocHeader 绑定了未在顶层 filters[] 中声明的筛选器 "${filterId}"。`,
        fixOptions: [`在 /filters 中补充 "${filterId}" 定义，或从 iocHeader.props.filterIds 中移除`],
      });
      continue;
    }
    lintIocHeaderFilterEntry(entry.path, filterId, filterDef, consumedFilters, warnings);
  }
}

function checkBindingMapForHierarchy(
  bindings: JsonObject,
  basePath: string,
  dsId: string,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  for (const [filterId, binding] of Object.entries(bindings)) {
    const filterDef = filterMap.get(filterId);
    const isHierarchy =
      asString(filterDef?.type) === 'dimension' &&
      Array.isArray(filterDef?.hierarchy) &&
      filterDef.hierarchy.length >= 2;
    if (!isHierarchy || !isRecord(binding) || asString(binding.target) !== 'dimension') continue;
    if (!isRecord(binding.levelQueryFields)) {
      warnings.push({
        severity: 'warning',
        code: 'HIERARCHY_FILTER_MISSING_LEVEL_BINDING',
        path: `${basePath}/${filterId}`,
        relatedPaths: ['/filters'],
        message: `数据源 "${dsId}" 绑定了层级筛选器 "${filterId}"，但未声明 levelQueryFields，切层级时无法按层级切换 DQE 维度字段。`,
        fixOptions: [
          `在 filterBindings.${filterId} 中使用 levelQueryFields: { "<levelId>": "<DQE维度字段>" } 逐级映射`,
        ],
      });
    }
  }
}

function lintHierarchyFilterBindings(
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  for (const [dsId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source) || !isRecord(ds.source.query)) continue;
    const query = ds.source.query;
    const base = `/dataSources/${dsId}/source/query`;
    if (isRecord(query.filterBindings)) {
      checkBindingMapForHierarchy(query.filterBindings, `${base}/filterBindings`, dsId, filterMap, warnings);
    }
    for (const modeKey of ['queryModes', 'timeModes'] as const) {
      const modeObj = query[modeKey];
      if (!isRecord(modeObj) || !isRecord(modeObj.cases)) continue;
      for (const [caseName, caseDef] of Object.entries(modeObj.cases)) {
        if (isRecord(caseDef) && isRecord(caseDef.filterBindings)) {
          checkBindingMapForHierarchy(
            caseDef.filterBindings,
            `${base}/${modeKey}/cases/${caseName}/filterBindings`,
            dsId,
            filterMap,
            warnings,
          );
        }
      }
    }
  }
}

function lintMapChart(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  const hfId = asString(entry.props.hierarchyFilter);
  if (!hfId) return;
  const filterDef = filterMap.get(hfId);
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

function lintTabContainer(entry: IndexedComponent, warnings: TableLintFinding[]): void {
  const defaultTab = asString(entry.props.defaultTab);
  const tabs = Array.isArray(entry.props.tabs) ? entry.props.tabs : [];
  if (!defaultTab) return;
  const tabIds = new Set(tabs.filter(isRecord).map((t) => asString(t.id)).filter(Boolean));
  if (!tabIds.has(defaultTab)) {
    warnings.push({
      severity: 'warning',
      code: 'TAB_DEFAULT_NOT_FOUND',
      path: `${entry.path}/props/defaultTab`,
      relatedPaths: [`${entry.path}/props/tabs`],
      message: `tabContainer.props.defaultTab "${defaultTab}" 不在 tabs[].id 列表中。`,
      fixOptions: [`将 defaultTab 改为已声明的 tab id：${[...tabIds].join(', ') || '(先声明 tabs)'}`],
    });
  }
}

function lintAiSummary(
  entry: IndexedComponent,
  dataSources: JsonObject,
  sectionIds: Set<string>,
  warnings: TableLintFinding[],
): void {
  const relSources = Array.isArray(entry.props.relatedDataSources) ? entry.props.relatedDataSources : [];
  for (let i = 0; i < relSources.length; i++) {
    const item = relSources[i];
    const id = typeof item === 'string' ? item : isRecord(item) ? asString(item.dataSource) : undefined;
    if (id && !(id in dataSources)) {
      warnings.push({
        severity: 'warning',
        code: 'AI_SUMMARY_RELATED_SOURCE_MISSING',
        path: `${entry.path}/props/relatedDataSources/${i}`,
        relatedPaths: ['/dataSources'],
        message: `aiSummary 关联了不存在的数据源 "${id}"。`,
        fixOptions: [`修正为本页已声明的 dataSources 键，或从 relatedDataSources 中移除 "${id}"`],
      });
    }
  }
  const relSections = Array.isArray(entry.props.relatedSections) ? entry.props.relatedSections : [];
  for (let i = 0; i < relSections.length; i++) {
    const id = asString(relSections[i]);
    if (id && !sectionIds.has(id)) {
      warnings.push({
        severity: 'warning',
        code: 'AI_SUMMARY_RELATED_SECTION_MISSING',
        path: `${entry.path}/props/relatedSections/${i}`,
        relatedPaths: ['/sections'],
        message: `aiSummary 关联了不存在的章节 "${id}"。`,
        fixOptions: [`修正为本页已声明的 section.id，或从 relatedSections 中移除 "${id}"`],
      });
    }
  }
}

function lintTableRowExpansion(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  const rowExpansion = isRecord(entry.props.rowExpansion) ? entry.props.rowExpansion : undefined;
  if (!rowExpansion) return;
  const toolbar = isRecord(entry.props.toolbar) ? entry.props.toolbar : undefined;
  if (toolbar?.export !== undefined) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_ROW_EXPANSION_EXPORT_CONFLICT',
      path: `${entry.path}/props/rowExpansion`,
      relatedPaths: [`${entry.path}/props/toolbar/export`],
      message: '启用 rowExpansion 行内子表格的父表暂不可同时开启 toolbar.export。',
      fixOptions: [`移除 ${entry.path}/props/toolbar/export`, '或将导出放到独立明细表页'],
    });
  }
  const expansionData = isRecord(rowExpansion.data) ? rowExpansion.data : undefined;
  if (expansionData?.type !== 'recordList') return;
  const fieldName = asString(expansionData.field);
  const sourceId = asString(entry.data.main);
  const fields = getDataSourceFields(dataSources, sourceId);
  const fieldDef = fieldName && isRecord(fields[fieldName]) ? fields[fieldName] : undefined;
  if (fieldName && fieldDef?.type !== 'recordList') {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_ROW_EXPANSION_FIELD_MISMATCH',
      path: `${entry.path}/props/rowExpansion/data/field`,
      relatedPaths: [`/dataSources/${sourceId}/fields/${fieldName}`],
      message: `rowExpansion(recordList) 引用的字段 "${fieldName}" 必须在数据源中声明为 type:"recordList", role:"detail"。`,
      fixOptions: [`将 /dataSources/${sourceId}/fields/${fieldName} 修正为 recordList 嵌套明细字段契约`],
    });
  }
}

function lintTableConditionalColumns(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  const columns = Array.isArray(entry.props.columns) ? entry.props.columns : [];
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const cond = isRecord(col) && isRecord(col.visibleWhen) ? col.visibleWhen : undefined;
    const filterId = cond ? asString(cond.filter) : undefined;
    if (filterId && !filterMap.has(filterId)) {
      warnings.push({
        severity: 'warning',
        code: 'TABLE_COLUMN_CONDITIONAL_MISSING_FILTER',
        path: `${entry.path}/props/columns/${i}/visibleWhen/filter`,
        relatedPaths: ['/filters'],
        message: `表格列条件显隐引用了未声明的筛选器 "${filterId}"。`,
        fixOptions: [`在顶层 /filters 声明 "${filterId}"，或修正列 visibleWhen.filter`],
      });
    }
  }
}

const TIME_FIELD_SUFFIXES = ['(day)', '(week)', '(month)', '(m)', '(quarter)', '(year)'];
const TIME_FIELD_TOKENS = ['日期', '月份', '月度', '季度', '年度', '年份', '周期', '账期', '时间', '统计月', '统计日', 'month', 'date', 'quarter', 'year', 'week', 'period'];
const TABLE_COMPANION_VISUAL_TYPES = new Set(['barChart', 'lineChart', 'pieChart', 'rankingCard', 'rankingDetailCard', 'mapChart']);
const TREND_COMPANION_CHART_TYPES = new Set(['lineChart', 'barChart']);

function countLeafColumns(columns: unknown): number {
  if (!Array.isArray(columns)) return 0;
  let total = 0;
  for (const col of columns) {
    if (!isRecord(col)) continue;
    total += col.kind === 'group' ? countLeafColumns(col.children) : 1;
  }
  return total;
}

function hasCompanionVisualOnSameSource(
  sourceId: string,
  allComponents: IndexedComponent[],
  allowedTypes: ReadonlySet<string>,
): boolean {
  return allComponents.some(
    (other) => allowedTypes.has(other.type) && asString(other.data.main) === sourceId,
  );
}

function isTimeDimensionField(fieldId: string, fieldDef: JsonObject): boolean {
  if (asString(fieldDef.role) !== 'dimension') return false;
  const fieldType = asString(fieldDef.type);
  if (fieldType === 'date' || fieldType === 'datetime') return true;
  const queryField = (asString(fieldDef.queryField) ?? '').toLowerCase();
  if (TIME_FIELD_SUFFIXES.some((suffix) => queryField.endsWith(suffix))) return true;
  const combined = `${fieldId} ${asString(fieldDef.label) ?? ''} ${queryField}`.toLowerCase();
  return TIME_FIELD_TOKENS.some((token) => combined.includes(token));
}

function pushSingleRowTableWarning(
  entry: IndexedComponent,
  sourceId: string,
  warnings: TableLintFinding[],
): void {
  warnings.push({
    severity: 'warning',
    code: 'TABLE_SINGLE_ROW_SNAPSHOT',
    path: entry.path,
    relatedPaths: [`/dataSources/${sourceId}`],
    message: `报告（report）表格 "${asString(entry.component.id) ?? ''}" 绑定数据源 "${sourceId}" 仅有 1 行快照数据，不宜使用表格呈现。`,
    fixOptions: [
      '若为纯指标汇总（1~4 个核心指标），改用 metricCard（primaryDetail / compactSummary）或 gauge',
      '若为单条记录异构属性清单（4~12 个字段），改用 keyValuePanel',
    ],
  });
}

function pushTinyNarrowTableWarning(
  entry: IndexedComponent,
  sourceId: string,
  rowCount: number,
  leafCols: number,
  warnings: TableLintFinding[],
): void {
  warnings.push({
    severity: 'warning',
    code: 'TABLE_TINY_NARROW_SNAPSHOT',
    path: entry.path,
    relatedPaths: [`/dataSources/${sourceId}`],
    message: `报告（report）表格 "${asString(entry.component.id) ?? ''}" 仅含 ${rowCount} 行 × ${leafCols} 列且同页无对应主图，信息密度偏低，不宜单独用表格呈现。`,
    fixOptions: [
      '分类对比改用 barChart，非负全量构成改用 pieChart，环图旁/卡内紧贴伴随度量改用 categoryBreakdown',
      '若确需以表格核对，请补充同源主图形成「图—表互证」，或补齐至 ≥ 5 列多维宽核对字段',
    ],
  });
}

function lintReportTimeSeriesTableWithoutChart(
  entry: IndexedComponent,
  sourceId: string,
  ds: JsonObject,
  rowCount: number,
  leafCols: number,
  allComponents: IndexedComponent[],
  warnings: TableLintFinding[],
): void {
  if (rowCount < 4 || leafCols > 5) return;
  if (asString(entry.props.variant) === 'forecastMatrix') return;
  if (hasCompanionVisualOnSameSource(sourceId, allComponents, TREND_COMPANION_CHART_TYPES)) return;
  const fields = Object.entries(expandQueryFieldsForLint(ds.fields));
  const dims = fields.filter(([, def]) => isRecord(def) && def.role === 'dimension');
  const measures = fields.filter(([, def]) => isRecord(def) && def.role === 'measure');
  if (dims.length !== 1 || measures.length < 1 || measures.length > 4) return;
  if (!isTimeDimensionField(dims[0][0], dims[0][1] as unknown as JsonObject)) return;
  warnings.push({
    severity: 'warning',
    code: 'TABLE_TIME_SERIES_WITHOUT_CHART',
    path: entry.path,
    relatedPaths: [`/dataSources/${sourceId}`],
    message: `报告（report）表格 "${asString(entry.component.id) ?? ''}" 绑定单时间维度序列 "${sourceId}"（${rowCount} 行）且同页无趋势图，不宜仅用纯表格呈现时间趋势。`,
    fixOptions: [
      '改用 lineChart 呈现时间趋势（同单位同量级 1~6 系列合并多线），或补充同源 lineChart 形成「图—表互证」',
    ],
  });
}

function hasSpecialTableStructure(entry: IndexedComponent): boolean {
  const variant = asString(entry.props.variant);
  return (
    variant === 'forecastMatrix' ||
    variant === 'embedded' ||
    entry.props.pinnedTop !== undefined ||
    entry.props.rowKindField !== undefined
  );
}

function lintReportTableRestraint(
  document: JsonObject,
  entry: IndexedComponent,
  dataSources: JsonObject,
  allComponents: IndexedComponent[],
  warnings: TableLintFinding[],
): void {
  if (asString(document.layout) !== 'report' || entry.props.rowExpansion !== undefined) return;
  const sourceId = asString(entry.data.main);
  const ds = sourceId && isRecord(dataSources[sourceId]) ? (dataSources[sourceId] as JsonObject) : undefined;
  if (!sourceId || !ds || hasRowReshapingCompute(ds)) return;
  const raw = rawRowsForAxisLint(ds);
  if (!raw || raw.rows.length === 0) return;
  const rowCount = raw.rows.length;
  const leafCols = countLeafColumns(entry.props.columns);
  if (rowCount === 1) {
    pushSingleRowTableWarning(entry, sourceId, warnings);
    return;
  }
  if (
    rowCount <= 3 &&
    leafCols <= 4 &&
    !hasSpecialTableStructure(entry) &&
    !hasCompanionVisualOnSameSource(sourceId, allComponents, TABLE_COMPANION_VISUAL_TYPES)
  ) {
    pushTinyNarrowTableWarning(entry, sourceId, rowCount, leafCols, warnings);
    return;
  }
  lintReportTimeSeriesTableWithoutChart(entry, sourceId, ds, rowCount, leafCols, allComponents, warnings);
}

function lintTableCrossNodeExtras(
  document: JsonObject,
  entry: IndexedComponent,
  dataSources: JsonObject,
  filterMap: Map<string, JsonObject>,
  allComponents: IndexedComponent[],
  warnings: TableLintFinding[],
): void {
  lintTableRowExpansion(entry, dataSources, warnings);
  lintTableConditionalColumns(entry, filterMap, warnings);
  lintReportTableRestraint(document, entry, dataSources, allComponents, warnings);
}

function lintComponentVisibility(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  const cond = isRecord(entry.component.visibleWhen) ? entry.component.visibleWhen : undefined;
  const filterId = cond ? asString(cond.filter) : undefined;
  if (filterId && !filterMap.has(filterId)) {
    warnings.push({
      severity: 'warning',
      code: 'CONDITION_MISSING_FILTER_REF',
      path: `${entry.path}/visibleWhen/filter`,
      relatedPaths: ['/filters'],
      message: `组件 visibleWhen 引用了未在顶层 filters[] 声明的筛选器 "${filterId}"。`,
      fixOptions: [`在顶层 /filters 声明 "${filterId}"，或修正 visibleWhen.filter`],
    });
  }
}

function checkScrollToAmbiguity(
  action: unknown,
  actionPath: string,
  sectionPaths: Map<string, string>,
  componentPaths: Map<string, string>,
  warnings: TableLintFinding[],
): void {
  const targetId = isRecord(action) ? asString(action.scrollTo) : undefined;
  if (!targetId) return;
  const sectionPath = sectionPaths.get(targetId);
  const componentPath = componentPaths.get(targetId);
  if (!sectionPath || !componentPath) return;
  warnings.push({
    severity: 'warning',
    code: 'METRIC_SCROLL_TO_AMBIGUOUS_ID',
    path: `${actionPath}/scrollTo`,
    relatedPaths: [componentPath, sectionPath],
    message: `scrollTo 引用的 "${targetId}" 同时是组件 ID 和分区 ID；运行时将优先滚动到组件，请在创作期修改其中一个 ID 消除歧义。`,
    fixOptions: [
      `修改组件 ${componentPath}/id 或分区 ${sectionPath}/id，使两者不重名`,
      `然后同步更新 ${actionPath}/scrollTo 指向唯一目标 ID`,
    ],
  });
}

const METRIC_CHANGE_LABEL_RE = /(同比|环比|较上月|较昨日|较上周|较去年|\byoy\b|\bmom\b|\bdod\b|\bwow\b)/i;

function collectConditionFilterRefs(cond: unknown, out: string[]): void {
  if (!isRecord(cond)) return;
  const filterId = asString(cond.filter);
  if (filterId) out.push(filterId);
  for (const key of ['all', 'any'] as const) {
    if (!Array.isArray(cond[key])) continue;
    for (const child of cond[key]) collectConditionFilterRefs(child, out);
  }
  if (cond.not !== undefined) collectConditionFilterRefs(cond.not, out);
}

function isChangeLikeMetricRow(
  row: JsonObject,
  entry: IndexedComponent,
  dataSources: JsonObject,
): boolean {
  const label = asString(row.label);
  if (label && METRIC_CHANGE_LABEL_RE.test(label)) return true;
  const slot = isRecord(row.valueField) ? (asString(row.valueField.data) ?? 'main') : 'main';
  const fieldId = bindingFieldName(row.valueField);
  const sourceId = asString(entry.data[slot]);
  if (!fieldId || !sourceId) return false;
  const fieldDef = getDataSourceFields(dataSources, sourceId)[fieldId];
  return isRecord(fieldDef) && asString(fieldDef.defaultFormat) === 'yoy-p-signed';
}

function checkChangeVisibleWhenFilters(
  change: JsonObject,
  changePath: string,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  const filterRefs: string[] = [];
  collectConditionFilterRefs(change.visibleWhen, filterRefs);
  for (const filterId of filterRefs) {
    if (filterMap.has(filterId)) continue;
    warnings.push({
      severity: 'warning',
      code: 'METRIC_CHANGE_CONDITIONAL_MISSING_FILTER',
      path: `${changePath}/visibleWhen`,
      relatedPaths: ['/filters'],
      message: `metricCard 变化项 visibleWhen 引用了未在顶层 filters[] 声明的筛选器 "${filterId}"。`,
      fixOptions: [`在顶层 /filters 声明 "${filterId}"，或修正变化项 visibleWhen.filter`],
    });
  }
}

function lintMetricCardRowActionsAndVisibility(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
  sectionPaths: Map<string, string>,
  componentPaths: Map<string, string>,
  warnings: TableLintFinding[],
): void {
  for (const key of ['rows', 'secondaryRows'] as const) {
    const rows = Array.isArray(entry.props[key]) ? entry.props[key] : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!isRecord(row)) continue;
      checkScrollToAmbiguity(row.action, `${entry.path}/props/${key}/${i}/action`, sectionPaths, componentPaths, warnings);
      const changes = Array.isArray(row.changes) ? row.changes : [];
      for (let j = 0; j < changes.length; j++) {
        const change = changes[j];
        if (!isRecord(change)) continue;
        const changePath = `${entry.path}/props/${key}/${i}/changes/${j}`;
        checkScrollToAmbiguity(change.action, `${changePath}/action`, sectionPaths, componentPaths, warnings);
        checkChangeVisibleWhenFilters(change, changePath, filterMap, warnings);
      }
    }
  }
}

function lintPrimaryDetailSecondaryChanges(
  entry: IndexedComponent,
  secondaryRows: unknown[],
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (entry.props.variant !== 'primaryDetail') return;
  for (let i = 0; i < secondaryRows.length; i++) {
    const row = secondaryRows[i];
    if (!isRecord(row) || (Array.isArray(row.changes) && row.changes.length > 0)) continue;
    if (!isChangeLikeMetricRow(row, entry, dataSources)) continue;
    warnings.push({
      severity: 'warning',
      code: 'METRIC_SECONDARY_ROW_CHANGE_FIELD',
      path: `${entry.path}/props/secondaryRows/${i}`,
      relatedPaths: [`${entry.path}/props/rows/0`],
      message: `primaryDetail 的 secondaryRows[${i}]（"${asString(row.label) ?? ''}"）疑似同比/环比变化项，放于 secondaryRows 将失去自动正负着色与条件显隐能力。`,
      fixOptions: [`将该项迁入 ${entry.path}/props/rows/0/changes[]，仅在 secondaryRows 保留同卡附属独立业务指标`],
    });
  }
}

function lintBareChangeCard(
  entry: IndexedComponent,
  rows: unknown[],
  secondaryRows: unknown[],
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (rows.length !== 1 || secondaryRows.length > 0 || entry.props.progress) return;
  const firstRow = rows[0];
  if (!isRecord(firstRow)) return;
  if (Array.isArray(firstRow.changes) && firstRow.changes.length > 0) return;
  if (!isChangeLikeMetricRow(firstRow, entry, dataSources)) return;
  warnings.push({
    severity: 'warning',
    code: 'METRIC_BARE_CHANGE_CARD',
    path: `${entry.path}/props/rows/0`,
    relatedPaths: [entry.path],
    message: `指标卡 "${asString(entry.component.id) ?? ''}" 仅展示单一同比/环比变化项（"${asString(firstRow.label) ?? ''}"），不宜单独拆成裸变化卡。`,
    fixOptions: ['将该变化指标合入对应主指标卡的 props.rows[0].changes[]'],
  });
}

function lintMetricCard(
  entry: IndexedComponent,
  dataSources: JsonObject,
  filterMap: Map<string, JsonObject>,
  sectionPaths: Map<string, string>,
  componentPaths: Map<string, string>,
  warnings: TableLintFinding[],
): void {
  const rows = Array.isArray(entry.props.rows) ? entry.props.rows : [];
  const secondaryRows = Array.isArray(entry.props.secondaryRows) ? entry.props.secondaryRows : [];
  lintMetricCardRowActionsAndVisibility(entry, filterMap, sectionPaths, componentPaths, warnings);
  lintPrimaryDetailSecondaryChanges(entry, secondaryRows, dataSources, warnings);
  lintBareChangeCard(entry, rows, secondaryRows, dataSources, warnings);
}

function expandFlatFields(rawFields: JsonObject): Record<string, QueryDataSourceFieldDefinition> {
  const out: Record<string, QueryDataSourceFieldDefinition> = {};
  for (const [id, def] of Object.entries(rawFields)) {
    if (isRecord(def) && typeof def.type === 'string' && typeof def.role === 'string') {
      out[id] = def as unknown as QueryDataSourceFieldDefinition;
    }
  }
  return out;
}

function expandGroupedFields(rawFields: JsonObject): Record<string, QueryDataSourceFieldDefinition> {
  const expanded: Record<string, QueryDataSourceFieldDefinition> = {};
  for (const [groupKey, role] of [
    ['dimensions', 'dimension'],
    ['measures', 'measure'],
  ] as const) {
    const group = rawFields[groupKey];
    if (!isRecord(group)) continue;
    for (const [id, def] of Object.entries(group)) {
      if (!isRecord(def) || typeof def.type !== 'string') continue;
      const resolvedRole = def.type === 'money' ? 'measure' : role;
      expanded[id] = { ...def, role: resolvedRole } as unknown as QueryDataSourceFieldDefinition;
    }
  }
  return expanded;
}

function expandQueryFieldsForLint(rawFields: unknown): Record<string, QueryDataSourceFieldDefinition> {
  if (!isRecord(rawFields)) return {};
  const isGrouped = Object.hasOwn(rawFields, 'dimensions') || Object.hasOwn(rawFields, 'measures');
  return isGrouped ? expandGroupedFields(rawFields) : expandFlatFields(rawFields);
}

function pushScalarMismatchWarning(
  sourceId: string,
  item: { fieldId: string; queryField: string; count: number; expectedType?: string },
  warnings: TableLintFinding[],
): void {
  const fix =
    item.expectedType === 'date'
      ? `若字段 "${item.fieldId}" 为月/季/年粒度（如 "2026-04"），请将 /dataSources/${sourceId}/fields/${item.fieldId}/type 改为 "string"（仅完整 YYYY-MM-DD 日期使用 "date"）`
      : `修正 /dataSources/${sourceId}/fields/${item.fieldId}/type 以匹配真实返回标量类型`;
  warnings.push({
    severity: 'warning',
    code: 'INITIAL_ROW_SCALAR_TYPE_MISMATCH',
    path: `/dataSources/${sourceId}/source/initial/rows`,
    relatedPaths: [`/dataSources/${sourceId}/fields/${item.fieldId}`],
    message: `查询数据源 "${sourceId}" 的初始行字段 "${item.queryField}"（映射为 "${item.fieldId}"）有 ${item.count} 行值与声明类型 "${item.expectedType ?? 'unknown'}" 不匹配，将被统一运行时降级。`,
    fixOptions: [fix, `或修正 /dataSources/${sourceId}/source/initial/rows 中 "${item.queryField}" 的值格式`],
  });
}

function lintSingleQuerySourceInitialRows(
  sourceId: string,
  ds: unknown,
  warnings: TableLintFinding[],
): void {
  if (!isRecord(ds) || !isRecord(ds.source) || ds.source.type !== 'query') return;
  const initial = isRecord(ds.source.initial) ? ds.source.initial : undefined;
  if (!initial || !Array.isArray(initial.rows) || initial.rows.length === 0) return;
  const fields = expandQueryFieldsForLint(ds.fields);
  if (Object.keys(fields).length === 0) return;
  const normalized = normalizeQueryRows(initial.rows, fields);
  if (!normalized.ok || !normalized.warnings?.length) return;
  for (const item of normalized.warnings) {
    if (item.code === 'SCALAR_TYPE_MISMATCH') {
      pushScalarMismatchWarning(sourceId, item, warnings);
    }
  }
}

function hasIocRegionHeaderControl(
  filterMap: Map<string, JsonObject>,
  allComponents: IndexedComponent[],
): boolean {
  const regionFilter = filterMap.get('region');
  if (isRecord(regionFilter) && Array.isArray(regionFilter.hierarchy) && regionFilter.hierarchy.length >= 2) {
    return true;
  }
  return allComponents.some(
    (entry) =>
      entry.type === 'iocHeader' &&
      Array.isArray(entry.props.components) &&
      entry.props.components.some((ctrl) => isRecord(ctrl) && ctrl.type === 'regionFilter'),
  );
}

function lintNamedSetRef(
  refId: string,
  refPath: string,
  relatedPath: string,
  kind: 'rowFilter' | 'defaultSort',
  hasIocRegion: boolean,
  warnings: TableLintFinding[],
): void {
  const suggestion = suggestBuiltinNamedSetId(refId);
  const hostProp = kind === 'rowFilter' ? 'valueSets' : 'sortOrders';
  const codePrefix = kind === 'rowFilter' ? 'DATASOURCE_ROW_FILTER' : 'TABLE_DEFAULT_SORT';
  if (suggestion) {
    warnings.push({
      severity: 'warning',
      code: `${codePrefix}_TYPO_SET_ID`,
      path: refPath,
      relatedPaths: [relatedPath],
      message: `${kind} 引用的标识 "${refId}" 疑似拼写错误或非标准组织集合名，请改用标准内建标识 "${suggestion}"。`,
      fixOptions: [`将 ${refPath} 修正为 "${suggestion}"`],
    });
    return;
  }
  if (!isBuiltinIocNamedSetId(refId)) {
    warnings.push({
      severity: 'warning',
      code: `${codePrefix}_CUSTOM_NAMED_SET`,
      path: refPath,
      relatedPaths: [relatedPath],
      message: `${kind} 引用了自定义命名标识 "${refId}"；请确认集成应用已在 mount/update 中注入同名 ${hostProp}，若意在对齐 IOC 页头组织树请使用 "region-dept" 或 "rep-office"。`,
      fixOptions: [
        `若需自动桥接 IOC 页头组织树，将 ${refPath} 改为 "region-dept" 或 "rep-office"`,
        `若为业务自定义集合，确认集成应用已注入 ${hostProp}["${refId}"]`,
      ],
    });
    return;
  }
  if (!hasIocRegion) {
    warnings.push({
      severity: 'warning',
      code: `${codePrefix}_MISSING_IOC_REGION`,
      path: refPath,
      relatedPaths: ['/filters', relatedPath],
      message: `${kind} 引用了内建组织标识 "${refId}"，但当前页面未声明 IOC region 页头筛选；引擎无法自动桥接页头候选树，运行时仅在集成应用显式注入 ${hostProp}["${refId}"] 时生效。`,
      fixOptions: [
        '在首分区 iocHeader 中接入 regionFilter（或声明层级 filters.region）以启用自动桥接',
        `或确认集成应用在 mount/update 中显式传入 ${hostProp}["${refId}"]`,
      ],
    });
  }
}

function lintDataSourceRowFilters(
  dataSources: JsonObject,
  hasIocRegion: boolean,
  warnings: TableLintFinding[],
): void {
  for (const [sourceId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !Array.isArray(ds.rowFilter)) continue;
    ds.rowFilter.forEach((rule, index) => {
      if (!isRecord(rule)) return;
      const setId = asString(rule.in);
      if (!setId) return;
      lintNamedSetRef(
        setId,
        `/dataSources/${sourceId}/rowFilter/${index}/in`,
        `/dataSources/${sourceId}`,
        'rowFilter',
        hasIocRegion,
        warnings,
      );
    });
  }
}

function lintTableDefaultSortOrders(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  const rules = Array.isArray(entry.props.defaultSort) ? entry.props.defaultSort : [];
  rules.forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const orderId = asString(rule.order);
    if (!orderId) return;
    const suggestion = suggestBuiltinNamedSetId(orderId);
    if (!suggestion) return;
    warnings.push({
      severity: 'warning',
      code: 'TABLE_DEFAULT_SORT_TYPO_SET_ID',
      path: `${entry.path}/props/defaultSort/${index}/order`,
      relatedPaths: [entry.path],
      message: `defaultSort 引用的标识 "${orderId}" 疑似拼写错误或非标准组织集合名，请改用标准内建标识 "${suggestion}"。`,
      fixOptions: [`将 ${entry.path}/props/defaultSort/${index}/order 修正为 "${suggestion}"`],
    });
  });
}

function lintInitialRowScalarTypes(dataSources: JsonObject, warnings: TableLintFinding[]): void {
  for (const [sourceId, ds] of Object.entries(dataSources)) {
    lintSingleQuerySourceInitialRows(sourceId, ds, warnings);
  }
}

export function lintCrossNodeRules(document: JsonObject, warnings: TableLintFinding[]): void {
  const dataSources = isRecord(document.dataSources) ? document.dataSources : {};
  const filterMap = indexFilters(document);
  const sectionPaths = indexSectionPaths(document);
  const sectionIds = new Set(sectionPaths.keys());
  const consumedFilters = collectConsumedFilterIds(document, dataSources);
  const allComponents: IndexedComponent[] = [];
  collectComponents(document.sections, '/sections', allComponents);
  const componentPaths = indexComponentPaths(allComponents);
  const hasIocRegion = hasIocRegionHeaderControl(filterMap, allComponents);

  lintInitialRowScalarTypes(dataSources, warnings);
  lintDataSourceRowFilters(dataSources, hasIocRegion, warnings);
  lintHierarchyFilterBindings(filterMap, dataSources, warnings);
  lintPlainSectionBareCharts(document, warnings);

  for (const entry of allComponents) {
    lintComponentVisibility(entry, filterMap, warnings);
    if (entry.type === 'barChart' || entry.type === 'lineChart') {
      lintDualAxisChart(entry, dataSources, warnings);
      lintChartDuplicateAxis(entry, dataSources, warnings);
    }
    else if (entry.type === 'pieChart') lintPieChart(entry, dataSources, warnings);
    else if (entry.type === 'categoryBreakdown') lintCategoryBreakdown(entry, allComponents, warnings);
    else if (entry.type === 'filterGroup') lintFilterGroup(entry, filterMap, dataSources, warnings);
    else if (entry.type === 'iocHeader') lintIocHeader(entry, filterMap, dataSources, consumedFilters, warnings);
    else if (entry.type === 'mapChart') lintMapChart(entry, filterMap, warnings);
    else if (entry.type === 'tabContainer') lintTabContainer(entry, warnings);
    else if (entry.type === 'aiSummary') lintAiSummary(entry, dataSources, sectionIds, warnings);
    else if (entry.type === 'table') {
      lintTableCrossNodeExtras(document, entry, dataSources, filterMap, allComponents, warnings);
      lintTableDefaultSortOrders(entry, warnings);
    }
    else if (entry.type === 'metricCard') lintMetricCard(entry, dataSources, filterMap, sectionPaths, componentPaths, warnings);
  }
}
