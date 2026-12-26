/**
 * 组件形态转换的语义槽位提取层：仅从原组件已声明属性中读取已选维度、分组维度与度量/常量系列。
 */
import type {
  ComponentConversionField,
  ConvertibleDataComponentType,
} from './component-conversion';

export const BAR_ONLY_SERIES_KEYS = [
  'kind',
  'axis',
  'role',
  'stackOrder',
  'markerColorRule',
  'aggregate',
] as const;

export const CONSTANT_PRESENTATION_KEYS = ['format', 'unit', 'currency', 'missingText'] as const;

export interface BoundDimensionSlot {
  binding: unknown;
  label?: unknown;
  sourceKey?: string;
}

export interface ExtractedMeasureSlot {
  hasConstantValue: boolean;
  field?: unknown;
  value?: unknown;
  label?: unknown;
  labelExplicit: boolean;
  format?: unknown;
  unit?: unknown;
  currency?: unknown;
  missingText?: unknown;
  visibleWhen?: unknown;
  tooltip?: unknown;
  barExtras: Record<string, unknown>;
}

export interface ExtractedComponentSemantics {
  primaryDimension?: BoundDimensionSlot;
  groupingDimension?: BoundDimensionSlot;
  extraDimensions: BoundDimensionSlot[];
  measures: ExtractedMeasureSlot[];
  measureSourceKey?: string;
  metricLabelConsumedCandidate: boolean;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function cloneJson<T>(value: T): T {
  if (value === undefined) {
    return value;
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function isNonEmptyTextValue(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  return isPlainRecord(value);
}

export function extractFieldId(binding: unknown): string | undefined {
  if (typeof binding === 'string') {
    return binding;
  }
  if (!isPlainRecord(binding)) {
    return undefined;
  }
  if (typeof binding.field === 'string') {
    return binding.data === undefined || binding.data === 'main' ? binding.field : undefined;
  }
  if (isPlainRecord(binding.byFilter) && isPlainRecord(binding.byFilter.cases)) {
    return extractFieldId(Object.values(binding.byFilter.cases)[0]);
  }
  return undefined;
}

export function bindingIdentity(binding: unknown): string {
  if (typeof binding === 'string') {
    return `main:${binding}`;
  }
  if (isPlainRecord(binding) && typeof binding.field === 'string') {
    const slot = typeof binding.data === 'string' ? binding.data : 'main';
    return `${slot}:${binding.field}`;
  }
  return JSON.stringify(binding);
}

export function stripBindingMatch(binding: unknown): unknown {
  if (!isPlainRecord(binding) || !('match' in binding)) {
    return cloneJson(binding);
  }
  const copy = cloneJson(binding);
  delete copy.match;
  const remainingKeys = Object.keys(copy);
  const canSimplify =
    typeof copy.field === 'string' &&
    remainingKeys.every(
      (key): boolean => key === 'field' || (key === 'data' && copy.data === 'main'),
    );
  return canSimplify ? copy.field : copy;
}

function copyOptionalKeys(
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

function normalizeFieldBindingWithPresentation(
  rawBinding: unknown,
  item: Record<string, unknown>,
): unknown {
  const cleaned = stripBindingMatch(rawBinding);
  const extraFormat = Object.hasOwn(item, 'format') ? item.format : undefined;
  const extraMissing = Object.hasOwn(item, 'missingText') ? item.missingText : undefined;
  if (extraFormat === undefined && extraMissing === undefined) {
    return cleaned;
  }
  if (typeof cleaned === 'string') {
    const next: Record<string, unknown> = { field: cleaned };
    if (extraFormat !== undefined) {
      next.format = cloneJson(extraFormat);
    }
    if (extraMissing !== undefined) {
      next.missingText = cloneJson(extraMissing);
    }
    return next;
  }
  if (isPlainRecord(cleaned)) {
    const next = cloneJson(cleaned);
    if (extraFormat !== undefined && next.format === undefined) {
      next.format = cloneJson(extraFormat);
    }
    if (extraMissing !== undefined && next.missingText === undefined) {
      next.missingText = cloneJson(extraMissing);
    }
    return next;
  }
  return cleaned;
}

export function flattenTableLeafColumns(nodes: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(nodes)) {
    return [];
  }
  const leaves: Array<Record<string, unknown>> = [];
  for (const node of nodes) {
    if (!isPlainRecord(node)) {
      continue;
    }
    if (node.kind === 'group') {
      leaves.push(...flattenTableLeafColumns(node.children));
      continue;
    }
    if (node.field !== undefined) {
      leaves.push(node);
    }
  }
  return leaves;
}

function extractBarExtras(item: Record<string, unknown>): Record<string, unknown> {
  const barExtras: Record<string, unknown> = {};
  copyOptionalKeys(item, barExtras, BAR_ONLY_SERIES_KEYS);
  return barExtras;
}

function extractSeriesItem(item: Record<string, unknown>): ExtractedMeasureSlot | null {
  const barExtras = extractBarExtras(item);
  const hasLabel = item.label !== undefined;
  if (Object.hasOwn(item, 'value')) {
    const slot: ExtractedMeasureSlot = {
      hasConstantValue: true,
      value: cloneJson(item.value),
      labelExplicit: hasLabel,
      barExtras,
    };
    copyOptionalKeys(item, slot as unknown as Record<string, unknown>, [
      'label',
      'visibleWhen',
      ...CONSTANT_PRESENTATION_KEYS,
    ]);
    return slot;
  }
  if (item.field === undefined) {
    return null;
  }
  const slot: ExtractedMeasureSlot = {
    hasConstantValue: false,
    field: normalizeFieldBindingWithPresentation(item.field, item),
    labelExplicit: hasLabel,
    barExtras,
  };
  copyOptionalKeys(item, slot as unknown as Record<string, unknown>, [
    'label',
    'unit',
    'visibleWhen',
    'tooltip',
  ]);
  return slot;
}

function extractGroupingDimension(props: Record<string, unknown>): BoundDimensionSlot | undefined {
  for (const key of ['seriesField', 'groupField', 'colorField'] as const) {
    if (props[key] !== undefined) {
      return { binding: cloneJson(props[key]), sourceKey: key };
    }
  }
  return undefined;
}

function extractSingleValueSlot(
  props: Record<string, unknown>,
  labelOverride?: unknown,
): { measures: ExtractedMeasureSlot[]; sourceKey?: string } {
  const label = labelOverride ?? props.label;
  const hasLabel = label !== undefined;
  if (Object.hasOwn(props, 'value')) {
    const slot: ExtractedMeasureSlot = {
      hasConstantValue: true,
      value: cloneJson(props.value),
      ...(hasLabel ? { label: cloneJson(label) } : {}),
      labelExplicit: hasLabel,
      barExtras: {},
    };
    copyOptionalKeys(props, slot as unknown as Record<string, unknown>, CONSTANT_PRESENTATION_KEYS);
    return { sourceKey: 'value', measures: [slot] };
  }
  if (props.valueField !== undefined) {
    const slot: ExtractedMeasureSlot = {
      hasConstantValue: false,
      field: normalizeFieldBindingWithPresentation(props.valueField, props),
      ...(hasLabel ? { label: cloneJson(label) } : {}),
      labelExplicit: hasLabel,
      ...(props.unit !== undefined ? { unit: cloneJson(props.unit) } : {}),
      barExtras: {},
    };
    return { sourceKey: 'valueField', measures: [slot] };
  }
  return { measures: [] };
}

function extractTabularEntries(
  entries: ReadonlyArray<Record<string, unknown>>,
  labelKey: 'title' | 'label',
  fields: Readonly<Record<string, ComponentConversionField>>,
): Pick<ExtractedComponentSemantics, 'primaryDimension' | 'extraDimensions' | 'measures'> {
  let primaryDimension: BoundDimensionSlot | undefined;
  const extraDimensions: BoundDimensionSlot[] = [];
  const measures: ExtractedMeasureSlot[] = [];
  for (const entry of entries) {
    const fieldId = extractFieldId(entry.field);
    const role = fieldId !== undefined ? fields[fieldId]?.role : undefined;
    const rawLabel = entry[labelKey];
    if (role === 'dimension') {
      const slot: BoundDimensionSlot = {
        binding: cloneJson(entry.field),
        ...(rawLabel !== undefined ? { label: cloneJson(rawLabel) } : {}),
      };
      if (!primaryDimension) {
        primaryDimension = slot;
      } else {
        extraDimensions.push(slot);
      }
      continue;
    }
    if (role === 'measure') {
      measures.push({
        hasConstantValue: false,
        field: cloneJson(entry.field),
        ...(rawLabel !== undefined ? { label: cloneJson(rawLabel) } : {}),
        labelExplicit: rawLabel !== undefined,
        ...(entry.unit !== undefined ? { unit: cloneJson(entry.unit) } : {}),
        barExtras: {},
      });
    }
  }
  return { primaryDimension, extraDimensions, measures };
}

function extractCartesianSemantics(
  axisKey: 'categoryField' | 'xField',
  props: Record<string, unknown>,
): ExtractedComponentSemantics {
  const rawSeries = Array.isArray(props.series) ? props.series : [];
  const measures = rawSeries
    .filter(isPlainRecord)
    .map(extractSeriesItem)
    .filter((item): item is ExtractedMeasureSlot => item !== null);
  return {
    ...(props[axisKey] !== undefined
      ? { primaryDimension: { binding: cloneJson(props[axisKey]), sourceKey: axisKey } }
      : {}),
    groupingDimension: extractGroupingDimension(props),
    extraDimensions: [],
    measures,
    measureSourceKey: 'series',
    metricLabelConsumedCandidate: false,
  };
}

function extractPieSemantics(props: Record<string, unknown>): ExtractedComponentSemantics {
  const single = extractSingleValueSlot(props);
  return {
    ...(props.categoryField !== undefined
      ? {
          primaryDimension: { binding: cloneJson(props.categoryField), sourceKey: 'categoryField' },
        }
      : {}),
    extraDimensions: [],
    measures: single.measures,
    measureSourceKey: single.sourceKey,
    metricLabelConsumedCandidate: false,
  };
}

function extractGaugeSemantics(props: Record<string, unknown>): ExtractedComponentSemantics {
  const single = extractSingleValueSlot(props);
  return {
    extraDimensions: [],
    measures: single.measures,
    measureSourceKey: single.sourceKey,
    metricLabelConsumedCandidate: false,
  };
}

function extractRankingSemantics(
  withMetricLabel: boolean,
  props: Record<string, unknown>,
): ExtractedComponentSemantics {
  const metricLabel = withMetricLabel ? props.metricLabel : undefined;
  const single = extractSingleValueSlot(props, metricLabel);
  return {
    ...(props.nameField !== undefined
      ? { primaryDimension: { binding: cloneJson(props.nameField), sourceKey: 'nameField' } }
      : {}),
    extraDimensions: [],
    measures: single.measures,
    measureSourceKey: single.sourceKey,
    metricLabelConsumedCandidate: metricLabel !== undefined,
  };
}

function extractMetricCardSemantics(props: Record<string, unknown>): ExtractedComponentSemantics {
  const rows = Array.isArray(props.rows) ? props.rows.filter(isPlainRecord) : [];
  return {
    extraDimensions: [],
    measures: rows
      .filter((row): boolean => row.valueField !== undefined)
      .map(
        (row): ExtractedMeasureSlot => ({
          hasConstantValue: false,
          field: cloneJson(row.valueField),
          ...(row.label !== undefined ? { label: cloneJson(row.label) } : {}),
          labelExplicit: row.label !== undefined,
          ...(row.unit !== undefined ? { unit: cloneJson(row.unit) } : {}),
          barExtras: {},
        }),
      ),
    measureSourceKey: 'rows',
    metricLabelConsumedCandidate: false,
  };
}

function extractCategoryBreakdownSemantics(
  props: Record<string, unknown>,
): ExtractedComponentSemantics {
  const cols = Array.isArray(props.columns) ? props.columns.filter(isPlainRecord) : [];
  return {
    ...(props.categoryField !== undefined
      ? {
          primaryDimension: {
            binding: cloneJson(props.categoryField),
            ...(isNonEmptyTextValue(props.categoryLabel)
              ? { label: cloneJson(props.categoryLabel) }
              : {}),
            sourceKey: 'categoryField',
          },
        }
      : {}),
    extraDimensions: [],
    measures: cols
      .filter((col): boolean => col.field !== undefined)
      .map(
        (col): ExtractedMeasureSlot => ({
          hasConstantValue: false,
          field: cloneJson(col.field),
          ...(col.label !== undefined ? { label: cloneJson(col.label) } : {}),
          labelExplicit: col.label !== undefined,
          barExtras: {},
        }),
      ),
    measureSourceKey: 'columns',
    metricLabelConsumedCandidate: false,
  };
}

type SemanticsExtractor = (
  props: Record<string, unknown>,
  fields: Readonly<Record<string, ComponentConversionField>>,
) => ExtractedComponentSemantics;

const SEMANTICS_EXTRACTORS: Readonly<Record<ConvertibleDataComponentType, SemanticsExtractor>> = {
  barChart: (props): ExtractedComponentSemantics =>
    extractCartesianSemantics('categoryField', props),
  lineChart: (props): ExtractedComponentSemantics => extractCartesianSemantics('xField', props),
  pieChart: (props): ExtractedComponentSemantics => extractPieSemantics(props),
  gauge: (props): ExtractedComponentSemantics => extractGaugeSemantics(props),
  rankingCard: (props): ExtractedComponentSemantics => extractRankingSemantics(false, props),
  rankingDetailCard: (props): ExtractedComponentSemantics => extractRankingSemantics(true, props),
  metricCard: (props): ExtractedComponentSemantics => extractMetricCardSemantics(props),
  categoryBreakdown: (props): ExtractedComponentSemantics =>
    extractCategoryBreakdownSemantics(props),
  table: (props, fields): ExtractedComponentSemantics => ({
    ...extractTabularEntries(flattenTableLeafColumns(props.columns), 'title', fields),
    measureSourceKey: 'columns',
    metricLabelConsumedCandidate: false,
  }),
  keyValuePanel: (props, fields): ExtractedComponentSemantics => ({
    ...extractTabularEntries(
      Array.isArray(props.items) ? props.items.filter(isPlainRecord) : [],
      'label',
      fields,
    ),
    measureSourceKey: 'items',
    metricLabelConsumedCandidate: false,
  }),
};

export function extractSemantics(
  fromType: ConvertibleDataComponentType,
  props: Record<string, unknown>,
  fields: Readonly<Record<string, ComponentConversionField>>,
): ExtractedComponentSemantics {
  return SEMANTICS_EXTRACTORS[fromType](props, fields);
}
