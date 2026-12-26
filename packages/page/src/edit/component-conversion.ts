/**
 * 组件形态转换纯函数算子：严格区分「新建推荐」与「编辑期形态转换」。
 *
 * 转换以原组件已绑定的语义槽位（主分类维度、分组维度 seriesField、已选度量/常量系列、
 * 自定义标签、展示格式、标题、动作与双轴/空态策略）为唯一起点，绝不把页面数据源中
 * 未被原组件选中的维度或度量混入转换结果；仅当目标形态存在原组件未覆盖的必填槽位时，
 * 才从页面数据源结果字段契约补齐最小必填字段，并明确记录所有被丢弃或裁剪的旧属性。
 */
import { componentCatalogEntry } from '../components/component-catalog';
import {
  type BoundDimensionSlot,
  bindingIdentity,
  CONSTANT_PRESENTATION_KEYS,
  cloneJson,
  type ExtractedComponentSemantics,
  type ExtractedMeasureSlot,
  extractFieldId,
  extractSemantics,
  flattenTableLeafColumns,
  isNonEmptyTextValue,
  isPlainRecord,
  stripBindingMatch,
} from './component-conversion-extract';

export const CONVERTIBLE_DATA_COMPONENTS = [
  'metricCard',
  'barChart',
  'lineChart',
  'pieChart',
  'table',
  'gauge',
  'keyValuePanel',
  'categoryBreakdown',
  'rankingCard',
  'rankingDetailCard',
] as const;

export type ConvertibleDataComponentType = (typeof CONVERTIBLE_DATA_COMPONENTS)[number];

export interface ComponentConversionField {
  role: string;
  type?: string;
  label?: string;
  unit?: string;
  currency?: string;
  queryField?: string;
}

export interface ComponentConversionInput {
  fromType: string;
  fromProps: Record<string, unknown>;
  toType: ConvertibleDataComponentType;
  fields: Readonly<Record<string, ComponentConversionField>>;
  rowCount?: number;
}

export type ComponentConversionErrorCode =
  | 'TYPE_CHANGE_UNSUPPORTED'
  | 'COMPONENT_SHAPE_MISMATCH'
  | 'INCOMPATIBLE_LINE_AXES'
  | 'MULTIPLE_CONSTANT_SERIES'
  | 'CONSTANT_VALUE_UNSUPPORTED';

export type ComponentConversionResult =
  | {
      ok: true;
      type: ConvertibleDataComponentType;
      props: Record<string, unknown>;
      droppedProps: string[];
    }
  | {
      ok: false;
      code: ComponentConversionErrorCode;
      message: string;
    };

const CONVERTIBLE_SET: ReadonlySet<string> = new Set(CONVERTIBLE_DATA_COMPONENTS);

const ACTIONS_SUPPORTED_TYPES: ReadonlySet<ConvertibleDataComponentType> = new Set([
  'barChart',
  'lineChart',
  'pieChart',
  'gauge',
  'metricCard',
  'rankingCard',
  'table',
]);

const EMPTY_BEHAVIOR_SUPPORTED_TYPES: ReadonlySet<ConvertibleDataComponentType> = new Set([
  'barChart',
  'lineChart',
  'pieChart',
  'gauge',
]);

const SINGLE_MEASURE_TARGETS: ReadonlySet<ConvertibleDataComponentType> = new Set([
  'pieChart',
  'gauge',
  'rankingCard',
  'rankingDetailCard',
]);

const DIMENSIONLESS_TARGETS: ReadonlySet<ConvertibleDataComponentType> = new Set([
  'metricCard',
  'gauge',
]);

export function isConvertibleDataComponentType(
  value: string,
): value is ConvertibleDataComponentType {
  return CONVERTIBLE_SET.has(value);
}

function compatibleLineAxes(
  fromProps: Record<string, unknown>,
  toType: ConvertibleDataComponentType,
): boolean {
  if (toType !== 'lineChart' || fromProps.dualAxis !== true || !Array.isArray(fromProps.series)) {
    return true;
  }
  return fromProps.series.every((source: unknown, index): boolean => {
    const axis = isPlainRecord(source) ? source.axis : undefined;
    return axis === undefined || axis === (index === 0 ? 'primary' : 'secondary');
  });
}

