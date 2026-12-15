import {test, expect} from '@playwright/test';

// @test-governance-allow-assertion-change: retire legacy /compat/ioc-header-demo placeholder tests per Wave T3 plan §4 (unit-tested in packages/page)
test('an explicit empty label takes precedence in an IOC enum dropdown', async ({page}): Promise<void> => {
  await page.goto('/pages/ioc-header-controls-and-map#chart-customer-series');
  const trigger = page.getByRole('button', {name: '客户分类', exact: true});
  await expect(trigger).toHaveText('全部客户分类');
  await trigger.click();
  await expect(page.getByRole('option', {name: '全选', exact: true})).toHaveAttribute('aria-selected', 'false');
});
