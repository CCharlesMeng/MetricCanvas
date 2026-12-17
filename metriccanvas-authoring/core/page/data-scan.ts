/** Read-only authoring analysis. Explicit document/Schema inputs; no files, hashes or execution. */
import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import type { StaticFieldBinding } from '../../../packages/page/src/fields/field';
import { materializePageDocument } from '../../../packages/page/src/normalize/materialize';
import {
  isList,
  isRecord,
  recordOf,
  ownValue,
  type DataUse,
  type Json,
  type SourceProjection,
} from './analysis-types';

export type { DataUse } from './analysis-types';
type ScanContext = Omit<DataUse, 'path' | 'kind'> & { presentationOnly?: true };
const pointerToken = (key: string): string => key.replaceAll('~', '~0').replaceAll('/', '~1');

interface SchemaNode extends Json {
  $ref?: string;
  definitions?: Record<string, SchemaNode>;
  properties?: Record<string, SchemaNode>;
  additionalProperties?: SchemaNode | boolean;
  items?: SchemaNode;
  required?: string[];
  enum?: unknown[];
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  allOf?: SchemaNode[];
}

interface ScanDiagnostic extends Json {
  type: string;
  path?: string;
}

export interface PageInput {
  id?: unknown;
  sections?: unknown;
  filters?: unknown;
  params?: unknown;
  dataSources?: unknown;
  iocHeader?: unknown;
  meta?: unknown;
}

function readToken(value: unknown, key: string): unknown {
  if (isList(value)) {
    return Object.hasOwn(value, key) ? value[Number(key)] : undefined;
  }
  return isRecord(value) ? ownValue(value, key) : undefined;
}

function at(schema: SchemaNode, pointer: string): SchemaNode | undefined {
  const node = pointer
    .slice(2)
    .split('/')
    .reduce<unknown>((value, key): unknown =>
      readToken(value, key.replaceAll('~1', '/').replaceAll('~0', '~')), schema);
  return isRecord(node) ? node : undefined;
}
function isFieldBinding(value: unknown): value is Exclude<StaticFieldBinding, string> {
  return isRecord(value) && typeof value.field === 'string';
}

function bindingUses(value: unknown, path: string, context: ScanContext): DataUse[] {
  if (typeof value === 'string') {
    return [
      {
        ...context,
        path,
        kind: 'field',
        slot: 'main',
        field: value,
      },
    ];
  }
  if (!value || typeof value !== 'object') {
    return [{ ...context, path, kind: 'invalid-field-binding' }];
  }
  if ('byFilter' in value && value.byFilter) {
    const cases =
      typeof value.byFilter === 'object' && 'cases' in value.byFilter
        ? value.byFilter.cases
        : undefined;
    return Object.entries(cases ?? {}).flatMap(([key, item]): DataUse[] =>
      bindingUses(item, `${path}/byFilter/cases/${pointerToken(key)}`, context),
    );
  }
  if (isFieldBinding(value)) {
    const binding = value;
    const main = {
      ...context,
      path,
      kind: 'field',
      slot: binding.data ?? 'main',
      field: value.field,
    };
    return binding.match
      ? [
          main,
          {
            ...context,
            path: `${path}/match/field`,
            kind: 'match',
            slot: binding.data ?? 'main',
            field: binding.match.field,
          },
        ]
      : [main];
  }
  return [{ ...context, path, kind: 'invalid-field-binding' }];
}

interface SchemaVisit {
  root: SchemaNode;
  path: string;
  context: ScanContext;
  uses: DataUse[];
}

interface NestedVisit extends SchemaVisit {
  depth: number;
}

const fieldRefs = new Set(['fieldBinding', 'staticFieldBinding', 'fieldReference']);
const SKIPPED_AUXILIARY_KEYS = new Set(['components', 'tabs', 'component', 'echartsOption']);

function matchesStaticFieldPattern(value: unknown, node: SchemaNode, root: SchemaNode): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const fieldPattern: unknown = root.definitions?.staticFieldBinding?.anyOf?.find(
    (branch: Json): boolean => branch.type === 'string',
  )?.pattern;
  return Boolean(fieldPattern) && node.pattern === fieldPattern;
}

function hasStringSourceField(value: unknown): value is { source: string } {
  if (!value || typeof value !== 'object' || !('source' in value)) {
    return false;
  }
  return typeof value.source === 'string';
}

