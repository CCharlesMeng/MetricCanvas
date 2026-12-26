import { z } from 'zod';
import { actionsZ, componentActionZ } from './actions';
import {
  aiSummaryComponentZ,
  barChartComponentZ,
  componentSchemas,
  lineChartComponentZ,
  mapChartComponentZ,
  pieChartComponentZ,
  rankingCardComponentZ,
  rankingDetailCardComponentZ,
  tableComponentZ,
  textComponentZ,
} from './component';
import { chartOptionZ } from './components/charts';
import { conditionZ } from './condition';
import {
  fieldBindingZ,
  fieldReferenceZ,
  filterIdRefZ,
  metricCodeZ,
  nonEmptyTextValueZ,
  tabIdRefZ,
  textValueZ,
  valueFormatPresetZ,
} from './primitives';

/**
 * 纯领域字段语义分类（ADR-0134）：描述页面元数据组件属性“是什么”，
 * 不携带任何界面呈现、排布或交互框架信息，也不进入 `z.toJSONSchema()`。
 */
export type FieldSemanticKind =
  | 'textValue.short'
  | 'textValue.multiline'
  | 'string.plain'
  | 'toggle.boolean'
  | 'toggle.optionalLiteral'
  | 'enum.short'
  | 'enum.long'
  | 'number.bounded'
  | 'number.preset'
  | 'ref.pageFilter'
  | 'ref.tab'
  | 'ref.dataField'
  | 'ref.pageAsset'
  | 'format.valuePreset'
  | 'collection.ordered'
  | 'condition.visibility'
  | 'action.interaction'
  | 'object.structured';

export type FieldDomainGroup = 'identity' | 'appearance' | 'data' | 'interaction' | 'internal';

export type FieldRoleConstraint = 'dimension' | 'measure' | 'any';

export interface FieldSemanticMeta {
  semanticKind?: FieldSemanticKind;
  domainGroup?: FieldDomainGroup;
  fieldRole?: FieldRoleConstraint;
  dataSlot?: string;
  acceptsDynamicText?: boolean;
  nonEmpty?: boolean;
}

export interface ComponentFieldManifestEntry {
  key: string;
  semanticKind: FieldSemanticKind;
  domainGroup: FieldDomainGroup;
  optional: boolean;
  enumValues?: readonly (string | number)[];
  literalValue?: string | number | boolean;
  min?: number;
  max?: number;
  minItems?: number;
  fieldRole?: FieldRoleConstraint;
  dataSlot?: string;
  acceptsDynamicText?: boolean;
  nonEmpty?: boolean;
  deprecated?: boolean;
}

export type ComponentType = (typeof componentSchemas)[number]['shape']['type']['value'];

export type ComponentFieldManifest = Record<
  ComponentType,
  Readonly<Record<string, ComponentFieldManifestEntry>>
>;

/**
 * 独立于 `z.globalRegistry` 的字段语义注册表，确保领域语义标注
 * 永远不会混入 `z.toJSONSchema()` 产出的结构校验 Schema。
 */
export const fieldSemanticRegistry = z.registry<FieldSemanticMeta>();

const SHORT_ENUM_MAX_ITEMS = 3;

const IDENTITY_KEYS: ReadonlySet<string> = new Set([
  'title',
  'subtitle',
  'label',
  'secondaryTitle',
  'generatedBy',
  'badge',
  'metricLabel',
  'note',
  'tipCode',
  'definition',
  'asOf',
  'identity',
  'tags',
]);

const INTERACTION_KEYS: ReadonlySet<string> = new Set([
  'filterId',
  'filterIds',
  'filterRows',
  'hierarchyFilter',
  'defaultTab',
  'initialTabUrlParam',
  'tabs',
  'components',
  'exportButtons',
  'pdfExport',
  'pngExport',
  'toolbar',
  'pagination',
  'links',
  'back',
]);

const APPEARANCE_KEYS: ReadonlySet<string> = new Set([
  'height',
  'maxWidth',
  'categoryLabels',
  'legend',
  'rowNumber',
  'levelMaps',
  'presentation',
]);

const DIMENSION_ROLE: FieldSemanticMeta = { fieldRole: 'dimension', dataSlot: 'main' };
const MEASURE_ROLE: FieldSemanticMeta = { fieldRole: 'measure', dataSlot: 'main' };
const ANY_ROLE: FieldSemanticMeta = { fieldRole: 'any', dataSlot: 'main' };

