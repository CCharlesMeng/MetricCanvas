import type { Component, DataSource, DraftPage, QueryLeaf, QuerySource } from './model';
import type {
  ColumnTarget,
  DateBinding,
  DimensionBinding,
  Edit,
  PageEdits,
  SummaryEdit,
} from './edit-types';
import { versionPolicy } from '../../../packages/page/src/index';
import {
  addAiSummary,
  COMPONENT_EDIT_HANDLERS,
  componentById,
  flattenTableColumns,
} from './component-editing';
import {
  bindingKeys,
  clone,
  deepEqual,
  EditFailure,
  isList,
  isPlainObject,
  ownValue,
  publicIssue,
  writeEntry,
  resolvedFields,
  type JsonRecord,
} from './shared';

const FILTER_PROPERTIES: readonly string[] = [
  'dimension',
  'label',
  'emptyLabel',
  'display',
  'visible',
  'default',
  'selection',
  'options',
  'treeSelection',
  'hint',
  'hierarchy',
  'hierarchyPicker',
  'defaultLevel',
  'initialParam',
  'dependsOn',
  'candidateContext',
  'candidateWindow',
  'clearOnChangeOf',
];

const VERSIONED_FILTER_KEYS: readonly string[] = [
  'selection',
  'options',
  'treeSelection',
  'candidateContext',
  'candidateWindow',
  'hint',
  'clearOnChangeOf',
  'hierarchy',
];

function findDimensionFilter(page: DraftPage, filterId: string): JsonRecord {
  const existing = (page.filters ?? []).find((item: JsonRecord): boolean => item.id === filterId);
  if (!existing) {
    throw new EditFailure('FILTER_NOT_FOUND', '/filterId');
  }
  if (existing.type !== 'dimension') {
    throw new EditFailure('DIMENSION_FILTER_REQUIRED', '/filterId');
  }
  return existing;
}

function buildDimensionBinding(
  binding: DimensionBinding,
  fields: Record<string, JsonRecord>,
): JsonRecord {
  const mapped = new Set(
    Object.values(fields)
      .filter((f): boolean => f.role === 'dimension')
      .map((f): string | undefined =>
        typeof f.queryField === 'string' ? f.queryField : undefined,
      ),
  );
  const candidates: string[] =
    'levelQueryFields' in binding ? Object.values(binding.levelQueryFields) : [binding.queryField];
  if (candidates.some((field): boolean => !mapped.has(field))) {
    throw new EditFailure('FILTER_QUERY_FIELD_UNVERIFIED', '/bindings');
  }
  const result: JsonRecord = { target: 'dimension' };
  if ('queryField' in binding) {
    result.queryField = clone(binding.queryField);
  }
  if ('levelQueryFields' in binding) {
    result.levelQueryFields = clone(binding.levelQueryFields);
  }
  return result;
}

function applyTimeModeDimensionBinding(
  source: QuerySource,
  filterId: string,
  next?: JsonRecord,
): void {
  const cases = source.query.timeModes?.cases;
  if (!cases) {
    return;
  }
  for (const leaf of Object.values(cases)) {
    if (next !== undefined) {
      leaf.filterBindings ??= {};
      writeEntry(leaf.filterBindings, filterId, clone(next));
      continue;
    }
    if (leaf.filterBindings !== undefined) {
      delete leaf.filterBindings[filterId];
    }
  }
  delete source.initial;
}

function applyFlatDimensionBinding(
  query: QuerySource['query'],
  filterId: string,
  next?: JsonRecord,
): void {
  if (next !== undefined) {
    query.filterBindings ??= {};
    writeEntry(query.filterBindings, filterId, next);
    return;
  }
  if (query.filterBindings === undefined || !Object.hasOwn(query.filterBindings, filterId)) {
    return;
  }
  delete query.filterBindings[filterId];
  if (Object.keys(query.filterBindings).length === 0) {
    delete query.filterBindings;
  }
}

function applyDesiredDimensionBindings(
  page: DraftPage,
  filterId: string,
  desired: ReadonlyMap<string, JsonRecord>,
): void {
  for (const [sourceId, source] of Object.entries(page.dataSources ?? {})) {
    if (source.source.type !== 'query') {
      continue;
    }
    const query = source.source.query;
    const next = desired.get(sourceId);
    if (query.timeModes !== undefined) {
      applyTimeModeDimensionBinding(source.source, filterId, next);
      continue;
    }
    applyFlatDimensionBinding(query, filterId, next);
  }
}

