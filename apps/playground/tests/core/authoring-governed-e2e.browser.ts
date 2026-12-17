/**
 * Layer 3 E2E Acceptance: feeds governed L1 golden pages and deterministic
 * `table.scaffold` output into the real Playground `/preview` rendering engine
 * + Mock DQE HTTP route, verifying rendering and live interactions in headless Chromium.
 */
import { expect, type Page, test } from '@playwright/test';
import { type DqeReceipt, type FixtureRow, requireFixture } from '../fixture-values';
import { scaffoldTablePage } from '../../../../metriccanvas-authoring/core/page/table-scaffold';
import metricCardPanoramaPage from '../../../../pages/capabilities/metric-card/metric-card-panorama.json' with {
  type: 'json',
};
import detailTablePage from '../../../../tools/authoring-governance/dashboard/examples/golden-dashboard-detail-table.json' with {
  type: 'json',
};
import lineGaugeKvPage from '../../../../tools/authoring-governance/dashboard/examples/golden-dashboard-line-gauge-kv.json' with {
  type: 'json',
};
import mapRankingPage from '../../../../tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json' with {
  type: 'json',
};
import reportOverviewPage from '../../../../tools/authoring-governance/report/examples/golden-report-business-overview.json' with {
  type: 'json',
};

interface DslItem {
  output_fields?: string[];
  output_dims?: string[];
  output_metrics?: string[];
  filter?: {
    fields?: Array<{
      field_name?: string;
      value_list?: string[];
      operator?: string;
      value?: string;
    }>;
    dims?: Array<{ dim_name?: string; dim_value_list?: string[] }>;
  };
  order?: {
    order_by_field?: string;
    type?: string;
    sort?: string;
    limit?: number;
    offset?: number;
  };
}

const SYNTHETIC_ITEMS = Array.from(
  { length: 12 },
  (_, idx): { 业务ID: string; 编号: string; 状态: string; 责任人: string } => ({
    业务ID: `BK-${String(idx + 1).padStart(2, '0')}`,
    编号: `ITEM-${String(idx + 1).padStart(2, '0')}`,
    状态: idx % 2 === 0 ? '进行中' : '已完成',
    责任人: `责任人-${idx + 1}`,
  }),
);

async function loadInPreview(page: Page, document: unknown): Promise<void> {
  await page.goto('/preview', { waitUntil: 'domcontentloaded' });
  const editor = page.getByRole('textbox', { name: 'Page JSON 编辑器' });
  await expect(editor).toBeVisible();
  await editor.fill(JSON.stringify(document));
}

function filterSyntheticRows(query: DslItem): typeof SYNTHETIC_ITEMS {
  const filters = query.filter?.fields ?? [];
  return SYNTHETIC_ITEMS.filter((row): boolean => {
    for (const cond of filters) {
      const name = cond.field_name;
      if (!name || !(name in row)) {
        continue;
      }
      const cell = String(row[name as keyof typeof row]);
      if (cond.operator === 'contains' && typeof cond.value === 'string') {
        if (!cell.includes(cond.value)) {
          return false;
        }
        continue;
      }
      if (
        Array.isArray(cond.value_list) &&
        cond.value_list.length > 0 &&
        !cond.value_list.includes(cell)
      ) {
        return false;
      }
    }
    return true;
  });
}

function projectSyntheticQuery(query: DslItem): {
  code: string;
  total_count: number;
  data: Record<string, unknown>[];
} {
  const matched = filterSyntheticRows(query);
  const sortField = query.order?.order_by_field;
  const rawDir = (query.order?.type ?? query.order?.sort ?? 'desc').toLowerCase();
  const sortDir = rawDir === 'asc' ? 1 : -1;
  const sorted = [...matched].sort((a, b): number => {
    if (!sortField || !(sortField in a)) {
      return 0;
    }
    const left = String(a[sortField as keyof typeof a]);
    const right = String(b[sortField as keyof typeof b]);
    return left.localeCompare(right) * sortDir;
  });
  const offset = query.order?.offset ?? 0;
  const limit = query.order?.limit ?? sorted.length;
  const sliced = sorted.slice(offset, offset + limit);
  const fields = query.output_fields ?? ['业务ID', '编号', '状态', '责任人'];
  return {
    code: 'SUCCESS',
    total_count: sorted.length,
    data: sliced.map((row): { [k: string]: string } =>
      Object.fromEntries(
        fields.map((f): [string, string] => [f, row[f as keyof typeof row] ?? null]),
      ),
    ),
  };
}

