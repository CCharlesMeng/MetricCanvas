import {
  componentFieldManifest,
  type ComponentFieldManifestEntry,
  type ComponentType,
  type FieldRoleConstraint,
  type FieldSemanticKind,
} from '../../page-bridge';
import {
  findComponent,
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';
import { fieldBindingOf, fieldLedgerOf, isComponentType } from './field-ledger';
import {
  businessComponentPropLabel,
  businessPropEnumLabel,
  complexFallbackSummary,
} from './schema-editor-labels';

export type ControlAdapterKind =
  | 'text'
  | 'textarea'
  | 'switch'
  | 'segmented'
  | 'select'
  | 'number'
  | 'preset'
  | 'collection'
  | 'condition'
  | 'action'
  | 'readonly';

/** 编译期穷尽的语义到交互控件映射表（ADR-0134）。 */
export const SEMANTIC_CONTROL_ADAPTERS: Readonly<Record<FieldSemanticKind, ControlAdapterKind>> = {
  'textValue.short': 'text',
  'textValue.multiline': 'textarea',
  'string.plain': 'text',
  'toggle.boolean': 'switch',
  'toggle.optionalLiteral': 'switch',
  'enum.short': 'segmented',
  'enum.long': 'select',
  'number.bounded': 'number',
  'number.preset': 'preset',
  'ref.pageFilter': 'select',
  'ref.tab': 'select',
  'ref.dataField': 'select',
  'ref.pageAsset': 'select',
  'format.valuePreset': 'select',
  'collection.ordered': 'collection',
  'condition.visibility': 'condition',
  'action.interaction': 'action',
  'object.structured': 'readonly',
};

export interface CompiledChoiceOption {
  value: string;
  label: string;
}

export interface ComplexFallbackItem {
  key: string;
  label: string;
  summary: string;
}

export interface CompiledFieldControl {
  key: string;
  fieldBinding: string;
  label: string;
  semanticKind: FieldSemanticKind;
  controlKind: ControlAdapterKind;
  tab: 'style' | 'data';
  value: unknown;
  optional: boolean;
  isDynamicText: boolean;
  choices?: CompiledChoiceOption[];
  min?: number;
  max?: number;
  literalValue?: string | number | boolean;
  emptyOptionsHint?: string;
}

export interface CompiledComponentControls {
  styleControls: CompiledFieldControl[];
  dataControls: CompiledFieldControl[];
  protectedItems: ComplexFallbackItem[];
}

const PRESET_CHOICES_BY_KEY: Readonly<Record<string, readonly CompiledChoiceOption[]>> = {
  ring: [
    { value: '', label: '实心饼图' },
    { value: '45%', label: '细环（45%）' },
    { value: '60%', label: '标准环（60%）' },
    { value: '75%', label: '宽环（75%）' },
  ],
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isEmptyInput(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

export function extractDataFieldId(rawValue: unknown): string {
  if (typeof rawValue === 'string') {
    return rawValue;
  }
  const obj = asObject(rawValue);
  return typeof obj?.field === 'string' ? obj.field : '';
}

function appendOrphanOption(
  options: CompiledChoiceOption[],
  current: string,
  fallbackLabel?: string,
): CompiledChoiceOption[] {
  if (!current || options.some((item): boolean => item.value === current)) {
    return options;
  }
  return [...options, { value: current, label: fallbackLabel ?? `${current}（当前已绑定）` }];
}

function resolvePageFilterOptions(
  document: Record<string, unknown>,
  rawValue: unknown,
): { choices: CompiledChoiceOption[]; emptyOptionsHint?: string } {
  const rawFilters = Array.isArray(document.filters) ? document.filters : [];
  const options: CompiledChoiceOption[] = [];
  for (const item of rawFilters) {
    const rec = asObject(item);
    if (!rec || typeof rec.id !== 'string' || !rec.id) {
      continue;
    }
    const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : rec.id;
    options.push({ value: rec.id, label });
  }
  const current = typeof rawValue === 'string' ? rawValue : '';
  const choices = appendOrphanOption(options, current);
  return {
    choices,
    ...(choices.length === 0 ? { emptyOptionsHint: '当前页面尚未配置可用筛选器' } : {}),
  };
}

function resolveTabOptions(
  props: Record<string, unknown>,
  rawValue: unknown,
): { choices: CompiledChoiceOption[]; emptyOptionsHint?: string } {
  const rawTabs = Array.isArray(props.tabs) ? props.tabs : [];
  const options: CompiledChoiceOption[] = [];
  for (const item of rawTabs) {
    const rec = asObject(item);
    if (!rec || typeof rec.id !== 'string' || !rec.id) {
      continue;
    }
    const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : rec.id;
    options.push({ value: rec.id, label });
  }
  const current = typeof rawValue === 'string' ? rawValue : '';
  const choices = appendOrphanOption(options, current);
  return {
    choices,
    ...(choices.length === 0 ? { emptyOptionsHint: '当前容器尚未配置页签' } : {}),
  };
}

function matchesFieldRole(role: unknown, constraint: FieldRoleConstraint | undefined): boolean {
  if (!constraint || constraint === 'any') {
    return true;
  }
  return role === constraint;
}

function emptyDataFieldHint(role: FieldRoleConstraint | undefined): string {
  if (role === 'measure') {
    return '当前数据源暂无可用度量字段';
  }
  if (role === 'dimension') {
    return '当前数据源暂无可用维度字段';
  }
  return '当前数据源暂无可用字段';
}

function resolveDataFieldOptions(
  document: Record<string, unknown>,
  component: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  rawValue: unknown,
): { choices: CompiledChoiceOption[]; emptyOptionsHint?: string } {
  const slot = entry.dataSlot ?? 'main';
  const dataSourceId = asObject(component.data)?.[slot];
  const dataSource =
    typeof dataSourceId === 'string' ? asObject(asObject(document.dataSources)?.[dataSourceId]) : null;
  const fields = asObject(dataSource?.fields) ?? {};
  const options: CompiledChoiceOption[] = [];
  for (const [fieldId, rawDef] of Object.entries(fields)) {
    const def = asObject(rawDef);
    if (!def || !matchesFieldRole(def.role, entry.fieldRole)) {
      continue;
    }
    const label = typeof def.label === 'string' && def.label.trim() ? def.label.trim() : fieldId;
    options.push({ value: fieldId, label });
  }
  const current = extractDataFieldId(rawValue);
  const currentDef = current ? asObject(fields[current]) : null;
  const currentLabel =
    typeof currentDef?.label === 'string' && currentDef.label.trim()
      ? currentDef.label.trim()
      : undefined;
  const choices = appendOrphanOption(options, current, currentLabel);
  return {
    choices,
    ...(choices.length === 0 ? { emptyOptionsHint: emptyDataFieldHint(entry.fieldRole) } : {}),
  };
}

function resolveControlOptions(
  document: Record<string, unknown>,
  component: Record<string, unknown>,
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  rawValue: unknown,
): { choices?: CompiledChoiceOption[]; emptyOptionsHint?: string } {
  switch (entry.semanticKind) {
    case 'enum.short':
    case 'enum.long':
    case 'format.valuePreset':
      return {
        choices: (entry.enumValues ?? []).map(
          (item): CompiledChoiceOption => ({
            value: String(item),
            label: businessPropEnumLabel(entry.key, String(item)),
          }),
        ),
      };
    case 'number.preset':
      return Object.hasOwn(PRESET_CHOICES_BY_KEY, entry.key)
        ? { choices: [...PRESET_CHOICES_BY_KEY[entry.key]] }
        : {};
    case 'ref.pageFilter':
      return resolvePageFilterOptions(document, rawValue);
    case 'ref.tab':
      return resolveTabOptions(props, rawValue);
    case 'ref.dataField':
      return resolveDataFieldOptions(document, component, entry, rawValue);
    case 'ref.pageAsset':
      return { choices: [], emptyOptionsHint: '暂无可选页面资产' };
    default:
      return {};
  }
}

function toStringOrEmpty(rawValue: unknown): string {
  return rawValue === undefined || rawValue === null ? '' : String(rawValue);
}

function toScalarText(rawValue: unknown): string {
  return typeof rawValue === 'string' || typeof rawValue === 'number' ? String(rawValue) : '';
}

const VALUE_NORMALIZERS: Partial<
  Record<FieldSemanticKind, (entry: ComponentFieldManifestEntry, rawValue: unknown) => unknown>
> = {
  'toggle.boolean': (_entry, rawValue): boolean => rawValue === true,
  'toggle.optionalLiteral': (entry, rawValue): boolean => rawValue === entry.literalValue,
  'enum.short': (_entry, rawValue): string => toStringOrEmpty(rawValue),
  'enum.long': (_entry, rawValue): string => toStringOrEmpty(rawValue),
  'format.valuePreset': (_entry, rawValue): string => toStringOrEmpty(rawValue),
  'ref.dataField': (_entry, rawValue): string => extractDataFieldId(rawValue),
  'number.bounded': (_entry, rawValue): number | undefined =>
    typeof rawValue === 'number' ? rawValue : undefined,
  'textValue.short': (_entry, rawValue): string => (typeof rawValue === 'string' ? rawValue : ''),
  'textValue.multiline': (_entry, rawValue): string =>
    typeof rawValue === 'string' ? rawValue : '',
};

function normalizeControlValue(entry: ComponentFieldManifestEntry, rawValue: unknown): unknown {
  const normalizer = VALUE_NORMALIZERS[entry.semanticKind];
  return normalizer ? normalizer(entry, rawValue) : toScalarText(rawValue);
}

function compileSingleField(
  document: Record<string, unknown>,
  component: Record<string, unknown>,
  props: Record<string, unknown>,
  type: ComponentType,
  entry: ComponentFieldManifestEntry,
  tab: 'style' | 'data',
): CompiledFieldControl {
  const rawValue = props[entry.key];
  const isDynamicText =
    entry.acceptsDynamicText === true && rawValue !== null && typeof rawValue === 'object';
  const { choices, emptyOptionsHint } = resolveControlOptions(
    document,
    component,
    props,
    entry,
    rawValue,
  );
  return {
    key: entry.key,
    fieldBinding: `${type}.${entry.key}`,
    label: businessComponentPropLabel(type, entry.key),
    semanticKind: entry.semanticKind,
    controlKind: SEMANTIC_CONTROL_ADAPTERS[entry.semanticKind],
    tab,
    value: normalizeControlValue(entry, rawValue),
    optional: entry.optional,
    isDynamicText,
    ...(choices !== undefined ? { choices } : {}),
    ...(entry.min !== undefined ? { min: entry.min } : {}),
    ...(entry.max !== undefined ? { max: entry.max } : {}),
    ...(entry.literalValue !== undefined ? { literalValue: entry.literalValue } : {}),
    ...(emptyOptionsHint !== undefined ? { emptyOptionsHint } : {}),
  };
}

/**
 * 基于协议语义 Manifest 与组件穷尽账本，将选中组件编译为样式/数据控件清单与只读保留清单。
 */
export function compileComponentControls(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  coveredKeys?: ReadonlySet<string>,
): CompiledComponentControls {
  const empty: CompiledComponentControls = {
    styleControls: [],
    dataControls: [],
    protectedItems: [],
  };
  const component = findComponent(draft.canvasDocument, locator);
  const props = asObject(component?.props);
  if (!component || !props || !isComponentType(component.type)) {
    return empty;
  }
  const type = component.type;
  const manifestEntries = componentFieldManifest[type];
  const ledger = fieldLedgerOf(type);
  if (!ledger) {
    return empty;
  }

  for (const [key, entry] of Object.entries(manifestEntries)) {
    const binding = ledger[key];
    if (!binding) {
      continue;
    }
    if (binding.kind === 'protected') {
      if (props[key] !== undefined && props[key] !== null) {
        empty.protectedItems.push({ key, ...complexFallbackSummary(key) });
      }
      continue;
    }
    if (binding.kind !== 'compiled' || coveredKeys?.has(key)) {
      continue;
    }
    const control = compileSingleField(
      draft.canvasDocument,
      component,
      props,
      type,
      entry,
      binding.tab,
    );
    if (binding.tab === 'data') {
      empty.dataControls.push(control);
    } else {
      empty.styleControls.push(control);
    }
  }

  return empty;
}

function applyBooleanWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (isEmptyInput(value)) {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  if (typeof value !== 'boolean') {
    return `「${label}」需要开关布尔值，未修改页面。`;
  }
  props[entry.key] = value;
  return null;
}

function applyOptionalLiteralWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (value === true || value === entry.literalValue) {
    props[entry.key] = entry.literalValue;
    return null;
  }
  if (value === false || isEmptyInput(value)) {
    delete props[entry.key];
    return null;
  }
  return `「${label}」仅支持开启或关闭，未修改页面。`;
}

function matchEnumValue(
  enumValues: readonly (string | number)[],
  value: unknown,
): string | number | undefined {
  for (const candidate of enumValues) {
    if (candidate === value) {
      return candidate;
    }
    if (typeof candidate === 'number' && typeof value === 'string' && value.trim() !== '') {
      if (Number(value) === candidate) {
        return candidate;
      }
    }
  }
  return undefined;
}

function applyEnumWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (isEmptyInput(value)) {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  const matched = matchEnumValue(entry.enumValues ?? [], value);
  if (matched === undefined) {
    return `「${label}」的取值不在允许范围内，未修改页面。`;
  }
  props[entry.key] = matched;
  return null;
}

function parseFiniteNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    return Number(value);
  }
  return Number.NaN;
}

function applyNumberWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (isEmptyInput(value)) {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  const num = parseFiniteNumber(value);
  if (!Number.isFinite(num)) {
    return `「${label}」必须为有效数字，未修改页面。`;
  }
  if (entry.min !== undefined && num < entry.min) {
    return `「${label}」不能小于 ${entry.min}，未修改页面。`;
  }
  if (entry.max !== undefined && num > entry.max) {
    return `「${label}」不能大于 ${entry.max}，未修改页面。`;
  }
  props[entry.key] = num;
  return null;
}

function applyDataFieldWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (isEmptyInput(value)) {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return `「${label}」不能为空白文字，未修改页面。`;
    }
    const existing = asObject(props[entry.key]);
    props[entry.key] = existing ? { ...existing, field: trimmed } : trimmed;
    return null;
  }
  const obj = asObject(value);
  if (obj) {
    props[entry.key] = JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
    return null;
  }
  return `「${label}」必须为有效字段标识，未修改页面。`;
}

function applyRefIdWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (isEmptyInput(value)) {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return `「${label}」必须为有效标识，未修改页面。`;
  }
  props[entry.key] = value.trim();
  return null;
}

function applyTextWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  if (value === undefined || value === null) {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  if (typeof value === 'string') {
    return applyStringTextWrite(props, entry, label, value);
  }
  if (entry.acceptsDynamicText && asObject(value)) {
    props[entry.key] = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
    return null;
  }
  return `「${label}」格式无效，未修改页面。`;
}

function applyStringTextWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: string,
): string | null {
  if (value === '') {
    if (!entry.optional) {
      return `「${label}」为必填项，不能为空。`;
    }
    delete props[entry.key];
    return null;
  }
  if (value.trim() === '') {
    if (entry.nonEmpty || !entry.optional) {
      return `「${label}」不能为空白文字，未修改页面。`;
    }
    delete props[entry.key];
    return null;
  }
  props[entry.key] =
    entry.semanticKind === 'string.plain' || entry.semanticKind === 'number.preset'
      ? value.trim()
      : value;
  return null;
}

function dispatchCompiledWrite(
  props: Record<string, unknown>,
  entry: ComponentFieldManifestEntry,
  label: string,
  value: unknown,
): string | null {
  switch (entry.semanticKind) {
    case 'toggle.boolean':
      return applyBooleanWrite(props, entry, label, value);
    case 'toggle.optionalLiteral':
      return applyOptionalLiteralWrite(props, entry, label, value);
    case 'enum.short':
    case 'enum.long':
    case 'format.valuePreset':
      return applyEnumWrite(props, entry, label, value);
    case 'number.bounded':
      return applyNumberWrite(props, entry, label, value);
    case 'ref.dataField':
      return applyDataFieldWrite(props, entry, label, value);
    case 'ref.pageFilter':
    case 'ref.tab':
    case 'ref.pageAsset':
      return applyRefIdWrite(props, entry, label, value);
    case 'textValue.short':
    case 'textValue.multiline':
    case 'string.plain':
    case 'number.preset':
      return applyTextWrite(props, entry, label, value);
    default:
      return '该属性不支持直接修改，未修改页面。';
  }
}

/**
 * 统一原子写回 Lens：按协议语义转换并校验单个 `compiled` 字段，
 * 经 `projectCanvasDraft` 过 `@metriccanvas/page` 全量校验，失败不污染原工作副本。
 */
export function applyCompiledFieldEdit(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  key: string,
  value: unknown,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const component = findComponent(next, locator);
  const props = asObject(component?.props);
  if (!component || !props || !isComponentType(component.type)) {
    return { ok: false, message: '未找到目标组件，未修改页面。' };
  }
  const type = component.type;
  const binding = fieldBindingOf(type, key);
  const entry = componentFieldManifest[type][key];
  if (!binding || binding.kind !== 'compiled' || !entry) {
    return { ok: false, message: '该属性不支持直接修改，未修改页面。' };
  }
  const label = businessComponentPropLabel(type, key);
  const error = dispatchCompiledWrite(props, entry, label, value);
  if (error) {
    return { ok: false, message: error };
  }
  return projectCanvasDraft(next);
}
