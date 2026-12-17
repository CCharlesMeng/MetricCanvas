import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { type WorkbookReader, requireFixture } from '../fixture-values';

const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);

test('指标卡方程式白底无边框联动、连接文字 8px 间距与窄屏单列塌缩', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/pages/layout-cards-tabs-and-i18n?section=equation#equation');
  const section = page.locator('[data-section-id="equation"]');
  await expect(section).toBeVisible({ timeout: 15_000 });
  await expect(section).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(section).toHaveCSS('border-top-width', '0px');
  await expect(section.locator('[data-component="equation/total-card"]')).toContainText('1,200');
  await section
    .locator('[data-filter-group="mce-revenue-region"]')
    .getByRole('button', { name: '华东', exact: true })
    .click();
  for (const [id, value] of [
    ['total-card', '720'],
    ['product-card', '408'],
    ['service-card', '216'],
    ['other-card', '96'],
  ]) {
    await expect(section.locator(`[data-component="equation/${id}"]`)).toContainText(value);
  }
  const row = page.locator('[data-metric-connection-row="total-card"]');
  await expect
    .poll((): Promise<number> =>
      row
        .locator('[data-component]')
        .evaluateAll(
          (nodes): number => new Set(nodes.map((n): number => Math.round(n.getBoundingClientRect().top))).size,
        ),
    )
    .toBe(1);
  const gaps = await row.evaluate((node): number[] => {
    const cards = [...node.querySelectorAll('[data-component]')].map((e): DOMRect =>
      e.getBoundingClientRect(),
    );
    return [...node.querySelectorAll('[data-metric-connector]')].flatMap((el, idx): number[] => {
      const r = el.getBoundingClientRect();
      return [r.left - cards[idx].right, cards[idx + 1].left - r.right];
    });
  });
  for (const gap of gaps) {
    expect(Math.abs(gap - 8)).toBeLessThan(0.5);
  }

  await page.setViewportSize({ width: 390, height: 900 });
  await expect
    .poll((): Promise<number> =>
      row
        .locator('[data-component]')
        .evaluateAll(
          (nodes): number => new Set(nodes.map((n): number => Math.round(n.getBoundingClientRect().top))).size,
        ),
    )
    .toBe(4);
});

