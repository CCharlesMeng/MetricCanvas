import { resolvedUnit } from '../../../shared/formatting/field-presentation';
import { absoluteDisplayText } from '../../../shared/formatting/absolute-display-limit';
import { appendDisplayUnit } from '../../../shared/formatting/display-unit';
import { tablePinnedSlots, tableLeafColumns, restoreCellFallbacks, rowCellFallback, pinnedSnapshotError, type TableProps, type TableColumn, type FieldBinding, type FieldValue, type Row } from '@metriccanvas/page/internal';
import type { NamedDataSlots } from '../../../shared/component-data';
import { resolveField } from '../../../shared/component-data';
import { reportTableFormats, formatTableCell, compatibleTableFormat, tableEnumLabel } from './cell-presentation';
import { DEFAULT_NULL_TEXT, finiteNumber, valuePolarity } from '../../../shared/formatting/value-format';

export interface AlignedTableRow {
  main: Row;
  kind?: 'pinnedTop';
  bodyIndex?: number;
  bySlot: Readonly<Record<string, Row | undefined>>;
}

/**
 * 主数据槽决定表格行顺序；其他数据槽按稳定 rowKey 对齐。
 * 未声明 rowKey 时保持单数据槽表格的按行号行为。
 */
export function alignTableRows(
  data: NamedDataSlots,
  rowKey?: string
): AlignedTableRow[] {
  for (const slot of Object.values(data)) if (slot) restoreCellFallbacks(slot.snapshot.rows, slot.snapshot.cellFallbacks);
  const mainRows = data.main?.snapshot.rows ?? [];
  const slotEntries = Object.entries(data);
  if (!rowKey) {
    return mainRows.map((main, index) => ({
      main,
      bySlot: Object.fromEntries(
        slotEntries.map(([slot, value]) => [slot, value?.snapshot.rows[index]])
      )
    }));
  }

  const indexes = new Map<string, Map<FieldValue, Row>>();
  for (const [slot, value] of slotEntries) {
    if (slot === 'main' || !value) continue;
    const rows = new Map<FieldValue, Row>();
    for (const row of value.snapshot.rows) {
      const key = row[rowKey];
      if (key != null && !rows.has(key)) rows.set(key, row);
    }
    indexes.set(slot, rows);
  }

  return mainRows.map((main) => {
    const key = main[rowKey];
    return {
      main,
      bySlot: Object.fromEntries(
        slotEntries.map(([slot]) => [
          slot,
          slot === 'main' ? main : key == null ? undefined : indexes.get(slot)?.get(key)
        ])
      )
    };
  });
}

export function alignedFieldValue(
  binding: FieldBinding,
  data: NamedDataSlots,
  row: AlignedTableRow
): FieldValue | undefined {
  const resolved = resolveField(binding, data);
  return row.bySlot[resolved.data]?.[resolved.field];
}

interface TableRowProjection {
  showPinned?: boolean;
  showPendingPinned?: boolean;
  showBody?: boolean;
}

/** Pinned queries are projected separately from the detail row domain. */
export function projectTableRows(data: NamedDataSlots, props: TableProps, options: TableRowProjection = {}): AlignedTableRow[] {
  const columns = tableLeafColumns(props.columns);
  reportTableFormats(data, columns);
  const slots = tablePinnedSlots(props);
  const alignedData = Object.fromEntries(Object.entries(data).filter(([name]) => !slots.includes(name)));
  const body = options.showBody === false ? [] : alignTableRows(alignedData, props.rowKey).map((row, bodyIndex) => ({ ...row, bodyIndex }));
  if (options.showPinned === false) return body;
  const pinned = props.pinnedTop && 'data' in props.pinnedTop
    ? projectPinnedRow(data, props.pinnedTop.data, slots, options.showPendingPinned === true)
    : undefined;
  if (!pinned) return body;
  reportTableFormats(data, columns.map(column => tableRowColumn(column, pinned, data)));
  return [pinned, ...body];
}

function projectPinnedRow(data: NamedDataSlots, primary: string, slots: string[], showPending: boolean): AlignedTableRow | undefined {
  const bySlot: Record<string, Row | undefined> = Object.create(null);
  for (const name of slots) {
    const slot = data[name];
    if (!slot || slot.sourceStatus === 'error') return;
    if (slot.sourceStatus === 'loading') {
      if (!showPending) return;
      continue;
    }
    const { snapshot } = slot;
    if (pinnedSnapshotError(snapshot)) return;
    restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
    bySlot[name] = snapshot.rows[0];
  }
  const main = bySlot[primary];
  if (!main && data[primary]?.sourceStatus !== 'loading') return;
  return { main: main ?? {}, bySlot, kind: 'pinnedTop' };
}

