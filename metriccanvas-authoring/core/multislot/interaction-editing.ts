import { versionPolicy } from '../../../packages/page/src/version';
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
  isPlainObject,
  publicIssue,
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

function findDimensionFilter(page: JsonRecord, filterId: string): JsonRecord {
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
  binding: JsonRecord,
  fields: Record<string, JsonRecord>,
): JsonRecord {
  const mapped = new Set(
    Object.values(fields)
      .filter((f): boolean => f.role === 'dimension')
      .map((f): string | undefined => f.queryField as string | undefined),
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

function applyDesiredDimensionBindings(
  page: JsonRecord,
  filterId: string,
  desired: Record<string, JsonRecord>,
): void {
  for (const [sourceId, source] of Object.entries(
    (page.dataSources ?? {}) as Record<string, JsonRecord>,
  )) {
    if (source.source.type !== 'query') {
      continue;
    }
    const query = source.source.query;
    if ('timeModes' in query) {
      for (const leaf of Object.values(query.timeModes.cases as Record<string, JsonRecord>)) {
        if (sourceId in desired) {
          leaf.filterBindings ??= {};
          leaf.filterBindings[filterId] = clone(desired[sourceId]);
        } else if (leaf.filterBindings) {
          delete leaf.filterBindings[filterId];
        }
      }
      delete source.source.initial;
      continue;
    }
    if (sourceId in desired) {
      query.filterBindings ??= {};
      query.filterBindings[filterId] = desired[sourceId];
    } else if (query.filterBindings && filterId in query.filterBindings) {
      delete query.filterBindings[filterId];
      if (Object.keys(query.filterBindings).length === 0) {
        delete query.filterBindings;
      }
    }
  }
}

function replaceDimensionBindings(
  page: JsonRecord,
  filterId: string,
  bindings: JsonRecord[],
): void {
  const desired: Record<string, JsonRecord> = {};
  for (const binding of bindings) {
    const sourceId: string = binding.dataSourceId;
    if (sourceId in desired) {
      throw new EditFailure('DUPLICATE_FILTER_BINDING', '/bindings');
    }
    const source = page.dataSources?.[sourceId];
    if (!source || source.source.type !== 'query') {
      throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/bindings');
    }
    if (source.source.query.language !== 'dqe') {
      throw new EditFailure('FILTER_QUERY_LANGUAGE_UNSUPPORTED', '/bindings');
    }
    const { fields } = resolvedFields(source.fields, '');
    desired[sourceId] = buildDimensionBinding(binding, fields);
  }
  applyDesiredDimensionBindings(page, filterId, desired);
}

function bumpFilterVersion(page: JsonRecord, declaration: JsonRecord): void {
  if (VERSIONED_FILTER_KEYS.some((key): boolean => key in declaration)) {
    page.schemaVersion = versionPolicy.current;
  }
}

function addDimensionFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  if ((page.filters ?? []).some((item: JsonRecord): boolean => item.id === op.filterId)) {
    throw new EditFailure('FILTER_ID_EXISTS', '/filterId');
  }
  const flat: JsonRecord = {};
  for (const key of FILTER_PROPERTIES) {
    if (key in op && key !== 'dependsOn') {
      flat[key] = clone(op[key]);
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

function updateDimensionFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  const declaration = findDimensionFilter(page, op.filterId);
  if ('dimension' in op.changes && declaration.hierarchy) {
    throw new EditFailure('HIERARCHICAL_DIMENSION_CHANGE_UNSUPPORTED', '/changes/dimension');
  }
  Object.assign(declaration, clone(op.changes));
  replaceDimensionBindings(page, op.filterId, op.bindings);
  bumpFilterVersion(page, declaration);
  return [];
}

function removeDimensionFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  const declaration = findDimensionFilter(page, op.filterId);
  replaceDimensionBindings(page, op.filterId, []);
  page.filters = (page.filters as JsonRecord[]).filter((item): boolean => item !== declaration);
  if (page.filters.length === 0) {
    delete page.filters;
  }
  return [];
}

function resolveTableColumn(
  page: JsonRecord,
  op: JsonRecord,
): { table: JsonRecord; column: JsonRecord; columns: JsonRecord[] } {
  const component = componentById(page, op.componentId);
  if (component.type !== 'table') {
    throw new EditFailure('TABLE_REQUIRED', '/componentId');
  }
  const columns = flattenTableColumns(component.props.columns);
  const targetSlot = op.slot ?? 'main';
  const matches = columns.filter((col): boolean =>
    bindingKeys(col.field).some(([slot, field]): boolean => slot === targetSlot && field === op.fieldId),
  );
  if (matches.length !== 1) {
    throw new EditFailure('COLUMN_NOT_FOUND', '/fieldId');
  }
  return { table: component, column: matches[0], columns };
}

function setTableLink(page: JsonRecord, op: JsonRecord): unknown[] {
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

function removeTableLink(page: JsonRecord, op: JsonRecord): unknown[] {
  const { table, column, columns } = resolveTableColumn(page, op);
  if (!column.link) {
    return [];
  }
  delete column.link;
  if (!columns.some((col): boolean => Boolean(col.link))) {
    const remaining = ((table.props.actions ?? []) as JsonRecord[]).filter(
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

function setReportHeaderFilters(page: JsonRecord, op: JsonRecord): unknown[] {
  const header = componentById(page, op.headerId);
  if (header.type !== 'reportHeader' || (page.layout ?? 'report') !== 'report') {
    throw new EditFailure('REPORT_HEADER_REQUIRED', '/headerId');
  }
  const ids: string[] = op.filterIds;
  const idSet = new Set(ids);
  for (const section of page.sections as JsonRecord[]) {
    for (const other of section.components as JsonRecord[]) {
      if (other.type !== 'reportHeader' || other === header) {
        continue;
      }
      const remaining = ((other.props.filterIds ?? []) as string[]).filter((id): boolean => !idSet.has(id));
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

function validateOneDateBinding(
  source: JsonRecord | undefined,
  declaration: JsonRecord,
  binding: JsonRecord,
): JsonRecord {
  if (!source || source.source.type !== 'query') {
    throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/bindings');
  }
  const target: string = binding.target;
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
  } else if (declaration.type === 'timePoint' && !binding.window) {
    throw new EditFailure('DATE_WINDOW_REQUIRED', '/bindings');
  } else if (declaration.type === 'timeRange' && binding.window) {
    throw new EditFailure('DATE_RANGE_WINDOW_CONFLICT', '/bindings');
  }
  if (target === 'time' && binding.queryField) {
    throw new EditFailure('DATE_BINDING_INVALID', '/bindings');
  }
  const { dataSourceId: _ignored, ...rest } = binding;
  return clone(rest);
}

function writeTimeModeDateBindings(
  cases: Record<string, JsonRecord>,
  filterId: string,
  binding: JsonRecord | undefined,
): void {
  for (const leaf of Object.values(cases)) {
    if (binding) {
      leaf.filterBindings ??= {};
      leaf.filterBindings[filterId] = clone(binding);
    } else if (leaf.filterBindings) {
      delete leaf.filterBindings[filterId];
    }
  }
}

function stripBoundRawTimeFilters(rawFilter: JsonRecord, binding: JsonRecord): void {
  if (binding.target === 'time' && isPlainObject(rawFilter.time)) {
    delete rawFilter.time.start;
    delete rawFilter.time.end;
  }
  if (binding.target === 'timePoint' && Array.isArray(rawFilter.dims)) {
    rawFilter.dims = rawFilter.dims.filter(
      (dim: JsonRecord): boolean => dim.dim_name !== binding.queryField,
    );
  }
}

function writeDateBindingToSource(
  source: JsonRecord,
  filterId: string,
  binding: JsonRecord | undefined,
): void {
  const query = source.source.query;
  if ('timeModes' in query) {
    writeTimeModeDateBindings(
      query.timeModes.cases as Record<string, JsonRecord>,
      filterId,
      binding,
    );
    delete source.source.initial;
    return;
  }
  if (binding) {
    query.filterBindings ??= {};
    query.filterBindings[filterId] = binding;
    stripBoundRawTimeFilters(query.body?.dsl_list?.[0]?.filter ?? {}, binding);
    delete source.source.initial;
  } else if (query.filterBindings && filterId in query.filterBindings) {
    delete query.filterBindings[filterId];
    delete source.source.initial;
  }
  if (query.filterBindings && Object.keys(query.filterBindings).length === 0) {
    delete query.filterBindings;
  }
}

function applyDateBindings(
  page: JsonRecord,
  filterId: string,
  declaration: JsonRecord,
  bindings: JsonRecord[],
): void {
  const desired: Record<string, JsonRecord> = {};
  for (const binding of bindings) {
    const sourceId: string = binding.dataSourceId;
    if (sourceId in desired) {
      throw new EditFailure('DUPLICATE_FILTER_BINDING', '/bindings');
    }
    desired[sourceId] = validateOneDateBinding(page.dataSources?.[sourceId], declaration, binding);
  }
  for (const [sourceId, source] of Object.entries(
    (page.dataSources ?? {}) as Record<string, JsonRecord>,
  )) {
    if (source.source.type !== 'query') {
      continue;
    }
    writeDateBindingToSource(source, filterId, desired[sourceId]);
  }
}

function nodeConsumesParam(node: unknown, paramId: string): boolean {
  if (Array.isArray(node)) {
    return node.some((item): boolean => nodeConsumesParam(item, paramId));
  }
  if (!isPlainObject(node)) {
    return false;
  }
  if (
    node.param === paramId ||
    node.initialParam === paramId ||
    node.sectionGroupParam === paramId ||
    (node.source === 'param' && node.id === paramId) ||
    (isPlainObject(node.paramBindings) && paramId in node.paramBindings)
  ) {
    return true;
  }
  return Object.entries(node).some(
    ([key, value]): boolean => key !== 'params' && nodeConsumesParam(value, paramId),
  );
}

function pruneDateParam(page: JsonRecord, paramId: string | undefined): void {
  if (!paramId || nodeConsumesParam(page, paramId)) {
    return;
  }
  if (
    !isPlainObject(page.params) ||
    !isPlainObject(page.params.query) ||
    !('times' in page.params.query)
  ) {
    return;
  }
  const query = page.params.query;
  query.times = (query.times as JsonRecord[]).filter((item): boolean => item.id !== paramId);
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

function addDateFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  if ((page.filters ?? []).some((item: JsonRecord): boolean => item.id === op.filterId)) {
    throw new EditFailure('FILTER_ID_EXISTS', '/filterId');
  }
  const declaration: JsonRecord = { id: op.filterId, ...clone(op.declaration) };
  applyDateBindings(page, op.filterId, declaration, op.bindings);
  page.filters ??= [];
  page.filters.push(declaration);
  page.schemaVersion = versionPolicy.current;
  if (op.headerId) {
    const header = componentById(page, op.headerId);
    const ids: string[] = header.props.filterIds ?? [];
    setReportHeaderFilters(page, { headerId: op.headerId, filterIds: [...ids, op.filterId] });
  }
  return [];
}

function updateDateFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  const existing = (page.filters ?? []).find((item: JsonRecord): boolean => item.id === op.filterId);
  if (!existing || (existing.type !== 'timePoint' && existing.type !== 'timeRange')) {
    throw new EditFailure('DATE_FILTER_REQUIRED', '/filterId');
  }
  const oldParam: string | undefined = existing.initialParam;
  for (const key of Object.keys(existing)) {
    delete existing[key];
  }
  Object.assign(existing, { id: op.filterId, ...clone(op.declaration) });
  applyDateBindings(page, op.filterId, existing, op.bindings);
  pruneDateParam(page, oldParam);
  page.schemaVersion = versionPolicy.current;
  if (op.headerId) {
    const header = componentById(page, op.headerId);
    const mergedIds = [...new Set([...((header.props.filterIds ?? []) as string[]), op.filterId])];
    setReportHeaderFilters(page, { headerId: op.headerId, filterIds: mergedIds });
  }
  return [];
}

function removeDateFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  const existing = (page.filters ?? []).find((item: JsonRecord): boolean => item.id === op.filterId);
  if (!existing || (existing.type !== 'timePoint' && existing.type !== 'timeRange')) {
    throw new EditFailure('DATE_FILTER_REQUIRED', '/filterId');
  }
  applyDateBindings(page, op.filterId, existing, []);
  page.filters = (page.filters as JsonRecord[]).filter((item): boolean => item !== existing);
  for (const section of page.sections as JsonRecord[]) {
    for (const component of section.components as JsonRecord[]) {
      if (component.type !== 'reportHeader') {
        continue;
      }
      const ids = ((component.props.filterIds ?? []) as string[]).filter(
        (id): boolean => id !== op.filterId,
      );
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

function setIocHeader(page: JsonRecord, op: JsonRecord): unknown[] {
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

function setTimeProgram(page: JsonRecord, op: JsonRecord): unknown[] {
  const existing = (page.filters ?? []).find((item: JsonRecord): boolean => item.id === op.filterId);
  const declaration = clone(op.declaration);
  if (
    (declaration.type !== 'timePoint' && declaration.type !== 'timeRange') ||
    'id' in declaration
  ) {
    throw new EditFailure('DATE_FILTER_REQUIRED', '/declaration');
  }
  for (const sourceId of Object.keys(op.queries as Record<string, JsonRecord>)) {
    const source = page.dataSources?.[sourceId];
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
  for (const [sourceId, query] of Object.entries(op.queries as Record<string, JsonRecord>)) {
    const source = page.dataSources[sourceId].source;
    source.query = clone(query);
    delete source.initial;
  }
  page.schemaVersion = versionPolicy.current;
  return [];
}

function setUrlInputValidation(page: JsonRecord, op: JsonRecord): unknown[] {
  if (op.enabled) {
    page.strictURLInputs = true;
    page.schemaVersion = versionPolicy.current;
  } else {
    delete page.strictURLInputs;
  }
  return [];
}

function applyNumberRangeBindings(
  page: JsonRecord,
  filterId: string,
  bindings: JsonRecord[],
): void {
  const desired: Record<string, JsonRecord> = {};
  for (const binding of bindings) {
    const sourceId: string = binding.dataSourceId;
    const source = page.dataSources?.[sourceId];
    if (sourceId in desired) {
      throw new EditFailure('DUPLICATE_FILTER_BINDING', '/bindings');
    }
    if (!source || source.source.type !== 'query') {
      throw new EditFailure('FILTER_QUERY_SOURCE_REQUIRED', '/bindings');
    }
    const { dataSourceId: _ignored, ...rest } = binding;
    desired[sourceId] = { target: 'numberRange', ...clone(rest) };
  }
  for (const [sourceId, source] of Object.entries(
    (page.dataSources ?? {}) as Record<string, JsonRecord>,
  )) {
    if (source.source.type !== 'query') {
      continue;
    }
    const query = source.source.query;
    if (sourceId in desired) {
      query.filterBindings ??= {};
      query.filterBindings[filterId] = desired[sourceId];
    } else if (query.filterBindings && filterId in query.filterBindings) {
      delete query.filterBindings[filterId];
    } else {
      continue;
    }
    delete source.source.initial;
    if (query.filterBindings && Object.keys(query.filterBindings).length === 0) {
      delete query.filterBindings;
    }
  }
}

function addNumberRangeFilter(page: JsonRecord, op: JsonRecord): unknown[] {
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

function updateNumberRangeFilter(page: JsonRecord, op: JsonRecord): unknown[] {
  const declaration = (page.filters ?? []).find((item: JsonRecord): boolean => item.id === op.filterId);
  if (!declaration || declaration.type !== 'numberRange') {
    throw new EditFailure('NUMBER_RANGE_FILTER_REQUIRED', '/filterId');
  }
  for (const key of Object.keys(declaration)) {
    delete declaration[key];
  }
  Object.assign(declaration, { id: op.filterId, ...clone(op.declaration) });
  applyNumberRangeBindings(page, op.filterId, op.bindings);
  page.schemaVersion = versionPolicy.current;
  return [];
}

const INTERACTION_HANDLERS: Readonly<
  Record<string, (page: JsonRecord, op: JsonRecord) => unknown[]>
> = {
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

const ALL_PAGE_OPERATION_HANDLERS: Readonly<
  Record<string, (page: JsonRecord, op: JsonRecord) => unknown[]>
> = {
  ...COMPONENT_EDIT_HANDLERS,
  ...INTERACTION_HANDLERS,
};

export function applyPageOperation(
  document: JsonRecord,
  op: JsonRecord,
  summaryEnabled = false,
): { candidate: JsonRecord | null; issues: JsonRecord[]; adjustments: unknown[] } {
  try {
    const adjustments =
      op.type === 'add_ai_summary'
        ? addAiSummary(document, op, summaryEnabled)
        : ALL_PAGE_OPERATION_HANDLERS[op.type](document, op);
    return { candidate: document, issues: [], adjustments };
  } catch (error) {
    if (error instanceof EditFailure) {
      return { candidate: null, issues: [publicIssue(error)], adjustments: [] };
    }
    throw error;
  }
}
