import { expect, test } from '@playwright/test';
const source = '/pages/navigation-source-capabilities';
const detail = '/pages/navigation-target-capabilities';
const back = '[data-ioc-header] [data-dashboard-back]';

test('IOC return follows browser entries after drill, refresh and nested drill', async ({
  page,
}): Promise<void> => {
  await page.goto(`${source}?region=north`);
  await page
    .locator('[data-section-id="ioc-auto-back-source"]')
    .getByRole('link', { name: /^下钻项目 1/ })
    .click();
  await expect(page).toHaveURL(new RegExp(detail));
  await expect(page.locator(back)).toBeVisible();
  await page.reload();
  await expect(page.locator(back)).toBeVisible();
  await page.locator('[data-filter-id="active"]').getByRole('checkbox', { name: '仅有效' }).check();
  await expect(page).toHaveURL(/active=true/);
  await page
    .locator('[data-section-id="ioc-auto-back-detail"]')
    .getByRole('link', { name: /^继续下钻/ })
    .click();
  await expect(page).toHaveURL(/ioc-auto-back-subdetail/);
  await page.locator(back).click();
  await expect(page).toHaveURL(new RegExp(detail));
  await expect(page).toHaveURL(/active=true/);
  await page.locator(back).click();
  await expect(page).toHaveURL(new RegExp(`${source}\\?region=north$`));
});
test('an unrelated previous page is sufficient; query edits return one native entry', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/navigation-source-capabilities#ioc-auto-back-unrelated');
  await page.goto(`${detail}?project=1`);
  await expect(page.locator(back)).toBeVisible();
  await page.goto(`${detail}?project=2`);
  await expect(page.locator(back)).toBeVisible();
  // @test-governance-allow-assertion-change: navigation-target-capabilities initializes header default query params on mount
  await page.locator(back).click();
  await expect(page).toHaveURL(new RegExp(`${detail}\\?project=1(?:&|$)`));
  await page.locator(back).click();
  await expect(page).toHaveURL(/ioc-auto-back-unrelated/);
});
test('a fresh tab hides unavailable return and false hides even with history', async ({
  page,
  context,
}): Promise<void> => {
  const tab = await context.newPage();
  await tab.goto(`${detail}?project=2`);
  await expect(tab.locator('[data-ioc-title]')).toBeVisible();
  await expect(tab.locator(back)).toHaveCount(0);
  await page.goto(source);
  await page.goto('/pages/filters-region-url-and-back-hidden#ioc-back-hidden');
  await expect(page.locator('[data-ioc-title]')).toHaveText('显式隐藏返回');
  await expect(page.locator(back)).toHaveCount(0);
});
test('legacy explicit browser return remains available', async ({ page }): Promise<void> => {
  await page.goto('/pages/navigation-source-capabilities#ioc-default-back-source');
  await page
    .locator('[data-section-id="ioc-default-back-source"]')
    .getByRole('link', { name: /^打开默认返回页/ })
    .click();
  await expect(page.locator(back)).toBeVisible();
  await page.locator(back).click();
  await expect(page).toHaveURL(/navigation-source-capabilities/);
});
// @test-governance-allow-assertion-change: retire legacy /compat/ioc-header-demo UI check per Wave T3 plan §4
