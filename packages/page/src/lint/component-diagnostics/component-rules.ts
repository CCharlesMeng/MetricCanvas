/**
 * Non-chart, non-filter, non-table component cross-node lint rules:
 * tabContainer, aiSummary, and metricCard.
 */
import {
  asString,
  bindingFieldName,
  conditionFilterRefs,
  getDataSourceFields,
  isRecord,
  type IndexedComponent,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from '../page-lint-index';

const METRIC_CHANGE_LABEL_RE =
  /(?:同比|环比|较上月|较昨日|较上周|较去年|\byoy\b|\bmom\b|\bdod\b|\bwow\b)/i;
const COMPOSITE_NON_DATA_CHILD_TYPES = new Set(['filterGroup', 'button', 'text']);
const TALL_COMPONENT_TYPES = new Set(['barChart', 'lineChart', 'pieChart', 'mapChart', 'table']);

function hasNonEmptyTitle(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.param === 'string' ||
    typeof value.filter === 'string' ||
    (Array.isArray(value.parts) && value.parts.length > 0)
  );
}

function resolveRelatedDataSourceId(item: unknown): string | undefined {
  if (typeof item === 'string') {
    return item;
  }
  if (isRecord(item)) {
    return asString(item.dataSource);
  }
  return undefined;
}

export function lintTabContainer(entry: IndexedComponent, warnings: TableLintFinding[]): void {
  const defaultTab = asString(entry.props.defaultTab);
  const tabs = Array.isArray(entry.props.tabs) ? entry.props.tabs : [];
  if (!defaultTab) {
    return;
  }
  const tabIds = new Set(
    tabs
      .filter(isRecord)
      .map((t): string | undefined => asString(t.id))
      .filter(Boolean),
  );
  if (!tabIds.has(defaultTab)) {
    warnings.push({
      severity: 'warning',
      code: 'TAB_DEFAULT_NOT_FOUND',
      path: `${entry.path}/props/defaultTab`,
      relatedPaths: [`${entry.path}/props/tabs`],
      message: `tabContainer.props.defaultTab "${defaultTab}" 不在 tabs[].id 列表中。`,
      fixOptions: [
        `将 defaultTab 改为已声明的 tab id：${[...tabIds].join(', ') || '(先声明 tabs)'}`,
      ],
    });
  }
}