/** Follow actual product Schema references, not a parallel per-component field list. */
function visitSchema(
  value: unknown,
  visit: SchemaVisit & { depth?: number },
  node?: SchemaNode,
): void {
  const { root, path, context, uses, depth = 0 } = visit;
  if (value === undefined || !node || depth > 80) {
    return;
  }
  if (navigationSchemaUse(value, node, visit)) {
    return;
  }
  if (!context.presentationOnly && matchesStaticFieldPattern(value, node, root)) {
    uses.push(...bindingUses(value, path, context));
    return;
  }
  if (node.$ref) {
    visitReference(value, node.$ref, { ...visit, depth });
    return;
  }
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const branches: readonly SchemaNode[] = node[key] ?? [];
    for (const branch of branches) {
      visitSchema(value, { ...visit, depth: depth + 1 }, branch);
    }
  }
  if (Array.isArray(value) && node.items) {
    value.forEach((item: unknown, i): void =>
      visitSchema(
        item,
        {
          root,
          path: `${path}/${i}`,
          context,
          uses,
          depth: depth + 1,
        },
        node.items,
      ),
    );
  }
  visitProperties(value, node, { ...visit, depth });
}

function visitReference(
  value: unknown,
  reference: string,
  { root, path, context, uses, depth }: NestedVisit,
): void {
  const name = reference.slice(reference.lastIndexOf('/') + 1);
  if (context.presentationOnly && name === 'fieldReference') {
    return;
  }
  if (fieldRefs.has(name)) {
    uses.push(...bindingUses(value, path, context));
    return;
  }
  if (name === 'aiSummaryDataSourceReference' && typeof value === 'string') {
    uses.push({ ...context, path, kind: 'related-data-source', source: value });
    return;
  }
  if (name === 'aiSummaryRelatedDataDefinition' && hasStringSourceField(value)) {
    const { source } = value;
    const fields = recordOf(value).fields;
    if (isList(fields)) {
      fields.forEach((field, i): void => {
        if (isRecord(field) && typeof field.field === 'string') {
          uses.push({
            ...context,
            path: `${path}/fields/${i}/field`,
            kind: 'related-data',
            source,
            field: field.field,
            label: typeof field.term === 'string' ? field.term : context.label,
          });
        }
      });
    }
    return;
  }
  visitSchema(
    value,
    {
      root,
      path,
      context,
      uses,
      depth: depth + 1,
    },
    at(root, reference),
  );
}

function visitProperties(
  value: unknown,
  node: SchemaNode,
  { root, path, context, uses, depth }: NestedVisit,
): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return;
  }
  let label: string;
  if ('label' in value && typeof value.label === 'string') {
    label = value.label;
  } else if ('title' in value && typeof value.title === 'string') {
    label = value.title;
  } else {
    label = context.label;
  }
  for (const [key, item] of Object.entries(value)) {
    const child: SchemaNode | undefined =
      ownValue(node.properties ?? null, key) ??
      (typeof node.additionalProperties === 'object' ? node.additionalProperties : undefined);
    if (child) {
      visitSchema(
        item,
        {
          root,
          path: `${path}/${pointerToken(key)}`,
          context: { ...context, label },
          uses,
          depth: depth + 1,
        },
        child,
      );
    }
  }
}

