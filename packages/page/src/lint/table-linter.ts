/**
 * Table Capability Linter: pre-flight semantic audit for complex tables
 * (single query, pagedJoin / records, pagedUnion, multi-slot pinned tables).
 *
 * Separates findings into two distinct layers so AI / maintainers never confuse
 * fixable JSON cross-node issues with external DQE / gateway prerequisites:
 *  - `warnings`: static cross-node configuration risks with `relatedPaths` and `fixOptions`
 *  - `runtimePreconditions`: external DQE / gateway requirements that JSON edits cannot satisfy
 */

import { lintCrossNodeRules } from './cross-node-rules';

export type TableLintSeverity = 'warning' | 'precondition';

export interface TableLintFinding {
  severity: TableLintSeverity;
  code: string;
  path: string;
  message: string;
  relatedPaths?: readonly string[];
  fixOptions?: readonly string[];
}

export interface TableLintReport {
  ok: boolean;
  warnings: TableLintFinding[];
  runtimePreconditions: TableLintFinding[];
}

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function columnFieldName(column: JsonObject): string | undefined {
  if (typeof column.field === 'string') return column.field;
  if (isRecord(column.field) && typeof column.field.field === 'string') return column.field.field;
  return undefined;
}

function collectTables(
  node: unknown,
  path: string,
  out: Array<{ path: string; component: JsonObject }>,
): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) collectTables(node[i], `${path}/${i}`, out);
    return;
  }
  const obj = node as JsonObject;
  if (obj.type === 'table') {
    out.push({ path, component: obj });
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'sections' || key === 'components' || key === 'tabs') {
      collectTables(value, `${path}/${key}`, out);
    }
  }
}

function checkDefaultSortVsPagination(
  tablePath: string,
  props: JsonObject,
  sourceId: string,
  sourceType: string | undefined,
  warnings: TableLintFinding[],
): void {
  const pagMode = isRecord(props.pagination) ? asString(props.pagination.mode) : undefined;
  const isRemote = pagMode === 'query' || sourceType === 'pagedJoin' || sourceType === 'pagedUnion';
  if (isRemote && Array.isArray(props.defaultSort) && props.defaultSort.length > 0) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION',
      path: `${tablePath}/props/defaultSort`,
      relatedPaths: [`/dataSources/${sourceId}/source`],
      message: '后端分页或组合查询源（pagedJoin/pagedUnion）不支持 table.props.defaultSort。',
      fixOptions: [
        `删除 ${tablePath}/props/defaultSort，并将默认排序改写至 /dataSources/${sourceId}/source/ordering/default`,
        '若确需前端本地排序，请确认数据源为完整结果（resultScope:"complete"）并将 pagination.mode 改为 "local"',
      ],
    });
  }
}

function checkSortableColumns(
  tablePath: string,
  columns: unknown[],
  sourceId: string,
  source: JsonObject,
  warnings: TableLintFinding[],
): void {
  const sourceType = asString(source.type);
  if (sourceType !== 'pagedJoin' && sourceType !== 'pagedUnion') return;
  const ordering = isRecord(source.ordering) ? source.ordering : undefined;
  const sortableSet = new Set(
    Array.isArray(ordering?.sortableFields) ? ordering.sortableFields.filter((v): v is string => typeof v === 'string') : [],
  );
  const members = isRecord(source.members) ? source.members : {};
  const projection = isRecord(source.projection) ? source.projection : {};

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (!isRecord(col) || col.sortable !== true) continue;
    const field = columnFieldName(col);
    if (!field) continue;
    checkSingleSortableColumn(tablePath, i, field, sourceId, sourceType, sortableSet, members, projection, warnings);
  }
}

