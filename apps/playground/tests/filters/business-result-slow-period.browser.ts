import type { DqeReceipt, FixtureRow } from '../fixture-values';
import { type Locator, expect, test, type Page } from '@playwright/test';

const endpoint = '/synthetic-business-finalization';
const nameField = '合成报表名';
const dateField = '合成定稿日';
const monthlyMetric = '净商务折扣（原价）月变化';
const periodHeadings = {
  month: '净商务折扣（原价）月环比变化',
  quarter: '净商务折扣（原价）季同比变化',
  year: '净商务折扣（原价）年同比变化',
};
const pageUrl = '/pages/business-result-metrics?region=';
const regionDeptPageUrl =
  '/pages/business-result-metrics?region=华东地区部&region.level=region-dept';
const regionDepts = ['华东地区部', '华北地区部', '华南地区部'];

interface Query {
  output_dims: string[];
  output_metrics: string[];
  filter: { time?: { period: string; start?: string } };
}

function gate(blocked: boolean): { ready: Promise<void>; release: () => void } {
  let release = (): void => {};
  const ready = blocked
    ? new Promise<void>((resolve): void => {
        release = resolve;
      })
    : Promise.resolve();
  return { ready, release: (): void => release() };
}

function receipt(query: Query): DqeReceipt {
  const region =
    query.output_dims.includes('地区部') || query.output_dims.includes('region-dept-code');
  const office =
    query.output_dims.includes('代表处') || query.output_dims.includes('rep-office-code');
  const names = region || office ? ['A', 'B', 'C'] : ['A'];
  if (office && query.output_metrics.includes(monthlyMetric)) {
    names.push('D');
  }
  const data = names.map(
    (name, index): FixtureRow =>
      Object.fromEntries([
        ...query.output_dims.map((dim): string[] => [dim, dimensionValue(dim, name, index)]),
        ...query.output_metrics.map(
          (metric): Array<string | number> => [metric, metric === monthlyMetric ? 2.37 : 42],
        ),
      ]),
  );
  if (office && query.output_dims.includes('决策业务类型')) {
    data.push(...data.map((row): FixtureRow => ({ ...row, 决策业务类型: '合同' })));
  }
  return { code: 'SUCCESS', data, total_count: data.length };
}

function dimensionValue(field: string, suffix: string, index: number): string {
  if (field === '地区部' || field === 'region-dept-code') {
    return regionDepts[index] ?? '华东地区部';
  }
  if (field === '代表处') {
    return `合成${field}${suffix}`;
  }
  if (field === 'geo-pc-code') {
    return 'R99';
  }
  if (field === 'rep-office-code') {
    return `合成代表处${suffix}`;
  }
  if (field === '决策业务类型') {
    return '商务';
  }
  return '合成候选';
}

async function installDqe(
  page: Page,
  options: { holdDate?: boolean; holdMonth?: boolean; workspace?: string } = {},
): Promise<{
  date: ReturnType<typeof gate>;
  month: ReturnType<typeof gate>;
  business: Query[];
  dates: () => number;
}> {
  const date = gate(!!options.holdDate);
  const month = gate(!!options.holdMonth);
  const business: Query[] = [];
  let dates = 0;
  const activeEndpoint = options.workspace ? `${endpoint}-${options.workspace}` : endpoint;
  await page.addInitScript(
    (config): typeof window => Object.assign(window, { __METRICCANVAS__: config }),
    {
      dqeEndpoint: activeEndpoint,
      pageMetadataBaseUrl: '/pages',
      authToken: 'synthetic',
      operatorId: 'synthetic',
      workspaceId: options.workspace ?? 'synthetic',
      finalizationSource: {
        nameField,
        dateField,
        body: {
          dsl_list: [
            {
              output_dims: [nameField, dateField],
              output_metrics: [],
              filter: { dims: [], metrics: [] },
            },
          ],
        },
      },
    },
  );
  await page.route(`**${activeEndpoint}`, async (route): Promise<void> => {
    const queries: Query[] = route.request().postDataJSON().dsl_list;
    const results = await Promise.all(
      queries.map(async (query): Promise<DqeReceipt> => {
        if (query.output_dims.includes(nameField)) {
          dates++;
          await date.ready;
          return {
            code: 'SUCCESS',
            total_count: 1,
            data: [{ [nameField]: '业务结果指标', [dateField]: '2026-10-15' }],
          };
        }
        if (query.filter?.time) {
          business.push(query);
        }
        if (query.output_metrics?.includes(monthlyMetric)) {
          await month.ready;
        }
        return receipt(query);
      }),
    );
    await route.fulfill({ json: { retCode: 'CBC.0000', results } });
  });
  return { date, month, business, dates: (): number => dates };
}

