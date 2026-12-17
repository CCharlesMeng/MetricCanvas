import type { ChartHost, ChartAxes } from '../echart-helper';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { type WorkbookReader, requireFixture } from '../fixture-values';

const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);
const fixture: {
  id: string;
  sections: Array<{ id: string; components: Array<{ id: string }> }>;
} = JSON.parse(
  readFileSync(
    new URL('../../../../pages/capabilities/data/data-formats-and-compute.json', import.meta.url),
    'utf8',
  ),
);
const efficiency = requireFixture(
  fixture.sections.find((section): boolean => section.id === 'efficiency'),
  '效率分区',
);
const chartId = requireFixture(
  efficiency.components.find((component): boolean => component.id === 'efficiency-average-chart'),
  '效率均值图',
).id;
const selector = `[data-component="efficiency/${chartId}"]`;

declare global {
  interface Window {
    __pairedAveragePaints: Array<{ text: string; x: number; y: number }>;
  }
}
async function hoverOffice(page: Page, office: string): Promise<void> {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const chart = page.locator(selector);
  const canvas = chart.locator('canvas').first();
  await expect(canvas).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate(
          (name): boolean =>
            window.__pairedAveragePaints.some((paint): boolean => paint.text === name),
          office,
        ),
    )
    .toBe(true);
  let pos = { x: 1, y: 1 };
  await expect
    .poll(async (): Promise<boolean> => {
      const next = await page.evaluate(
        ({ chartSelector, targetOffice }): { x: number; y: number } | null => {
          const element = document.querySelector(`${chartSelector} [_echarts_instance_]`);
          const rect = element?.getBoundingClientRect();
          const instance = element
            ? (element as unknown as ChartHost<ChartAxes>)[
                Symbol.for('metriccanvas.echartInstance')
              ]
            : undefined;
          if (!instance || !rect || Math.abs(instance.getWidth() - rect.width) > 2) {
            return null;
          }
          const index = instance.getOption().xAxis[0].data.indexOf(targetOffice);
          const x = Number(instance.convertToPixel({ xAxisIndex: 0 }, index));
          if (!Number.isFinite(x) || x <= 0 || x >= rect.width) {
            return null;
          }
          return { x, y: rect.height / 2 };
        },
        { chartSelector: selector, targetOffice: office },
      );
      if (next) {
        pos = next;
      }
      return !!next;
    })
    .toBe(true);
  await page.mouse.move(0, 0);
  await canvas.hover({ position: pos });
  await expect(chart.getByText('当前值（次）', { exact: true })).toBeVisible();
}
async function expectPair(
  page: Page,
  office: string,
  current: number | null,
  mean: number,
): Promise<void> {
  const chart = page.locator(selector);
  await expect(async (): Promise<void> => {
    await hoverOffice(page, office);
    await expect(chart.getByText('当前值（次）', { exact: true })).toBeVisible({ timeout: 1000 });
    await expect(chart.getByText('均值（次）', { exact: true })).toBeVisible({ timeout: 1000 });
    for (const value of [current, mean]) {
      const text = value === null ? '—' : `${value} 次`;
      await expect(chart.getByText(text, { exact: true })).toBeVisible({ timeout: 1000 });
    }
  }).toPass({ timeout: 15_000 });
}
async function toggleMeanLegend(page: Page): Promise<void> {
  const canvas = page.locator(selector).locator('canvas').first();
  const point = await page.evaluate((): { text: string; x: number; y: number } => {
    const paint = window.__pairedAveragePaints
      .filter((item): boolean => item.text === '均值（次）')
      .at(-1);
    if (!paint) {
      throw Error('缺少均值图例绘制位置');
    }
    return paint;
  });
  await canvas.click({ position: { x: point.x + 12, y: point.y } });
}

async function installPairedAverageRecorder(page: Page): Promise<void> {
  await page.addInitScript((): void => {
    window.__pairedAveragePaints = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      if (this.canvas.closest('[data-component="efficiency/efficiency-average-chart"]')) {
        const transform = this.getTransform();
        const ratio = this.canvas.width / this.canvas.getBoundingClientRect().width;
        window.__pairedAveragePaints.push({
          text: args[0],
          x: ((transform.a * args[1]) + (transform.c * args[2]) + transform.e) / ratio,
          y: ((transform.b * args[1]) + (transform.d * args[2]) + transform.f) / ratio,
        });
      }
      return fillText.apply(this, args);
    };
  });
}

