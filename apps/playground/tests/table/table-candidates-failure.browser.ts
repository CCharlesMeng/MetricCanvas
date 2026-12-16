import { expect, test } from '@playwright/test';

test('keeps header candidates usable when a comparison supplement fails', async ({ page }): Promise<void> => {
  const errors: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  await page.goto(
    '/pages/data-formats-and-compute?section=pcmpq-comparison&state=error#pcmpq-comparison',
  );
  await expect.poll((): boolean => errors.some((text): boolean => text.includes('合成去年同期补查失败'))).toBe(true);
  const table = page.locator('[data-component="pcmpq-comparison/pcmpq-comparison-table"]');
  await expect(table.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
  await expect(table.getByText('比较期数据加载或计算失败', { exact: false })).toHaveCount(0);
  const customers = table.locator('th[data-column-field="customer"]');
  await expect(customers.locator('summary')).toBeVisible();
  await customers.locator('summary').click();
  await expect(customers.getByRole('checkbox')).toHaveCount(23);
  // @test-governance-allow-assertion-change: ab4154e82d progressive retention keeps primary rows with failed supplement columns rendered as '—'
  await expect(table.locator('tbody tr').first()).toContainText('560');
  await expect(
    table.locator('tbody tr').first().getByRole('cell', { name: '—', exact: true }).first(),
  ).toBeVisible();
  await expect(customers.getByRole('checkbox', { name: 'C000023', exact: true })).toBeVisible();
  await customers.getByRole('checkbox', { name: 'C000023', exact: true }).click();
  await expect(table.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
  await expect(customers.getByRole('checkbox', { name: 'C000023', exact: true })).toBeChecked();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody tr').first()).toContainText('C000023');
  await page.screenshot({
    path: test.info().outputPath('failed-supplement-candidates.png'),
    fullPage: true,
  });
});

test('recovers through a configured header filter without injected controls', async ({ page }): Promise<void> => {
  await page.goto(
    '/pages/data-formats-and-compute?section=pcmpq-comparison&state=retry#pcmpq-comparison',
  );
  const table = page.locator('[data-component="pcmpq-comparison/pcmpq-comparison-table"]');
  await expect(table.getByRole('table')).toBeVisible();
  await expect(table.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
  await expect(table.getByText('比较期数据加载或计算失败', { exact: false })).toHaveCount(0);
  const customers = table.locator('th[data-column-field="customer"]');
  await customers.locator('summary').click();
  await expect(customers.getByRole('checkbox')).toHaveCount(23);
  await customers.getByRole('checkbox', { name: 'C000023', exact: true }).click();
  await expect(table.locator('tbody tr').first()).toContainText('C000023');
  await expect(table.getByRole('alert')).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(1);
});
