import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }): Promise<void> => {
  await page.clock.install({ time: new Date('2026-11-11T12:00:00+08:00') });
});

test('IOC Header restores the full selection for each calendar mode', async ({ page }): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const period = page.locator('[data-period-filter]');
  const input = period.getByRole('combobox');
  await period.getByRole('button', { name: '季', exact: true }).click();
  await input.fill('2025-Q3');
  await input.press('Enter');
  await expect(input).toHaveValue('2025 年 Q3');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await input.fill('2023-08');
  await input.press('Enter');
  await expect(input).toHaveValue('2023-08');
  await period.getByRole('button', { name: '年', exact: true }).click();
  await input.click();
  await page.getByRole('button', { name: '2024', exact: true }).click();
  await expect(input).toHaveValue('2024 年');
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(input).toHaveValue('2025 年 Q3');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expect(input).toHaveValue('2023-08');
  await period.getByRole('button', { name: '年', exact: true }).click();
  await expect(input).toHaveValue('2024 年');
});

test('editing the month preserves the already applied year and quarter', async ({ page }): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const period = page.locator('[data-period-filter]');
  const input = period.getByRole('combobox');
  await input.fill('2024');
  await input.press('Enter');
  await expect(input).toHaveValue('2024 年');
  await period.getByRole('button', { name: '季', exact: true }).click();
  await input.fill('2025-Q3');
  await input.press('Enter');
  await expect(input).toHaveValue('2025 年 Q3');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await input.fill('2023-08');
  await input.press('Enter');
  await expect(input).toHaveValue('2023-08');
  await period.getByRole('button', { name: '年', exact: true }).click();
  await expect(input).toHaveValue('2024 年');
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(input).toHaveValue('2025 年 Q3');
});

test('first visits still derive a period from the applied year', async ({ page }): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const period = page.locator('[data-period-filter]');
  await period.getByRole('button', { name: '季', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue('2026 年 Q1');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expect(period.getByRole('combobox')).toHaveValue('2026-01');
});

// @test-governance-allow-assertion-change: retire legacy /compat/ioc-header-time UI test per Wave T3 plan §4 (unit-tested in packages/page)
test('a rejected future month leaves the remembered year and month intact', async ({ page }): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const period = page.locator('[data-period-filter]');
  const input = period.getByRole('combobox');
  await input.fill('2026');
  await input.press('Enter');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await input.fill('2025-12');
  await input.press('Enter');
  await expect(input).toHaveValue('2025-12');
  await input.fill('2026-12');
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await period.getByRole('button', { name: '年', exact: true }).click();
  await expect(input).toHaveValue('2026 年');
  await period.getByRole('button', { name: '月', exact: true }).click();
  await expect(input).toHaveValue('2025-12');
});