function pinnedBinding(binding: FieldBinding | undefined, inherited: FieldBinding | undefined, data: NamedDataSlots): FieldBinding | undefined {
  if (!binding) return undefined;
  const resolved = resolveField(binding, data);
  const original = inherited ? resolveField(inherited, data) : undefined;
  const explicit = typeof binding === 'object' && 'data' in binding ? binding : undefined;
  return { data: resolved.data, field: resolved.field, format: explicit?.format ?? original?.format ?? resolved.format, missingText: explicit?.missingText ?? original?.missingText };
}
export function tableRowColumn(column: TableColumn, row: AlignedTableRow, data: NamedDataSlots): TableColumn {
  if (row.kind !== 'pinnedTop') return column;
  const pinned = column.pinnedTop;
  const unbound: FieldBinding = { data: '__unbound', field: '__unbound', missingText: pinned?.text };
  return { ...column, field: pinnedBinding(pinned?.field, column.field, data) ?? unbound,
    secondaryField: pinnedBinding(pinned?.secondaryField, column.secondaryField, data), badgeField: pinnedBinding(pinned?.badgeField, column.badgeField, data),
    selection: undefined, link: false, openDetail: undefined, navigate: undefined };
}
export function alignedFallback(binding: FieldBinding, data: NamedDataSlots, row: AlignedTableRow) {
  const resolved = resolveField(binding, data);
  return rowCellFallback(row.bySlot[resolved.data], resolved.field);
}
/** A pending field is distinct from an absent business value. */
export function alignedCellLoading(binding: FieldBinding, data: NamedDataSlots, row: AlignedTableRow): boolean {
  const resolved = resolveField(binding, data);
  const slot = data[resolved.data];
  if (!slot || alignedFieldValue(binding, data, row) != null) return false;
  if (slot.sourceStatus === 'error') return false;
  if (slot.progress) return slot.progress.pendingFields.includes(resolved.field);
  return slot.sourceStatus === 'loading';
}

export function alignedCellText(binding: FieldBinding, data: NamedDataSlots, row: AlignedTableRow, enumValues?:TableColumn['enumValues'], unit?: string, absoluteDisplayLimit?: number): string {
  const resolved = resolveField(binding, data);
  if (row.kind === 'pinnedTop' && resolved.data === '__unbound') return resolved.missingText ?? '';
  const fallback = alignedFallback(binding, data, row);
  if (fallback) return typeof resolved.format === 'object' ? formatTableCell(fallback.raw, resolved.format) : String(fallback.raw);
  const value = alignedFieldValue(binding, data, row);
  if (value == null && (data[resolved.data]?.sourceStatus === 'loading' || data[resolved.data]?.sourceStatus === 'error' || data[resolved.data]?.progress?.pendingFields.includes(resolved.field))) return DEFAULT_NULL_TEXT;
  const enumLabel = tableEnumLabel(value, enumValues);
  if (enumLabel !== undefined) return enumLabel;
  const limited = absoluteDisplayText(value, absoluteDisplayLimit);
  if (limited !== undefined) return appendDisplayUnit(limited, value, unit);
  const text = formatTableCell(value, resolved.format, resolved.missingText,
    { unit: resolvedUnit(resolved), displayUnit: unit, absoluteDisplayLimit });
  return appendDisplayUnit(text, value, unit, resolved.format);
}

/** Sign selects the authored mapping; fixed arrows include zero like fixed colors. */
export function alignedCellArrow(column: TableColumn, data: NamedDataSlots, row: AlignedTableRow): string {
  if (!column.arrowRule || alignedFallback(column.field, data, row)) return '';
  const resolved = resolveField(column.field, data);
  const value = alignedFieldValue(column.field, data, row);
  if (tableEnumLabel(value, column.enumValues) !== undefined) return '';
  if (resolved.format && value !== undefined && value !== null && !compatibleTableFormat(value, resolved.format)) return '';
  if (finiteNumber(value) === undefined) return '';
  const direction = valuePolarity(value, absoluteDisplayText(value, column.absoluteDisplayLimit) === undefined ? resolved.format : undefined);
  const arrow = column.arrowRule.mode === 'fixed' ? column.arrowRule.arrow
    : direction === 'neutral' ? 'none' : column.arrowRule[direction];
  return { up: '↑', down: '↓', none: '' }[arrow];
}
