import type { ChartHost, ChartAxes } from '../echart-helper';
import { expect, test, type Locator } from '@playwright/test';
// @test-governance-allow-assertion-change: Wave T3 replaced regex .test() lookup on ECharts module URL with Symbol.for lookup (no test cases removed).
import { waitEChartSettled } from '../echart-helper';
import { openSelection, closeSelection } from '../selection-actions';

type CategoryState = {
  categories: string[];
  series: Array<{ name: string; values: Array<number | null> }>;
};

declare global {
  interface Window {
    captureCustomerQuery(query: unknown): void;
    captureCustomerRuntime(event: unknown): void;
  }
}

async function chartValues(chart: Locator): Promise<CategoryState> {
  return chart.evaluate(async (element): Promise<CategoryState> => {
    const option = (
      element as unknown as ChartHost<
        ChartAxes & {
          series: Array<{ name: string; data: Array<number | null | { value: number }> }>;
        }
      >
    )[Symbol.for('metriccanvas.echartInstance')].getOption();
    return {
      categories: option.xAxis[0].data,
      series: option.series.map(
        (series: {
          name: string;
          data: Array<number | null | { value: number }>;
        }): { name: string; values: Array<number | null> } => ({
          name: series.name,
          values: series.data.map((value): number | null =>
            typeof value === 'object' && value !== null ? value.value : value,
          ),
        }),
      ),
    };
  });
}

async function expectValues(
  chart: Locator,
  na: Array<number | null>,
  commercial: Array<number | null>,
): Promise<void> {
  await expect
    .poll((): Promise<CategoryState> => chartValues(chart))
    .toEqual({
      categories: ['华东', '华南', '华北', '西部'],
      series: [
        { name: '华为 NA', values: na },
        { name: '商业客户', values: commercial },
      ],
    });
}

test('header selections requery and update all four groups without changing series membership', async ({
  page,
}, info): Promise<void> => {
  const requests: unknown[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.exposeFunction('captureCustomerQuery', (query: unknown): number =>
    requests.push(query),
  );
  await page.addInitScript((): void => {
    performance.setResourceTimingBufferSize(10000);
    window.addEventListener('metriccanvas:customer-series-query', (event): void => {
      window.captureCustomerQuery((event as CustomEvent).detail);
    });
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/pages/ioc-header-controls-and-map#chart-customer-series');
  const chart = page.locator('[data-component="chart-customer-series/sales-chart"] .echart');
  const detail = page.locator('[data-component="chart-customer-series/sales-detail"]');
  const control = page.getByRole('group', { name: '客户分类', exact: true });
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  await expectValues(chart, [200, 160, 120, 70], [80, 120, 100, 60]);
  await waitEChartSettled(chart);
  await page.screenshot({ path: info.outputPath('all-customers.png'), fullPage: true });

  await openSelection(control);
  await page.getByRole('option', { name: '战略', exact: true }).click();
  await closeSelection(control);
  await expectValues(chart, [40, 30, 20, 0], [null, null, null, null]);
  await expect(
    detail.getByRole('row').filter({ has: page.getByRole('cell', { name: '西部', exact: true }) }),
  ).toContainText('0');
  await expect
    .poll((): unknown[] => requests)
    .toContainEqual(
      expect.objectContaining({
        filter: { dims: [{ dim_name: '客户级别', dim_value_list: ['战略'] }], metrics: [] },
      }),
    );
  await waitEChartSettled(chart);
  await page.screenshot({ path: info.outputPath('strategic-only.png'), fullPage: true });

  await openSelection(control);
  await page.getByRole('option', { name: '商业客户', exact: true }).click();
  await closeSelection(control);
  await expectValues(chart, [40, 30, 20, 0], [80, 120, 100, 60]);
  await openSelection(control);
  await page.getByRole('option', { name: '战略', exact: true }).click();
  await closeSelection(control);
  await expectValues(chart, [null, null, null, null], [80, 120, 100, 60]);

  await control.hover();
  await control.getByRole('button', { name: '清空客户分类', exact: true }).click();
  await expectValues(chart, [200, 160, 120, 70], [80, 120, 100, 60]);
  await expect.poll((): number => requests.length).toBeGreaterThanOrEqual(4);
  expect(errors).toEqual([]);
});

test('narrow screens retain the header and empty synthetic results do not invent groups', async ({
  page,
}, info): Promise<void> => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pages/ioc-header-controls-and-map#chart-customer-series');
  const chart = page.locator('[data-component="chart-customer-series/sales-chart"] .echart');
  await expect(page.locator('[data-component="chart-customer-series/sales-detail"]')).toContainText(
    '华东',
  );
  await expect(page.getByRole('group', { name: '客户分类', exact: true })).toBeInViewport();
  expect(
    await page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await waitEChartSettled(chart);
  await page.screenshot({ path: info.outputPath('mobile.png'), fullPage: true });
  await page.goto('/pages/ioc-header-controls-and-map?state=empty#chart-customer-series');
  await expect(page.locator('[data-component="chart-customer-series/sales-detail"]')).toContainText(
    '暂无数据',
  );
  await expect(page.getByRole('group', { name: '客户分类', exact: true })).toBeVisible();
});

test('URL restoration and query failures keep their real runtime states', async ({
  page,
}): Promise<void> => {
  const events: unknown[] = [];
  await page.exposeFunction('captureCustomerRuntime', (event: unknown): number =>
    events.push(event),
  );
  await page.addInitScript((): void => {
    performance.setResourceTimingBufferSize(10000);
    window.addEventListener('metriccanvas:customer-series-runtime', (event): void => {
      window.captureCustomerRuntime((event as CustomEvent).detail);
    });
  });
  await page.goto(
    '/pages/ioc-header-controls-and-map?customer-category=' +
      encodeURIComponent('战略') +
      '#chart-customer-series',
  );
  const chart = page.locator('[data-component="chart-customer-series/sales-chart"] .echart');
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  await expectValues(chart, [40, 30, 20, 0], [null, null, null, null]);
  await page.goto('/pages/ioc-header-controls-and-map?state=error#chart-customer-series');
  await expect
    .poll((): unknown[] => events)
    .toContainEqual(expect.objectContaining({ type: 'data-error' }));
  await expect(
    page.locator('[data-component="chart-customer-series/sales-detail"]'),
  ).not.toContainText('华东');
  await expect(page.getByRole('group', { name: '客户分类', exact: true })).toBeVisible();
});
