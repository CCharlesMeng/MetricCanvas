/**
 * Shared types, JSON helpers, and single-pass cross-node index for page linting.
 */
import { walkDocumentComponents } from '../components/component-walk';
import { fieldSelectionIds } from '../fields/field-selection';
import { expandIocHeaderRegion } from '../ioc/ioc-header-normalization';

export type TableLintSeverity = 'warning' | 'precondition' | 'advisory';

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
  /** Optional non-blocking ordering/style suggestions; omitted when empty to preserve strict report shape. */
  advisories?: TableLintFinding[];
}

export type JsonObject = Record<string, unknown>;

export interface IndexedComponent {
  detailViewPath?: string;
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
  visibilityFilters: ReadonlyMap<string, JsonObject>;
  sectionPaths: Map<string, string>;
  sectionIds: Set<string>;
  components: IndexedComponent[];
  mainComponents: IndexedComponent[];
  componentPaths: Map<string, string>;
  tables: IndexedTable[];
  queryBoundFilters: ReadonlySet<string>;
  queryConsumedFilters: ReadonlySet<string>;
  fieldSelectionFilters: ReadonlySet<string>;
  numberRangeUnitFilters: ReadonlySet<string>;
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
  if (typeof binding === 'string') {
    return binding;
  }
  if (isRecord(binding) && typeof binding.field === 'string') {
    return binding.field;
  }
  return undefined;
}

export function getDataSourceFields(dataSources: JsonObject, sourceId?: string): JsonObject {
  if (!sourceId || !isRecord(dataSources[sourceId])) {
    return {};
  }
  const ds = dataSources[sourceId];
  if (!isRecord(ds.fields)) {
    return {};
  }
  return isRecord(ds.source) && ds.source.type === 'query'
    ? expandQueryFieldsForLint(ds.fields)
    : ds.fields;
}

export function hasRowReshapingCompute(ds: JsonObject): boolean {
  if (!Array.isArray(ds.compute)) {
    return false;
  }
  return ds.compute.some(
    (op: unknown): boolean =>
      isRecord(op) &&
      (op.op === 'distinct' ||
        op.op === 'pivot' ||
        op.op === 'unionKeys' ||
        op.op === 'groupSubtotal' ||
        op.op === 'grandTotal'),
  );
}

export function rawRowsForAxisLint(
  ds: JsonObject,
): { rows: unknown[]; isQuery: boolean } | undefined {
  if (!isRecord(ds.source)) {
    return undefined;
  }
  if (ds.source.type === 'inline' && Array.isArray(ds.source.rows)) {
    return { rows: ds.source.rows, isQuery: false };
  }
  if (
    ds.source.type === 'query' &&
    isRecord(ds.source.initial) &&
    Array.isArray(ds.source.initial.rows)
  ) {
    return { rows: ds.source.initial.rows, isQuery: true };
  }
  return undefined;
}

export function expandQueryFieldsForLint(rawFields: unknown): JsonObject {
  if (!isRecord(rawFields)) {
    return {};
  }
  if (!Object.hasOwn(rawFields, 'dimensions') && !Object.hasOwn(rawFields, 'measures')) {
    return rawFields;
  }

  const expanded: JsonObject = Object.create(null);
  for (const [groupKey, role] of [
    ['dimensions', 'dimension'],
    ['measures', 'measure'],
  ] as const) {
    const group = rawFields[groupKey];
    if (!isRecord(group)) {
      continue;
    }
    for (const [id, def] of Object.entries(group)) {
      if (!isRecord(def) || typeof def.type !== 'string') {
        continue;
      }
      const resolvedRole = def.type === 'money' ? 'measure' : role;
      expanded[id] = { ...def, role: resolvedRole };
    }
  }
  return expanded;
}