test('renders governed L1 map+ranking, line+gauge+kv, and report overview without page errors', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (err): number => errors.push(err.message));

  const dqeDimsSeen: string[][] = [];
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const body = route.request().postDataJSON() as { dsl_list: DslItem[] };
    for (const item of body.dsl_list) {
      const biz = item.filter?.dims?.find((d): boolean => d.dim_name === 'biz_domain');
      if (biz?.dim_value_list) {
        dqeDimsSeen.push(biz.dim_value_list);
      }
    }
    await route.fulfill({
      json: {
        retCode: 'CBC.0000',
        results: body.dsl_list.map((item): DqeReceipt => {
          if (item.output_metrics?.includes('框架执行率')) {
            return {
              code: 'SUCCESS',
              total_count: 1,
              data: [
                {
                  框架执行率: 88.5,
                  '已闭环任务数(投标-商务-合同)': 3620,
                  超期任务数: 190,
                  商审SDT平均决策时长: 1.8,
                  履约诊断综述: '销售合同决策代表处闭环率连续爬升至 96.8%。',
                },
              ],
            };
          }
          if (item.output_metrics?.includes('完成申请的销售合同数量')) {
            return {
              code: 'SUCCESS',
              total_count: 2,
              data: [
                {
                  '账期(month)': '2026-08',
                  完成申请的销售合同数量: 1280,
                  销售合同决策代表处闭环率: 95.1,
                },
                {
                  '账期(month)': '2026-09',
                  完成申请的销售合同数量: 1410,
                  销售合同决策代表处闭环率: 96.8,
                },
              ],
            };
          }
          if (item.output_metrics?.includes('完成申请合同数')) {
            return {
              code: 'SUCCESS',
              total_count: 2,
              data: [
                { 月份: '2026-08', 区域: '华东', 完成申请合同数: 620 },
                { 月份: '2026-09', 区域: '华东', 完成申请合同数: 710 },
              ],
            };
          }
          return {
            code: 'SUCCESS',
            total_count: 2,
            data: [
              {
                province_name: '北京市',
                signed_revenue: 92000000,
                yoy_growth: 18.2,
                region_tier: '头部',
                biz_comment: '云服务增量显著',
              },
              {
                province_name: '上海市',
                signed_revenue: 68000000,
                yoy_growth: 9.5,
                region_tier: '头部',
                biz_comment: '核心客户稳定续费',
              },
            ],
          };
        }),
      },
    });
  });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await loadInPreview(page, mapRankingPage);
  await expect(
    page.locator(
      '[data-component="map-and-ranking-section/china-revenue-map"] [_echarts_instance_]',
    ),
  ).toBeVisible();
  await expect(
    page.locator('[data-component="map-and-ranking-section/province-ranking"]'),
  ).toContainText('北京市');
  await page.getByRole('button', { name: '云服务', exact: true }).click();
  await expect
    .poll((): boolean => dqeDimsSeen.some((vals): boolean => vals.includes('cloud')))
    .toBe(true);

  await loadInPreview(page, lineGaugeKvPage);
  await expect(
    page.locator('[data-component="main/delivery-line"] [_echarts_instance_]'),
  ).toBeVisible();
  await expect(page.locator('[data-component="main/completion-gauge"]')).toContainText('88.5');
  await expect(page.locator('[data-component="main/delivery-kv"]')).toContainText('准时交付单');

  await loadInPreview(page, reportOverviewPage);
  await expect(page.locator('[data-component="report-summary/overview-summary"]')).toContainText(
    '累计收入实现 1.25 亿元',
  );
  await expect(page.locator('[data-component="overview/kpi-revenue"]')).toContainText('+14.2%');
  await expect(page.locator('[data-component="overview/kpi-margin"]')).toContainText('34.8%');
  await expect(
    page.locator('[data-component="trend-and-share/growth-line"] [_echarts_instance_]'),
  ).toBeVisible();
  await expect(page.locator('[data-component="trend-and-share/region-table"]')).toContainText(
    '华东',
  );
  await expect(page.locator('[data-component="trend-and-share/closing-note"]')).toContainText(
    '统计口径',
  );

  await loadInPreview(page, metricCardPanoramaPage);
  await expect(page.locator('[data-component="core-primary-detail/kpi-revenue"]')).toContainText(
    '1.25',
  );
  await expect(page.locator('[data-component="equation-before/eq-total"]')).toContainText(
    '总签约收入',
  );
  await expect(
    page.locator('[data-component="strip-context-and-actions/strip-approval"]'),
  ).toContainText('近60天');
  await expect(page.locator('[data-component="progress-variants/progress-primary"]')).toContainText(
    '112.5',
  );
  expect(errors).toEqual([]);
});