async function expectNarrowAverageViewport(
  page: Page,
  chart: Locator,
  info: TestInfo,
): Promise<void> {
  await page.evaluate((): void => {
    window.__pairedAveragePaints = [];
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectPair(page, '合成代表处乙', 60, 90);
  await page.clock.runFor(1500);
  await page.mouse.move(0, 0);
  await chart.screenshot({ path: info.outputPath('chart-paired-average-narrow.png') });
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
}

async function expectExportedAverageWorkbook(
  page: Page,
  table: Locator,
): Promise<void> {
  await page.goto(`/pages/${fixture.id}?section=efficiency#efficiency`);
  const downloaded = page.waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await downloaded).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.rowCount).toBe(4);
  expect(sheet.getCell('B2').value).toBe(120);
  expect(sheet.getCell('C2').value).toBe(6.5);
}

test('every office pairs its current bar with the same frontend mean', async ({
  page,
}, info): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await installPairedAverageRecorder(page);
  await page.clock.install({ time: new Date('2026-11-09T04:00:00Z') });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`/pages/${fixture.id}?section=efficiency#efficiency`);
  await expectPair(page, '合成代表处甲', 120, 90);
  await expectPair(page, '合成代表处乙', 60, 90);
  await expectPair(page, '合成代表处丙', null, 90);
  await toggleMeanLegend(page);
  await hoverOffice(page, '合成代表处甲');
  await expect(page.locator(selector).getByText('均值（次）', { exact: true })).toHaveCount(0);
  await toggleMeanLegend(page);
  await expectPair(page, '合成代表处甲', 120, 90);
  const chart = page.locator(selector);
  const table = page.locator('[data-component="efficiency/efficiency-table"]');
  await page.mouse.move(0, 0);
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expectPair(page, '合成代表处乙', 60, 90);
  const period = page.locator('[data-filter-id="sdtagg-period"]');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expectPair(page, '合成代表处甲', 10, 7.5);
  await expectPair(page, '合成代表处乙', 5, 7.5);
  await period.getByRole('button', { name: '近一年', exact: true }).click();
  await expectPair(page, '合成代表处甲', 120, 90);
  await page.clock.runFor(1500);
  await page.mouse.move(0, 0);
  await chart.screenshot({ path: info.outputPath('chart-paired-average-wide.png') });
  await expectNarrowAverageViewport(page, chart, info);
  await page.goto(`/pages/${fixture.id}?section=efficiency&state=missing`);
  await expectPair(page, '合成代表处乙', 55, 87.5);
  await page.goto(`/pages/${fixture.id}?section=efficiency&state=truncated`);
  await expect(table.getByRole('columnheader', { name: '代表处', exact: true })).toBeVisible();
  await expect(table).not.toContainText('合成代表处甲');
  await expect(chart.locator('.chart-semantics')).not.toContainText('合成代表处甲');
  await expectExportedAverageWorkbook(page, table);
  expect(errors).toEqual([]);
});

test('global benchmark stays invariant under regional filtering and degrades cleanly on error states', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/charts-presentation-and-series?section=bench-comparison#bench-comparison',
  );
  const section = page.locator('[data-section-id="bench-comparison"]');
  const rows = section.locator('tbody tr');
  const expectAverage = async (expected: string, count: number): Promise<void> => {
    await expect(rows).toHaveCount(count);
    for (const row of await rows.all()) {
      await expect(row.locator('td').nth(2)).toHaveText(expected);
    }
  };
  const select = async (label: string, value: string): Promise<void> => {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.getByRole('option', { name: value, exact: true }).click();
    await page.keyboard.press('Escape');
  };
  await expectAverage('15%', 3);
  await expect(
    page.locator('[data-component="bench-comparison/bench-mixed"] canvas').first(),
  ).toBeVisible();
  await select('地区部', '东区');
  await expectAverage('15%', 2);
  await expect(section.locator('tbody')).not.toContainText('丙代表处');
  await select('统计月份', '2026-11');
  await expectAverage('16%', 2);
  await select('站点', '海外');
  await expectAverage('21%', 2);
  await expect(rows.first().locator('td').nth(1)).toHaveText('26%');
  for (const [state, expected] of [
    ['zero', '0%'],
    ['empty', '—'],
  ] as const) {
    await page.goto(
      `/pages/charts-presentation-and-series?section=bench-comparison&state=${state}#bench-comparison`,
    );
    await expectAverage(expected, 3);
  }
  for (const state of ['duplicate', 'error']) {
    await page.goto(
      `/pages/charts-presentation-and-series?section=bench-comparison&state=${state}#bench-comparison`,
    );
    await expect(section.locator('tbody')).toContainText('暂无数据');
    await expect(section.locator('tbody')).not.toContainText('15%');
  }
});