function indexComponents(
  document: JsonObject,
): Pick<PageLintIndex, 'components' | 'mainComponents' | 'tables'> {
  const components: IndexedComponent[] = [];
  const tables: IndexedTable[] = [];
  walkDocumentComponents(document, (component, path): void => {
    const type = asString(component.type);
    if (!type) {
      return;
    }
    const entry: IndexedComponent = {
      component,
      path,
      type,
      props: isRecord(component.props) ? component.props : {},
      data: isRecord(component.data) ? component.data : {},
      detailViewPath: /^\/detailViews\/\d+/.exec(path)?.[0],
    };
    // Capability checks also accept incomplete tables, before structural validation.
    if (type === 'table') {
      tables.push(entry);
    }
    if (Object.hasOwn(component, 'props') || Object.hasOwn(component, 'layout')) {
      components.push(entry);
    }
  });
  return {
    components,
    tables,
    mainComponents: components.filter((entry): boolean => !entry.detailViewPath),
  };
}

function indexFilters(document: JsonObject): Map<string, JsonObject> {
  const map = new Map<string, JsonObject>();
  if (!Array.isArray(document.filters)) {
    return map;
  }
  for (const item of document.filters as readonly unknown[]) {
    if (isRecord(item) && typeof item.id === 'string') {
      map.set(item.id, item);
    }
  }
  return map;
}

function indexSectionPaths(document: JsonObject): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(document.sections)) {
    return map;
  }
  for (let i = 0; i < document.sections.length; i++) {
    const sec: unknown = document.sections[i];
    if (isRecord(sec) && typeof sec.id === 'string') {
      map.set(sec.id, `/sections/${i}`);
    }
  }
  return map;
}

function indexComponentPaths(allComponents: IndexedComponent[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of allComponents) {
    const id = asString(entry.component.id);
    if (id && !map.has(id)) {
      map.set(id, entry.path);
    }
  }
  return map;
}

function addStringItems(items: unknown, out: Set<string>): void {
  if (!Array.isArray(items)) {
    return;
  }
  for (const id of items as readonly unknown[]) {
    if (typeof id === 'string') {
      out.add(id);
    }
  }
}

function collectObjectFilterRefs(obj: JsonObject, out: Set<string>): void {
  for (const key of STRING_FILTER_REF_KEYS) {
    if (typeof obj[key] === 'string') {
      out.add(obj[key] as string);
    }
  }
  if (obj.source === 'filter' && typeof obj.id === 'string') {
    out.add(obj.id);
  }
  addStringItems(obj.overridesFilters, out);
  if (isRecord(obj.candidateContext)) {
    addStringItems(obj.candidateContext.filterIds, out);
  }
}

function walkFilterRefs(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node as readonly unknown[]) {
      walkFilterRefs(item, out);
    }
    return;
  }
  const obj = node as JsonObject;
  collectObjectFilterRefs(obj, out);
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'filterIds' || key === 'filterRows') {
      continue;
    }
    walkFilterRefs(value, out);
  }
}

// Walk only condition operators. Literal values and unrelated objects are not references.
export function* conditionFilterRefs(
  condition: unknown,
  path = '',
): Generator<{ filterId: string; path: string }> {
  if (!isRecord(condition)) {
    return;
  }
  const filterId = asString(condition.filter);
  if (filterId) {
    yield { filterId, path: `${path}/filter` };
  }
  for (const key of ['all', 'any'] as const) {
    const children = condition[key];
    if (!Array.isArray(children)) {
      continue;
    }
    for (const [index, child] of children.entries()) {
      yield* conditionFilterRefs(child, `${path}/${key}/${index}`);
    }
  }
  if (condition.not !== undefined) {
    yield* conditionFilterRefs(condition.not, `${path}/not`);
  }
}

interface QueryFilterRefs {
  bound: Set<string>;
  conditions: string[];
}

function collectBindings(bindings: unknown, refs: QueryFilterRefs): void {
  if (!isRecord(bindings)) {
    return;
  }
  for (const [id, binding] of Object.entries(bindings)) {
    refs.bound.add(id);
    if (isRecord(binding) && binding.target === 'dimension') {
      for (const { filterId } of conditionFilterRefs(binding.when)) {
        refs.conditions.push(filterId);
      }
    }
  }
}