test('verifies detail table conditional column + search and scaffolded pagedJoin backend paging & sorting', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (err): number => errors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 1000 });
  await loadInPreview(page, detailTablePage);
  const detailTable = page.locator('.runtime-view .table-widget');
  await expect(detailTable.locator('th[data-column-field="change"]')).toBeVisible();
  await page.getByRole('checkbox', { name: '显示环比变化列' }).uncheck();
  await expect(detailTable.locator('th[data-column-field="change"]')).toHaveCount(0);

  const scaffolded = scaffoldTablePage({
    kind: 'multi-metric-paged-join',
    pageId: 'e2e-paged-join',
    title: 'E2E 多指标联查表',
    pageSize: 5,
  });
  const capturedRequests: DslItem[] = [];
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const body = route.request().postDataJSON() as { dsl_list: DslItem[] };
    capturedRequests.push(...body.dsl_list);
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: body.dsl_list.map(projectSyntheticQuery) },
    });
  });

  await loadInPreview(page, scaffolded);
  const joinTable = page.locator('.runtime-view .table-widget');
  await expect(joinTable).toContainText('总条数： 12');
  await expect(joinTable.locator('tbody tr')).toHaveCount(5);
  await expect(joinTable).toContainText('责任人-12');

  await joinTable.getByRole('button', { name: '下一页', exact: true }).click();
  await expect
    .poll((): boolean =>
      capturedRequests.some((q): boolean => q.order?.offset === 5 && q.order?.limit === 5),
    )
    .toBe(true);
  await expect(joinTable).toContainText('ITEM-07');

  await joinTable.locator('th[data-column-field="item-code"] button').first().click();
  await expect
    .poll((): boolean =>
      capturedRequests.some(
        (q): boolean => (q.order?.type ?? q.order?.sort)?.toLowerCase() === 'asc',
      ),
    )
    .toBe(true);

  const searchInput = joinTable.locator('input[type="search"], input[placeholder*="搜索"]').first();
  await searchInput.fill('ITEM-01');
  await searchInput.press('Enter');
  await expect(joinTable).toContainText('ITEM-01');
  expect(errors).toEqual([]);
});

import opportunitySeed from '../../../../pages/business/dashboard/ioc/opportunity/ioc-opportunity-list.json' with {
  type: 'json',
};
import { opportunityPage } from '../../../../tools/authoring-governance/relay-eval/controls.mjs';
import { queryRows } from '../../../../tools/authoring-governance/relay-eval/opportunity';