const COMPONENT_FIELD_OVERRIDES: Partial<
  Record<ComponentType, Readonly<Record<string, FieldSemanticMeta>>>
> = {
  barChart: { categoryField: DIMENSION_ROLE },
  lineChart: { xField: DIMENSION_ROLE },
  pieChart: {
    categoryField: DIMENSION_ROLE,
    valueField: MEASURE_ROLE,
    currency: { domainGroup: 'data' },
  },
  mapChart: {
    nameField: DIMENSION_ROLE,
    valueField: MEASURE_ROLE,
    currency: { domainGroup: 'data' },
  },
  gauge: { valueField: MEASURE_ROLE, currency: { domainGroup: 'data' } },
  categoryBreakdown: {
    categoryField: DIMENSION_ROLE,
    categoryLabel: { domainGroup: 'appearance' },
  },
  rankingCard: { nameField: DIMENSION_ROLE, valueField: MEASURE_ROLE },
  rankingDetailCard: { nameField: DIMENSION_ROLE, valueField: MEASURE_ROLE },
  fieldText: { field: ANY_ROLE },
  aiSummary: { scope: { domainGroup: 'data' } },
  iocHeader: { readOnly: { domainGroup: 'interaction' } },
};

function registerDefaultFieldSemantics(): void {
  const entries: ReadonlyArray<readonly [z.ZodType, FieldSemanticMeta]> = [
    [textValueZ, { semanticKind: 'textValue.short', acceptsDynamicText: true }],
    [
      nonEmptyTextValueZ,
      { semanticKind: 'textValue.short', acceptsDynamicText: true, nonEmpty: true },
    ],
    [fieldBindingZ, { semanticKind: 'ref.dataField', domainGroup: 'data', dataSlot: 'main' }],
    [fieldReferenceZ, { semanticKind: 'ref.dataField', domainGroup: 'data', dataSlot: 'main' }],
    [valueFormatPresetZ, { semanticKind: 'format.valuePreset', domainGroup: 'data' }],
    [filterIdRefZ, { semanticKind: 'ref.pageFilter', domainGroup: 'interaction' }],
    [tabIdRefZ, { semanticKind: 'ref.tab', domainGroup: 'interaction' }],
    [metricCodeZ, { semanticKind: 'string.plain', domainGroup: 'identity', nonEmpty: true }],
    [conditionZ, { semanticKind: 'condition.visibility', domainGroup: 'interaction' }],
    [actionsZ, { semanticKind: 'action.interaction', domainGroup: 'interaction' }],
    [componentActionZ, { semanticKind: 'action.interaction', domainGroup: 'interaction' }],
    [chartOptionZ, { semanticKind: 'object.structured', domainGroup: 'internal' }],
  ];
  for (const [schema, meta] of entries) {
    fieldSemanticRegistry.add(schema, meta);
  }
  registerComponentSpecificFieldSemantics();
}

function registerComponentSpecificFieldSemantics(): void {
  const dimensionField: FieldSemanticMeta = {
    semanticKind: 'ref.dataField',
    domainGroup: 'data',
    ...DIMENSION_ROLE,
  };
  const measureField: FieldSemanticMeta = {
    semanticKind: 'ref.dataField',
    domainGroup: 'data',
    ...MEASURE_ROLE,
  };
  const anyRoleField: FieldSemanticMeta = {
    semanticKind: 'ref.dataField',
    domainGroup: 'data',
    ...ANY_ROLE,
  };
  const mapBranchShape = mapChartComponentZ.shape.props.options[0].shape;

  const entries: ReadonlyArray<readonly [z.ZodType, FieldSemanticMeta]> = [
    [
      textComponentZ.shape.props.shape.body,
      { semanticKind: 'textValue.multiline', domainGroup: 'data', acceptsDynamicText: true },
    ],
    [
      aiSummaryComponentZ.shape.props.shape.body,
      { semanticKind: 'textValue.multiline', domainGroup: 'data' },
    ],
    [
      aiSummaryComponentZ.shape.props.shape.promptTemplate,
      { semanticKind: 'textValue.multiline', domainGroup: 'data', nonEmpty: true },
    ],
    [
      pieChartComponentZ.shape.props.options[0].shape.ring,
      { semanticKind: 'number.preset', domainGroup: 'appearance' },
    ],
    [barChartComponentZ.shape.props.shape.seriesField, dimensionField],
    [lineChartComponentZ.shape.props.shape.seriesField, dimensionField],
    [rankingCardComponentZ.shape.props.shape.changeField, measureField],
    [rankingDetailCardComponentZ.shape.props.shape.changeField, measureField],
    [rankingDetailCardComponentZ.shape.props.shape.descriptionField, dimensionField],
    [rankingDetailCardComponentZ.shape.props.shape.semanticDescriptionField, anyRoleField],
    [tableComponentZ.shape.props.shape.rowKey, anyRoleField],
    [tableComponentZ.shape.props.shape.rowKindField, dimensionField],
    [tableComponentZ.shape.props.shape.mergeBy, dimensionField],
    [mapBranchShape.levelField, dimensionField],
    [mapBranchShape.parentField, dimensionField],
    [mapBranchShape.codeField, dimensionField],
  ];
  for (const [schema, meta] of entries) {
    fieldSemanticRegistry.add(schema, meta);
  }
}