function replaceDimensionBindings(
  page: DraftPage,
  filterId: string,
  bindings: DimensionBinding[],
): void {
  const desired = new Map<string, JsonRecord>();
  for (const binding of bindings) {
    const sourceId: string = binding.dataSourceId;
    if (desired.has(sourceId)) {
      throw new EditFailure('DUPLICATE_FILTER_BINDING', '/bindings');
    }
    const source = ownValue(page.dataSources, sourceId);
    if (!source || source.source.type !== 'query') {
      throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/bindings');
    }
    if (source.source.query.language !== 'dqe') {
      throw new EditFailure('FILTER_QUERY_LANGUAGE_UNSUPPORTED', '/bindings');
    }
    const { fields } = resolvedFields(source.fields, '');
    desired.set(sourceId, buildDimensionBinding(binding, fields));
  }
  applyDesiredDimensionBindings(page, filterId, desired);
}

function bumpFilterVersion(page: DraftPage, declaration: JsonRecord): void {
  if (VERSIONED_FILTER_KEYS.some((key): boolean => key in declaration)) {
    page.schemaVersion = versionPolicy.current;
  }
}

function addDimensionFilter(page: DraftPage, op: Edit<'add_dimension_filter'>): unknown[] {
  if ((page.filters ?? []).some((item: JsonRecord): boolean => item.id === op.filterId)) {
    throw new EditFailure('FILTER_ID_EXISTS', '/filterId');
  }
  const flat: JsonRecord = {};
  for (const key of FILTER_PROPERTIES) {
    if (key in op && key !== 'dependsOn') {
      writeEntry(flat, key, clone(op[key]));
    }
  }
  const nested: JsonRecord = op.declaration ?? {};
  if (Object.keys(flat).some((key): boolean => key in nested)) {
    throw new EditFailure('FILTER_DECLARATION_DUPLICATE', '/declaration');
  }
  const declaration: JsonRecord = { id: op.filterId, type: 'dimension', ...flat, ...clone(nested) };
  replaceDimensionBindings(page, op.filterId, op.bindings);
  page.filters ??= [];
  page.filters.push(declaration);
  bumpFilterVersion(page, declaration);
  return [];
}

const DIMENSION_CHANGE_ALLOWED_KEYS: ReadonlySet<string> = new Set(FILTER_PROPERTIES);
const DIMENSION_NON_NULLABLE_KEYS: ReadonlySet<string> = new Set(['id', 'type', 'dimension']);

const TIME_POINT_CHANGE_KEYS: ReadonlySet<string> = new Set([
  'granularity',
  'label',
  'visible',
  'default',
  'initialParam',
  'required',
  'hint',
  'clearOnChangeOf',
  'min',
  'max',
  'disableFuture',
  'availability',
  'blockedRanges',
  'presets',
  'modes',
  'defaultMode',
]);

const TIME_RANGE_CHANGE_KEYS: ReadonlySet<string> = new Set([
  'precision',
  'label',
  'visible',
  'default',
  'initialParam',
  'required',
  'display',
  'initialMode',
  'hint',
  'clearOnChangeOf',
  'min',
  'max',
  'disableFuture',
  'availability',
  'blockedRanges',
  'presets',
  'modes',
  'defaultMode',
]);

const NUMBER_RANGE_CHANGE_KEYS: ReadonlySet<string> = new Set([
  'label',
  'visible',
  'default',
  'constraints',
  'units',
  'presets',
  'hint',
  'clearOnChangeOf',
]);

function applyFilterChanges(
  target: JsonRecord,
  changes: JsonRecord,
  allowed: ReadonlySet<string>,
  nonNullable: ReadonlySet<string>,
): void {
  const keys = Object.keys(changes);
  if (keys.length === 0 || keys.some((key): boolean => !allowed.has(key))) {
    throw new EditFailure('PROPERTY_NOT_ALLOWED', '/changes');
  }
  for (const key of keys) {
    const val = changes[key];
    if (val === null) {
      if (nonNullable.has(key)) {
        throw new EditFailure('PROPERTY_NOT_ALLOWED', `/changes/${key}`);
      }
      delete target[key];
    } else {
      writeEntry<unknown>(target, key, clone(val));
    }
  }
}

