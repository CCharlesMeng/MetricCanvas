/**
 * Table capability pre-flight rules (pagination, sorting, search, pagedJoin/pagedUnion
 * preconditions) and cross-node table rules (rowExpansion, conditional columns,
 * report table restraint, defaultSort named-set typos).
 */
import { tableColumnNodeZ } from '../../schema/components/table';
import { columnMainFields, visitTableColumns } from '../../table/columns';
import { suggestBuiltinNamedSetId } from '../../validate/row-filter-validation';
import {
  asString,
  bindingFieldName,
  conditionFilterRefs,
  expandQueryFieldsForLint,
  getDataSourceFields,
  hasRowReshapingCompute,
  isRecord,
  rawRowsForAxisLint,
  type IndexedComponent,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from '../page-lint-index';

interface TableCapabilityContext {
  tablePath: string;
  props: JsonObject;
  sourceId: string;
  source: JsonObject;
  sourceType?: string;
}

const TIME_FIELD_SUFFIXES = ['(day)', '(week)', '(month)', '(m)', '(quarter)', '(year)'];
const TIME_FIELD_TOKENS = [
  '日期',
  '月份',
  '月度',
  '季度',
  '年度',
  '年份',
  '周期',
  '账期',
  '时间',
  '统计月',
  '统计日',
  'month',
  'date',
  'quarter',
  'year',
  'week',
  'period',
];
const TABLE_COMPANION_VISUAL_TYPES = new Set([
  'barChart',
  'lineChart',
  'pieChart',
  'rankingCard',
  'rankingDetailCard',
  'mapChart',
]);
const TREND_COMPANION_CHART_TYPES = new Set(['lineChart', 'barChart']);

function visitRawColumns(
  columns: unknown,
  path: string,
  visit: (column: JsonObject, path: string) => void,
): void {
  if (!Array.isArray(columns)) {
    return;
  }
  visitTableColumns(columns, path, (column: unknown, own): void => {
    if (isRecord(column)) {
      visit(column, own);
    }
  });
}

function isRemoteTablePagination(props: JsonObject, sourceType?: string): boolean {
  const pagMode = isRecord(props.pagination) ? asString(props.pagination.mode) : undefined;
  return pagMode === 'query' || sourceType === 'pagedJoin' || sourceType === 'pagedUnion';
}

function checkDefaultSortVsPagination(
  ctx: TableCapabilityContext,
  warnings: TableLintFinding[],
): void {
  const isRemote = isRemoteTablePagination(ctx.props, ctx.sourceType);
  if (isRemote && Array.isArray(ctx.props.defaultSort) && ctx.props.defaultSort.length > 0) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION',
      path: `${ctx.tablePath}/props/defaultSort`,
      relatedPaths: [`/dataSources/${ctx.sourceId}/source`],
      message: '后端分页或组合查询源（pagedJoin/pagedUnion）不支持 table.props.defaultSort。',
      fixOptions: [
        `删除 ${ctx.tablePath}/props/defaultSort，并将默认排序改写至 /dataSources/${ctx.sourceId}/source/ordering/default`,
        '若确需前端本地排序，请确认数据源为完整结果（resultScope:"complete"）并将 pagination.mode 改为 "local"',
      ],
    });
  }
}

interface SortableSourceMeta {
  sourceId: string;
  sourceType: string;
  sortableSet: Set<string>;
  members: JsonObject;
  projection: JsonObject;
}

