import { pageSchema, versionPolicy } from '@metriccanvas/page';
import {
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';
import {
  businessEnumLabel,
  businessPropLabel,
  complexFallbackSummary,
  HIDDEN_INTERNAL_KEYS,
  TIER2_COMPOSITE_KEYS,
} from './schema-editor-labels';

export type SchemaControlKind = 'boolean' | 'choice' | 'text' | 'number';

export interface SchemaScalarField {
  key: string;
  label: string;
  kind: SchemaControlKind;
  value: unknown;
  choices?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
}

export interface ComplexFallbackItem {
  key: string;
  label: string;
  summary: string;
}

export interface SchemaInspectionResult {
  type: string;
  scalars: SchemaScalarField[];
  complexFallbacks: ComplexFallbackItem[];
  tier3SchemaKeys: string[];
}

type JsonSchemaNode = Record<string, unknown>;

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function resolveSchemaRef(
  node: JsonSchemaNode | null,
  defs: Record<string, JsonSchemaNode>,
): JsonSchemaNode | null {
  if (!node) {
    return null;
  }
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/definitions/')) {
    return asObject(defs[node.$ref.slice('#/definitions/'.length)]);
  }
  return node;
}

function collectPropsProperties(
  propsSchema: JsonSchemaNode | null,
  defs: Record<string, JsonSchemaNode>,
): Record<string, JsonSchemaNode> {
  const resolved = resolveSchemaRef(propsSchema, defs);
  if (!resolved) {
    return {};
  }
  const result = new Map<string, JsonSchemaNode>();
  const direct = asObject(resolved.properties);
  if (direct) {
    for (const [k, v] of Object.entries(direct)) {
      const obj = asObject(v);
      if (obj) {
        result.set(k, obj);
      }
    }
  }
  let branches: unknown[];
  if (Array.isArray(resolved.anyOf)) {
    branches = resolved.anyOf;
  } else if (Array.isArray(resolved.oneOf)) {
    branches = resolved.oneOf;
  } else {
    branches = [];
  }
  for (const branch of branches) {
    const nested = collectPropsProperties(asObject(branch), defs);
    for (const [k, v] of Object.entries(nested)) {
      if (!result.has(k)) {
        result.set(k, v);
      }
    }
  }
  return Object.fromEntries(result);
}

export function componentSchemaProps(
  type: string,
  schemaRoot: JsonSchemaNode = pageSchema as unknown as JsonSchemaNode,
): Record<string, JsonSchemaNode> {
  const defs = (asObject(schemaRoot.definitions) ?? {}) as Record<string, JsonSchemaNode>;
  const compDef = asObject(defs[`${type}Component`]);
  const compProps = asObject(compDef?.properties);
  return collectPropsProperties(asObject(compProps?.props), defs);
}

function isTextValueRef(node: JsonSchemaNode): boolean {
  if (node.$ref === '#/definitions/textValue' || node.$ref === '#/definitions/nonEmptyTextValue') {
    return true;
  }
  if (Array.isArray(node.allOf)) {
    return node.allOf.some((item: unknown): boolean => {
      const ref = asObject(item)?.$ref;
      return ref === '#/definitions/textValue' || ref === '#/definitions/nonEmptyTextValue';
    });
  }
  return false;
}

