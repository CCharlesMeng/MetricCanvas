import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import type { WorkbookReader } from '../fixture-values';

const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);

test('Tiny OS 表格皮肤与 compact 样式、排序搜索及分页在 L2 页面保持一致', async ({
  page,
}, testInfo): Promise<void> => {
  await page.goto(
    '/pages/table-presentation-and-columns?section=tto-ordinary,tto-forecast,tto-embedded,tto-compact#tto-ordinary',
  );
  for (const id of ['tto-ordinary', 'tto-forecast', 'tto-embedded']) {
    const widget = page.locator(`[data-component="${id}/${id}-table"] .table-widget`);
    await widget.scrollIntoViewIfNeeded();
    await expect(widget).toHaveClass(/os-theme/, { timeout: 15_000 });
    await expect(widget.locator('th').first()).toHaveCSS('height', '40px');
    await expect(widget.locator('tbody td').first()).toHaveCSS('height', '48px');
    await expect(widget.locator('.sort-hint svg').first()).toHaveCSS('width', '16px');
  }
  const compact = page.locator('[data-component="tto-compact/tto-compact-table"] .table-widget');
  await expect(compact).not.toHaveClass(/os-theme/);
  await expect(compact.locator('tbody td').first()).toHaveCSS('height', '42px');
  await expect(compact.locator('.sort-hint svg')).toHaveCount(0);

  const ordinary = page.locator('[data-component="tto-ordinary/tto-ordinary-table"] .table-widget');
  await ordinary.getByRole('searchbox').fill('客户12');
  await ordinary.getByRole('searchbox').press('Enter');
  await expect(ordinary.locator('tbody tr')).toHaveCount(1);
  await ordinary.getByRole('button', { name: '清空表格搜索' }).click();
  await ordinary.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(ordinary.getByRole('button', { name: '2', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await ordinary.screenshot({ path: testInfo.outputPath('ordinary-os.png') });
});

test('表格序号列在翻页、排序、搜索、范围筛选与 Excel 导出时连续重排', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/table-presentation-and-columns?section=table-row-number,trn-embedded#table-row-number',
  );
  const table = page.locator('[data-component="table-row-number/trn-records-table"]');
  const numbers = table.locator('tbody > tr > td[data-row-number]');
  await expect(numbers).toHaveText(
    Array.from({ length: 10 }, (_, i): string => String(i + 1)),
    { timeout: 15_000 },
  );
  await table.getByRole('button', { name: '2', exact: true }).click();
  await expect(numbers.first()).toHaveText('11');
  await table.getByRole('button', { name: /^金额/ }).click();
  await table.getByRole('button', { name: /^金额/ }).click();
  await expect(numbers.first()).toHaveText('1');
  await expect(table.locator('tbody tr').first()).toContainText('客户25');
  await table.getByRole('searchbox').fill('客户2');
  await table.getByRole('searchbox').press('Enter');
  await expect(numbers).toHaveText(['1', '2', '3', '4', '5', '6', '7']);
  const downloaded = page.waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await downloaded).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('A1').value).toBe('序号');
  expect(sheet.getCell('A3').value).toBe(1);
  expect(sheet.getCell('B3').value).toBe('客户25');
  expect(sheet.getCell('A9').value).toBe(7);

  const embedded = page.locator('[data-component="trn-embedded/trn-embedded-table"]');
  await expect(embedded.locator('th[data-row-number]')).toHaveText('编号');
  await expect(embedded.locator('tbody > tr > td[data-row-number]')).toHaveText(['1', '2', '3']);
});

test('表格单元格选择写入筛选并只重查绑定明细表', async ({ page }): Promise<void> => {
  await page.goto('/pages/table-hierarchy-and-expansion#table-cell-selection');
  const source = page.locator('[data-component="table-cell-selection/regions"]');
  const details = page.locator('[data-component="table-cell-selection/tcs-details"]');
  await expect(source.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });
  const regionButton = source.getByRole('button', { name: '华南地区部', exact: true });
  await expect(regionButton).toHaveCSS('text-decoration-line', 'underline');
  await regionButton.click();
  await expect(regionButton).toHaveAttribute('aria-pressed', 'true');
  await expect(details.locator('tbody tr')).toHaveCount(1);
  await expect(details.getByRole('cell', { name: '深圳代表处', exact: true })).toBeVisible();
  await source.getByRole('button', { name: '华东地区部', exact: true }).press('Enter');
  await expect(details.getByRole('cell', { name: '杭州代表处', exact: true })).toBeVisible();
});