registerDefaultFieldSemantics();

interface UnwrappedSchemaInfo {
  core: z.ZodType;
  meta: FieldSemanticMeta;
  deprecated: boolean;
  optional: boolean;
}

interface RawCheckDef {
  check?: string;
  value?: unknown;
  inclusive?: boolean;
  minimum?: unknown;
}

interface StructuralSemantics {
  semanticKind: FieldSemanticKind;
  enumValues?: readonly (string | number)[];
  literalValue?: string | number | boolean;
  min?: number;
  max?: number;
  minItems?: number;
  nonEmpty?: boolean;
}

function mergeSemanticMeta(outer: FieldSemanticMeta, inner?: FieldSemanticMeta): FieldSemanticMeta {
  if (!inner) {
    return outer;
  }
  return { ...inner, ...outer };
}

function isDeprecatedNode(schema: z.ZodType): boolean {
  const globalMeta = z.globalRegistry.get(schema) as { deprecated?: boolean } | undefined;
  return globalMeta?.deprecated === true;
}

function unwrapSingleLayer(schema: z.ZodType): { next: z.ZodType; makesOptional: boolean } | null {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return { next: schema.unwrap() as z.ZodType, makesOptional: true };
  }
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodReadonly) {
    return { next: schema.unwrap() as z.ZodType, makesOptional: false };
  }
  return null;
}

function unwrapSchemaChain(schema: z.ZodType): UnwrappedSchemaInfo {
  let current: z.ZodType = schema;
  let meta: FieldSemanticMeta = {};
  let deprecated = false;
  let optional = false;

  while (true) {
    meta = mergeSemanticMeta(meta, fieldSemanticRegistry.get(current));
    if (isDeprecatedNode(current)) {
      deprecated = true;
    }
    const unwrapped = unwrapSingleLayer(current);
    if (!unwrapped) {
      break;
    }
    if (unwrapped.makesOptional) {
      optional = true;
    }
    current = unwrapped.next;
  }

  return { core: current, meta, deprecated, optional };
}

function isNeverSchema(schema: z.ZodType): boolean {
  return unwrapSchemaChain(schema).core instanceof z.ZodNever;
}

function collectObjectBranches(propsSchema: z.ZodType): z.ZodObject[] {
  if (propsSchema instanceof z.ZodObject) {
    return [propsSchema];
  }
  if (propsSchema instanceof z.ZodUnion) {
    const branches: z.ZodObject[] = [];
    for (const option of propsSchema.options as readonly z.ZodType[]) {
      branches.push(...collectObjectBranches(option));
    }
    return branches;
  }
  return [];
}

function collectPropsFields(
  propsSchema: z.ZodType,
): Map<string, { schema: z.ZodType; optional: boolean }> {
  const branches = collectObjectBranches(propsSchema);
  const collected = new Map<string, { schema: z.ZodType; requiredCount: number }>();

  for (const branch of branches) {
    for (const [key, rawField] of Object.entries(branch.shape)) {
      const fieldSchema = rawField as z.ZodType;
      if (isNeverSchema(fieldSchema)) {
        continue;
      }
      const isRequiredInBranch = !fieldSchema.isOptional();
      const existing = collected.get(key);
      if (!existing) {
        collected.set(key, {
          schema: fieldSchema,
          requiredCount: isRequiredInBranch ? 1 : 0,
        });
        continue;
      }
      if (isRequiredInBranch) {
        existing.requiredCount += 1;
      }
    }
  }

  const fields = new Map<string, { schema: z.ZodType; optional: boolean }>();
  for (const [key, entry] of collected) {
    fields.set(key, {
      schema: entry.schema,
      optional: entry.requiredCount < branches.length,
    });
  }
  return fields;
}

