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
  PageBuildingIssue,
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

export function componentById(page: JsonRecord, componentId: string): JsonRecord {
  const matches = walkSectionComponents(page).filter((comp): boolean => comp.id === componentId);
  if (matches.length !== 1) {
    throw new EditFailure('COMPONENT_NOT_FOUND', '/componentId');
  }
  return matches[0];
}

function patchObject(target: JsonRecord, changes: JsonRecord, allowed: ReadonlySet<string>): void {
  const keys = Object.keys(changes ?? {});
  if (keys.length === 0 || keys.some((key): boolean => !allowed.has(key))) {
    throw new EditFailure('PROPERTY_NOT_ALLOWED', '/properties');
  }
  Object.assign(target, clone(changes));
}

export function flattenTableColumns(nodes: JsonRecord[], out: JsonRecord[] = []): JsonRecord[] {
  for (const node of nodes) {
    if (node.kind === 'group') {
      flattenTableColumns(node.children, out);
    } else {
      out.push(node);
    }
  }
  return out;
}

function setTitle(page: JsonRecord, op: JsonRecord): unknown[] {
  componentById(page, op.componentId).props.title = op.title;
  return [];
}

function setComponentLayout(page: JsonRecord, op: JsonRecord): unknown[] {
  Object.assign(componentById(page, op.componentId).layout, clone(op.changes));
  return [];
}

function setProperties(page: JsonRecord, op: JsonRecord): unknown[] {
  const component = componentById(page, op.componentId);
  patchObject(component.props, op.properties, PROPERTY_WHITELIST[component.type] ?? new Set());
  if (
    (component.type === 'table' && 'toolbar' in op.properties) ||
    (component.type === 'tabContainer' && 'initialTabUrlParam' in op.properties)
  ) {
    page.schemaVersion = versionPolicy.current;
  }
  return [];
}

function setSeriesLabel(page: JsonRecord, op: JsonRecord): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type !== 'barChart' && component.type !== 'lineChart') {
    throw new EditFailure('OPERATION_NOT_SUPPORTED');
  }
  const series: JsonRecord[] = component.props.series;
  if (op.index >= series.length) {
    throw new EditFailure('SERIES_NOT_FOUND', '/index');
  }
  series[op.index].label = op.label;
  return [];
}

function setMetricRow(page: JsonRecord, op: JsonRecord): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type !== 'metricCard') {
    throw new EditFailure('OPERATION_NOT_SUPPORTED');
  }
  const rowsKey: string = op.rows ?? 'rows';
  const rows: JsonRecord[] = component.props[rowsKey] ?? [];
  if (op.index >= rows.length) {
    throw new EditFailure('ROW_NOT_FOUND', '/index');
  }
  patchObject(rows[op.index], op.properties, new Set(['label', 'context', 'unit']));
  return [];
}

function setTableColumn(page: JsonRecord, op: JsonRecord): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type !== 'table') {
    throw new EditFailure('OPERATION_NOT_SUPPORTED');
  }
  const targetSlot = op.slot ?? 'main';
  const matches = flattenTableColumns(component.props.columns).filter((col): boolean =>
    bindingKeys(col.field).some(([slot, field]): boolean => slot === targetSlot && field === op.fieldId),
  );
  if (matches.length !== 1) {
    throw new EditFailure('COLUMN_NOT_FOUND', '/fieldId');
  }
  patchObject(matches[0], op.properties, new Set(['title', 'width', 'fixed', 'align']));
  return [];
}

function moveComponent(page: JsonRecord, op: JsonRecord): unknown[] {
  const sections: JsonRecord[] = page.sections;
  const target = sections.find((sec): boolean => sec.id === op.sectionId);
  const source = sections.find((sec): boolean =>
    (sec.components as JsonRecord[]).some((comp): boolean => comp.id === op.componentId),
  );
  if (!target || !source) {
    throw new EditFailure('MOVE_TARGET_NOT_FOUND');
  }
  if (op.beforeId === op.componentId) {
    throw new EditFailure('MOVE_TARGET_INVALID', '/beforeId');
  }
  const srcIndex = (source.components as JsonRecord[]).findIndex(
    (comp): boolean => comp.id === op.componentId,
  );
  const [component] = (source.components as JsonRecord[]).splice(srcIndex, 1);
  if (op.beforeId === undefined) {
    target.components.push(component);
  } else {
    const beforeIndex = (target.components as JsonRecord[]).findIndex(
      (comp): boolean => comp.id === op.beforeId,
    );
    if (beforeIndex < 0) {
      throw new EditFailure('MOVE_TARGET_NOT_FOUND', '/beforeId');
    }
    target.components.splice(beforeIndex, 0, component);
  }
  return [];
}

