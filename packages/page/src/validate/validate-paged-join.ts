import { canonicalizeJson } from '../canonical-json';
import { escapePointer } from '../json-pointer';
import { memberFilterErrors, recordJoinErrors } from './validate-record-join';
import {
  pagedJoinComputeErrors,
  pagedJoinProjectionFields,
  projectionMissingErrors,
} from '../query/paged-join-compute';
import { cellFallbackErrors } from './validate-cell-fallbacks';

import type { PagedUnionDataSource, PagedUnionSource } from '../query/paged-union';
import { tableAlignedSlots } from '../table/table-pinned';
import { aiSummaryRelatedData } from '../components/ai-summary';
import { ordinaryQuery } from '../period/time-mode';
import { queryFilterIds } from '../filters/amount-filter';
import { fieldName } from '../fields/field';
import type { Component, Page } from '../page';
import type { DataSource } from '../query/data-source';
import type { FieldDefinition } from '../fields/field';
import type { PagedJoinDataSource, PagedJoinSource } from '../query/paged-join';
import type { DqeQueryDefinition } from '../query';
import type { TypedError } from '../errors';
import { walkPageComponents } from '../components/component-walk';
import { hasQueryFieldMapping } from '../fields/field';
import { queryResultFieldContract, validateContractRows } from '../query/result-field-contract';

type ErrorReporter = (path: string, message: string) => void;
type QuerySource = Extract<DataSource, { source: { type: 'query' } }>;

export function pagedJoinErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const error: ErrorReporter = (path, message): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message });
  for (const [id, data] of Object.entries(page.dataSources)) {
    if (data.source.type !== 'pagedJoin') {
      continue;
    }
    const joined = data as PagedJoinDataSource;
    const path = `/dataSources/${escapePointer(id)}`;
    rowKeyErrors(joined, path, error);
    recordJoinErrors(page, joined, path, error);
    memberErrors(page, joined, path, error);
    pagedJoinComputeErrors(page, id, joined, path, error);
    projectionMissingErrors(joined, path, error);
    projectionErrors(page, joined, path, error);
    orderingErrors(joined, path, error);
    consumerErrors(page, id, joined.source, path, error);
    initialErrors(joined, path, error);
  }
  return errors;
}

function isValidPagedJoinRowKey(key?: FieldDefinition): boolean {
  if (!key || key.role !== 'dimension') {
    return false;
  }
  return ['string', 'number'].includes(key.type) && key.nullable === false;
}

function isValidMemberKeyField(
  field?: QuerySource['fields'][string],
  keyType?: FieldDefinition['type'],
): boolean {
  if (!field || field.role !== 'dimension' || field.type !== keyType) {
    return false;
  }
  return field.nullable === false && hasQueryFieldMapping(field);
}

function hasOrderWindow(order: unknown): boolean {
  if (!order || typeof order !== 'object') {
    return false;
  }
  return 'limit' in order || 'offset' in order;
}

function hasInvalidMemberSource(ref: QuerySource, order: unknown): boolean {
  if (ref.compute?.length || ref.source.query.resultBindings?.length) {
    return true;
  }
  return ref.source.resultScope !== 'complete' || hasOrderWindow(order);
}

function hasInvalidRowKeyProjection(source: PagedJoinSource): boolean {
  if (source.records) {
    return false;
  }
  const domain = source.members[source.domainMember];
  const keyProjection = source.projection[source.rowKey];
  if (!domain) {
    return true;
  }
  return keyProjection?.member !== source.domainMember || keyProjection?.field !== domain.key.field;
}

function isValidOrdinalField(
  source: PagedJoinSource,
  fieldId: string,
  field: FieldDefinition,
): boolean {
  if (field.type !== 'number' || field.role !== 'measure' || field.nullable !== false) {
    return false;
  }
  return !source.projection[fieldId] && fieldId !== source.rowKey;
}

