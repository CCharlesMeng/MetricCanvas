import { expect, test, type Page } from '@playwright/test';
import type { ChartHost } from '../echart-helper';
import { readTablePresentation } from './table-presentation-fixture';
import { requireFixture } from '../fixture-values';

const fixture = readTablePresentation();

declare global {
  interface Window {
    __sortCategoryPaints: Array<{ chart: string; text: string; x: number }>;
  }
}

async function categoryPaints(
  page: Page,
  chart: string,
): Promise<Array<{ chart: string; text: string; x: number } | undefined>> {
  return page.evaluate(
    (id): Array<{ chart: string; text: string; x: number } | undefined> =>
      ['乙代表处', '丙代表处', '甲代表处'].map(
        (text): { chart: string; text: string; x: number } | undefined =>
          window.__sortCategoryPaints.find(
            (paint): boolean => paint.chart === id && paint.text === text,
          ),
      ),
    chart,
  );
}

test('query default direction is visible before clicking, with constant baseline charts', async ({
  page,
}, info): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => {
    window.__sortCategoryPaints = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      const chart = this.canvas.closest('[_echarts_instance_]')?.getAttribute('_echarts_instance_');
      if (chart && args[0].endsWith('代表处')) {
        const transform = this.getTransform();
        window.__sortCategoryPaints.push({
          chart,
          text: args[0],
          x: (transform.a * args[1]) + (transform.c * args[2]) + transform.e,
        });
      }
      return fillText.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`/pages/${fixture.id}?section=sorted#sorted`);
  const table = page.locator('[data-component="sorted/duration-table"]');
  const duration = table.getByRole('button', { name: /平均决策时长/ });
  await expect(duration.locator('.sort-state')).toHaveAttribute('aria-label', '排序:desc');
  await expect(duration.locator('.sort-state')).toHaveCSS('opacity', '1');
  const charts = page.locator(
    '[data-component="sorted/sdt-duration-bar-chart"] [_echarts_instance_], [data-component="sorted/sdt-count-bar-chart"] [_echarts_instance_]',
  );
  await expect(charts).toHaveCount(2);
  const sortedSection = fixture.section('sorted');
  for (const [index, values] of [
    [6, 3, 1],
    [8, 4, 2],
  ].entries()) {
    const chart = charts.nth(index);
    const baseline = requireFixture(
      sortedSection.components[index + 1].props?.series?.[1],
      '基准序列',
    );
    const id = requireFixture(await chart.getAttribute('_echarts_instance_'), '图表实例标识');
    await expect
      .poll(async (): Promise<number> => (await categoryPaints(page, id)).filter(Boolean).length)
      .toBe(3);
    const paints = await categoryPaints(page, id);
    if (!paints[0] || !paints[1] || !paints[2]) {
      throw Error('缺少分类轴绘制点');
    }
    expect(paints[0].x).toBeLessThan(paints[1].x);
    expect(paints[1].x).toBeLessThan(paints[2].x);
    for (const [point, value] of values.entries()) {
      await chart.scrollIntoViewIfNeeded();
      const pos = await chart.evaluate((element, categoryIndex): { x: number; y: number } => {
        const instance = (element as unknown as ChartHost)[
          Symbol.for('metriccanvas.echartInstance')
        ];
        const box = element.getBoundingClientRect();
        return {
          x: Number(instance.convertToPixel({ xAxisIndex: 0 }, categoryIndex)),
          y: box.height / 2,
        };
      }, point);
      await chart.hover({ position: { x: pos.x + 1, y: pos.y } });
      await expect(
        chart.getByText(new RegExp(`^${value}(?:\\.0+)?(?:\\s*${baseline.unit})?$`)),
      ).toBeVisible();
      await expect(
        chart.getByText(new RegExp(`^${baseline.value}(?:\\.0+)?\\s*${baseline.unit}$`)),
      ).toBeVisible();
    }
  }
  await duration.click();
  await expect(duration.locator('.sort-state')).toHaveCount(0);
  await duration.click();
  await expect(duration.locator('.sort-state')).toHaveAttribute('aria-label', '排序:asc');
  await expect(table.locator('tbody tr').first()).toContainText('甲代表处');
  await duration.click();
  await expect(duration.locator('.sort-state')).toHaveAttribute('aria-label', '排序:desc');
  await expect(table.locator('tbody tr').first()).toContainText('乙代表处');
  await page.mouse.click(5, 5);
  await expect(duration.locator('.sort-state')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: info.outputPath('query-sort-baseline-wide.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(duration.locator('.sort-state')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('query-sort-baseline-narrow.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