test('标题层级在 Dashboard 与 Report 间保持隔离，混合 Tab 与详细排行卡布局正确', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(
    '/pages/layout-cards-tabs-and-i18n?section=dts-default,plain,panel,card,tmc-body,ranking-detail-card#dts-default',
  );
  for (const container of ['dts-default', 'plain', 'panel', 'card']) {
    const section = page.locator(`[data-section-id="${container}"]`);
    await expect(section).toBeVisible({ timeout: 15_000 });
    await expect(section.locator(':scope > .section-title')).toHaveCSS('font-size', '16px');
    await expect(section.locator('.page-heading-title')).toHaveCSS('font-size', '16px');
  }

  const analysis = page.locator('[data-section-id="tmc-body"]');
  await analysis.scrollIntoViewIfNeeded();
  await analysis.getByRole('tab', { name: '明细', exact: true }).click();
  await expect(analysis.getByRole('tab', { name: '明细', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  const ranking = page.locator(
    '[data-component="ranking-detail-card/ranking-detail-card-example"]',
  );
  await ranking.scrollIntoViewIfNeeded();
  await expect(ranking).toBeVisible();

  await page.goto('/pages/report-filters-and-queries?section=panel,rts-default#rts-default');
  const reportHost = page.locator('[data-page-layout-form="report"]');
  await expect(reportHost.locator('[data-section-id="panel"] > .section-title')).toHaveCSS(
    'font-size',
    '32px',
    { timeout: 15_000 },
  );
  await expect(reportHost.locator('[data-section-id="rts-default"] > .section-title')).toHaveCSS(
    'font-size',
    '20px',
  );
});

test('Dashboard 周期筛选器切换年/季/月/近一年并驱动结果表查询', async ({ page }): Promise<void> => {
  await page.clock.install({ time: new Date('2026-10-15T12:00:00+08:00') });
  await page.goto('/pages/filters-period-and-finalization#fin-detail');
  const period = page.locator('[data-filter-id="fin-period-filter"]');
  await expect(period).toBeVisible({ timeout: 15_000 });
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue(/Q\d$/);
  await period.getByRole('button', { name: '近一年', exact: true }).click();
  await expect(period.locator('[data-period-range]')).toBeVisible();
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue(/^\d{4}-\d{2}$/);
});

test('条件显隐在层级、Tab 与开关筛选切换时同步生效并保留状态', async ({ page }): Promise<void> => {
  await page.goto(
    '/pages/filters-controls-exclusions-and-visibility?section=pvis-controls,department-norms,extra#pvis-controls',
  );
  const deptNorms = page.locator('[data-section-id="department-norms"]');
  await expect(deptNorms).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-section-id="extra"]')).toHaveCount(0);
  await page
    .locator('[data-section-id="pvis-controls"]')
    .getByRole('button', { name: '显示扩展内容', exact: true })
    .click();
  await expect(page.locator('[data-section-id="extra"]')).toBeVisible();
  const retainedQuery = [
    'section=pvis-controls,department-norms,extra,retained-container',
    'pvis-organization.level=department',
  ].join('&');
  await page.goto(
    `/pages/filters-controls-exclusions-and-visibility?${retainedQuery}#retained-container`,
  );
  await expect(page.locator('[data-section-id="retained-container"]')).toBeVisible({
    timeout: 15_000,
  });
  await expect(deptNorms).toHaveCount(0);

  await page.goto(
    '/pages/filters-controls-exclusions-and-visibility?section=pvis-controls,rows-and-tabs,group-a,group-b,extra#pvis-controls',
  );
  await page
    .locator('[data-filter-id="pvis-organization"]')
    .getByRole('tab', { name: '地区部', exact: true })
    .click();
  await expect(page.getByRole('button', { name: '条件组A', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '条件组B', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const pvisTabs = page.locator('[data-section-id="rows-and-tabs"] .tab-container');
  await expect(pvisTabs.getByRole('tab', { name: '地区部', exact: true })).toHaveCount(0);
  await expect(pvisTabs.getByRole('tab', { name: '代表处', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page
      .locator('[data-section-id="rows-and-tabs"]')
      .getByText('当前展示：地区部，文字使用同一条件求值。', { exact: true }),
  ).toBeVisible();

  await page.goto('/pages/report-filters-and-queries?section=intro,protected#intro');
  await page.getByRole('button', { name: '允许', exact: true }).click();
  await expect(page.locator('[data-section-id="protected"]')).toBeVisible();
  await page.evaluate((): void => {
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        queueMicrotask((): void => {
          const btn = [
            ...document.querySelectorAll<HTMLButtonElement>('[data-sim-facts] button'),
          ].find((b): boolean => b.textContent === '更新权限修订号');
          btn?.click();
        });
      }
    };
  });
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出Sim权限PDF', exact: true }).click();
  expect((await readFileSync((await (await downloaded).path())).subarray(0, 4)).toString()).toBe(
    '%PDF',
  );
});

test('periodQueryPolicy 动态列组移除、可见列导出、periodPolicy 与季度 DQE 请求正确', async ({
  page,
}): Promise<void> => {
  const requests: Array<{ filter: { time: { period: string } } }> = [];
  page.on('request', (request): void => {
    if (request.method() === 'POST' && request.url().endsWith('/dsl/execute')) {
      requests.push(...(request.postDataJSON().dsl_list ?? []));
    }
  });
  const periodDoc: {
    sections: Array<{ id: string; components: Array<{ props: { title: string } }> }>;
  } = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/capabilities/filters/filters-period-and-finalization.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const scoreTitle = requireFixture(
    periodDoc.sections.find((section): boolean => section.id === 'period-demo'),
    '周期示例分区',
  ).components[0].props.title;
  await page.goto('/pages/filters-period-and-finalization#period-demo');
  const main = page
    .locator('.table-widget')
    .filter({ has: page.getByRole('heading', { name: scoreTitle, exact: true }) });
  const period = page.locator('[data-filter-id="pqc-statistics-period"]');
  await expect(main.getByRole('columnheader', { name: '月度得分', exact: true })).toBeVisible();
  await expect.poll((): boolean => requests.some((item): boolean => item.filter.time.period === 'day')).toBe(true);
  await expect.poll((): boolean => requests.some((item): boolean => item.filter.time.period === 'month')).toBe(true);
  await period.getByRole('button', { name: '年', exact: true }).click();
  await expect(main.getByRole('columnheader', { name: '年度得分', exact: true })).toBeVisible();
  await expect(main.getByRole('columnheader', { name: '月度得分分组', exact: true })).toHaveCount(
    0,
  );
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(main.getByRole('columnheader', { name: '季度得分', exact: true })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await main.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await (await downloaded).path()));
  const cells = JSON.stringify(workbook.worksheets[0].getSheetValues());
  expect(cells).toContain('季度得分');
  expect(cells).not.toContain('年度得分');

  requests.length = 0;
  await page.goto('/pages/filters-period-and-finalization#quarter-query-section');
  await expect(page.locator('[data-section-id="quarter-query-section"]')).toBeVisible();
  await expect
    .poll((): boolean => requests.some((item): boolean => item.filter.time.period === 'quarter'))
    .toBe(true);
});
