import {
  ownEntry,
  isDictionaryValueFormat,
  localizeDisplayUnit,
  rowCellFallback,
  type FieldValue,
  type ResolvedField,
  type Row,
  type ValueFormat,
} from '@metriccanvas/page/internal';
import { lookupDisplayDictionary, type DisplayDictionaries } from './display-dictionary';
import { hasRatioSuffix } from './display-unit';
import { currentWidgetLocale } from '../contexts/locale-context';
import {
  finiteNumber,
  formatValue,
  isSignedNumberFormat,
  type ValueFormatContext,
} from './value-format';
import { formatIncludesUnit } from './numeric-presentation';

interface OptionalFieldInput {
  row?: Row;
  value?: FieldValue;
}

export function rowFieldRawValue(
  row: OptionalFieldInput['row'],
  field: string,
): FieldValue | undefined {
  const value = ownEntry(row, field);
  return value ?? rowCellFallback(row, field)?.raw;
}

export function defaultComponentNumberFormat(
  value?: FieldValue,
  field?: Pick<ResolvedField, 'format' | 'definition'>,
): ValueFormat | undefined {
  if (field?.format !== undefined) {
    return field.format;
  }
  if (typeof value === 'number') {
    return 'number-2';
  }
  return field?.definition?.type === 'number' && finiteNumber(value) !== undefined
    ? 'number-2'
    : undefined;
}

export function formatFieldValue(
  value: OptionalFieldInput['value'],
  field: ResolvedField,
  unit?: string,
  displayUnit = unit,
): string {
  return formatValue(value, field.format, field.missingText, {
    unit: resolvedUnit(field) ?? unit,
    displayUnit,
  });
}

function formatFallbackDisplay(
  raw: FieldValue,
  format?: ValueFormat,
  displayDictionaries?: DisplayDictionaries,
): string {
  if (isDictionaryValueFormat(format)) {
    return lookupDisplayDictionary(displayDictionaries ?? null, format.id, raw) ?? String(raw);
  }
  return String(raw);
}

/** 优先读取字段值；若为空且携带标量降级原文（cellFallbacks），则按原文/字典展示而非静默降级为缺失符。 */
export function formatRowFieldValue(
  row: OptionalFieldInput['row'],
  field: ResolvedField,
  options?: ValueFormatContext,
): string {
  const value = ownEntry(row, field.field);
  if (value == null) {
    const fallback = rowCellFallback(row, field.field);
    if (fallback !== undefined) {
      return formatFallbackDisplay(fallback.raw, field.format, options?.displayDictionaries);
    }
  }
  return formatValue(value, field.format, field.missingText, {
    ...options,
    unit: resolvedUnit(field) ?? options?.unit,
    displayUnit: options?.displayUnit ?? options?.unit,
  });
}

export function resolvedUnit(field: ResolvedField): string | undefined {
  return field.definition && 'unit' in field.definition ? field.definition.unit : undefined;
}

function isExplicitPercentUnit(unit: string, format?: ValueFormat): boolean {
  return isPercentFormat(format) && (unit === '%' || unit === '％');
}

export function fieldUnitText(
  unit?: string,
  format?: ValueFormat,
  text?: string,
  locale?: string,
): string | undefined {
  const displayUnit = localizeDisplayUnit(unit, currentWidgetLocale(locale));
  if (!displayUnit || hasRatioSuffix(text, displayUnit)) {
    return undefined;
  }
  return formatIncludesUnit(format) || isExplicitPercentUnit(displayUnit, format)
    ? undefined
    : displayUnit;
}

export function isPercentFormat(format?: ValueFormat): boolean {
  return typeof format === 'string' && format.startsWith('percent-');
}

export function formatChangeValue(
  value: OptionalFieldInput['value'],
  field: ResolvedField,
  positiveTone = false,
  unit?: string,
): string {
  const text = formatFieldValue(value, field, undefined, unit);
  const numeric = finiteNumber(value);
  if (numeric === undefined || numeric <= 0) {
    return text;
  }
  if (text.startsWith('+') || text.startsWith('>')) {
    return text;
  }
  const signed =
    isPercentFormat(field.format) || (positiveTone && !isSignedNumberFormat(field.format));
  return signed ? `+${text}` : text;
}

export function formatRowChangeValue(
  row: OptionalFieldInput['row'],
  field: ResolvedField,
  positiveTone = false,
  unit?: string,
  displayDictionaries?: DisplayDictionaries,
): string {
  const value = ownEntry(row, field.field);
  if (value == null && rowCellFallback(row, field.field) !== undefined) {
    return formatRowFieldValue(row, field, { displayDictionaries });
  }
  return formatChangeValue(value, field, positiveTone, unit);
}