function collectExistingFilterBindings(
  page: DraftPage,
  filterId: string,
): Array<{ sourceId: string; source: DataSource; binding: JsonRecord }> {
  const found: Array<{ sourceId: string; source: DataSource; binding: JsonRecord }> = [];
  for (const [sourceId, source] of Object.entries(page.dataSources ?? {})) {
    if (source.source.type !== 'query') {
      continue;
    }
    const query = source.source.query;
    if (query.timeModes !== undefined) {
      for (const leaf of Object.values(query.timeModes.cases)) {
        const bound = leaf.filterBindings ? ownValue(leaf.filterBindings, filterId) : undefined;
        if (isPlainObject(bound)) {
          found.push({ sourceId, source, binding: bound });
        }
      }
      continue;
    }
    const bound = query.filterBindings ? ownValue(query.filterBindings, filterId) : undefined;
    if (isPlainObject(bound)) {
      found.push({ sourceId, source, binding: bound });
    }
  }
  return found;
}

function verifyDimensionBindingShape(
  binding: JsonRecord,
  hierarchyLevels: readonly string[],
): void {
  if (binding.target !== 'dimension') {
    throw new EditFailure('FILTER_BINDING_ERROR', '/bindings');
  }
  if (hierarchyLevels.length === 0) {
    if (typeof binding.queryField !== 'string' || 'levelQueryFields' in binding) {
      throw new EditFailure('FILTER_BINDING_ERROR', '/changes/hierarchy');
    }
    return;
  }
  if (!isPlainObject(binding.levelQueryFields) || 'queryField' in binding) {
    throw new EditFailure('FILTER_BINDING_ERROR', '/changes/hierarchy');
  }
  const actualIds = Object.keys(binding.levelQueryFields);
  const expectedSet = new Set(hierarchyLevels);
  if (
    actualIds.length !== expectedSet.size ||
    actualIds.some((id): boolean => !expectedSet.has(id))
  ) {
    throw new EditFailure('FILTER_BINDING_ERROR', '/changes/hierarchy');
  }
}

function verifyExistingDimensionBindings(
  page: DraftPage,
  filterId: string,
  declaration: JsonRecord,
): void {
  const rawLevels = Array.isArray(declaration.hierarchy) ? declaration.hierarchy : [];
  const levelIds = rawLevels
    .map((item: unknown): string | undefined =>
      isPlainObject(item) && typeof item.id === 'string' ? item.id : undefined,
    )
    .filter((id): id is string => id !== undefined);
  for (const { binding } of collectExistingFilterBindings(page, filterId)) {
    verifyDimensionBindingShape(binding, levelIds);
  }
}

function updateDimensionFilter(page: DraftPage, op: Edit<'update_dimension_filter'>): unknown[] {
  const declaration = findDimensionFilter(page, op.filterId);
  if (op.changes === undefined && op.bindings === undefined) {
    throw new EditFailure('OPERATION_INVALID');
  }
  if (op.changes !== undefined) {
    const keepsHierarchy = Boolean(declaration.hierarchy) && op.changes.hierarchy !== null;
    if ('dimension' in op.changes && keepsHierarchy) {
      throw new EditFailure('HIERARCHICAL_DIMENSION_CHANGE_UNSUPPORTED', '/changes/dimension');
    }
    applyFilterChanges(
      declaration,
      op.changes,
      DIMENSION_CHANGE_ALLOWED_KEYS,
      DIMENSION_NON_NULLABLE_KEYS,
    );
  }
  if (op.bindings !== undefined) {
    replaceDimensionBindings(page, op.filterId, op.bindings);
  } else {
    verifyExistingDimensionBindings(page, op.filterId, declaration);
  }
  bumpFilterVersion(page, declaration);
  return [];
}

function removeDimensionFilter(page: DraftPage, op: Edit<'remove_dimension_filter'>): unknown[] {
  const declaration = findDimensionFilter(page, op.filterId);
  replaceDimensionBindings(page, op.filterId, []);
  page.filters = (page.filters ?? []).filter((item): boolean => item !== declaration);
  if (page.filters.length === 0) {
    delete page.filters;
  }
  return [];
}

function resolveTableColumn(
  page: DraftPage,
  op: ColumnTarget,
): { table: Component; column: JsonRecord; columns: JsonRecord[] } {
  const component = componentById(page, op.componentId);
  if (component.type !== 'table') {
    throw new EditFailure('TABLE_REQUIRED', '/componentId');
  }
  const columns = flattenTableColumns(component.props.columns);
  const targetSlot = op.slot ?? 'main';
  const matches = columns.filter((col): boolean =>
    bindingKeys(col.field).some(
      ([slot, field]): boolean => slot === targetSlot && field === op.fieldId,
    ),
  );
  if (matches.length !== 1) {
    throw new EditFailure('COLUMN_NOT_FOUND', '/fieldId');
  }
  return { table: component, column: matches[0], columns };
}

