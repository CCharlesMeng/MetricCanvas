import {
  defaultComponentNumberFormat,
  resolvedUnit,
} from '../../../shared/formatting/field-presentation';
import { absoluteDisplayText } from '../../../shared/formatting/absolute-display-limit';
import { appendDisplayUnit } from '../../../shared/formatting/display-unit';
import {
  ownEntry,
  setOwnEntry,
  copyFieldFallback,
  fieldName,
  isDictionaryValueFormat,
  isTimeValueFormat,
  pinnedSnapshotError,
  restoreCellFallbacks,
  rowCellFallback,
  tableLeafColumns,
  tablePinnedSlots,
  tablePinnedSumField,
  type FieldBinding,
  type FieldValue,
  type Row,
  type TableColumn,
  type TableProps,
} from '@metriccanvas/page/internal';
import type { NamedDataSlots } from '../../../shared/component-data';
import { resolveField } from '../../../shared/component-data';
import {
  reportTableFormats,
  formatTableCell,
  compatibleTableFormat,
  tableEnumLabel,
} from './cell-presentation';
import {
  DEFAULT_NULL_TEXT,
  finiteNumber,
  valuePolarity,
} from '../../../shared/formatting/value-format';
import { lookupDisplayDictionary } from '../../../shared/formatting/display-dictionary';

export interface AlignedTableRow {
  main: Row;
  kind?: 'pinnedTop';
  pinnedPending?: boolean;
  bodyIndex?: number;
  bySlot: Readonly<Record<string, Row | undefined>>;
}

/**
 * 主数据槽决定表格行顺序；其他数据槽按稳定 rowKey 对齐。
 * 未声明 rowKey 时保持单数据槽表格的按行号行为。
 */
export function alignTableRows(data: NamedDataSlots, rowKey?: string): AlignedTableRow[] {
  for (const slot of Object.values(data)) {
    if (slot) {
      restoreCellFallbacks(slot.snapshot.rows, slot.snapshot.cellFallbacks);
    }
  }
  const mainRows = data.main?.snapshot.rows ?? [];
  const slotEntries = Object.entries(data);
  if (!rowKey) {
    return mainRows.map((main, index): { main: Row; bySlot: { [k: string]: Row | undefined } } => ({
      main,
      bySlot: Object.fromEntries(
        slotEntries.map(([slot, value]): [string, Row | undefined] => [
          slot,
          value?.snapshot.rows[index],
        ]),
      ),
    }));
  }

  const indexes = new Map<string, Map<FieldValue, Row>>();
  for (const [slot, value] of slotEntries) {
    if (slot === 'main' || !value) {
      continue;
    }
    const rows = new Map<FieldValue, Row>();
    for (const row of value.snapshot.rows) {
      const key = ownEntry(row, rowKey);
      if (key != null && !rows.has(key)) {
        rows.set(key, row);
      }
    }
    indexes.set(slot, rows);
  }

  return mainRows.map((main): { main: Row; bySlot: { [k: string]: Row | undefined } } => {
    const key = ownEntry(main, rowKey);
    return {
      main,
      bySlot: Object.fromEntries(
        slotEntries.map(([slot]): [string, Row | undefined] => {
          if (slot === 'main') {
            return [slot, main];
          }
          return [slot, key == null ? undefined : indexes.get(slot)?.get(key)];
        }),
      ),
    };
  });
}

export function alignedFieldValue(
  binding: FieldBinding,
  data: NamedDataSlots,
  row: AlignedTableRow,
): FieldValue | undefined {
  const resolved = resolveField(binding, data);
  return ownEntry(ownEntry(row.bySlot, resolved.data), resolved.field);
}

interface TableRowProjection {
  showPinned?: boolean;
  showPendingPinned?: boolean;
  showBody?: boolean;
}

