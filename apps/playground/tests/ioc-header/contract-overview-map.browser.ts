import type { ChartHost, MapOptions } from '../echart-helper';
import { expect, type Locator, type Page, type Route, type TestInfo, test } from '@playwright/test';
import { type DqeReceipt, requireFixture, requiredBox, deferredResponse } from '../fixture-values';

interface MapPoint {
  label: string;
  position: string;
  metricLabel?: Record<string, unknown>;
  value: number | null;
  coloredAreas: number;
  x: number;
  y: number;
}
interface MapViewport {
  center: number[];
  zoom: number;
  bounds: number[][];
  pixelsPerDegree: number;
}

const region = '欧洲地区部';
const mapDisplayName = '欧洲';
const metrics: Record<string, number> = {
  '净商务折扣（原价）': 36.4,
  '净商务折扣（原价）年变化': -1.2,
  '净商务折扣（原价）月变化': -0.6,
  净付费金额: 1_250_000,
  净付费金额年同比: 8.4,
  净付费金额月环比: 3.2,
  框架执行率: 74.6,
  '区域结算价毛利率(付费口径)': 18.5,
  测算销毛率: 13.5,
};
interface DqeItem {
  output_dims?: string[];
  output_metrics?: string[];
}

function delayFor(item: DqeItem): 'discount' | 'margin' | undefined {
  if (!item.output_dims?.includes('地区部')) {
    return undefined;
  }
  const fields = item.output_metrics ?? [];
  if (fields.includes('净商务折扣（原价）')) {
    return 'discount';
  }
  if (fields.includes('区域结算价毛利率(付费口径)') || fields.includes('测算销毛率')) {
    return 'margin';
  }
  return undefined;
}

function syntheticResult(item: DqeItem, department = region, office = '德国代表处'): DqeReceipt {
  const dimensions = (item.output_dims ?? []).map((field): string[] => [
    field,
    field === '代表处' ? office : department,
  ]);
  const measures = (item.output_metrics ?? []).map(
    (field): Array<string | number> => [field, metrics[field] ?? 10],
  );
  return {
    code: 'SUCCESS',
    data: [Object.fromEntries([...dimensions, ...measures])],
    total_count: 1,
  };
}