function collectQueryFilterBindings(query: JsonObject, refs: QueryFilterRefs): void {
  collectBindings(query.filterBindings, refs);
  if (isRecord(query.modes)) {
    walkFilterRefs(query.modes, refs.bound);
  }
  for (const modeKey of ['queryModes', 'timeModes'] as const) {
    const modeObj = query[modeKey];
    if (!isRecord(modeObj)) {
      continue;
    }
    if (typeof modeObj.filterId === 'string') {
      refs.bound.add(modeObj.filterId);
    }
    if (!isRecord(modeObj.cases)) {
      continue;
    }
    for (const caseDef of Object.values(modeObj.cases)) {
      if (isRecord(caseDef)) {
        collectBindings(caseDef.filterBindings, refs);
      }
    }
  }
}

function collectQueryFilterRefs(dataSources: JsonObject): QueryFilterRefs {
  const refs: QueryFilterRefs = { bound: new Set(), conditions: [] };
  for (const ds of Object.values(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source)) {
      continue;
    }
    if (isRecord(ds.source.query)) {
      collectQueryFilterBindings(ds.source.query, refs);
    }
  }
  return refs;
}

function collectFieldSelectionFilterIds(components: readonly IndexedComponent[]): Set<string> {
  const ids = new Set<string>();
  for (const entry of components) {
    for (const id of fieldSelectionIds(entry.component)) {
      ids.add(id);
    }
  }
  return ids;
}

function collectNumberRangeUnitFilterIds(filterMap: Map<string, JsonObject>): Set<string> {
  const unitFilters = new Set<string>();
  for (const def of filterMap.values()) {
    if (asString(def.type) !== 'numberRange' || !isRecord(def.units)) {
      continue;
    }
    const filterId = asString(def.units.filterId);
    if (filterId) {
      unitFilters.add(filterId);
    }
  }
  return unitFilters;
}

function collectConsumedFilterIds(
  document: JsonObject,
  queryConsumed: ReadonlySet<string>,
  fieldSelectionFilters: ReadonlySet<string>,
  numberRangeUnitFilters: ReadonlySet<string>,
): Set<string> {
  const consumed = new Set<string>([
    ...queryConsumed,
    ...fieldSelectionFilters,
    ...numberRangeUnitFilters,
  ]);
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
  if (
    isRecord(regionFilter) &&
    Array.isArray(regionFilter.hierarchy) &&
    regionFilter.hierarchy.length >= 2
  ) {
    return true;
  }
  return allComponents.some(
    (entry): boolean =>
      entry.type === 'iocHeader' &&
      Array.isArray(entry.props.components) &&
      entry.props.components.some(
        (ctrl: unknown): boolean => isRecord(ctrl) && ctrl.type === 'regionFilter',
      ),
  );
}

export function createPageLintIndex(document: JsonObject): PageLintIndex {
  const dataSources = isRecord(document.dataSources) ? document.dataSources : {};
  const filterMap = indexFilters(document);
  // Visibility and map hierarchy use the displayed controls. Declaration and ordering rules use authored filters.
  const projected = expandIocHeaderRegion(document);
  const visibilityFilters =
    projected !== document && isRecord(projected) ? indexFilters(projected) : filterMap;
  const sectionPaths = indexSectionPaths(document);
  const sectionIds = new Set(sectionPaths.keys());
  const { components, mainComponents, tables } = indexComponents(document);
  const componentPaths = indexComponentPaths(mainComponents);
  // A condition controls a binding but does not turn its filter into a primary header switch.
  const { bound: queryBoundFilters, conditions } = collectQueryFilterRefs(dataSources);
  const queryConsumedFilters = new Set([...queryBoundFilters, ...conditions]);
  const fieldSelectionFilters = collectFieldSelectionFilterIds(components);
  const numberRangeUnitFilters = collectNumberRangeUnitFilterIds(filterMap);
  const consumedFilters = collectConsumedFilterIds(
    document,
    queryConsumedFilters,
    fieldSelectionFilters,
    numberRangeUnitFilters,
  );
  const hasIocRegion = hasIocRegionHeaderControl(filterMap, mainComponents);

  return {
    document,
    dataSources,
    filterMap,
    visibilityFilters,
    sectionPaths,
    sectionIds,
    components,
    mainComponents,
    componentPaths,
    tables,
    queryBoundFilters,
    queryConsumedFilters,
    fieldSelectionFilters,
    numberRangeUnitFilters,
    consumedFilters,
    hasIocRegion,
  };
}