function heading(page: Page, mode: keyof typeof periodHeadings): Locator {
  return page.locator('.table-widget thead th').filter({ hasText: periodHeadings[mode] });
}

test('shows the selected month heading while finalization waits and fills slow discount cells in place', async ({
  page,
  context,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  page.on('console', (message): void => {
    if (
      message.type() === 'error' ||
      /DQE_QUERY_REJECTED|TABLE_PINNED_RESULT_INVALID/.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  const dqe = await installDqe(page, { holdDate: true, holdMonth: true });
  await page.goto(pageUrl);
  await expect.poll(dqe.dates, { timeout: 15000 }).toBe(1);
  await expect(heading(page, 'month')).toHaveCount(1);
  expect(dqe.business).toHaveLength(0);

  dqe.date.release();
  const tables = page.locator('.table-widget');
  await expect(tables).toHaveCount(1);
  await expect(tables.first().locator('tbody')).toContainText('华东地区部');
  await expect
    .poll(
      (): number =>
        dqe.business.filter((query): boolean => query.output_metrics?.includes(monthlyMetric))
          .length,
    )
    .toBeGreaterThan(0);
  const cells = await tables.evaluateAll((widgets): boolean[] =>
    widgets.map((widget): boolean => {
      const row = widget.querySelector('tbody tr:not([data-pinned-top])');
      if (!row) {
        throw Error('缺少首个数据行');
      }
      const index = Array.from(widget.querySelectorAll('thead th')).findIndex(
        (headingCell): boolean => headingCell.textContent.includes('月环比变化'),
      );
      const cell = row.children[index];
      row.setAttribute('data-repro-row', '');
      cell.setAttribute('data-repro-cell', '');
      return !!cell.querySelector('.skeleton');
    }),
  );
  expect(cells).toEqual([true]);
  dqe.month.release();
  await expect(tables.first().locator('tbody')).toContainText('+2.4');
  await expect(tables.locator('tr[data-repro-row] td[data-repro-cell]')).toHaveCount(1);

  const officePage = await context.newPage();
  officePage.on('pageerror', (error): number => errors.push(error.message));
  officePage.on('console', (message): void => {
    if (
      message.type() === 'error' ||
      /DQE_QUERY_REJECTED|TABLE_PINNED_RESULT_INVALID/.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  const officeDqe = await installDqe(officePage, {
    holdDate: true,
    holdMonth: true,
    workspace: 'office-tier',
  });
  await officePage.goto(regionDeptPageUrl);
  await expect.poll(officeDqe.dates, { timeout: 15000 }).toBe(1);
  await expect(heading(officePage, 'month')).toHaveCount(1);
  expect(officeDqe.business).toHaveLength(0);

  officeDqe.date.release();
  const officeTables = officePage.locator('.table-widget');
  await expect(officeTables).toHaveCount(1);
  await expect(officeTables.first().locator('tbody')).toContainText('合成代表处A');
  await expect
    .poll(
      (): number =>
        officeDqe.business.filter((query): boolean => query.output_metrics?.includes(monthlyMetric))
          .length,
    )
    .toBeGreaterThan(0);
  const officeCells = await officeTables.evaluateAll((widgets): boolean[] =>
    widgets.map((widget): boolean => {
      const row = widget.querySelector('tbody tr:not([data-pinned-top])');
      if (!row) {
        throw Error('缺少首个数据行');
      }
      const index = Array.from(widget.querySelectorAll('thead th')).findIndex(
        (headingCell): boolean => headingCell.textContent.includes('月环比变化'),
      );
      const cell = row.children[index];
      row.setAttribute('data-repro-row', '');
      cell.setAttribute('data-repro-cell', '');
      return !!cell.querySelector('.skeleton');
    }),
  );
  expect(officeCells).toEqual([true]);
  const offices = officeTables.first().locator('tbody tr').filter({ hasText: '合成代表处' });
  await expect(offices).toHaveCount(3);
  officeDqe.month.release();
  await expect(officeTables.first().locator('tbody')).toContainText('+2.4');
  await expect(officeTables.locator('tr[data-repro-row] td[data-repro-cell]')).toHaveCount(1);
  await expect(offices).toHaveCount(3);
  await expect(officeTables.first().locator('tbody')).not.toContainText('合成代表处D');
  expect(errors).toEqual([]);
});

test('switches year, quarter and back to month while finalization is pending', async ({
  page,
}): Promise<void> => {
  const dqe = await installDqe(page, { holdDate: true });
  await page.goto(pageUrl);
  const period = page.locator('[data-filter-id="mtime"]');
  await expect(heading(page, 'month')).toHaveCount(1);
  for (const [label, mode] of [
    ['季', 'quarter'],
    ['年', 'year'],
  ] as const) {
    await period.getByRole('button', { name: label, exact: true }).click();
    await expect(heading(page, mode)).toHaveCount(1);
    await expect(heading(page, 'month')).toHaveCount(0);
    await expect
      .poll((): boolean =>
        dqe.business.some((query): boolean => query.filter.time?.period === mode),
      )
      .toBe(true);
  }
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expect(heading(page, 'month')).toHaveCount(1);
  await expect(heading(page, 'year')).toHaveCount(0);
  expect(dqe.business.some((query): boolean => query.filter.time?.period === 'month')).toBe(false);
  dqe.date.release();
  await expect
    .poll((): boolean =>
      dqe.business.some(
        (query): boolean =>
          query.filter.time?.period === 'month' && query.filter.time.start === '2026-10',
      ),
    )
    .toBe(true);
  await expect(heading(page, 'month')).toHaveCount(1);
});

test('reuses finalization through a new browser page until the calendar day or identity changes', async ({
  page,
  context,
}): Promise<void> => {
  const today = '2026-11-25T03:00:00Z';
  const first = await installDqe(page);
  await page.clock.setFixedTime(new Date(today));
  await page.goto(pageUrl);
  await expect.poll((): number => first.business.length).toBeGreaterThan(0);
  expect(first.dates()).toBe(1);

  const next = await context.newPage();
  const subsequent = await installDqe(next);
  await next.clock.setFixedTime(new Date(today));
  await next.goto(pageUrl);
  await expect.poll((): number => subsequent.business.length).toBeGreaterThan(0);
  expect(subsequent.dates()).toBe(0);

  const other = await context.newPage();
  const otherDqe = await installDqe(other, { workspace: 'other' });
  await other.clock.setFixedTime(new Date(today));
  await other.goto(pageUrl);
  await expect.poll((): number => otherDqe.business.length).toBeGreaterThan(0);
  expect(otherDqe.dates()).toBe(1);

  await next.clock.setFixedTime(new Date('2026-11-26T00:00:00Z'));
  await next.reload();
  await expect.poll(subsequent.dates).toBe(1);
});

test('a late month reply cannot append an office after switching to quarter', async ({
  page,
}): Promise<void> => {
  const dqe = await installDqe(page, { holdMonth: true });
  await page.goto(`${regionDeptPageUrl}&mtime=month:2026-10`);
  const table = page.locator('.table-widget').first();
  await expect(page.locator('.table-widget')).toHaveCount(1);
  await expect
    .poll((): boolean =>
      dqe.business.some((query): boolean => query.output_metrics.includes(monthlyMetric)),
    )
    .toBe(true);
  await expect(table.locator('tbody')).toContainText('合成代表处A');
  await page
    .locator('[data-filter-id="mtime"]')
    .getByRole('button', { name: '季', exact: true })
    .click();
  await expect(table.locator('thead')).toContainText(periodHeadings.quarter);
  await expect(table.locator('tbody')).toContainText('合成代表处C');
  dqe.month.release();
  await expect(table.locator('tbody')).toContainText('+42');
  await expect(table.locator('tbody')).not.toContainText('合成代表处D');
});
