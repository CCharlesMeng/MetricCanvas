import { engineUiMessages } from '@metriccanvas/page/internal';
import type { SheetData } from 'write-excel-file/universal';
import { projectTableRows } from '../../../../widgets/src/internal';
import { tableWorkbookSheet, type WorkbookSheet, type WorkbookTable } from './workbook-sheet';

const INSTANCE_COUNT_MISMATCH = '父子导出实例数量不一致';

/** Child blocks share a worksheet with their parent and start one physical column later. */
export function hierarchyWorkbookSheet(
  table: WorkbookTable,
  signal: AbortSignal,
  locale?: string,
): WorkbookSheet {
  const activeLocale = table.locale ?? locale;
  const sheet = tableWorkbookSheet(table, signal, activeLocale);
  const children = table.children;
  if (!children || children.length !== (table.data.main?.snapshot.rows?.length ?? 0)) {
    throw new Error(INSTANCE_COUNT_MISMATCH);
  }
  const rows = projectTableRows(table.data, table.component.props);
  const data = sheet.data.slice(0, sheet.stickyRowsCount);
  rows.forEach((row, index): void => {
    signal.throwIfAborted();
    data.push(sheet.data[sheet.stickyRowsCount + index]);
    if (row.kind === 'pinnedTop') {
      return;
    }
    if (row.bodyIndex === undefined) {
      throw new Error(INSTANCE_COUNT_MISMATCH);
    }
    appendChild(data, sheet.columns, children[row.bodyIndex], signal, activeLocale);
  });
  return { ...sheet, data };
}

function appendChild(
  data: SheetData,
  columns: WorkbookSheet['columns'],
  table: WorkbookTable,
  signal: AbortSignal,
  locale?: string,
): void {
  const activeLocale = table.locale ?? locale;
  const child = tableWorkbookSheet(table, signal, activeLocale);
  for (const row of child.data) {
    data.push([null, ...row]);
  }
  if (child.data.length === child.stickyRowsCount) {
    data.push([
      null,
      {
        value: engineUiMessages(activeLocale).emptyData,
        columnSpan: child.columns.length,
        align: 'center',
      },
    ]);
  }
  child.columns.forEach((column, index): void => {
    const position = index + 1;
    columns[position] = { width: Math.max(columns[position]?.width ?? 0, column.width) };
  });
}