function mapPoint(chart: Locator, name = region): Promise<MapPoint | null> {
  return chart.evaluate((element, targetName): MapPoint | null => {
    const instance = (element as unknown as ChartHost<MapOptions>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const option = instance?.getOption();
    const series = option?.series?.[1];
    const row = series?.data.find((item: { name: string }): boolean => item.name === targetName);
    if (!row) {
      return null;
    }
    const point = instance.convertToPixel({ geoIndex: 0 }, row.value.slice(0, 2)) as [
      number,
      number,
    ];
    return {
      label: series.label.formatter({ name: targetName }),
      position: series.label.position,
      metricLabel: series.label.rich?.metric,
      value: row.value[2] as number | null,
      coloredAreas: option.series[0].data.filter((item: { value?: number }): boolean =>
        Number.isFinite(item.value),
      ).length,
      x: point[0],
      y: point[1] + (series.symbolOffset?.[1] ?? 0),
    };
  }, name);
}

function mapViewport(chart: Locator): Promise<MapViewport> {
  return chart.evaluate((element): MapViewport => {
    const instance = (element as unknown as ChartHost<MapOptions>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const geo = instance.getOption().geo[0];
    const pixel = (lng: number): number => instance.convertToPixel({ geoIndex: 0 }, [lng, 31])[0];
    return {
      center: geo?.center,
      zoom: geo.zoom,
      bounds: geo.boundingCoords,
      pixelsPerDegree: pixel(122) - pixel(121),
    };
  });
}

async function expectTooltipAfterDiscount(
  chart: Locator,
  card: Locator,
  heading: Locator,
  rows: Locator,
): Promise<void> {
  await expect
    .poll((): Promise<MapPoint | null> => mapPoint(chart))
    .toMatchObject({
      label: `${mapDisplayName} {metric|36.4%}`,
      value: 36.4,
      metricLabel: { fontWeight: 400, color: '#000' },
    });
  await expect(card.locator('.change-label')).toHaveText('环比');
  await expect(card.locator('.change-value')).toHaveText('-0.6P');
  await expect(card.locator('.change-value')).toHaveCSS('color', 'rgb(245, 34, 45)');
  await expect(card.locator('.row-value')).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(card.locator('.row-value')).toHaveCSS('font-weight', '400');
  await expect(card.locator('.change-value')).toHaveCSS('font-weight', '400');
  await hoverPoint(chart);
  await expect(heading).toHaveText(mapDisplayName);
  await expect(heading).toHaveCSS('font-size', '18px');
  await expect(heading).toHaveCSS('font-weight', '400');
  await expect(heading.locator('..')).toHaveCSS('border-top-width', '0px');
  await expect(rows).toHaveText([
    /净商务折扣\s+36\.4%\s*环比\s+-0\.6/,
    /净付费金额\s+.*环比\s+\+?3\.2%/,
    /框架执行率\s+74\.6%/,
    /测算销毛与核算销毛偏差\s+—/,
  ]);
  const discountValues = rows.first().locator('[data-map-tooltip-value]');
  await expect(discountValues).toHaveCount(2);
  await expect(discountValues.nth(0)).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(discountValues.nth(0)).toHaveCSS('font-weight', '400');
  await expect(discountValues.nth(1)).toHaveCSS('font-weight', '400');
  await expect(discountValues.nth(1)).toHaveCSS('color', 'rgb(245, 34, 45)');
  await expect(rows.nth(1).locator('[data-map-tooltip-value]').nth(1)).toHaveCSS(
    'color',
    'rgb(82, 196, 26)',
  );
}

async function expectMarginAndTableRestore(
  page: Page,
  chart: Locator,
  table: Locator,
  rows: Locator,
  info: TestInfo,
): Promise<void> {
  await expect(table.getByText('+5P', { exact: true })).toBeVisible();
  await hoverPoint(chart);
  await expect(rows.last()).toHaveText(/测算销毛与核算销毛偏差\s+\+5P/);
  await expect(rows.last().locator('[data-map-tooltip-value]')).toHaveCSS(
    'color',
    'rgb(82, 196, 26)',
  );
  await page.screenshot({ path: info.outputPath('contract-overview-map-tooltip.png') });
  await table.getByRole('button', { name: '放大表格' }).click();
  await expect(chart).toBeHidden();
  await page.evaluate(async (): Promise<void> => {
    await new Promise<number>((done): number => requestAnimationFrame(done));
    await new Promise<number>((done): number => requestAnimationFrame(done));
  });
  await table.getByRole('button', { name: '还原表格' }).click();
  await expect(chart).toBeVisible();
  await hoverPoint(chart);
  await expect(rows.last()).toHaveText(/偏差.*\+5P/);
}

test('合同商务地图先显示点位，再显示折扣和同一组织的四行提示', async ({
  page,
}, info): Promise<void> => {
  test.setTimeout(45_000);
  const discount = deferredResponse();
  const margin = deferredResponse();
  const gates = { discount, margin };
  const pending = new Set<string>();
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  async function respond(route: Route): Promise<void> {
    const items: DqeItem[] = route.request().postDataJSON().dsl_list;
    for (const item of items) {
      const delay = delayFor(item);
      if (!delay) {
        continue;
      }
      pending.add(delay);
      await gates[delay].promise;
      pending.delete(delay);
    }
    await route.fulfill({
      json: {
        retCode: 'CBC.0000',
        results: items.map((item): DqeReceipt => syntheticResult(item)),
      },
    });
  }
  await page.route('**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute', respond);
  try {
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.goto('/pages/contract-business-overview?mapLabels=short');
    const chart = page.locator(
      '[data-component="overview-content/world-map"] [_echarts_instance_]',
    );
    const table = page.locator('[data-component="overview-content/global-overview-table"]');
    const card = page.locator('[data-component="overview-content/discount-card-overview"]');
    await expect(chart).toBeVisible({ timeout: 15_000 });
    await expect
      .poll((): Promise<MapPoint | null> => mapPoint(chart))
      .toMatchObject({ label: mapDisplayName, value: null, coloredAreas: 0 });
    expect(pending).toEqual(new Set(['discount', 'margin']));
    await expect(table.getByText(mapDisplayName, { exact: true })).toBeVisible();
    const heading = page.locator('[data-map-tooltip-heading]');
    const rows = page.locator('[data-map-tooltip-row]');
    await hoverPoint(chart);
    await expect(heading).toHaveText(mapDisplayName);
    await expect(rows.nth(2)).toHaveText(/框架执行率\s+74\.6%/);
    await expect(rows.first()).toHaveText(/净商务折扣\s+—\s*环比\s+—/);

    discount.resolve();
    expect(pending.has('margin')).toBe(true);
    await expectTooltipAfterDiscount(chart, card, heading, rows);

    margin.resolve();
    await expectMarginAndTableRestore(page, chart, table, rows, info);
    expect(errors).toEqual([]);
  } finally {
    discount.resolve();
    margin.resolve();
  }
});

test('合同商务地图把图钉放进代表处标签，点击后聚焦代表处', async ({ page }): Promise<void> => {
  const department = '中国地区部';
  const office = '上海代表处';
  await page.route(
    '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    (route): Promise<void> => {
      const items: DqeItem[] = route.request().postDataJSON().dsl_list;
      return route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map((item): DqeReceipt => syntheticResult(item, department, office)),
        },
      });
    },
  );
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto(
    `/pages/contract-business-overview?region-dept=${encodeURIComponent(department)}`,
  );
  const chart = page.locator(
    '[data-component="overview-content/china-department-map"] [_echarts_instance_]',
  );
  await expect(chart).toBeVisible({ timeout: 15_000 });
  await expect
    .poll((): Promise<MapViewport> => mapViewport(chart))
    .toMatchObject({ center: [107, 32], zoom: 1.25 });
  const departmentScale = (await mapViewport(chart)).pixelsPerDegree;
  await expect
    .poll((): Promise<MapPoint | null> => mapPoint(chart, office))
    .toMatchObject({
      label: '{pin|} 上海代表处 {metric|36.4%}',
      position: 'inside',
      metricLabel: { fontWeight: 400, color: '#000' },
    });
  const point = requireFixture(await mapPoint(chart, office), '指定代表处坐标');
  const position = { x: point.x - 40, y: point.y };
  await chart.hover({ position });
  await expect(page.locator('[data-map-tooltip-heading]')).toHaveText(office);
  await chart.click({ position });
  await expect(
    page.locator('[data-filter-id="region"]').getByRole('button', { name: '区域', exact: true }),
  ).toHaveText(office);
  const focused = page.locator(
    '[data-component="overview-content/china-map"] [_echarts_instance_]',
  );
  await expect(focused).toBeVisible();
  await expect
    .poll(async (): Promise<number> => (await mapViewport(focused)).pixelsPerDegree)
    .toBeGreaterThan(departmentScale * 2);
  const [[west, south], [east, north]] = (await mapViewport(focused)).bounds;
  expect(west).toBeLessThan(121.41);
  expect(east).toBeGreaterThan(121.41);
  expect(south).toBeLessThan(31.09);
  expect(north).toBeGreaterThan(31.09);
});

