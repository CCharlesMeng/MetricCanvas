import {
  ownEntry,
  type DataWarning,
  type FieldBinding,
  type FieldValue,
  fieldContractViolations,
  isDictionaryValueFormat,
  isTimeValueFormat,
  type TableColumn,
  type ValueFormat,
} from '@metriccanvas/page/internal';
import { type NamedDataSlots, resolveField } from '../../../shared/component-data';
import { debugWarn, runtimeWarningsEnabled } from '../../../shared/contexts/debug-warnings';
import { timeInstant } from '../../../shared/formatting/time-format';
import {
  finiteNumber,
  formatValue,
  hasDisplayValue,
  type ValueFormatContext,
} from '../../../shared/formatting/value-format';

/** Labels never replace raw values used by filtering, sorting or actions. */
export function tableEnumLabel(
  value: FieldValue | undefined,
  values: TableColumn['enumValues'],
): string | undefined {
  return values?.find((option): boolean => option.value === value)?.label;
}

/** Screen, nested tables and workbook exports consume the same source diagnostics. */
export function tableDataWarnings(data: NamedDataSlots): DataWarning[] {
  const warnings = new Map<string, DataWarning>();
  for (const slot of Object.values(data)) {
    const snapshot = slot?.diagnostics?.snapshot ?? slot?.snapshot;
    if (!snapshot || !('warnings' in snapshot)) {
      continue;
    }
    for (const warning of snapshot.warnings ?? []) {
      warnings.set(JSON.stringify(warning), warning);
    }
  }
  return [...warnings.values()];
}

const warned = new WeakMap<object, Set<string>>();
export function compatibleTableFormat(value: FieldValue, format: ValueFormat): boolean {
  if (isTimeValueFormat(format)) {
    return timeInstant(value) !== undefined;
  }
  if (isDictionaryValueFormat(format)) {
    return typeof value === 'string' || typeof value === 'number';
  }
  if (format === 'text' || format === 'period') {
    return true;
  }
  if (format === 'date' || format === 'date-month-day') {
    return (
      !fieldContractViolations(value, { type: 'date', role: 'dimension' }).length ||
      !fieldContractViolations(value, { type: 'datetime', role: 'dimension' }).length
    );
  }
  return finiteNumber(value) !== undefined;
}
/** Format-only mismatch retains the typed value; the current cell displays its original text. */
export function formatTableCell(
  value: FieldValue | undefined,
  format?: ValueFormat,
  missingText?: string,
  context?: ValueFormatContext,
): string {
  if (!hasDisplayValue(value) || !format || compatibleTableFormat(value, format)) {
    return formatValue(value, format, missingText, context);
  }
  return String(value);
}

function reportBinding(data: NamedDataSlots, binding: FieldBinding): void {
  const resolved = resolveField(binding, data);
  const slot = ownEntry(data, resolved.data);
  const { format } = resolved;
  if (!slot || !format || resolved.definition?.role === 'detail') {
    return;
  }
  const snapshot = slot.diagnostics?.snapshot ?? slot.snapshot;
  if (snapshot.status !== 'ready') {
    return;
  }
  const key = JSON.stringify([resolved.field, format]);
  const seen = warned.get(snapshot) ?? new Set<string>();
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  warned.set(snapshot, seen);
  const count = snapshot.rows.filter((row): boolean => {
    const value = ownEntry(row, resolved.field);
    return hasDisplayValue(value) && !compatibleTableFormat(value, format);
  }).length;
  if (!count) {
    return;
  }
  debugWarn('[MetricCanvas][TABLE_FORMAT_FALLBACK] 单元格格式与值不兼容；显示原文', {
    componentId: slot.diagnostics?.componentId,
    dataSourceId: slot.diagnostics?.sourceId ?? resolved.data,
    fieldId: resolved.field,
    format,
    count,
  });
}
export function reportTableFormats(data: NamedDataSlots, columns: readonly TableColumn[]): void {
  if (!runtimeWarningsEnabled) {
    return;
  }
  for (const column of columns) {
    for (const binding of [column.field, column.secondaryField, column.badgeField]) {
      if (binding) {
        reportBinding(data, binding);
      }
    }
  }
}
