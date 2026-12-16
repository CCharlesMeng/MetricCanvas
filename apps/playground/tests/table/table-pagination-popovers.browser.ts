import { expect, test } from '@playwright/test';
import { requiredBox } from '../fixture-values';

test.beforeEach(async ({ page }): Promise<void> => {
  await page.goto('/pages/table-presentation-and-columns?section=table-pagination-popovers');
  await expect(
    page.locator('[data-component="table-pagination-popovers/tpp-records-table"] tbody tr'),
  ).toHaveCount(1, { timeout: 15_000 });
});

test('page size remains available after sixteen pages become one', async ({
  page,
}): Promise<void> => {
  const table = page.locator('[data-component="table-pagination-popovers/tpp-records-table"]');
  await table.getByLabel('每页 1 条', { exact: true }).click();
  await table.getByRole('option', { name: '20', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(16);
  await expect(table.getByLabel('每页 20 条', { exact: true })).toBeVisible();
  await table.getByLabel('每页 20 条', { exact: true }).click();
  await table.getByRole('option', { name: '10', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(10);
  await expect(table.getByLabel('每页 10 条', { exact: true })).toBeVisible();
});

for (const edge of ['start', 'end'] as const) {
  test(`page size menu flips at viewport ${edge}`, async ({ page }): Promise<void> => {
    await page.setViewportSize({ width: 800, height: 480 });
    const trigger = page
      .locator('[data-component="table-pagination-popovers/tpp-records-table"]')
      .getByLabel('每页 1 条', { exact: true });
    await page.locator('body').evaluate((body): void => {
      body.style.paddingTop = '200vh';
      body.style.paddingBottom = '200vh';
    });
    await expect
      .poll(async (): Promise<boolean> => {
        const minTop = await trigger.evaluate((element, block): number => {
          element.scrollIntoView({ block });
          if (block !== 'start') {
            return 0;
          }
          const header = document.querySelector<HTMLElement>(
            '[data-ioc-floating="true"], header[data-ioc-native-sticky], header',
          );
          const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
          if (headerBottom > 0) {
            window.scrollBy(0, element.getBoundingClientRect().top - headerBottom - 4);
          }
          return headerBottom;
        }, edge);
        const box = await trigger.boundingBox();
        return (
          !!box &&
          (edge === 'start'
            ? box.y >= minTop && box.y <= minTop + 8
            : box.y + box.height >= 475 && box.y + box.height <= 481)
        );
      })
      .toBe(true);
    await trigger.click();
    const menu = page.getByRole('listbox', { name: '每页显示数量' });
    await expect(menu).toBeVisible();
    await expect
      .poll(async (): Promise<boolean> => {
        const rect = await menu.boundingBox();
        return !!rect && rect.y >= 7 && rect.y + rect.height <= 473;
      })
      .toBe(true);
    const anchor = requiredBox(await trigger.boundingBox());
    const panel = requiredBox(await menu.boundingBox());
    if (edge === 'start') {
      expect(panel.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
    } else {
      expect(panel.y + panel.height).toBeLessThanOrEqual(anchor.y);
    }
    await page.keyboard.press('Escape');
    await expect(menu).not.toBeVisible();
    await expect(trigger).toBeFocused();
  });
}