function checkSingleSortableColumn(
  tablePath: string,
  index: number,
  field: string,
  sourceId: string,
  sourceType: string,
  sortableSet: Set<string>,
  members: JsonObject,
  projection: JsonObject,
  warnings: TableLintFinding[],
): void {
  if (!sortableSet.has(field)) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_SORTABLE_NOT_IN_ORDERING',
      path: `${tablePath}/props/columns/${index}/sortable`,
      relatedPaths: [`/dataSources/${sourceId}/source/ordering/sortableFields`],
      message: `列 "${field}" 声明了 sortable:true，但未列入 ${sourceType} 的 ordering.sortableFields。`,
      fixOptions: [
        `将 "${field}" 加入 /dataSources/${sourceId}/source/ordering/sortableFields`,
        `或移除 ${tablePath}/props/columns/${index}/sortable`,
      ],
    });
  }
  if (sourceType !== 'pagedJoin') return;
  const proj = isRecord(projection[field]) ? projection[field] : undefined;
  const memberKey = proj ? asString(proj.member) : undefined;
  const member = memberKey && isRecord(members[memberKey]) ? members[memberKey] : undefined;
  if (member && member.canSelectPage !== true) {
    warnings.push({
      severity: 'warning',
      code: 'TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER',
      path: `${tablePath}/props/columns/${index}/sortable`,
      relatedPaths: [`/dataSources/${sourceId}/source/members/${memberKey}/canSelectPage`],
      message: `列 "${field}" 来自补列成员 "${memberKey}"（canSelectPage !== true），无法承担后端分页排序。`,
      fixOptions: [
        `关闭列 "${field}" 的 sortable:true，仅在基准选页成员列上开启后端排序`,
        `若该成员具备完整分页与准确总数能力且非 records 补列源，显式核实后将 members.${memberKey}.canSelectPage 设为 true`,
      ],
    });
  }
}

function resolvePagedJoinQueryField(
  dataSources: JsonObject,
  source: JsonObject,
  fieldName: string,
): boolean {
  const projection = isRecord(source.projection) ? source.projection : undefined;
  const proj = projection && isRecord(projection[fieldName]) ? projection[fieldName] : undefined;
  const memberKey = proj ? asString(proj.member) : undefined;
  const members = isRecord(source.members) ? source.members : undefined;
  const member = memberKey && members && isRecord(members[memberKey]) ? members[memberKey] : undefined;
  const memberSourceId = member ? asString(member.source) : undefined;
  const memberField = proj ? asString(proj.field) : undefined;
  if (!memberSourceId || !memberField) return false;
  return resolveQueryFieldPresence(dataSources, memberSourceId, memberField);
}

function resolveQueryFieldPresence(
  dataSources: JsonObject,
  sourceId: string,
  fieldName: string,
): boolean {
  const ds = isRecord(dataSources[sourceId]) ? dataSources[sourceId] : undefined;
  if (!ds) return true;
  const source = isRecord(ds.source) ? ds.source : {};
  const sourceType = asString(source.type);
  if (sourceType === 'query') {
    const fields = isRecord(ds.fields) ? ds.fields : {};
    const fieldDef = isRecord(fields[fieldName]) ? fields[fieldName] : undefined;
    return typeof fieldDef?.queryField === 'string' && fieldDef.queryField.length > 0;
  }
  if (sourceType === 'pagedJoin') return resolvePagedJoinQueryField(dataSources, source, fieldName);
  return true;
}