function validateConstantAndAxisConstraints(
  fromProps: Record<string, unknown>,
  toType: ConvertibleDataComponentType,
  measures: readonly ExtractedMeasureSlot[],
): Extract<ComponentConversionResult, { ok: false }> | null {
  if (!compatibleLineAxes(fromProps, toType)) {
    return {
      ok: false,
      code: 'INCOMPATIBLE_LINE_AXES',
      message: '目标折线图不能保留当前主次轴分配，未修改图表',
    };
  }
  if (!measures.some((item): boolean => item.hasConstantValue)) {
    return null;
  }
  if (toType === 'barChart' || toType === 'lineChart') {
    return null;
  }
  if (toType === 'pieChart' || toType === 'gauge') {
    return measures.length === 1
      ? null
      : {
          ok: false,
          code: 'MULTIPLE_CONSTANT_SERIES',
          message: '目标图表只有一个数值入口，不能直接保留多个含常量的系列，未修改图表',
        };
  }
  return {
    ok: false,
    code: 'CONSTANT_VALUE_UNSUPPORTED',
    message: '目标组件不能保留当前常量取值，未修改图表',
  };
}

function validateTargetRowGate(
  toType: ConvertibleDataComponentType,
  dimensionCount: number,
  hasConstantsOnly: boolean,
  rowCount?: number,
): Extract<ComponentConversionResult, { ok: false }> | null {
  if (hasConstantsOnly && toType === 'gauge' && rowCount === undefined) {
    return null;
  }
  const entry = componentCatalogEntry(toType);
  const maxRows = entry.authoringShape.maxRows;
  if (maxRows !== undefined && rowCount === undefined) {
    return {
      ok: false,
      code: 'COMPONENT_SHAPE_MISMATCH',
      message: `行数未经真实执行证明，无法满足数据形状「${entry.dataShape}」的行数约束`,
    };
  }
  if (maxRows !== undefined && rowCount !== undefined && rowCount > maxRows) {
    return {
      ok: false,
      code: 'COMPONENT_SHAPE_MISMATCH',
      message: `数据形状「${entry.dataShape}」不满足：结果有 ${rowCount} 行，机器判读上限为 ${maxRows} 行`,
    };
  }
  if (toType === 'metricCard' && dimensionCount > 0 && rowCount !== 1) {
    return {
      ok: false,
      code: 'COMPONENT_SHAPE_MISMATCH',
      message: `数据形状「${entry.dataShape}」不满足：多行带维度结果不能无条件折叠为指标卡`,
    };
  }
  return null;
}

function fieldLabelOf(
  fields: Readonly<Record<string, ComponentConversionField>>,
  binding: unknown,
): string {
  const id = extractFieldId(binding);
  return id === undefined ? '数值' : (fields[id]?.label ?? id);
}

function resolvePrimaryDimension(
  semantics: ExtractedComponentSemantics,
  toType: ConvertibleDataComponentType,
  dimensions: ReadonlyArray<readonly [string, ComponentConversionField]>,
): BoundDimensionSlot | undefined {
  if (semantics.primaryDimension !== undefined) {
    return {
      ...semantics.primaryDimension,
      binding: stripBindingMatch(semantics.primaryDimension.binding),
    };
  }
  if (dimensions.length === 0) {
    return undefined;
  }
  if (toType === 'lineChart') {
    const timeDim = dimensions.find(
      ([, def]): boolean => def.type === 'date' || def.type === 'datetime',
    );
    return { binding: (timeDim ?? dimensions[0])[0] };
  }
  return { binding: dimensions[0][0] };
}

function resolveMeasureSlots(
  semantics: ExtractedComponentSemantics,
  toType: ConvertibleDataComponentType,
  measures: ReadonlyArray<readonly [string, ComponentConversionField]>,
): ExtractedMeasureSlot[] {
  if (semantics.measures.length > 0) {
    return semantics.measures;
  }
  if (measures.length === 0) {
    return [];
  }
  const sourceEntries = SINGLE_MEASURE_TARGETS.has(toType) ? measures.slice(0, 1) : measures;
  return sourceEntries.map(
    ([id, def]): ExtractedMeasureSlot => ({
      hasConstantValue: false,
      field: id,
      label: def.label ?? id,
      labelExplicit: false,
      barExtras: {},
    }),
  );
}