function setTableLink(page: DraftPage, op: Edit<'set_table_link'>): unknown[] {
  const { table, column, columns } = resolveTableColumn(page, op);
  if (column.selection) {
    throw new EditFailure('TABLE_LINK_SELECTION_CONFLICT', '/fieldId');
  }
  const actions: JsonRecord[] = table.props.actions ?? [];
  const navigation = actions.filter((action): boolean => 'navigate' in action);
  if (navigation.length > 1) {
    throw new EditFailure('TABLE_NAVIGATION_AMBIGUOUS');
  }
  const desired: JsonRecord = op.navigate;
  if (desired.validateTargetInputs) {
    page.schemaVersion = versionPolicy.current;
  }
  const othersLinked = columns.some((col): boolean => col !== column && Boolean(col.link));
  if (othersLinked && (navigation.length === 0 || !deepEqual(navigation[0].navigate, desired))) {
    throw new EditFailure('TABLE_NAVIGATION_SHARED', '/navigate');
  }
  column.link = true;
  if (navigation.length > 0) {
    navigation[0].navigate = clone(desired);
  } else {
    table.props.actions = [...actions, { on: 'click', navigate: clone(desired) }];
  }
  return [];
}

function removeTableLink(page: DraftPage, op: Edit<'remove_table_link'>): unknown[] {
  const { table, column, columns } = resolveTableColumn(page, op);
  if (!column.link) {
    return [];
  }
  delete column.link;
  if (!columns.some((col): boolean => Boolean(col.link))) {
    const remaining = (table.props.actions ?? []).filter(
      (action): boolean => !('navigate' in action),
    );
    if (remaining.length > 0) {
      table.props.actions = remaining;
    } else {
      delete table.props.actions;
    }
  }
  return [];
}

function setReportHeaderFilters(
  page: DraftPage,
  op: PageEdits['set_report_header_filters'],
): unknown[] {
  const header = componentById(page, op.headerId);
  if (header.type !== 'reportHeader' || (page.layout ?? 'report') !== 'report') {
    throw new EditFailure('REPORT_HEADER_REQUIRED', '/headerId');
  }
  const ids: string[] = op.filterIds;
  const idSet = new Set(ids);
  for (const section of page.sections) {
    for (const other of section.components) {
      if (other.type !== 'reportHeader' || other === header) {
        continue;
      }
      const remaining = (other.props.filterIds ?? []).filter((id): boolean => !idSet.has(id));
      if (remaining.length > 0) {
        other.props.filterIds = remaining;
      } else {
        delete other.props.filterIds;
      }
    }
  }
  if (ids.length > 0) {
    header.props.filterIds = [...ids];
  } else {
    delete header.props.filterIds;
  }
  page.schemaVersion = versionPolicy.current;
  return [];
}

function validateDateTargetConstraint(
  target: unknown,
  declaration: JsonRecord,
  binding: DateBinding,
  source: DataSource,
): void {
  if (target === 'timePoint') {
    if (declaration.type !== 'timePoint' || !binding.queryField || binding.window) {
      throw new EditFailure('DATE_BINDING_INVALID', '/bindings');
    }
    const { fields } = resolvedFields(source.fields, '');
    if (
      !Object.values(fields).some(
        (f): boolean => f.role === 'dimension' && f.queryField === binding.queryField,
      )
    ) {
      throw new EditFailure('FILTER_QUERY_FIELD_UNVERIFIED', '/bindings');
    }
    return;
  }
  if (declaration.type === 'timePoint' && !binding.window) {
    throw new EditFailure('DATE_WINDOW_REQUIRED', '/bindings');
  }
  if (declaration.type === 'timeRange' && binding.window) {
    throw new EditFailure('DATE_RANGE_WINDOW_CONFLICT', '/bindings');
  }
}

function validateOneDateBinding(
  declaration: JsonRecord,
  binding: DateBinding,
  source?: DataSource,
): JsonRecord {
  if (!source || source.source.type !== 'query') {
    throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/bindings');
  }
  const target: string = binding.target;
  validateDateTargetConstraint(target, declaration, binding, source);
  if (target === 'time' && binding.queryField !== undefined && binding.queryField.length > 0) {
    throw new EditFailure('DATE_BINDING_INVALID', '/bindings');
  }
  const { dataSourceId: _ignored, ...rest } = binding;
  return clone(rest);
}