function classifyScalarSchema(
  key: string,
  raw: JsonSchemaNode,
  defs: Record<string, JsonSchemaNode>,
  currentValue: unknown,
): SchemaScalarField | null {
  const node = resolveSchemaRef(raw, defs);
  if (!node) {
    return null;
  }
  if (Array.isArray(node.enum) && node.enum.every((v: unknown): v is string => typeof v === 'string')) {
    return {
      key,
      label: businessPropLabel(key),
      kind: 'choice',
      value: currentValue,
      choices: (node.enum as string[]).map((v): { value: string; label: string } => ({
        value: v,
        label: businessEnumLabel(v),
      })),
    };
  }
  if (typeof node.const === 'string') {
    return {
      key,
      label: businessPropLabel(key),
      kind: 'choice',
      value: currentValue,
      choices: [{ value: node.const, label: businessEnumLabel(node.const) }],
    };
  }
  if (node.type === 'boolean') {
    return { key, label: businessPropLabel(key), kind: 'boolean', value: currentValue };
  }
  if (node.type === 'number' || node.type === 'integer') {
    return {
      key,
      label: businessPropLabel(key),
      kind: 'number',
      value: currentValue,
      min: typeof node.minimum === 'number' ? node.minimum : undefined,
      max: typeof node.maximum === 'number' ? node.maximum : undefined,
    };
  }
  if (node.type === 'string' || isTextValueRef(raw)) {
    return { key, label: businessPropLabel(key), kind: 'text', value: currentValue };
  }
  return null;
}

/**
 * 3-tier schema-driven analyzer:
 * - Tier 1 (scalars): auto-rendered & auto-synced with `pageSchema` additions/modifications/deletions
 * - Tier 2 (composite): handled by dedicated editors (columns, series, rows, iocHeader filters, etc.)
 * - Tier 3 (complex): surfaced as readable fallback summary cards + protected from accidental overwrite
 */
export function inspectComponentSchema(
  type: string,
  props: Record<string, unknown> | null,
  schemaRoot: JsonSchemaNode = pageSchema as unknown as JsonSchemaNode,
): SchemaInspectionResult {
  const defs = (asObject(schemaRoot.definitions) ?? {}) as Record<string, JsonSchemaNode>;
  const propSchemas = componentSchemaProps(type, schemaRoot);
  const scalars: SchemaScalarField[] = [];
  const complexFallbacks: ComplexFallbackItem[] = [];
  const tier3SchemaKeys: string[] = [];

  for (const [key, fieldSchema] of Object.entries(propSchemas)) {
    if (TIER2_COMPOSITE_KEYS.has(key) || HIDDEN_INTERNAL_KEYS.has(key)) {
      continue;
    }
    const currentValue = props?.[key];
    const scalar = classifyScalarSchema(key, fieldSchema, defs, currentValue);
    if (scalar) {
      scalars.push(scalar);
    } else {
      tier3SchemaKeys.push(key);
      if (currentValue !== undefined && currentValue !== null) {
        const info = complexFallbackSummary(key);
        complexFallbacks.push({ key, label: info.label, summary: info.summary });
      }
    }
  }

  return { type, scalars, complexFallbacks, tier3SchemaKeys };
}

function locateComponent(
  document: Record<string, unknown>,
  locator: ComponentLocator,
): Record<string, unknown> | null {
  const sections = Array.isArray(document.sections) ? document.sections : [];
  const section = sections.map(asObject).find((s): boolean => s?.id === locator.sectionId);
  const components = Array.isArray(section?.components) ? section.components : [];
  return components.map(asObject).find((c): boolean => c?.id === locator.componentId) ?? null;
}

/** Atomically writes a single Tier 1 scalar prop without disturbing sibling or Tier 3 complex fields. */
export function applySchemaScalarEdit(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  key: string,
  value: unknown,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = locateComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || !props) {
    return { ok: false, message: '未找到目标组件，未修改页面。' };
  }
  const inspection = inspectComponentSchema(String(component.type), props);
  if (!inspection.scalars.some((item): boolean => item.key === key)) {
    return { ok: false, message: '该属性不支持直接修改，未修改页面。' };
  }
  if (value === undefined || value === '') {
    delete props[key];
  } else {
    props[key] = structuredClone(value);
  }
  return projectCanvasDraft(next);
}

/** Reorders top-level columns in a table component cleanly without touching dataSources. */
export function moveTableColumn(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = locateComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'table' || !Array.isArray(props?.columns)) {
    return { ok: false, message: '目标不是有效表格，未调整列顺序。' };
  }
  const cols = props.columns;
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= cols.length ||
    toIndex >= cols.length ||
    fromIndex === toIndex
  ) {
    return { ok: true, draft };
  }
  const [moved] = cols.splice(fromIndex, 1);
  cols.splice(toIndex, 0, moved);
  return projectCanvasDraft(next);
}

