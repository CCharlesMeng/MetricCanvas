import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }): Promise<void> => {
  await page.clock.install({ time: new Date('2026-11-09T12:00:00+08:00') });
});

test('schema default, user edits, rolling period and drill-through share the applied time', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/pages/filters-period-and-finalization#fin-detail');
  const period = page.locator('[data-filter-id="fin-period-filter"]');
  await expect(period.getByRole('combobox')).toHaveValue('2026-10');
  await expect(page.getByText('2026-10 至 2026-10；定稿查询 1 次', { exact: true })).toBeVisible();
  await period.getByRole('combobox').fill('2026-08');
  await period.getByRole('combobox').press('Enter');
  await expect(page.getByText('2026-08 至 2026-08；定稿查询 1 次', { exact: true })).toBeVisible();
  await period.getByRole('button', { name: '近一年', exact: true }).click();
  await expect(period.locator('[data-period-range]')).toHaveText('25年11月~26年10月');
  await expect(page.getByText('2025-11 至 2026-10；定稿查询 1 次', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看同期间下钻页' }).click();
  await expect(page).toHaveURL(/navigation-target-capabilities/);
  await expect(page.locator('[data-filter-id="period-filter"] [data-period-range]')).toHaveText(
    '25年11月~26年10月',
  );
  // @test-governance-allow-assertion-change: navigation-target-capabilities is 6.143 with native async preparation; an explicit applied from/to range queries sales immediately without blocking on finalization (0 reads at query start)
  await expect(page.getByText('2025-11 至 2026-10；定稿查询 0 次', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const state of ['error', 'missing', 'invalid', 'conflict', 'timeout']) {
  test(`falls back to current month for ${state}`, async ({ page }): Promise<void> => {
    await page.goto(`/pages/filters-period-and-finalization?state=${state}#fin-detail`);
    const period = page.locator('[data-filter-id="fin-period-filter"]');
    if (state === 'timeout') {
      await expect(period).toHaveAttribute('data-filter-pending', '');
      await page.clock.fastForward(180_001);
    }
    await expect(period.getByRole('combobox')).toHaveValue('2026-11');
    await expect(
      page.getByText('2026-11 至 2026-11；定稿查询 1 次', { exact: true }),
    ).toBeVisible();
    await period.getByRole('button', { name: '近一年', exact: true }).click();
    await expect(
      page.getByText('2025-12 至 2026-11；定稿查询 1 次', { exact: true }),
    ).toBeVisible();
  });
}

test('shows post-finalization months greyed out as soon as the panel opens', async ({ page }): Promise<void> => {
  await page.goto('/pages/filters-period-and-finalization#fin-detail');
  const period = page.locator('[data-filter-id="fin-period-filter"]');
  const month = period.getByRole('combobox');
  await expect(month).toHaveValue('2026-10');
  await month.click();
  await expect(period.getByRole('button', { name: '2026-10', exact: true })).toBeEnabled();
  const afterFinalization = period.getByRole('button', { name: '2026-11', exact: true });
  await expect(afterFinalization).toBeDisabled();
  await expect(afterFinalization).toHaveCSS('color', 'rgb(194, 194, 194)');
  await expect(afterFinalization).toHaveCSS('box-shadow', 'none');
  await month.fill('2026-11');
  await month.press('Enter');
  await expect(period.getByRole('status')).toBeVisible();
  await expect(page.getByText('2026-10 至 2026-10；定稿查询 1 次', { exact: true })).toBeVisible();
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue('2026 年 Q4');
  await page.goto(
    '/pages/filters-period-and-finalization?fin-period-filter=month:2026-11#fin-detail',
  );
  await expect(month).toHaveValue('2026-10');
});

test('uses the available cutoff when one configured name is missing', async ({ page }): Promise<void> => {
  await page.goto(
    '/pages/filters-period-and-finalization?state=partial&fin-period-filter=month:2026-10#fin-detail',
  );
  const period = page.locator('[data-filter-id="fin-period-filter"]');
  const month = period.getByRole('combobox');
  await expect(month).toHaveValue('2026-09');
  await expect(page.getByText('2026-09 至 2026-09；定稿查询 1 次', { exact: true })).toBeVisible();
  await month.click();
  await expect(period.getByRole('button', { name: '2026-10', exact: true })).toBeDisabled();
  await period.getByRole('button', { name: '近一年', exact: true }).click();
  await expect(page.getByText('2025-10 至 2026-09；定稿查询 1 次', { exact: true })).toBeVisible();
});

test('defaults to and restores a rolling window ending in the finalized month', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/navigation-target-capabilities#detail');
  await expect(page.getByText('2025-11 至 2026-10；定稿查询 1 次', { exact: true })).toBeVisible();
  await page.goto(
    '/pages/filters-period-and-finalization?fin-period-filter=last12Months#fin-detail',
  );
  await expect(page.getByText('2025-11 至 2026-10；定稿查询 1 次', { exact: true })).toBeVisible();
});

test('still executes the schema lookup when a navigation period is supplied', async ({ page }): Promise<void> => {
  await page.goto('/pages/navigation-target-capabilities?period-filter=month%3A2026-08#detail');
  await expect(page.locator('[data-filter-id="period-filter"]').getByRole('combobox')).toHaveValue(
    '2026-08',
  );
  await expect(page.getByText('2026-08 至 2026-08；定稿查询 1 次', { exact: true })).toBeVisible();
});

test('a mode-only drill-through reapplies each destination cutoff in both directions', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/filters-period-and-finalization?fin-period-filter=last12Months#fin-detail',
  );
  const october = page.getByText('2025-11 至 2026-10；定稿查询 1 次', { exact: true });
  await expect(october).toBeVisible();
  await page.getByRole('button', { name: '按详情页定稿月查看近一年' }).click();
  await expect(page).toHaveURL(/navigation-target-capabilities/);
  await expect(page.getByText('2025-12 至 2026-11；定稿查询 1 次', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '按总览页定稿月查看近一年' }).click();
  await expect(page).toHaveURL(/\/pages\/filters-period-and-finalization\?/);
  await expect(october).toBeVisible();
});