function setPageLayout(page: JsonRecord, op: JsonRecord): unknown[] {
  const impacts = layoutTransitionImpacts(page, op.layout);
  page.layout = op.layout;
  return impacts;
}

function buildConvertedComponent(
  sourceId: string,
  source: JsonRecord,
  targetType: string,
): JsonRecord {
  if (source.compute) {
    throw new EditFailure('TYPE_CHANGE_COMPUTED_SOURCE_UNSUPPORTED');
  }
  const { fields: fieldMap, issues: fieldIssues } = resolvedFields(source.fields, '');
  if (fieldIssues.length > 0) {
    throw new EditFailure('COMPONENT_SHAPE_MISMATCH');
  }
  const raw = source.source;
  const evidence = raw.type === 'inline' ? raw : raw.initial;
  if (!evidence) {
    throw new EditFailure('TYPE_CHANGE_REQUIRES_ROW_EVIDENCE');
  }
  try {
    return buildDataComponent(
      {
        dataSourceId: sourceId,
        title: null,
        fields: fieldMap,
        intent: 'detail',
        pinnedComponent: targetType,
      },
      { rows: evidence.rows, totalCount: evidence.totalCount ?? null },
      0,
    );
  } catch (error) {
    if (error instanceof PageBuildingIssue) {
      throw new EditFailure('COMPONENT_SHAPE_MISMATCH', '/componentType');
    }
    throw error;
  }
}

function changeComponentType(page: JsonRecord, op: JsonRecord): unknown[] {
  const component = componentById(page, op.componentId);
  if (component.type === op.componentType) {
    return [];
  }
  if (!DATA_COMPONENTS.has(component.type)) {
    throw new EditFailure('TYPE_CHANGE_UNSUPPORTED', '/componentId', 'component_type_not_data');
  }
  const dataSlots = Object.keys(component.data ?? {});
  if (dataSlots.length !== 1 || dataSlots[0] !== 'main') {
    throw new EditFailure('TYPE_CHANGE_UNSUPPORTED', '/componentId', 'requires_single_main_slot');
  }
  const sourceId: string = component.data.main;
  const built = buildConvertedComponent(sourceId, page.dataSources[sourceId], op.componentType);
  const oldProps: JsonRecord = component.props;
  for (const name of Object.keys(oldProps)) {
    if (name in built.props || name === 'title' || name === 'actions') {
      built.props[name] = clone(oldProps[name]);
    }
  }
  const dropped = Object.keys(oldProps)
    .filter((name): boolean => !(name in built.props))
    .sort();
  component.type = built.type;
  component.props = built.props;
  if (built.type === 'metricCard' && 'variant' in built.props) {
    page.schemaVersion = versionPolicy.current;
  }
  return dropped.map((name): string => `props.${name}`);
}

function targetSectionForNewComponent(page: JsonRecord, op: JsonRecord): JsonRecord {
  const section = (page.sections as JsonRecord[]).find((sec): boolean => sec.id === op.sectionId);
  if (!section) {
    throw new EditFailure('SECTION_NOT_FOUND', '/sectionId');
  }
  if (walkSectionComponents(page).some((comp): boolean => comp.id === op.componentId)) {
    throw new EditFailure('COMPONENT_ID_EXISTS', '/componentId');
  }
  return section;
}

function newComponentNode(
  op: JsonRecord,
  kind: string,
  props: JsonRecord,
  sourceId?: string,
): JsonRecord {
  return {
    id: op.componentId,
    type: kind,
    layout: { span: op.span ?? 12 },
    ...(sourceId !== undefined ? { data: { main: sourceId } } : {}),
    props: { ...('title' in op ? { title: op.title } : {}), ...props },
  };
}

function resolveTrustedSource(
  page: JsonRecord,
  sourceId: string,
): { fields: Record<string, JsonRecord>; rows: JsonRecord[]; total: number } {
  const source = page.dataSources?.[sourceId];
  if (!source) {
    throw new EditFailure('DATA_SOURCE_NOT_FOUND', '/dataSourceId');
  }
  if (source.compute) {
    throw new EditFailure('COMPUTED_SOURCE_REQUIRES_MATERIALIZED_EVIDENCE', '/dataSourceId');
  }
  const { fields, issues } = resolvedFields(source.fields, '');
  if (issues.length > 0) {
    throw new EditFailure('SOURCE_FIELDS_INVALID', '/dataSourceId');
  }
  const raw = source.source;
  const evidence = raw.type === 'inline' ? raw : raw.initial;
  if (!evidence) {
    throw new EditFailure('SOURCE_ROW_EVIDENCE_REQUIRED', '/dataSourceId');
  }
  const rawRows: JsonRecord[] = evidence.rows;
  const rows =
    raw.type === 'query'
      ? rawRows.map((row): Record<string, unknown> =>
          Object.fromEntries(
            Object.entries(fields).map(([fid, field]): [string, unknown] => [fid, row[field.queryField ?? fid]]),
          ),
        )
      : rawRows;
  return { fields, rows, total: evidence.totalCount ?? rows.length };
}

