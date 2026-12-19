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

function lintDashboardMetricSummaryVariant(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (asString(index.document.layout) !== 'dashboard' || entry.props.variant !== 'summary') {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'DASHBOARD_METRIC_SUMMARY_VARIANT',
    path: `${entry.path}/props/variant`,
    relatedPaths: [entry.path],
    message: `看板（dashboard）指标卡 "${asString(entry.component.id) ?? ''}" 禁止使用报告渐变风格的 variant: "summary"。`,
    fixOptions: [
      '改用 primaryDetail（主指标 + 变化项）、compactStack（多指标纵向/等式）或 compactStrip（双指标并排）',
    ],
  });
}

export function lintRankingDetailCard(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (asString(index.document.layout) !== 'dashboard') {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'DASHBOARD_RANKING_DETAIL_CARD',
    path: entry.path,
    relatedPaths: ['/layout'],
    message: `看板（dashboard）组件 "${asString(entry.component.id) ?? ''}" 禁止混用分析报告叙事组件 rankingDetailCard。`,
    fixOptions: ['在看板中改用 rankingCard（简洁排行）或 table（明细下钻表）'],
  });
}

export function lintMetricCard(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const rows = Array.isArray(entry.props.rows) ? entry.props.rows : [];
  const secondaryRows = Array.isArray(entry.props.secondaryRows) ? entry.props.secondaryRows : [];
  lintDashboardMetricSummaryVariant(entry, index, warnings);
  lintMetricCardRowActionsAndVisibility(entry, index, warnings);
  lintPrimaryDetailSecondaryChanges(entry, secondaryRows, index.dataSources, warnings);
  lintBareChangeCard(entry, rows, secondaryRows, index.dataSources, warnings);
}
