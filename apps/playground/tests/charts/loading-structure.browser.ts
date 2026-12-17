import { readFileSync } from 'node:fs';
import { test, expect, type Locator } from '@playwright/test';
import { sortDqeRows } from '../../../../tools/dqe-sim/src/sort';
import { type DqeReceipt, requireFixture } from '../fixture-values';

interface ChartRow {
  [key: string]: string | number;
  chart_demo_region: string;
  chart_demo_category: string;
  chart_demo_orders: number;
  chart_demo_revenue: number;
}

const fixture: import('@metriccanvas/page').PageDocument = JSON.parse(
  readFileSync(
    new URL('../../../../pages/capabilities/layout/layout-cards-tabs-and-i18n.json', import.meta.url),
    'utf8',
  ),
);

const galleryRows: Record<string, unknown>[] = JSON.parse(
  readFileSync(
    new URL('../../../../tools/dqe-sim/fixtures/loading-structure-gallery.json', import.meta.url),
    'utf8',
  ),
);
const entryRows = ['CN', 'OVERSEAS'].flatMap((region, regionIndex): ChartRow[] =>
  Array.from(
    { length: 4 },
    (_, index): ChartRow => ({
      chart_demo_region: region,
      chart_demo_category: `合成类别${index + 1}`,
      chart_demo_orders: (index + 1) * 10 * (regionIndex + 1),
      chart_demo_revenue: (index + 1) * 100 * (regionIndex + 1),
    }),
  ),
);
interface DemoItem {
  schema_id?: string;
  output_dims: string[];
  output_metrics: string[];
  filter: { dims: Array<{ dim_name: string; dim_value_list: string[] }> };
  order: { offset?: number; limit?: number };
}
const isLoadingItem = (item: DemoItem): boolean => item.schema_id === 'MC_LOADING_STRUCTURE_DEMO';
// Deterministic UI receipts use the same gallery fixture; Sim query validation has separate coverage.
function simulatedReceipt(item: DemoItem): DqeReceipt<Record<string, unknown>> {
  if (!isLoadingItem(item)) {
    return { code: 'SUCCESS', total_count: 0, data: [] };
  }
  let rows: Record<string, unknown>[] = item.output_dims.includes('preview_category') ? galleryRows : entryRows;
  for (const dimension of item.filter.dims) {
    if (dimension.dim_name === 'loading_demo_round') {
      continue;
    }
    rows = rows.filter((row): boolean => dimension.dim_value_list.includes(String(row[dimension.dim_name])));
  }
  const offset = item.order.offset ?? 0;
  const limit = item.order.limit ?? rows.length;
  const fields = [...item.output_dims, ...item.output_metrics];
  rows = requireFixture(sortDqeRows(rows, item.order, fields), '排序结果');
  return {
    code: 'SUCCESS',
    total_count: rows.length,
    data: rows
      .slice(offset, offset + limit)
      .map((row): { [k: string]: unknown } =>
        Object.fromEntries(
          fields.map((field): [string, unknown] => [
            field,
            typeof row[field] === 'number' && item.output_metrics.includes(field)
              ? Number(row[field]) *
                Number(
                  item.filter.dims.find((dimension): boolean => dimension.dim_name === 'loading_demo_round')
                    ?.dim_value_list[0] ?? 1,
                )
              : row[field],
          ]),
        ),
      ),
  };
}

interface DqeGate {
  hold: () => void;
  release: () => void;
}

interface MountedLoadingNodes {
  metricNode: Awaited<ReturnType<Locator['elementHandle']>>;
  chartNode: Awaited<ReturnType<Locator['elementHandle']>>;
  canvasNode: Awaited<ReturnType<Locator['elementHandle']>>;
  headingNode: Awaited<ReturnType<Locator['elementHandle']>>;
  pagerNode: Awaited<ReturnType<Locator['elementHandle']>>;
}

async function installHeldLoadingRoute(page: import('@playwright/test').Page): Promise<DqeGate> {
  let release: () => void = (): void => {};
  let pending: Promise<void> = Promise.resolve();
  const hold = (): void => {
    pending = new Promise<void>((resolve): void => {
      release = resolve;
    });
  };
  hold();
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const request: { dsl_list: DemoItem[] } = route.request().postDataJSON();
    if (request.dsl_list.some(isLoadingItem)) {
      await pending;
    }
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: request.dsl_list.map(simulatedReceipt) },
    });
  });
  return {
    hold,
    release: (): void => release(),
  };
}

