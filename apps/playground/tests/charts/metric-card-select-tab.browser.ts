import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { requireFixture } from '../fixture-values';

const requireTs = createRequire(import.meta.url);
requireTs('tsx/cjs');
const { executeLoadingStructure } = requireTs(
  '../../../../tools/dqe-sim/src/loading-structure.ts',
) as typeof import('../../../../tools/dqe-sim/src/loading-structure');

interface DetailQuery {
  schema_id?: string;
  output_metrics?: string[];
  filter?: { dims?: Array<{ dim_name: string; dim_value_list?: string[] }> };
  order?: { limit?: number };
}

async function captureDetailRequests(page: Page): Promise<string[][]> {
  const regions: string[][] = [];
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const { dsl_list: items }: { dsl_list: DetailQuery[] } = route.request().postDataJSON();
    for (const item of items) {
      if (
        item.schema_id !== 'MC_LOADING_STRUCTURE_DEMO' ||
        !item.output_metrics?.includes('chart_demo_orders')
      ) {
        continue;
      }
      if (
        item.filter?.dims?.some((dim): boolean => dim.dim_name === 'loading_demo_round') === true ||
        item.order?.limit !== undefined
      ) {
        continue;
      }
      const region = item.filter?.dims?.find(
        (dim): boolean => dim.dim_name === 'chart_demo_region',
      );
      if (region !== undefined && !region.dim_value_list?.includes('UNRELATED')) {
        regions.push(requireFixture(region.dim_value_list, '区域筛选值'));
      }
    }
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: items.map(executeLoadingStructure) },
    });
  });
  return regions;
}

test('metric value activates the same page’s Tab with the currently applied filter', async ({
  page,
}): Promise<void> => {
  const regions = await captureDetailRequests(page);
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto(
    '/pages/layout-cards-tabs-and-i18n?section=orders&demo-context=订单监控&tmc-orders-region=UNRELATED#orders',
  );
  const orders = page.locator('[data-section-id="orders"]');
  const summary = orders.getByRole('tab', { name: '订单概览' });
  const details = orders.getByRole('tab', { name: '超期明细' });
  const overview = orders.locator('[data-tab-panel="overview"]');
  const overdue = orders.locator('[data-tab-panel="overdue"]');
  await expect(summary).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  await expect(overdue).toHaveCount(0);
  const initialPanel = await overview.elementHandle();
  const initialHistoryLength = await page.evaluate((): number => history.length);
  const filter = orders.getByRole('button', { name: '海外', exact: true });
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/mcst-orders-region=OVERSEAS/);
  expect(regions).toEqual([]);

  await orders.getByText('超期单数', { exact: true }).click();
  await expect(summary).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  const metric = orders.getByRole('button', { name: '超期单数 12' });
  await expect(metric).not.toHaveAttribute('href');
  await metric.click();
  await expect(details).toHaveAttribute('aria-selected', 'true');
  await expect(overdue.getByRole('row').nth(1)).toContainText('20');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(orders.getByRole('heading', { name: '订单监控' })).toBeVisible();
  const search = new URL(page.url()).searchParams;
  expect(search.get('tab.order-detail-tabs')).toBe('overdue');
  expect(search.get('mcst-orders-region')).toBe('OVERSEAS');
  expect(search.get('demo-context')).toBe('订单监控');

  await metric.click();
  await expect(details).toHaveAttribute('aria-selected', 'true');
  await orders.getByRole('button', { name: '历史详情入口 12' }).click();
  await expect(page.getByRole('dialog', { name: '历史详情' })).toBeVisible();
  await expect(details).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await orders.getByRole('button', { name: '零值指标 0' }).press('Enter');
  await expect(summary).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  expect(await initialPanel.evaluate((node): boolean => node.isConnected)).toBe(true);
  await metric.click();
  await expect(details).toHaveAttribute('aria-selected', 'true');
  await expect(overdue.getByRole('row').nth(1)).toContainText('20');
  await expect(orders.getByRole('button', { name: /缺失指标/ })).toHaveCount(0);
  expect(await page.evaluate((): number => history.length)).toBe(initialHistoryLength);
  expect(regions).toEqual([['OVERSEAS']]);
  expect(errors).toEqual([]);
});

