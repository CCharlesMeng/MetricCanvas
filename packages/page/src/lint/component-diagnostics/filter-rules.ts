/**
 * Filter, visibility condition, and IOC header cross-node lint rules.
 */
import { escapePointer } from '../../json-pointer';
import { evaluateIocHeaderFilterOrder, isCurrencyOptionList } from '../../ioc/ioc-header-order';
import {
  IOC_CURRENCY_FILTER_ID,
  IOC_KEY_OFFICE_CANONICAL_ID,
  IOC_PERIOD_FILTER_ID,
} from '../../ioc/ioc-header-controls';
import {
  asString,
  conditionFilterRefs,
  getDataSourceFields,
  isRecord,
  type IndexedComponent,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from '../page-lint-index';

const IOC_KEY_OFFICE_FILTER_IDS = new Set(['key-office', 'key-national-only', 'key-rep-only']);

function isCurrencySwitcherFilter(
  filterId: string,
  filterDef: JsonObject,
  optionsOverride: unknown,
  index: PageLintIndex,
): boolean {
  if (index.numberRangeUnitFilters.has(filterId)) {
    return true;
  }
  return isCurrencyOptionList(optionsOverride ?? filterDef.options);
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

function headerControlFilterId(ctrl: JsonObject): string | undefined {
  switch (ctrl.type) {
    case 'regionFilter':
      return 'region';
    case 'periodFilter':
      return IOC_PERIOD_FILTER_ID;
    case 'keyOfficeFilter':
      return IOC_KEY_OFFICE_CANONICAL_ID;
    case 'currencyFilter':
      return IOC_CURRENCY_FILTER_ID;
    case 'filterControl':
      return isRecord(ctrl.props) ? asString(ctrl.props.filterId) : undefined;
    default:
      return undefined;
  }
}

function collectDeclaredHeaderIds(props: JsonObject): {
  readonly ids: string[];
  readonly key: 'components' | 'filterIds';
} {
  if (Array.isArray(props.components)) {
    const ids: string[] = [];
    for (const ctrl of props.components as readonly unknown[]) {
      if (!isRecord(ctrl)) {
        continue;
      }
      const id = headerControlFilterId(ctrl);
      if (id) {
        ids.push(id);
      }
    }
    return { ids, key: 'components' };
  }
  const ids = Array.isArray(props.filterIds)
    ? props.filterIds.filter((id: unknown): id is string => typeof id === 'string')
    : [];
  return { ids, key: 'filterIds' };
}

function lintIocHeaderFilterRowsPrimary(
  entry: IndexedComponent,
  warnings: TableLintFinding[],
): void {
  const props = entry.props;
  const { ids: declaredIds, key } = collectDeclaredHeaderIds(props);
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
    relatedPaths: [`${entry.path}/props/${key}`],
    message:
      'iocHeader 的 filterRows 将全部筛选器移出了标题主行，导致筛选栏整体折到标题下方。请将核心主筛选（组织/区域维度 + 时间）留在主行紧跟标题，仅在筛选器过多时把额外次要筛选放入 filterRows。',
    fixOptions: [
      `常规 1–4 个筛选器直接移除 filterRows，全部留在 ${key} 并配合 presentation.layout: "inline" 紧跟标题单行展示`,
      `若确需两行筛选，仅将次要补充筛选放入 filterRows，确保至少 2 个核心主筛选留在 ${key} 主行`,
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

function lintIocHeaderFilterOrder(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
  advisories?: TableLintFinding[],
): void {
  const evaluation = evaluateIocHeaderFilterOrder(entry.props, index.filterMap, {
    queryBoundFilters: index.queryBoundFilters,
    numberRangeUnitFilters: index.numberRangeUnitFilters,
  });
  const targetPath = `${entry.path}/props/${evaluation.sourceKey}`;
  const orderHint = evaluation.recommendedOrder.join(' -> ');

  if (evaluation.hardOutOfOrder && evaluation.hardViolation) {
    const { itemLabel, beforeLabel } = evaluation.hardViolation;
    warnings.push({
      severity: 'warning',
      code: 'IOC_HEADER_FILTER_ORDER_MISMATCH',
      path: targetPath,
      relatedPaths: ['/filters'],
      message: `iocHeader 页头主行顺序不符合规范：「${itemLabel}」应排在「${beforeLabel}」之前。标准顺序为：仅看开关 -> 币种 -> 时间 -> 其他筛选。`,
      fixOptions: [
        `调整 iocHeader.props.${evaluation.sourceKey} 顺序为：[${orderHint}]（仅看开关 -> 币种 -> 时间 -> 其余筛选）`,
      ],
    });
    return;
  }

  if (evaluation.advisoryOutOfOrder && evaluation.advisoryViolation && advisories) {
    const { itemLabel, beforeLabel } = evaluation.advisoryViolation;
    advisories.push({
      severity: 'advisory',
      code: 'IOC_HEADER_FILTER_ORDER_ADVISORY',
      path: targetPath,
      relatedPaths: ['/filters'],
      message: `页头后半段筛选顺序建议调整：「${itemLabel}」通常排在「${beforeLabel}」之前（默认顺序：产业/区域/客户/行业 -> 业务属性 -> 数值区间 -> 排序/打标 -> 模型/激励/月份多选/模式；如用户明确要求此例外可保留）。`,
      fixOptions: [
        `若无明确例外需求，建议调整 iocHeader.props.${evaluation.sourceKey} 顺序为：[${orderHint}]`,
      ],
    });
  }
}

const TIME_DIMENSION_NAME_RE =
  /月|年|季|日|周|账期|期间|时间|日期|month|year|quarter|week|day|date|time|period/i;

function appendMissingWhenBindingPaths(
  bindings: unknown,
  basePath: string,
  filterId: string,
  out: string[],
): void {
  if (!isRecord(bindings) || !Object.hasOwn(bindings, filterId)) {
    return;
  }
  const binding = bindings[filterId];
  if (isRecord(binding) && asString(binding.target) === 'dimension' && binding.when === undefined) {
    out.push(`${basePath}/${escapePointer(filterId)}`);
  }
}

function collectBindingsMissingWhen(dataSources: JsonObject, filterId: string): string[] {
  const missing: string[] = [];
  for (const [dsId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source) || !isRecord(ds.source.query)) {
      continue;
    }
    const query = ds.source.query;
    const dsPrefix = `/dataSources/${escapePointer(dsId)}/source/query`;
    appendMissingWhenBindingPaths(
      query.filterBindings,
      `${dsPrefix}/filterBindings`,
      filterId,
      missing,
    );
    for (const modeKey of ['queryModes', 'timeModes'] as const) {
      const modeObj = query[modeKey];
      if (!isRecord(modeObj) || !isRecord(modeObj.cases)) {
        continue;
      }
      for (const [caseKey, caseDef] of Object.entries(modeObj.cases)) {
        if (isRecord(caseDef)) {
          appendMissingWhenBindingPaths(
            caseDef.filterBindings,
            `${dsPrefix}/${modeKey}/cases/${escapePointer(caseKey)}/filterBindings`,
            filterId,
            missing,
          );
        }
      }
    }
  }
  return missing;
}

function lintHiddenFilterGroupBindingWhen(
  entry: IndexedComponent,
  filterId: string,
  index: PageLintIndex,
  advisories?: TableLintFinding[],
): void {
  if (!advisories || entry.component.visibleWhen === undefined) {
    return;
  }
  const missingPaths = collectBindingsMissingWhen(index.dataSources, filterId);
  if (missingPaths.length === 0) {
    return;
  }
  advisories.push({
    severity: 'advisory',
    code: 'FILTER_HIDDEN_WITHOUT_BINDING_WHEN',
    path: `${entry.path}/visibleWhen`,
    relatedPaths: missingPaths,
    message: `局部 filterGroup "${filterId}" 声明了 visibleWhen，但数据源筛选绑定（${missingPaths.join(', ')}）未声明 when；控件隐藏仅影响呈现，不会自动暂停该筛选条件。`,
    fixOptions: [
      `隐藏即暂停查询：在 ${missingPaths[0]}（及全部同源绑定）补齐与 ${entry.path}/visibleWhen 相同语义的 when 条件`,
      '隐藏仍保留过滤：保持原 filterBindings 不变（无需添加 when）',
    ],
  });
}

function collectPagePeriodFilterIds(index: PageLintIndex): Set<string> {
  const ids = new Set<string>();
  for (const [id, def] of index.filterMap.entries()) {
    if (asString(def.type) === 'timeRange' && asString(def.display) === 'period') {
      ids.add(id);
    }
  }
  for (const entry of index.components) {
    if (entry.type !== 'iocHeader' || !Array.isArray(entry.props.components)) {
      continue;
    }
    const hasBuiltinPeriod = entry.props.components.some(
      (ctrl: unknown): boolean => isRecord(ctrl) && ctrl.type === 'periodFilter',
    );
    if (hasBuiltinPeriod) {
      ids.add(IOC_PERIOD_FILTER_ID);
    }
  }
  return ids;
}

function hasTimeOutputDim(body: unknown): boolean {
  const dsl0 = isRecord(body) && Array.isArray(body.dsl_list) ? body.dsl_list[0] : undefined;
  if (!isRecord(dsl0) || !Array.isArray(dsl0.output_dims)) {
    return false;
  }
  return dsl0.output_dims.some(
    (dim: unknown): boolean => typeof dim === 'string' && TIME_DIMENSION_NAME_RE.test(dim),
  );
}

function isTimeDimensionField(fieldId: string, def: unknown): boolean {
  if (!isRecord(def) || asString(def.role) !== 'dimension') {
    return false;
  }
  const fieldType = asString(def.type);
  if (fieldType === 'date' || fieldType === 'datetime' || fieldType === 'time') {
    return true;
  }
  return [fieldId, asString(def.label) ?? '', asString(def.queryField) ?? ''].some(
    (token): boolean => TIME_DIMENSION_NAME_RE.test(token),
  );
}

function hasTimeDimensionGrouping(body: unknown, fields: JsonObject): boolean {
  if (hasTimeOutputDim(body)) {
    return true;
  }
  return Object.entries(fields).some(([fieldId, def]): boolean =>
    isTimeDimensionField(fieldId, def),
  );
}

function checkFixedMonthBindings(
  dsId: string,
  bindings: unknown,
  body: unknown,
  fields: JsonObject,
  basePath: string,
  periodFilterIds: ReadonlySet<string>,
  warnings: TableLintFinding[],
): void {
  if (!isRecord(bindings) || hasTimeDimensionGrouping(body, fields)) {
    return;
  }
  for (const [fid, binding] of Object.entries(bindings)) {
    if (!periodFilterIds.has(fid) || !isRecord(binding) || asString(binding.target) !== 'time') {
      continue;
    }
    if (binding.periodComparison !== undefined || binding.window !== undefined) {
      continue;
    }
    const policy = isRecord(binding.periodPolicy) ? binding.periodPolicy : undefined;
    if (asString(policy?.kind) !== 'fixed' || asString(policy?.period) !== 'month') {
      continue;
    }
    const bindingPath = `${basePath}/${escapePointer(fid)}`;
    warnings.push({
      severity: 'warning',
      code: 'PERIOD_FIXED_MONTH_UNDER_PERIOD_FILTER',
      path: `${bindingPath}/periodPolicy`,
      relatedPaths: [bindingPath, '/filters'],
      message: `页面使用自然期间筛选器 "${fid}"（支持年/季/月选择），但非趋势查询数据源 "${dsId}" 的筛选绑定仍显式固定 periodPolicy: { kind: "fixed", period: "month" }，选季或选年时不会跟随切换。`,
      fixOptions: [
        `若该指标应跟随年/季/月期间选择，删除 ${bindingPath}/periodPolicy，保留普通 { "target": "time" } 绑定`,
        '若该指标业务口径确需固定按月拉取（如月环比/固定月账期），保留该 periodPolicy 并在口径说明中标注',
      ],
    });
  }
}

function lintPeriodFixedMonthUnderPeriodFilter(
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  const periodFilterIds = collectPagePeriodFilterIds(index);
  if (periodFilterIds.size === 0) {
    return;
  }
  for (const [dsId, ds] of Object.entries(index.dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source) || asString(ds.source.type) !== 'query') {
      continue;
    }
    const query = isRecord(ds.source.query) ? ds.source.query : undefined;
    if (!query || query.periodAggregation !== undefined) {
      continue;
    }
    const fields = getDataSourceFields(index.dataSources, dsId);
    const dsPrefix = `/dataSources/${escapePointer(dsId)}/source/query`;
    checkFixedMonthBindings(
      dsId,
      query.filterBindings,
      query.body,
      fields,
      `${dsPrefix}/filterBindings`,
      periodFilterIds,
      warnings,
    );
    const queryModes = isRecord(query.queryModes) ? query.queryModes : undefined;
    if (!queryModes || !isRecord(queryModes.cases)) {
      continue;
    }
    for (const [caseKey, caseDef] of Object.entries(queryModes.cases)) {
      if (!isRecord(caseDef)) {
        continue;
      }
      checkFixedMonthBindings(
        dsId,
        caseDef.filterBindings,
        caseDef.body,
        fields,
        `${dsPrefix}/queryModes/cases/${escapePointer(caseKey)}/filterBindings`,
        periodFilterIds,
        warnings,
      );
    }
  }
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
  if (index.components.length > 0 && entry === index.components[index.components.length - 1]) {
    lintPeriodFixedMonthUnderPeriodFilter(index, warnings);
  }
}

export function lintFilterGroup(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
  advisories?: TableLintFinding[],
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
  lintHiddenFilterGroupBindingWhen(entry, filterId, index, advisories);
}

export function lintIocHeader(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
  advisories?: TableLintFinding[],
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
  lintIocHeaderFilterOrder(entry, index, warnings, advisories);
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
