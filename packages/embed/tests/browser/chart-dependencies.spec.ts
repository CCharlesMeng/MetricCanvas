import { expect, test, type Page } from '@playwright/test';
import { drawingCount, presentationFixtures } from './presentation-fixtures';

function countDrawnCharts(page: Page): Promise<number> {
  return page.locator('.echart').evaluateAll(
    (charts): number =>
      charts.filter((chart): boolean | null => {
        const canvas = chart.querySelector('canvas');
        return canvas && canvas.width > 0 && canvas.height > 0;
      }).length,
  );
}

test('modular chart runtime retains declared chart variants and map overlays', async ({ page }): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  page.on('console', (message): void => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  await page.goto('/examples/inline.html');
  await page.waitForFunction((): boolean => Boolean(window.runtime));
  const names = [
    'barChart',
    'barChart-reportForecast',
    'lineChart',
    'pieChart',
    'pieChart-compactRing',
    'mapChart',
    'mapChart-regionalOverview',
  ];
  const fixtures = presentationFixtures('dashboard').filter((fixture): boolean =>
    names.includes(fixture.name),
  );
  expect(fixtures).toHaveLength(names.length);
  for (const fixture of fixtures) {
    await test.step(fixture.name, async (): Promise<void> => {
      await page.evaluate((json): void => {
        const document: unknown = JSON.parse(json);
        window.runtime.destroy();
        window.runtime = MetricCanvas.mount('#dashboard', {
          document,
          dataGateway: MetricCanvas.createDqeGateway(),
        });
      }, JSON.stringify(fixture.document));
      const expected = fixture.document.sections
        .flatMap((section): typeof section.components => section.components)
        .reduce((count, component): number => count + drawingCount(component), 0);
      await expect(page.locator('.echart')).toHaveCount(expected);
      await expect.poll((): Promise<number> => countDrawnCharts(page)).toBe(expected);
    });
  }
  expect(errors).toEqual([]);
});
