import type { Component, DraftPage, Section, TableColumn } from './model';
import type { ChildRecipe, Edit, NewComponent, SummaryEdit } from './edit-types';
import {
  type ComponentConversionField,
  convertDataComponentProps,
  isConvertibleDataComponentType,
} from '../../../packages/page/src/edit/component-conversion';
import {
  applyPresentationOperation,
  type PresentationOperation,
} from '../../../packages/page/src/edit/presentation-operation';
import { versionPolicy } from '../../../packages/page/src/version';
import { buildDataComponent } from './component-building';
import { DATA_COMPONENTS, layoutTransitionImpacts } from './component-selection';
import { MAP_REGIONS } from './contracts';
import {
  bindingKeys,
  clone,
  EditFailure,
  isPlainObject,
  initialRows,
  ownValue,
  PageBuildingIssue,
  queryField,
  writeEntry,
  resolvedFields,
  walkSectionComponents,
  type JsonRecord,
} from './shared';

const PROPERTY_WHITELIST: Readonly<Record<string, ReadonlySet<string>>> = {
  reportHeader: new Set(['subtitle', 'badge', 'tags']),
  metricCard: new Set(['showTrendArrows']),
  barChart: new Set([
    'horizontal',
    'stacked',
    'rounded',
    'showSegmentLabels',
    'showStackTotalLabels',
  ]),
  lineChart: new Set(['smooth', 'areaGradient', 'showPointLabels', 'hideYAxis']),
  pieChart: new Set(['ring', 'labelLine']),
  table: new Set(['subtitle', 'fit', 'toolbar']),
  tabContainer: new Set(['defaultTab', 'initialTabUrlParam']),
};

export function componentById(page: DraftPage, componentId: string): Component {
  const matches = walkSectionComponents(page).filter((comp): boolean => comp.id === componentId);
  if (matches.length !== 1) {
    throw new EditFailure('COMPONENT_NOT_FOUND', '/componentId');
  }
  return matches[0];
}

const TABLE_TOOLBAR_SUBKEYS: ReadonlySet<string> = new Set(['search', 'export']);

function patchObject(
  target: JsonRecord,
  changes: JsonRecord,
  allowed: ReadonlySet<string>,
  nonNullable: ReadonlySet<string> = new Set(),
): void {
  const keys = Object.keys(changes ?? {});
  if (keys.length === 0 || keys.some((key): boolean => !allowed.has(key))) {
    throw new EditFailure('PROPERTY_NOT_ALLOWED', '/properties');
  }
  for (const key of keys) {
    const val = changes[key];
    if (val === null) {
      if (nonNullable.has(key)) {
        throw new EditFailure('PROPERTY_NOT_ALLOWED', `/properties/${key}`);
      }
      delete target[key];
    } else {
      writeEntry<unknown>(target, key, clone(val));
    }
  }
}

function applyTableToolbarPatch(props: JsonRecord, toolbarPatch: unknown): void {
  if (toolbarPatch === null) {
    delete props.toolbar;
    return;
  }
  if (!isPlainObject(toolbarPatch)) {
    throw new EditFailure('PROPERTY_NOT_ALLOWED', '/properties/toolbar');
  }
  const subKeys = Object.keys(toolbarPatch);
  if (subKeys.length === 0 || subKeys.some((key): boolean => !TABLE_TOOLBAR_SUBKEYS.has(key))) {
    throw new EditFailure('PROPERTY_NOT_ALLOWED', '/properties/toolbar');
  }
  const nextToolbar: JsonRecord = isPlainObject(props.toolbar) ? clone(props.toolbar) : {};
  for (const subKey of subKeys) {
    const subVal = toolbarPatch[subKey];
    if (subVal === null) {
      delete nextToolbar[subKey];
    } else {
      writeEntry<unknown>(nextToolbar, subKey, clone(subVal));
    }
  }
  if (Object.keys(nextToolbar).length === 0) {
    delete props.toolbar;
  } else {
    props.toolbar = nextToolbar;
  }
}

export function flattenTableColumns(
  nodes: TableColumn[] = [],
  out: TableColumn[] = [],
): TableColumn[] {
  for (const node of nodes) {
    if (node.kind === 'group') {
      flattenTableColumns(node.children, out);
    } else {
      out.push(node);
    }
  }
  return out;
}

