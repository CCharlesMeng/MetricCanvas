import { test, expect } from '@playwright/test';
import { requiredFixture } from '../../../../tests/fixtures/required-fixture';

test('public mount opens detail above the integrating application sidebar', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/examples/detail-overlay.html');
  const trigger = page.getByRole('button', { name: '8', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element): boolean => element.matches(':modal'))).toBe(true);
  expect(requiredFixture(await dialog.boundingBox(), 'dialog bounding box').width).toBeCloseTo(
    1296,
    0,
  );
  expect(
    await dialog.evaluate((element): boolean => element.getRootNode() instanceof ShadowRoot),
  ).toBe(true);
  await expect(dialog).toContainText('SO-0901');
  await page.screenshot({ path: '../../.scratch/detail-overlay/modal.png' });
  await page.keyboard.press('Shift+Tab');
  expect(
    await dialog.evaluate((element): boolean =>
      element.contains((element.getRootNode() as ShadowRoot).activeElement),
    ),
  ).toBe(true);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
  await page.mouse.click(40, 122);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText('侧栏点击：0');
  await expect(trigger).toBeFocused();
  await page.locator('#sidebar-action').click();
  await expect(page.locator('#status')).toHaveText('侧栏点击：1');
});

test('drawer, Escape, page updates and destroy release the document', async ({ page }): Promise<void> => {
  await page.goto('/examples/detail-overlay.html');
  const trigger = page.getByRole('button', { name: '3', exact: true });
  const dialog = page.getByRole('dialog');
  await trigger.click();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element): boolean => element.matches(':modal'))).toBe(true);
  const box = requiredFixture(await dialog.boundingBox(), 'dialog bounding box');
  expect(box.x + box.width).toBeCloseTo(requiredFixture(page.viewportSize(), 'page viewport').width, 0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.evaluate((): void => window.runtime.update({ document: window.pageDocument }));
  await expect(dialog).toBeVisible();
  await page.evaluate((): void => {
    const next = structuredClone(window.pageDocument);
    next.meta = { ...next.meta, title: `${next.meta?.title ?? ''}（已更新）` };
    window.runtime.update({ document: next });
  });
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await page.evaluate((): void => window.runtime.destroy());
  await expect(dialog).toHaveCount(0);
  await page.locator('#sidebar-action').click();
  await expect(page.locator('#status')).toHaveText('侧栏点击：1');
});
