// Browser invariants for table header filter defaults (atomic inline, hidden column retention, remote DQE).
// Spec: docs/page-metadata/components/table.md#column-filter-defaults
import { createRequire } from 'node:module';
import { expect, test, type Locator, type Page } from '@playwright/test';
import simRows from '../../../../tools/dqe-sim/fixtures/object-query.json' with { type: 'json' };
import type { WorkbookReader } from '../fixture-values';

const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);
const eastCount = simRows.filter((row): boolean => row['区域'] === '东区').length;

const tableByTitle = (page: Page, title: string): Locator =>
  page
    .locator('.table-widget')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const filterDetails = (target: Locator, column: string): Locator =>
  target.getByRole('columnheader', { name: column, exact: true }).locator('details.filter');

async function clearFilter(target: Locator, column: string): Promise<void> {
  const control = filterDetails(target, column);
  await control.locator('summary').click();
  const checked = control.locator('input[type=checkbox]:checked');
  while (await checked.count()) {
    await checked.first().uncheck();
  }
  await control.locator('summary').click();
}

async function exportedRowCount(page: Page, target: Locator): Promise<number> {
  const pending = page.waitForEvent('download');
  await target.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await pending).path());
  return workbook.worksheets[0].rowCount - 1;
}

test('inline header defaults stay isolated across shared sources, keep hidden clears and reset on reload', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/table-search-and-filters#tables');
  const first = tableByTitle(page, '待审批且编码为1');
  const second = tableByTitle(page, '同源独立默认值');
  const missing = tableByTitle(page, '默认值当前无匹配记录');

  await expect(first.getByRole('cell', { name: 'A001', exact: true })).toBeVisible();
  await expect(first.getByRole('cell', { name: 'A003', exact: true })).toBeVisible();
  await expect(second.getByRole('cell', { name: 'A002', exact: true })).toBeVisible();
  await expect(second.getByRole('cell', { name: 'A005', exact: true })).toBeVisible();
  expect(await exportedRowCount(page, first)).toBe(2);

  await filterDetails(missing, '审批状态').locator('summary').click();
  await expect(missing.getByRole('checkbox', { name: /archived/ })).toBeChecked();
  await filterDetails(missing, '审批状态').locator('summary').click();

  await clearFilter(first, '审批状态');
  await page.getByRole('button', { name: '审批状态列', exact: true }).click();
  await page.getByRole('option', { name: '隐藏审批状态', exact: true }).click();
  await expect(first.getByRole('columnheader', { name: '审批状态', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '审批状态列', exact: true }).click();
  await page.getByRole('option', { name: '显示审批状态', exact: true }).click();
  await expect(filterDetails(first, '审批状态').locator('summary')).not.toHaveClass(/active/);

  await clearFilter(first, '数值编码');
  expect(await exportedRowCount(page, first)).toBe(6);
  await expect(second.getByRole('cell', { name: 'A005', exact: true })).toBeVisible();

  await page.reload();
  await expect(filterDetails(first, '审批状态').locator('summary')).toHaveClass(/active/);
  expect(await exportedRowCount(page, first)).toBe(2);
});

test('remote query table sends default column filters on first fetch, pagination and clear', async ({
  page,
}): Promise<void> => {
  const requests: Array<{
    object_type?: string;
    output_fields?: string[];
    filter?: { fields?: Array<{ field_name: string; operator: string; value_list: string[] }> };
  }> = [];
  page.on('request', (request): void => {
    if (request.method() === 'POST' && request.url().includes('/dsl/execute')) {
      requests.push(...(request.postDataJSON().dsl_list ?? []));
    }
  });
  await page.goto('/pages/table-search-and-filters#static-defaults');
  const target = tableByTitle(page, '东区审批记录（合成 DQE）');
  await expect(target.getByRole('cell', { name: 'R001', exact: true })).toBeVisible();
  await expect(target.getByRole('cell', { name: 'R003', exact: true })).toBeVisible();

  const mainQueries = (): typeof requests =>
    requests.filter(
      (item): boolean =>
        item.object_type === 'Demo/Approval Details' && item.output_fields?.length === 4,
    );
  expect(
    mainQueries().find((query): boolean => (query.filter?.fields?.length ?? 0) > 0)?.filter?.fields,
  ).toEqual([{ field_name: '区域', operator: '=', value_list: ['东区'] }]);

  await target.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(target.getByRole('cell', { name: 'R005', exact: true })).toBeVisible();
  expect(mainQueries().at(-1)?.filter?.fields).toEqual([
    { field_name: '区域', operator: '=', value_list: ['东区'] },
  ]);
  expect(await exportedRowCount(page, target)).toBe(eastCount);

  await clearFilter(target, '区域');
  await expect(target.getByRole('cell', { name: 'R002', exact: true })).toBeVisible();
  expect(await exportedRowCount(page, target)).toBe(simRows.length);
});