function setTitle(page: DraftPage, op: Edit<'set_title'>): unknown[] {
  componentById(page, op.componentId).props.title = op.title;
  return [];
}

function setComponentLayout(page: DraftPage, op: Edit<'set_component_layout'>): unknown[] {
  Object.assign(componentById(page, op.componentId).layout, clone(op.changes));
  return [];
}

function requiresCurrentSchemaVersion(componentType: string, props: JsonRecord, properties: JsonRecord): boolean {
  if (componentType === 'table' && 'toolbar' in properties && props.toolbar !== undefined) {
    return true;
  }
  return (
    componentType === 'tabContainer' &&
    'initialTabUrlParam' in properties &&
    props.initialTabUrlParam !== undefined
  );
}

function setProperties(page: DraftPage, op: Edit<'set_properties'>): unknown[] {
  const component = componentById(page, op.componentId);
  const allowed = PROPERTY_WHITELIST[component.type] ?? new Set();
  const keys = Object.keys(op.properties ?? {});
  if (keys.length === 0 || keys.some((key): boolean => !allowed.has(key))) {
    throw new EditFailure('PROPERTY_NOT_ALLOWED', '/properties');
  }
  const rest: JsonRecord = {};
  for (const key of keys) {
    if (component.type === 'table' && key === 'toolbar') {
      applyTableToolbarPatch(component.props, op.properties.toolbar);
    } else {
      writeEntry(rest, key, op.properties[key]);
    }
  }
  if (Object.keys(rest).length > 0) {
    patchObject(component.props, rest, allowed);
  }
  if (requiresCurrentSchemaVersion(component.type, component.props, op.properties)) {
    page.schemaVersion = versionPolicy.current;
  }
  return [];
}

function setSeriesLabel(page: DraftPage, op: Edit<'set_series_label'>): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type !== 'barChart' && component.type !== 'lineChart') {
    throw new EditFailure('OPERATION_NOT_SUPPORTED');
  }
  const series: JsonRecord[] = component.props.series ?? [];
  if (op.index >= series.length) {
    throw new EditFailure('SERIES_NOT_FOUND', '/index');
  }
  series[op.index].label = op.label;
  return [];
}

function setMetricRow(page: DraftPage, op: Edit<'set_metric_row'>): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type !== 'metricCard') {
    throw new EditFailure('OPERATION_NOT_SUPPORTED');
  }
  const rowsKey = op.rows ?? 'rows';
  const rows: JsonRecord[] = component.props[rowsKey] ?? [];
  if (op.index >= rows.length) {
    throw new EditFailure('ROW_NOT_FOUND', '/index');
  }
  patchObject(
    rows[op.index],
    op.properties,
    new Set(['label', 'context', 'unit']),
    new Set(['label']),
  );
  return [];
}

function setTableColumn(page: DraftPage, op: Edit<'set_table_column'>): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type !== 'table') {
    throw new EditFailure('OPERATION_NOT_SUPPORTED');
  }
  const targetSlot = op.slot ?? 'main';
  const matches = flattenTableColumns(component.props.columns).filter((col): boolean =>
    bindingKeys(col.field).some(
      ([slot, field]): boolean => slot === targetSlot && field === op.fieldId,
    ),
  );
  if (matches.length !== 1) {
    throw new EditFailure('COLUMN_NOT_FOUND', '/fieldId');
  }
  patchObject(matches[0], op.properties, new Set(['title', 'width', 'fixed', 'align']));
  return [];
}

function moveComponent(page: DraftPage, op: Edit<'move_component'>): unknown[] {
  const sections: Section[] = page.sections;
  const target = sections.find((sec): boolean => sec.id === op.sectionId);
  const source = sections.find((sec): boolean =>
    sec.components.some((comp): boolean => comp.id === op.componentId),
  );
  if (!target || !source) {
    throw new EditFailure('MOVE_TARGET_NOT_FOUND');
  }
  if (op.beforeId === op.componentId) {
    throw new EditFailure('MOVE_TARGET_INVALID', '/beforeId');
  }
  const srcIndex = source.components.findIndex((comp): boolean => comp.id === op.componentId);
  const [component] = source.components.splice(srcIndex, 1);
  if (op.beforeId === undefined) {
    target.components.push(component);
  } else {
    const beforeIndex = target.components.findIndex((comp): boolean => comp.id === op.beforeId);
    if (beforeIndex < 0) {
      throw new EditFailure('MOVE_TARGET_NOT_FOUND', '/beforeId');
    }
    target.components.splice(beforeIndex, 0, component);
  }
  return [];
}

