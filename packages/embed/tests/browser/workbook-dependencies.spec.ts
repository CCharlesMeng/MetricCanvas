import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import type FullFixture from '../../../../pages/capabilities/table/table-presentation-and-columns.json';

interface WorkbookReader {
  xlsx: { readFile: (path: string) => Promise<WorkbookReader> };
  worksheets: Array<{
    rowCount: number;
    views: unknown[];
    getCell: (address: string) => { isMerged: boolean; value: unknown };
  }>;
}

const require = createRequire(import.meta.url);
const ExcelJS: { Workbook: new () => WorkbookReader } =
  createRequire(require.resolve('@metriccanvas/engine/ui'))('exceljs');

test('large XLSX exports compress in a worker and preserve every row and merged header', async ({
  page,
}): Promise<void> => {
  const full: typeof FullFixture = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/capabilities/table/table-presentation-and-columns.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const document = {
    schemaVersion: full.schemaVersion,
    id: 'workbook-dependencies-check',
    layout: full.layout,
    filters: [],
    dataSources: { 'trn-records': structuredClone(full.dataSources['trn-records']) },
    sections: [
      structuredClone(full.sections.find((s: { id: string }): boolean => s.id === 'table-row-number')),
    ],
  };
  const rows = Array.from({ length: 1000 }, (_, index): { name: string; value: number } => ({
    name: `客户${index + 1}-${'导出验证'.repeat(35)}`,
    value: index + 0.5,
  }));
  document.dataSources['trn-records'].source.rows = rows;
  const errors: string[] = [];
  const workers: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  page.on('worker', (worker): number => workers.push(worker.url()));
  await page.goto('/examples/inline.html');
  await page.evaluate((pageDocument): void => {
    window.runtime.destroy();
    window.runtime = MetricCanvas.mount('#dashboard', { document: pageDocument });
  }, document);
  await expect(page.getByRole('cell', { name: rows[0].name, exact: true })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const file = await downloaded;
  expect(await file.failure()).toBeNull();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await file.path()));
  const sheet = workbook.worksheets[0];
  expect(sheet.rowCount).toBe(rows.length + 2);
  expect(sheet.getCell('A2').isMerged).toBe(true);
  expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 });
  expect(sheet.getCell('A1002').value).toBe(1000);
  expect(sheet.getCell('B3').value).toBe(rows[0].name);
  expect(sheet.getCell('B1002').value).toBe(rows[999].name);
  expect(sheet.getCell('C1002').value).toBe(999.5);
  expect(workers.some((url): boolean => url.startsWith('blob:'))).toBe(true);
  expect(errors).toEqual([]);
});
