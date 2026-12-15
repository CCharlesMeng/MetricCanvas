// Browser invariants for table column visibleWhen filtering across main, child and detail tables.
// Spec: docs/page-metadata/components/table.md#table-column-visibility
import { createRequire } from 'node:module';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { WorkbookReader } from '../fixture-values';

const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);

const tableByTitle = (page: Page, title: string): Locator =>
  page
    .locator('.table-widget')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });

async function setColumnMode(page: Page, filterId: string, label: string): Promise<void> {
  const control = page.locator(`[data-filter-id="${filterId}"]`);
  await control.getByRole('button', { name: '列范围', exact: true }).click();
  await control.getByRole('option', { name: label, exact: true }).click();
}

async function submitSearch(target: Locator, query: string): Promise<void> {
  await target.getByRole('searchbox').fill(query);
  await target.getByRole('searchbox').press('Enter');
}

test('column visibility narrows search options, exports only visible columns and renders all-hidden empty state', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/pages/table-search-and-filters#visibility-0');

  const visibilityRoot = page.locator(
    '[data-section-id="visibility-0"], [data-section-id="visibility-1"], [data-section-id="visibility-2"], [data-section-id="visibility-3"]',
  );
  const first = tableByTitle(page, '基础表：多字段搜索');
  const options = tableByTitle(page, '内嵌表：搜索字段选择');
  await expect(first.getByRole('columnheader', { name: '项目资料' })).toBeVisible();
  await submitSearch(first, '华南');
  await submitSearch(options, '华南项目');

  await setColumnMode(page, 'tcv-columns', '仅客户');
  await expect(visibilityRoot.getByRole('columnheader', { name: '项目资料' })).toHaveCount(0);
  await expect(first.getByRole('cell', { name: /华南二部/ })).toBeVisible();
  await expect(first.getByRole('cell', { name: /北方客户/ })).toHaveCount(0);
  await expect(options.getByRole('searchbox')).toHaveValue('');
  await expect(options.getByRole('button', { name: '表格搜索字段' })).toHaveCount(0);

  const downloadPending = page.waitForEvent('download');
  await first.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await (await downloadPending).path()));
  const sheetValues = JSON.stringify(workbook.worksheets[0].getSheetValues());
  expect(sheetValues).toContain('负责人');
  expect(sheetValues).not.toContain('项目资料');
  expect(sheetValues).not.toContain('华南项目');

  await setColumnMode(page, 'tcv-columns', '全部隐藏');
  await expect(visibilityRoot.getByText('当前条件下无可见列', { exact: true })).toHaveCount(4);
  await expect(visibilityRoot.getByRole('table')).toHaveCount(0);
  await expect(visibilityRoot.getByRole('searchbox')).toHaveCount(0);
  await expect(visibilityRoot.getByRole('button', { name: '导出', exact: true })).toHaveCount(0);

  await setColumnMode(page, 'tcv-columns', '完整列');
  await expect(first.getByRole('searchbox')).toHaveValue('');
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(first.getByRole('columnheader', { name: '项目资料' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('column visibility releases expanded child instances and filters child and detail modal columns', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/pages/table-search-and-filters#scope-main');
  const scopeRoot = page.locator('[data-section-id="scope-main"], [data-section-id="scope-tab"]');
  const parent = tableByTitle(page, '展开与详情入口');
  await expect(parent).toBeVisible();
  await parent.getByRole('button', { name: /展开/ }).first().click();
  await expect(scopeRoot.getByRole('heading', { name: '订单子表' })).toBeVisible();

  await setColumnMode(page, 'tcvs-columns', '全部隐藏');
  await expect(scopeRoot.getByRole('heading', { name: '订单子表' })).toHaveCount(0);
  await setColumnMode(page, 'tcvs-columns', '仅客户');
  await expect(scopeRoot.getByRole('heading', { name: '订单子表' })).toHaveCount(0);

  await parent.getByRole('button', { name: /展开/ }).first().click();
  const child = tableByTitle(page, '订单子表');
  await expect(child.getByRole('columnheader', { name: '产品', exact: true })).toBeVisible();
  await expect(child.getByRole('columnheader', { name: '子表金额' })).toHaveCount(0);

  await parent.getByRole('button', { name: /华南客户/ }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('heading', { name: '详情表的可见列' })).toBeVisible();
  await expect(detail.getByRole('columnheader', { name: '项目资料' })).toHaveCount(0);
});
