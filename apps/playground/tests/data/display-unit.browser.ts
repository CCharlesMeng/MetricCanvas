import { readFileSync } from 'node:fs';
import type { ChartHost } from '../echart-helper';
import { test, expect } from '@playwright/test';
const fixture: { id: string } = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/chart/charts-presentation-and-series.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
declare global {
  interface Window {
    __unitTexts: string[];
  }
}
test('custom units appear on the real canvas, hover tooltips and table cells', async ({
  page,
}, testInfo): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => {
    window.__unitTexts = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      window.__unitTexts.push(args[0]);
      return fillText.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`/pages/${fixture.id}?section=demo#demo`);
  const section = page.locator('[data-section-id="demo"]');
  const charts = section.locator('[_echarts_instance_]');
  await expect(charts).toHaveCount(4);
  for (const text of [
    '审批时长（天）',
    '平均用时（天）',
    '金额（万元）',
    '12.5 天',
    '0 天',
    '-2 天',
    '2.5 万元',
  ]) {
    await expect
      .poll((): Promise<string[]> => page.evaluate((): string[] => window.__unitTexts))
      .toContain(text);
  }
  const rows = section.locator('.table-widget tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0).getByText('10.5 天', { exact: true })).toBeVisible();
  await expect(rows.nth(1).getByText('12.5 天', { exact: true })).toBeVisible();
  await expect(rows.nth(1).getByText('12.5 万元', { exact: true })).toBeVisible();
  await expect(rows.nth(2).getByText('0 天', { exact: true })).toBeVisible();
  for (const index of [1, 2, 3]) {
    await expect(
      rows.nth(4).locator('td').nth(index).getByText('—', { exact: true }),
    ).toBeVisible();
  }
  await expect(
    section.locator('[aria-label="表格式图例"]').getByText('12 家', { exact: true }),
  ).toBeVisible();
  await charts.first().scrollIntoViewIfNeeded();
  const hoverFirst = await charts.first().evaluate((element): { x: number; y: number } => {
    const instance = (element as unknown as ChartHost)[Symbol.for('metriccanvas.echartInstance')];
    const box = element.getBoundingClientRect();
    return { x: Number(instance.convertToPixel({ xAxisIndex: 0 }, 0)), y: box.height / 2 };
  });
  await charts.first().hover({ position: { x: hoverFirst.x + 1, y: hoverFirst.y } });
  await expect(charts.first().getByText('12.5 天', { exact: true })).toBeVisible();
  await page.mouse.move(0, 0);
  await section.getByRole('button', { name: '时长', exact: true }).click();
  await expect(rows.nth(1).getByText('-2 天', { exact: true })).toBeVisible();
  await expect(rows.nth(4).locator('td').nth(1).getByText('—', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: /时长/ }).click();
  await expect(rows.nth(1).getByText('12.5 天', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('unit-wide.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows.nth(1).getByText('12.5 天', { exact: true })).toBeVisible();
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  await page.screenshot({ path: testInfo.outputPath('unit-narrow.png'), fullPage: true });
  expect(errors).toEqual([]);
});
