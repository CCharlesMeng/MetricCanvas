import { expect, test, type JSHandle, type Locator, type Page, type Route } from '@playwright/test';
import {
  discountMetric,
  finalizationName,
  finalizationProgressiveTable,
  monthTitle,
} from '../fixtures/finalization-progressive-table';

const endpoint = '/finalization-progressive-dqe';
const regionName = '示例地区';
const selectedMonth = '2026-10';

interface QueryItem {
  output_dims: string[];
  output_metrics: string[];
  filter?: {
    time?: { period?: string; start?: string; end?: string };
    dims?: Array<{ dim_name: string; dim_value_list: string[] }>;
  };
}

interface QueryCalls {
  finalizations: number;
  business: QueryItem[];
}

interface TableWatch {
  changes: string[];
  observer: MutationObserver;
}

function gate(): { pending: Promise<void>; release: () => void } {
  let release!: () => void;
  const pending = new Promise<void>((resolve): void => {
    release = resolve;
  });
  return { pending, release };
}

function fulfillRow(route: Route, row: Record<string, string | number | undefined>): Promise<void> {
  return route.fulfill({
    json: {
      retCode: 'CBC.0000',
      results: [{ code: 'SUCCESS', total_count: 1, data: [row] }],
    },
  });
}

async function routeQueries(
  page: Page,
): Promise<{
  calls: QueryCalls;
  finalization: ReturnType<typeof gate>;
  discount: ReturnType<typeof gate>;
}> {
  const finalization = gate();
  const discount = gate();
  const calls: QueryCalls = {
    finalizations: 0,
    business: [],
  };
  await page.route(`**${endpoint}`, async (route): Promise<void> => {
    const { dsl_list: items } = route.request().postDataJSON() as { dsl_list: QueryItem[] };
    expect(items).toHaveLength(1);
    const [item] = items;
    await fulfillRow(route, await reply(item));
  });
  return { calls, finalization, discount };

  async function reply(
    item: QueryItem,
  ): Promise<
    | { 名称: string; 截止日期: string }
    | { 区域: string; 折扣变化: number }
    | { 区域: string; 金额: number }
  > {
    if (item.output_dims.includes('名称')) {
      calls.finalizations++;
      await finalization.pending;
      return { 名称: finalizationName, 截止日期: '2026-10-15' };
    }
    calls.business.push(item);
    if (item.output_metrics.includes(discountMetric)) {
      await discount.pending;
      return { 区域: regionName, [discountMetric]: 2.37 };
    }
    return { 区域: regionName, 金额: 42 };
  }
}

async function mountTable(page: Page, id: string): Promise<void> {
  await page.goto(`/examples/inline.html?visit=${id}`);
  await page.waitForFunction((): boolean => Boolean(window.runtime));
  await page.evaluate(
    async ({ json, dqeEndpoint, month }): Promise<void> => {
      const modulePath = '/dist/metriccanvas-runtime.es.js';
      const api: typeof import('../../src') = await import(modulePath);
      window.runtime.destroy();
      window.runtime = api.mount('#dashboard', {
        document: JSON.parse(json),
        initialSearch: `mtime=month:${month}`,
        dataGateway: api.createDqeGateway({
          endpoint: dqeEndpoint,
          headers: { 'X-Auth-Token': 'test', 'X-Operator-Id': 'test', 'X-Workspace-Id': 'test' },
          finalizationSource: {
            nameField: '名称',
            dateField: '截止日期',
            body: {
              dsl_list: [
                {
                  output_dims: ['名称', '截止日期'],
                  output_metrics: [],
                  filter: { dims: [], metrics: [] },
                },
              ],
            },
          },
        }),
      });
    },
    { json: JSON.stringify({ ...finalizationProgressiveTable, id }), dqeEndpoint: endpoint, month: selectedMonth },
  );
}

async function watchDisplayedRow(row: Locator): Promise<JSHandle<TableWatch>> {
  return row.evaluateHandle((element: HTMLTableRowElement): TableWatch => {
    const table = element.closest('table');
    if (!table) {
      throw new Error('Missing table in finalization-progressive-table fixture');
    }
    const heading = table.tHead;
    const cells = [...element.cells];
    const changes: string[] = [];
    const observer = new MutationObserver((): void => {
      if (table.querySelector('.skeleton-row')) {
        changes.push('whole-table skeleton');
      }
      if (!element.isConnected || table.tHead !== heading) {
        changes.push('table content detached');
      }
      if (cells.some((cell, index): boolean => element.cells[index] !== cell)) {
        changes.push('cell replaced');
      }
    });
    const widget = table.closest('.table-widget');
    if (!widget) {
      throw new Error('Missing widget around the tabular result');
    }
    observer.observe(widget, { childList: true, subtree: true });
    return { changes, observer };
  });
}