function readCheckDefs(schema: z.ZodType): RawCheckDef[] {
  const checks = (schema.def as { checks?: ReadonlyArray<{ _zod?: { def?: RawCheckDef } }> })
    .checks;
  if (!checks) {
    return [];
  }
  return checks.map((item): RawCheckDef => item._zod?.def ?? {});
}

function resolveNumericBound(
  value: unknown,
  isInt: boolean,
  exclusiveDelta: 1 | -1,
  inclusive?: boolean,
): number | undefined {
  if (typeof value !== 'number') {
    return undefined;
  }
  if (inclusive) {
    return value;
  }
  return isInt ? value + exclusiveDelta : undefined;
}

function extractNumberBounds(schema: z.ZodNumber): { min?: number; max?: number } {
  let min: number | undefined;
  let max: number | undefined;

  for (const check of readCheckDefs(schema)) {
    if (check.check === 'greater_than') {
      const bound = resolveNumericBound(check.value, schema.isInt, 1, check.inclusive);
      if (bound !== undefined) {
        min = min === undefined ? bound : Math.max(min, bound);
      }
      continue;
    }
    if (check.check === 'less_than') {
      const bound = resolveNumericBound(check.value, schema.isInt, -1, check.inclusive);
      if (bound !== undefined) {
        max = max === undefined ? bound : Math.min(max, bound);
      }
    }
  }

  return { min, max };
}

function extractMinItems(schema: z.ZodType): number | undefined {
  for (const check of readCheckDefs(schema)) {
    if (check.check === 'min_length' && typeof check.minimum === 'number') {
      return check.minimum;
    }
  }
  return undefined;
}

function classifyEnumValues(values: readonly (string | number)[]): StructuralSemantics {
  return {
    semanticKind: values.length <= SHORT_ENUM_MAX_ITEMS ? 'enum.short' : 'enum.long',
    enumValues: Object.freeze([...values]),
  };
}