export function lintAiSummary(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const relSources = Array.isArray(entry.props.relatedDataSources)
    ? entry.props.relatedDataSources
    : [];
  for (let i = 0; i < relSources.length; i++) {
    const id = resolveRelatedDataSourceId(relSources[i]);
    if (id && !Object.hasOwn(index.dataSources, id)) {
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
    if (id && !index.sectionIds.has(id)) {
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

function checkScrollToAmbiguity(
  action: unknown,
  actionPath: string,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const targetId = isRecord(action) ? asString(action.scrollTo) : undefined;
  if (!targetId) {
    return;
  }
  const sectionPath = index.sectionPaths.get(targetId);
  const componentPath = index.componentPaths.get(targetId);
  if (!sectionPath || !componentPath) {
    return;
  }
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

function isChangeLikeMetricRow(
  row: JsonObject,
  entry: IndexedComponent,
  dataSources: JsonObject,
): boolean {
  const label = asString(row.label);
  if (label && METRIC_CHANGE_LABEL_RE.test(label)) {
    return true;
  }
  const slot = isRecord(row.valueField) ? (asString(row.valueField.data) ?? 'main') : 'main';
  const fieldId = bindingFieldName(row.valueField);
  const sourceId = asString(entry.data[slot]);
  if (!fieldId || !sourceId) {
    return false;
  }
  const fieldDef = getDataSourceFields(dataSources, sourceId)[fieldId];
  return isRecord(fieldDef) && asString(fieldDef.defaultFormat) === 'yoy-p-signed';
}

function checkChangeVisibleWhenFilters(
  change: JsonObject,
  changePath: string,
  visibilityFilters: ReadonlyMap<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  for (const { filterId } of conditionFilterRefs(change.visibleWhen)) {
    if (visibilityFilters.has(filterId)) {
      continue;
    }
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
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  for (const key of ['rows', 'secondaryRows'] as const) {
    const rows = Array.isArray(entry.props[key]) ? entry.props[key] : [];
    for (let i = 0; i < rows.length; i++) {
      const row: unknown = rows[i];
      if (!isRecord(row)) {
        continue;
      }
      checkScrollToAmbiguity(row.action, `${entry.path}/props/${key}/${i}/action`, index, warnings);
      const changes = Array.isArray(row.changes) ? row.changes : [];
      for (let j = 0; j < changes.length; j++) {
        const change: unknown = changes[j];
        if (!isRecord(change)) {
          continue;
        }
        const changePath = `${entry.path}/props/${key}/${i}/changes/${j}`;
        checkScrollToAmbiguity(change.action, `${changePath}/action`, index, warnings);
        checkChangeVisibleWhenFilters(change, changePath, index.visibilityFilters, warnings);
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
  if (entry.props.variant !== 'primaryDetail') {
    return;
  }
  for (let i = 0; i < secondaryRows.length; i++) {
    const row = secondaryRows[i];
    if (!isRecord(row) || (Array.isArray(row.changes) && row.changes.length > 0)) {
      continue;
    }
    if (!isChangeLikeMetricRow(row, entry, dataSources)) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'METRIC_SECONDARY_ROW_CHANGE_FIELD',
      path: `${entry.path}/props/secondaryRows/${i}`,
      relatedPaths: [`${entry.path}/props/rows/0`],
      message: `primaryDetail 的 secondaryRows[${i}]（"${asString(row.label) ?? ''}"）疑似同比/环比变化项，放于 secondaryRows 将失去自动正负着色与条件显隐能力。`,
      fixOptions: [
        `将该项迁入 ${entry.path}/props/rows/0/changes[]，仅在 secondaryRows 保留同卡附属独立业务指标`,
      ],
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
  if (rows.length !== 1 || secondaryRows.length > 0 || entry.props.progress) {
    return;
  }
  const firstRow = rows[0];
  if (!isRecord(firstRow)) {
    return;
  }
  if (Array.isArray(firstRow.changes) && firstRow.changes.length > 0) {
    return;
  }
  if (!isChangeLikeMetricRow(firstRow, entry, dataSources)) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'METRIC_BARE_CHANGE_CARD',
    path: `${entry.path}/props/rows/0`,
    relatedPaths: [entry.path],
    message: `指标卡 "${asString(entry.component.id) ?? ''}" 仅展示单一同比/环比变化项（"${asString(firstRow.label) ?? ''}"），不宜单独拆成裸变化卡。`,
    fixOptions: ['将该变化指标合入对应主指标卡的 props.rows[0].changes[]'],
  });
}

export function lintMetricCard(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const rows = Array.isArray(entry.props.rows) ? entry.props.rows : [];
  const secondaryRows = Array.isArray(entry.props.secondaryRows) ? entry.props.secondaryRows : [];
  lintMetricCardRowActionsAndVisibility(entry, index, warnings);
  lintPrimaryDetailSecondaryChanges(entry, secondaryRows, index.dataSources, warnings);
  lintBareChangeCard(entry, rows, secondaryRows, index.dataSources, warnings);
}

function lintSectionDuplicateTitle(
  sec: JsonObject,
  secIndex: number,
  components: readonly unknown[],
  warnings: TableLintFinding[],
): void {
  if (!hasNonEmptyTitle(sec.title) || components.length !== 1) {
    return;
  }
  const child = components[0];
  if (!isRecord(child) || !isRecord(child.props) || !hasNonEmptyTitle(child.props.title)) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'SECTION_COMPONENT_DUPLICATE_TITLE',
    path: `/sections/${secIndex}/components/0/props/title`,
    relatedPaths: [`/sections/${secIndex}/title`],
    message: `内容分区 "${asString(sec.id) ?? secIndex}" 声明了标题且仅含 1 个自带 props.title 的组件，会渲染双层重复标题。`,
    fixOptions: [
      `移除 /sections/${secIndex}/components/0/props/title，保留内容分区标题`,
      `或移除 /sections/${secIndex}/title，保留组件自身标题`,
    ],
  });
}

function lintSectionTabInCard(
  sec: JsonObject,
  secIndex: number,
  components: readonly unknown[],
  warnings: TableLintFinding[],
): void {
  if (asString(sec.container) !== 'card') {
    return;
  }
  for (let j = 0; j < components.length; j++) {
    const comp = components[j];
    if (!isRecord(comp) || asString(comp.type) !== 'tabContainer') {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'TAB_CONTAINER_IN_CARD_SECTION',
      path: `/sections/${secIndex}/components/${j}`,
      relatedPaths: [`/sections/${secIndex}/container`],
      message: `tabContainer 位于 container: "card" 的内容分区 "${asString(sec.id) ?? secIndex}" 内；tabContainer 自带白卡外观，外层套 card 会产生双层白卡与顶部多余留白。`,
      fixOptions: [
        `将 /sections/${secIndex}/container 改为 "plain"`,
        '若该分区包含其他需要卡片底的组件，请将 tabContainer 拆至独立的 container: "plain" 内容分区',
      ],
    });
  }
}

function lintSectionKpiMixedInCard(
  isDashboard: boolean,
  sec: JsonObject,
  secIndex: number,
  components: readonly unknown[],
  warnings: TableLintFinding[],
): void {
  if (!isDashboard || asString(sec.container) !== 'card') {
    return;
  }
  const types = components
    .map((comp): string | undefined => (isRecord(comp) ? asString(comp.type) : undefined))
    .filter((type): type is string => Boolean(type));
  if (!types.includes('metricCard')) {
    return;
  }
  const tallTypes = [...new Set(types.filter((type): boolean => TALL_COMPONENT_TYPES.has(type)))];
  if (tallTypes.length === 0) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'KPI_MIXED_WITH_TALL_COMPONENT_IN_CARD',
    path: `/sections/${secIndex}/components`,
    relatedPaths: [`/sections/${secIndex}/container`],
    message: `看板内容分区 "${asString(sec.id) ?? secIndex}" 使用 container: "card" 且同时混排了 metricCard 与高组件（${tallTypes.join(', ')}），会导致指标卡被拉伸出现大块空白。`,
    fixOptions: [
      '将 metricCard 拆分为独立的 container: "plain" 指标卡行内容分区，与图表或明细表分区分离',
    ],
  });
}

export function lintSectionLayoutRules(
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const sections = Array.isArray(index.document.sections) ? index.document.sections : [];
  const isDashboard = asString(index.document.layout) === 'dashboard';
  for (let i = 0; i < sections.length; i++) {
    const sec: unknown = sections[i];
    if (!isRecord(sec)) {
      continue;
    }
    const components = Array.isArray(sec.components) ? sec.components : [];
    lintSectionDuplicateTitle(sec, i, components, warnings);
    lintSectionTabInCard(sec, i, components, warnings);
    lintSectionKpiMixedInCard(isDashboard, sec, i, components, warnings);
  }
}

export function lintCompositeCard(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  if (!hasNonEmptyTitle(entry.props.title) || !Array.isArray(entry.props.components)) {
    return;
  }
  const dataChildren: Array<{ index: number; child: JsonObject }> = [];
  for (let i = 0; i < entry.props.components.length; i++) {
    const child: unknown = entry.props.components[i];
    if (!isRecord(child)) {
      continue;
    }
    const childType = asString(child.type) ?? '';
    if (!COMPOSITE_NON_DATA_CHILD_TYPES.has(childType)) {
      dataChildren.push({ index: i, child });
    }
  }
  if (dataChildren.length !== 1) {
    return;
  }
  const [{ index: childIndex, child }] = dataChildren;
  if (!isRecord(child.props) || !hasNonEmptyTitle(child.props.title)) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'SECTION_COMPONENT_DUPLICATE_TITLE',
    path: `${entry.path}/props/components/${childIndex}/props/title`,
    relatedPaths: [`${entry.path}/props/title`],
    message: `组合卡 "${asString(entry.component.id) ?? entry.path}" 声明了 props.title 且仅含 1 个自带 props.title 的数据呈现子组件，会渲染双层重复标题。`,
    fixOptions: [
      `移除 ${entry.path}/props/components/${childIndex}/props/title，保留组合卡标题`,
      `或移除 ${entry.path}/props/title，保留子组件自身标题`,
    ],
  });
}

export function lintRankingCard(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (asString(index.document.layout) !== 'dashboard') {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'DASHBOARD_REPORT_ONLY_RANKING_CARD',
    path: `${entry.path}/type`,
    relatedPaths: ['/layout'],
    message: `看板布局形态（layout: "dashboard"）不应使用 "${entry.type}"；rankingCard / rankingDetailCard 为 report 布局形态专属组件。`,
    fixOptions: [
      `将 ${entry.path} 改用 table（明细排行）或横向 barChart（Top N 对比）`,
      '若页面用于一次性分析报告，请将顶层 layout 设为 "report"',
    ],
  });
}