function copyDefinedProps(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  keys: readonly string[],
): void {
  for (const key of keys) {
    if (source[key] !== undefined) {
      target[key] = cloneJson(source[key]);
    }
  }
}

function resolveCartesianSeriesLabel(
  slot: ExtractedMeasureSlot,
  fromType: ConvertibleDataComponentType,
  fields: Readonly<Record<string, ComponentConversionField>>,
  binding: unknown,
): unknown {
  if (slot.label !== undefined) {
    return cloneJson(slot.label);
  }
  if (fromType === 'barChart' || fromType === 'lineChart') {
    return undefined;
  }
  return fieldLabelOf(fields, binding);
}

function buildCartesianSeriesItem(
  slot: ExtractedMeasureSlot,
  fromType: ConvertibleDataComponentType,
  fields: Readonly<Record<string, ComponentConversionField>>,
): Record<string, unknown> {
  if (slot.hasConstantValue) {
    const out: Record<string, unknown> = { value: cloneJson(slot.value) };
    copyDefinedProps(slot as unknown as Record<string, unknown>, out, [
      'label',
      'visibleWhen',
      ...CONSTANT_PRESENTATION_KEYS,
    ]);
    return out;
  }
  const binding = stripBindingMatch(slot.field);
  const out: Record<string, unknown> = { field: binding };
  const label = resolveCartesianSeriesLabel(slot, fromType, fields, binding);
  if (label !== undefined) {
    out.label = label;
  }
  copyDefinedProps(slot as unknown as Record<string, unknown>, out, [
    'unit',
    'visibleWhen',
    'tooltip',
  ]);
  return out;
}

function canPreserveSeriesField(
  groupingDim: BoundDimensionSlot,
  axisBinding: unknown,
  measures: readonly ExtractedMeasureSlot[],
  fromProps: Record<string, unknown>,
): boolean {
  if (measures.length !== 1 || measures[0].hasConstantValue) {
    return false;
  }
  if (fromProps.dualAxis === true) {
    return false;
  }
  return bindingIdentity(groupingDim.binding) !== bindingIdentity(axisBinding);
}

interface CartesianTargetContext {
  toType: 'barChart' | 'lineChart';
  fromType: ConvertibleDataComponentType;
  fromProps: Record<string, unknown>;
  primaryDim: BoundDimensionSlot;
  groupingDim?: BoundDimensionSlot;
  measures: readonly ExtractedMeasureSlot[];
  fields: Readonly<Record<string, ComponentConversionField>>;
}

function buildCartesianTargetProps(ctx: CartesianTargetContext): Record<string, unknown> {
  const { toType, fromType, fromProps, primaryDim, groupingDim, measures, fields } = ctx;
  const axisKey = toType === 'lineChart' ? 'xField' : 'categoryField';
  const axisBinding = stripBindingMatch(primaryDim.binding);
  const props: Record<string, unknown> = {};
  copyDefinedProps(fromProps, props, ['title']);
  props[axisKey] = axisBinding;
  if (groupingDim && canPreserveSeriesField(groupingDim, axisBinding, measures, fromProps)) {
    props.seriesField = stripBindingMatch(groupingDim.binding);
  }
  props.series = measures.map(
    (slot): Record<string, unknown> => buildCartesianSeriesItem(slot, fromType, fields),
  );
  if (fromProps.dualAxis !== undefined && props.seriesField === undefined) {
    props.dualAxis = fromProps.dualAxis;
  }
  copyDefinedProps(fromProps, props, [
    'emptyBehavior',
    'categoryLabels',
    'showValueLabels',
    'actions',
  ]);
  return props;
}

function assignSingleValueMeasure(
  props: Record<string, unknown>,
  slot: ExtractedMeasureSlot,
  allowFieldUnitAndLabel: boolean,
): void {
  if (slot.hasConstantValue) {
    props.value = cloneJson(slot.value);
    copyDefinedProps(slot as unknown as Record<string, unknown>, props, CONSTANT_PRESENTATION_KEYS);
    if (allowFieldUnitAndLabel && slot.label !== undefined) {
      props.label = cloneJson(slot.label);
    }
    return;
  }
  props.valueField = stripBindingMatch(slot.field);
  if (!allowFieldUnitAndLabel) {
    return;
  }
  if (slot.unit !== undefined) {
    props.unit = cloneJson(slot.unit);
  }
  if (slot.labelExplicit && slot.label !== undefined) {
    props.label = cloneJson(slot.label);
  }
}

