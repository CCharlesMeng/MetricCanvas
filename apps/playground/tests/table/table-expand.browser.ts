import { expect, test } from '@playwright/test';
import { requiredBox } from '../fixture-values';

test('table expands across its row and keeps its sort and neighboring rows', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/pages/table-hierarchy-and-expansion#regions');
  const grid = page.locator('[data-section-id="regions"] > .section-grid');
  const table = page.locator('[data-component="regions/texp-details"]');
  const peer = page.getByText('同行说明', { exact: true });
  const firstRow = table.getByRole('row').nth(1);
  const expand = table.getByRole('button', { name: '放大表格' });
  await expect(expand).toBeVisible();
  await expect(table.locator('.table-widget > .scroll')).toHaveCSS('overscroll-behavior-x', 'none');
  await expect(peer).toBeVisible();
  const initialWidth = requiredBox(await table.boundingBox()).width;
  const gridWidth = requiredBox(await grid.boundingBox()).width;
  expect(initialWidth / gridWidth).toBeLessThan(0.3);

  await table.getByRole('button', { name: '金额' }).click();
  await expect(firstRow).toContainText('亚太');
  await expand.click();
  const restore = table.getByRole('button', { name: '还原表格' });
  await expect(restore).toBeFocused();
  await expect(restore).toHaveAttribute('aria-expanded', 'true');
  await expect(peer).toBeHidden();
  await expect(page.getByText('地区总览', { exact: true })).toBeVisible();
  await expect(page.getByText('下一行内容', { exact: true })).toBeVisible();
  expect(requiredBox(await table.boundingBox()).width).toBeCloseTo(gridWidth, 0);
  await expect(firstRow).toContainText('亚太');

  await restore.press('Enter');
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expect(peer).toBeVisible();
  expect(requiredBox(await table.boundingBox()).width).toBeCloseTo(initialWidth, 0);
  await expect(firstRow).toContainText('亚太');
});

test('a stacked table is already full width', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 680, height: 900 });
  await page.goto('/pages/table-hierarchy-and-expansion#regions');
  const table = page.locator('[data-component="regions/texp-details"]');
  await expect(table.getByRole('heading', { name: '地区指标明细' })).toBeVisible();
  await expect(table.getByRole('button', { name: '放大表格' })).toHaveCount(0);
  await expect(
    page.locator('[data-section-id="regions"]').getByText('同行说明', { exact: true }),
  ).toBeVisible();
});

test('row expansion cache reuses collapsed child page and resets on parent pagination', async ({
  page,
}): Promise<void> => {
  await page.addInitScript((): void => {
    const cacheRequests: unknown[] = [];
    Object.assign(window, { __rowCacheRequests: cacheRequests });
    window.addEventListener('metriccanvas:row-cache-query', (event): void => {
      cacheRequests.push((event as CustomEvent).detail);
    });
  });
  await page.goto('/pages/table-hierarchy-and-expansion#trec-default');
  const parent = page.locator('[data-component="trec-default/trec-customers-default"]');
  const queries = (): Promise<number> =>
    page.evaluate(
      (): number =>
        (window as unknown as { __rowCacheRequests: unknown[] }).__rowCacheRequests.length,
    );
  await parent.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  const children = parent.getByRole('region', { name: '子表格', exact: true });
  await expect(children.first()).toContainText('C01-001');
  expect(await queries()).toBe(1);
  await children.first().getByRole('button', { name: '下一页', exact: true }).click();
  await expect(children.first()).toContainText('C01-011');
  expect(await queries()).toBe(2);
  await parent.getByRole('button', { name: '收起子表格', exact: true }).first().click();
  await expect(children).toHaveCount(0);
  await parent.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  await expect(children.first()).toContainText('C01-011');
  expect(await queries()).toBe(2);
  await parent.getByRole('button', { name: '收起子表格', exact: true }).first().click();
  await parent.getByRole('button', { name: '下一页', exact: true }).click();
  await parent.getByRole('button', { name: '上一页', exact: true }).click();
  await parent.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  await expect(children.first()).toContainText('C01-001');
  expect(await queries()).toBe(3);
});
