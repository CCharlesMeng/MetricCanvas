import { expect, test } from '@playwright/test';

const iocPages = [
  'ioc-project-overview',
  'ioc-opportunity-analysis',
  'ioc-opportunity-list',
  'ioc-project-detail',
  'business-decision-all-details',
  'rep-office-approval-detail',
] as const;

test('IOC 概览→清单→项目详情钻取、浏览器前进后退与 12 月预测横向滚动', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/pages/ioc-project-overview');
  const listLink = page.locator('a.link-cell[href*="ioc-opportunity-list"]').first();
  await expect(listLink).toBeVisible({ timeout: 15_000 });
  await listLink.click();
  await expect(page).toHaveURL(/\/pages\/ioc-opportunity-list\?/);

  const detailLink = page.locator('a.link-cell[href*="ioc-project-detail"]').first();
  await expect(detailLink).toBeVisible({ timeout: 15_000 });
  await detailLink.click();
  await expect(page).toHaveURL(/\/pages\/ioc-project-detail\?/);

  const forecast = page.locator('[data-component="sales-forecast/sales-forecast-table"]');
  await expect(forecast).toBeVisible({ timeout: 15_000 });
  await expect(forecast.locator('thead th[colspan="3"]')).toHaveText(
    Array.from({ length: 12 }, (_, i): string => `${i + 1}月`),
  );
  await expect(forecast.locator('thead th[data-column-field]')).toHaveCount(38);
  const december = forecast.locator('thead th[data-column-field="total-forecast-dec"]');
  await december.scrollIntoViewIfNeeded();
  await expect(december).toBeInViewport();
  await expect(forecast.locator('tbody')).toContainText('合计');

  await page.goBack();
  await expect(page).toHaveURL(/\/pages\/ioc-opportunity-list\?/);
  await expect(detailLink).toBeVisible();
  expect(errors).toEqual([]);
});

test('6 张 IOC 业务页面在宽屏/窄屏下渲染正常且无横向溢出', async ({ page }): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const pageId of iocPages) {
    await page.goto(`/pages/${pageId}`);
    await expect(page.locator('[data-page-layout-form="dashboard"]')).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(
        (): Promise<boolean> =>
          page.evaluate(
            (): boolean =>
              document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/pages/ioc-project-detail');
  const scroll = page.locator('[data-component="sales-forecast/sales-forecast-table"] .scroll');
  await expect(scroll).toBeVisible({ timeout: 15_000 });
  expect(
    await scroll.evaluate(
      (node): boolean =>
        node.scrollWidth > node.clientWidth && getComputedStyle(node).overflowX === 'auto',
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('机会点清单收起更多筛选并限制表头日期选择器禁止未来日期', async ({ page }): Promise<void> => {
  await page.clock.install({ time: new Date('2026-10-15T12:00:00+08:00') });
  await page.goto('/pages/ioc-opportunity-list');
  const overflow = page.locator('[data-dashboard-filter-overflow]');
  await expect(overflow).toBeVisible({ timeout: 15_000 });
  await overflow.locator('> summary').click();
  await expect(overflow.locator('[data-filter-id]')).not.toHaveCount(0);
  await overflow.locator('> summary').click();
  const column = page.getByRole('columnheader', { name: '机会点创建时间', exact: false });
  await column.evaluate((element): void =>
    element.scrollIntoView({ inline: 'center', block: 'center' }),
  );
  await column.locator('summary').click();
  const inputs = column.locator('input[type="date"]');
  await expect(inputs.first()).toHaveAttribute('max', '2026-10-15');
  await inputs.first().fill('2026-10-16');
  await inputs.first().blur();
  await expect(column.getByRole('status')).toHaveText('日期不得晚于 2026-10-15');
});

test('显式 default back 通过浏览器历史返回并经刷新和前进重算', async ({ page }): Promise<void> => {
  const source = '/pages/navigation-source-capabilities';
  const target = '/pages/navigation-target-capabilities';
  await page.goto(`${source}#ioc-default-back-source`);
  await page
    .locator('[data-section-id="ioc-default-back-source"]')
    .getByRole('link', { name: /^打开默认返回页/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`${target}(\\?|$)`));
  const back = page.locator('[data-ioc-header] [data-dashboard-back]');
  await expect(back).toBeVisible();
  await page.reload();
  await expect(back).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(new RegExp(`${source}#ioc-default-back-source$`));
  await expect(page.locator('[data-dashboard-back]')).toHaveCount(0);
  await page.goForward();
  await expect(back).toBeVisible();
});