test('finalization gates queries while discounts preserve displayed rows and a new page reuses the daily lookup', async ({
  page,
}): Promise<void> => {
  await page.clock.setFixedTime(new Date('2026-10-25T12:00:00Z'));
  const queries = await routeQueries(page);
  await mountTable(page, finalizationProgressiveTable.id);
  const table = page.getByRole('table');
  const monthHeading = table.getByRole('columnheader', { name: monthTitle, exact: true });
  const row = table
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: regionName, exact: true }) });
  const discountCell = row.getByRole('cell').last();

  await expect.poll((): number => queries.calls.finalizations).toBe(1);
  await expect(monthHeading).toBeVisible();
  expect(queries.calls.business).toEqual([]);
  queries.finalization.release();

  await expect(row.getByRole('cell', { name: '42', exact: true })).toBeVisible();
  await expect
    .poll(
      (): number =>
        queries.calls.business.filter((item): boolean => item.output_metrics.includes(discountMetric))
          .length,
    )
    .toBeGreaterThan(0);
  for (const item of queries.calls.business) {
    expect(item.filter?.time).toMatchObject({
      period: 'month',
      start: selectedMonth,
      end: selectedMonth,
    });
  }
  await expect(discountCell.locator('.skeleton')).toBeVisible();
  const rendered = await watchDisplayedRow(row);

  queries.discount.release();
  await expect(discountCell).toContainText('2.37');
  await expect(page.locator('.table-widget')).toHaveAttribute('aria-busy', 'false');
  expect(
    await rendered.evaluate(({ changes, observer }): string[] => {
      observer.disconnect();
      return changes;
    }),
  ).toEqual([]);

  // A real navigation destroys the JS session and constructs a fresh DQE gateway.
  await mountTable(page, 'finalization-progressive-next');
  await expect(discountCell).toContainText('2.37');
  expect(queries.calls.finalizations).toBe(1);

  await page.clock.setFixedTime(new Date('2026-10-26T12:00:00Z'));
  await mountTable(page, 'finalization-progressive-next-day');
  await expect(discountCell).toContainText('2.37');
  expect(queries.calls.finalizations).toBe(2);
});

test('a filtered total starts loading with the details and can finish before them', async ({
  page,
}): Promise<void> => {
  const queries = await routeQueries(page);
  const detail = gate();
  const summary = gate();
  let summaryRequested = false;
  await page.route(`**${endpoint}`, async (route): Promise<void> => {
    const {
      dsl_list: [item],
    } = route.request().postDataJSON() as { dsl_list: QueryItem[] };
    const customer = item.filter?.dims?.find((dim): boolean => dim.dim_name === '客户级别');
    if (!customer?.dim_value_list.includes('核心NA')) {
      return route.fallback();
    }
    if (item.output_dims.length === 0) {
      summaryRequested = true;
      await summary.pending;
      return fulfillRow(route, { [discountMetric]: 4.81 });
    }
    await detail.pending;
    return fulfillRow(route, { 区域: regionName, 金额: 84, [discountMetric]: 4.81 });
  });
  queries.finalization.release();
  queries.discount.release();

  await mountTable(page, finalizationProgressiveTable.id);
  const table = page.getByRole('table');
  const total = table.locator('[data-pinned-top]');
  const totalDiscount = total.getByRole('cell').last();
  const bodyLoading = table.locator('.skeleton-row').first();
  await expect(totalDiscount).toHaveText('2.37');
  await expect(bodyLoading).toHaveCount(0);
  await page.getByRole('button', { name: '客户分类', exact: true }).press('ArrowDown');
  await page.getByRole('option', { name: '核心NA', exact: true }).click();

  try {
    await expect.poll((): boolean => summaryRequested).toBe(true);
    await expect(bodyLoading).toBeVisible();
    await expect(total.getByRole('cell', { name: '合计', exact: true })).toBeVisible();
    await expect(totalDiscount.locator('.skeleton')).toBeVisible();

    summary.release();
    await expect(totalDiscount).toHaveText('4.81');
    await expect(bodyLoading).toBeVisible();
  } finally {
    summary.release();
    detail.release();
  }
  await expect(table.getByRole('cell', { name: '84', exact: true })).toBeVisible();
  await expect(totalDiscount).toHaveText('4.81');
});
