import type {
  FieldBinding,
  FieldValue,
  MetricCardChange,
  MetricCardProps,
  MetricCardRow,
  Row,
  ValueFormat,
} from '@metriccanvas/page/internal';
import { engineUiMessages, fieldSlot } from '@metriccanvas/page/internal';
import type { MetricDataSlots } from '../../shared/component-data';
import { fieldRow, fieldValue, resolveField } from '../../shared/component-data';
import { currentWidgetLocale } from '../../shared/contexts/locale-context';
import {
  defaultComponentNumberFormat,
  fieldUnitText,
  formatChangeValue,
  formatFieldValue,
  isPercentFormat,
} from '../../shared/formatting/field-presentation';
import { changeValueColor, valueColor, valueColorStyle } from '../../shared/formatting/value-color';
import {
  finiteNumber,
  hasDisplayValue,
  isSignedNumberFormat,
  valuePolarity,
} from '../../shared/formatting/value-format';

export interface MetricValueDisplay {
  raw?: FieldValue;
  pending: boolean;
  colorStyle?: string;
  text: string;
  unit?: string;
}

export interface MetricChangeDisplay {
  raw?: FieldValue;
  label: string;
  pending: boolean;
  text: string;
  unit?: string;
  color: ReturnType<typeof changeValueColor>;
  colorStyle?: string;
  direction: 'positive' | 'negative' | 'neutral';
  showTrendArrow: boolean;
}

export interface MetricProgressDisplay {
  loading: boolean;
  value?: number;
  missingText?: string;
  format?: ValueFormat;
  ringPercent?: number;
  label: string;
}

export function isFieldLoading(
  binding: FieldBinding,
  data: MetricDataSlots,
  loading: boolean,
): boolean {
  if (!loading) {
    return false;
  }
  const slot = fieldSlot(binding) as keyof MetricDataSlots;
  return (data[slot]?.sourceStatus ?? 'loading') === 'loading';
}

export function resolveRowDefinitionCode(
  row: MetricCardRow,
  data: MetricDataSlots,
  hasRowDefinitionTip: boolean,
): string | undefined {
  if (!hasRowDefinitionTip || row.showDefinition !== true || !row.label.trim()) {
    return undefined;
  }
  const field = resolveField(row.valueField, data).definition;
  return field?.role === 'measure' ? field.metricCode : undefined;
}

export function resolveRowStaticDefinition(
  row: MetricCardRow,
  hasRowStaticDefinitionTip: boolean,
): string | undefined {
  if (!hasRowStaticDefinitionTip || !row.label.trim()) {
    return undefined;
  }
  return typeof row.definition === 'string' && row.definition.trim() ? row.definition : undefined;
}

export function formatMetricFieldText(
  field: FieldBinding,
  data: MetricDataSlots,
  unit?: string,
): string {
  const raw = fieldValue(field, data);
  const resolved = resolveField(field, data);
  const effective = { ...resolved, format: defaultComponentNumberFormat(raw, resolved) };
  return formatFieldValue(raw, effective, unit);
}

export function resolveMetricRowRecord(
  field: FieldBinding,
  data: MetricDataSlots,
): Row | undefined {
  return fieldRow(field, data);
}

export function resolveMetricValueDisplay(
  row: MetricCardRow,
  data: MetricDataSlots,
  loading: boolean,
): MetricValueDisplay {
  const raw = fieldValue(row.valueField, data);
  const field = resolveField(row.valueField, data);
  const effectiveFormat = defaultComponentNumberFormat(raw, field);
  const effectiveField = { ...field, format: effectiveFormat };
  const pending = isFieldLoading(row.valueField, data, loading);
  const color =
    !pending && row.colorRule != null ? valueColor(raw, row.colorRule, effectiveFormat) : undefined;
  const text = formatFieldValue(raw, effectiveField, row.unit);
  const unit = hasDisplayValue(raw) ? fieldUnitText(row.unit, effectiveFormat, text) : undefined;
  return {
    raw,
    pending,
    colorStyle: valueColorStyle(color),
    text,
    unit,
  };
}

function resolveChangeDirection(
  change: MetricCardChange,
  color: ReturnType<typeof changeValueColor>,
  value?: FieldValue,
  format?: ValueFormat,
): 'positive' | 'negative' | 'neutral' {
  if (change.colorRule != null || isSignedNumberFormat(format)) {
    return valuePolarity(value, format);
  }
  if (color === 'green') {
    return 'positive';
  }
  if (color === 'red') {
    return 'negative';
  }
  return 'neutral';
}

export function resolveMetricChangeDisplay(
  change: MetricCardChange,
  data: MetricDataSlots,
  loading: boolean,
  showTrendArrows?: boolean,
): MetricChangeDisplay {
  const pending = isFieldLoading(change.field, data, loading);
  const value = pending ? undefined : fieldValue(change.field, data);
  const field = resolveField(change.field, data);
  const effectiveFormat = defaultComponentNumberFormat(value, field);
  const effectiveField = { ...field, format: effectiveFormat };
  const text = formatChangeValue(value, effectiveField, change.tone === 'positive', change.unit);
  const color = changeValueColor(value, change, effectiveFormat);
  const direction = resolveChangeDirection(change, color, value, effectiveFormat);
  const canShowTrend = !pending && Boolean(showTrendArrows);
  const showTrendArrow =
    canShowTrend && direction !== 'neutral' && !isPercentFormat(effectiveFormat);
  const unit = hasDisplayValue(value) ? fieldUnitText(change.unit, field.format, text) : undefined;
  return {
    raw: value,
    label: change.label,
    pending,
    text,
    unit,
    color,
    colorStyle: change.colorRule ? valueColorStyle(color) : undefined,
    direction,
    showTrendArrow,
  };
}

export function resolveMetricProgress(
  progress: MetricCardProps['progress'],
  data: MetricDataSlots,
  loading: boolean,
): MetricProgressDisplay | undefined {
  if (!progress) {
    return undefined;
  }
  const resolved = resolveField(progress.valueField, data);
  return {
    loading: isFieldLoading(progress.valueField, data, loading),
    value: finiteNumber(fieldValue(progress.valueField, data)),
    missingText: resolved.missingText,
    format: resolved.format,
    ringPercent: progress.ringPercent,
    label: progress.label ?? engineUiMessages(currentWidgetLocale()).completionRate,
  };
}