function setPageLayout(page: DraftPage, op: Edit<'set_page_layout'>): unknown[] {
  const impacts = layoutTransitionImpacts(page, op.layout);
  page.layout = op.layout;
  return impacts;
}

function resolvePieValueFieldId(rawBinding: unknown): string | undefined {
  if (typeof rawBinding === 'string') {
    return rawBinding;
  }
  if (isPlainObject(rawBinding) && typeof rawBinding.field === 'string') {
    return rawBinding.field;
  }
  return undefined;
}

function pieHasNegativeBoundValues(
  props: JsonRecord,
  fields: Record<string, JsonRecord>,
  rawType: string,
  rows: readonly JsonRecord[],
): boolean {
  const fieldId = resolvePieValueFieldId(props.valueField);
  if (fieldId === undefined || !Object.hasOwn(fields, fieldId)) {
    return false;
  }
  const key = rawType === 'query' ? queryField(fields[fieldId], fieldId) : fieldId;
  return rows.some((row): boolean => {
    const val = ownValue(row, key);
    return typeof val === 'number' && val < 0;
  });
}

function resolveConvertibleSourceContext(
  page: DraftPage,
  component: Component,
): {
  fieldMap: Record<string, JsonRecord>;
  rawType: string;
  rows: readonly JsonRecord[];
  rowCount: number;
} {
  const dataSlots = Object.keys(component.data ?? {});
  const sourceId = component.data?.main;
  if (dataSlots.length !== 1 || dataSlots[0] !== 'main' || sourceId === undefined) {
    throw new EditFailure('TYPE_CHANGE_UNSUPPORTED', '/componentId', 'requires_single_main_slot');
  }
  const source = ownValue(page.dataSources, sourceId);
  if (!source) {
    throw new EditFailure('DATA_SOURCE_NOT_FOUND', '/componentId');
  }
  if (source.compute !== undefined) {
    throw new EditFailure('TYPE_CHANGE_COMPUTED_SOURCE_UNSUPPORTED');
  }
  const { fields: fieldMap, issues: fieldIssues } = resolvedFields(source.fields, '');
  if (fieldIssues.length > 0) {
    throw new EditFailure('COMPONENT_SHAPE_MISMATCH');
  }
  const evidence = initialRows(source.source);
  if (!evidence) {
    throw new EditFailure('TYPE_CHANGE_REQUIRES_ROW_EVIDENCE');
  }
  return {
    fieldMap,
    rawType: source.source.type,
    rows: evidence.rows,
    rowCount: evidence.totalCount ?? evidence.rows.length,
  };
}

function changeComponentType(page: DraftPage, op: Edit<'change_component_type'>): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type === op.componentType) {
    return [];
  }
  if (!DATA_COMPONENTS.has(component.type) || !isConvertibleDataComponentType(op.componentType)) {
    throw new EditFailure('TYPE_CHANGE_UNSUPPORTED', '/componentId', 'component_type_not_data');
  }
  const { fieldMap, rawType, rows, rowCount } = resolveConvertibleSourceContext(page, component);
  const converted = convertDataComponentProps({
    fromType: component.type,
    fromProps: component.props,
    toType: op.componentType,
    fields: fieldMap as unknown as Record<string, ComponentConversionField>,
    rowCount,
  });
  const invalidPie =
    converted.ok &&
    converted.type === 'pieChart' &&
    pieHasNegativeBoundValues(converted.props, fieldMap, rawType, rows);
  if (!converted.ok || invalidPie) {
    throw new EditFailure('COMPONENT_SHAPE_MISMATCH', '/componentType');
  }
  component.type = converted.type;
  component.props = converted.props;
  if (converted.type === 'metricCard' && 'variant' in converted.props) {
    page.schemaVersion = versionPolicy.current;
  }
  return converted.droppedProps;
}

