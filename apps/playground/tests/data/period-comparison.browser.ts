// Browser invariants for inline & query-page period comparison (global sort, numeric filter, period switch, XLSX export, 100k domain).
// Spec: docs/page-metadata/data-sources.md#period-comparison
import { createRequire } from 'node:module';
import { expect, test, type Locator } from '@playwright/test';
import type { WorkbookReader } from '../fixture-values';

interface ComparisonCall {
  sourceIds?: string[];
  query: {
    pagination: { offset: number; limit: number };
    filterValues: Array<{ target: string; queryField: string; values: string[] }>;
    tableFilters?: unknown[];
  };
}

const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);

const firstCell = (table: Locator): Promise<string> =>
  table
    .locator('tbody tr')
    .first()
    .locator('td')
    .first()
    .innerText();

test('inline period comparison supports global sort, numeric range filter, all period modes and full XLSX export', async ({
  page,
}): Promise<void> => {
  await page.clock.install({ time: new Date('2026-10-29T12:00:00+08:00') });
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));

  const table = page.locator('[data-component="pcmp-comparison/pcmp-comparison-table"]');
  const period = page.locator('[data-filter-id="pcmp-period"]');
  await page.goto('/pages/data-formats-and-compute?section=pcmp-comparison#pcmp-comparison');
  await expect(table.locator('tbody tr').filter({ hasText: '甲' })).toContainText('+10P');
  await expect(table.locator('tbody tr')).toHaveCount(5);

  const sort = table.locator('th[data-column-field="previous-growth"] .sort-toggle');
  await sort.click();
  await sort.click();
  await expect.poll((): Promise<string> => firstCell(table)).toBe('末行');

  const downloaded = page.waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await downloaded).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.rowCount).toBe(9);
  expect(sheet.getCell('A2').text).toBe('末行');
  expect(sheet.getCell('H2').value).toBe(60);
  expect(sheet.getCell('H2').numFmt).toBe('+0.#"P";-0.#"P";0"P"');

  const header = table.locator('th[data-column-field="previous-growth"]');
  await header.locator('summary').click();
  await header.getByRole('textbox', { name: '数值下限' }).fill('100');
  await header.getByRole('textbox', { name: '数值下限' }).press('Enter');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.locator('tbody')).toContainText('末行');

  await page.reload();
  for (const mode of ['年', '季', '近一年', '月'] as const) {
    await period.getByRole('button', { name: mode, exact: true }).click();
    await expect(table.locator('tbody tr').filter({ hasText: '甲' })).toBeVisible();
    if (mode === '年' || mode === '近一年') {
      const cells = await table
        .locator('tbody tr')
        .filter({ hasText: '甲' })
        .getByRole('cell')
        .allTextContents();
      expect(cells[4]).toBe(cells[5]);
    }
  }
  expect(errors).toEqual([]);
});

test('query-page period comparison paginates bounded keys, pushes current metric filters, exports 23 rows and handles 100k domain', async ({
  page,
}): Promise<void> => {
  await page.clock.install({ time: new Date('2026-10-30T12:00:00+08:00') });
  await page.addInitScript((): void => {
    const recordedCalls: unknown[] = [];
    Object.assign(window, { __comparisonCalls: recordedCalls });
    window.addEventListener('metriccanvas:synthetic-comparison-page', (event): number =>
      recordedCalls.push((event as CustomEvent).detail),
    );
  });
  const calls = (): Promise<ComparisonCall[]> =>
    page.evaluate(
      (): ComparisonCall[] =>
        (
          window as unknown as {
            __comparisonCalls: ComparisonCall[];
          }
        ).__comparisonCalls,
    );

  const table = page.locator('[data-component="pcmpq-comparison/pcmpq-comparison-table"]');
  const period = page.locator('[data-filter-id="pcmpq-period"]');
  await page.goto('/pages/data-formats-and-compute?section=pcmpq-comparison#pcmpq-comparison');
  await expect(table.locator('tbody tr')).toHaveCount(10);
  await expect.poll((): Promise<string> => firstCell(table)).toBe('C000023');
  await expect(table.locator('tbody tr').first()).toContainText('+75%');
  await expect(table.locator('tbody tr').first()).toContainText('+10P');
  await expect(table.locator('th[data-column-field="previous-growth"] .sort-toggle')).toHaveCount(
    0,
  );

  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect.poll((): Promise<string> => firstCell(table)).toBe('C000013');
  const secondCalls = (await calls()).slice(3);
  expect(secondCalls[0].query.pagination).toEqual({ offset: 10, limit: 10 });
  for (const call of secondCalls.slice(1)) {
    const keys =
      call.query.filterValues.find(
        (v): boolean => v.target === 'dimension' && v.queryField === 'customer',
      )?.values ?? [];
    expect(keys).toHaveLength(10);
  }

  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(3);
  const downloaded = page.waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await downloaded).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.rowCount).toBe(24);
  expect(sheet.getCell('G2').value).toBe(10);
  expect(sheet.getCell('G2').numFmt).toBe('+0.#"P";-0.#"P";0"P"');

  await page.goto('/pages/data-formats-and-compute?section=pcmpq-comparison#pcmpq-comparison');
  const header = table.locator('th[data-column-field="current-sales"]');
  await header.locator('summary').click();
  await header.getByRole('textbox', { name: '数值下限' }).fill('300');
  await header.getByRole('textbox', { name: '数值下限' }).press('Enter');
  await expect
    .poll(
      async (): Promise<unknown[] | undefined> =>
        (await calls())
          .filter((c): boolean | undefined =>
            c.sourceIds?.some((id): boolean => id === 'current' || id.endsWith('-current')),
          )
          .at(-1)?.query.tableFilters,
    )
    .toContainEqual({ target: 'metricRange', metric: 'sales', from: 300 });
  expect(
    (await calls())
      .filter(
        (c): boolean =>
          !c.sourceIds?.some((id): boolean => id === 'current' || id.endsWith('-current')),
      )
      .every((c): boolean => !c.query.tableFilters?.length),
  ).toBe(true);

  await period.getByRole('button', { name: '年', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(10);
  await page.goto(
    '/pages/data-formats-and-compute?section=pcmpq-comparison&state=large#pcmpq-comparison',
  );
  await expect.poll((): Promise<string> => firstCell(table)).toBe('C100000');
  expect(await calls()).toHaveLength(3);
});
