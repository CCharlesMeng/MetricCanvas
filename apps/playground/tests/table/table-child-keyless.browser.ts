import { createRequire } from 'node:module';
import { expect, type Page, test } from '@playwright/test';
import { chooseTree, closeSelection } from '../selection-actions';

const ExcelJS: typeof import('../../../../packages/engine/node_modules/exceljs') = createRequire(
  import.meta.url,
)('../../../../packages/engine/node_modules/exceljs');
async function workbook(
  table: ReturnType<Page['locator']>,
): Promise<InstanceType<typeof ExcelJS.Workbook>> {
  const pending = table.page().waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const file = await pending;
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  return book;
}
function counts(book: InstanceType<typeof ExcelJS.Workbook>): number[] {
  const result = [0, 0];
  expect(book.worksheets.map((sheet): string => sheet.name)).toEqual(['父子表格']);
  book.worksheets[0].eachRow((row, number): void => {
    if (number === 1) {
      return;
    }
    if (row.getCell(1).value !== null) {
      result[0]++;
      return;
    }
    if (typeof row.getCell(3).value === 'number') {
      result[1]++;
    }
  });
  return result;
}
test('keyless query and inline children keep duplicates, paging, folds and complete exports', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/pages/table-hierarchy-and-expansion#tck-hierarchy');
  const parent = page.locator('[data-component="tck-hierarchy/keyless-query-table"]');
  await expect(parent.getByRole('cell', { name: '华东', exact: true })).toBeVisible();
  const initial = await workbook(parent);
  expect(counts(initial)).toEqual([4, 18]);
  expect([
    initial.worksheets[0].getCell('C4').value,
    initial.worksheets[0].getCell('C5').value,
  ]).toEqual([360, 999]);
  await parent.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  const child = parent.getByRole('region', { name: '子表格', exact: true });
  const removedBusinessSubtitle = '— 代表本周期没有合同单/商务单';
  await expect(parent.getByText(removedBusinessSubtitle, { exact: true })).toHaveCount(0);
  await expect(child.getByText(removedBusinessSubtitle, { exact: true })).toHaveCount(0);
  await expect(parent.locator('.subtitle')).toHaveCount(0);
  await expect(child.locator('.subtitle')).toHaveCount(0);
  await expect(child.getByRole('cell', { name: '上海', exact: true })).toHaveCount(2);
  await expect(child.getByRole('cell', { name: '999', exact: true })).toBeInViewport();
  await child.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(child.getByRole('cell', { name: '江苏', exact: true })).toBeVisible();
  await parent.getByRole('button', { name: '收起子表格', exact: true }).click();
  await parent.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  await expect(child.getByRole('cell', { name: '江苏', exact: true })).toBeVisible();
  await child.getByRole('searchbox').fill('上海');
  await child.getByRole('searchbox').press('Enter');
  await expect(child.getByRole('cell', { name: '上海', exact: true })).toHaveCount(2);
  expect(counts(await workbook(parent))).toEqual([4, 18]);
  const region = page.locator('[data-filter-id="region"]');
  await chooseTree(region, '上海');
  await closeSelection(region);
  await expect(child.getByRole('cell', { name: '上海', exact: true })).toHaveCount(2);
  expect(counts(await workbook(parent))).toEqual([1, 2]);
  const inline = page.locator('[data-component="inline-keyless/keyless-inline-table"]');
  await expect(inline.getByRole('cell', { name: '甲代表处', exact: true })).toHaveCount(2);
  await expect(inline.getByRole('cell', { name: '20', exact: true })).toBeVisible();
});

test('a one-row page stays collapsed when the parent result spans multiple pages', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/table-hierarchy-and-expansion#table-row-expansion-inline');
  const table = page.locator('[data-component="table-row-expansion-inline/customers"]');
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.getByRole('button', { name: '展开子表格', exact: true })).toHaveCount(1);
  await expect(table.getByRole('region', { name: '子表格', exact: true })).toHaveCount(0);
});

test('local parent search auto-expands the only matching row', async ({ page }): Promise<void> => {
  await page.goto('/pages/table-search-and-filters#scope-main');
  const table = page.locator('[data-component="scope-main/scope-parent"]');
  const search = table.getByPlaceholder('搜索客户、项目或负责人');
  const child = table.getByRole('region', { name: '子表格', exact: true });
  await search.fill('华南客户');
  await search.press('Enter');
  await expect(child.getByRole('cell', { name: '服务A', exact: true })).toBeVisible();
  await search.fill('无匹配客户');
  await search.press('Enter');
  await expect(child).toHaveCount(0);
});
