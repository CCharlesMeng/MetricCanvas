import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
const fixture: { id: string } = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/authoring/authoring-capabilities.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
declare global {
  interface Window {
    __authoringLabels: string[];
  }
}

test('multislot keys align and Tokens chart labels and real tooltips preserve raw millions', async ({
  page,
}, testInfo): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => {
    window.__authoringLabels = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      window.__authoringLabels.push(args[0]);
      return original.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`/pages/${fixture.id}#relay-multislot-presentation`);
  const table = page.locator('[data-component="relay-multislot-presentation/comparison"]');
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText(['a', '2百万', '—']);
  await expect(table.getByRole('row').nth(2).getByRole('cell')).toHaveText(['b', '3百万', '1百万']);
  const charts = page.locator('[data-section-id="presentation"] [_echarts_instance_]');
  await expect(charts).toHaveCount(2);
  await expect
    .poll((): Promise<string[]> => page.evaluate((): string[] => window.__authoringLabels))
    .toContain('2百万');
  await expect
    .poll((): Promise<string[]> => page.evaluate((): string[] => window.__authoringLabels))
    .toContain('3百万');
  for (const chart of await charts.all()) {
    await chart.hover({ position: { x: 140, y: 100 } });
    await expect(chart.getByText('2百万', { exact: true })).toBeVisible();
  }
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: testInfo.outputPath('authoring-multislot-wide.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  await expect(table.getByRole('row').nth(2).getByRole('cell')).toHaveText(['b', '3百万', '1百万']);
  await page.screenshot({
    path: testInfo.outputPath('authoring-multislot-narrow.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