function targetSectionForNewComponent(page: DraftPage, op: NewComponent): Section {
  const section = page.sections.find((sec): boolean => sec.id === op.sectionId);
  if (!section) {
    throw new EditFailure('SECTION_NOT_FOUND', '/sectionId');
  }
  if (walkSectionComponents(page).some((comp): boolean => comp.id === op.componentId)) {
    throw new EditFailure('COMPONENT_ID_EXISTS', '/componentId');
  }
  return section;
}

function newComponentNode(
  op: NewComponent,
  kind: string,
  props: JsonRecord,
  sourceId?: string,
): Component {
  return {
    id: op.componentId,
    type: kind,
    layout: { span: op.span ?? 12 },
    ...(sourceId !== undefined ? { data: { main: sourceId } } : {}),
    props: { ...('title' in op ? { title: op.title } : {}), ...props },
  };
}

function resolveTrustedSource(
  page: DraftPage,
  sourceId: string,
): { fields: Record<string, JsonRecord>; rows: JsonRecord[]; total: number } {
  const source = ownValue(page.dataSources, sourceId);
  if (!source) {
    throw new EditFailure('DATA_SOURCE_NOT_FOUND', '/dataSourceId');
  }
  if (source.compute !== undefined) {
    throw new EditFailure('COMPUTED_SOURCE_REQUIRES_MATERIALIZED_EVIDENCE', '/dataSourceId');
  }
  const { fields, issues } = resolvedFields(source.fields, '');
  if (issues.length > 0) {
    throw new EditFailure('SOURCE_FIELDS_INVALID', '/dataSourceId');
  }
  const raw = source.source;
  const evidence = initialRows(raw);
  if (!evidence) {
    throw new EditFailure('SOURCE_ROW_EVIDENCE_REQUIRED', '/dataSourceId');
  }
  const rawRows: JsonRecord[] = evidence.rows;
  const rows =
    raw.type === 'query'
      ? rawRows.map(
          (row): Record<string, unknown> =>
            Object.fromEntries(
              Object.entries(fields).map(([fid, field]): [string, unknown] => [
                fid,
                ownValue(row, queryField(field, fid)),
              ]),
            ),
        )
      : rawRows;
  return { fields, rows, total: evidence.totalCount ?? rows.length };
}

function addText(page: DraftPage, op: Edit<'add_text'>): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const props: JsonRecord = { body: op.body };
  if ('variant' in op) {
    props.variant = op.variant;
  }
  if ('bodyFormat' in op) {
    props.bodyFormat = op.bodyFormat;
  }
  section.components.push(newComponentNode(op, 'text', props));
  return [];
}

function addFieldText(page: DraftPage, op: Edit<'add_field_text'>): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const { fields, rows, total } = resolveTrustedSource(page, op.dataSourceId);
  const field = ownValue(fields, op.fieldId);
  if (!field || (field.type !== 'string' && field.type !== 'semanticHtml')) {
    throw new EditFailure('LONG_TEXT_FIELD_REQUIRED', '/fieldId');
  }
  if (total !== 1 || rows.length !== 1) {
    throw new EditFailure('FIELD_TEXT_REQUIRES_SINGLE_ROW', '/dataSourceId');
  }
  const val = rows[0][op.fieldId];
  if (typeof val !== 'string' || !val.trim()) {
    throw new EditFailure('LONG_TEXT_VALUE_REQUIRED', '/fieldId');
  }
  const props: JsonRecord = {
    field: op.fieldId,
    ...('variant' in op ? { variant: op.variant } : {}),
  };
  section.components.push(newComponentNode(op, 'fieldText', props, op.dataSourceId));
  return [];
}

function verifyMapRows(
  rows: JsonRecord[],
  nameField: string,
  valueField: string,
  names: ReadonlySet<string>,
  mapping: Record<string, string>,
): void {
  if (
    rows.length === 0 ||
    rows.some((row): boolean => {
      const rawName = row[nameField];
      return typeof rawName !== 'string' || !names.has(ownValue(mapping, rawName) ?? rawName);
    })
  ) {
    throw new EditFailure('MAP_REGION_UNRESOLVED', '/nameField');
  }
  if (Object.values(mapping).some((mapped): boolean => !names.has(mapped))) {
    throw new EditFailure('MAP_REGION_UNRESOLVED', '/nameMap');
  }
  if (
    rows.some(
      (row): boolean => typeof row[valueField] !== 'number' || !Number.isFinite(row[valueField]),
    )
  ) {
    throw new EditFailure('MAP_NUMERIC_VALUES_REQUIRED', '/valueField');
  }
}