function collectBoundColumns(
  semantics: ExtractedComponentSemantics,
  fields: Readonly<Record<string, ComponentConversionField>>,
  scalars: ReadonlyArray<readonly [string, ComponentConversionField]>,
): Array<{ binding: unknown; label: unknown; unit?: unknown }> {
  const seen = new Set<string>();
  const list: Array<{ binding: unknown; label: unknown; unit?: unknown }> = [];
  const pushDim = (slot?: BoundDimensionSlot): void => {
    if (!slot) {
      return;
    }
    const clean = stripBindingMatch(slot.binding);
    const key = bindingIdentity(clean);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    list.push({
      binding: clean,
      label: isNonEmptyTextValue(slot.label) ? cloneJson(slot.label) : fieldLabelOf(fields, clean),
    });
  };
  pushDim(semantics.primaryDimension);
  pushDim(semantics.groupingDimension);
  for (const extra of semantics.extraDimensions) {
    pushDim(extra);
  }
  for (const measure of semantics.measures) {
    if (measure.hasConstantValue || measure.field === undefined) {
      continue;
    }
    const clean = stripBindingMatch(measure.field);
    const key = bindingIdentity(clean);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    list.push({
      binding: clean,
      label: isNonEmptyTextValue(measure.label)
        ? cloneJson(measure.label)
        : fieldLabelOf(fields, clean),
      ...(measure.unit !== undefined ? { unit: cloneJson(measure.unit) } : {}),
    });
  }
  return list.length > 0
    ? list
    : scalars.map(([id, def]): { binding: unknown; label: unknown } => ({
        binding: id,
        label: def.label ?? id,
      }));
}

function buildTableOrKeyValueProps(
  toType: 'table' | 'keyValuePanel',
  fromType: ConvertibleDataComponentType,
  fromProps: Record<string, unknown>,
  semantics: ExtractedComponentSemantics,
  fields: Readonly<Record<string, ComponentConversionField>>,
  scalars: ReadonlyArray<readonly [string, ComponentConversionField]>,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  copyDefinedProps(fromProps, props, ['title']);
  if (toType === 'table' && fromType === 'keyValuePanel' && Array.isArray(fromProps.items)) {
    props.columns = fromProps.items.filter(isPlainRecord).map(
      (item): Record<string, unknown> => ({
        field: cloneJson(item.field),
        title: cloneJson(item.label),
        ...(item.unit !== undefined ? { unit: cloneJson(item.unit) } : {}),
      }),
    );
  } else if (toType === 'keyValuePanel' && fromType === 'table') {
    props.items = flattenTableLeafColumns(fromProps.columns).map(
      (col): Record<string, unknown> => ({
        label: isNonEmptyTextValue(col.title)
          ? cloneJson(col.title)
          : fieldLabelOf(fields, col.field),
        field: cloneJson(col.field),
        ...(col.unit !== undefined ? { unit: cloneJson(col.unit) } : {}),
      }),
    );
  } else {
    const cols = collectBoundColumns(semantics, fields, scalars);
    props[toType === 'table' ? 'columns' : 'items'] = cols.map(
      (entry): Record<string, unknown> =>
        toType === 'table'
          ? {
              field: entry.binding,
              title: entry.label,
              ...(entry.unit !== undefined ? { unit: entry.unit } : {}),
            }
          : {
              label: entry.label,
              field: entry.binding,
              ...(entry.unit !== undefined ? { unit: entry.unit } : {}),
            },
    );
  }
  if (toType === 'table') {
    copyDefinedProps(fromProps, props, ['actions']);
  }
  return props;
}

interface NonCartesianContext {
  fromType: ConvertibleDataComponentType;
  fromProps: Record<string, unknown>;
  primaryDim?: BoundDimensionSlot;
  measures: readonly ExtractedMeasureSlot[];
  fields: Readonly<Record<string, ComponentConversionField>>;
}