function isStringOrNumber(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

function isPrimitiveLiteral(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function extractLiteralUnionValues(
  schema: z.ZodUnion<readonly z.ZodType[]>,
): readonly (string | number)[] | undefined {
  const values: Array<string | number> = [];
  for (const option of schema.options) {
    if (!(option instanceof z.ZodLiteral) || option.values.size !== 1) {
      return undefined;
    }
    if (!isStringOrNumber(option.value)) {
      return undefined;
    }
    values.push(option.value);
  }
  return values.length > 0 ? values : undefined;
}

function inferLiteralSemantics(schema: z.ZodLiteral, optional: boolean): StructuralSemantics {
  if (schema.values.size === 1 && isPrimitiveLiteral(schema.value)) {
    if (optional) {
      return { semanticKind: 'toggle.optionalLiteral', literalValue: schema.value };
    }
    if (isStringOrNumber(schema.value)) {
      return classifyEnumValues([schema.value]);
    }
    return { semanticKind: 'toggle.boolean' };
  }
  const enumValues = [...schema.values].filter(isStringOrNumber);
  if (enumValues.length > 0) {
    return classifyEnumValues(enumValues);
  }
  return { semanticKind: 'object.structured' };
}

function inferStructuralSemantics(core: z.ZodType, optional: boolean): StructuralSemantics {
  if (core instanceof z.ZodBoolean) {
    return { semanticKind: 'toggle.boolean' };
  }
  if (core instanceof z.ZodLiteral) {
    return inferLiteralSemantics(core, optional);
  }
  if (core instanceof z.ZodEnum) {
    const values = (core.options as readonly unknown[]).filter(isStringOrNumber);
    return classifyEnumValues(values);
  }
  if (core instanceof z.ZodNumber) {
    return { semanticKind: 'number.bounded', ...extractNumberBounds(core) };
  }
  if (core instanceof z.ZodArray) {
    return { semanticKind: 'collection.ordered', minItems: extractMinItems(core) };
  }
  if (core instanceof z.ZodString) {
    const nonEmpty = core.minLength !== null && core.minLength >= 1 ? true : undefined;
    return { semanticKind: 'string.plain', nonEmpty };
  }
  if (core instanceof z.ZodUnion) {
    const literalValues = extractLiteralUnionValues(core as z.ZodUnion<readonly z.ZodType[]>);
    if (literalValues) {
      return classifyEnumValues(literalValues);
    }
  }
  return { semanticKind: 'object.structured' };
}

const DEFAULT_DOMAIN_GROUP_BY_KIND: Readonly<Record<FieldSemanticKind, FieldDomainGroup>> = {
  'condition.visibility': 'interaction',
  'action.interaction': 'interaction',
  'ref.pageFilter': 'interaction',
  'ref.tab': 'interaction',
  'ref.pageAsset': 'interaction',
  'ref.dataField': 'data',
  'format.valuePreset': 'data',
  'collection.ordered': 'data',
  'number.bounded': 'data',
  'object.structured': 'data',
  'toggle.boolean': 'appearance',
  'toggle.optionalLiteral': 'appearance',
  'enum.short': 'appearance',
  'enum.long': 'appearance',
  'number.preset': 'appearance',
  'textValue.short': 'data',
  'textValue.multiline': 'data',
  'string.plain': 'data',
};

function resolveDomainGroup(
  key: string,
  semanticKind: FieldSemanticKind,
  deprecated: boolean,
  explicit?: FieldDomainGroup,
): FieldDomainGroup {
  if (deprecated) {
    return 'internal';
  }
  if (explicit) {
    return explicit;
  }
  if (IDENTITY_KEYS.has(key)) {
    return 'identity';
  }
  if (INTERACTION_KEYS.has(key)) {
    return 'interaction';
  }
  if (APPEARANCE_KEYS.has(key)) {
    return 'appearance';
  }
  return DEFAULT_DOMAIN_GROUP_BY_KIND[semanticKind];
}

function buildFieldEntry(
  componentType: ComponentType,
  key: string,
  fieldSchema: z.ZodType,
  optional: boolean,
): ComponentFieldManifestEntry {
  const unwrapped = unwrapSchemaChain(fieldSchema);
  const override = COMPONENT_FIELD_OVERRIDES[componentType]?.[key];
  const mergedMeta = mergeSemanticMeta(override ?? {}, unwrapped.meta);
  const structural = inferStructuralSemantics(unwrapped.core, optional);
  const semanticKind = mergedMeta.semanticKind ?? structural.semanticKind;
  const domainGroup = resolveDomainGroup(
    key,
    semanticKind,
    unwrapped.deprecated,
    mergedMeta.domainGroup,
  );

  const entry: ComponentFieldManifestEntry = {
    key,
    semanticKind,
    domainGroup,
    optional,
  };
  assignOptionalEntryFields(entry, structural, mergedMeta, unwrapped.deprecated);
  return Object.freeze(entry);
}

function assignOptionalEntryFields(
  entry: ComponentFieldManifestEntry,
  structural: StructuralSemantics,
  meta: FieldSemanticMeta,
  deprecated: boolean,
): void {
  if (structural.enumValues !== undefined) {
    entry.enumValues = structural.enumValues;
  }
  if (structural.literalValue !== undefined) {
    entry.literalValue = structural.literalValue;
  }
  if (structural.min !== undefined) {
    entry.min = structural.min;
  }
  if (structural.max !== undefined) {
    entry.max = structural.max;
  }
  if (structural.minItems !== undefined) {
    entry.minItems = structural.minItems;
  }
  if (meta.fieldRole !== undefined) {
    entry.fieldRole = meta.fieldRole;
  }
  if (meta.dataSlot !== undefined) {
    entry.dataSlot = meta.dataSlot;
  }
  if (meta.acceptsDynamicText === true) {
    entry.acceptsDynamicText = true;
  }
  if (meta.nonEmpty === true || structural.nonEmpty === true) {
    entry.nonEmpty = true;
  }
  if (deprecated) {
    entry.deprecated = true;
  }
}

/**
 * 从全部 20 类组件的 Zod 定义与 `fieldSemanticRegistry` 派生纯领域字段清单，
 * 保证与 `pageSchema` 组件 `props` 严格 1:1 对齐。
 */
export function buildComponentFieldManifest(): ComponentFieldManifest {
  const manifest = {} as Record<
    ComponentType,
    Readonly<Record<string, ComponentFieldManifestEntry>>
  >;

  for (const componentSchema of componentSchemas) {
    const componentType = componentSchema.shape.type.value as ComponentType;
    const propsFields = collectPropsFields(componentSchema.shape.props as z.ZodType);
    const entries: Record<string, ComponentFieldManifestEntry> = {};

    for (const [key, { schema, optional }] of propsFields) {
      entries[key] = buildFieldEntry(componentType, key, schema, optional);
    }

    manifest[componentType] = Object.freeze(entries);
  }

  return Object.freeze(manifest);
}

export const componentFieldManifest: ComponentFieldManifest = buildComponentFieldManifest();