async function hoverPoint(chart: Locator): Promise<void> {
  const page = chart.page();
  await expect(async (): Promise<void> => {
    await page.mouse.move(5, 5);
    const point = requireFixture(await mapPoint(chart), '代表处坐标');
    await chart.hover({ position: { x: point.x, y: point.y } });
    await expect(page.locator('[data-map-tooltip-heading]')).toHaveText(mapDisplayName, {
      timeout: 500,
    });
  }).toPass({ timeout: 5_000 });
}

for (const [mtime, mapId, comparisons] of [
  ['quarter:2026-Q3', 'world-map-year-quarter', ['-1.2P', '8.4%']],
  ['year:2026', 'world-map-year-quarter', ['-1.2P', '8.4%']],
  ['last12Months', 'world-map-rolling', []],
] as const) {
  test(`合同商务总览按 ${mtime} 展示折扣卡与地图的比较值`, async ({ page }): Promise<void> => {
    await page.route('**/v1/dsl/execute', (route): Promise<void> => {
      const items: DqeItem[] = route.request().postDataJSON().dsl_list;
      return route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map((item): DqeReceipt => syntheticResult(item)),
        },
      });
    });
    await page.goto(
      `/pages/contract-business-overview?${new URLSearchParams({ mtime, mapLabels: 'short' })}`,
    );
    const card = page.locator('[data-component="overview-content/discount-card-overview"]');
    const chart = page.locator(`[data-component="overview-content/${mapId}"] [_echarts_instance_]`);
    await expect.poll((): Promise<MapPoint | null> => mapPoint(chart)).toMatchObject({ value: 36.4 });
    await hoverPoint(chart);
    const rows = page.locator('[data-map-tooltip-row]');
    await expect(rows).toHaveCount(4);
    await expect(card.locator('.change-label')).toHaveText(comparisons.length ? ['同比'] : []);
    for (const [index, row] of [rows.first(), rows.nth(1)].entries()) {
      const values = row.locator('[data-map-tooltip-value]');
      await expect(values).toHaveCount(comparisons.length ? 2 : 1);
      if (comparisons.length) {
        await expect(row).toContainText('同比');
        await expect(values.last()).toContainText(comparisons[index]);
      }
    }
  });
}