function writeTimeModeDateBindings(
  cases: Record<string, QueryLeaf>,
  filterId: string,
  binding?: JsonRecord,
): void {
  for (const leaf of Object.values(cases)) {
    if (binding !== undefined) {
      leaf.filterBindings ??= {};
      writeEntry(leaf.filterBindings, filterId, clone(binding));
      continue;
    }
    if (leaf.filterBindings !== undefined) {
      delete leaf.filterBindings[filterId];
    }
  }
}

function stripBoundRawTimeFilters(rawFilter: unknown, binding: JsonRecord): void {
  if (!isPlainObject(rawFilter)) {
    return;
  }
  if (binding.target === 'time' && isPlainObject(rawFilter.time)) {
    delete rawFilter.time.start;
    delete rawFilter.time.end;
  }
  if (binding.target === 'timePoint' && isList(rawFilter.dims)) {
    rawFilter.dims = rawFilter.dims.filter(
      (dim): boolean => !isPlainObject(dim) || dim.dim_name !== binding.queryField,
    );
  }
}

function applyOrDeleteFlatDateBinding(
  source: QuerySource,
  filterId: string,
  binding?: JsonRecord,
): void {
  const query = source.query;
  if (binding !== undefined) {
    query.filterBindings ??= {};
    writeEntry(query.filterBindings, filterId, binding);
    stripBoundRawTimeFilters(query.body?.dsl_list?.[0]?.filter ?? {}, binding);
    delete source.initial;
    return;
  }
  if (query.filterBindings !== undefined && Object.hasOwn(query.filterBindings, filterId)) {
    delete query.filterBindings[filterId];
    delete source.initial;
  }
}

function writeDateBindingToSource(
  source: QuerySource,
  filterId: string,
  binding?: JsonRecord,
): void {
  const query = source.query;
  if (query.timeModes !== undefined) {
    writeTimeModeDateBindings(query.timeModes.cases, filterId, binding);
    delete source.initial;
    return;
  }
  applyOrDeleteFlatDateBinding(source, filterId, binding);
  if (query.filterBindings !== undefined && Object.keys(query.filterBindings).length === 0) {
    delete query.filterBindings;
  }
}

function applyDateBindings(
  page: DraftPage,
  filterId: string,
  declaration: JsonRecord,
  bindings: DateBinding[],
): void {
  const desired = new Map<string, JsonRecord>();
  for (const binding of bindings) {
    const sourceId: string = binding.dataSourceId;
    if (desired.has(sourceId)) {
      throw new EditFailure('DUPLICATE_FILTER_BINDING', '/bindings');
    }
    desired.set(
      sourceId,
      validateOneDateBinding(declaration, binding, ownValue(page.dataSources, sourceId)),
    );
  }
  for (const [sourceId, source] of Object.entries(page.dataSources ?? {})) {
    if (source.source.type !== 'query') {
      continue;
    }
    writeDateBindingToSource(source.source, filterId, desired.get(sourceId));
  }
}

function isDirectParamConsumer(node: JsonRecord, paramId: string): boolean {
  if (
    node.param === paramId ||
    node.initialParam === paramId ||
    node.sectionGroupParam === paramId
  ) {
    return true;
  }
  if (node.source === 'param' && node.id === paramId) {
    return true;
  }
  return isPlainObject(node.paramBindings) && paramId in node.paramBindings;
}

function nodeConsumesParam(node: unknown, paramId: string): boolean {
  if (isList(node)) {
    return node.some((item): boolean => nodeConsumesParam(item, paramId));
  }
  if (!isPlainObject(node)) {
    return false;
  }
  if (isDirectParamConsumer(node, paramId)) {
    return true;
  }
  return Object.entries(node).some(
    ([key, value]): boolean => key !== 'params' && nodeConsumesParam(value, paramId),
  );
}

function pruneDateParam(page: DraftPage, paramId: unknown): void {
  if (typeof paramId !== 'string' || paramId.length === 0 || nodeConsumesParam(page, paramId)) {
    return;
  }
  if (page.params === undefined || Array.isArray(page.params)) {
    return;
  }
  if (!isPlainObject(page.params.query) || !('times' in page.params.query)) {
    return;
  }
  const query = page.params.query;
  query.times = (query.times ?? []).filter((item): boolean => item.id !== paramId);
  if (query.times.length === 0) {
    delete query.times;
  }
  if (Object.keys(query).length === 0) {
    delete page.params.query;
  }
  if (Object.keys(page.params).length === 0) {
    delete page.params;
  }
}

