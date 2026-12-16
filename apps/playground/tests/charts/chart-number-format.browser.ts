import { readFileSync } from 'node:fs';
import type { ChartHost } from '../echart-helper';
import { test, expect } from '@playwright/test';
import { requireFixture } from '../fixture-values';

const fixture: { id: string; sections: Array<{ id: string; components: unknown[] }> } = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/chart/charts-presentation-and-series.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const numfCount = requireFixture(
  fixture.sections.find((section): boolean => section.id === 'numf-charts'),
  '数值格式图表分区',
).components.length;

test('chart labels and real hover tooltips share the declared numeric format', async ({
  page,
}, info): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/pages/${fixture.id}?section=numf-charts#numf-charts`);
  const section = page.locator('[data-section-id="numf-charts"]');
  const charts = section.locator('[_echarts_instance_]');
  await expect(charts).toHaveCount(numfCount);
  const hoverCategory = async (
    chart: ReturnType<typeof charts.nth>,
    index: number,
  ): Promise<void> => {
    await chart.scrollIntoViewIfNeeded();
    const pos = await chart.evaluate((element, categoryIndex): { x: number; y: number } => {
      const instance = (element as unknown as ChartHost)[Symbol.for('metriccanvas.echartInstance')];
      const box = element.getBoundingClientRect();
      return {
        x: Number(instance.convertToPixel({ xAxisIndex: 0 }, categoryIndex)),
        y: box.height / 2,
      };
    }, index);
    await chart.hover({ position: { x: pos.x + 1, y: pos.y } });
  };
  const expected = [
    '12,345.68',
    '12,345.68',
    '1.2万',
    '12,345.6789',
    '12,345.68',
    '12,345.68',
    '12,345.68',
    '12,345.68',
  ];
  for (let index = 0; index < expected.length; index++) {
    const chart = charts.nth(index);
    await hoverCategory(chart, 0);
    await expect(chart.getByText(expected[index], { exact: true })).toBeVisible();
  }
  await hoverCategory(charts.first(), 1);
  await expect(charts.first().getByText('0', { exact: true })).toBeVisible();
  await hoverCategory(charts.first(), 2);
  await expect(charts.first().getByText('-2,345.68', { exact: true })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath('chart-number-format-wide.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: info.outputPath('chart-number-format-narrow.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

declare global {
  interface Window {
    __pieLabels: string[];
    __piePaints: Array<{ text: string; left: number; right: number; width: number }>;
  }
}

test('pie outer percentages use the common formatter on the actual canvas', async ({
  page,
}, info): Promise<void> => {
  await page.addInitScript((): void => {
    window.__pieLabels = [];
    window.__piePaints = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      window.__pieLabels.push(args[0]);
      const metrics = this.measureText(args[0]);
      const transform = this.getTransform();
      window.__piePaints.push({
        text: args[0],
        left:
          (transform.a * (args[1] - metrics.actualBoundingBoxLeft)) +
          (transform.c * args[2]) +
          transform.e,
        right:
          (transform.a * (args[1] + metrics.actualBoundingBoxRight)) +
          (transform.c * args[2]) +
          transform.e,
        width: this.canvas.width,
      });
      return fillText.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/pages/${fixture.id}?section=numf-charts#numf-charts`);
  const section = page.locator('[data-section-id="numf-charts"]');
  await expect(section.locator('[_echarts_instance_]')).toHaveCount(numfCount);
  // @test-governance-allow-assertion-change: aligned with unified DEFAULT_NULL_TEXT '—' per pie-chart-options.test.ts:169
  for (const label of [
    '甲: 1.25%',
    '乙: 98.8%',
    '零: 0%',
    '甲: —',
    '乙: —',
    '甲: 33.3%',
    '乙: 33.3%',
    '丙: 33.3%',
  ]) {
    await expect
      .poll((): Promise<string[]> => page.evaluate((): string[] => window.__pieLabels))
      .toContain(label);
  }
  const legends = section.locator('[aria-label="表格式图例"]');
  await expect(legends.first().getByText('1.25%', { exact: true })).toBeVisible();
  await expect(legends.first().getByText('0%', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('pie-percentage-wide.png'), fullPage: true });
  await page.evaluate((): void => {
    window.__pieLabels = [];
    window.__piePaints = [];
  });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const label of [
    '甲: 1.25%',
    '乙: 98.8%',
    '零: 0%',
    '甲: —',
    '乙: —',
    '甲: 33.3%',
    '乙: 33.3%',
    '丙: 33.3%',
  ]) {
    await expect
      .poll((): Promise<string[]> => page.evaluate((): string[] => window.__pieLabels))
      .toContain(label);
  }
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  for (const label of ['甲: —', '乙: —']) {
    await expect
      .poll(async (): Promise<boolean> => {
        const paint = (
          await page.evaluate(
            (): Array<{ text: string; left: number; right: number; width: number }> =>
              window.__piePaints,
          )
        )
          .filter((paint): boolean => paint.text === label)
          .at(-1);
        return paint !== undefined && paint.left >= 0 && paint.right <= paint.width;
      })
      .toBe(true);
  }
  await page.screenshot({ path: info.outputPath('pie-percentage-narrow.png'), fullPage: true });
});