function auxiliaryFieldUses(
  value: Json,
  path: string,
  context: ScanContext,
  uses: DataUse[],
): void {
  if (uses.some((use): boolean => use.path === path && use.bindingRole === 'navigation')) {
    return;
  }
  if (typeof value.field === 'string' && typeof value.source === 'string') {
    uses.push({
      ...context,
      path,
      kind: 'source-field',
      source: value.source,
      field: value.field,
    });
  }
  if (typeof value.field === 'string' && (value.op || value.row === true)) {
    uses.push({
      ...context,
      path,
      kind: 'condition-or-row-field',
      slot: typeof value.data === 'string' ? value.data : 'main',
      field: value.field,
    });
  }
  if (typeof value.row === 'string' && value.op) {
    uses.push({
      ...context,
      path: `${path}/row`,
      kind: 'condition-or-row-field',
      slot: 'main',
      field: value.row,
    });
  }
}
function auxiliaryControlUses(
  value: Json,
  path: string,
  context: ScanContext,
  uses: DataUse[],
): void {
  if (typeof value.filter === 'string') {
    uses.push({
      ...context,
      path,
      kind: 'filter-reference',
      declaration: { filterId: value.filter },
    });
  }
  if (typeof value.filterId === 'string') {
    uses.push({
      ...context,
      path,
      kind: 'filter-reference',
      declaration: { filterId: value.filterId },
    });
  }
  if (typeof value.param === 'string') {
    uses.push({ ...context, path, kind: 'param-reference', declaration: { paramId: value.param } });
  }
}
function auxiliaryUses(value: unknown, path: string, context: ScanContext, uses: DataUse[]): void {
  if (!value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v: unknown, i): void => auxiliaryUses(v, `${path}/${i}`, context, uses));
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  auxiliaryFieldUses(value, path, context, uses);
  auxiliaryControlUses(value, path, context, uses);
  for (const [key, item] of Object.entries(value)) {
    if (SKIPPED_AUXILIARY_KEYS.has(key)) {
      continue;
    }
    auxiliaryUses(item, `${path}/${pointerToken(key)}`, context, uses);
  }
}

function inputBindingUse(binding: Json, path: string, context: ScanContext): DataUse | undefined {
  if (binding?.source === 'row' && typeof binding.field === 'string') {
    return {
      ...context,
      path,
      kind: 'row-input',
      slot: 'main',
      field: binding.field,
    };
  }
  if (binding?.source === 'filter' && typeof binding.id === 'string') {
    return { ...context, path, kind: 'filter-reference', declaration: { filterId: binding.id } };
  }
  if (binding?.source === 'param' && typeof binding.id === 'string') {
    return { ...context, path, kind: 'param-reference', declaration: { paramId: binding.id } };
  }
  if (binding?.source === 'selection') {
    return { ...context, path, kind: 'row-selection-input' };
  }
  return undefined;
}
function navigationBranch(node: SchemaNode, root: SchemaNode): string | undefined {
  const branch = node.$ref ? at(root, node.$ref) : node;
  const source = branch?.properties?.source;
  const role = source?.const ?? (source?.enum?.length === 1 ? source.enum[0] : undefined);
  const required = branch?.required ?? [];
  if (role === 'row' && required.includes('field')) {
    return role;
  }
  return (role === 'param' || role === 'filter') && required.includes('id') ? role : undefined;
}
function navigationBindingNode(node: SchemaNode, root: SchemaNode): boolean {
  const branches = node.anyOf ?? node.oneOf ?? [];
  const roles = new Set(
    branches.map((branch): string | undefined => navigationBranch(branch, root)),
  );
  return roles.size === 3 && roles.has('row') && roles.has('param') && roles.has('filter');
}
function validNavigationBinding(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || !('source' in value)) {
    return false;
  }
  if (value.source === 'row') {
    return 'field' in value && typeof value.field === 'string';
  }
  return (
    (value.source === 'param' || value.source === 'filter') &&
    'id' in value &&
    typeof value.id === 'string'
  );
}
function navigationSchemaUse(
  value: unknown,
  node: SchemaNode,
  { root, path, context, uses }: SchemaVisit,
): boolean {
  if (context.presentationOnly || !navigationBindingNode(node, root)) {
    return false;
  }
  const use = validNavigationBinding(value) ? inputBindingUse(value, path, context) : undefined;
  uses.push({
    ...context,
    ...use,
    path,
    kind: use?.kind ?? 'invalid-navigation-binding',
    bindingRole: 'navigation',
  });
  return true;
}
function rowInputUses(
  input: Json,
  path: string,
  context: ScanContext,
  uses: DataUse[],
  diagnostics: ScanDiagnostic[],
): void {
  for (const [id, binding] of Object.entries(recordOf(input.bindings))) {
    const location = `${path}/bindings/${pointerToken(id)}`;
    const use = inputBindingUse(recordOf(binding), location, context);
    if (use) {
      uses.push(use);
    } else {
      diagnostics.push({ path: location, type: 'INVALID_ROW_EXPANSION_BINDING' });
    }
  }
  for (const [index, id] of (isList(input.filters) ? input.filters : []).entries()) {
    if (typeof id !== 'string') {
      continue;
    }
    uses.push({
      ...context,
      path: `${path}/filters/${index}`,
      kind: 'filter-reference',
      declaration: { filterId: id },
    });
  }
}