/** Pinned queries are projected separately from the detail row domain. */
export function projectTableRows(
  data: NamedDataSlots,
  props: TableProps,
  options: TableRowProjection = {},
): AlignedTableRow[] {
  const columns = tableLeafColumns(props.columns);
  reportTableFormats(data, columns);
  const slots = tablePinnedSlots(props);
  const alignedData = Object.fromEntries(
    Object.entries(data).filter(([name]): boolean => !slots.includes(name)),
  );
  const body =
    options.showBody === false
      ? []
      : alignTableRows(alignedData, props.rowKey).map(
          (row, bodyIndex): AlignedTableRow & { bodyIndex: number } => ({
            ...row,
            bodyIndex,
          }),
        );
  if (options.showPinned === false) {
    return body;
  }
  let pinned: AlignedTableRow | undefined;
  if (props.pinnedTop) {
    pinned =
      'byMember' in props.pinnedTop
        ? projectByMemberPinnedRow(data, slots, columns, options.showPendingPinned === true)
        : projectPinnedRow(data, props.pinnedTop.data, slots, options.showPendingPinned === true);
  }
  if (!pinned) {
    return body;
  }
  reportTableFormats(
    data,
    columns.map((column): TableColumn => tableRowColumn(column, pinned, data)),
  );
  return [pinned, ...body];
}

function projectByMemberPinnedRow(
  data: NamedDataSlots,
  slots: readonly string[],
  columns: readonly TableColumn[],
  showPending: boolean,
): AlignedTableRow | undefined {
  const bySlot: Record<string, Row | undefined> = Object.create(null);
  const activeRows: Row[] = [];
  let anyLoading = false;
  for (const name of slots) {
    const slot = ownEntry(data, name);
    if (!slot || slot.sourceStatus === 'error') {
      return undefined;
    }
    if (slot.sourceStatus === 'loading') {
      if (!showPending) {
        return undefined;
      }
      anyLoading = true;
      continue;
    }
    const { snapshot } = slot;
    if (pinnedSnapshotError(snapshot)) {
      return undefined;
    }
    restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
    const row = snapshot.rows[0];
    bySlot[name] = row;
    if (row) {
      activeRows.push(row);
    }
  }
  if (anyLoading) {
    bySlot.main = {};
    return { main: bySlot.main, bySlot, kind: 'pinnedTop', pinnedPending: true };
  }
  if (!activeRows.length) {
    return undefined;
  }
  const main = computeByMemberMainRow(activeRows, columns, data);
  bySlot.main = main;
  return { main, bySlot, kind: 'pinnedTop' };
}

function isPercentFormat(format: unknown): boolean {
  return typeof format === 'string' && format.startsWith('percent-');
}

function computeByMemberMainRow(
  activeRows: readonly Row[],
  columns: readonly TableColumn[],
  data: NamedDataSlots,
): Row {
  const main: Row = {};
  for (const column of columns) {
    const pinned = column.pinnedTop;
    if (!pinned) {
      continue;
    }
    const target = fieldName(column.field);
    const sumField = tablePinnedSumField(column);
    if (sumField !== undefined) {
      aggregatePinnedSum(activeRows, sumField, main, target);
      continue;
    }
    if ('ratio' in pinned && pinned.ratio) {
      const ratio = aggregatePinnedRatio(activeRows, pinned.ratio[0], pinned.ratio[1]);
      const format = resolveField(column.field, data).format;
      if (ratio === null) {
        setOwnEntry(main, target, null);
      } else {
        setOwnEntry(main, target, isPercentFormat(format) ? ratio * 100 : ratio);
      }
    }
  }
  return main;
}

function aggregatePinnedSum(
  activeRows: readonly Row[],
  sourceField: string,
  main: Row,
  targetField: string,
): void {
  let total = 0;
  let hasValue = false;
  for (const row of activeRows) {
    if (rowCellFallback(row, sourceField)) {
      copyFieldFallback(row, sourceField, main, targetField);
      setOwnEntry(main, targetField, null);
      return;
    }
    const raw = ownEntry(row, sourceField);
    if (raw == null) {
      continue;
    }
    const numeric = finiteNumber(raw);
    if (numeric === undefined) {
      setOwnEntry(main, targetField, typeof raw === 'number' ? null : raw);
      return;
    }
    total += numeric;
    hasValue = true;
  }
  setOwnEntry(main, targetField, hasValue && Number.isFinite(total) ? total : null);
}

