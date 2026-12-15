import { expect, test } from '@playwright/test';

const source = '/pages/navigation-source-capabilities';
const target = '/pages/navigation-target-capabilities';

test('custom callback without returnContext overrides browser history and update restores the default', async ({ page }): Promise<void> => {
  await page.goto(`${source}#ioc-default-back-source`);
  await page.locator('[data-section-id="ioc-default-back-source"]').getByRole('link', { name: /^打开默认返回页/ }).click();
  await expect(page).toHaveURL(new RegExp(`${target}(\\?|$)`));
  await expect(page.locator('[data-dashboard-back]')).toBeVisible();
  await page.evaluate((): void => {
    window.runtime.update({ document: window.pageDocument, dataGateway: window.dataGateway, navigation: { back(): void {
      document.body.dataset.customBack = 'called';
    } } });
  });
  await page.locator('[data-dashboard-back]').click();
  await expect(page.locator('body')).toHaveAttribute('data-custom-back', 'called');
  await expect(page).toHaveURL(new RegExp(`${target}(\\?|$)`));
  await page.evaluate((): void => window.runtime.update({ document: window.pageDocument, dataGateway: window.dataGateway }));
  await page.locator('[data-dashboard-back]').click();
  await expect(page).toHaveURL(new RegExp(`${source}(#ioc-default-back-source)?$`));
});