function checkSearchCapability(
  tablePath: string,
  props: JsonObject,
  dataSources: JsonObject,
  sourceId: string,
  sourceType: string | undefined,
  warnings: TableLintFinding[],
  preconditions: TableLintFinding[],
): void {
  const toolbar = isRecord(props.toolbar) ? props.toolbar : undefined;
  const search = toolbar && isRecord(toolbar.search) ? toolbar.search : undefined;
  if (!search) return;
  const pagMode = isRecord(props.pagination) ? asString(props.pagination.mode) : undefined;
  const isRemote = pagMode === 'query' || sourceType === 'pagedJoin' || sourceType === 'pagedUnion';
  if (!isRemote) return;

  const fields = Array.isArray(search.fields) ? search.fields.filter((v): v is string => typeof v === 'string') : [];
  if (fields.length > 1) {
    preconditions.push({
      severity: 'precondition',
      code: 'GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED',
      path: `${tablePath}/props/toolbar/search/fields`,
      message: `后端分页表配置了 ${fields.length} 个多字段 OR 搜索列（${fields.join(', ')}），需要宿主数据网关提供 encodeSearch 能力。`,
      fixOptions: [
        '核对部署侧 createDqeGateway 是否已接入 encodeSearch 多字段 OR 编码',
        '若网关不支持多字段 OR，改用 toolbar.search.options 单字段切换搜索',
      ],
    });
  }
  for (const field of fields) {
    if (!resolveQueryFieldPresence(dataSources, sourceId, field)) {
      warnings.push({
        severity: 'warning',
        code: 'TABLE_SEARCH_FIELD_MISSING_QUERY_FIELD',
        path: `${tablePath}/props/toolbar/search/fields`,
        relatedPaths: [`/dataSources/${sourceId}/fields/${field}`],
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
  sourceId: string,
  source: JsonObject,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
  preconditions: TableLintFinding[],
): void {
  if (asString(source.type) !== 'pagedJoin') return;
  const members = isRecord(source.members) ? source.members : {};
  const isRecords = isRecord(source.records);
  if (isRecords) {
    preconditions.push({
      severity: 'precondition',
      code: 'RECORD_JOIN_UNIQUE_KEY_VERIFICATION_REQUIRED',
      path: `/dataSources/${sourceId}/source/rowKey`,
      message: 'pagedJoin.records 模式要求主表 rowKey 在真实 DQE 返回数据中逐行唯一（不能以非唯一关联键充当行键）。',
      fixOptions: ['对照真实数据上下文或查询回执确认 rowKey 字段的记录唯一性'],
    });
    return;
  }
  const bindingSets = Object.entries(members).map(([key, member]) => {
    const memberSrcId = isRecord(member) ? asString(member.source) : undefined;
    const ds = memberSrcId && isRecord(dataSources[memberSrcId]) ? dataSources[memberSrcId] : undefined;
    const query = ds && isRecord(ds.source) && isRecord(ds.source.query) ? ds.source.query : undefined;
    const bindings = query && isRecord(query.filterBindings) ? Object.keys(query.filterBindings).sort() : [];
    return { key, bindings: bindings.join(',') };
  });
  const uniqueSignatures = new Set(bindingSets.map((item) => item.bindings));
  if (uniqueSignatures.size > 1) {
    warnings.push({
      severity: 'warning',
      code: 'PAGED_JOIN_ASYMMETRIC_FILTERS',
      path: `/dataSources/${sourceId}/source/members`,
      message: '标准 pagedJoin 成员间的 filterBindings 不一致；若补列源本身不支持部分业务筛选（如账期），不应强塞虚假绑定。',
      fixOptions: [
        '若主表为明细记录且补列源不支持部分筛选，改用 pagedJoin.records 并为补列成员声明 notApplicableFilters',
        '若各成员确实支持相同筛选，请对齐所有成员的 filterBindings',
      ],
    });
  }
}

function checkRemotePreconditions(
  tablePath: string,
  sourceId: string,
  source: JsonObject,
  preconditions: TableLintFinding[],
): void {
  const sourceType = asString(source.type);
  if (sourceType !== 'pagedJoin' && sourceType !== 'pagedUnion') return;
  preconditions.push({
    severity: 'precondition',
    code: 'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED',
    path: `${tablePath}/props/pagination`,
    relatedPaths: [`/dataSources/${sourceId}/source/pagination`],
    message: `${sourceType} 后端分页依赖真实 DQE 返回准确 total_count 与稳定排序；静态校验通过不代表上游服务已满足该契约。`,
    fixOptions: ['在真实或仿真 DQE 环境中抽查翻页总数、第 2 页行序与清空条件后的重置行为'],
  });
}

export function lintPageTables(document: unknown): TableLintReport {
  const warnings: TableLintFinding[] = [];
  const runtimePreconditions: TableLintFinding[] = [];
  if (!isRecord(document)) return { ok: true, warnings, runtimePreconditions };

  const dataSources = isRecord(document.dataSources) ? document.dataSources : {};
  const tables: Array<{ path: string; component: JsonObject }> = [];
  collectTables(document.sections, '/sections', tables);

  for (const { path, component } of tables) {
    const props = isRecord(component.props) ? component.props : {};
    const data = isRecord(component.data) ? component.data : {};
    const sourceId = asString(data.main);
    if (!sourceId || !isRecord(dataSources[sourceId])) continue;
    const ds = dataSources[sourceId] as JsonObject;
    const source = isRecord(ds.source) ? ds.source : {};
    const sourceType = asString(source.type);
    const columns = Array.isArray(props.columns) ? props.columns : [];

    checkDefaultSortVsPagination(path, props, sourceId, sourceType, warnings);
    checkSortableColumns(path, columns, sourceId, source, warnings);
    checkSearchCapability(path, props, dataSources, sourceId, sourceType, warnings, runtimePreconditions);
    checkPagedJoinFilters(sourceId, source, dataSources, warnings, runtimePreconditions);
    checkRemotePreconditions(path, sourceId, source, runtimePreconditions);
  }

  lintCrossNodeRules(document, warnings);

  return { ok: warnings.length === 0, warnings, runtimePreconditions };
}