function addDateFilter(page: DraftPage, op: Edit<'add_date_filter'>): unknown[] {
  if ((page.filters ?? []).some((item: JsonRecord): boolean => item.id === op.filterId)) {
    throw new EditFailure('FILTER_ID_EXISTS', '/filterId');
  }
  const declaration: JsonRecord = { id: op.filterId, ...clone(op.declaration) };
  applyDateBindings(page, op.filterId, declaration, op.bindings);
  page.filters ??= [];
  page.filters.push(declaration);
  page.schemaVersion = versionPolicy.current;
  if (op.headerId !== undefined && op.headerId.length > 0) {
    const header = componentById(page, op.headerId);
    const ids: string[] = header.props.filterIds ?? [];
    setReportHeaderFilters(page, { headerId: op.headerId, filterIds: [...ids, op.filterId] });
  }
  return [];
}

function verifyExistingDateBindings(
  page: DraftPage,
  filterId: string,
  declaration: JsonRecord,
): void {
  for (const { sourceId, source, binding } of collectExistingFilterBindings(page, filterId)) {
    const candidateBinding: DateBinding = {
      dataSourceId: sourceId,
      target: String(binding.target ?? ''),
      ...(typeof binding.queryField === 'string' ? { queryField: binding.queryField } : {}),
      ...(binding.window !== undefined ? { window: binding.window } : {}),
    };
    validateDateTargetConstraint(binding.target, declaration, candidateBinding, source);
    if (
      binding.target === 'time' &&
      typeof binding.queryField === 'string' &&
      binding.queryField.length > 0
    ) {
      throw new EditFailure('DATE_BINDING_INVALID', '/bindings');
    }
  }
}

function assertValidDateUpdatePayload(op: Edit<'update_date_filter'>): void {
  const hasBoth = op.declaration !== undefined && op.changes !== undefined;
  const hasAny =
    op.declaration !== undefined ||
    op.changes !== undefined ||
    op.bindings !== undefined ||
    op.headerId !== undefined;
  if (hasBoth || !hasAny) {
    throw new EditFailure('OPERATION_INVALID');
  }
}

function applyDateDeclarationOrChanges(existing: JsonRecord, op: Edit<'update_date_filter'>): void {
  if (op.declaration !== undefined) {
    for (const key of Object.keys(existing)) {
      delete existing[key];
    }
    Object.assign(existing, { id: op.filterId, ...clone(op.declaration) });
    return;
  }
  if (op.changes === undefined) {
    return;
  }
  const isTimePoint = existing.type === 'timePoint';
  const allowed = isTimePoint ? TIME_POINT_CHANGE_KEYS : TIME_RANGE_CHANGE_KEYS;
  const nonNullable = isTimePoint
    ? new Set(['id', 'type', 'granularity'])
    : new Set(['id', 'type']);
  applyFilterChanges(existing, op.changes, allowed, nonNullable);
}

function attachFilterToReportHeader(page: DraftPage, filterId: string, headerId?: string): void {
  if (headerId === undefined || headerId.length === 0) {
    return;
  }
  const header = componentById(page, headerId);
  const mergedIds = [...new Set([...(header.props.filterIds ?? []), filterId])];
  setReportHeaderFilters(page, { headerId, filterIds: mergedIds });
}

function updateDateFilter(page: DraftPage, op: Edit<'update_date_filter'>): unknown[] {
  const existing = (page.filters ?? []).find(
    (item: JsonRecord): boolean => item.id === op.filterId,
  );
  if (!existing || (existing.type !== 'timePoint' && existing.type !== 'timeRange')) {
    throw new EditFailure('DATE_FILTER_REQUIRED', '/filterId');
  }
  assertValidDateUpdatePayload(op);
  const oldParam = existing.initialParam;
  applyDateDeclarationOrChanges(existing, op);
  if (op.bindings !== undefined) {
    applyDateBindings(page, op.filterId, existing, op.bindings);
  } else {
    verifyExistingDateBindings(page, op.filterId, existing);
  }
  pruneDateParam(page, oldParam);
  page.schemaVersion = versionPolicy.current;
  attachFilterToReportHeader(page, op.filterId, op.headerId);
  return [];
}

