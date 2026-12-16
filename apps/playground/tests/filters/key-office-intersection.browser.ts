import { expect, test } from '@playwright/test';
import { chooseTree, closeSelection, openSelection } from '../selection-actions';

test('key office intersection follows Region immediately and preserves empty selections', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/pages/filters-key-office?key-office=true#kop-results');
  const section = page.locator('[data-section-id="kop-results"]');
  const rows = section.locator('tbody tr:not(:has(.empty-row))');
  const region = page.locator('[data-filter-id="region"]');
  const checkbox = page.getByRole('checkbox', { name: '仅看重点国代' });
  await expect(rows).toHaveCount(2);
  await chooseTree(region, '华东地区部');
  await closeSelection(region);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('上海代表处');
  await chooseTree(region, '南京代表处');
  await closeSelection(region);
  await expect(rows).toHaveCount(0);
  await expect(section).toContainText('暂无数据');
  await expect(region).toContainText('南京代表处');
  await checkbox.uncheck();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('南京代表处');
  await checkbox.check();
  await expect(rows).toHaveCount(0);
  await openSelection(region);
  await region.getByRole('button', { name: '清空Region', exact: true }).click();
  await closeSelection(region);
  await expect(rows).toHaveCount(2);
  await expect(checkbox).toBeChecked();
  expect(errors).toEqual([]);
});

test('离开仍在加载的页面后，迟到的文档不能覆盖下一次打开时的共享筛选', async ({ page }): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  let documentUrl = '';
  // 开发服务按文件名加载，生产构建按内容哈希加载。仅延迟包含目标分区的模块。
  await page.route(
    /\/(?:filters-key-office\.json|_app\/immutable\/chunks\/[^/]+\.js)(?:\?.*)?$/,
    async (route): Promise<void> => {
      if (documentUrl) {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      if ((await response.text()).includes('kop-results')) {
        documentUrl = route.request().url();
        await page.locator('.preview-page').waitFor();
      }
      await route.fulfill({ response });
    },
  );
  await page.goto('/pages/filters-key-office?key-office=true', { waitUntil: 'domcontentloaded' });
  await expect.poll((): string => documentUrl).not.toBe('');
  await page.getByRole('link', { name: 'JSON 即时预览' }).click();
  await expect(page.locator('.preview-page')).toBeVisible();

  // 等首个模块实际加载完，再通过同一应用打开没有显式选择的页面。
  await page.evaluate(async (url): Promise<void> => {
    await import(url);
  }, documentUrl);
  await page.evaluate((): void => {
    const link = document.createElement('a');
    link.href = '/pages/filters-key-office';
    document.body.append(link);
    link.click();
    link.remove();
  });
  const checkbox = page.getByRole('checkbox', { name: '仅看重点国代' });
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  expect(errors).toEqual([]);
});