function aggregatePinnedRatio(
  activeRows: readonly Row[],
  numField: string,
  denField: string,
): number | null {
  let totalNum = 0;
  let totalDen = 0;
  let hasNum = false;
  let hasDen = false;
  for (const row of activeRows) {
    const num = finiteNumber(ownEntry(row, numField));
    const den = finiteNumber(ownEntry(row, denField));
    if (num !== undefined) {
      totalNum += num;
      hasNum = true;
    }
    if (den !== undefined) {
      totalDen += den;
      hasDen = true;
    }
  }
  if (!hasNum || !hasDen || totalDen === 0) {
    return null;
  }
  const quotient = totalNum / totalDen;
  return Number.isFinite(quotient) ? quotient : null;
}

function projectPinnedRow(
  data: NamedDataSlots,
  primary: string,
  slots: string[],
  showPending: boolean,
): AlignedTableRow | undefined {
  const bySlot: Record<string, Row | undefined> = Object.create(null);
  for (const name of slots) {
    const slot = ownEntry(data, name);
    if (!slot || slot.sourceStatus === 'error') {
      return undefined;
    }
    if (slot.sourceStatus === 'loading') {
      if (!showPending) {
        return undefined;
      }
      continue;
    }
    const { snapshot } = slot;
    if (pinnedSnapshotError(snapshot)) {
      return undefined;
    }
    restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
    bySlot[name] = snapshot.rows[0];
  }
  const main = bySlot[primary];
  if (!main && ownEntry(data, primary)?.sourceStatus !== 'loading') {
    return undefined;
  }
  return { main: main ?? {}, bySlot, kind: 'pinnedTop' };
}

function pinnedBinding(
  data: NamedDataSlots,
  binding?: FieldBinding,
  inherited?: FieldBinding,
): FieldBinding | undefined {
  if (!binding) {
    return undefined;
  }
  const resolved = resolveField(binding, data);
  const original = inherited ? resolveField(inherited, data) : undefined;
  const explicit = typeof binding === 'object' && 'data' in binding ? binding : undefined;
  return {
    data: resolved.data,
    field: resolved.field,
    format: explicit?.format ?? original?.format ?? resolved.format,
    missingText: explicit?.missingText ?? original?.missingText,
  };
}
function hasComputedPinnedMetric(pinned: TableColumn['pinnedTop']): boolean {
  if (pinned == null) {
    return false;
  }
  if ('sum' in pinned && pinned.sum !== undefined) {
    return true;
  }
  return 'ratio' in pinned && pinned.ratio !== undefined;
}

export function tableRowColumn(
  column: TableColumn,
  row: AlignedTableRow,
  data: NamedDataSlots,
): TableColumn {
  if (row.kind !== 'pinnedTop') {
    return column;
  }
  const pinned = column.pinnedTop;
  const cleared = {
    selection: undefined,
    link: false,
    openDetail: undefined,
    navigate: undefined,
    navigateBySource: undefined,
  };
  if (hasComputedPinnedMetric(pinned)) {
    return { ...column, secondaryField: undefined, badgeField: undefined, ...cleared };
  }
  const unbound: FieldBinding = {
    data: '__unbound',
    field: '__unbound',
    missingText: pinned?.text,
  };
  return {
    ...column,
    field: pinnedBinding(data, pinned?.field, column.field) ?? unbound,
    secondaryField: pinnedBinding(data, pinned?.secondaryField, column.secondaryField),
    badgeField: pinnedBinding(data, pinned?.badgeField, column.badgeField),
    ...cleared,
  };
}
export function alignedFallback(
  binding: FieldBinding,
  data: NamedDataSlots,
  row: AlignedTableRow,
): ReturnType<typeof rowCellFallback> {
  const resolved = resolveField(binding, data);
  return rowCellFallback(ownEntry(row.bySlot, resolved.data), resolved.field);
}
/** A pending field is distinct from an absent business value. */
export function alignedCellLoading(
  binding: FieldBinding,
  data: NamedDataSlots,
  row: AlignedTableRow,
): boolean {
  const resolved = resolveField(binding, data);
  if (row.kind === 'pinnedTop' && resolved.data === 'main') {
    return row.pinnedPending === true;
  }
  const slot = ownEntry(data, resolved.data);
  if (!slot || alignedFieldValue(binding, data, row) != null) {
    return false;
  }
  if (slot.sourceStatus === 'error') {
    return false;
  }
  if (slot.progress) {
    return slot.progress.pendingFields.includes(resolved.field);
  }
  return slot.sourceStatus === 'loading';
}