function checkSingleSortableColumn(
  columnPath: string,
  field: string,
  meta: SortableSourceMeta,
  warnings: TableLintFinding[],
): void {
  if (!meta.sortableSet.has(field)) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_SORTABLE_NOT_IN_ORDERING',
      path: `${columnPath}/sortable`,
      relatedPaths: [`/dataSources/${meta.sourceId}/source/ordering/sortableFields`],
      message: `列 "${field}" 声明了 sortable:true，但未列入 ${meta.sourceType} 的 ordering.sortableFields。`,
      fixOptions: [
        `将 "${field}" 加入 /dataSources/${meta.sourceId}/source/ordering/sortableFields`,
        `或移除 ${columnPath}/sortable`,
      ],
    });
  }
  if (meta.sourceType !== 'pagedJoin') {
    return;
  }
  const proj = isRecord(meta.projection[field]) ? meta.projection[field] : undefined;
  const memberKey = proj ? asString(proj.member) : undefined;
  const member =
    memberKey && isRecord(meta.members[memberKey]) ? meta.members[memberKey] : undefined;
  if (member && member.canSelectPage !== true) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER',
      path: `${columnPath}/sortable`,
      relatedPaths: [`/dataSources/${meta.sourceId}/source/members/${memberKey}/canSelectPage`],
      message: `列 "${field}" 来自补列成员 "${memberKey}"（canSelectPage !== true），无法承担后端分页排序。`,
      fixOptions: [
        `关闭列 "${field}" 的 sortable:true，仅在基准选页成员列上开启后端排序`,
        `若该成员具备完整分页与准确总数能力且非 records 补列源，显式核实后将 members.${memberKey}.canSelectPage 设为 true`,
      ],
    });
  }
}

function checkSortableColumns(ctx: TableCapabilityContext, warnings: TableLintFinding[]): void {
  if (ctx.sourceType !== 'pagedJoin' && ctx.sourceType !== 'pagedUnion') {
    return;
  }
  const ordering = isRecord(ctx.source.ordering) ? ctx.source.ordering : undefined;
  const sortableSet = new Set(
    Array.isArray(ordering?.sortableFields)
      ? ordering.sortableFields.filter((v: unknown): v is string => typeof v === 'string')
      : [],
  );
  const meta: SortableSourceMeta = {
    sourceId: ctx.sourceId,
    sourceType: ctx.sourceType,
    sortableSet,
    members: isRecord(ctx.source.members) ? ctx.source.members : {},
    projection: isRecord(ctx.source.projection) ? ctx.source.projection : {},
  };

  visitRawColumns(ctx.props.columns, `${ctx.tablePath}/props/columns`, (column, path): void => {
    if (column.kind === 'group' || column.sortable !== true) {
      return;
    }
    const field = bindingFieldName(column.field);
    if (field) {
      checkSingleSortableColumn(path, field, meta, warnings);
    }
  });
}

function hasQueryField(dataSources: JsonObject, sourceId: string, fieldName: string): boolean {
  const ds = dataSources[sourceId];
  if (!isRecord(ds) || !isRecord(ds.source) || ds.source.type !== 'query') {
    return false;
  }
  const field = getDataSourceFields(dataSources, sourceId)[fieldName];
  return isRecord(field) && typeof field.queryField === 'string' && field.queryField.length > 0;
}

function resolvePagedJoinQueryField(
  dataSources: JsonObject,
  source: JsonObject,
  fieldName: string,
): boolean {
  if (!isRecord(source.projection) || !isRecord(source.members)) {
    return false;
  }
  const projection = source.projection[fieldName];
  if (!isRecord(projection) || typeof projection.member !== 'string') {
    return false;
  }
  const member = source.members[projection.member];
  if (
    !isRecord(member) ||
    typeof member.source !== 'string' ||
    typeof projection.field !== 'string'
  ) {
    return false;
  }
  // A pagedJoin member can only be an ordinary query. Never follow another join in raw input.
  return hasQueryField(dataSources, member.source, projection.field);
}

function resolveQueryFieldPresence(
  dataSources: JsonObject,
  sourceId: string,
  fieldName: string,
): boolean {
  const ds = isRecord(dataSources[sourceId]) ? dataSources[sourceId] : undefined;
  if (!ds) {
    return true;
  }
  const source = isRecord(ds.source) ? ds.source : {};
  const sourceType = asString(source.type);
  if (sourceType === 'query') {
    return hasQueryField(dataSources, sourceId, fieldName);
  }
  if (sourceType === 'pagedJoin') {
    return resolvePagedJoinQueryField(dataSources, source, fieldName);
  }
  return true;
}