type NonCartesianTarget = Exclude<
  ConvertibleDataComponentType,
  'barChart' | 'lineChart' | 'table' | 'keyValuePanel'
>;

function populateRankingProps(
  props: Record<string, unknown>,
  ctx: NonCartesianContext,
  withMetricLabel: boolean,
): void {
  props.nameField = stripBindingMatch(ctx.primaryDim?.binding);
  props.valueField = stripBindingMatch(ctx.measures[0].field);
  if (
    withMetricLabel &&
    ctx.measures[0].labelExplicit &&
    isNonEmptyTextValue(ctx.measures[0].label)
  ) {
    props.metricLabel = cloneJson(ctx.measures[0].label);
  }
  const fromRanking = ctx.fromType === 'rankingCard' || ctx.fromType === 'rankingDetailCard';
  if (fromRanking && ctx.fromProps.changeField !== undefined) {
    props.changeField = cloneJson(ctx.fromProps.changeField);
  }
}

function populateCategoryBreakdownProps(
  props: Record<string, unknown>,
  ctx: NonCartesianContext,
): void {
  props.categoryField = stripBindingMatch(ctx.primaryDim?.binding);
  if (isNonEmptyTextValue(ctx.primaryDim?.label)) {
    props.categoryLabel = cloneJson(ctx.primaryDim?.label);
  }
  props.columns = ctx.measures.map((slot): Record<string, unknown> => {
    const binding = stripBindingMatch(slot.field);
    return {
      label: isNonEmptyTextValue(slot.label)
        ? cloneJson(slot.label)
        : fieldLabelOf(ctx.fields, binding),
      field: binding,
    };
  });
}

function populateMetricCardProps(props: Record<string, unknown>, ctx: NonCartesianContext): void {
  const rows = ctx.measures.map((slot): Record<string, unknown> => {
    const binding =
      ctx.fromType === 'metricCard' ? cloneJson(slot.field) : stripBindingMatch(slot.field);
    return {
      label: isNonEmptyTextValue(slot.label)
        ? cloneJson(slot.label)
        : fieldLabelOf(ctx.fields, binding),
      valueField: binding,
      ...(slot.unit !== undefined ? { unit: cloneJson(slot.unit) } : {}),
    };
  });
  props.variant = rows.length === 1 ? 'primaryDetail' : 'compactStack';
  props.rows = rows;
}

const NON_CARTESIAN_POPULATORS: Readonly<
  Record<NonCartesianTarget, (props: Record<string, unknown>, ctx: NonCartesianContext) => void>
> = {
  pieChart: (props, ctx): void => {
    props.categoryField = stripBindingMatch(ctx.primaryDim?.binding);
    assignSingleValueMeasure(props, ctx.measures[0], false);
  },
  gauge: (props, ctx): void => {
    assignSingleValueMeasure(props, ctx.measures[0], true);
  },
  rankingCard: (props, ctx): void => populateRankingProps(props, ctx, false),
  rankingDetailCard: (props, ctx): void => populateRankingProps(props, ctx, true),
  categoryBreakdown: populateCategoryBreakdownProps,
  metricCard: populateMetricCardProps,
};

function buildNonCartesianTargetProps(
  toType: NonCartesianTarget,
  ctx: NonCartesianContext,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  copyDefinedProps(ctx.fromProps, props, ['title']);
  NON_CARTESIAN_POPULATORS[toType](props, ctx);
  if (EMPTY_BEHAVIOR_SUPPORTED_TYPES.has(toType)) {
    copyDefinedProps(ctx.fromProps, props, ['emptyBehavior']);
  }
  if (ACTIONS_SUPPORTED_TYPES.has(toType)) {
    copyDefinedProps(ctx.fromProps, props, ['actions']);
  }
  return props;
}