export interface TableColumnInteractionPatch {
  title?: string;
  width?: number | undefined;
  align?: 'left' | 'right' | undefined;
  fixed?: 'left' | 'right' | undefined;
  sortable?: boolean | undefined;
  clickMode?: 'none' | 'filter' | 'navigate';
  filterId?: string;
  targetPageId?: string;
}

function resolveLeafColumn(columns: unknown, indices: number[]): Record<string, unknown> | null {
  let cursor = columns;
  let target: Record<string, unknown> | null = null;
  for (const [offset, idx] of indices.entries()) {
    if (!Array.isArray(cursor) || idx < 0 || idx >= cursor.length) {
      return null;
    }
    target = asObject(cursor[idx]);
    if (offset < indices.length - 1 && target?.kind !== 'group') {
      return null;
    }
    cursor = target?.children;
  }
  return target && target.kind !== 'group' ? target : null;
}

function applyColumnClickMode(column: Record<string, unknown>, patch: TableColumnInteractionPatch): void {
  if (!patch.clickMode) {
    return;
  }
  if (patch.clickMode === 'none') {
    delete column.selection;
    delete column.navigate;
    delete column.link;
    return;
  }
  if (patch.clickMode === 'filter' && patch.filterId) {
    delete column.navigate;
    delete column.link;
    const fieldName =
      typeof column.field === 'string' ? column.field : String(asObject(column.field)?.field ?? '');
    if (fieldName) {
      column.selection = { writes: { [patch.filterId]: { field: fieldName } } };
    }
    return;
  }
  if (patch.clickMode === 'navigate' && patch.targetPageId) {
    delete column.selection;
    column.link = true;
    const href = patch.targetPageId.startsWith('/') ? patch.targetPageId : `/pages/${patch.targetPageId}`;
    column.navigate = { href };
  }
}

/** Updates a leaf table column's display & column-level click interaction cleanly. */
export function editTableColumn(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  indices: number[],
  patch: TableColumnInteractionPatch,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = locateComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'table' || !props) {
    return { ok: false, message: '目标不是有效表格，未修改列设置。' };
  }
  const col = resolveLeafColumn(props.columns, indices);
  if (!col) {
    return { ok: false, message: '未找到指定表格列。' };
  }
  for (const key of ['title', 'width', 'align', 'fixed', 'sortable'] as const) {
    if (key in patch) {
      const val = patch[key];
      if (val === undefined || val === '') {
        delete col[key];
      } else {
        col[key] = val;
      }
    }
  }
  applyColumnClickMode(col, patch);
  next.schemaVersion = versionPolicy.current;
  return projectCanvasDraft(next);
}

/** Updates IOC header title & page-level filter checkboxes cleanly. */
export function editIocHeader(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  patch: { title?: string; filterIds?: string[] },
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = locateComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'iocHeader' || !props) {
    return { ok: false, message: '目标不是页面顶栏，未修改。' };
  }
  if (patch.title !== undefined) {
    const identity = asObject(props.identity) ?? {};
    identity.title = patch.title;
    props.identity = identity;
  }
  if (patch.filterIds !== undefined) {
    const existing = Array.isArray(props.components) ? props.components.map(asObject).filter(Boolean) : [];
    const nonFilterControls = existing.filter((item): boolean => item?.type !== 'filterControl');
    const filterControls = patch.filterIds.map(
      (filterId): { id: string; type: string; props: { filterId: string } } => ({
        id: `header-filter-${filterId}`,
        type: 'filterControl',
        props: { filterId },
      }),
    );
    props.components = [...filterControls, ...nonFilterControls];
  }
  next.schemaVersion = versionPolicy.current;
  return projectCanvasDraft(next);
}