function checkSearchCapability(
  ctx: TableCapabilityContext,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
  preconditions: TableLintFinding[],
): void {
  const toolbar = isRecord(ctx.props.toolbar) ? ctx.props.toolbar : undefined;
  const search = toolbar && isRecord(toolbar.search) ? toolbar.search : undefined;
  if (!search || !isRemoteTablePagination(ctx.props, ctx.sourceType)) {
    return;
  }

  const fields = Array.isArray(search.fields)
    ? search.fields.filter((v: unknown): v is string => typeof v === 'string')
    : [];
  if (fields.length > 1) {
    preconditions.push({
      severity: 'precondition',
      code: 'GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED',
      path: `${ctx.tablePath}/props/toolbar/search/fields`,
      message: `后端分页表配置了 ${fields.length} 个多字段 OR 搜索列（${fields.join(', ')}），需要宿主数据网关提供 encodeSearch 能力。`,
      fixOptions: [
        '核对部署侧 createDqeGateway 是否已接入 encodeSearch 多字段 OR 编码',
        '若网关不支持多字段 OR，改用 toolbar.search.options 单字段切换搜索',
      ],
    });
  }
  for (const field of fields) {
    if (!resolveQueryFieldPresence(dataSources, ctx.sourceId, field)) {
      warnings.push({
        severity: 'warning',
        code: 'TABLE_SEARCH_FIELD_MISSING_QUERY_FIELD',
        path: `${ctx.tablePath}/props/toolbar/search/fields`,
        relatedPaths: [`/dataSources/${ctx.sourceId}/fields/${field}`],
        message: `搜索字段 "${field}" 未追溯到真实 queryField（可能是计算字段或常量），后端搜索无法下推。`,
        fixOptions: [
          `为 "${field}" 对应的底层查询字段补齐 queryField`,
          `或将 "${field}" 从 toolbar.search.fields 中移除`,
        ],
      });
    }
  }
}

function checkPagedJoinFilters(
  ctx: TableCapabilityContext,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
  preconditions: TableLintFinding[],
): void {
  if (ctx.sourceType !== 'pagedJoin') {
    return;
  }
  const members = isRecord(ctx.source.members) ? ctx.source.members : {};
  if (isRecord(ctx.source.records)) {
    preconditions.push({
      severity: 'precondition',
      code: 'RECORD_JOIN_UNIQUE_KEY_VERIFICATION_REQUIRED',
      path: `/dataSources/${ctx.sourceId}/source/rowKey`,
      message:
        'pagedJoin.records 模式要求主表 rowKey 在真实 DQE 返回数据中逐行唯一（不能以非唯一关联键充当行键）。',
      fixOptions: ['对照真实数据上下文或查询回执确认 rowKey 字段的记录唯一性'],
    });
    return;
  }
  const bindingSets = Object.entries(members).map(
    ([key, member]): { key: string; bindings: string } => {
      const memberSrcId = isRecord(member) ? asString(member.source) : undefined;
      const ds =
        memberSrcId && isRecord(dataSources[memberSrcId]) ? dataSources[memberSrcId] : undefined;
      const query =
        ds && isRecord(ds.source) && isRecord(ds.source.query) ? ds.source.query : undefined;
      const bindings =
        query && isRecord(query.filterBindings) ? Object.keys(query.filterBindings).sort() : [];
      return { key, bindings: bindings.join(',') };
    },
  );
  const uniqueSignatures = new Set(bindingSets.map((item): string => item.bindings));
  if (uniqueSignatures.size > 1) {
    warnings.push({
      severity: 'warning',
      code: 'PAGED_JOIN_ASYMMETRIC_FILTERS',
      path: `/dataSources/${ctx.sourceId}/source/members`,
      message:
        '标准 pagedJoin 成员间的 filterBindings 不一致；若补列源本身不支持部分业务筛选（如账期），不应强塞虚假绑定。',
      fixOptions: [
        '若主表为明细记录且补列源不支持部分筛选，改用 pagedJoin.records 并为补列成员声明 notApplicableFilters',
        '若各成员确实支持相同筛选，请对齐所有成员的 filterBindings',
      ],
    });
  }
}

function checkRemotePreconditions(
  ctx: TableCapabilityContext,
  preconditions: TableLintFinding[],
): void {
  if (ctx.sourceType !== 'pagedJoin' && ctx.sourceType !== 'pagedUnion') {
    return;
  }
  preconditions.push({
    severity: 'precondition',
    code: 'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED',
    path: `${ctx.tablePath}/props/pagination`,
    relatedPaths: [`/dataSources/${ctx.sourceId}/source/pagination`],
    message: `${ctx.sourceType} 后端分页依赖真实 DQE 返回准确 total_count 与稳定排序；静态校验通过不代表上游服务已满足该契约。`,
    fixOptions: ['在真实或仿真 DQE 环境中抽查翻页总数、第 2 页行序与清空条件后的重置行为'],
  });
}

