import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { chooseTree, closeSelection, openSelection } from '../selection-actions';

const ExcelJS: typeof import('../../../../packages/engine/node_modules/exceljs') = createRequire(
  import.meta.url,
)('../../../../packages/engine/node_modules/exceljs');

async function exportCounts(table: ReturnType<Page['locator']>): Promise<number[]> {
  const pending = table.page().waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const download = await pending;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await download.path()));
  expect(workbook.worksheets.map((worksheet): string => worksheet.name)).toEqual(['父子表格']);
  const sheet = workbook.worksheets[0];
  const counts = [0, 0];
  expect(sheet.getCell('A1').value).toBe('地区部');
  sheet.eachRow((row, number): void => {
    if (number === 1) {
      return;
    }
    if (row.getCell(1).value !== null) {
      counts[0]++;
      return;
    }
    if (typeof row.getCell(3).value === 'number') {
      counts[1]++;
    }
  });
  return counts;
}

test('exports complete children before expansion and ignores child-local paging and search', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/table-hierarchy-and-expansion#ths-hierarchy');
  const table = page.locator('[data-component="ths-hierarchy/region-office-table"]');
  await expect(table.getByRole('cell', { name: '华东', exact: true })).toBeVisible();
  expect(await exportCounts(table)).toEqual([4, 17]);
  await table.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  const child = table.getByRole('region', { name: '子表格', exact: true });
  await expect(child.getByRole('cell', { name: '上海', exact: true })).toBeVisible();
  await child.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(child.getByRole('cell', { name: '浙江', exact: true })).toBeVisible();
  expect(await exportCounts(table)).toEqual([4, 17]);
  await child.getByRole('searchbox').fill('上海');
  await child.getByRole('searchbox').press('Enter');
  await expect(child.getByRole('cell', { name: '上海', exact: true })).toBeVisible();
  expect(await exportCounts(table)).toEqual([4, 17]);
  const region = page.locator('[data-filter-id="region"]');
  await chooseTree(region, '上海');
  await closeSelection(region);
  await expect(table.getByRole('cell', { name: '上海', exact: true })).toBeVisible();
  expect(await exportCounts(table)).toEqual([1, 1]);
  await openSelection(region);
  await region.getByRole('button', { name: '清空地区范围', exact: true }).click();
  await closeSelection(region);
  await expect(table.getByRole('cell', { name: '中国区', exact: true })).toBeVisible();
  expect(await exportCounts(table)).toEqual([4, 17]);
});

test('IOC global restores every parent and complete Excel after a region or office selection', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/table-hierarchy-and-expansion#ths-hierarchy');
  const table = page.locator('[data-component="ths-hierarchy/region-office-table"]');
  const region = page.locator('[data-filter-id="region"]');
  await chooseTree(region, '华东');
  await expect(table.getByRole('cell', { name: '华东', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: '中国区', exact: true })).toHaveCount(0);
  expect(await exportCounts(table)).toEqual([1, 5]);
  await chooseTree(region, '全球');
  await expect(table.getByRole('cell', { name: '中国区', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/region-dept=%E5%85%A8%E7%90%83/);
  expect(await exportCounts(table)).toEqual([4, 17]);
  await chooseTree(region, '上海');
  await expect(table.getByRole('cell', { name: '上海', exact: true })).toBeVisible();
  expect(await exportCounts(table)).toEqual([1, 1]);
  await chooseTree(region, '全球');
  await expect(table.getByRole('cell', { name: '中国区', exact: true })).toBeVisible();
  await expect(table.getByRole('region', { name: '子表格', exact: true })).toHaveCount(0);
  expect(await exportCounts(table)).toEqual([4, 17]);
});
