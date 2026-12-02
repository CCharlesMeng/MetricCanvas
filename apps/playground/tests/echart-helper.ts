import { expect, type Locator } from '@playwright/test';

export const ECHART_INSTANCE_KEY = Symbol.for('metriccanvas.echartInstance');

/** Waits until ECharts has mounted and bound its runtime instance onto the chart container element. */
export async function waitEChartReady(chart: Locator): Promise<void> {
  await expect(chart).toHaveAttribute('_echarts_instance_', /.+/);
  await expect
    .poll(() =>
      chart.evaluate(
        element => Boolean((element as unknown as Record<symbol, unknown>)[Symbol.for('metriccanvas.echartInstance')])
      )
    )
    .toBe(true);
}

/** Waits until the mounted ECharts instance finishes any pending animation and flushes two paint frames. */
export async function waitEChartSettled(chart: Locator): Promise<void> {
  await waitEChartReady(chart);
  await expect
    .poll(() =>
      chart.evaluate(
        element =>
          new Promise<boolean>(resolve => {
            const instance = (element as unknown as Record<symbol, { getZr?: () => { animation?: { isFinished?: () => boolean } } }>)[
              Symbol.for('metriccanvas.echartInstance')
            ];
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const animation = instance?.getZr?.()?.animation;
                resolve(!animation?.isFinished || animation.isFinished());
              })
            );
          })
      )
    )
    .toBe(true);
}