export function lintTableCapabilities(
  index: PageLintIndex,
  warnings: TableLintFinding[],
  runtimePreconditions: TableLintFinding[],
): void {
  for (const { path, component } of index.tables) {
    const props = isRecord(component.props) ? component.props : {};
    const data = isRecord(component.data) ? component.data : {};
    const sourceId = asString(data.main);
    if (!sourceId || !isRecord(index.dataSources[sourceId])) {
      continue;
    }
    const ds = index.dataSources[sourceId] as JsonObject;
    const source = isRecord(ds.source) ? ds.source : {};
    const ctx: TableCapabilityContext = {
      tablePath: path,
      props,
      sourceId,
      source,
      sourceType: asString(source.type),
    };

    checkDefaultSortVsPagination(ctx, warnings);
    checkSortableColumns(ctx, warnings);
    checkSearchCapability(ctx, index.dataSources, warnings, runtimePreconditions);
    checkPagedJoinFilters(ctx, index.dataSources, warnings, runtimePreconditions);
    checkRemotePreconditions(ctx, runtimePreconditions);
  }
}

function hasCompleteExportScope(
  options: unknown,
  expansion: JsonObject,
  columns: unknown,
): boolean {
  if (!isRecord(options) || options.format !== 'xlsx' || !isRecord(options.rowExpansion)) {
    return false;
  }
  if (
    !isRecord(expansion.selection) ||
    !isRecord(expansion.data) ||
    expansion.data.type !== 'query'
  ) {
    return false;
  }
  const { scope, parentFields } = options.rowExpansion;
  if (scope !== 'all' || !Array.isArray(parentFields) || !parentFields.length) {
    return false;
  }
  const parsed = tableColumnNodeZ.array().safeParse(columns);
  if (!parsed.success || new Set(parentFields).size !== parentFields.length) {
    return false;
  }
  const declared = columnMainFields(parsed.data);
  return parentFields.every(
    (field: unknown): boolean => typeof field === 'string' && declared.has(field),
  );
}

function lintTableRowExpansion(
  entry: IndexedComponent,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  const rowExpansion = isRecord(entry.props.rowExpansion) ? entry.props.rowExpansion : undefined;
  if (!rowExpansion) {
    return;
  }
  const toolbar = isRecord(entry.props.toolbar) ? entry.props.toolbar : undefined;
  const exportOptions = toolbar?.export;
  if (
    exportOptions !== undefined &&
    !hasCompleteExportScope(exportOptions, rowExpansion, entry.props.columns)
  ) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_ROW_EXPANSION_EXPORT_CONFLICT',
      path: `${entry.path}/props/rowExpansion`,
      relatedPaths: [`${entry.path}/props/toolbar/export`],
      message: '启用行内子表格时，父表仅支持显式开启层级联动的完整父子 Excel 导出。',
      fixOptions: [
        '查询子表须声明 rowExpansion.selection，并设置 toolbar.export.format 为 "xlsx"、toolbar.export.rowExpansion.scope 为 "all"，parentFields 须列出至少一个当前可见的父表主数据槽字段且不得重复',
        `若无需完整父子导出，移除 ${entry.path}/props/toolbar/export`,
      ],
    });
  }
  const expansionData = isRecord(rowExpansion.data) ? rowExpansion.data : undefined;
  if (expansionData?.type !== 'recordList') {
    return;
  }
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
      fixOptions: [
        `将 /dataSources/${sourceId}/fields/${fieldName} 修正为 recordList 嵌套明细字段契约`,
      ],
    });
  }
}