function rowExpansionContext(
  input: Json,
  path: string,
  context: ScanContext,
  uses: DataUse[],
  diagnostics: ScanDiagnostic[],
): ScanContext | undefined {
  if (input?.type === 'query' && typeof input.source === 'string') {
    uses.push({
      ...context,
      path: `${path}/source`,
      kind: 'row-expansion-source',
      source: input.source,
    });
    rowInputUses(input, path, context, uses, diagnostics);
    return { ...context, source: input.source };
  }
  if (input?.type === 'recordList' && typeof input.field === 'string') {
    uses.push({
      ...context,
      path: `${path}/field`,
      kind: 'field',
      slot: 'main',
      field: input.field,
    });
    return { ...context, recordListField: input.field };
  }
  diagnostics.push({ path, type: 'INVALID_ROW_EXPANSION_CONTEXT' });
  return undefined;
}

function scanHierarchySelection(
  selection: unknown,
  path: string,
  context: ScanContext,
  uses: DataUse[],
  diagnostics: ScanDiagnostic[],
): void {
  if (!isRecord(selection)) {
    return;
  }
  uses.push({
    ...context,
    path: `${path}/filter`,
    kind: 'filter-reference',
    declaration: { filterId: typeof selection.filter === 'string' ? selection.filter : undefined },
  });
  uses.push({
    ...context,
    path: `${path}/parentField`,
    kind: 'field',
    slot: 'main',
    field: typeof selection.parentField === 'string' ? selection.parentField : undefined,
  });
  const lookup = selection.parentLookup;
  if (!isRecord(lookup)) {
    return;
  }
  uses.push({
    ...context,
    path: `${path}/parentLookup/source`,
    kind: 'row-lookup-source',
    source: typeof lookup.source === 'string' ? lookup.source : undefined,
  });
  uses.push({
    ...context,
    path: `${path}/parentLookup/field`,
    kind: 'field',
    source: typeof lookup.source === 'string' ? lookup.source : undefined,
    field: typeof lookup.field === 'string' ? lookup.field : undefined,
  });
  rowInputUses(lookup, `${path}/parentLookup`, context, uses, diagnostics);
}
function scanRowExpansion(
  component: Json,
  path: string,
  {
    schema,
    context,
    uses,
    diagnostics,
  }: { schema: SchemaNode; context: ScanContext; uses: DataUse[]; diagnostics: ScanDiagnostic[] },
): void {
  const expansion = recordOf(component.props).rowExpansion;
  if (component.type !== 'table' || !isRecord(expansion)) {
    return;
  }
  const location = `${path}/props/rowExpansion`;
  scanHierarchySelection(expansion.selection, `${location}/selection`, context, uses, diagnostics);
  const child = rowExpansionContext(
    recordOf(expansion.data),
    `${location}/data`,
    { ...context, source: slotSource(component, 'main') },
    uses,
    diagnostics,
  );
  if (!child) {
    return;
  }
  const definition: Json | undefined = schema.definitions?.rowExpansionTable;
  if (!definition) {
    diagnostics.push({ path: location, type: 'UNSUPPORTED_ROW_EXPANSION_CONTEXT' });
    return;
  }
  visitSchema(
    expansion.table,
    {
      root: schema,
      path: `${location}/table`,
      context: child,
      uses,
    },
    definition,
  );
  auxiliaryUses(expansion.table, `${location}/table`, child, uses);
}

function slotSource(component: Json, slot: string): string | undefined {
  const source = ownValue(recordOf(component.data), slot);
  return typeof source === 'string' ? source : undefined;
}

function resolveComponentUses(component: Json, uses: DataUse[], diagnostics: ScanDiagnostic[]): void {
  for (const use of uses) {
    if (use.kind === 'invalid-navigation-binding') {
      diagnostics.push({ path: use.path, type: 'INVALID_NAVIGATION_BINDING' });
    }
    if (use.kind === 'invalid-field-binding') {
      diagnostics.push({ path: use.path, type: 'INVALID_FIELD_BINDING' });
    }
    if (use.slot && !use.source) {
      use.source = slotSource(component, use.slot);
    }
    if (use.field && !use.source) {
      diagnostics.push({ path: use.path, type: 'UNRESOLVED_DATA_SLOT', slot: use.slot });
    }
  }
}

