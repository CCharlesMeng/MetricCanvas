import { readFileSync } from 'node:fs';
import type { ChartHost, NumberOptions } from '../echart-helper';
import { test, expect } from '@playwright/test';
// @test-governance-allow-assertion-change: Wave T3 replaced regex .test() lookup on ECharts module URL with Symbol.for lookup (no test cases removed).

const fixture: { id: string } = JSON.parse(
  readFileSync(
    new URL('../../../../pages/capabilities/data/data-formats-and-compute.json', import.meta.url),
    'utf8',
  ),
);

test('number-0 rounds table values, field defaults, metrics and chart labels', async ({ page }): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => performance.setResourceTimingBufferSize(10000));
  await page.goto(`/pages/${fixture.id}?section=nump5-precision#nump5-precision`);
  const section = page.locator('[data-section-id="nump5-precision"]');
  const rows = section.locator('table').first().locator('tbody tr');
  await expect(rows).toHaveCount(14);
  for (const [index, expected] of [
    [0, ['1,234.4', '1,234', '1,234']],
    [1, ['-1,234.5', '-1,235', '-1,235']],
    [2, ['1,234.5', '1,235', '1,235']],
    [6, ['0.4', '0', '0']],
    [7, ['-0.4', '0', '0']],
    [13, ['—', '—', '—']],
  ] as const) {
    await expect(rows.nth(index).locator('td:nth-child(n+8)')).toHaveText([...expected]);
  }
  await expect(page.getByText('整数格式（合成数据）目标：13', { exact: true })).toBeVisible();
  await expect(section.locator('.metric-card').nth(1).locator('.row-value')).toHaveText('1,234');
  await expect(section.locator('.bar-chart').nth(1)).toBeVisible();
  const chart = section.locator('.bar-chart .echart').nth(1);
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  const labels = await chart.evaluate(async (element): Promise<string[]> => {
    const instance = (element as unknown as ChartHost<NumberOptions>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const option = instance.getOption();
    return option.series[0].data
      .slice(0, 4)
      .map((item: { value: number }, dataIndex: number): string =>
        option.series[0].label.formatter({ value: item.value, dataIndex }),
      );
  });
  expect(labels).toEqual(['1,234', '-1,235', '1,235', '10']);
  expect(errors).toEqual([]);
});
