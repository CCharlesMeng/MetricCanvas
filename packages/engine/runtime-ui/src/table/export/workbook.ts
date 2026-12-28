import { engineUiMessages, type TableComponent } from '@metriccanvas/page/internal';
import type { NamedDataSlots } from '../../../../widgets/src/internal';
import {
  tableWorkbookSheet,
  warningWorkbookSheet,
  type WorkbookTable,
  type WorkbookSheet,
} from './workbook-sheet';
import { paginateWorkbookSheets } from './workbook-pages';
import { hierarchyWorkbookSheet } from './workbook-hierarchy';
import { applyWorkbookPrecision, limitWorkbookFormats } from './workbook-number-format';

export function tableExportFilename(component: TableComponent, locale?: string): string {
  const fallback = engineUiMessages(locale).defaultTableFilename;
  const configured = component.props.toolbar?.export?.filename ?? '';
  const title = component.props.title ?? '';
  const name = configured || title || fallback;
  return `${
    name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/\.xlsx$/i, '')
      .slice(0, 120) || fallback
  }.xlsx`;
}

export async function encodeTableWorkbook(
  component: TableComponent,
  data: NamedDataSlots,
  signal: AbortSignal,
  locale?: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return encodeWorkbookTables(
    [{ component, data, name: engineUiMessages(locale).defaultTableFilename, locale }],
    signal,
    locale,
  );
}

function worksheetName(name: string): string {
  if (name === 'History' || /[*?:/\\[\]]/.test(name) || /^'|'$/.test(name)) {
    throw new Error(`Invalid worksheet name: ${name}`);
  }
  return name.slice(0, 31);
}

function workbookSheets(
  tables: readonly WorkbookTable[],
  signal: AbortSignal,
  locale?: string,
): WorkbookSheet[] {
  const names = new Set<string>();
  return tables.map((table): WorkbookSheet => {
    const name = worksheetName(table.name);
    const key = name.toLowerCase();
    if (names.has(key)) {
      throw new Error(`Worksheet name already exists: ${name}`);
    }
    names.add(key);
    const input = { ...table, name };
    return table.children
      ? hierarchyWorkbookSheet(input, signal, locale)
      : tableWorkbookSheet(input, signal, locale);
  });
}

export async function encodeWorkbookTables(
  tables: readonly WorkbookTable[],
  signal: AbortSignal,
  locale?: string,
): Promise<Uint8Array<ArrayBuffer>> {
  signal.throwIfAborted();
  const { default: writeExcelFile } = await import('write-excel-file/universal');
  const dataSheets = workbookSheets(tables, signal, locale);
  const warnings = warningWorkbookSheet(tables, dataSheets, locale);
  if (warnings) {
    dataSheets.push(warnings);
  }
  const sheets = paginateWorkbookSheets(dataSheets);
  const remainingFormats = limitWorkbookFormats(sheets, signal);
  const blob = await writeExcelFile(sheets, { fontFamily: 'Calibri', fontSize: 11 }).toBlob();
  const buffer = await blob.arrayBuffer();
  signal.throwIfAborted();
  return applyWorkbookPrecision(new Uint8Array(buffer), sheets, remainingFormats, signal);
}

export async function downloadTableWorkbook(
  component: TableComponent,
  data: NamedDataSlots,
  signal: AbortSignal,
  locale?: string,
): Promise<void> {
  const bytes = await encodeTableWorkbook(component, data, signal, locale);
  await downloadWorkbookBytes(component, bytes, signal, locale);
}
export async function downloadWorkbookBytes(
  component: TableComponent,
  bytes: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
  locale?: string,
): Promise<void> {
  signal.throwIfAborted();
  const url = URL.createObjectURL(
    new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = tableExportFilename(component, locale);
  link.hidden = true;
  document.body.appendChild(link);
  try {
    signal.throwIfAborted();
    link.click();
  } finally {
    link.remove();
    setTimeout((): void => URL.revokeObjectURL(url), 1000);
  }
}
