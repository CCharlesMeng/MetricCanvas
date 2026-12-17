import {
  isDictionaryValueFormat,
  isTimeValueFormat,
  type FieldDefinition,
  type FieldValue,
  type TableColumn,
  type TimeValueFormat,
} from '@metriccanvas/page/internal';
import type { Cell, CellObject } from 'write-excel-file/universal';
import {
  absoluteDisplayText,
  alignedCellArrow,
  alignedCellText,
  alignedFallback,
  alignedFieldValue,
  compatibleTableFormat,
  formatTableCell,
  formatValue,
  hasDisplayValue,
  lookupDisplayDictionary,
  resolveField,
  tableEnumLabel,
  tableRowColumn,
  tableValueColor,
  type AlignedTableRow,
  type NamedDataSlots,
} from '../../../../widgets/src/internal';
import { literalWorkbookFormat, numericWorkbookCell } from './workbook-numeric-cell';

function plainText(html: string): string {
  if (typeof DOMParser !== 'undefined') {
    return (
      new DOMParser().parseFromString(html.replace(/<br\s*\/?\s*>/gi, '\n'), 'text/html').body
        .textContent ?? ''
    );
  }
  return html
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function dateCell(value: unknown, type: 'date' | 'datetime'): CellObject {
  const date = new Date(String(value));
  if (!Number.isFinite(date.getTime())) {
    return { value: String(value), type: String };
  }
  return {
    value: date,
    type: Date,
    format: type === 'date' ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss',
  };
}

function valueCell(value: unknown, type?: FieldDefinition['type']): CellObject {
  if (typeof value === 'boolean') {
    return { value, type: Boolean };
  }
  if (type === 'semanticHtml') {
    return { value: plainText(String(value)), type: String };
  }
  if (type === 'date' || type === 'datetime') {
    return dateCell(value, type);
  }
  return { value: typeof value === 'string' ? value : JSON.stringify(value), type: String };
}

export function tableWorkbookCell(
  bodyColumn: TableColumn,
  row: AlignedTableRow,
  data: NamedDataSlots,
  missingText: string | null,
  locale?: string,
): Cell {
  const column = tableRowColumn(bodyColumn, row, data);
  const resolved = resolveField(column.field, data);
  const value = alignedFieldValue(column.field, data, row);
  const fallback = alignedFallback(column.field, data, row);
  if (fallback) {
    return {
      value: isTimeValueFormat(resolved.format)
        ? formatTableCell(fallback.raw, resolved.format, undefined, { locale })
        : String(fallback.raw),
      type: String,
    };
  }
  if (!hasDisplayValue(value)) {
    return resolved.missingText === undefined
      ? missingText
      : formatValue(value, resolved.format, resolved.missingText, { locale });
  }
  const label = tableEnumLabel(value, column.enumValues);
  if (label !== undefined) {
    return { value: label, type: String };
  }
  if (isDictionaryValueFormat(resolved.format)) {
    const mapped = lookupDisplayDictionary(
      data[resolved.data]?.displayDictionaries ?? null,
      resolved.format.id,
      value,
    );
    return { value: mapped ?? String(value), type: String };
  }
  if (
    typeof value === 'number' &&
    absoluteDisplayText(value, column.absoluteDisplayLimit) !== undefined
  ) {
    return limitedNumberCell(column, row, data, value, locale);
  }
  if (isTimeValueFormat(resolved.format)) {
    return timeCell(
      value,
      resolved.format,
      alignedCellArrow(column, data, row),
      column.arrowRule?.position === 'after',
      locale,
    );
  }
  if (resolved.format && !compatibleTableFormat(value, resolved.format)) {
    return { value: formatTableCell(value, resolved.format, undefined, { locale }), type: String };
  }
  if (typeof value === 'number') {
    return numericWorkbookCell(value, resolved, {
      displayUnit: column.unit,
      arrow: alignedCellArrow(column, data, row),
      after: column.arrowRule?.position === 'after',
      absoluteDisplayLimit: column.absoluteDisplayLimit,
      locale,
    });
  }
  return valueCell(value, resolved.definition?.type);
}

/** Time exports are text, so authored arrows join the same text instead of a numeric format. */
function timeCell(
  value: FieldValue,
  format: TimeValueFormat,
  arrow: string,
  after: boolean,
  locale?: string,
): CellObject {
  const text = formatTableCell(value, format, undefined, { locale });
  let display = text;
  if (arrow) {
    display = after ? `${text} ${arrow}` : `${arrow} ${text}`;
  }
  return { value: display, type: String };
}

function workbookTextColor(color?: 'green' | 'red'): string | undefined {
  if (color === 'green') {
    return '#52C41A';
  }
  return color === 'red' ? '#F5222D' : undefined;
}

/** Like adaptive formats, freeze the displayed text in a number format and retain the raw value. */
function limitedNumberCell(
  column: TableColumn,
  row: AlignedTableRow,
  data: NamedDataSlots,
  value: number,
  locale?: string,
): CellObject {
  const text = alignedCellText(column.field, data, row, {
    enumValues: column.enumValues,
    unit: column.unit,
    absoluteDisplayLimit: column.absoluteDisplayLimit,
    locale,
  });
  const arrow = alignedCellArrow(column, data, row);
  let display = text;
  if (arrow) {
    display = column.arrowRule?.position === 'after' ? `${text} ${arrow}` : `${arrow} ${text}`;
  }
  const textColor = workbookTextColor(tableValueColor(value, column));
  return { value, type: Number, format: literalWorkbookFormat(display), textColor };
}
