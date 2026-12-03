/**
 * Cross-node semantic lint rules for non-table and extended table capabilities.
 * Complements `table-linter.ts` by catching high-frequency multi-node mistakes
 * with structured `relatedPaths` and actionable `fixOptions`.
 */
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

function indexSectionIds(document: JsonObject): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(document.sections)) return ids;
  for (const sec of document.sections) {
    if (isRecord(sec) && typeof sec.id === 'string') ids.add(sec.id);
  }
  return ids;
}

function getDataSourceFields(dataSources: JsonObject, sourceId: string | undefined): JsonObject {
  if (!sourceId || !isRecord(dataSources[sourceId])) return {};
  const ds = dataSources[sourceId] as JsonObject;
  return isRecord(ds.fields) ? ds.fields : {};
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

function isFilterConsumedByAnyQuery(filterId: string, dataSources: JsonObject): boolean {
  for (const ds of Object.values(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source)) continue;
    const query = isRecord(ds.source.query) ? ds.source.query : undefined;
    if (!query) continue;
    if (isRecord(query.filterBindings) && filterId in query.filterBindings) return true;
    if (isRecord(query.modes)) return true;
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
    if (isRecord(query.filterBindings)) {
      for (const id of Object.keys(query.filterBindings)) consumed.add(id);
    }
    if (isRecord(query.modes)) walkFilterRefs(query.modes, consumed);
  }
  walkFilterRefs(document.sections, consumed);
  walkFilterRefs(document.detailViews, consumed);
  walkFilterRefs(document.sectionGroups, consumed);
  walkFilterRefs(document.filters, consumed);
  return consumed;
}

function lintIocHeaderFilterEntry(
  headerPath: string,
  filterId: string,
  filterDef: JsonObject,
  consumedFilters: ReadonlySet<string>,
  warnings: TableLintFinding[],
): void {
  if (!consumedFilters.has(filterId)) {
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

function lintIocHeader(
  entry: IndexedComponent,
  filterMap: Map<string, JsonObject>,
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

function lintHierarchyFilterBindings(
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  for (const [dsId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source) || !isRecord(ds.source.query)) continue;
    const bindings = isRecord(ds.source.query.filterBindings)
      ? ds.source.query.filterBindings
      : undefined;
    if (!bindings) continue;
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
          path: `/dataSources/${dsId}/source/query/filterBindings/${filterId}`,
          relatedPaths: ['/filters'],
          message: `数据源 "${dsId}" 绑定了层级筛选器 "${filterId}"，但未声明 levelQueryFields，切层级时无法按层级切换 DQE 维度字段。`,
          fixOptions: [
            `在 filterBindings.${filterId} 中使用 levelQueryFields: { "<levelId>": "<DQE维度字段>" } 逐级映射`,
          ],
        });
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

function lintTableCrossNodeExtras(
  entry: IndexedComponent,
  dataSources: JsonObject,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  lintTableRowExpansion(entry, dataSources, warnings);
  lintTableConditionalColumns(entry, filterMap, warnings);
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

export function lintCrossNodeRules(document: JsonObject, warnings: TableLintFinding[]): void {
  const dataSources = isRecord(document.dataSources) ? document.dataSources : {};
  const filterMap = indexFilters(document);
  const sectionIds = indexSectionIds(document);
  const consumedFilters = collectConsumedFilterIds(document, dataSources);
  const allComponents: IndexedComponent[] = [];
  collectComponents(document.sections, '/sections', allComponents);

  lintHierarchyFilterBindings(filterMap, dataSources, warnings);

  for (const entry of allComponents) {
    lintComponentVisibility(entry, filterMap, warnings);
    if (entry.type === 'barChart' || entry.type === 'lineChart') lintDualAxisChart(entry, dataSources, warnings);
    else if (entry.type === 'pieChart') lintPieChart(entry, dataSources, warnings);
    else if (entry.type === 'categoryBreakdown') lintCategoryBreakdown(entry, allComponents, warnings);
    else if (entry.type === 'filterGroup') lintFilterGroup(entry, filterMap, dataSources, warnings);
    else if (entry.type === 'iocHeader') lintIocHeader(entry, filterMap, consumedFilters, warnings);
    else if (entry.type === 'mapChart') lintMapChart(entry, filterMap, warnings);
    else if (entry.type === 'tabContainer') lintTabContainer(entry, warnings);
    else if (entry.type === 'aiSummary') lintAiSummary(entry, dataSources, sectionIds, warnings);
    else if (entry.type === 'table') lintTableCrossNodeExtras(entry, dataSources, filterMap, warnings);
  }
}
