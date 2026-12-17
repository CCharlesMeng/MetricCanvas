import type { ChartHost, ChartAxes } from '../echart-helper';
import { expect, test, type Locator } from '@playwright/test';
// @test-governance-allow-assertion-change: Wave T3 replaced regex .test() lookup on ECharts module URL with Symbol.for lookup (no test cases removed).

interface AxisPresentation {
  name: string;
  show: boolean;
  location: string;
  rotate: number;
  tick: string;
}

async function axes(chart: Locator, horizontal = false): Promise<AxisPresentation[]> {
  return chart.evaluate(async (element, isHorizontal): Promise<AxisPresentation[]> => {
    const option = (element as unknown as ChartHost<ChartAxes, TextReader>)[
      Symbol.for('metriccanvas.echartInstance')
    ].getOption();
    return (isHorizontal ? option.xAxis : option.yAxis).map(
      (axis: {
        name: string;
        show: boolean;
        nameLocation: string;
        nameRotate: number;
        axisLabel: { formatter: string | ((value: number) => string) };
      }): AxisPresentation => ({
        name: axis.name,
        show: axis.show,
        location: axis.nameLocation,
        rotate: axis.nameRotate,
        tick:
          typeof axis.axisLabel.formatter === 'string'
            ? axis.axisLabel.formatter.replace('{value}', '5,000')
            : axis.axisLabel.formatter(5000),
      }),
    );
  }, horizontal);
}

async function horizontalUnitFits(chart: Locator): Promise<boolean> {
  return chart.evaluate(async (element): Promise<boolean> => {
    const instance = (element as unknown as ChartHost<ChartAxes, TextReader>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const text = instance
      .getZr()
      .storage.getDisplayList()
      .find((item: { style?: { text?: string } }): boolean => item.style?.text === 'GB/s');
    if (!text) {
      return false;
    }
    const rect = text.getBoundingRect().clone();
    rect.applyTransform(text.transform);
    return rect.x >= 0 && rect.x + rect.width <= element.clientWidth;
  });
}

async function unitAlignment(chart: Locator): Promise<number> {
  return chart.evaluate(async (element): Promise<number> => {
    const instance = (element as unknown as ChartHost<ChartAxes, TextReader>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const texts = instance
      .getZr()
      .storage.getDisplayList()
      .filter((item: { type: string }): boolean => item.type === 'tspan');
    const bounds = (
      item: (typeof texts)[number],
    ): { x: number; width: number; applyTransform: (matrix: unknown) => void } => {
      const rect = item.getBoundingRect().clone();
      rect.applyTransform(item.transform);
      return rect;
    };
    const units = texts
      .filter((item: { style: { text: string } }): boolean => item.style.text === '人')
      .map(bounds)
      .sort((a: { x: number }, b: { x: number }): number => a.x - b.x);
    const ticks = texts
      .filter((item: { style: { text: string } }): boolean =>
        /^-?\d+(?:\.\d+)?$/.test(item.style.text),
      )
      .map(bounds)
      .sort((a: { x: number }, b: { x: number }): number => a.x - b.x);
    const lastTick = ticks.at(-1);
    if (!lastTick) {
      throw new Error('Expected at least one numeric axis tick');
    }
    return Math.max(
      Math.abs(units[0].x + units[0].width - ticks[0].x - ticks[0].width),
      Math.abs(units[1].x - lastTick.x),
    );
  });
}

test('numeric axes share unit placement, scale, visibility and explicit override behavior', async ({
  page,
}, info): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => performance.setResourceTimingBufferSize(10000));
  await page.goto('/pages/charts-presentation-and-series?section=axis-charts#axis-charts');
  for (const [id, names, tick] of [
    ['duration', ['天'], '5,000'],
    ['count', ['万人'], '0.5'],
    ['axis-mixed', ['万元', undefined], '0.5'],
    ['bytes', ['GB/s'], '4.88'],
    ['baseline', ['人', '人'], '5,000'],
    ['axis-override', ['定制天数'], '5,000 天'],
  ] as const) {
    const chart = page.locator(`[data-component="axis-charts/${id}"] .echart`);
    await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
    const state = await axes(chart, id === 'bytes');
    expect(state.map((axis: { name: string }): string => axis.name)).toEqual(names);
    expect(state[0]).toMatchObject({ location: 'end', rotate: 0, tick });
  }
  const baseline = page.locator('[data-component="axis-charts/baseline"] .echart');
  await expect.poll((): Promise<number> => unitAlignment(baseline)).toBeLessThan(0.5);
  const mixed = page.locator('[data-component="axis-charts/axis-mixed"] .echart');
  expect((await axes(mixed))[1].tick).toBe('5000%');
  await expect
    .poll(
      (): Promise<boolean> =>
        horizontalUnitFits(page.locator('[data-component="axis-charts/bytes"] .echart')),
    )
    .toBe(true);
  await page.screenshot({ path: info.outputPath('axis-units-desktop.png'), fullPage: true });
  const axisToggle = page
    .locator('[data-filter-id="axis-show-rate"]')
    .getByRole('checkbox', { name: '显示闭环率', exact: true });
  await axisToggle.uncheck();
  await expect.poll(async (): Promise<boolean> => (await axes(mixed))[1].show).toBe(false);
  expect((await axes(mixed))[1].name).toBe('');
  await axisToggle.check();
  await expect.poll(async (): Promise<boolean> => (await axes(mixed))[1].show).not.toBe(false);
  expect((await axes(mixed))[1]).toMatchObject({ name: undefined, tick: '5000%' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  await expect
    .poll(
      (): Promise<boolean> =>
        horizontalUnitFits(page.locator('[data-component="axis-charts/bytes"] .echart')),
    )
    .toBe(true);
  await expect.poll((): Promise<number> => unitAlignment(baseline)).toBeLessThan(0.5);
  await page.screenshot({ path: info.outputPath('axis-units-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});

interface TextReader {
  getZr: () => {
    storage: {
      getDisplayList: () => Array<{
        type: string;
        style: { text: string };
        transform: unknown;
        getBoundingRect: () => {
          clone: () => { x: number; width: number; applyTransform: (matrix: unknown) => void };
        };
      }>;
    };
  };
}