function removeDateFilter(page: DraftPage, op: Edit<'remove_date_filter'>): unknown[] {
  const existing = (page.filters ?? []).find(
    (item: JsonRecord): boolean => item.id === op.filterId,
  );
  if (!existing || (existing.type !== 'timePoint' && existing.type !== 'timeRange')) {
    throw new EditFailure('DATE_FILTER_REQUIRED', '/filterId');
  }
  applyDateBindings(page, op.filterId, existing, []);
  page.filters = (page.filters ?? []).filter((item): boolean => item !== existing);
  for (const section of page.sections) {
    for (const component of section.components) {
      if (component.type !== 'reportHeader') {
        continue;
      }
      const ids = (component.props.filterIds ?? []).filter((id): boolean => id !== op.filterId);
      if (ids.length > 0) {
        component.props.filterIds = ids;
      } else {
        delete component.props.filterIds;
      }
    }
  }
  if (page.filters.length === 0) {
    delete page.filters;
  }
  pruneDateParam(page, existing.initialParam);
  return [];
}

function setIocHeader(page: DraftPage, op: Edit<'set_ioc_header'>): unknown[] {
  if (op.header === null) {
    delete page.iocHeader;
  } else {
    page.iocHeader = clone(op.header);
  }
  if ('dashboardToolbar' in op) {
    page.dashboardToolbar = op.dashboardToolbar;
  }
  page.schemaVersion = versionPolicy.current;
  return [];
}

function setTimeProgram(page: DraftPage, op: Edit<'set_time_program'>): unknown[] {
  const existing = (page.filters ?? []).find(
    (item: JsonRecord): boolean => item.id === op.filterId,
  );
  const declaration = clone(op.declaration);
  if (
    (declaration.type !== 'timePoint' && declaration.type !== 'timeRange') ||
    'id' in declaration
  ) {
    throw new EditFailure('DATE_FILTER_REQUIRED', '/declaration');
  }
  for (const sourceId of Object.keys(op.queries)) {
    const source = ownValue(page.dataSources, sourceId);
    if (!source || source.source.type !== 'query') {
      throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/queries');
    }
  }
  const replacement: JsonRecord = { id: op.filterId, ...declaration };
  if (!existing) {
    page.filters ??= [];
    page.filters.push(replacement);
  } else {
    for (const key of Object.keys(existing)) {
      delete existing[key];
    }
    Object.assign(existing, replacement);
  }
  for (const [sourceId, query] of Object.entries(op.queries)) {
    const source = page.dataSources[sourceId].source;
    if (source.type === 'query') {
      source.query = clone(query);
      delete source.initial;
    }
  }
  page.schemaVersion = versionPolicy.current;
  return [];
}

function setUrlInputValidation(page: DraftPage, op: Edit<'set_url_input_validation'>): unknown[] {
  if (op.enabled) {
    page.strictURLInputs = true;
    page.schemaVersion = versionPolicy.current;
  } else {
    delete page.strictURLInputs;
  }
  return [];
}

function applyNumberRangeBindings(
  page: DraftPage,
  filterId: string,
  bindings: PageEdits['add_number_range_filter']['bindings'],
): void {
  const desired = new Map<string, JsonRecord>();
  for (const binding of bindings) {
    const sourceId: string = binding.dataSourceId;
    const source = ownValue(page.dataSources, sourceId);
    if (desired.has(sourceId)) {
      throw new EditFailure('DUPLICATE_FILTER_BINDING', '/bindings');
    }
    if (!source || source.source.type !== 'query') {
      throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/bindings');
    }
    const { dataSourceId: _ignored, ...rest } = binding;
    desired.set(sourceId, { target: 'numberRange', ...clone(rest) });
  }
  for (const [sourceId, source] of Object.entries(page.dataSources ?? {})) {
    if (source.source.type !== 'query') {
      continue;
    }
    const query = source.source.query;
    const next = desired.get(sourceId);
    if (next !== undefined) {
      query.filterBindings ??= {};
      writeEntry(query.filterBindings, filterId, next);
    } else if (
      query.filterBindings !== undefined &&
      Object.hasOwn(query.filterBindings, filterId)
    ) {
      delete query.filterBindings[filterId];
    } else {
      continue;
    }
    delete source.source.initial;
    if (query.filterBindings !== undefined && Object.keys(query.filterBindings).length === 0) {
      delete query.filterBindings;
    }
  }
}