function mayProjectionMissValue(
  input: FieldDefinition,
  projection: PagedJoinSource['projection'][string],
  domainMember: string,
): boolean {
  if (input.nullable !== false) {
    return true;
  }
  return projection.member !== domainMember && projection.onMissing !== 'zero';
}

function isValidCombinedConsumer(component: Component, id: string): boolean {
  if (component.type !== 'table' || component.data.main !== id) {
    return false;
  }
  return (
    component.props.pagination?.mode === 'query' && tableAlignedSlots(component).length === 1
  );
}

function matchesDefaultCombinedView(
  initial: NonNullable<PagedJoinSource['initial']>,
  source: PagedJoinSource | PagedUnionSource,
): boolean {
  if (initial.view.pageIndex !== 0 || initial.view.pageSize !== source.pagination.pageSize) {
    return false;
  }
  if (canonicalizeJson(initial.view.sort) !== canonicalizeJson(source.ordering.default)) {
    return false;
  }
  return initial.view.predicates.length === 0 && !initial.view.search?.query.trim();
}

function rowKeyErrors(data: PagedJoinDataSource, path: string, error: ErrorReporter): void {
  const source = data.source;
  const key = data.fields[source.rowKey];
  if (!source.members[source.domainMember]) {
    error(`${path}/source/domainMember`, '业务行域成员不存在');
  }
  if (!isValidPagedJoinRowKey(key)) {
    error(`${path}/source/rowKey`, '行键必须是非空 string/number 维度');
  }
}

function queryParams(query: DqeQueryDefinition): Set<string> {
  const ids = new Set<string>();
  function visit(value: unknown): void {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value && typeof value === 'object') {
      const node = value as Record<string, unknown>;
      if (typeof node.param === 'string') {
        ids.add(node.param);
      }
      Object.values(node).forEach(visit);
    }
  }
  visit(query);
  Object.keys(query.paramBindings ?? {}).forEach((id): Set<string> => ids.add(id));
  return ids;
}

function memberInputs(
  page: Page,
  source: PagedJoinSource,
): { bindings: Set<string>; params: Set<string> } {
  const bindings = new Set<string>(Object.keys(source.records?.timeFilters ?? {}));
  const params = new Set<string>();
  for (const member of Object.values(source.members)) {
    const ref = page.dataSources[member.source];
    if (ref?.source.type === 'query') {
      queryFilterIds(ref.source.query).forEach((id): Set<string> => bindings.add(id));
      queryParams(ref.source.query).forEach((id): Set<string> => params.add(id));
    }
  }
  return { bindings, params };
}

function memberErrors(
  page: Page,
  data: PagedJoinDataSource,
  path: string,
  error: ErrorReporter,
): void {
  const source = data.source;
  const { bindings, params } = memberInputs(page, source);
  const domain = source.members[source.domainMember];
  const key =
    source.records && domain
      ? page.dataSources[domain.source]?.fields[domain.key.field]
      : data.fields[source.rowKey];
  for (const [name, member] of Object.entries(source.members)) {
    const mp = `${path}/source/members/${escapePointer(name)}`;
    const ref = page.dataSources[member.source];
    if (!ref || ref.source.type !== 'query') {
      error(`${mp}/source`, '成员必须引用普通查询源');
      continue;
    }
    memberSourceErrors(ref as QuerySource, mp, error);
    const field = ref.fields[member.key.field];
    if (!isValidMemberKeyField(field, key?.type)) {
      error(`${mp}/key/field`, '成员键必须与业务行键类型一致且非空');
    }
    if (!member.key.queryField.trim()) {
      error(`${mp}/key/queryField`, '编码输入目标不能为空');
    }
    // Record members bind their own immutable query inputs; supplements still join by domain keys.
    if (!source.records) {
      for (const param of params) {
        if (!queryParams(ref.source.query).has(param)) {
          error(`${mp}/source`, '每个成员必须显式消费全部组合查询参数');
        }
      }
    }
    memberFilterErrors(page, source, {
      name,
      member,
      filters: bindings,
      path: mp,
      error,
    });
  }
}

