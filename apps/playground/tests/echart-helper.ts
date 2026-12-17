import { expect, type Locator } from '@playwright/test';

export const ECHART_INSTANCE_KEY = Symbol.for('metriccanvas.echartInstance');

/** Waits until ECharts has mounted and bound its runtime instance onto the chart container element. */
export async function waitEChartReady(chart: Locator): Promise<void> {
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  await expect
    .poll(
      (): Promise<boolean> =>
        chart.evaluate((element): boolean =>
          Boolean(
            (element as unknown as Record<symbol, unknown>)[
              Symbol.for('metriccanvas.echartInstance')
            ],
          ),
        ),
    )
    .toBe(true);
}

/** Waits until the mounted ECharts instance finishes any pending animation and flushes two paint frames. */
export async function waitEChartSettled(chart: Locator): Promise<void> {
  await waitEChartReady(chart);
  await expect
    .poll(
      (): Promise<boolean> =>
        chart.evaluate(
          (element): Promise<boolean> =>
            new Promise<boolean>((resolve): void => {
              const instance = (
                element as unknown as Record<
                  symbol,
                  { getZr?: () => { animation?: { isFinished?: () => boolean } } }
                >
              )[Symbol.for('metriccanvas.echartInstance')];
              requestAnimationFrame((): number =>
                requestAnimationFrame((): void => {
                  const animation = instance?.getZr?.()?.animation;
                  resolve(!animation?.isFinished || animation.isFinished());
                }),
              );
            }),
        ),
    )
    .toBe(true);
}

type ConvertToPixelFn =
  ((finder: { geoIndex: number }, point: ReadonlyArray<number | null>) => [number, number]) &
  ((finder: { xAxisIndex: number }, index: number | string) => number) &
  ((finder: { seriesIndex: number }, point: number[]) => [number, number]);

interface ChartInstanceHandle<Options = unknown> {
  getOption: () => Options;
  getWidth: () => number;
  dispatchAction: (action: { type: string; name: string }) => void;
  convertToPixel: ConvertToPixelFn;
}

/** The browser exposes this handle on the chart element, never in the Playwright process. */
export type ChartHost<Options = unknown, Extra = unknown> = Record<
  symbol,
  Extra & ChartInstanceHandle<Options>
>;

export interface ChartAxes {
  xAxis: Axis[];
  yAxis: Axis[];
}

interface Axis {
  data: string[];
  type: string;
  name: string;
  show: boolean;
  nameLocation: string;
  nameRotate: number;
  axisLabel: { formatter: string | ((value: number) => string) };
}

export interface MapOptions {
  geo: Array<{ zoom: number; center: number[]; boundingCoords: number[][] }>;
  series: [
    { data: Array<{ value?: number }> },
    {
      data: Array<{ name: string; value: [number, number, number | null] }>;
      label: {
        position: string;
        rich?: { metric?: Record<string, unknown> };
        formatter: (params: { name?: string }) => string;
      };
      symbolOffset?: number[];
    },
  ];
}

export interface NumberOptions {
  yAxis: Array<{ axisLabel: { formatter: (value: unknown) => string } }>;
  series: Array<{
    data: Array<{ value: number }>;
    label: { formatter: (params: { value: unknown; dataIndex?: number }) => string };
    tooltip: { valueFormatter: (value: unknown) => string };
  }>;
}
