/**
 * Shared types, JSON helpers, and single-pass cross-node index for page linting.
 */
import type { QueryDataSourceFieldDefinition } from '../fields/field';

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

export type JsonObject = Record<string, unknown>;

export interface IndexedComponent {
  path: string;
  component: JsonObject;
  type: string;
  props: JsonObject;
  data: JsonObject;
}

export interface IndexedTable {
  path: string;
  component: JsonObject;
}

export interface PageLintIndex {
  document: JsonObject;
  dataSources: JsonObject;
  filterMap: Map<string, JsonObject>;
  sectionPaths: Map<string, string>;
  sectionIds: Set<string>;
  components: IndexedComponent[];
  componentPaths: Map<string, string>;
  tables: IndexedTable[];
  queryConsumedFilters: ReadonlySet<string>;
  consumedFilters: ReadonlySet<string>;
  hasIocRegion: boolean;
}

const STRING_FILTER_REF_KEYS = ['filter', 'hierarchyFilter', 'dependsOn', 'writeFilter'] as const;

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function bindingFieldName(binding: unknown): string | undefined {
  if (typeof binding === 'string') return binding;
  if (isRecord(binding) && typeof binding.field === 'string') return binding.field;
  return undefined;
}

export function getDataSourceFields(dataSources: JsonObject, sourceId: string | undefined): JsonObject {
  if (!sourceId || !isRecord(dataSources[sourceId])) return {};
  const ds = dataSources[sourceId] as JsonObject;
  return isRecord(ds.fields) ? ds.fields : {};
}

export function hasRowReshapingCompute(ds: JsonObject): boolean {
  if (!Array.isArray(ds.compute)) return false;
  return ds.compute.some(
    (op) =>
      isRecord(op) &&
      (op.op === 'distinct' ||
        op.op === 'pivot' ||
        op.op === 'unionKeys' ||
        op.op === 'groupSubtotal' ||
        op.op === 'grandTotal'),
  );
}

export function rawRowsForAxisLint(ds: JsonObject): { rows: unknown[]; isQuery: boolean } | undefined {
  if (!isRecord(ds.source)) return undefined;
  if (ds.source.type === 'inline' && Array.isArray(ds.source.rows)) {
    return { rows: ds.source.rows, isQuery: false };
  }
  if (ds.source.type === 'query' && isRecord(ds.source.initial) && Array.isArray(ds.source.initial.rows)) {
    return { rows: ds.source.initial.rows, isQuery: true };
  }
  return undefined;
}

function expandFlatFields(rawFields: JsonObject): Record<string, QueryDataSourceFieldDefinition> {
  const out: Record<string, QueryDataSourceFieldDefinition> = {};
  for (const [id, def] of Object.entries(rawFields)) {
    if (isRecord(def) && typeof def.type === 'string' && typeof def.role === 'string') {
      out[id] = def as unknown as QueryDataSourceFieldDefinition;
    }
  }
  return out;
}

function expandGroupedFields(rawFields: JsonObject): Record<string, QueryDataSourceFieldDefinition> {
  const expanded: Record<string, QueryDataSourceFieldDefinition> = {};
  for (const [groupKey, role] of [
    ['dimensions', 'dimension'],
    ['measures', 'measure'],
  ] as const) {
    const group = rawFields[groupKey];
    if (!isRecord(group)) continue;
    for (const [id, def] of Object.entries(group)) {
      if (!isRecord(def) || typeof def.type !== 'string') continue;
      const resolvedRole = def.type === 'money' ? 'measure' : role;
      expanded[id] = { ...def, role: resolvedRole } as unknown as QueryDataSourceFieldDefinition;
    }
  }
  return expanded;
}

export function expandQueryFieldsForLint(rawFields: unknown): Record<string, QueryDataSourceFieldDefinition> {
  if (!isRecord(rawFields)) return {};
  const isGrouped = Object.hasOwn(rawFields, 'dimensions') || Object.hasOwn(rawFields, 'measures');
  return isGrouped ? expandGroupedFields(rawFields) : expandFlatFields(rawFields);
}

function collectTables(node: unknown, path: string, out: IndexedTable[]): void {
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

function collectComponents(node: unknown, path: string, out: IndexedComponent[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) collectComponents(node[i], `${path}/${i}`, out);
    return;
  }
  const obj = node as JsonObject;
  const type = asString(obj.type);
  const props = isRecord(obj.props) ? obj.props : {};
  const data = isRecord(obj.data) ? obj.data : {};
  if (type && ('props' in obj || 'layout' in obj)) {
    out.push({ path, component: obj, type, props, data });
  }
  if (Array.isArray(obj.components)) collectComponents(obj.components, `${path}/components`, out);
  if (Array.isArray(props.components)) collectComponents(props.components, `${path}/props/components`, out);
  if (Array.isArray(props.tabs)) collectComponents(props.tabs, `${path}/props/tabs`, out);
}