test('合同商务总览放大表格后切换页头区域，保持表格覆盖地图且不错位到下方', async ({
  page,
}): Promise<void> => {
  await page.route(
    '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    (route): Promise<void> => {
      const items: DqeItem[] = route.request().postDataJSON().dsl_list;
      return route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map((item): DqeReceipt => syntheticResult(item)),
        },
      });
    },
  );
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto('/pages/contract-business-overview');

  const grid = page.locator('[data-section-id="overview-content"] > .section-grid');
  const regionTrigger = page
    .locator('[data-filter-id="region"]')
    .getByRole('button', { name: '区域', exact: true });
  const globalTable = page.locator('[data-component="overview-content/global-overview-table"]');
  const worldMap = page.locator('[data-component="overview-content/world-map"]');

  await expect(worldMap).toBeVisible({ timeout: 15_000 });
  await expect(globalTable).toBeVisible();
  const gridWidth = requiredBox(await grid.boundingBox()).width;
  const initialTableWidth = requiredBox(await globalTable.boundingBox()).width;

  await globalTable.getByRole('button', { name: '放大表格' }).click();
  await expect(worldMap).toBeHidden();
  expect(requiredBox(await globalTable.boundingBox()).width).toBeCloseTo(gridWidth, 0);

  // 1) 全球 -> 中国地区部（表格切换为代表处明细表且保持展开，地图切换为中国地区部）
  await regionTrigger.click();
  await page.getByRole('button', { name: '中国地区部', exact: true }).click();
  const officeTable = page.locator('[data-component="overview-content/office-overview-table"]');
  const chinaDeptMap = page.locator('[data-component="overview-content/china-department-map"]');
  await expect(officeTable).toBeVisible();
  await expect(officeTable.getByRole('button', { name: '还原表格' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(chinaDeptMap).toBeHidden();
  expect(requiredBox(await officeTable.boundingBox()).width).toBeCloseTo(gridWidth, 0);

  // 2) 中国地区部 -> 上海代表处（表格保持代表处明细表并维持展开，代表处地图按地区部事实挂载）
  await regionTrigger.click();
  const expandChina = page.getByRole('button', { name: '展开中国地区部' });
  if (await expandChina.isVisible()) {
    await expandChina.click();
  }
  await page.getByRole('button', { name: '上海代表处', exact: true }).click();
  const chinaOfficeMap = page.locator('[data-component="overview-content/china-map"]');
  await expect(officeTable).toBeVisible();
  await expect(officeTable.getByRole('button', { name: '还原表格' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(chinaOfficeMap).toBeHidden();
  expect(requiredBox(await officeTable.boundingBox()).width).toBeCloseTo(gridWidth, 0);

  // 3) 上海代表处 -> 德国代表处（表格保持不变，同行的地图由 china-map 切换为 regional-map）
  await regionTrigger.click();
  const expandEurope = page.getByRole('button', { name: '展开欧洲地区部' });
  if (await expandEurope.isVisible()) {
    await expandEurope.click();
  }
  await page.getByRole('button', { name: '德国代表处', exact: true }).click();
  const regionalOfficeMap = page.locator('[data-component="overview-content/regional-map"]');
  await expect(officeTable).toBeVisible();
  await expect(officeTable.getByRole('button', { name: '还原表格' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(regionalOfficeMap).toBeHidden();
  expect(requiredBox(await officeTable.boundingBox()).width).toBeCloseTo(gridWidth, 0);

  // 4) 还原表格后，当前区域地图与表格恢复并排展示
  await officeTable.getByRole('button', { name: '还原表格' }).click();
  await expect(regionalOfficeMap).toBeVisible();
  const mapBox = requiredBox(await regionalOfficeMap.boundingBox());
  const restoredTableBox = requiredBox(await officeTable.boundingBox());
  expect(Math.abs(mapBox.y - restoredTableBox.y)).toBeLessThanOrEqual(2);
  expect(restoredTableBox.width).toBeCloseTo(initialTableWidth, 1);
});

test('代表处冷启动等待所属地区部事实时预留左侧地图槽位，明细表稳居右侧不横跳', async ({
  page,
}): Promise<void> => {
  await page.route(
    '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    (route): Promise<void> => {
      const items: DqeItem[] = route.request().postDataJSON().dsl_list;
      return route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map(
            (item): DqeReceipt => syntheticResult(item, '中国地区部', '上海代表处'),
          ),
        },
      });
    },
  );

  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto(
    `/pages/contract-business-overview?rep-office=${encodeURIComponent('上海代表处')}&state=fact-pending`,
  );

  const officeTable = page.locator('[data-component="overview-content/office-overview-table"]');
  const pendingSlot = page.locator(
    '[data-pending-slot^="overview-content:pending:office-overview-table:"]',
  );
  const chinaMap = page.locator('[data-component="overview-content/china-map"]');

  await expect(officeTable).toBeVisible({ timeout: 15_000 });
  await expect(pendingSlot).toBeVisible();
  await expect(chinaMap).toHaveCount(0);

  const beforeTableBox = requiredBox(await officeTable.boundingBox());
  const pendingSlotBox = requiredBox(await pendingSlot.boundingBox());
  expect(pendingSlotBox.x).toBeLessThan(100);
  expect(beforeTableBox.x).toBeGreaterThan(pendingSlotBox.x + pendingSlotBox.width);

  await page.keyboard.press('Alt+Enter');

  await expect(chinaMap).toBeVisible();
  await expect(pendingSlot).toHaveCount(0);
  const afterTableBox = requiredBox(await officeTable.boundingBox());
  expect(Math.abs(afterTableBox.x - beforeTableBox.x)).toBeLessThanOrEqual(1);
});

test('已选中代表处后切走再回到合同商务总览，地图保持展示不消失', async ({
  page,
}): Promise<void> => {
  await page.route(
    '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute',
    (route): Promise<void> => {
      const items: DqeItem[] = route.request().postDataJSON().dsl_list;
      return route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: items.map(
            (item): DqeReceipt => syntheticResult(item, '中国地区部', '上海代表处'),
          ),
        },
      });
    },
  );

  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto('/pages/contract-business-overview');

  const regionTrigger = page
    .locator('[data-filter-id="region"]')
    .getByRole('button', { name: '区域', exact: true });
  await expect(page.locator('[data-component="overview-content/world-map"]')).toBeVisible({
    timeout: 15_000,
  });

  // Select 上海代表处 to populate cross-page headerSharedState.
  await regionTrigger.click();
  const expandChina = page.getByRole('button', { name: '展开中国地区部' });
  if (await expandChina.isVisible()) {
    await expandChina.click();
  }
  await page.getByRole('button', { name: '上海代表处', exact: true }).click();
  await expect(regionTrigger).toHaveText('上海代表处');
  await expect(page.locator('[data-component="overview-content/china-map"]')).toBeVisible();

  // Navigate away to the Playground directory and return to contract-business-overview with an empty URL.
  await page.getByRole('link', { name: '← 页面目录' }).click();
  await page.getByRole('link', { name: '全部文件' }).click();
  await page.locator('a[href="/pages/contract-business-overview"]').first().click();
  await expect(page).toHaveURL(/\/pages\/contract-business-overview$/);

  await expect(regionTrigger).toHaveText('上海代表处', { timeout: 15_000 });
  const chinaMap = page.locator(
    '[data-component="overview-content/china-map"] [_echarts_instance_]',
  );
  const officeTable = page.locator('[data-component="overview-content/office-overview-table"]');
  await expect(chinaMap).toBeVisible({ timeout: 15_000 });
  await expect(officeTable).toBeVisible();
  await expect
    .poll((): Promise<MapPoint | null> => mapPoint(chinaMap, '上海代表处'))
    .toMatchObject({ value: 36.4 });
  expect(new URL(page.url()).searchParams.get('rep-office')).toBeNull();
});
