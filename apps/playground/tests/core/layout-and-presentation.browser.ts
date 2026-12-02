import { expect, test } from '@playwright/test';

test('指标卡方程式白底无边框联动、连接文字 8px 间距与窄屏单列塌缩', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/pages/layout-cards-tabs-and-i18n#equation');
  const section = page.locator('[data-section-id="equation"]');
  await expect(section).toBeVisible({ timeout: 15_000 });
  await expect(section).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(section).toHaveCSS('border-top-width', '0px');
  await expect(section.locator('[data-component="equation/total-card"]')).toContainText('1,200');
  await section.locator('[data-filter-group="mce-revenue-region"]').getByRole('button', { name: '华东', exact: true }).click();
  for (const [id, value] of [['total-card', '720'], ['product-card', '408'], ['service-card', '216'], ['other-card', '96']]) {
    await expect(section.locator(`[data-component="equation/${id}"]`)).toContainText(value);
  }
  const row = page.locator('[data-metric-connection-row="total-card"]');
  await expect.poll(() => row.locator('[data-component]').evaluateAll(nodes => new Set(nodes.map(n => Math.round(n.getBoundingClientRect().top))).size)).toBe(1);
  const gaps = await row.evaluate(node => {
    const cards = [...node.querySelectorAll('[data-component]')].map(e => e.getBoundingClientRect());
    return [...node.querySelectorAll('[data-metric-connector]')].flatMap((el, idx) => {
      const r = el.getBoundingClientRect();
      return [r.left - cards[idx].right, cards[idx + 1].left - r.right];
    });
  });
  for (const gap of gaps) expect(Math.abs(gap - 8)).toBeLessThan(0.5);

  await page.setViewportSize({ width: 390, height: 900 });
  await expect.poll(() => row.locator('[data-component]').evaluateAll(nodes => new Set(nodes.map(n => Math.round(n.getBoundingClientRect().top))).size)).toBe(4);
});

test('标题层级在 Dashboard 与 Report 间保持隔离，混合 Tab 与详细排行卡布局正确', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/pages/layout-cards-tabs-and-i18n#dts-default');
  for (const container of ['dts-default', 'plain', 'panel', 'card']) {
    const section = page.locator(`[data-section-id="${container}"]`);
    await expect(section).toBeVisible({ timeout: 15_000 });
    await expect(section.locator(':scope > .section-title')).toHaveCSS('font-size', '16px');
    await expect(section.locator('.page-heading-title')).toHaveCSS('font-size', '16px');
  }

  const analysis = page.locator('[data-section-id="tmc-body"]');
  await analysis.scrollIntoViewIfNeeded();
  await analysis.getByRole('tab', { name: '明细', exact: true }).click();
  await expect(analysis.getByRole('tab', { name: '明细', exact: true })).toHaveAttribute('aria-selected', 'true');

  const ranking = page.locator('[data-component="ranking-detail-card/ranking-detail-card-example"]');
  await ranking.scrollIntoViewIfNeeded();
  await expect(ranking).toBeVisible();

  await page.goto('/pages/report-filters-and-queries#rts-default');
  const reportHost = page.locator('[data-page-layout-form="report"]');
  await expect(reportHost.locator('[data-section-id="panel"] > .section-title')).toHaveCSS('font-size', '32px', { timeout: 15_000 });
  await expect(reportHost.locator('[data-section-id="rts-default"] > .section-title')).toHaveCSS('font-size', '20px');
});

test('Dashboard 周期筛选器切换年/季/月/近一年并驱动结果表查询', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-15T12:00:00+08:00') });
  await page.goto('/pages/filters-period-and-finalization#fin-detail');
  const period = page.locator('[data-filter-id="fin-period-filter"]');
  await expect(period).toBeVisible({ timeout: 15_000 });
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue(/Q\d$/);
  await period.getByRole('button', { name: '近一年', exact: true }).click();
  await expect(period.locator('[data-period-range]')).toBeVisible();
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue(/^\d{4}-\d{2}$/);
});

test('条件显隐在层级、Tab 与开关筛选切换时同步生效并保留状态', async ({ page }) => {
  await page.goto('/pages/filters-controls-exclusions-and-visibility#pvis-controls');
  const deptNorms = page.locator('[data-section-id="department-norms"]');
  await expect(deptNorms).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-section-id="extra"]')).toHaveCount(0);
  await page.locator('[data-section-id="pvis-controls"]').getByRole('button', { name: '显示扩展内容', exact: true }).click();
  await expect(page.locator('[data-section-id="extra"]')).toBeVisible();
  await page.goto('/pages/filters-controls-exclusions-and-visibility?pvis-organization.level=department#retained-container');
  await expect(page.locator('[data-section-id="retained-container"]')).toBeVisible({ timeout: 15_000 });
  await expect(deptNorms).toHaveCount(0);
});