function indexFilters(document: JsonObject): Map<string, JsonObject> {
  const map = new Map<string, JsonObject>();
  if (!Array.isArray(document.filters)) return map;
  for (const item of document.filters) {
    if (isRecord(item) && typeof item.id === 'string') map.set(item.id, item);
  }
  return map;
}

function indexSectionPaths(document: JsonObject): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(document.sections)) return map;
  for (let i = 0; i < document.sections.length; i++) {
    const sec = document.sections[i];
    if (isRecord(sec) && typeof sec.id === 'string') map.set(sec.id, `/sections/${i}`);
  }
  return map;
}

function indexComponentPaths(allComponents: IndexedComponent[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of allComponents) {
    const id = asString(entry.component.id);
    if (id && !map.has(id)) map.set(id, entry.path);
  }
  return map;
}

function addStringItems(items: unknown, out: Set<string>): void {
  if (!Array.isArray(items)) return;
  for (const id of items) {
    if (typeof id === 'string') out.add(id);
  }
}

function collectObjectFilterRefs(obj: JsonObject, out: Set<string>): void {
  for (const key of STRING_FILTER_REF_KEYS) {
    if (typeof obj[key] === 'string') out.add(obj[key] as string);
  }
  if (obj.source === 'filter' && typeof obj.id === 'string') out.add(obj.id);
  addStringItems(obj.overridesFilters, out);
  if (isRecord(obj.candidateContext)) addStringItems(obj.candidateContext.filterIds, out);
}

function walkFilterRefs(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkFilterRefs(item, out);
    return;
  }
  const obj = node as JsonObject;
  collectObjectFilterRefs(obj, out);
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'filterIds' || key === 'filterRows') continue;
    walkFilterRefs(value, out);
  }
}

function collectQueryFilterBindings(query: JsonObject, out: Set<string>): void {
  if (isRecord(query.filterBindings)) {
    for (const id of Object.keys(query.filterBindings)) out.add(id);
  }
  if (isRecord(query.modes)) walkFilterRefs(query.modes, out);
  for (const modeKey of ['queryModes', 'timeModes'] as const) {
    const modeObj = query[modeKey];
    if (!isRecord(modeObj)) continue;
    if (typeof modeObj.filterId === 'string') out.add(modeObj.filterId);
    if (!isRecord(modeObj.cases)) continue;
    for (const caseDef of Object.values(modeObj.cases)) {
      if (isRecord(caseDef) && isRecord(caseDef.filterBindings)) {
        for (const id of Object.keys(caseDef.filterBindings)) out.add(id);
      }
    }
  }
}

function collectQueryConsumedFilterIds(dataSources: JsonObject): Set<string> {
  const consumed = new Set<string>();
  for (const ds of Object.values(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source)) continue;
    const query = isRecord(ds.source.query) ? ds.source.query : undefined;
    if (query) collectQueryFilterBindings(query, consumed);
  }
  return consumed;
}

function collectConsumedFilterIds(document: JsonObject, queryConsumed: ReadonlySet<string>): Set<string> {
  const consumed = new Set<string>(queryConsumed);
  walkFilterRefs(document.sections, consumed);
  walkFilterRefs(document.detailViews, consumed);
  walkFilterRefs(document.sectionGroups, consumed);
  walkFilterRefs(document.filters, consumed);
  return consumed;
}

function hasIocRegionHeaderControl(
  filterMap: Map<string, JsonObject>,
  allComponents: IndexedComponent[],
): boolean {
  const regionFilter = filterMap.get('region');
  if (isRecord(regionFilter) && Array.isArray(regionFilter.hierarchy) && regionFilter.hierarchy.length >= 2) {
    return true;
  }
  return allComponents.some(
    (entry) =>
      entry.type === 'iocHeader' &&
      Array.isArray(entry.props.components) &&
      entry.props.components.some((ctrl) => isRecord(ctrl) && ctrl.type === 'regionFilter'),
  );
}

export function createPageLintIndex(document: JsonObject): PageLintIndex {
  const dataSources = isRecord(document.dataSources) ? document.dataSources : {};
  const filterMap = indexFilters(document);
  const sectionPaths = indexSectionPaths(document);
  const sectionIds = new Set(sectionPaths.keys());
  const components: IndexedComponent[] = [];
  collectComponents(document.sections, '/sections', components);
  const tables: IndexedTable[] = [];
  collectTables(document.sections, '/sections', tables);
  const componentPaths = indexComponentPaths(components);
  const queryConsumedFilters = collectQueryConsumedFilterIds(dataSources);
  const consumedFilters = collectConsumedFilterIds(document, queryConsumedFilters);
  const hasIocRegion = hasIocRegionHeaderControl(filterMap, components);

  return {
    document,
    dataSources,
    filterMap,
    sectionPaths,
    sectionIds,
    components,
    componentPaths,
    tables,
    queryConsumedFilters,
    consumedFilters,
    hasIocRegion,
  };
}
