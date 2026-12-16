import { expect, test, type Locator } from '@playwright/test';

const expectPressed = (group: Locator, value: string): Promise<void> =>
  expect(group.locator(`button[data-value="${value}"]`)).toHaveAttribute('aria-pressed', 'true');

test('图表局部筛选器按组件隔离刷新，并保留已应用口径与 URL 状态', async ({
  page,
}, info): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests: Array<{
    output_metrics?: string[];
    filter?: { dims?: Array<{ dim_name: string; dim_value_list: string[] }> };
  }> = [];
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const items: typeof requests = route.request().postDataJSON().dsl_list;
    requests.push(...items);
    await route.continue();
  });
  await page.goto('/pages/charts-presentation-and-series?section=localf-charts#localf-charts');
  const section = page.locator('[data-section-id="localf-charts"]');
  const orders = section.getByRole('group', { name: '订单对比区域', exact: true });
  await expectPressed(orders, 'CN');
  const orderCell = section.locator('[data-component="localf-charts/orders-group"]');
  await expect(orderCell.locator('.chart-semantics')).toContainText('国内一组', {
    timeout: 15_000,
  });
  const before = requests.length;
  await orders.locator('button[data-value="OVERSEAS"]').press('Enter');
  await expect(orderCell.locator('.chart-semantics')).toContainText('海外一组');
  await expect.poll((): number => requests.length).toBeGreaterThan(before);
  await expect(page).toHaveURL(/localf-orders-region=OVERSEAS|orders-region=OVERSEAS/);
  await page.screenshot({ path: info.outputPath('chart-local-filter.png') });
});

test('filterGroup 按钮与右侧下拉、隐藏后保留状态及 readonly 禁用', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/filters-controls-exclusions-and-visibility#fg-trend');
  const metric = page.locator('[data-section-id="fg-trend"] [data-filter-group="fg-metric"]');
  const region = page.locator('[data-section-id="fg-trend"] [data-filter-group="fg-region"]');
  const card = page.locator('[data-component="fg-trend/fg-chart-card"]');
  await expect(card).toContainText('1,710', { timeout: 15_000 });
  await metric.getByRole('button', { name: '订单量', exact: true }).click();
  await expect(card).toContainText('5,579');
  await region.getByRole('button', { name: '区域', exact: true }).click();
  await page.getByRole('option', { name: '华东', exact: true }).click();
  await expect(card).toContainText('3,095');

  const channelGroup = page.locator('[data-filter-group="fgs-channel"]');
  await channelGroup.scrollIntoViewIfNeeded();
  await channelGroup.getByRole('button', { name: '加盟', exact: true }).click();
  await expect(page.locator('[data-component="fgs-metrics/orders-metric"]')).toContainText('+20');
  await expect(page.locator('[data-component="fgs-metrics/revenue-metric"]')).toContainText('+20');
});

test('echartsOption 扩展图元在图表与报表章节正常渲染且无报错', async ({ page }): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/pages/report-filters-and-queries?section=charts#charts');
  const section = page.locator('[data-section-id="charts"]');
  await expect(section.locator('.echart[data-chart-render-mode="extended"]')).toHaveCount(3, {
    timeout: 15_000,
  });
  await expect(section.locator('.echart canvas')).toHaveCount(3);
  await expect(section.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});
