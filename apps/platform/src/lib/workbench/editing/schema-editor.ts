import { pageSchema, versionPolicy } from '@metriccanvas/page';
import {
  componentFieldManifest,
  type ComponentFieldManifestEntry,
  type ComponentType,
} from '../../page-bridge';
import { findPageFilter, resolveAuthoringNode } from './child-locator';
import { editorSpecOf, hasLegacyRootHeader } from './component-editor-registry';
import {
  applyCompiledFieldEdit,
  extractDataFieldId,
  type ComplexFallbackItem,
} from './control-compiler';
import {
  findComponent,
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';
import { fieldLedgerOf, isComponentType } from './field-ledger';
import {
  businessComponentPropLabel,
  businessEnumLabel,
  businessPropEnumLabel,
  businessPropLabel,
  complexFallbackSummary,
} from './schema-editor-labels';

export type { ComplexFallbackItem };
export type SchemaControlKind = 'boolean' | 'choice' | 'text' | 'number';

export interface SchemaScalarField {
  key: string;
  label: string;
  kind: SchemaControlKind;
  value: unknown;
  choices?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  isConst?: boolean;
}

export interface SchemaInspectionResult {
  type: string;
  scalars: SchemaScalarField[];
  complexFallbacks: ComplexFallbackItem[];
  tier3SchemaKeys: string[];
}

type JsonSchemaNode = Record<string, unknown>;

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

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
  if (
    Array.isArray(node.enum) &&
    node.enum.every((v: unknown): v is string => typeof v === 'string')
  ) {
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
      isConst: true,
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

function manifestEntryToScalar(
  type: ComponentType,
  entry: ComponentFieldManifestEntry,
  currentValue: unknown,
): SchemaScalarField {
  const label = businessComponentPropLabel(type, entry.key);
  switch (entry.semanticKind) {
    case 'toggle.boolean':
      return { key: entry.key, label, kind: 'boolean', value: currentValue };
    case 'toggle.optionalLiteral':
      return {
        key: entry.key,
        label,
        kind: 'boolean',
        value: currentValue === entry.literalValue,
      };
    case 'enum.short':
    case 'enum.long':
    case 'format.valuePreset':
      return {
        key: entry.key,
        label,
        kind: 'choice',
        value:
          currentValue === undefined || currentValue === null ? undefined : String(currentValue),
        choices: (entry.enumValues ?? []).map((val): { value: string; label: string } => ({
          value: String(val),
          label: businessPropEnumLabel(entry.key, String(val)),
        })),
      };
    case 'number.bounded':
      return {
        key: entry.key,
        label,
        kind: 'number',
        value: currentValue,
        min: entry.min,
        max: entry.max,
      };
    case 'ref.dataField':
      return {
        key: entry.key,
        label,
        kind: 'text',
        value: extractDataFieldId(currentValue),
      };
    default:
      return { key: entry.key, label, kind: 'text', value: currentValue };
  }
}

function inspectFromManifestAndLedger(
  type: ComponentType,
  props: Record<string, unknown> | null,
): SchemaInspectionResult {
  const manifestEntries = componentFieldManifest[type];
  const ledger = fieldLedgerOf(type) ?? {};
  const scalars: SchemaScalarField[] = [];
  const complexFallbacks: ComplexFallbackItem[] = [];
  const tier3SchemaKeys: string[] = [];

  for (const [key, entry] of Object.entries(manifestEntries)) {
    const binding = ledger[key];
    if (!binding) {
      continue;
    }
    const currentValue = props?.[key];
    if (binding.kind === 'compiled') {
      scalars.push(manifestEntryToScalar(type, entry, currentValue));
      continue;
    }
    if (binding.kind === 'protected') {
      tier3SchemaKeys.push(key);
      if (currentValue !== undefined && currentValue !== null) {
        const info = complexFallbackSummary(key);
        complexFallbacks.push({ key, label: info.label, summary: info.summary });
      }
    }
  }

  return { type, scalars, complexFallbacks, tier3SchemaKeys };
}

function inspectFromJsonSchema(
  type: string,
  props: Record<string, unknown> | null,
  schemaRoot: JsonSchemaNode,
): SchemaInspectionResult {
  const defs = (asObject(schemaRoot.definitions) ?? {}) as Record<string, JsonSchemaNode>;
  const propSchemas = componentSchemaProps(type, schemaRoot);
  const scalars: SchemaScalarField[] = [];
  const complexFallbacks: ComplexFallbackItem[] = [];
  const tier3SchemaKeys: string[] = [];

  for (const [key, fieldSchema] of Object.entries(propSchemas)) {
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

/**
 * 3-tier schema-driven analyzer:
 * - Official components against `pageSchema` are driven by `componentFieldManifest` + `COMPONENT_FIELD_LEDGER`.
 * - Synthetic schemas in unit tests fall back to direct JSON Schema inspection.
 */
export function inspectComponentSchema(
  type: string,
  props: Record<string, unknown> | null,
  schemaRoot: JsonSchemaNode = pageSchema as unknown as JsonSchemaNode,
): SchemaInspectionResult {
  if (schemaRoot === (pageSchema as unknown as JsonSchemaNode) && isComponentType(type)) {
    return inspectFromManifestAndLedger(type, props);
  }
  return inspectFromJsonSchema(type, props, schemaRoot);
}

/** Atomically writes a single compiled scalar/semantic prop without disturbing sibling or protected fields. */
export function applySchemaScalarEdit(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  key: string,
  value: unknown,
): DocumentEditResult {
  return applyCompiledFieldEdit(draft, locator, key, value);
}

function isValidColumnIndex(index: number, length: number): boolean {
  return index >= 0 && index < length;
}

function isValidTableMove(fromIndex: number, toIndex: number, length: number): boolean {
  if (!isValidColumnIndex(fromIndex, length) || !isValidColumnIndex(toIndex, length)) {
    return false;
  }
  return fromIndex !== toIndex;
}

/** Reorders top-level columns in a table component cleanly without touching dataSources. */
export function moveTableColumn(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = findComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'table' || !Array.isArray(props?.columns)) {
    return { ok: false, message: '目标不是有效表格，未调整列顺序。' };
  }
  const cols = props.columns;
  if (!isValidTableMove(fromIndex, toIndex, cols.length)) {
    return { ok: true, draft };
  }
  const [moved] = cols.splice(fromIndex, 1);
  cols.splice(toIndex, 0, moved);
  return projectCanvasDraft(next);
}

export interface TableColumnInteractionPatch {
  title?: string;
  width?: number;
  align?: 'left' | 'right';
  fixed?: 'left' | 'right';
  sortable?: boolean;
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

function applyColumnClickMode(
  column: Record<string, unknown>,
  patch: TableColumnInteractionPatch,
): void {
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
    const href = patch.targetPageId.startsWith('/')
      ? patch.targetPageId
      : `/pages/${patch.targetPageId}`;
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
  const component = findComponent(next, locator);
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

export type IocHeaderBuiltinControlType =
  | 'periodFilter'
  | 'regionFilter'
  | 'keyOfficeFilter'
  | 'currencyFilter';

export interface IocHeaderEditPatch {
  title?: string;
  note?: string;
  readOnly?: boolean;
  back?: boolean | 'auto' | null;
  presentation?: {
    density?: 'normal' | 'compact';
    layout?: 'inline' | 'stacked';
  };
  filterIds?: string[];
  builtinControl?: {
    type: IocHeaderBuiltinControlType;
    enabled: boolean;
  };
}

function applyIocHeaderIdentityAndDisplay(
  props: Record<string, unknown>,
  patch: IocHeaderEditPatch,
): void {
  if (patch.title !== undefined) {
    const identity = asObject(props.identity) ?? {};
    if (patch.title.trim() === '') {
      delete identity.title;
    } else {
      identity.title = patch.title;
    }
    if (Object.keys(identity).length > 0) {
      props.identity = identity;
    } else {
      delete props.identity;
    }
  }
  if (patch.note !== undefined) {
    if (patch.note.trim() === '') {
      delete props.note;
    } else {
      props.note = patch.note;
    }
  }
  if (patch.readOnly !== undefined) {
    if (patch.readOnly) {
      props.readOnly = true;
    } else {
      delete props.readOnly;
    }
  }
  if (patch.back !== undefined) {
    if (patch.back === null || patch.back === false) {
      delete props.back;
    } else {
      props.back = patch.back;
    }
  }
}

function applyIocHeaderPresentation(
  props: Record<string, unknown>,
  presentation: NonNullable<IocHeaderEditPatch['presentation']>,
): void {
  const next = { ...(asObject(props.presentation) ?? {}) };
  if (presentation.density !== undefined) {
    next.density = presentation.density;
  }
  if (presentation.layout !== undefined) {
    next.layout = presentation.layout;
  }
  props.presentation = next;
}

const BUILTIN_CONTROL_IDS: Record<IocHeaderBuiltinControlType, string> = {
  periodFilter: 'header-period-filter',
  regionFilter: 'header-region-filter',
  keyOfficeFilter: 'header-key-office-filter',
  currencyFilter: 'header-currency-filter',
};

function headerControlsList(props: Record<string, unknown>): Record<string, unknown>[] {
  if (Array.isArray(props.components)) {
    return props.components
      .map(asObject)
      .filter((item): item is Record<string, unknown> => item !== null);
  }
  if (Array.isArray(props.filterIds)) {
    return props.filterIds
      .filter((item: unknown): item is string => typeof item === 'string')
      .map(
        (filterId): Record<string, unknown> => ({
          id: `header-filter-${filterId}`,
          type: 'filterControl',
          props: { filterId },
        }),
      );
  }
  return [];
}

function setHeaderComponents(
  props: Record<string, unknown>,
  next: Record<string, unknown>[],
): void {
  delete props.filterIds;
  if (next.length > 0) {
    props.components = next;
  } else {
    delete props.components;
  }
}

function applyIocHeaderControls(props: Record<string, unknown>, patch: IocHeaderEditPatch): void {
  if (patch.filterIds !== undefined) {
    const existing = headerControlsList(props);
    const wanted = new Set(patch.filterIds);
    const keptFilterIds = new Set<string>();
    const kept = existing.filter((item): boolean => {
      if (item.type !== 'filterControl') {
        return true;
      }
      const fid = String(asObject(item.props)?.filterId ?? '');
      if (!wanted.has(fid)) {
        return false;
      }
      keptFilterIds.add(fid);
      return true;
    });
    const added = patch.filterIds
      .filter((fid): boolean => !keptFilterIds.has(fid))
      .map(
        (filterId): Record<string, unknown> => ({
          id: `header-filter-${filterId}`,
          type: 'filterControl',
          props: { filterId },
        }),
      );
    setHeaderComponents(props, [...kept, ...added]);
  }
  if (patch.builtinControl !== undefined) {
    const { type, enabled } = patch.builtinControl;
    const existing = headerControlsList(props);
    let next: Record<string, unknown>[];
    if (!enabled) {
      next = existing.filter((item): boolean => item.type !== type);
    } else if (existing.some((item): boolean => item.type === type)) {
      next = existing;
    } else {
      next = [...existing, { id: BUILTIN_CONTROL_IDS[type], type }];
    }
    setHeaderComponents(props, next);
  }
}

export type PeriodFilterMode = 'year' | 'quarter' | 'month' | 'last12Months';

export interface IocHeaderControlEditPatch {
  label?: string;
  required?: boolean;
  precision?: 'month' | 'date';
  periodModes?: PeriodFilterMode[];
  defaultMode?: PeriodFilterMode;
  defaultBoolean?: boolean;
  defaultCurrency?: string;
}

function applyPeriodControlPatch(
  control: Record<string, unknown>,
  patch: IocHeaderControlEditPatch,
): void {
  const props = { ...(asObject(control.props) ?? {}) };
  if (patch.label !== undefined) {
    if (patch.label.trim() === '') {
      delete props.label;
    } else {
      props.label = patch.label.trim();
    }
  }
  if (patch.required !== undefined) {
    props.required = patch.required;
  }
  if (patch.precision !== undefined) {
    props.precision = patch.precision;
  }
  if (patch.periodModes !== undefined) {
    if (patch.periodModes.length > 0) {
      props.periodModes = [...patch.periodModes];
    } else {
      delete props.periodModes;
    }
  }
  if (patch.defaultMode !== undefined) {
    const currentDefault = asObject(props.default) ?? {};
    props.default = { ...currentDefault, mode: patch.defaultMode };
  }
  if (Object.keys(props).length > 0) {
    control.props = props;
  } else {
    delete control.props;
  }
}

function applyKeyOfficeControlPatch(
  control: Record<string, unknown>,
  patch: IocHeaderControlEditPatch,
): void {
  const props = { ...(asObject(control.props) ?? {}) };
  if (patch.label !== undefined) {
    if (patch.label.trim() === '') {
      delete props.label;
    } else {
      props.label = patch.label.trim();
    }
  }
  if (patch.defaultBoolean !== undefined) {
    props.default = patch.defaultBoolean;
  }
  if (Object.keys(props).length > 0) {
    control.props = props;
  } else {
    delete control.props;
  }
}

function applyCurrencyControlPatch(
  control: Record<string, unknown>,
  patch: IocHeaderControlEditPatch,
): void {
  const props = { ...(asObject(control.props) ?? {}) };
  if (patch.label !== undefined) {
    if (patch.label.trim() === '') {
      delete props.label;
    } else {
      props.label = patch.label.trim();
    }
  }
  if (patch.defaultCurrency !== undefined) {
    if (patch.defaultCurrency.trim() === '') {
      delete props.default;
    } else {
      props.default = patch.defaultCurrency.trim();
    }
  }
  if (Object.keys(props).length > 0) {
    control.props = props;
  } else {
    delete control.props;
  }
}

function applyLinkedPageFilterPatch(
  next: Record<string, unknown>,
  filterId: string,
  patch: IocHeaderControlEditPatch,
): string | null {
  const pageFilter = findPageFilter(next, filterId);
  if (!pageFilter) {
    return '未找到关联的页面筛选器定义，未修改页面。';
  }
  if (patch.label !== undefined) {
    if (patch.label.trim() === '') {
      delete pageFilter.label;
    } else {
      pageFilter.label = patch.label.trim();
    }
  }
  if (patch.required !== undefined) {
    if (pageFilter.type !== 'timeRange' && pageFilter.type !== 'timePoint') {
      return '仅时间类筛选器支持直接切换必填属性。';
    }
    if (patch.required) {
      pageFilter.required = true;
    } else {
      delete pageFilter.required;
    }
  }
  return null;
}

const BUILTIN_CONTROL_PATCHERS: Partial<
  Record<string, (control: Record<string, unknown>, patch: IocHeaderControlEditPatch) => void>
> = {
  periodFilter: applyPeriodControlPatch,
  keyOfficeFilter: applyKeyOfficeControlPatch,
  currencyFilter: applyCurrencyControlPatch,
};

/** Edits an individual control inside `iocHeader` (builtin props or linked page filter label/required). */
export function editIocHeaderControl(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  patch: IocHeaderControlEditPatch,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const resolved = resolveAuthoringNode(next, locator);
  if (!resolved || resolved.kind !== 'header-control') {
    return { ok: false, message: '目标不是有效的页头控件，未修改页面。' };
  }
  const builtinPatcher = resolved.control
    ? BUILTIN_CONTROL_PATCHERS[resolved.controlType]
    : undefined;
  if (builtinPatcher && resolved.control) {
    builtinPatcher(resolved.control, patch);
  } else if (resolved.controlType === 'filterControl') {
    const error = applyLinkedPageFilterPatch(next, resolved.filterId, patch);
    if (error) {
      return { ok: false, message: error };
    }
  } else {
    return { ok: false, message: '区域层级控件由页面契约统一托管，不支持直接修改基础属性。' };
  }
  next.schemaVersion = versionPolicy.current;
  return projectCanvasDraft(next);
}

/** Updates IOC header identity, display presentation, and header controls cleanly. */
export function editIocHeader(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  patch: IocHeaderEditPatch,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = findComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'iocHeader' || !props) {
    return { ok: false, message: '目标不是页面顶栏，未修改。' };
  }
  applyIocHeaderIdentityAndDisplay(props, patch);
  if (patch.presentation) {
    applyIocHeaderPresentation(props, patch.presentation);
  }
  applyIocHeaderControls(props, patch);
  next.schemaVersion = versionPolicy.current;
  return projectCanvasDraft(next);
}

/** Updates a single tab's visible label inside a tabContainer without disturbing child components. */
export function editTabLabel(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  tabIndex: number,
  label: string,
): DocumentEditResult {
  const trimmed = label.trim();
  if (!trimmed) {
    return { ok: false, message: '页签标题不能为空，未修改页面。' };
  }
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = findComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'tabContainer' || !Array.isArray(props?.tabs)) {
    return { ok: false, message: '目标不是有效标签页容器，未修改页签标题。' };
  }
  const tab = asObject(props.tabs[tabIndex]);
  if (!tab) {
    return { ok: false, message: '未找到指定页签，未修改页面。' };
  }
  tab.label = trimmed;
  return projectCanvasDraft(next);
}

/** Reorders tabs inside a tabContainer without touching child components or dataSources. */
export function moveTabItem(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = findComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || component.type !== 'tabContainer' || !Array.isArray(props?.tabs)) {
    return { ok: false, message: '目标不是有效标签页容器，未调整页签顺序。' };
  }
  const tabs = props.tabs;
  if (!isValidTableMove(fromIndex, toIndex, tabs.length)) {
    return { ok: true, draft };
  }
  const [moved] = tabs.splice(fromIndex, 1);
  tabs.splice(toIndex, 0, moved);
  return projectCanvasDraft(next);
}

/** Projects user-facing compiled scalar fields with const/hidden/duplicate keys cleanly stripped. */
export function projectInspectorScalars(
  type: string,
  props: Record<string, unknown> | null,
  coveredKeys: ReadonlySet<string>,
  schemaRoot: JsonSchemaNode = pageSchema as unknown as JsonSchemaNode,
): SchemaScalarField[] {
  const isLedgerBacked =
    schemaRoot === (pageSchema as unknown as JsonSchemaNode) && isComponentType(type);
  const spec = isLedgerBacked ? null : editorSpecOf(type);
  const hidden = new Set([...(spec?.hiddenScalarKeys ?? []), ...(spec?.specializedKeys ?? [])]);
  const inspection = inspectComponentSchema(type, props, schemaRoot);
  return inspection.scalars.filter(
    (field): boolean =>
      field.isConst !== true && !hidden.has(field.key) && !coveredKeys.has(field.key),
  );
}

function buildLegacyHeaderProps(document: Record<string, unknown>): Record<string, unknown> {
  const rootHeader = asObject(document.iocHeader);
  if (rootHeader) {
    return JSON.parse(JSON.stringify(rootHeader)) as Record<string, unknown>;
  }
  const props: Record<string, unknown> = {};
  const meta = asObject(document.meta);
  if (typeof meta?.title === 'string' && meta.title.trim()) {
    props.identity = { title: meta.title };
  }
  const toolbar = asObject(document.dashboardToolbar);
  if (toolbar?.readOnly === true) {
    props.readOnly = true;
  }
  if (typeof toolbar?.note === 'string' && toolbar.note.trim()) {
    props.note = toolbar.note;
  }
  if (toolbar?.variant === 'compact') {
    props.presentation = { density: 'compact' };
  }
  return props;
}

/** Promotes legacy root `iocHeader`/`dashboardToolbar` into a canonical selectable leading `iocHeader` component. */
export function migrateLegacyHeaderInDraft(draft: CanvasAuthoringDraft): DocumentEditResult {
  if (!hasLegacyRootHeader(draft.canvasDocument)) {
    return { ok: true, draft };
  }
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const headerProps = buildLegacyHeaderProps(next);
  delete next.iocHeader;
  delete next.dashboardToolbar;
  const sections = Array.isArray(next.sections) ? (next.sections as Record<string, unknown>[]) : [];
  const usedIds = new Set<string>(
    sections.flatMap((section): string[] => {
      const rec = asObject(section);
      const comps = Array.isArray(rec?.components) ? rec.components : [];
      return [
        ...(typeof rec?.id === 'string' ? [rec.id] : []),
        ...comps.map((item): string => String(asObject(item)?.id ?? '')).filter(Boolean),
      ];
    }),
  );
  const pickId = (base: string): string => {
    let candidate = base;
    let suffix = 1;
    while (usedIds.has(candidate)) {
      candidate = `${base}-${suffix++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };
  const headerComponent = {
    id: pickId('page-header'),
    type: 'iocHeader',
    layout: { span: 12 },
    props: headerProps,
  };
  next.sections = [
    { id: pickId('header-section'), container: 'plain', components: [headerComponent] },
    ...sections,
  ];
  next.schemaVersion = versionPolicy.current;
  return projectCanvasDraft(next);
}
