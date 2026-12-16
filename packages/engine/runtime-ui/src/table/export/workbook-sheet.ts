import {
  engineUiMessages,
  isEnglishLocale,
  localizeEngineErrorMessage,
  type FieldBinding,
  type TableColumnNode,
  type TableComponent,
} from '@metriccanvas/page/internal';
import type { CellObject, SheetData } from 'write-excel-file/universal';
import {
  buildTableColumnLayout,
  DEFAULT_NULL_TEXT,
  projectTableRows,
  resolveField,
  tableDataWarnings,
  type NamedDataSlots,
  type TableColumnLayout,
} from '../../../../widgets/src/internal';
import { tableWorkbookCell } from './workbook-cell';
import { workbookColumnUnit } from './workbook-numeric-cell';

export interface WorkbookTable {
  component: TableComponent;
  data: NamedDataSlots;
  name: string;
  children?: readonly WorkbookTable[];
  locale?: string;
}
export interface WorkbookSheet {
  sheet: string;
  data: SheetData;
  columns: Array<{ width: number }>;
  stickyRowsCount: number;
}

function appendBracketed(text: string, suffix: string, locale?: string): string {
  return isEnglishLocale(locale) ? `${text} (${suffix})` : `${text}（${suffix}）`;
}

function columnTitle(
  binding: FieldBinding,
  data: NamedDataSlots,
  given?: string,
  explicitUnit?: string,
  locale?: string,
): string {
  const resolved = resolveField(binding, data);
  const definition = resolved.definition;
  const text = given ?? definition?.label ?? resolved.field;
  const { raw, unit } = workbookColumnUnit(resolved, explicitUnit, locale);
  const ui = engineUiMessages(locale);
  if (raw && !unit) {
    return appendBracketed(text, ui.rawValueSuffix, locale);
  }
  if (raw && unit) {
    const suffix = isEnglishLocale(locale) ? ` (${unit})` : `（${unit}）`;
    return text.endsWith(suffix) ? text : appendBracketed(text, unit, locale);
  }
  return unit && !text.includes(unit) ? appendBracketed(text, unit, locale) : text;
}

type ExportColumn =
  | Extract<TableColumnNode, { kind: 'group' }>
  | (Exclude<TableColumnNode, { kind: 'group' }> & { title: string });
interface ExtraField {
  field: FieldBinding;
  pinned: FieldBinding | undefined;
}
interface ExtraColumn {
  field: FieldBinding;
  title: string;
  pinnedTop?: { field: FieldBinding };
}

export function exportColumns(
  nodes: TableColumnNode[],
  data: NamedDataSlots,
  titleFor = columnTitle,
  locale?: string,
): TableColumnNode[] {
  let groupIndex = 0;
  return nodes.map((node): ExportColumn => {
    if (node.kind === 'group') {
      return { ...node, children: exportColumns(node.children, data, titleFor, locale) };
    }
    const title = titleFor(node.field, data, node.title, node.unit, locale);
    const extras = (['secondaryField', 'badgeField'] as const).flatMap((key): ExtraField[] =>
      node[key] ? [{ field: node[key], pinned: node.pinnedTop?.[key] }] : [],
    );
    if (!extras.length) {
      return { ...node, title };
    }
    return {
      kind: 'group',
      id: `export-${groupIndex++}`,
      title,
      children: [
        { ...node, title: titleFor(node.field, data, undefined, node.unit, locale) },
        ...extras.map(({ field, pinned }): ExtraColumn => ({
          field,
          title: titleFor(field, data, undefined, undefined, locale),
          ...(pinned ? { pinnedTop: { field: pinned } } : {}),
        })),
      ],
    };
  });
}

type HeaderGrid = Array<Array<CellObject | null>>;

function placeHeader(
  rows: HeaderGrid,
  row: number,
  column: number,
  title: string,
  { rowspan, colspan }: { rowspan: number; colspan: number },
): void {
  for (let y = row; y < row + rowspan; y++) {
    for (let x = column; x < column + colspan; x++) {
      rows[y][x] = null;
    }
  }
  rows[row][column] = {
    value: title,
    rowSpan: rowspan,
    columnSpan: colspan,
    fontWeight: 'bold',
    align: 'center',
    alignVertical: 'center',
    wrap: true,
  };
}