function addConsumedDimensionAndMeasureKeys(
  consumed: Set<string>,
  toType: ConvertibleDataComponentType,
  toProps: Record<string, unknown>,
  semantics: ExtractedComponentSemantics,
): void {
  if (!DIMENSIONLESS_TARGETS.has(toType) && semantics.primaryDimension?.sourceKey !== undefined) {
    consumed.add(semantics.primaryDimension.sourceKey);
  }
  const keptSeriesField =
    (toType === 'barChart' || toType === 'lineChart') && toProps.seriesField !== undefined;
  if (keptSeriesField && semantics.groupingDimension?.sourceKey !== undefined) {
    consumed.add(semantics.groupingDimension.sourceKey);
  }
  if (semantics.measureSourceKey !== undefined) {
    consumed.add(semantics.measureSourceKey);
  }
  if (semantics.measures[0]?.hasConstantValue && ('series' in toProps || 'value' in toProps)) {
    for (const key of CONSTANT_PRESENTATION_KEYS) {
      consumed.add(key);
    }
  }
}

function addConsumedLabelAndUnitKeys(
  consumed: Set<string>,
  fromType: ConvertibleDataComponentType,
  fromProps: Record<string, unknown>,
  toType: ConvertibleDataComponentType,
  semantics: ExtractedComponentSemantics,
): void {
  const targetKeepsMeasureLabel = toType !== 'pieChart' && toType !== 'rankingCard';
  if (semantics.metricLabelConsumedCandidate && targetKeepsMeasureLabel) {
    consumed.add('metricLabel');
  }
  if (fromType === 'gauge' && targetKeepsMeasureLabel) {
    consumed.add('label');
  }
  if (fromType === 'gauge' && !SINGLE_MEASURE_TARGETS.has(toType)) {
    consumed.add('unit');
  }
  if (
    fromType === 'categoryBreakdown' &&
    toType === 'table' &&
    isNonEmptyTextValue(fromProps.categoryLabel)
  ) {
    consumed.add('categoryLabel');
  }
}

function collectCroppedMeasurePaths(
  toType: ConvertibleDataComponentType,
  semantics: ExtractedComponentSemantics,
): string[] {
  if (!SINGLE_MEASURE_TARGETS.has(toType) || semantics.measures.length <= 1) {
    return [];
  }
  const containerKey = semantics.measureSourceKey ?? 'series';
  const paths: string[] = [];
  for (let index = 1; index < semantics.measures.length; index++) {
    paths.push(`props.${containerKey}[${index}]`);
  }
  return paths;
}

function collectDroppedBarSeriesExtras(
  fromType: ConvertibleDataComponentType,
  toType: ConvertibleDataComponentType,
  toProps: Record<string, unknown>,
  semantics: ExtractedComponentSemantics,
): string[] {
  if (fromType !== 'barChart' || toType === 'barChart') {
    return [];
  }
  const keptCount = SINGLE_MEASURE_TARGETS.has(toType) ? 1 : semantics.measures.length;
  const preserveAxisImplicitly = toType === 'lineChart' && toProps.dualAxis === true;
  const paths: string[] = [];
  for (let index = 0; index < keptCount && index < semantics.measures.length; index++) {
    for (const extraKey of Object.keys(semantics.measures[index].barExtras)) {
      if (extraKey === 'axis' && preserveAxisImplicitly) {
        continue;
      }
      paths.push(`props.series[${index}].${extraKey}`);
    }
  }
  return paths;
}

function computeDroppedProps(
  fromType: ConvertibleDataComponentType,
  fromProps: Record<string, unknown>,
  toType: ConvertibleDataComponentType,
  toProps: Record<string, unknown>,
  semantics: ExtractedComponentSemantics,
): string[] {
  const consumed = new Set<string>(Object.keys(toProps));
  addConsumedDimensionAndMeasureKeys(consumed, toType, toProps, semantics);
  addConsumedLabelAndUnitKeys(consumed, fromType, fromProps, toType, semantics);

  const topDropped = Object.keys(fromProps)
    .filter((key): boolean => !consumed.has(key))
    .map((key): string => `props.${key}`);
  return [
    ...new Set([
      ...topDropped,
      ...collectCroppedMeasurePaths(toType, semantics),
      ...collectDroppedBarSeriesExtras(fromType, toType, toProps, semantics),
    ]),
  ].sort();
}