function memberSourceErrors(ref: QuerySource, path: string, error: ErrorReporter): void {
  const order = ordinaryQuery(ref.source.query).body.dsl_list[0]?.order;
  if (hasInvalidMemberSource(ref, order)) {
    error(`${path}/source`, '成员必须无计算、无结果绑定、无业务窗口且声明完整');
  }
}

function projectionErrors(
  page: Page,
  data: PagedJoinDataSource,
  path: string,
  error: ErrorReporter,
): void {
  const source = data.source;
  if (hasInvalidRowKeyProjection(source)) {
    error(
      `${path}/source/projection/${escapePointer(source.rowKey)}`,
      '行键投影必须来自业务行域成员键',
    );
  }
  for (const [fieldId, field] of Object.entries(pagedJoinProjectionFields(data))) {
    if ('queryField' in field) {
      error(`${path}/fields/${escapePointer(fieldId)}`, '组合字段不得声明 queryField');
    }
    if (source.records && fieldId === source.rowKey && !source.projection[fieldId]) {
      continue;
    }
    if (fieldId === source.ordinalField) {
      ordinalErrors(source, fieldId, field, path, error);
      continue;
    }
    projectedFieldErrors(page, source, { fieldId, field }, path, error);
  }
  for (const fieldId of Object.keys(source.projection)) {
    if (!data.fields[fieldId]) {
      error(`${path}/source/projection/${escapePointer(fieldId)}`, '投影产出字段未声明');
    }
  }
  if (source.ordinalField && !data.fields[source.ordinalField]) {
    error(`${path}/source/ordinalField`, '序号字段未声明');
  }
}

function ordinalErrors(
  source: PagedJoinSource,
  fieldId: string,
  field: FieldDefinition,
  path: string,
  error: ErrorReporter,
): void {
  if (!isValidOrdinalField(source, fieldId, field)) {
    error(`${path}/source/ordinalField`, '序号必须为无投影的非空数值度量');
  }
}

interface ProjectedField {
  fieldId: string;
  field: FieldDefinition;
}

function projectedFieldErrors(
  page: Page,
  source: PagedJoinSource,
  { fieldId, field }: ProjectedField,
  path: string,
  error: ErrorReporter,
): void {
  const projection = source.projection[fieldId];
  const member = projection && source.members[projection.member];
  const input = member && page.dataSources[member.source]?.fields[projection.field];
  if (!input || !hasQueryFieldMapping(input)) {
    error(`${path}/source/projection/${escapePointer(fieldId)}`, '投影必须引用成员的原始字段');
    return;
  }
  if (!compatibleProjection(input, field)) {
    error(`${path}/fields/${escapePointer(fieldId)}`, '投影类型、角色、单位和币种必须相容');
  }
  if (
    field.nullable === false &&
    mayProjectionMissValue(input, projection, source.domainMember)
  ) {
    error(`${path}/fields/${escapePointer(fieldId)}`, '可能缺匹配的投影必须允许 null');
  }
}

function compatibleProjection(input: FieldDefinition, field: FieldDefinition): boolean {
  return (
    input.type === field.type &&
    input.role === field.role &&
    ('unit' in input ? input.unit : undefined) === ('unit' in field ? field.unit : undefined) &&
    (field.type !== 'money' || (input.type === 'money' && input.currency === field.currency))
  );
}