function scanComponent(
  component: Json,
  path: string,
  schema: SchemaNode,
  uses: DataUse[],
  diagnostics: ScanDiagnostic[],
): void {
  const props = recordOf(component.props);
  const context = {
    componentId: String(component.id ?? ''),
    componentType: String(component.type ?? ''),
    label:
      typeof props.title === 'string'
        ? props.title
        : String(component.id ?? ''),
  };
  const definition = componentDefinition(component, schema);
  if (!definition) {
    diagnostics.push({ path, type: 'UNKNOWN_COMPONENT', componentType: component.type });
    return;
  }
  const local = componentLocalProps(component);
  const before = uses.length;
  visitSchema(local, { root: schema, path, context, uses }, definition);
  auxiliaryUses(local, path, context, uses);
  scanRowExpansion(component, path, { schema, context, uses, diagnostics });
  for (const [slot, source] of Object.entries(component.data ?? {})) {
    uses.push({
      ...context,
      path: `${path}/data/${pointerToken(slot)}`,
      kind: 'data-slot',
      slot,
      source: String(source),
    });
  }
  if (uses.length === before) {
    uses.push({ ...context, path, kind: 'static-or-control' });
  }
  resolveComponentUses(component, uses.slice(before), diagnostics);
}

export function useFieldContract(
  use: DataUse,
  sources: Record<string, SourceProjection>,
): Json | undefined {
  const fields = ownValue(sources, use.source ?? '')?.fields;
  if (!use.recordListField) {
    return ownValue(fields ?? null, use.field ?? '');
  }
  const items = ownValue(fields ?? null, use.recordListField)?.items;
  const nested = ownValue(recordOf(recordOf(items).fields), use.field ?? '');
  return isRecord(nested) ? nested : undefined;
}

export function scanPageData(
  page: PageInput,
  schema: Json,
): {
  uses: DataUse[];
  diagnostics: ScanDiagnostic[];
  sources: Record<string, SourceProjection>;
  filters: unknown;
  params: unknown;
} {
  const uses: DataUse[] = [];
  const diagnostics: ScanDiagnostic[] = [];
  if (!Array.isArray(page.sections)) {
    diagnostics.push({ path: '/sections', type: 'INVALID_PAGE_SHAPE' });
  }
  const pageContext = {
    componentId: String(page.id ?? ''),
    componentType: 'page',
    label: String(page.id ?? ''),
  };
  sourceCandidateUses(page, pageContext, uses);
  for (const key of ['iocHeader', 'meta'] as const) {
    auxiliaryUses(page[key], `/${key}`, pageContext, uses);
  }
  (Array.isArray(page.sections) ? page.sections : []).forEach((section: Json, i: number): void => {
    for (const key of ['title', 'visibleWhen']) {
      auxiliaryUses(section[key], `/sections/${i}/${key}`, pageContext, uses);
    }
  });
  walkDocumentComponents(page, (component, path): void =>
    scanComponent(component, path, schema, uses, diagnostics),
  );
  const projection = projectDataSources(recordOf(page.dataSources));
  const sources = projection.sources;
  diagnostics.push(...projection.diagnostics);
  const expanded = uses.flatMap((use): DataUse[] =>
    use.kind === 'related-data-source' ? relatedSourceFields(use, sources) : [use],
  );
  const unique = [
    ...new Map(
      expanded.map((use): [string, DataUse] => [`${use.path}:${use.kind}:${use.field ?? ''}`, use]),
    ).values(),
  ];
  for (const use of unique) {
    if (use.field && use.source && !useFieldContract(use, sources)) {
      diagnostics.push({
        path: use.path,
        type: 'UNKNOWN_FIELD',
        source: use.source,
        field: use.field,
      });
    }
  }
  return {
    uses: unique,
    diagnostics,
    sources,
    filters: page.filters ?? [],
    params: page.params ?? [],
  };
}

function projectedSource(value: unknown): SourceProjection {
  const declaration = recordOf(value);
  const fields = declaration.fields;
  if (!isRecord(fields)) {
    return { ...declaration, fields: undefined };
  }
  const definitions = Object.entries(fields).filter(
    (entry): entry is [string, Json] => isRecord(entry[1]),
  );
  return { ...declaration, fields: Object.fromEntries(definitions) };
}