function checkPreConversionGates(
  fromProps: Record<string, unknown>,
  toType: ConvertibleDataComponentType,
  semantics: ExtractedComponentSemantics,
  dimensionCount: number,
  rowCount?: number,
): Extract<ComponentConversionResult, { ok: false }> | null {
  const constantOrAxisError = validateConstantAndAxisConstraints(
    fromProps,
    toType,
    semantics.measures,
  );
  if (constantOrAxisError) {
    return constantOrAxisError;
  }
  const hasConstantsOnly =
    semantics.measures.length > 0 &&
    semantics.measures.every((slot): boolean => slot.hasConstantValue);
  return validateTargetRowGate(toType, dimensionCount, hasConstantsOnly, rowCount);
}

function convertToTableOrKeyValue(
  toType: 'table' | 'keyValuePanel',
  fromType: ConvertibleDataComponentType,
  fromProps: Record<string, unknown>,
  semantics: ExtractedComponentSemantics,
  fields: Readonly<Record<string, ComponentConversionField>>,
  scalars: ReadonlyArray<readonly [string, ComponentConversionField]>,
): ComponentConversionResult {
  if (scalars.length === 0) {
    return {
      ok: false,
      code: 'COMPONENT_SHAPE_MISMATCH',
      message: '数据源不含可用的维度或度量标量字段',
    };
  }
  const toProps = buildTableOrKeyValueProps(
    toType,
    fromType,
    fromProps,
    semantics,
    fields,
    scalars,
  );
  return {
    ok: true,
    type: toType,
    props: toProps,
    droppedProps: computeDroppedProps(fromType, fromProps, toType, toProps, semantics),
  };
}

export function convertDataComponentProps(
  input: ComponentConversionInput,
): ComponentConversionResult {
  const { fromType, fromProps, toType, fields, rowCount } = input;
  if (!isConvertibleDataComponentType(fromType) || !isConvertibleDataComponentType(toType)) {
    return {
      ok: false,
      code: 'TYPE_CHANGE_UNSUPPORTED',
      message: '该组件类型不支持形态转换',
    };
  }
  if (fromType === toType) {
    return { ok: true, type: toType, props: cloneJson(fromProps), droppedProps: [] };
  }

  const scalars = Object.entries(fields).filter(
    ([, def]): boolean => def.role === 'dimension' || def.role === 'measure',
  );
  const dimensions = scalars.filter(([, def]): boolean => def.role === 'dimension');
  const measures = scalars.filter(([, def]): boolean => def.role === 'measure');
  const semantics = extractSemantics(fromType, fromProps, fields);

  const gateError = checkPreConversionGates(
    fromProps,
    toType,
    semantics,
    dimensions.length,
    rowCount,
  );
  if (gateError) {
    return gateError;
  }

  if (toType === 'table' || toType === 'keyValuePanel') {
    return convertToTableOrKeyValue(toType, fromType, fromProps, semantics, fields, scalars);
  }

  const resolvedDim = DIMENSIONLESS_TARGETS.has(toType)
    ? undefined
    : resolvePrimaryDimension(semantics, toType, dimensions);
  if (!DIMENSIONLESS_TARGETS.has(toType) && resolvedDim === undefined) {
    return {
      ok: false,
      code: 'COMPONENT_SHAPE_MISMATCH',
      message: '目标组件要求至少 1 个维度字段，当前数据源不含维度字段',
    };
  }
  const resolvedMeasures = resolveMeasureSlots(semantics, toType, measures);
  if (resolvedMeasures.length === 0) {
    return {
      ok: false,
      code: 'COMPONENT_SHAPE_MISMATCH',
      message: '目标组件要求至少 1 个度量字段，当前数据源不含度量字段',
    };
  }

  const toProps =
    toType === 'barChart' || toType === 'lineChart'
      ? buildCartesianTargetProps({
          toType,
          fromType,
          fromProps,
          primaryDim: resolvedDim as BoundDimensionSlot,
          groupingDim: semantics.groupingDimension,
          measures: resolvedMeasures,
          fields,
        })
      : buildNonCartesianTargetProps(toType, {
          fromType,
          fromProps,
          primaryDim: resolvedDim,
          measures: resolvedMeasures,
          fields,
        });

  return {
    ok: true,
    type: toType,
    props: toProps,
    droppedProps: computeDroppedProps(fromType, fromProps, toType, toProps, semantics),
  };
}
