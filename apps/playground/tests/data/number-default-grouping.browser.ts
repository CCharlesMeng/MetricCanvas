import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ChartHost, NumberOptions } from '../echart-helper';
import { expect, test } from '@playwright/test';

const ExcelJS: typeof import('../../../../packages/engine/node_modules/exceljs') = createRequire(
  import.meta.url,
)('../../../../packages/engine/node_modules/exceljs');

// @test-governance-allow-assertion-change: Wave T3 replaced regex lookup with Symbol.for (no tests removed).
test('defaults to grouping and explicitly opts out across table, metric, chart, title and XLSX', async ({
  page,
}, testInfo): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => performance.setResourceTimingBufferSize(10000));
  await page.goto('/pages/data-formats-and-compute?section=numg-comparison#numg-comparison');
  const section = page.locator('[data-section-id="numg-comparison"]');
  await expect(page.getByText('默认千分位（合成数据）年份 2026', { exact: true })).toBeVisible();
  const rows = section.locator('table').first().locator('tbody tr');
  await expect(rows).toHaveCount(5);
  // @test-governance-allow-assertion-change: user approved default number-2 for omitted table format while explicit number stays full precision.
  await expect(rows.first().locator('td')).toHaveText([
    '正数',
    '12,345.68',
    '12,345.6789012345',
    '12,346',
    '12,345.68',
    '12,345.6789',
    '12,345.679',
    '+12,345.68',
    '12345.6789012345',
    '12346',
    '12345.68',
    '12345.6789',
    '+12345.68',
    '12345.68',
  ]);
  await expect(rows.nth(4).locator('td:not(:first-child)')).toHaveText(Array(13).fill('—'));
  await expect(section.locator('.metric-card .row-value')).toHaveText([
    '12,345.68',
    '12345.68',
    '12345.68',
  ]);
  const charts = section.locator('.bar-chart .echart');
  await expect(charts).toHaveCount(3);
  for (const [index, expected] of ['12,345.68', '12345.68', '12345.68'].entries()) {
    await expect(charts.nth(index)).toHaveAttribute('_echarts_instance_', /.+/);
    const text = await charts.nth(index).evaluate(async (element): Promise<string[]> => {
      const option = (element as unknown as ChartHost<NumberOptions>)[
        Symbol.for('metriccanvas.echartInstance')
      ]?.getOption();
      const value = option.series[0].data[0].value ?? option.series[0].data[0];
      return [
        option.yAxis[0].axisLabel.formatter(value),
        option.series[0].label.formatter({ value }),
        option.series[0].tooltip.valueFormatter(value),
      ];
    });
    expect(text).toEqual([expected, expected, expected]);
  }
  const pending = page.waitForEvent('download');
  await section.getByRole('button', { name: '导出', exact: true }).first().click();
  const download = await pending;
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await download.path());
  const sheet = book.worksheets[0];
  for (let column = 2; column <= 14; column++) {
    expect(sheet.getCell(2, column).type).toBe(ExcelJS.ValueType.Number);
    expect(sheet.getCell(2, column).value).toBe(12345.6789012345);
  }
  expect(sheet.getCell(2, 5).numFmt).toBe('#,##0.##;-#,##0.##;0');
  expect(sheet.getCell(2, 11).numFmt).toBe('0.##;-0.##;0');
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('number-grouping.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll((): Promise<boolean> =>
      page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  await expect(rows.first().locator('td').nth(10)).toHaveText('12345.68');
  await page.screenshot({
    path: testInfo.outputPath('number-grouping-narrow.png'),
    fullPage: true,
  });
});

for (const [id, fixturePath] of [
  [
    'report-layout-patterns-1026',
    '../../src/lib/prototypes/report-layout-review/report-layout-patterns-1026.json',
  ],
  [
    'service-operations-report-202609-qtlle05j',
    './fixtures/service-operations-report-202609-qtlle05j.json',
  ],
] as const) {
  test(`stored report ${id} renders grouped values without changing its JSON`, async ({
    page,
  }, testInfo): Promise<void> => {
    const errors: string[] = [];
    page.on('pageerror', (error): number => errors.push(error.message));
    await page.goto('/preview');
    await page
      .getByLabel('Page JSON 编辑器')
      .fill(readFileSync(new URL(fixturePath, import.meta.url), 'utf8'));
    await expect(page.getByText('1,200', { exact: true }).first()).toBeVisible();
    await expect(page.locator('table').first()).toBeVisible();
    expect(errors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`${id}.png`), fullPage: true });
  });
}