function lintTableConditionalColumns(
  entry: IndexedComponent,
  visibilityFilters: ReadonlyMap<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  function check(column: JsonObject, columnPath: string): void {
    const conditionPath = `${columnPath}/visibleWhen`;
    for (const { filterId, path } of conditionFilterRefs(column.visibleWhen, conditionPath)) {
      if (visibilityFilters.has(filterId)) {
        continue;
      }
      const target = path === `${conditionPath}/filter` ? 'visibleWhen.filter' : path;
      warnings.push({
        severity: 'warning',
        code: 'TABLE_COLUMN_CONDITIONAL_MISSING_FILTER',
        path,
        relatedPaths: ['/filters'],
        message: `表格列条件显隐引用了未声明的筛选器 "${filterId}"。`,
        fixOptions: [`在顶层 /filters 声明 "${filterId}"，或修正列 ${target}`],
      });
    }
  }

  visitRawColumns(entry.props.columns, `${entry.path}/props/columns`, check);
  const expansion = entry.props.rowExpansion;
  if (isRecord(expansion) && isRecord(expansion.table)) {
    visitRawColumns(
      expansion.table.columns,
      `${entry.path}/props/rowExpansion/table/columns`,
      check,
    );
  }
}

function countLeafColumns(columns: unknown): number {
  let total = 0;
  visitRawColumns(columns, '', (column): void => {
    if (column.kind !== 'group') {
      total++;
    }
  });
  return total;
}

function hasCompanionVisualOnSameSource(
  sourceId: string,
  allComponents: IndexedComponent[],
  allowedTypes: ReadonlySet<string>,
): boolean {
  return allComponents.some(
    (other): boolean => allowedTypes.has(other.type) && asString(other.data.main) === sourceId,
  );
}

function isTimeDimensionField(fieldId: string, fieldDef: JsonObject): boolean {
  if (asString(fieldDef.role) !== 'dimension') {
    return false;
  }
  const fieldType = asString(fieldDef.type);
  if (fieldType === 'date' || fieldType === 'datetime') {
    return true;
  }
  const queryField = (asString(fieldDef.queryField) ?? '').toLowerCase();
  if (TIME_FIELD_SUFFIXES.some((suffix): boolean => queryField.endsWith(suffix))) {
    return true;
  }
  const combined = `${fieldId} ${asString(fieldDef.label) ?? ''} ${queryField}`.toLowerCase();
  return TIME_FIELD_TOKENS.some((token): boolean => combined.includes(token));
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
      '若为纯指标汇总（1~4 个核心指标），改用 metricCard（primaryDetail / compactStack，达成率配 progress 进度环）',
      '若为单条长说明改用 fieldText；若确为单对象文本属性清单，请精简字段或并入对应明细区',
    ],
  });
}

function pushTinyNarrowTableWarning(
  entry: IndexedComponent,
  sourceId: string,
  shape: { rowCount: number; leafCols: number },
  warnings: TableLintFinding[],
): void {
  warnings.push({
    severity: 'warning',
    code: 'TABLE_TINY_NARROW_SNAPSHOT',
    path: entry.path,
    relatedPaths: [`/dataSources/${sourceId}`],
    message: `报告（report）表格 "${asString(entry.component.id) ?? ''}" 仅含 ${shape.rowCount} 行 × ${shape.leafCols} 列且同页无对应主图，信息密度偏低，不宜单独用表格呈现。`,
    fixOptions: [
      '分类对比改用 barChart，非负全量构成改用 pieChart（可配表格图例）',
      '若确需以表格核对，请补充同源主图形成「图—表互证」，或补齐至 ≥ 5 列多维宽核对字段',
    ],
  });
}

interface ReportTableSnapshot {
  sourceId: string;
  ds: JsonObject;
  rowCount: number;
  leafCols: number;
}