export function headerRows(
  layout: TableColumnLayout,
  component: TableComponent,
  locale?: string,
): HeaderGrid {
  const leading = component.props.rowNumber ? 1 : 0;
  const rows: HeaderGrid = Array.from({ length: layout.headerRows.length }, (): HeaderGrid[number] =>
    Array(layout.leaves.length + leading),
  );
  if (component.props.rowNumber) {
    placeHeader(
      rows,
      0,
      0,
      component.props.rowNumber.title ?? engineUiMessages(locale).rowNumberTitle,
      { rowspan: rows.length, colspan: 1 },
    );
  }
  layout.headerRows.forEach((cells, row): void => {
    let column = leading;
    for (const cell of cells) {
      while (rows[row][column] === null) {
        column++;
      }
      placeHeader(rows, row, column, cell.title, cell);
      column += cell.colspan;
    }
  });
  return rows;
}

export function tableWorkbookSheet(
  table: WorkbookTable,
  signal: AbortSignal,
  locale?: string,
): WorkbookSheet {
  signal.throwIfAborted();
  const activeLocale = table.locale ?? locale;
  const { component, data, name } = table;
  if (!component.props.columns.length) {
    throw new Error(engineUiMessages(activeLocale).noVisibleColumns);
  }
  const layout = buildTableColumnLayout(
    exportColumns(component.props.columns, data, columnTitle, activeLocale),
  );
  const rows: SheetData = headerRows(layout, component, activeLocale);
  const stickyRowsCount = rows.length;
  const missingText = tableDataWarnings(data).length > 0 ? DEFAULT_NULL_TEXT : null;
  projectTableRows(data, component.props).forEach((row, index): void => {
    signal.throwIfAborted();
    const cells = layout.leaves.map((column): ReturnType<typeof tableWorkbookCell> =>
      tableWorkbookCell(column, row, data, missingText, activeLocale),
    );
    if (component.props.rowNumber) {
      cells.unshift(row.kind === 'pinnedTop' ? null : (row.bodyIndex ?? index) + 1);
    }
    rows.push(cells);
  });
  const widths = layout.leaves.map((column): number => column.width ?? 150);
  if (component.props.rowNumber) {
    widths.unshift(component.props.rowNumber.width ?? 64);
  }
  return {
    sheet: name,
    data: rows,
    stickyRowsCount,
    columns: widths.map((width): { width: number } => ({
      width: Math.min(60, Math.max(14, width / 7)),
    })),
  };
}

type WarningRow = Array<string | number>;

export function warningWorkbookSheet(
  tables: readonly WorkbookTable[],
  sheets: readonly WorkbookSheet[],
  locale?: string,
): WorkbookSheet | undefined {
  const activeLocale = locale ?? tables.find((table): string | undefined => table.locale)?.locale;
  const ui = engineUiMessages(activeLocale);
  const sources = tables.flatMap((table): WorkbookTable[] => [table, ...(table.children ?? [])]);
  const warnings = sources.flatMap((table): WarningRow[] =>
    tableDataWarnings(table.data).map((warning): WarningRow => [
      table.name,
      warning.sourceId,
      localizeEngineErrorMessage(warning.message, activeLocale),
      warning.count,
    ]),
  );
  if (!warnings.length) {
    return undefined;
  }
  const names = new Set(sheets.map((sheet): string => sheet.sheet));
  let name = ui.exportAnomalySheetName;
  let suffix = 1;
  while (names.has(name)) {
    name = `${ui.exportAnomalySheetName}${suffix++}`;
  }
  return {
    sheet: name,
    stickyRowsCount: 2,
    columns: [24, 30, 68, 12].map((width): { width: number } => ({ width })),
    data: [
      [{ value: ui.exportAnomalyBanner, fontWeight: 'bold', textColor: '#8A5700' }],
      [
        ui.exportAnomalyColTable,
        ui.exportAnomalyColSource,
        ui.exportAnomalyColIssue,
        ui.exportAnomalyColCount,
      ].map((value): { value: string; fontWeight: 'bold' } => ({ value, fontWeight: 'bold' })),
      ...warnings,
    ],
  };
}