function isNumericMeasureField(field: JsonRecord): boolean {
  return (field.type === 'number' || field.type === 'money') && field.role === 'measure';
}

function addMapChart(page: DraftPage, op: Edit<'add_map_chart'>): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  if (section.container === 'plain' || section.container === 'card') {
    throw new EditFailure('MAP_SECTION_REQUIRES_CHART_HEIGHT', '/sectionId');
  }
  const { fields, rows } = resolveTrustedSource(page, op.dataSourceId);
  const nameField = ownValue(fields, op.nameField);
  const valueField = ownValue(fields, op.valueField);
  if (!nameField || nameField.type !== 'string' || nameField.role !== 'dimension') {
    throw new EditFailure('GEOGRAPHIC_NAME_FIELD_REQUIRED', '/nameField');
  }
  if (!valueField || !isNumericMeasureField(valueField)) {
    throw new EditFailure('MAP_MEASURE_FIELD_REQUIRED', '/valueField');
  }
  const mapDef = ownValue(MAP_REGIONS, op.map);
  if (!mapDef) {
    throw new EditFailure('MAP_REGIONS_CONTRACT_UNAVAILABLE');
  }
  verifyMapRows(rows, op.nameField, op.valueField, new Set(mapDef.regions), op.nameMap ?? {});
  const props: JsonRecord = {};
  for (const key of ['nameField', 'valueField', 'map', 'nameMap'] as const) {
    if (key in op) {
      props[key] = clone(op[key]);
    }
  }
  section.components.push(newComponentNode(op, 'mapChart', props, op.dataSourceId));
  return [];
}

const COMPOSITE_CHILD_TYPES: ReadonlySet<string> = new Set([
  'metricCard',
  'pieChart',
  'gauge',
  'keyValuePanel',
  'categoryBreakdown',
]);

function buildContainerChildren(
  page: DraftPage,
  recipes: ChildRecipe[],
  allowed: ReadonlySet<string>,
  occupied: Set<string>,
): Component[] {
  const children: Component[] = [];
  for (const recipe of recipes) {
    if (!allowed.has(recipe.componentType)) {
      throw new EditFailure('CONTAINER_CHILD_TYPE_UNSUPPORTED', '/children');
    }
    if (occupied.has(recipe.componentId)) {
      throw new EditFailure('COMPONENT_ID_EXISTS', '/children');
    }
    occupied.add(recipe.componentId);
    const { fields, rows, total } = resolveTrustedSource(page, recipe.dataSourceId);
    let child: Component;
    try {
      child = buildDataComponent(
        {
          dataSourceId: recipe.dataSourceId,
          title: null,
          fields,
          intent: 'detail',
          pinnedComponent: recipe.componentType,
        },
        { rows, totalCount: total },
        0,
      );
    } catch (error) {
      if (error instanceof PageBuildingIssue) {
        throw new EditFailure('CONTAINER_CHILD_SHAPE_MISMATCH', '/children');
      }
      throw error;
    }
    child.id = recipe.componentId;
    child.layout = { span: recipe.span ?? 12 };
    if ('title' in recipe) {
      child.props.title = recipe.title;
    }
    if (child.type === 'metricCard' && 'variant' in child.props) {
      page.schemaVersion = versionPolicy.current;
    }
    children.push(child);
  }
  return children;
}

function addCompositeCard(page: DraftPage, op: Edit<'add_composite_card'>): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const occupied = new Set(walkSectionComponents(page).map((c): string => c.id));
  occupied.add(op.componentId);
  const children = buildContainerChildren(page, op.children, COMPOSITE_CHILD_TYPES, occupied);
  const props: JsonRecord = { components: children };
  for (const key of ['variant', 'titleIcon', 'dividers'] as const) {
    if (key in op) {
      props[key] = op[key];
    }
  }
  section.components.push(newComponentNode(op, 'compositeCard', props));
  return [];
}