function addText(page: JsonRecord, op: JsonRecord): unknown[] {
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

function addFieldText(page: JsonRecord, op: JsonRecord): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const { fields, rows, total } = resolveTrustedSource(page, op.dataSourceId);
  const field = fields[op.fieldId];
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
      return typeof rawName !== 'string' || !names.has(mapping[rawName] ?? rawName);
    })
  ) {
    throw new EditFailure('MAP_REGION_UNRESOLVED', '/nameField');
  }
  if (Object.values(mapping).some((mapped): boolean => !names.has(mapped))) {
    throw new EditFailure('MAP_REGION_UNRESOLVED', '/nameMap');
  }
  if (
    rows.some((row): boolean => typeof row[valueField] !== 'number' || !Number.isFinite(row[valueField]))
  ) {
    throw new EditFailure('MAP_NUMERIC_VALUES_REQUIRED', '/valueField');
  }
}

function addMapChart(page: JsonRecord, op: JsonRecord): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  if (section.container === 'plain' || section.container === 'card') {
    throw new EditFailure('MAP_SECTION_REQUIRES_CHART_HEIGHT', '/sectionId');
  }
  const { fields, rows } = resolveTrustedSource(page, op.dataSourceId);
  const nameField = fields[op.nameField];
  const valueField = fields[op.valueField];
  if (!nameField || nameField.type !== 'string' || nameField.role !== 'dimension') {
    throw new EditFailure('GEOGRAPHIC_NAME_FIELD_REQUIRED', '/nameField');
  }
  if (
    !valueField ||
    (valueField.type !== 'number' && valueField.type !== 'money') ||
    valueField.role !== 'measure'
  ) {
    throw new EditFailure('MAP_MEASURE_FIELD_REQUIRED', '/valueField');
  }
  const mapDef = MAP_REGIONS[op.map];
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
  page: JsonRecord,
  recipes: JsonRecord[],
  allowed: ReadonlySet<string>,
  occupied: Set<string>,
): JsonRecord[] {
  const children: JsonRecord[] = [];
  for (const recipe of recipes) {
    if (!allowed.has(recipe.componentType)) {
      throw new EditFailure('CONTAINER_CHILD_TYPE_UNSUPPORTED', '/children');
    }
    if (occupied.has(recipe.componentId)) {
      throw new EditFailure('COMPONENT_ID_EXISTS', '/children');
    }
    occupied.add(recipe.componentId);
    const { fields, rows, total } = resolveTrustedSource(page, recipe.dataSourceId);
    let child: JsonRecord;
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

function addCompositeCard(page: JsonRecord, op: JsonRecord): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const occupied = new Set(walkSectionComponents(page).map((c): string => c.id as string));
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

function addTabContainer(page: JsonRecord, op: JsonRecord): unknown[] {
  const section = targetSectionForNewComponent(page, op);
  const occupied = new Set(walkSectionComponents(page).map((c): string => c.id as string));
  occupied.add(op.componentId);
  const allowedTable = new Set(['table']);
  const tabs = (op.tabs as JsonRecord[]).map((tab): { id: unknown; label: unknown; components: JsonRecord[] } => ({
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

export function addAiSummary(page: JsonRecord, op: JsonRecord, summaryEnabled = false): unknown[] {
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
  const insertAt = (section.components as JsonRecord[]).findIndex(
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

function removeContentComponent(page: JsonRecord, op: JsonRecord): unknown[] {
  for (const section of page.sections as JsonRecord[]) {
    const comps: JsonRecord[] = section.components;
    const index = comps.findIndex((comp): boolean => comp.id === op.componentId);
    if (index < 0) {
      continue;
    }
    if (!REMOVABLE_TYPES.has(comps[index].type)) {
      throw new EditFailure('REMOVE_COMPONENT_TYPE_UNSUPPORTED');
    }
    if (index + 1 < comps.length && comps[index + 1].layout?.connectPrevious) {
      throw new EditFailure('COMPONENT_REFERENCED_BY_CONNECTION', '/componentId');
    }
    comps.splice(index, 1);
    return [];
  }
  throw new EditFailure('COMPONENT_NOT_FOUND', '/componentId');
}

function editPresentation(page: JsonRecord, op: JsonRecord): unknown[] {
  const { id: _id, dependsOn: _dep, ...operation } = op;
  const receipt = applyPresentationOperation(page, operation as PresentationOperation);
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

export const COMPONENT_EDIT_HANDLERS: Readonly<
  Record<string, (page: JsonRecord, op: JsonRecord) => unknown[]>
> = {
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
