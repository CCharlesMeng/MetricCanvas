import type { DqeReceipt } from '../fixture-values';
import type { ChartHost } from '../echart-helper';
import { expect, test, type Locator } from '@playwright/test';
// @test-governance-allow-assertion-change: Wave T3 replaced regex .test() lookup on ECharts module URL with Symbol.for lookup (no test cases removed).
import { closeSelection, openSelection } from '../selection-actions';

interface Item {
  output_dims?: string[];
  output_metrics?: string[];
  filter?: { dims?: Array<{ dim_name: string; dim_value_list: string[] }> };
}
async function seriesNames(chart: Locator): Promise<Array<string | undefined>> {
  return chart.evaluate(async (element): Promise<Array<string | undefined>> => {
    const option = (element as unknown as ChartHost<{ series: Array<{ name?: string }> }>)[
      Symbol.for('metriccanvas.echartInstance')
    ]?.getOption();
    return (option?.series ?? []).map(
      (series: { name?: string }): string | undefined => series.name,
    );
  });
}

test('table and chart visibility control real request outputs and recover current filters', async ({
  page,
}, info): Promise<void> => {
  const requests: Item[] = [];
  const errors: string[] = [];
  await page.addInitScript((): void => performance.setResourceTimingBufferSize(5000));
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.route(
    '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    async (route): Promise<void> => {
      const items: Item[] = route.request().postDataJSON().dsl_list;
      if (!items.some((item): boolean | undefined => item.output_dims?.includes('name'))) {
        await route.fallback();
        return;
      }
      for (const item of items) {
        if (
          item.output_metrics?.some((metric): boolean =>
            ['sales', 'rate', 'score'].includes(metric),
          )
        ) {
          requests.push(item);
        }
      }
      await route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map(
            (item): DqeReceipt<{ name: string }> => ({
              code: 'SUCCESS',
              total_count: 1,
              data: [
                {
                  name: '合成对象',
                  ...Object.fromEntries(
                    (item.output_metrics ?? []).map((field): [string, number] => [field, 10]),
                  ),
                },
              ],
            }),
          ),
        },
      });
    },
  );
  await page.goto('/pages/data-formats-and-compute?section=condq-body#condq-body');
  const section = page.locator('[data-section-id="condq-body"]');
  const table = section
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: '列独占补充查询', exact: true }) });
  const chart = section
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: '系列共用查询', exact: true }) })
    .locator('.echart');
  await expect(table.getByRole('columnheader', { name: '评分', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: '合成对象', exact: true })).toBeVisible();
  await expect
    .poll((): boolean =>
      requests.some((item): boolean | undefined => item.output_metrics?.includes('score')),
    )
    .toBe(true);
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  await expect
    .poll((): Promise<Array<string | undefined>> => seriesNames(chart))
    .toEqual(['销售额', '达成率']);
  const checkbox = page
    .locator('[data-filter-id="show-detail"]')
    .getByRole('checkbox', { name: '显示明细', exact: true });
  const beforeHide = requests.length;
  await checkbox.uncheck();
  await expect(table.getByRole('columnheader', { name: '评分', exact: true })).toHaveCount(0);
  await expect
    .poll((): Promise<Array<string | undefined>> => seriesNames(chart))
    .toEqual(['销售额']);
  await expect.poll((): number => requests.length).toBeGreaterThan(beforeHide);
  expect(
    requests
      .slice(beforeHide)
      .every(
        (item): boolean =>
          !item.output_metrics?.includes('score') && !item.output_metrics?.includes('rate'),
      ),
  ).toBe(true);
  const beforeScope = requests.length;
  const scope = page.locator('[data-filter-id="condq-scope"]');
  await openSelection(scope);
  await scope.getByRole('option', { name: '合成范围B', exact: true }).click();
  await closeSelection(scope);
  await expect.poll((): number => requests.length).toBeGreaterThan(beforeScope);
  expect(
    requests
      .slice(beforeScope)
      .every(
        (item): boolean =>
          !item.output_metrics?.includes('score') && !item.output_metrics?.includes('rate'),
      ),
  ).toBe(true);
  const beforeRestore = requests.length;
  await checkbox.check();
  await expect
    .poll((): Promise<Array<string | undefined>> => seriesNames(chart))
    .toEqual(['销售额', '达成率']);
  await expect
    .poll((): boolean =>
      requests
        .slice(beforeRestore)
        .some((item): boolean | undefined => item.output_metrics?.includes('score')),
    )
    .toBe(true);
  for (const item of requests.slice(beforeRestore)) {
    expect(item.filter?.dims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dim_name: 'scope', dim_value_list: ['B'] }),
      ]),
    );
  }
  await page.screenshot({
    path: info.outputPath('conditional-query-restored.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