function addTabContainer(page: DraftPage, op: Edit<'add_tab_container'>): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const occupied = new Set(walkSectionComponents(page).map((c): string => c.id));
  occupied.add(op.componentId);
  const allowedTable = new Set(['table']);
  const tabs = op.tabs.map((tab): { id: unknown; label: unknown; components: Component[] } => ({
    id: tab.id,
    label: tab.label,
    components: buildContainerChildren(page, tab.children, allowedTable, occupied),
  }));
  const props: JsonRecord = { tabs };
  for (const key of ['variant', 'defaultTab', 'initialTabUrlParam'] as const) {
    if (key in op) {
      props[key] = op[key];
    }
  }
  if ('initialTabUrlParam' in op) {
    page.schemaVersion = versionPolicy.current;
  }
  section.components.push(newComponentNode(op, 'tabContainer', props));
  return [];
}

export function addAiSummary(page: DraftPage, op: SummaryEdit, summaryEnabled = false): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  if (op.generation !== 'runtime_sse') {
    throw new EditFailure('EXPLICIT_RUNTIME_STREAMING_REQUIRED', '/generation');
  }
  if (!summaryEnabled) {
    throw new EditFailure('RUNTIME_SUMMARY_CONFIG_REQUIRED');
  }
  const props: JsonRecord = {
    promptTemplate: op.promptTemplate,
    relatedData: clone(op.relatedData),
  };
  if ('variant' in op) {
    props.variant = op.variant;
  }
  const node = newComponentNode(op, 'aiSummary', props);
  const insertAt = section.components.findIndex(
    (comp): boolean => comp.type !== 'reportHeader' && comp.type !== 'aiSummary',
  );
  if (insertAt < 0) {
    section.components.push(node);
  } else {
    section.components.splice(insertAt, 0, node);
  }
  return [];
}

const REMOVABLE_TYPES: ReadonlySet<string> = new Set([
  'text',
  'fieldText',
  'mapChart',
  'tabContainer',
  'compositeCard',
  'aiSummary',
]);

function removeContentComponent(page: DraftPage, op: Edit<'remove_component'>): unknown[] {
  for (const section of page.sections) {
    const comps: Component[] = section.components;
    const index = comps.findIndex((comp): boolean => comp.id === op.componentId);
    if (index < 0) {
      continue;
    }
    if (!REMOVABLE_TYPES.has(comps[index].type)) {
      throw new EditFailure('REMOVE_COMPONENT_TYPE_UNSUPPORTED');
    }
    if (index + 1 < comps.length && comps[index + 1].layout?.connectPrevious === true) {
      throw new EditFailure('COMPONENT_REFERENCED_BY_CONNECTION', '/componentId');
    }
    comps.splice(index, 1);
    return [];
  }
  throw new EditFailure('COMPONENT_NOT_FOUND', '/componentId');
}

function editPresentation(
  page: DraftPage,
  op: PresentationOperation & { id?: string; dependsOn?: string[] },
): unknown[] {
  const { id: _id, dependsOn: _dep, ...operation } = op;
  const receipt = applyPresentationOperation(page, operation);
  if (!receipt.ok || !isPlainObject(receipt.document)) {
    const first = receipt.errors[0];
    throw new EditFailure(first?.type ?? 'PRESENTATION_EDIT_INVALID', first?.path ?? '/operation');
  }
  for (const key of Object.keys(page)) {
    delete page[key];
  }
  Object.assign(page, receipt.document);
  return [];
}

export const COMPONENT_EDIT_HANDLERS = {
  set_title: setTitle,
  set_component_layout: setComponentLayout,
  set_properties: setProperties,
  set_series_label: setSeriesLabel,
  set_metric_row: setMetricRow,
  set_table_column: setTableColumn,
  move_component: moveComponent,
  set_page_layout: setPageLayout,
  change_component_type: changeComponentType,
  add_text: addText,
  add_field_text: addFieldText,
  add_map_chart: addMapChart,
  add_composite_card: addCompositeCard,
  add_tab_container: addTabContainer,
  remove_component: removeContentComponent,
  set_presentation_condition: editPresentation,
  add_button: editPresentation,
  set_text_parts: editPresentation,
};