function lintReportTimeSeriesTableWithoutChart(
  entry: IndexedComponent,
  snapshot: ReportTableSnapshot,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (snapshot.rowCount < 4 || snapshot.leafCols > 5) {
    return;
  }
  if (asString(entry.props.variant) === 'forecastMatrix') {
    return;
  }
  if (
    hasCompanionVisualOnSameSource(
      snapshot.sourceId,
      index.mainComponents,
      TREND_COMPANION_CHART_TYPES,
    )
  ) {
    return;
  }
  const fields = Object.entries(expandQueryFieldsForLint(snapshot.ds.fields));
  const dims = fields.filter(([, def]): boolean => isRecord(def) && def.role === 'dimension');
  const measures = fields.filter(([, def]): boolean => isRecord(def) && def.role === 'measure');
  if (dims.length !== 1 || measures.length < 1 || measures.length > 4) {
    return;
  }
  const [fieldId, field] = dims[0];
  if (!isRecord(field) || !isTimeDimensionField(fieldId, field)) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'TABLE_TIME_SERIES_WITHOUT_CHART',
    path: entry.path,
    relatedPaths: [`/dataSources/${snapshot.sourceId}`],
    message: `报告（report）表格 "${asString(entry.component.id) ?? ''}" 绑定单时间维度序列 "${snapshot.sourceId}"（${snapshot.rowCount} 行）且同页无趋势图，不宜仅用纯表格呈现时间趋势。`,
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
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  if (asString(index.document.layout) !== 'report' || entry.props.rowExpansion !== undefined) {
    return;
  }
  const sourceId = asString(entry.data.main);
  const ds =
    sourceId && isRecord(index.dataSources[sourceId])
      ? (index.dataSources[sourceId] as JsonObject)
      : undefined;
  if (!sourceId || !ds || hasRowReshapingCompute(ds)) {
    return;
  }
  const raw = rawRowsForAxisLint(ds);
  if (!raw || raw.rows.length === 0) {
    return;
  }
  const shape = { rowCount: raw.rows.length, leafCols: countLeafColumns(entry.props.columns) };
  if (shape.rowCount === 1) {
    pushSingleRowTableWarning(entry, sourceId, warnings);
    return;
  }
  const isTinyWithoutCompanion =
    shape.rowCount <= 3 &&
    shape.leafCols <= 4 &&
    !hasSpecialTableStructure(entry) &&
    !hasCompanionVisualOnSameSource(sourceId, index.mainComponents, TABLE_COMPANION_VISUAL_TYPES);
  if (isTinyWithoutCompanion) {
    pushTinyNarrowTableWarning(entry, sourceId, shape, warnings);
    return;
  }
  lintReportTimeSeriesTableWithoutChart(
    entry,
    { sourceId, ds, rowCount: shape.rowCount, leafCols: shape.leafCols },
    index,
    warnings,
  );
}

function lintTableDefaultSortOrders(entry: IndexedComponent, warnings: TableLintFinding[]): void {
  const rules = Array.isArray(entry.props.defaultSort) ? entry.props.defaultSort : [];
  rules.forEach((rule: unknown, index): void => {
    if (!isRecord(rule)) {
      return;
    }
    const orderId = asString(rule.order);
    if (!orderId) {
      return;
    }
    const suggestion = suggestBuiltinNamedSetId(orderId);
    if (!suggestion) {
      return;
    }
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

function lintLocalPagedTableHeight(entry: IndexedComponent, warnings: TableLintFinding[]): void {
  const pagination = isRecord(entry.props.pagination) ? entry.props.pagination : undefined;
  if (!pagination || asString(pagination.mode) !== 'local') {
    return;
  }
  const pageSize =
    typeof pagination.pageSize === 'number' && Number.isFinite(pagination.pageSize)
      ? pagination.pageSize
      : 10;
  const height = entry.props.height;
  if (typeof height !== 'number' || !Number.isFinite(height)) {
    return;
  }
  if (pageSize < 10 || height >= 620) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'LOCAL_PAGED_TABLE_CRAMPED_HEIGHT',
    path: `${entry.path}/props/height`,
    relatedPaths: [`${entry.path}/props/pagination`],
    message: `明细表 "${asString(entry.component.id) ?? ''}" 开启本地分页（pageSize=${pageSize}）同时显式声明 props.height=${height}（< 620），单页 ${pageSize} 行会被截断并出现额外内滚动条。`,
    fixOptions: [
      `移除 ${entry.path}/props/height 让明细表按单页内容自然撑开`,
      '或将 props.height 提高至 ≥ 620，或调小 pagination.pageSize',
    ],
  });
}

export function lintTableComponentRules(
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  lintTableRowExpansion(entry, index.dataSources, warnings);
  lintTableConditionalColumns(entry, index.visibilityFilters, warnings);
  if (!entry.detailViewPath) {
    lintReportTableRestraint(entry, index, warnings);
  }
  lintTableDefaultSortOrders(entry, warnings);
  lintLocalPagedTableHeight(entry, warnings);
}
