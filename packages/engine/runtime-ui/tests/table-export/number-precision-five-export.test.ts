import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { parsePage } from '@metriccanvas/page';
import type { TableComponent } from '@metriccanvas/page/internal';
import { encodeTableWorkbook } from '../../src/table/export/workbook';
import { prepareTableExport } from '../../src/table/export/prepare';

it('exports the precision scene with raw numeric cells and editable numeric precision', async (): Promise<void> => {
  const raw: unknown = JSON.parse(
    readFileSync('packages/page/fixtures/contract-valid/number-precision-five.json', 'utf8'),
  );
  const parsed = parsePage(raw);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const component = page.sections[0].components[0] as TableComponent;
  const data = await prepareTableExport({
    page,
    component,
    state: { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} },
    queries: new Map(),
    controller: new AbortController(),
    gateway: {
      async fetchData(): Promise<never> {
        throw Error('Inline data must not fetch');
      },
    },
  });
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  const sheet = book.worksheets[0];
  expect(sheet.rowCount).toBe(15);
  for (const [index, format] of [
    '#,##0.###;-#,##0.###;0',
    '+#,##0.###;-#,##0.###;0',
    '#,##0.####;-#,##0.####;0',
    '+#,##0.####;-#,##0.####;0',
    '#,##0.#####;-#,##0.#####;0',
    '+#,##0.#####;-#,##0.#####;0',
  ].entries()) {
    const cell = sheet.getCell(2, index + 2);
    expect(cell.value).toBe(1234.12345678);
    expect(cell.numFmt).toBe(format);
  }
  expect(sheet.getCell('G12').numFmt).toBe('+#,##0.#####;-#,##0.#####;0');
  expect(sheet.getCell('G15').value).toBeNull();
});
