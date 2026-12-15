// Browser invariants for detail modal/drawer widths across 1440/1920/390 viewports and modal paging.
// Spec: docs/page-metadata/components/table.md#detail-views
import { expect, test } from '@playwright/test';
import { requiredBox } from '../fixture-values';

for (const viewport of [1440, 1920, 390] as const) {
  test(`detail overlay matches width budgets at ${viewport}px for table, drawer, empty, field-only and metric triggers`, async ({
    page,
  }): Promise<void> => {
    const errors: string[] = [];
    page.on('pageerror', (error): number => errors.push(error.message));
    await page.setViewportSize({ width: viewport, height: 1000 });
    await page.goto('/pages/table-hierarchy-and-expansion#order-overview');
    const runtime = page.locator('[data-section-id="order-overview"]');
    await expect(runtime.getByRole('button', { name: '8', exact: true })).toBeVisible();

    for (const [name, surface] of [
      ['8', 'modal'],
      ['3', 'drawer'],
      ['0', 'empty'],
      ['861,000', 'fields'],
      ['订单详情 8', 'metric'],
    ] as const) {
      await runtime.getByRole('button', { name, exact: true }).click();
      const dialog = page.locator('.runtime-view').getByRole('dialog');
      await expect(dialog).toBeVisible();
      const box = requiredBox(await dialog.boundingBox());
      const target =
        surface === 'fields'
          ? Math.min(560, viewport - 48)
          : Math.min(1440, viewport * 0.9, viewport - 32);
      expect(box.width).toBeCloseTo(target, 0);
      expect(
        await dialog.evaluate((el): number => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);

      if (surface === 'modal' && viewport === 1440) {
        await dialog.getByRole('button', { name: '下一页', exact: true }).click();
        await expect(dialog).toContainText('SO-0908');
      }
      if (surface === 'modal' && viewport === 390) {
        const scroll = dialog.locator('.scroll');
        const geometry = await scroll.evaluate((el): { width: number; content: number } => ({
          width: el.clientWidth,
          content: el.scrollWidth,
        }));
        expect(geometry.content).toBeGreaterThan(geometry.width);
        await scroll.evaluate((el): void => {
          el.scrollLeft = 200;
        });
        expect(await scroll.evaluate((el): number => el.scrollLeft)).toBeGreaterThan(0);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}