function isSlotFieldUnavailable(
  field: string,
  slot?: NonNullable<NamedDataSlots[string]>,
): boolean {
  if (!slot) {
    return false;
  }
  if (slot.sourceStatus === 'loading' || slot.sourceStatus === 'error') {
    return true;
  }
  return slot.progress?.pendingFields.includes(field) === true;
}

export function alignedCellText(
  binding: FieldBinding,
  data: NamedDataSlots,
  row: AlignedTableRow,
  {
    enumValues,
    unit,
    absoluteDisplayLimit,
    locale,
  }: {
    enumValues?: NonNullable<TableColumn['enumValues']>;
    unit?: string;
    absoluteDisplayLimit?: number;
    locale?: string;
  } = {},
): string {
  const resolved = resolveField(binding, data);
  if (row.kind === 'pinnedTop' && resolved.data === '__unbound') {
    return resolved.missingText ?? '';
  }
  const fallback = alignedFallback(binding, data, row);
  if (fallback) {
    return isTimeValueFormat(resolved.format)
      ? formatTableCell(fallback.raw, resolved.format, undefined, { locale })
      : String(fallback.raw);
  }
  const value = alignedFieldValue(binding, data, row);
  const slot = ownEntry(data, resolved.data);
  if (value == null && isSlotFieldUnavailable(resolved.field, slot)) {
    return DEFAULT_NULL_TEXT;
  }
  const enumLabel = tableEnumLabel(value, enumValues);
  if (enumLabel !== undefined) {
    return enumLabel;
  }
  const limited = absoluteDisplayText(value, absoluteDisplayLimit);
  if (limited !== undefined) {
    return appendDisplayUnit(limited, value, unit, undefined, locale);
  }
  const format = defaultComponentNumberFormat(value, resolved);
  const text = formatTableCell(value, format, resolved.missingText, {
    unit: resolvedUnit(resolved),
    displayUnit: unit,
    absoluteDisplayLimit,
    locale,
    displayDictionaries: slot?.displayDictionaries,
  });
  return appendDisplayUnit(text, value, unit, format, locale);
}

/** Sign selects the authored mapping; fixed arrows include zero like fixed colors. */
export function alignedCellArrow(
  column: TableColumn,
  data: NamedDataSlots,
  row: AlignedTableRow,
): string {
  if (!column.arrowRule || alignedFallback(column.field, data, row)) {
    return '';
  }
  const resolved = resolveField(column.field, data);
  const value = alignedFieldValue(column.field, data, row);
  if (tableEnumLabel(value, column.enumValues) !== undefined) {
    return '';
  }
  if (
    isDictionaryValueFormat(resolved.format) &&
    lookupDisplayDictionary(
      ownEntry(data, resolved.data)?.displayDictionaries ?? null,
      resolved.format.id,
      value,
    ) !== undefined
  ) {
    return '';
  }
  if (value == null) {
    return '';
  }
  if (resolved.format && !compatibleTableFormat(value, resolved.format)) {
    return '';
  }
  if (finiteNumber(value) === undefined) {
    return '';
  }
  const direction = valuePolarity(
    value,
    absoluteDisplayText(value, column.absoluteDisplayLimit) === undefined
      ? resolved.format
      : undefined,
  );
  let arrow: 'up' | 'down' | 'none';
  if (column.arrowRule.mode === 'fixed') {
    arrow = column.arrowRule.arrow;
  } else {
    arrow = direction === 'neutral' ? 'none' : column.arrowRule[direction];
  }
  return { up: '↑', down: '↓', none: '' }[arrow];
}