function addNumberRangeFilter(page: DraftPage, op: Edit<'add_number_range_filter'>): unknown[] {
  if ((page.filters ?? []).some((item: JsonRecord): boolean => item.id === op.filterId)) {
    throw new EditFailure('FILTER_ID_EXISTS', '/filterId');
  }
  const declaration: JsonRecord = { id: op.filterId, ...clone(op.declaration) };
  page.filters ??= [];
  page.filters.push(declaration);
  applyNumberRangeBindings(page, op.filterId, op.bindings);
  page.schemaVersion = versionPolicy.current;
  return [];
}

function verifyExistingNumberRangeBindings(page: DraftPage, filterId: string): void {
  for (const { binding } of collectExistingFilterBindings(page, filterId)) {
    if (binding.target !== 'numberRange') {
      throw new EditFailure('FILTER_BINDING_ERROR', '/bindings');
    }
  }
}

function applyNumberRangeDeclarationOrChanges(
  declaration: JsonRecord,
  op: Edit<'update_number_range_filter'>,
): void {
  if (op.declaration !== undefined) {
    for (const key of Object.keys(declaration)) {
      delete declaration[key];
    }
    Object.assign(declaration, { id: op.filterId, ...clone(op.declaration) });
    return;
  }
  if (op.changes !== undefined) {
    applyFilterChanges(declaration, op.changes, NUMBER_RANGE_CHANGE_KEYS, new Set(['id', 'type']));
  }
}

function updateNumberRangeFilter(
  page: DraftPage,
  op: Edit<'update_number_range_filter'>,
): unknown[] {
  const declaration = (page.filters ?? []).find(
    (item: JsonRecord): boolean => item.id === op.filterId,
  );
  if (!declaration || declaration.type !== 'numberRange') {
    throw new EditFailure('NUMBER_RANGE_FILTER_REQUIRED', '/filterId');
  }
  const hasBothUpdates = op.declaration !== undefined && op.changes !== undefined;
  const hasAnyUpdate =
    op.declaration !== undefined || op.changes !== undefined || op.bindings !== undefined;
  if (hasBothUpdates || !hasAnyUpdate) {
    throw new EditFailure('OPERATION_INVALID');
  }
  applyNumberRangeDeclarationOrChanges(declaration, op);
  if (op.bindings !== undefined) {
    applyNumberRangeBindings(page, op.filterId, op.bindings);
  } else {
    verifyExistingNumberRangeBindings(page, op.filterId);
  }
  page.schemaVersion = versionPolicy.current;
  return [];
}

const INTERACTION_HANDLERS = {
  add_dimension_filter: addDimensionFilter,
  update_dimension_filter: updateDimensionFilter,
  remove_dimension_filter: removeDimensionFilter,
  set_table_link: setTableLink,
  remove_table_link: removeTableLink,
  set_report_header_filters: setReportHeaderFilters,
  add_date_filter: addDateFilter,
  update_date_filter: updateDateFilter,
  remove_date_filter: removeDateFilter,
  set_ioc_header: setIocHeader,
  set_time_program: setTimeProgram,
  set_url_input_validation: setUrlInputValidation,
  add_number_range_filter: addNumberRangeFilter,
  update_number_range_filter: updateNumberRangeFilter,
};

const ALL_PAGE_OPERATION_HANDLERS: {
  [K in keyof PageEdits]: (page: DraftPage, op: Edit<K>) => unknown[];
} = {
  ...COMPONENT_EDIT_HANDLERS,
  ...INTERACTION_HANDLERS,
};

function dispatchPageEdit<K extends keyof PageEdits>(page: DraftPage, op: Edit<K>): unknown[] {
  return ALL_PAGE_OPERATION_HANDLERS[op.type](page, op);
}

export function applyPageOperation(
  document: DraftPage,
  op: Edit | SummaryEdit,
  summaryEnabled = false,
): { candidate: DraftPage | null; issues: JsonRecord[]; adjustments: unknown[] } {
  try {
    const adjustments =
      op.type === 'add_ai_summary'
        ? addAiSummary(document, op, summaryEnabled)
        : dispatchPageEdit(document, op);
    return { candidate: document, issues: [], adjustments };
  } catch (error) {
    if (error instanceof EditFailure) {
      return { candidate: null, issues: [publicIssue(error)], adjustments: [] };
    }
    throw error;
  }
}
