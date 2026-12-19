/**
 * Filter, visibility condition, and IOC header cross-node lint rules.
 */
import {
  asString,
  conditionFilterRefs,
  isRecord,
  type IndexedComponent,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from '../page-lint-index';

const IOC_KEY_OFFICE_FILTER_IDS = new Set(['key-office', 'key-national-only', 'key-rep-only']);
const CNY_OPTION_TOKEN_RE = /^(?:cny|rmb|人民币|元|￥)$/i;
const USD_OPTION_TOKEN_RE = /^(?:usd|美元|美金|\$)$/i;

function optionMatchesToken(option: unknown, pattern: RegExp): boolean {
  if (!isRecord(option)) {
    return false;
  }
  const value = asString(option.value)?.trim() ?? '';
  const label = asString(option.label)?.trim() ?? '';
  return pattern.test(value) || pattern.test(label);
}

function hasCurrencyOptionPair(options: unknown): boolean {
  if (!Array.isArray(options) || options.length < 2 || options.length > 3) {
    return false;
  }
  let hasCny = false;
  let hasUsd = false;
  for (const option of options as readonly unknown[]) {
    const isCny = optionMatchesToken(option, CNY_OPTION_TOKEN_RE);
    const isUsd = optionMatchesToken(option, USD_OPTION_TOKEN_RE);
    if (!isCny && !isUsd) {
      return false;
    }
    hasCny ||= isCny;
    hasUsd ||= isUsd;
  }
  return hasCny && hasUsd;
}

function isCurrencySwitcherFilter(
  filterId: string,
  filterDef: JsonObject,
  optionsOverride: unknown,
  index: PageLintIndex,
): boolean {
  if (index.numberRangeUnitFilters.has(filterId)) {
    return true;
  }
  return hasCurrencyOptionPair(optionsOverride ?? filterDef.options);
}

function collectIocHeaderFilterIds(props: JsonObject): string[] {
  const seen = new Set<string>();
  const add = (id: unknown): void => {
    if (typeof id === 'string') {
      seen.add(id);
    }
  };
  if (Array.isArray(props.filterIds)) {
    props.filterIds.forEach(add);
  }
  if (Array.isArray(props.filterRows)) {
    for (const row of props.filterRows as readonly unknown[]) {
      if (isRecord(row) && Array.isArray(row.filterIds)) {
        row.filterIds.forEach(add);
      }
    }
  }
  if (Array.isArray(props.components)) {
    for (const ctrl of props.components as readonly unknown[]) {
      if (isRecord(ctrl) && ctrl.type === 'filterControl' && isRecord(ctrl.props)) {
        add(ctrl.props.filterId);
      }
    }
  }
  return [...seen];
}

function isIocKeyOfficeHostConsumed(
  filterId: string,
  consumedFilters: ReadonlySet<string>,
): boolean {
  return IOC_KEY_OFFICE_FILTER_IDS.has(filterId) && consumedFilters.has('region');
}

function lintIocHeaderFilterEntry(
  headerPath: string,
  filterId: string,
  filterDef: JsonObject,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const { consumedFilters } = index;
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
  if (
    isFlatDimension &&
    isCurrencySwitcherFilter(filterId, filterDef, undefined, index) &&
    asString(filterDef.display) !== 'tabs'
  ) {
    warnings.push({
      severity: 'warning',
      code: 'CURRENCY_FILTER_DROPDOWN_FORBIDDEN',
      path: `${headerPath}/props/filterIds`,
      relatedPaths: ['/filters'],
      message: `页头币种切换筛选器 "${filterId}" 必须使用分段按钮（display: "tabs"），禁止呈现为下拉框。`,
      fixOptions: [
        `在 /filters 中为 "${filterId}" 声明 display: "tabs" 且 selection: { mode: "single", required: true }`,
      ],
    });
  }
}

function collectFilterRowIds(rows: unknown[]): Set<string> {
  const moved = new Set<string>();
  for (const row of rows) {
    if (isRecord(row) && Array.isArray(row.filterIds)) {
      for (const id of row.filterIds as readonly unknown[]) {
        if (typeof id === 'string') {
          moved.add(id);
        }
      }
    }
  }
  return moved;
}

function lintIocHeaderFilterRowsPrimary(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  const props = entry.props;
  const declaredIds = Array.isArray(props.filterIds)
    ? props.filterIds.filter((id: unknown): id is string => typeof id === 'string')
    : [];
  const rows = Array.isArray(props.filterRows) ? props.filterRows : [];
  if (rows.length === 0 || declaredIds.length === 0) {
    return;
  }
  const moved = collectFilterRowIds(rows);
  if (!declaredIds.every((id): boolean => moved.has(id))) {
    return;
  }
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
  if (asString(presentation?.layout) === 'stacked') {
    return;
  }
  const unlabeledSelects: string[] = [];
  for (const id of collectIocHeaderFilterIds(entry.props)) {
    const def = filterMap.get(id);
    if (!def || asString(def.type) !== 'dimension') {
      continue;
    }
    const display = asString(def.display) ?? 'select';
    if ((display === 'select' || display === 'tree') && !asString(def.emptyLabel)) {
      unlabeledSelects.push(id);
    }
  }
  if (unlabeledSelects.length < 2) {
    return;
  }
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

function isQueryScopeBoolean(
  filterId: string,
  def: JsonObject,
  queryBoundFilters: ReadonlySet<string>,
): boolean {
  if (asString(def.type) !== 'boolean') {
    return false;
  }
  if (IOC_KEY_OFFICE_FILTER_IDS.has(filterId)) {
    return true;
  }
  const label = asString(def.label) ?? '';
  if (label.includes('重点国代') || /key[-_]?rep|key[-_]?only/i.test(filterId)) {
    return true;
  }
  return queryBoundFilters.has(filterId);
}

function headerSlotRank(
  filterId: string,
  def: JsonObject,
  queryBoundFilters: ReadonlySet<string>,
): number {
  if (isQueryScopeBoolean(filterId, def, queryBoundFilters)) {
    return 0;
  }
  const filterType = asString(def.type);
  if (filterType === 'timeRange' || filterType === 'timePoint') {
    return 1;
  }
  return 2;
}

function lintIocHeaderFilterOrder(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const declaredIds = Array.isArray(entry.props.filterIds)
    ? entry.props.filterIds.filter((id: unknown): id is string => typeof id === 'string')
    : [];
  const rows = Array.isArray(entry.props.filterRows) ? entry.props.filterRows : [];
  const moved = collectFilterRowIds(rows);
  const primary = declaredIds.filter((id): boolean => !moved.has(id));
  let maxRank = -1;
  let outOfOrder = false;
  for (const id of primary) {
    const def = index.filterMap.get(id);
    if (!def) {
      continue;
    }
    const rank = headerSlotRank(id, def, index.queryBoundFilters);
    if (rank < maxRank) {
      outOfOrder = true;
      break;
    }
    maxRank = rank;
  }
  if (!outOfOrder) {
    return;
  }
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

export function lintComponentVisibility(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const conditionPath = `${entry.path}/visibleWhen`;
  for (const { filterId, path } of conditionFilterRefs(
    entry.component.visibleWhen,
    conditionPath,
  )) {
    if (index.visibilityFilters.has(filterId)) {
      continue;
    }
    const target = path === `${conditionPath}/filter` ? 'visibleWhen.filter' : path;
    warnings.push({
      severity: 'warning',
      code: 'CONDITION_MISSING_FILTER_REF',
      path,
      relatedPaths: ['/filters'],
      message: `组件 visibleWhen 引用了未在顶层 filters[] 声明的筛选器 "${filterId}"。`,
      fixOptions: [`在顶层 /filters 声明 "${filterId}"，或修正 ${target}`],
    });
  }
}

export function lintFilterGroup(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const filterId = asString(entry.props.filterId);
  if (!filterId) {
    return;
  }
  const filterDef = index.filterMap.get(filterId);
  if (!filterDef) {
    warnings.push({
      severity: 'warning',
      code: 'FILTER_GROUP_UNDECLARED_FILTER',
      path: `${entry.path}/props/filterId`,
      relatedPaths: ['/filters'],
      message: `filterGroup 引用的 filterId "${filterId}" 未在顶层 filters[] 中声明。`,
      fixOptions: [
        `在顶层 /filters 补齐 id:"${filterId}" 的维度筛选器`,
        '或将 filterId 改为已有筛选器 ID',
      ],
    });
    return;
  }
  if (!index.queryConsumedFilters.has(filterId) && !index.fieldSelectionFilters.has(filterId)) {
    warnings.push({
      severity: 'warning',
      code: 'FILTER_GROUP_NO_QUERY_CONSUMER',
      path: `${entry.path}/props/filterId`,
      relatedPaths: ['/dataSources'],
      message: `filterGroup 绑定的筛选器 "${filterId}" 未被任何查询数据源的 filterBindings 消费。`,
      fixOptions: [`在目标查询数据源的 source.query.filterBindings 中添加 "${filterId}" 绑定`],
    });
  }
  if (
    asString(entry.props.display) === 'select' &&
    isCurrencySwitcherFilter(filterId, filterDef, entry.props.options, index)
  ) {
    warnings.push({
      severity: 'warning',
      code: 'CURRENCY_FILTER_DROPDOWN_FORBIDDEN',
      path: `${entry.path}/props/display`,
      relatedPaths: ['/filters'],
      message: `币种切换 filterGroup "${filterId}" 必须使用按钮组（display: "buttons" 或省略），禁止使用下拉框（display: "select"）。`,
      fixOptions: ['将 filterGroup.props.display 改为 "buttons" 或省略（默认按钮组）'],
    });
  }
}

export function lintIocHeader(
  entry: IndexedComponent,
  index: PageLintIndex,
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
  lintIocHeaderFilterRowsPrimary(entry, warnings);
  lintIocHeaderSelectLabels(entry, index.filterMap, warnings);
  lintIocHeaderFilterOrder(entry, index, warnings);
  for (const filterId of collectIocHeaderFilterIds(entry.props)) {
    const filterDef = index.filterMap.get(filterId);
    if (!filterDef) {
      warnings.push({
        severity: 'warning',
        code: 'IOC_HEADER_FILTER_NOT_DECLARED',
        path: `${entry.path}/props/filterIds`,
        relatedPaths: ['/filters'],
        message: `iocHeader 绑定了未在顶层 filters[] 中声明的筛选器 "${filterId}"。`,
        fixOptions: [
          `在 /filters 中补充 "${filterId}" 定义，或从 iocHeader.props.filterIds 中移除`,
        ],
      });
      continue;
    }
    lintIocHeaderFilterEntry(entry.path, filterId, filterDef, index, warnings);
  }
}
