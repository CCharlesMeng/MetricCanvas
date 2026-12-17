import { createRequire } from 'node:module';
import type { DqeReceipt } from '../fixture-values';
import { expect, test, type Locator } from '@playwright/test';
// @test-governance-allow-assertion-change: Wave T3 replaced regex .test() lookup on ECharts module URL with Symbol.for lookup (no test cases removed).
import { waitEChartSettled } from '../echart-helper';
import { closeSelection, openSelection } from '../selection-actions';
const ExcelJS: typeof import('../../../../packages/engine/node_modules/exceljs') = createRequire(
  import.meta.url,
)('../../../../packages/engine/node_modules/exceljs');

interface Item {
  output_dims?: string[];
  output_metrics?: string[];
  filter?: {
    time?: { period?: string };
    dims?: Array<{ dim_name: string; dim_value_list: string[] }>;
  };
}
async function seriesNames(chart: Locator): Promise<string[]> {
  return chart.evaluate((element): string[] => {
    const instance = (
      element as unknown as Record<symbol, { getOption: () => { series?: Array<{ name: string }> } }>
    )[Symbol.for('metriccanvas.echartInstance')];
    return (instance?.getOption()?.series ?? []).map(
      (series: { name: string }): string => series.name,
    );
  });
}

test('period joins follow visible consumers in charts, tables and Excel', async ({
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
      for (const item of items) {
        if (
          item.output_metrics?.some(
            (metric): boolean => metric === 'amount' || metric.startsWith('change-'),
          )
        ) {
          requests.push(item);
        }
      }
      await route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map(
            (item): DqeReceipt<Record<string, string | number>> => ({
              code: 'SUCCESS',
              total_count: 1,
              data: [
                {
                  ...Object.fromEntries(
                    (item.output_dims ?? []).map((field): [string, string] => [field, '合成组织']),
                  ),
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
  await page.goto('/pages/data-formats-and-compute?section=content#content');
  const section = page.locator('[data-section-id="content"]');
  const chart = section
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: '期间变化与全局均值', exact: true }) })
    .locator('.echart');
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  await expect
    .poll((): Promise<string[]> => seriesNames(chart))
    .toEqual(['当前值', '全局均值', '月变化']);
  const period = page.locator('[data-filter-id="condc-period"]');
  for (const [button, mode, label] of [
    ['季', 'quarter', '季变化'],
    ['年', 'year', '年变化'],
    ['月', 'month', '月变化'],
  ]) {
    const before = requests.length;
    await period.getByRole('button', { name: button, exact: true }).click();
    await expect
      .poll((): Promise<string[]> => seriesNames(chart))
      .toEqual(['当前值', '全局均值', label]);
    await expect(section.getByRole('columnheader', { name: label, exact: true })).toBeVisible();
    const changes = requests
      .slice(before)
      .flatMap((item): string[] => item.output_metrics ?? [])
      .filter((metric): boolean => metric.startsWith('change-'));
    expect([...new Set(changes)]).toEqual([`change-${mode}`]);
  }
  const beforeExport = requests.length;
  const download = page.waitForEvent('download');
  await section.getByRole('button', { name: '导出', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await file.path());
  expect(workbook.worksheets[0].getRow(1).values).toEqual(
    expect.arrayContaining(['组织', '当前值（合成单位）', '月变化（合成单位）']),
  );
  expect(workbook.worksheets[0].getRow(2).values).toEqual(expect.arrayContaining(['合成组织', 10]));
  expect(
    requests.slice(beforeExport).flatMap((item): string[] => item.output_metrics ?? []),
  ).not.toContain('change-quarter');
  expect(
    requests.slice(beforeExport).flatMap((item): string[] => item.output_metrics ?? []),
  ).not.toContain('change-year');
  await waitEChartSettled(chart);
  await page.screenshot({
    path: info.outputPath('conditional-compute-demand.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test('visible dependency failures remain errors, while period changes and empty results recover', async ({
  page,
}): Promise<void> => {
  const diagnostics: string[] = [];
  const errors: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'error') {
      diagnostics.push(message.text());
    }
  });
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.route(
    '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    async (route): Promise<void> => {
      const items: Item[] = route.request().postDataJSON().dsl_list;
      if (
        items.some((item): boolean | undefined => item.output_metrics?.includes('change-month'))
      ) {
        await route.fulfill({ status: 503, body: 'synthetic dependency failure' });
        return;
      }
      await route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map((item): DqeReceipt<{ name: string }> => {
            const empty =
              item.output_metrics?.includes('amount') &&
              item.filter?.dims?.some(
                (filter): boolean =>
                  filter.dim_name === 'scope' && filter.dim_value_list.includes('B'),
              );
            return {
              code: 'SUCCESS',
              total_count: empty ? 0 : 1,
              data: empty
                ? []
                : [
                    {
                      name: '合成组织',
                      ...Object.fromEntries(
                        (item.output_metrics ?? []).map((field): [string, number] => [field, 10]),
                      ),
                    },
                  ],
            };
          }),
        },
      });
    },
  );
  await page.goto('/pages/data-formats-and-compute?section=content#content');
  const chart = page.locator('[data-component="content/trend-chart"] .bar-chart');
  await expect
    .poll((): boolean =>
      diagnostics.some((message): boolean => message.includes('依赖数据源执行或计算失败')),
    )
    .toBe(true);
  await expect(chart).toHaveAttribute('data-month-count', '0');
  await page
    .locator('[data-filter-id="condc-period"]')
    .getByRole('button', { name: '季', exact: true })
    .click();
  await expect(chart).toHaveAttribute('data-month-count', '1');
  const scope = page.locator('[data-filter-id="condc-scope"]');
  await openSelection(scope);
  await scope.getByRole('option', { name: '合成范围B', exact: true }).click();
  await closeSelection(scope);
  await expect(chart).toHaveAttribute('data-month-count', '0');
  await openSelection(scope);
  await scope.getByRole('option', { name: '合成范围A', exact: true }).click();
  await closeSelection(scope);
  await expect(chart).toHaveAttribute('data-month-count', '1');
  expect(errors).toEqual([]);
});