export function projectDataSources(dataSources: Json): {
  sources: Record<string, SourceProjection>;
  diagnostics: ScanDiagnostic[];
} {
  const declarations = Object.fromEntries(
    Object.entries(dataSources).map(
      ([id, value]): [string, Json] => {
        const source = recordOf(value);
        return [id, {
          fields: source.fields,
          source: recordOf(source.source).type === 'inline' ? { type: 'inline' } : withoutRows(source.source),
          compute: source.compute,
        }];
      },
    ),
  );
  const projected = materializePageDocument({ dataSources: declarations });
  const entries = Object.entries(recordOf(recordOf(projected.document).dataSources));
  const sources = Object.fromEntries(
    entries.map(([id, value]): [string, SourceProjection] => [id, projectedSource(value)]),
  );
  return { sources, diagnostics: projected.errors.map((error): ScanDiagnostic => ({ ...error })) };
}

function relatedSourceFields(use: DataUse, sources: Record<string, SourceProjection>): DataUse[] {
  const fields: Record<string, Json> = ownValue(sources, use.source ?? '')?.fields ?? {};
  return [
    use,
    ...Object.entries<{ role?: string; label?: string }>(fields)
      .filter(([, field]): boolean => field.role !== 'detail')
      .map(
        ([field, definition]): DataUse => ({
          ...use,
          kind: 'related-data',
          field,
          label: definition.label ?? field,
        }),
      ),
  ];
}

function withoutRows(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutRows);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]): boolean => key !== 'initial')
      .map(([key, item]): [string, unknown] => [key, withoutRows(item)]),
  );
}

function componentDefinition(component: Json, schema: SchemaNode): SchemaNode | undefined {
  return Object.values(schema.definitions ?? {}).find(
    (node): boolean =>
      Boolean(node.properties?.id) &&
      Boolean(node.properties?.props) &&
      node.properties?.type?.const === component.type,
  );
}
function componentLocalProps(component: Json): Json {
  const local = { ...component, props: { ...recordOf(component.props) } };
  // Each nested component and row context is scanned by its own owner.
  for (const key of ['components', 'tabs', 'rowExpansion']) {
    delete local.props[key];
  }
  return local;
}

/** Actual display bindings, discovered through the product Schema rather than a property-name list. */
export function scanPresentationBindings(
  component: Json,
  schema: Json,
  path = '',
): Array<{ path: string; binding: StaticFieldBinding }> {
  const definition = componentDefinition(component, schema);
  if (!definition) {
    return [];
  }
  const local = componentLocalProps(component);
  const uses: DataUse[] = [];
  const context: ScanContext = {
    componentId: String(component.id ?? ''),
    componentType: String(component.type ?? ''),
    label: String(component.id ?? ''),
    presentationOnly: true,
  };
  visitSchema(local, { root: schema, path, context, uses }, definition);
  const bindings = new Map<string, { path: string; binding: StaticFieldBinding }>();
  for (const use of uses.filter((fieldUse): boolean => fieldUse.kind === 'field')) {
    const tokens = use.path
      .slice(path.length)
      .split('/')
      .slice(1)
      .map((token): string => token.replaceAll('~1', '/').replaceAll('~0', '~'));
    const binding = tokens.reduce<unknown>(readToken, local);
    if (typeof binding === 'string' || isFieldBinding(binding)) {
      bindings.set(use.path, { path: use.path, binding });
    }
  }
  return [...bindings.values()];
}

/** Candidate mappings are data uses even when the control itself has no data slot. */
function sourceCandidateUses(page: PageInput, context: ScanContext, uses: DataUse[]): void {
  for (const [index, filter] of (isList(page.filters) ? page.filters : []).entries()) {
    if (!isRecord(filter) || !isRecord(filter.candidates)) {
      continue;
    }
    const spec = filter.candidates;
    for (const key of ['valueField', 'labelField', 'parentField']) {
      if (typeof spec[key] === 'string') {
        uses.push({
          ...context,
          path: `/filters/${index}/candidates/${key}`,
          kind: 'field',
          source: typeof spec.dataSource === 'string' ? spec.dataSource : undefined,
          field: spec[key],
          label: typeof filter.label === 'string' ? filter.label : context.label,
        });
      }
    }
  }
}