test('metric value switches Tab in the JSON preview without an address adapter', async ({
  page,
}): Promise<void> => {
  const regions = await captureDetailRequests(page);
  const document = readFileSync(
    new URL(
      '../../../../packages/page/fixtures/contract-valid/metric-card-select-tab.json',
      import.meta.url,
    ),
    'utf8',
  );
  await page.goto('/preview');
  await page.getByRole('textbox', { name: 'Page JSON 编辑器' }).fill(document);
  await expect(page.getByRole('tab', { name: '订单概览' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const before = page.url();
  await page.getByRole('button', { name: '超期单数 12' }).press('Space');
  await expect(page.getByRole('tab', { name: '超期明细' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('[data-tab-panel="overdue"]').getByRole('row').nth(1)).toContainText(
    '10',
  );
  await page.getByRole('button', { name: '零值指标 0' }).press('Space');
  await expect(page.getByRole('tab', { name: '订单概览' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(page.url()).toBe(before);
  expect(regions).toEqual([['CN']]);
});

test('the metric anchor and click use the same eligible navigation', async ({
  page,
  context,
}): Promise<void> => {
  await page.goto('/pages/layout-cards-tabs-and-i18n?section=orders#orders');
  const orders = page.locator('[data-section-id="orders"]');
  const link = orders.getByRole('link', { name: '区域超期单数 12' });
  await expect(link).toHaveAttribute('href', '/pages/navigation-target-capabilities?project=P001');

  await orders.getByRole('button', { name: '其他区域', exact: true }).click();
  const unavailable = orders.getByRole('button', { name: '区域超期单数 12' });
  await expect(unavailable).not.toHaveAttribute('href');
  const source = page.url();
  await unavailable.press('Enter');
  await expect(page).toHaveURL(source);

  await orders.getByRole('button', { name: '海外', exact: true }).click();
  const target = '/pages/navigation-target-capabilities?project-id=ORDERS';
  await expect(link).toHaveAttribute('href', target);
  const opened = context.waitForEvent('page');
  await link.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  const newTab = await opened;
  // @test-governance-allow-assertion-change: navigation-target-capabilities initializes header default query params on mount
  await expect(newTab).toHaveURL(
    /\/pages\/navigation-target-capabilities\?project-id=ORDERS(?:&|$)/,
  );
  await newTab.close();
  await link.click();
  // @test-governance-allow-assertion-change: navigation-target-capabilities initializes header default query params on mount
  await expect(page).toHaveURL(/\/pages\/navigation-target-capabilities\?project-id=ORDERS(?:&|$)/);
});

test('the IOC page routes the configured metric values and keeps the applied header filters', async ({
  page,
}): Promise<void> => {
  const url = new URLSearchParams({
    section: 'page-header-section,kpi-section,detail-section',
    'roee-period': 'month:2026-11',
    'customer-category': '卓越NA',
  });
  await page.goto(`/pages/layout-cards-tabs-and-i18n?${url}#kpi-section`);
  const people = page.getByRole('button', { name: /商务代表处SDT平均决策人数/ });
  await expect(people.locator('.row-value')).toHaveCSS('text-decoration-line', 'underline');
  await expect(people.locator('.unit')).toHaveText('人');
  await expect(people.locator('.unit')).toHaveCSS('text-decoration-line', 'none', {
    timeout: 2000,
  });
  const closureRate = page
    .getByRole('button', { name: /合同决策代表处闭环率/ })
    .locator('.row-value');
  await expect(closureRate).toHaveText(/\d%$/);
  await expect(closureRate).toHaveCSS('text-decoration-line', 'underline');
  const routes = [
    [/合同决策代表处闭环率/, '合同决策闭环率明细'],
    [/商务代表处SDT平均决策时长/, '商务审批明细'],
    [/商务决策代表处闭环率/, '商务决策闭环率明细'],
    [/商务代表处SDT平均决策人数/, '商务审批明细'],
  ] as const;
  for (const [name, label] of routes) {
    await page.getByRole('button', { name }).click();
    await expect(page.getByRole('tab', { name: label, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page
        .getByRole('tabpanel')
        .getByText(/合成项目/)
        .first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: '移除客户分类：卓越NA' })).toBeVisible();
    await expect(page.locator('[data-filter-id="roee-period"]').getByRole('combobox')).toHaveValue(
      '2026-11',
    );
  }
});

test('initialTabUrlParam restores URL selection on reload while manual tab switches keep URL intact', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/report-filters-and-queries?section=tabs&sales-tab=detail&support-tab=closed#tabs',
  );
  const containers = page.locator('[data-section-id="tabs"] .tab-container');
  await expect(containers).toHaveCount(2);
  await expect(
    containers.nth(0).getByRole('tab', { name: '销售明细', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    containers.nth(1).getByRole('tab', { name: '已关闭工单', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await containers.nth(0).getByRole('tab', { name: '销售概览', exact: true }).click();
  await expect(
    containers.nth(0).getByRole('tab', { name: '销售概览', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    containers.nth(1).getByRole('tab', { name: '已关闭工单', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  const urlAfterSwitch = new URL(page.url());
  expect(urlAfterSwitch.searchParams.get('sales-tab')).toBe('detail');
  expect(urlAfterSwitch.searchParams.get('support-tab')).toBe('closed');
  await page.reload();
  await expect(
    containers.nth(0).getByRole('tab', { name: '销售明细', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
});
