// Browser invariants for chart constant values, emptyBehavior, hover tooltips and frozen PDF export charts.
// Spec: docs/page-metadata/components/chart.md#constant-values
import { expect, test, type Locator } from '@playwright/test';
import sample from '../../../../packages/page/fixtures/contract-valid/chart-constant-values-page.json' with {
  type: 'json',
};
import { requiredBox } from '../fixture-values';

async function drawnPixels(canvas: Locator): Promise<number> {
  return canvas.evaluate((node): number => {
    const canvasEl = node as HTMLCanvasElement;
    const drawing = canvasEl.getContext('2d');
    if (!drawing) {
      throw Error('缺少二维绘图上下文');
    }
    const bytes = drawing.getImageData(0, 0, canvasEl.width, canvasEl.height).data;
    let count = 0;
    for (let i = 0; i < bytes.length; i += 16) {
      if (bytes[i + 3] > 0 && Math.min(bytes[i], bytes[i + 1], bytes[i + 2]) < 230) {
        count++;
      }
    }
    return count;
  });
}

test('constant chart series render canvases, tooltips, responsive layouts and frozen PDF export', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  const dqeRequests: Array<{ dims: string[]; metrics: string[] }> = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  page.on('request', (request): void => {
    if (!request.url().includes('/dsl/execute') || request.method() !== 'POST') {
      return;
    }
    const body = request.postDataJSON() as {
      dsl_list?: Array<{ output_dims?: string[]; output_metrics?: string[] }>;
    } | null;
    for (const item of body?.dsl_list ?? []) {
      dqeRequests.push({ dims: item.output_dims ?? [], metrics: item.output_metrics ?? [] });
    }
  });

  await page.goto('/pages/charts-presentation-and-series?section=constv-charts#constv-charts');
  const component = (id: string): Locator => page.locator(`[data-component="constv-charts/${id}"]`);
  await expect(component('gauge').locator('strong')).toHaveText('2个');
  await expect(component('gauge-empty-default').locator('strong')).toHaveText('—');
  await expect(component('gauge-empty-show').locator('strong')).toHaveText('2');
  await expect(component('zero').locator('strong')).toHaveText('0');
  await expect(component('map-summary')).toContainText('固定目标');

  for (const id of [
    'constv-line',
    'constv-mixed',
    'constv-horizontal',
    'constv-stacked',
    'area',
    'constv-pie',
    'ring',
    'constv-map',
    'map-summary',
    'empty-line',
  ]) {
    const canvas = component(id).locator('canvas').first();
    await expect(canvas).toBeAttached();
    await expect.poll((): Promise<number> => drawnPixels(canvas)).toBeGreaterThan(10);
  }

  const lineCanvas = component('constv-line').locator('canvas').first();
  const box = requiredBox(await lineCanvas.boundingBox());
  await lineCanvas.hover({ position: { x: box.width / 2, y: box.height / 2 } });
  await expect(component('constv-line')).toContainText('基线');
  await expect(component('constv-line')).toContainText('2');

  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(component('gauge').locator('strong')).toHaveText('2个');
    await expect
      .poll(
        (): Promise<boolean> =>
          page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  const initialRequests = [...dqeRequests];
  expect(
    initialRequests.every(
      (item): boolean =>
        !item.dims.some((d): boolean => d.includes('constv')) &&
        !item.metrics.some((m): boolean => m.includes('constv')),
    ),
  ).toBe(true);
  dqeRequests.length = 0;
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));
  await page.evaluate((doc): void => {
    const mountPdf = Reflect.get(window, '__mcMountPdfFixture') as (
      target: HTMLElement,
      doc: unknown,
    ) => { export: (cb: (v: HTMLElement) => void) => Promise<unknown> };
    const target = document.createElement('div');
    target.id = 'constant-export';
    target.style.width = '1200px';
    document.body.append(target);
    const included = new Set([
      'line',
      'mixed',
      'pie',
      'map',
      'gauge',
      'gauge-empty-default',
      'gauge-empty-show',
    ]);
    const report = {
      ...doc,
      layout: 'report',
      id: 'chart-constant-export',
      sections: [
        {
          id: 'cover',
          components: [
            {
              id: 'header',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title: '常量图表导出验证' },
            },
          ],
        },
        {
          ...doc.sections[0],
          components: doc.sections[0].components.filter((c): boolean => included.has(c.id)),
        },
      ],
    };
    Object.assign(window, { __constantExport: mountPdf(target, report) });
  }, sample);

  await expect(page.locator('#constant-export [data-component="charts/gauge"] strong')).toHaveText(
    '2个',
  );
  const download = page.waitForEvent('download');
  const exported = await page.evaluate(
    async (): Promise<{
      gauge?: string | null;
      empty?: string | null;
      show?: string | null;
      chartImages: number;
    }> => {
      const handle = (
        window as unknown as {
          __constantExport: { export: (cb: (v: HTMLElement) => void) => Promise<unknown> };
        }
      ).__constantExport;
      let values: {
        gauge?: string | null;
        empty?: string | null;
        show?: string | null;
        chartImages: number;
      } = { chartImages: 0 };
      await handle.export((view): void => {
        const text = (id: string): string | undefined =>
          view.querySelector(`[data-component="charts/${id}"] strong`)?.textContent;
        values = {
          gauge: text('gauge'),
          empty: text('gauge-empty-default'),
          show: text('gauge-empty-show'),
          chartImages: view.querySelectorAll('.echart img').length,
        };
      });
      return values;
    },
  );
  await download;
  expect(exported).toMatchObject({ gauge: '2个', empty: '—', show: '2' });
  expect(exported.chartImages).toBeGreaterThanOrEqual(4);
  expect(dqeRequests).toEqual([]);
  expect(errors).toEqual([]);
});