function orderingErrors(data: PagedJoinDataSource, path: string, error: ErrorReporter): void {
  const source = data.source;
  if (
    new Set(source.ordering.default.map((rule): string => rule.field)).size !==
    source.ordering.default.length
  ) {
    error(`${path}/source/ordering/default`, '默认排序字段不得重复');
  }
  for (const field of [
    ...source.ordering.sortableFields,
    ...source.ordering.default.map((rule): string => rule.field),
  ]) {
    if (
      !source.projection[field] ||
      !['string', 'number', 'money', 'date', 'datetime'].includes(data.fields[field]?.type) ||
      field === source.ordinalField
    ) {
      error(`${path}/source/ordering`, '排序必须引用可比较的投影字段');
    }
  }
  if (new Set(source.ordering.sortableFields).size !== source.ordering.sortableFields.length) {
    error(`${path}/source/ordering/sortableFields`, '排序字段不得重复');
  }
}

function consumesSource(page: Page, component: Component, id: string): boolean {
  return (
    Object.values(component.data ?? {}).includes(id) ||
    (component.type === 'aiSummary' &&
      Object.values(aiSummaryRelatedData(page, component.props, {}, component.id)).some(
        (v): boolean => v.source === id,
      ))
  );
}

export function consumerErrors(
  page: Page,
  id: string,
  source: PagedJoinSource | PagedUnionSource,
  path: string,
  error: ErrorReporter,
): void {
  let consumers = 0;
  walkPageComponents(page, (component, cp): void => {
    if (!consumesSource(page, component, id)) {
      return;
    }
    consumers++;
    if (!isValidCombinedConsumer(component, id)) {
      error(cp, '组合源只允许单槽查询分页表消费');
    }
    if (component.type === 'table') {
      if (component.props.rowKey !== source.rowKey) {
        error(`${cp}/props/rowKey`, '表格行键必须使用组合业务行键');
      }
      sortableColumnErrors(component.props.columns, source, cp, error);
    }
  });
  if (consumers !== 1) {
    error(path, '组合源必须由一张查询分页表独占');
  }
}

function sortableColumnErrors(
  columns: Extract<Component, { type: 'table' }>['props']['columns'],
  source: PagedJoinSource | PagedUnionSource,
  path: string,
  error: ErrorReporter,
): void {
  for (const col of columns) {
    if (col.kind === 'group') {
      sortableColumnErrors(col.children, source, path, error);
      continue;
    }
    const field = fieldName(col.field);
    if (col.sortable && !source.ordering.sortableFields.includes(field)) {
      error(`${path}/props/columns`, '交互排序字段必须在组合排序声明中');
    }
  }
}

export function initialErrors(
  data: PagedJoinDataSource | PagedUnionDataSource,
  path: string,
  error: ErrorReporter,
): void {
  const source = data.source;
  const initial = source.initial;
  if (!initial) {
    return;
  }
  if (initial.view.search?.match === 'equals' && initial.view.search.fields.length !== 1) {
    error(`${path}/source/initial/view/search`, '等值搜索只允许一个字段');
  }
  if (!matchesDefaultCombinedView(initial, source)) {
    error(`${path}/source/initial/view`, '组合初始行必须匹配默认视图');
  }
  const fields = Object.fromEntries(
    Object.entries(data.fields).map(([id, field]): [string, typeof field] => [
      id,
      queryResultFieldContract(field),
    ]),
  );
  if (
    initial.rows.length !== Math.min(initial.totalCount, source.pagination.pageSize) ||
    !validateContractRows(initial.rows, fields).ok
  ) {
    error(`${path}/source/initial/rows`, '组合初始行必须符合最终字段契约及完整第一页');
  }
  cellFallbackErrors(
    initial.rows,
    data.fields,
    `${path}/source/initial/cellFallbacks`,
    initial.cellFallbacks,
  ).forEach((issue): void => error(issue.path, issue.message));
  const keys = initial.rows.map((row): (typeof row)[string] => row[source.rowKey]);
  if (
    keys.some((v): boolean => v == null || (typeof v === 'string' && !v.trim())) ||
    new Set(keys).size !== keys.length
  ) {
    error(`${path}/source/initial/rows`, '组合初始行键必须唯一非空');
  }
}
