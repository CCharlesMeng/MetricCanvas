import type { DqeReceipt } from '../fixture-values';
import { expect, test, type Page } from '@playwright/test';

interface ReportQuery {
  filter: { time: { start: string; end: string } };
  output_dims: string[];
  output_metrics: string[];
}

const compactMonth = (value: string): string => value.replace(/-/g, '');

async function interceptSdtDqe(page: Page): Promise<ReportQuery[]> {
  const requests: ReportQuery[] = [];
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    const items: ReportQuery[] = route.request().postDataJSON().dsl_list;
    requests.push(...items);
    const results = items.map((item): DqeReceipt => {
      const end = compactMonth(item.filter.time.end);
      const month = Number(end.slice(-2));
      const data =
        end === '202608'
          ? []
          : [
              Object.fromEntries([
                ...item.output_dims.map((field): string[] => [
                  field,
                  field === '账期(month)' ? item.filter.time.end : `合成验收-${field}`,
                ]),
                ...item.output_metrics.map((field): Array<string | number> => [field, month]),
              ]),
            ];
      return { code: 'SUCCESS', data, total_count: data.length };
    });
    await route.fulfill({ json: { retCode: 'CBC.0000', results } });
  });
  return requests;
}

test('商务 SDT 单月报告绑定 14 个查询、禁止超界月份与窄屏下限回退', async ({
  page,
}, info): Promise<void> => {
  await page.clock.install({ time: new Date('2026-10-15T12:00:00+08:00') });
  const requests = await interceptSdtDqe(page);
  await page.goto('/pages/business-sdt-report-monthly');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('2026-10 商务SDT行权效率专项报告', { timeout: 15_000 });
  await expect(page.locator('.as-of')).toHaveText('统计月份：2026-10');
  await expect.poll((): number => requests.length).toBe(14);
  const month = page.getByRole('combobox', { name: '报告月份', exact: true });
  await month.fill('2026-09');
  await month.press('Enter');
  await expect(heading).toHaveText('2026-09 商务SDT行权效率专项报告');
  await expect.poll((): number => requests.length).toBe(28);
  expect(
    requests.slice(14).filter((item): boolean => compactMonth(item.filter.time.start) === '202604'),
  ).toHaveLength(3);
  await month.fill('2020-05');
  await month.press('Enter');
  await expect(page.getByRole('status')).toHaveText('日期不得早于 2020-06');
  await month.fill('2026-11');
  await month.press('Enter');
  await expect(page.getByRole('status')).toHaveText('日期不得晚于 2026-10');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pages/business-sdt-report-monthly?report-month=2020-05');
  await expect(heading).toHaveText('2026-10 商务SDT行权效率专项报告');
  await page.screenshot({ path: info.outputPath('sdt-monthly.png') });
});

test('SDT 终版报告默认 2026-10 且未来月份输入不触发查询', async ({ page }): Promise<void> => {
  await page.clock.install({ time: new Date('2026-10-15T12:00:00+08:00') });
  const requests = await interceptSdtDqe(page);
  await page.goto('/pages/commercial-sdt-efficiency-ultimate-monthly');
  const input = page.getByRole('combobox', { name: '报告期间', exact: true });
  await expect(input).toHaveValue('2026-10', { timeout: 15_000 });
  await expect.poll((): number => requests.length).toBe(15);
  await input.fill('2026-11');
  await input.press('Enter');
  await expect(page.getByRole('status')).toHaveText('日期不得晚于 2026-10');
  expect(requests).toHaveLength(15);
  await input.fill('2026-09');
  await input.press('Enter');
  await expect.poll((): number => requests.length).toBe(30);
});

test('其余正式报告页与 inline 参数报告完整渲染且表格工具栏本地检索与导出独立', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  for (const pageId of [
    'customer-activity-risk-briefing',
    'flow-analysis-report',
    'tokens-report',
  ]) {
    await page.goto(`/pages/${pageId}`);
    await expect(page.locator('[data-page-layout-form="report"]')).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(
        (): Promise<boolean> =>
          page.evaluate(
            (): boolean =>
              document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
      )
      .toBe(true);
  }

  await page.goto(
    '/pages/report-filters-and-queries?section=title-composition,table-toolbar-demo#title-composition',
  );
  const header = page.locator('[data-component="title-composition/title-header"]');
  await expect(header.getByRole('heading', { level: 1 })).toHaveText('2026-09 经营分析报告', {
    timeout: 15_000,
  });
  const month = page
    .locator('[data-filter-id="rdf-report-month"]')
    .getByRole('combobox', { name: '报告月份', exact: true });
  await month.fill('2026-10');
  await month.press('Enter');
  await expect(header.getByRole('heading', { level: 1 })).toHaveText('2026-10 经营分析报告');

  const records = page.locator('[data-component="table-toolbar-demo/records-table"]');
  const other = page.locator('[data-component="table-toolbar-demo/independent-table"]');
  await records.scrollIntoViewIfNeeded();
  await records.getByRole('searchbox', { name: '表格搜索' }).fill('客户25');
  await expect(records.getByRole('cell', { name: '客户25', exact: true })).toBeVisible();
  await expect(records.locator('tbody tr')).toHaveCount(1);
  await expect(other.locator('tbody tr')).toHaveCount(10);
  expect(errors).toEqual([]);
});
