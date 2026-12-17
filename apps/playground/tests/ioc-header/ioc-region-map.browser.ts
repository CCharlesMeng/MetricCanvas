import type { ChartHost, MapOptions } from '../echart-helper';
import { expect, test, type Locator } from '@playwright/test';
import { requireFixture } from '../fixture-values';

interface MapState {
  point?: [number, number, number | null];
  label: string;
  areas: Array<{ value?: number }>;
  zoom: number;
  center: number[];
  position?: [number, number];
}

function chartState(chart: Locator, name?: string): Promise<MapState> {
  return chart.evaluate((element, targetName): MapState => {
    const instance = (element as unknown as ChartHost<MapOptions, HitTest>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const option = instance.getOption();
    const series = option.series[1];
    const symbol = series.data.find((item: { name: string }): boolean => item.name === targetName);
    const { formatter } = series.label;
    return {
      point: symbol?.value,
      label: typeof formatter === 'function' ? formatter({ name: targetName }) : (targetName ?? ''),
      areas: option.series[0].data.filter(
        (item: { value?: unknown }): boolean =>
          typeof item.value === 'number' && Number.isFinite(item.value),
      ),
      zoom: option.geo[0].zoom,
      center: option.geo[0].center,
      position: symbol
        ? (instance.convertToPixel({ geoIndex: 0 }, symbol.value.slice(0, 2)) as [number, number])
        : undefined,
    };
  }, name);
}

async function clickPoint(chart: Locator, name: string): Promise<void> {
  let target: [number, number] | undefined;
  await expect
    .poll(async (): Promise<boolean> => {
      const pos = (await chartState(chart, name)).position;
      if (!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) {
        return false;
      }
      const ready = await chart.evaluate((element, [px, py]): boolean => {
        const instance = (element as unknown as ChartHost<MapOptions, HitTest>)[
          Symbol.for('metriccanvas.echartInstance')
        ];
        const hit = instance
          ?.getZr?.()
          ?.handler?.findHover?.(Math.round(px), Math.round(py))?.target;
        return !!hit && hit.z >= 2 && (hit.scaleX ?? 1) >= 1;
      }, pos);
      if (ready) {
        target = pos;
      }
      return ready;
    })
    .toBe(true);
  const [x, y] = requireFixture(target, '地图目标');
  await chart.click({ position: { x, y } });
}

const mapSections = 'page-header-section,global-overview,china-overview,regional-overview';

test('共享结果行驱动地图点，点击切换页头 Region 和列表', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/pages/ioc-header-controls-and-map?section=${mapSections}#global-overview`);
  const header = page.locator('[data-filter-id="region"]');
  const trigger = header.getByRole('button', { name: '区域', exact: true });
  const global = page.locator('[data-component="global-overview/world-map"] [_echarts_instance_]');
  const overseas = page.locator(
    '[data-component="regional-overview/regional-map"] [_echarts_instance_]',
  );
  const table = page.locator(
    '[data-component="global-overview/global-regions"], [data-component="regional-overview/regional-offices"]',
  );
  await expect(trigger).toHaveText('全球');
  await expect
    .poll((): Promise<MapState> => chartState(global, '欧洲地区部'))
    .toMatchObject({ point: [21, 52.13, 38.5] });
  const initial = await chartState(global, '拉美地区部');
  expect(initial.areas).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Brazil', value: 44.1 }),
      expect.objectContaining({ name: 'Argentina', value: 44.1 }),
    ]),
  );
  await clickPoint(global, '欧洲地区部');
  await expect(trigger).toHaveText('欧洲地区部');
  await expect(table.getByText('法国代表处', { exact: true })).toBeVisible();
  await expect
    .poll((): Promise<MapState> => chartState(overseas))
    .toMatchObject({ center: [20.7129, 60.166], zoom: 6.4 });

  await clickPoint(overseas, '德国代表处');
  await expect(trigger).toHaveText('德国代表处');
  await expect(table.getByText('德国代表处', { exact: true })).toBeVisible();
  await expect(table.getByText('法国代表处', { exact: true })).toHaveCount(0);

  await trigger.click();
  await header.getByRole('tree').getByText('全球', { exact: true }).click();
  await expect(global).toBeVisible();
  await expect.poll(async (): Promise<number> => (await chartState(global)).zoom).toBe(1);
  await expect(table.getByText('欧洲地区部', { exact: true })).toBeVisible();
});

test('地图简称保留页头、明细和点击使用的组织全称', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(
    `/pages/ioc-header-controls-and-map?section=${mapSections}&mapLabels=short#global-overview`,
  );
  const header = page.locator('[data-filter-id="region"]');
  const trigger = header.getByRole('button', { name: '区域', exact: true });
  const global = page.locator('[data-component="global-overview/world-map"] [_echarts_instance_]');
  const overseas = page.locator(
    '[data-component="regional-overview/regional-map"] [_echarts_instance_]',
  );
  const table = page.locator(
    '[data-component="global-overview/global-regions"], [data-component="regional-overview/regional-offices"]',
  );
  await expect
    .poll((): Promise<MapState> => chartState(global, '中国地区部'))
    .toMatchObject({ label: '中国区 {metric|31.2%}' });
  await expect
    .poll((): Promise<MapState> => chartState(global, '拉美地区部'))
    .toMatchObject({ label: '拉美地区部 {metric|44.1%}' });
  await expect(table.getByText('中国地区部', { exact: true })).toBeVisible();
  await clickPoint(global, '欧洲地区部');
  await expect(trigger).toHaveText('欧洲地区部');
  await expect
    .poll((): Promise<MapState> => chartState(overseas))
    .toMatchObject({ center: [20.7129, 60.166], zoom: 6.4 });
  await expect
    .poll((): Promise<MapState> => chartState(overseas, '德国代表处'))
    .toMatchObject({ label: '德国' });
  await expect
    .poll((): Promise<MapState> => chartState(overseas, '法国代表处'))
    .toMatchObject({ label: '法国代表处' });
  await clickPoint(overseas, '德国代表处');
  await expect(trigger).toHaveText('德国代表处');
  await expect(table.getByText('德国代表处', { exact: true })).toBeVisible();
  await expect(table.getByText('法国代表处', { exact: true })).toHaveCount(0);
});

interface HitTest {
  getZr: () => {
    handler: { findHover: (x: number, y: number) => { target?: { z: number; scaleX?: number } } };
  };
}
