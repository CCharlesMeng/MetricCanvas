import { expect, test, type Page } from '@playwright/test';
import { requireFixture } from '../fixture-values';
interface FilterRequest {
  target: string;
  queryField?: string;
  values?: string[];
  value?: { from: string; to: string };
}

interface Trace {
  kind: string;
  at: number;
  value: {
    query?: {
      filterValues: FilterRequest[];
    };
    context?: { dataSourceIds?: string[] };
  };
}
async function observe(page: Page): Promise<Trace[]> {
  const traces: Trace[] = [];
  await page.exposeFunction('captureAsyncPreparation', (value: Trace): number =>
    traces.push(value),
  );
  await page.addInitScript((): void =>
    window.addEventListener('metriccanvas:async-preparation', (event): void => {
      (
        window as unknown as { captureAsyncPreparation: (value: unknown) => void }
      ).captureAsyncPreparation((event as CustomEvent).detail);
    }),
  );
  return traces;
}
function mainQueries(traces: Trace[]): Trace[] {
  return traces.filter(
    (item): boolean | undefined =>
      item.kind === 'query' && item.value.context?.dataSourceIds?.includes('offices'),
  );
}

test('structure and unrelated data appear before defaults; first business query has the complete scope', async ({
  page,
}): Promise<void> => {
  const traces = await observe(page);
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/pages/filters-ioc-async-preparation');
  await expect(page.locator('[data-filter-pending]')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('cell', { name: '无关数据已就绪', exact: true })).toBeVisible();
  expect(mainQueries(traces)).toHaveLength(0);
  await expect(page.getByRole('cell', { name: '上海代表处', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '深圳代表处', exact: true })).toBeVisible();
  expect(traces.filter((item): boolean => item.kind === 'membership-start')).toHaveLength(1);
  expect(traces.filter((item): boolean => item.kind === 'finalization-start')).toHaveLength(1);
  const query = mainQueries(traces)[0];
  expect(query.value.query?.filterValues).toEqual(
    expect.arrayContaining([
      { target: 'dimension', queryField: '代表处', values: ['上海代表处', '深圳代表处'] },
      { target: 'time', period: 'month', value: { from: '2026-04', to: '2026-04' } },
    ]),
  );
  expect(query.at).toBeGreaterThanOrEqual(
    requireFixture(
      traces.find((item): boolean => item.kind === 'membership-ready'),
      '成员请求记录',
    ).at,
  );
  expect(query.at).toBeGreaterThanOrEqual(
    requireFixture(
      traces.find((item): boolean => item.kind === 'finalization-ready'),
      '结果请求记录',
    ).at,
  );
  await expect(page.locator('[data-filter-pending]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const [requested, applied] of [
  ['2026-03', '2026-03'],
  ['2026-11', '2026-04'],
]) {
  test(`waits for the cutoff before applying month ${requested} as ${applied}`, async ({
    page,
  }): Promise<void> => {
    await page.clock.setFixedTime(new Date('2026-11-14T04:00:00Z'));
    const traces = await observe(page);
    await page.goto(
      `/pages/filters-ioc-async-preparation?key-national-only=false&mtime=month:${requested}`,
    );
    const month = page.locator('[data-period-filter]').getByRole('combobox');
    await expect(month).toBeDisabled();
    await expect(page.getByRole('cell', { name: '无关数据已就绪', exact: true })).toBeVisible();
    expect(mainQueries(traces)).toHaveLength(0);
    await expect(page.getByRole('cell', { name: '南京代表处', exact: true })).toBeVisible();
    expect(traces.filter((item): boolean => item.kind === 'membership-start')).toEqual([]);
    expect(mainQueries(traces)[0].at).toBeGreaterThanOrEqual(
      requireFixture(
        traces.find((item): boolean => item.kind === 'finalization-ready'),
        '结果请求记录',
      ).at,
    );
    expect(mainQueries(traces)[0].value.query?.filterValues).toContainEqual({
      target: 'time',
      period: 'month',
      value: { from: applied, to: applied },
    });
    await expect(month).toHaveValue(applied);
    await page.getByRole('button', { name: '近一年', exact: true }).click();
    await expect
      .poll(
        (): FilterRequest[] | undefined => mainQueries(traces).at(-1)?.value.query?.filterValues,
      )
      .toContainEqual({
        target: 'time',
        period: 'month',
        value: { from: '2025-05', to: '2026-04' },
      });
  });
}

for (const state of ['empty', 'error']) {
  test(`membership ${state} cannot send an unrestricted query`, async ({ page }): Promise<void> => {
    await page.clock.install();
    const traces = await observe(page);
    await page.goto(`/pages/filters-ioc-async-preparation?state=${state}`);
    await page.clock.runFor(50);
    await expect(page.getByRole('cell', { name: '无关数据已就绪', exact: true })).toBeVisible();
    await page.clock.runFor(2300);
    expect(mainQueries(traces)).toEqual([]);
    await expect(page.getByRole('cell', { name: '南京代表处', exact: true })).toHaveCount(0);
  });
}

test('checking membership removes broader retained rows while the new scope is pending', async ({
  page,
}): Promise<void> => {
  const traces = await observe(page);
  await page.goto(
    '/pages/filters-ioc-async-preparation?key-national-only=false&mtime=month:2026-04',
  );
  await expect(page.getByRole('cell', { name: '南京代表处', exact: true })).toBeVisible();
  const before = mainQueries(traces).length;
  await page.getByRole('checkbox', { name: '仅看重点国代' }).check();
  await expect(page.getByRole('cell', { name: '南京代表处', exact: true })).toHaveCount(0);
  expect(mainQueries(traces)).toHaveLength(before);
  await expect(page.getByRole('cell', { name: '上海代表处', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '南京代表处', exact: true })).toHaveCount(0);
});

test('a quarter selected during initialization wins over the late month default', async ({
  page,
}): Promise<void> => {
  await page.clock.setFixedTime(new Date('2026-11-14T04:00:00Z'));
  const traces = await observe(page);
  await page.goto('/pages/filters-ioc-async-preparation');
  await expect(page.locator('[data-filter-pending]')).toBeVisible();
  await page.getByRole('button', { name: '季', exact: true }).click();
  await expect(page.getByRole('cell', { name: '上海代表处', exact: true })).toBeVisible();
  expect(mainQueries(traces)[0].value.query?.filterValues).toContainEqual({
    target: 'time',
    period: 'quarter',
    value: { from: '2026-Q4', to: '2026-Q4' },
  });
  await expect(page.locator('[data-filter-pending]')).toHaveCount(0);
  await page.getByRole('button', { name: '月', exact: true }).click();
  await expect(page.locator('[data-period-filter]').getByRole('combobox')).toHaveValue('2026-04');
  await expect
    .poll((): FilterRequest[] | undefined => mainQueries(traces).at(-1)?.value.query?.filterValues)
    .toContainEqual({ target: 'time', period: 'month', value: { from: '2026-04', to: '2026-04' } });
});
// @test-governance-allow-assertion-change: retire legacy /compat/ ioc-legacy-key-office UI tests per Wave T3 plan §4 (unit-tested in packages/page)