async function assertInitialLoadingState(
  page: import('@playwright/test').Page,
  orders: Locator,
  gate: DqeGate,
  testInfo: import('@playwright/test').TestInfo,
): Promise<MountedLoadingNodes> {
  const metric = orders.locator('.metric-card');
  const chart = orders.locator('.bar-chart');
  const table = orders.locator('.table-widget');
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  const tableSkeleton = table.locator('.skeleton-row .skeleton').first();
  await expect
    .poll(
      (): Promise<string> =>
        tableSkeleton.evaluate((node): string => getComputedStyle(node, '::after').animationName),
    )
    .toMatch(/skeleton-sweep/);
  await expect(chart.locator('.echart-frame.loading')).toBeVisible();
  await expect(orders.locator('[aria-busy="true"]')).not.toHaveCount(0);
  await expect(metric).toBeVisible();
  await expect(chart).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '类别', exact: true })).toBeVisible();
  await expect(table.getByText('正在加载…', { exact: true })).toHaveCount(0);
  const metricNode = await metric.elementHandle();
  const chartNode = await chart.elementHandle();
  const canvasNode = await chart.locator('canvas').elementHandle();
  await expect(chart.locator('.echart')).toHaveCSS('filter', 'grayscale(1)');
  await expect(page.locator('.chart-skeleton')).toHaveCount(0);
  const headingNode = await table.locator('thead').elementHandle();
  const pagerNode = await table.locator('.pager').elementHandle();
  await page.screenshot({
    path: testInfo.outputPath('mc-loading-structure-initial.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('mc-loading-structure-initial-narrow.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  gate.release();
  await expect(table).toContainText('合成类别1');
  await expect(orders.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(await metricNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await chartNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await canvasNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  await expect(chart.locator('.echart')).toHaveCSS('filter', 'none');
  expect(await headingNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  return {
    metricNode,
    chartNode,
    canvasNode,
    headingNode,
    pagerNode,
  };
}

async function assertPaginationAndFilterPersistence(
  page: import('@playwright/test').Page,
  orders: Locator,
  nodes: MountedLoadingNodes,
  gate: DqeGate,
): Promise<void> {
  const metric = orders.locator('.metric-card');
  const chart = orders.locator('.bar-chart');
  const table = orders.locator('.table-widget');

  gate.hold();
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table).toHaveAttribute('aria-busy', 'true');
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  await expect(table.locator('tbody')).not.toContainText('合成类别1');
  await expect(table.locator('.loading-spinner')).toHaveCount(0);
  expect(await nodes.pagerNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await nodes.headingNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  gate.release();
  await expect(table).toContainText('合成类别3');

  gate.hold();
  await page
    .getByRole('group', { name: '测试轮次', exact: true })
    .getByRole('button', { name: '第2轮', exact: true })
    .click();
  await expect(table).toHaveAttribute('aria-busy', 'true');
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  await expect(chart.locator('.echart-frame.loading')).toBeVisible();
  const metricValue = metric.locator('.row-value').first();
  await expect(metricValue.locator('.skeleton')).toBeVisible();
  await expect(metric.locator('.loading-spinner')).toHaveCount(0);
  expect(await nodes.chartNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await nodes.headingNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  gate.release();
  await expect(table).toContainText('合成类别1');
  await expect(metricValue).toHaveText('20');
}

interface ExpansionTabContext {
  page: import('@playwright/test').Page;
  lsd: Locator;
  orders: Locator;
  nodes: MountedLoadingNodes;
  gate: DqeGate;
  testInfo: import('@playwright/test').TestInfo;
}

async function assertExpansionAndTabPersistence(context: ExpansionTabContext): Promise<void> {
  const { page, lsd, orders, nodes, gate, testInfo } = context;
  const table = orders.locator('.table-widget');
  gate.hold();
  await table.getByRole('button', { name: '展开子表格', exact: true }).first().click();
  const nested = table.locator('.table-widget');
  await expect(nested.getByRole('columnheader', { name: '子项类别', exact: true })).toBeVisible();
  await expect(nested.locator('.skeleton-row')).toHaveCount(10);
  const nestedHeading = await nested.locator('thead').elementHandle();
  gate.release();
  await expect(nested).toContainText('合成类别1');
  expect(await nestedHeading.evaluate((node): boolean => node.isConnected)).toBe(true);

  gate.hold();
  await lsd.getByRole('tab', { name: '收入', exact: true }).click();
  const revenue = lsd.locator('[data-tab-panel="revenue"]');
  await expect(revenue.locator('.echart-frame')).toBeVisible();
  await expect(revenue.getByRole('columnheader', { name: '类别', exact: true })).toBeVisible();
  const regularHeading = await revenue.locator('thead').elementHandle();
  await expect(revenue.locator('[aria-busy="true"]')).not.toHaveCount(0);
  await expect(revenue.locator('.echart-frame.loading')).toBeVisible();
  await expect(revenue.locator('.skeleton-row')).toHaveCount(10);
  const lineNode = await revenue.locator('.echart').elementHandle();
  gate.release();
  await expect(revenue.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(await lineNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await regularHeading.evaluate((node): boolean => node.isConnected)).toBe(true);
  await lsd.getByRole('tab', { name: '订单', exact: true }).click();
  expect(await nodes.chartNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await nodes.headingNode.evaluate((node): boolean => node.isConnected)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('mc-loading-structure-ready-narrow.png'),
    fullPage: true,
  });
}

test('native components stay mounted through initial loading, filtering, pagination and tab activation', async ({
  page,
}, testInfo): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  const gate = await installHeldLoadingRoute(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/pages/${fixture.id}?section=gallery-intro,lsd-body`);
  const lsd = page.locator('[data-section-id="lsd-body"]');
  const orders = lsd.locator('[data-tab-panel="orders"]');

  const nodes = await assertInitialLoadingState(page, orders, gate, testInfo);
  await assertPaginationAndFilterPersistence(page, orders, nodes, gate);
  await assertExpansionAndTabPersistence({
    page,
    lsd,
    orders,
    nodes,
    gate,
    testInfo,
  });
  expect(errors).toEqual([]);
});

async function collectGalleryComponentCells(
  dashboard: Locator,
  components: readonly import('@metriccanvas/page/internal').Component[],
  chartTypes: ReadonlySet<string>,
): Promise<Array<Awaited<ReturnType<Locator['elementHandle']>>>> {
  const cells = [];
  for (const component of components) {
    let cell: Locator;
    if (component.id.startsWith('gallery-composite-')) {
      const index = component.id.endsWith('metric') ? 0 : 1;
      cell = dashboard.locator('[data-component$="/gallery-composite"] .widget-content').nth(index);
    } else {
      cell = dashboard.locator(`[data-component$="/${component.id}"]`);
    }
    if (component.type === 'metricCard') {
      await expect(cell.locator('.loading-spinner')).toHaveCount(0);
      await expect(cell.locator('.loading-indicator')).toHaveCount(0);
      await expect(cell.locator('.row-value .skeleton').first()).toBeVisible();
    } else if (chartTypes.has(component.type)) {
      await expect(cell.locator('.echart-frame.loading, .gauge-plot.loading')).toBeVisible();
      await expect(cell.locator('.loading-spinner')).toHaveCount(0);
    } else {
      await expect(cell.locator('.loading-spinner')).toHaveCount(0);
      await expect(cell.locator('.skeleton').first()).toBeVisible();
    }
    cells.push(await cell.elementHandle());
  }
  return cells;
}

test('all component families share a replayable loading review without replacing their cells', async ({
  page,
}, testInfo): Promise<void> => {
  const { flattenPageComponents } = await import('../../../../packages/page/src/components/component-walk');
  const chartTypes = new Set(['barChart', 'lineChart', 'pieChart', 'mapChart', 'gauge']);
  const components = flattenPageComponents<import('@metriccanvas/page/internal').Component>(fixture).filter(
    (component): boolean => 'data' in component && component.data?.main === 'lsd-gallery',
  );
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  const gate = await installHeldLoadingRoute(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/loading-components-review');
  const dashboard = page.locator('[data-review-surface="dashboard"]');
  const report = page.locator('[data-review-surface="report"]');
  const cells = await collectGalleryComponentCells(dashboard, components, chartTypes);
  // The gallery uses component-level placeholders through the first load and replay.
  await expect(dashboard.locator('.loading-spinner')).toHaveCount(0);
  await expect(report.locator('.ai-summary .loading-spinner')).toHaveCount(0);
  await expect(report.locator('.ai-summary .text-skeleton')).toBeVisible();
  await expect(page.locator('.loading-spinner, .loading-indicator')).toHaveCount(0);
  await expect(page.getByText(/正在加载|加载中…|加载页面…/)).toHaveCount(0);
  await expect(dashboard.locator('.skeleton-row')).not.toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('mc-loading-gallery-loading-wide.png'),
    fullPage: true,
  });
  gate.release();
  await expect(dashboard.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(report.locator('.ai-summary')).toHaveAttribute('aria-busy', 'false');
  await expect(report.locator('.ai-summary')).toContainText('本地 Mock 分析');
  await expect(dashboard.locator('[data-component$="/gallery-ranking"]')).toContainText('华北团队');
  await expect(dashboard.locator('[data-component$="/gallery-ranking-detail"]')).toContainText(
    '华北团队的本地合成说明',
  );
  await expect(dashboard.locator('[data-component$="/gallery-key-value"]')).toContainText('北京市');
  await expect(dashboard.locator('[data-component$="/gallery-category"]')).toContainText('分类1');
  await expect(dashboard.locator('[data-component$="/gallery-report-header"]')).toContainText('报告页头');
  await expect(dashboard.locator('[data-component$="/gallery-text"]')).toContainText('文本说明');
  await expect(dashboard.locator('[data-component$="/gallery-field-text"]')).toContainText('合成说明');
  for (const cell of cells) {
    expect(await cell.evaluate((node): boolean => node.isConnected)).toBe(true);
  }
  await page.screenshot({
    path: testInfo.outputPath('mc-loading-gallery-ready-wide.png'),
    fullPage: true,
  });
  gate.hold();
  await page.getByRole('button', { name: '重新播放全部加载', exact: true }).click();
  await expect(dashboard.locator('.loading-spinner')).toHaveCount(0);
  await expect(report.locator('.ai-summary .loading-spinner')).toHaveCount(0);
  await expect(report.locator('.ai-summary .text-skeleton')).toBeVisible();
  gate.release();
  await expect(page.locator('.loading-spinner')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  const round = dashboard.getByRole('group', { name: '测试轮次', exact: true });
  await expect(round.getByRole('button', { name: '第1轮', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dashboard.getByRole('button', { name: '按钮：切到第3轮', exact: true }).click();
  await expect(round.getByRole('button', { name: '第3轮', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dashboard.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(dashboard.locator('[data-component$="/gallery-table"]')).toContainText('华北团队');
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('mc-loading-gallery-ready-narrow.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test('every metric card shows the same skeleton on refresh and commits each number once', async ({
  page,
}): Promise<void> => {
  let release: () => void = (): void => {};
  const refreshed = new Promise<void>((resolve): void => {
    release = resolve;
  });
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const request: { dsl_list: DemoItem[] } = route.request().postDataJSON();
    const overseas = request.dsl_list.some(
      (item: DemoItem): boolean =>
        isLoadingItem(item) &&
        item.filter.dims.some((dimension): boolean => dimension.dim_value_list.includes('OVERSEAS')),
    );
    if (overseas) {
      await refreshed;
    }
    const results = request.dsl_list.map((item: DemoItem): DqeReceipt<Record<string, unknown>> => {
      const result = simulatedReceipt(item);
      if (
        isLoadingItem(item) &&
        item.filter.dims.some((dimension): boolean => dimension.dim_value_list.includes('OVERSEAS')) &&
        result.data[0]
      ) {
        // Exercise a small change in the main value, the change value and the completion rate.
        Object.assign(result.data[0], {
          preview_value: 73,
          preview_change: 3.2,
          preview_progress: 73,
        });
      }
      return result;
    });
    await route.fulfill({ json: { retCode: 'CBC.0000', results } });
  });
  await page.goto(`/pages/${fixture.id}?section=metric-loading-variants`);
  const section = page.locator('[data-section-id="metric-loading-variants"]');
  const cards = section.locator('.metric-card');
  const values = cards.locator('.row-value');
  await expect(values).toHaveText(Array(16).fill('72'));
  await section.getByRole('button', { name: '海外', exact: true }).click();
  const numbers = cards.locator('.row-value, .change-value, .progress-ring .number');
  await expect(numbers.locator('.skeleton.shimmer')).toHaveCount(40);
  await expect(numbers).toHaveText(Array(40).fill(''));
  await expect(cards.locator('.unit, .change-unit, .trend-arrow')).toHaveCount(0);

  const observations = await section.evaluateHandle(
    (container): Array<{ observer: MutationObserver; history: string[]; node: Element }> => {
      const fields = container.querySelectorAll('.row-value, .change-value, .progress-ring .number');
      return Array.from(fields, (node): { observer: MutationObserver; history: string[]; node: Element } => {
        const history: string[] = [];
        const observer = new MutationObserver((): number => history.push(node.textContent.replace(/\s+/g, '')));
        observer.observe(node, { childList: true, characterData: true, subtree: true });
        return { observer, history, node };
      });
    },
  );
  release();
  await expect(values).toHaveText(Array(16).fill('73'));
  await expect(cards.locator('.change-value')).toHaveText(Array(16).fill('+3.2%'));
  await expect(cards.locator('.progress-ring .number')).toHaveText(Array(8).fill(/^73\s*%$/));
  const histories = await observations.evaluate(
    (entries): Array<{ history: string[]; final: string }> =>
      entries.map(({ observer, history, node }): { history: string[]; final: string } => {
        observer.disconnect();
        return { history, final: node.textContent.replace(/\s+/g, '') };
      }),
  );
  await observations.dispose();
  expect(histories).toHaveLength(40);
  for (const { history, final } of histories) {
    expect(history).toEqual([final]);
  }
});

test('independent components render before a slower query returns', async ({ page }): Promise<void> => {
  let release: () => void = (): void => {};
  const slow = new Promise<void>((resolve): void => {
    release = resolve;
  });
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const request: { dsl_list: DemoItem[] } = route.request().postDataJSON();
    if (request.dsl_list.some(isLoadingItem)) {
      expect(request.dsl_list).toHaveLength(1);
    }
    if (
      request.dsl_list.some(
        (item: DemoItem): boolean => isLoadingItem(item) && item.output_dims.includes('preview_category'),
      )
    ) {
      await slow;
    }
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: request.dsl_list.map(simulatedReceipt) },
    });
  });
  await page.goto(`/pages/${fixture.id}?section=gallery-intro,lsd-body,gallery-values`);
  const orders = page.locator('[data-section-id="lsd-body"] [data-tab-panel="orders"]');
  await expect(orders.locator('.metric-card .row-value').first()).toHaveText('10');
  await expect(orders.locator('.table-widget')).toContainText('合成类别1');
  const slowCard = page.locator('[data-component$="/gallery-metric"]');
  await expect(slowCard.locator('.row-value .skeleton').first()).toBeVisible();
  await expect(slowCard.locator('.widget-content')).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(slowCard.locator('.row-value .skeleton')).toHaveCount(0);
});

for (const outcome of ['ready', 'empty', 'error'] as const) {
  test(`metric values load in place across every variant, then settle to ${outcome}`, async ({
    page,
  }): Promise<void> => {
    let release: () => void = (): void => {};
    const pending = new Promise<void>((resolve): void => {
      release = resolve;
    });
    await page.route('**/dsl/execute', async (route): Promise<void> => {
      const request: { dsl_list: DemoItem[] } = route.request().postDataJSON();
      if (request.dsl_list.some(isLoadingItem)) {
        await pending;
      }
      const results = request.dsl_list.map(
        (item: DemoItem): DqeReceipt<Record<string, unknown>> =>
          !isLoadingItem(item) || outcome === 'empty'
            ? { code: 'SUCCESS', total_count: 0, data: [] }
            : simulatedReceipt(item),
      );
      await route.fulfill(
        outcome === 'error' && request.dsl_list.some(isLoadingItem)
          ? { status: 500, body: 'Synthetic query failure' }
          : { json: { retCode: 'CBC.0000', results } },
      );
    });
    const reducedMotion = outcome === 'empty';
    await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
    await page.goto(`/pages/${fixture.id}?section=metric-loading-variants`);
    const section = page.locator('[data-section-id="metric-loading-variants"]');
    const cards = section.locator('.metric-card');
    await expect(cards).toHaveCount(8);
    for (const card of await cards.all()) {
      await expect(card.locator('.loading-spinner')).toHaveCount(0);
      await expect(card.locator('.progress-ring .number .skeleton')).toBeVisible();
      await expect(card.locator('.row-value .skeleton')).toHaveCount(2);
      await expect(card.locator('.change-value .skeleton')).toHaveCount(2);
      const skeleton = card.locator('.row-value .skeleton').first();
      const animation = reducedMotion ? /^none$/ : /skeleton-sweep/;
      await expect
        .poll(
          (): Promise<string> =>
            skeleton.evaluate((node): string => getComputedStyle(node, '::after').animationName),
        )
        .toMatch(animation);
      await expect(card.locator('.trend-arrow, .unit, .change-unit')).toHaveCount(0);
    }
    await expect(section.locator('.loading-indicator')).toHaveCount(0);
    await page.screenshot({ path: `/tmp/mc-metric-loading/${outcome}-wide.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(
        (): Promise<boolean> => page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await page.screenshot({ path: `/tmp/mc-metric-loading/${outcome}-narrow.png`, fullPage: true });
    release();
    await expect(section.locator('.loading-spinner')).toHaveCount(0);
    await expect(section.locator('[aria-busy="true"]')).toHaveCount(0);
    for (const card of await cards.all()) {
      if (outcome === 'ready') {
        await expect(card.locator('.row-value').first()).toContainText('72');
        await expect(card.locator('.unit')).toHaveCount(2);
      } else {
        await expect(card.locator('.row-value').first()).toHaveText('—');
        await expect(card.locator('.trend-arrow, .unit, .change-unit')).toHaveCount(0);
      }
    }
  });
}

test('query sorting replaces only the table body with ten skeleton rows', async ({ page }): Promise<void> => {
  let pending = Promise.resolve();
  let release: () => void = (): void => {};
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const request: { dsl_list: DemoItem[] } = route.request().postDataJSON();
    if (request.dsl_list.some(isLoadingItem)) {
      await pending;
    }
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: request.dsl_list.map(simulatedReceipt) },
    });
  });
  await page.goto(`/pages/${fixture.id}?section=gallery-intro,lsd-body`);
  const table = page.locator('[data-section-id="lsd-body"] [data-tab-panel="orders"] .table-widget');
  await expect(table).toContainText('合成类别1');
  const heading = await table.locator('thead').elementHandle();
  const pager = await table.locator('.pager').elementHandle();
  const sort = table.getByRole('columnheader', { name: /订单量/ }).locator('.sort-toggle');
  pending = new Promise<void>((resolve): void => {
    release = resolve;
  });
  await sort.click();
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  await expect(table.locator('tbody')).not.toContainText('合成类别1');
  await expect(table.locator('.loading-spinner')).toHaveCount(0);
  expect(await heading.evaluate((node): boolean => node.isConnected)).toBe(true);
  expect(await pager.evaluate((node): boolean => node.isConnected)).toBe(true);
  release();
  await expect(table.locator('.skeleton-row')).toHaveCount(0);
  await expect(table).toContainText('合成类别1');
  pending = new Promise<void>((resolve): void => {
    release = resolve;
  });
  await sort.click();
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  release();
  await expect(table).toContainText('合成类别4');
  await expect(table.locator('.skeleton-row')).toHaveCount(0);
});

for (const outcome of ['empty', 'error'] as const) {
  test(`chart and table skeletons end when the query settles to ${outcome}`, async ({ page }): Promise<void> => {
    let release: () => void = (): void => {};
    const pending = new Promise<void>((resolve): void => {
      release = resolve;
    });
    await page.route('**/dsl/execute', async (route): Promise<void> => {
      const request: { dsl_list: DemoItem[] } = route.request().postDataJSON();
      if (request.dsl_list.some(isLoadingItem)) {
        await pending;
      }
      await route.fulfill(
        outcome === 'error' && request.dsl_list.some(isLoadingItem)
          ? { status: 500, body: 'Synthetic failure' }
          : {
              json: {
                retCode: 'CBC.0000',
                results: request.dsl_list.map(
                  (): DqeReceipt<never> => ({
                    code: 'SUCCESS',
                    data: [],
                    total_count: 0,
                  }),
                ),
              },
            },
      );
    });
    await page.goto(`/pages/${fixture.id}?section=gallery-intro,lsd-body`);
    const orders = page.locator('[data-section-id="lsd-body"] [data-tab-panel="orders"]');
    await expect(orders.locator('.skeleton-row')).toHaveCount(10);
    await expect(orders.locator('.echart-frame.loading')).toBeVisible();
    release();
    await expect(orders.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(orders.locator('.skeleton, .echart-frame.loading')).toHaveCount(0);
    await expect(orders.locator('.table-widget')).toContainText('暂无数据');
    await expect(orders.getByText('正在加载…', { exact: true })).toHaveCount(0);
  });
}