type OpportunityQuery = DslItem & {
  filter?: {
    metrics?: Array<{ metric_name: string; metric_value_list: number[]; operator: string }>;
  };
};
function respondToOpportunity(query: OpportunityQuery): DqeReceipt {
  const region = query.filter?.dims?.find((d): boolean => d.dim_name === 'region_dept_name')
    ?.dim_value_list?.[0];
  const minimum = query.filter?.metrics?.find(
    (d): boolean => d.metric_name === 'bidding_amount' && d.operator === '>=',
  )?.metric_value_list[0];
  const descending = query.order?.order_by_field === 'winodds' && query.order.type === 'desc';
  const rows = queryRows({ region, minimum, descending });
  if (query.order?.order_by_field === 'winodds' && query.order.type === 'asc') {
    rows.sort((a, b): number => a[3] - b[3] || a[0].localeCompare(b[0]));
  }
  const offset = query.order?.offset ?? 0;
  return {
    code: 'SUCCESS',
    total_count: rows.length,
    data: rows.slice(offset, offset + (query.order?.limit ?? 5)).map(
      ([id, area, amount, odds]): FixtureRow => ({
        ...opportunitySeed.dataSources['opportunity-list'].source.initial.rows[0],
        opportunity_code: `KEY-${id}`,
        opportunity_name: `Name-${id}`,
        region_dept_name: area,
        bidding_amount: amount,
        winodds: odds / 100,
        page_title: id,
      }),
    ),
  };
}

test('IOC-04 keeps the area and server sort when undoing a lower bound', async ({
  page,
}, testInfo): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (e): number => errors.push(e.message));
  const queries: OpportunityQuery[] = [];
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const { dsl_list } = route.request().postDataJSON() as { dsl_list: OpportunityQuery[] };
    queries.push(...dsl_list);
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: dsl_list.map(respondToOpportunity) },
    });
  });
  const doc = opportunityPage(opportunitySeed);
  await page.setViewportSize({ width: 1440, height: 960 });
  await loadInPreview(page, doc);
  const table = page.locator('[data-component="list/opportunity-table"]');
  const keys = table.locator('tbody tr td:first-child');
  const expectKeys = async (ids: string): Promise<void> =>
    expect(keys).toHaveText([...ids].map((id): string => `KEY-${id}`));
  try {
    await expectKeys('ABCEF');
    const overflow = page.locator('[data-dashboard-filter-overflow] > summary');
    const min = page.locator('[data-filter-id="bidding-amount"] input').first();
    if (!(await min.isVisible())) {
      await overflow.click();
    }
    await min.fill('500');
    await min.blur();
    await expectKeys('BCEFG');
    if (await min.isVisible()) {
      await overflow.click();
    }
    await table
      .locator('th[data-column-field="winodds"]')
      .evaluate((el): void => el.scrollIntoView({ inline: 'center', block: 'center' }));
    await table.locator('th[data-column-field="winodds"] button').first().click();
    await expectKeys('GBEFC');
    await table.locator('th[data-column-field="winodds"] button').first().click();
    await expectKeys('HCEFB');
    await table.getByRole('button', { name: '下一页', exact: true }).click();
    await expectKeys('G');
    await table.getByRole('button', { name: '上一页', exact: true }).click();
    await expectKeys('HCEFB');
    if (!(await min.isVisible())) {
      await overflow.click();
    }
    await min.fill('');
    await min.blur();
    await expectKeys('AHCEF');
    const last = requireFixture(
      queries.filter((q): boolean => q.order?.limit === 5).at(-1),
      '分页请求',
    );
    expect(last.filter?.dims).toContainEqual(
      expect.objectContaining({ dim_name: 'region_dept_name', dim_value_list: ['华东'] }),
    );
    expect(last.filter?.metrics ?? []).toEqual([]);
    expect(last.order).toMatchObject({ order_by_field: 'winodds', type: 'desc' });
    await expect(table.locator('a.link-cell').first()).toHaveAttribute(
      'href',
      /ioc-project-detail/,
    );
    await page.setViewportSize({ width: 375, height: 900 });
    await expect(table).toBeVisible();
    await expect
      .poll(
        (): Promise<boolean> =>
          page.evaluate(
            (): boolean =>
              document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
      )
      .toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await testInfo.attach('opportunity-queries', {
      body: JSON.stringify({ queries, errors, doc }),
      contentType: 'application/json',
    });
  }
});