test('父子行展开支持内联与按需查询子表并保持独立分页', async ({ page }): Promise<void> => {
  await page.goto('/pages/table-hierarchy-and-expansion#table-row-expansion-inline');
  const inlineTable = page.locator('[data-component="table-row-expansion-inline/customers"]');
  await expect(inlineTable.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });
  await inlineTable.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  const inlineChild = inlineTable.getByRole('region', { name: '子表格', exact: true });
  await expect(inlineChild.locator('tbody tr')).toHaveCount(10);
  await inlineChild.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(inlineChild.getByRole('button', { name: '2', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );

  const queryTable = page.locator('[data-component="treq-default/treq-customers-default"]');
  await queryTable.scrollIntoViewIfNeeded();
  await queryTable.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  await expect(
    queryTable.getByRole('region', { name: '子表格', exact: true }).locator('tbody tr').first(),
  ).toBeVisible();
});

test('表格搜索字段切换器与全量列候选菜单联动可用', async ({ page }): Promise<void> => {
  await page.goto('/pages/table-search-and-filters#table-search-options-demo');
  const localTable = page.locator('[data-component="table-search-options-demo/local-table"]');
  await expect(localTable.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });
  await localTable.getByRole('searchbox').fill('星河项目');
  await localTable.getByRole('searchbox').press('Enter');
  await expect(localTable.locator('tbody tr')).toHaveCount(2);
  await localTable.getByRole('button', { name: '表格搜索字段' }).click();
  await page.getByRole('option', { name: '责任人', exact: true }).click();
  await expect(localTable.getByRole('cell', { name: '其他项目', exact: true })).toBeVisible();
  await expect(localTable.getByRole('searchbox')).toHaveAttribute('placeholder', '搜索责任人姓名');
  await localTable.getByRole('button', { name: '清空表格搜索' }).click();
  await expect(localTable.getByRole('button', { name: '表格搜索字段' })).toHaveText('责任人');

  const candidatesTable = page.locator(
    '[data-component="table-column-candidates-query/tccq-records-table"]',
  );
  await candidatesTable.scrollIntoViewIfNeeded();
  await expect(candidatesTable.locator('tbody tr').first()).toBeVisible({ timeout: 15_000 });
  const colHeader = candidatesTable.locator('th[data-column-field="office"]');
  await colHeader.locator('summary').click();
  await expect(colHeader.locator('.menu')).toBeVisible();
  await colHeader.locator('summary').click();

  const queryTable = page.locator('[data-component="table-search-options-demo/query-table"]');
  await queryTable.scrollIntoViewIfNeeded();
  await queryTable.getByRole('button', { name: '表格搜索字段', exact: true }).click();
  await page.getByRole('option', { name: '项目编码', exact: true }).click();
  await queryTable.getByRole('searchbox').fill('%_');
  await queryTable.getByRole('searchbox').press('Enter');
  await expect(queryTable.getByRole('cell', { name: 'A%_', exact: true })).toBeVisible();

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await localTable
      .locator('[data-table-toolbar]')
      .evaluate((toolbar): Array<{ width: number; left: number; right: number }> => {
        const outer = toolbar.getBoundingClientRect();
        return [...toolbar.querySelectorAll('.search, .search-option')].map(
          (node): { width: number; left: number; right: number } => {
            const rect = node.getBoundingClientRect();
            return {
              width: rect.width,
              left: rect.left - outer.left,
              right: outer.right - rect.right,
            };
          },
        );
      });
    for (const item of bounds) {
      expect(item.width).toBeGreaterThanOrEqual(120);
      expect(item.left).toBeGreaterThanOrEqual(-1);
      expect(item.right).toBeGreaterThanOrEqual(-1);
    }
  }
});
