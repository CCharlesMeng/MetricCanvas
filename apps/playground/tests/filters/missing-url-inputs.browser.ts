import { expect, test } from '@playwright/test';

test('missing inputs keep the page, filters, empty data and unrelated static content', async ({
  page,
}): Promise<void> => {
  const requests: string[] = [];
  page.on('request', (request): void => {
    if (request.url().includes('/dsl/execute')) {
      requests.push(request.url());
    }
  });
  await page.goto('/pages/filters-region-url-and-back-hidden#missing-url-inputs');
  const section = page.locator('[data-section-id="missing-url-inputs"]');
  // @test-governance-allow-assertion-change: consolidated L2 section preserves note copy instead of duplicate L1 heading
  await expect(
    page.getByText('合成预览：移除 entity 后相关表格为空，页头、筛选与静态内容始终保留。', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(section.getByRole('heading', { name: '—：相关明细', exact: true })).toBeVisible();
  await expect(section.getByText('静态内容仍可见', { exact: true })).toBeVisible();
  await expect(section.getByText('暂无数据', { exact: true })).toBeVisible();
  await expect(section.getByText('不得复用的旧数据', { exact: true })).toHaveCount(0);
  await page
    .locator('[data-filter-id="period"]')
    .getByRole('button', { name: '季', exact: true })
    .click();
  await expect(page.locator('.error-page')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('the account page retains its three period columns while required inputs are absent', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/rep-business-result-account-detail');
  await expect(page.getByRole('heading', { name: '账号明细', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '净付费月环比', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '季', exact: true }).click();
  await expect(page.getByRole('button', { name: '净付费季环比', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '年', exact: true }).click();
  await expect(page.getByRole('button', { name: '净付费同比', exact: true })).toBeVisible();
  await expect(page.getByText('暂无数据', { exact: true })).toBeVisible();
  await expect(page.locator('.error-page')).toHaveCount(0);
});
