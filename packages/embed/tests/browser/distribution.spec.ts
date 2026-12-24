import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

let copiedDist: string;
const publicPath = '/copied-project/static/metriccanvas/';
const runtimeExports = [
  'ExecutionError',
  'ExportViewError',
  'createDataInspector',
  'createDqeGateway',
  'createHeaderSharedState',
  'createLastFilterRecorder',
  'downloadReport',
  'downloadReportPdf',
  'loadExecution',
  'mount',
  'pageWatchedURLKeys',
  'prepareExecution',
  'projectNavigationInputs',
  'samePageURLInputs',
  'withOperationMapRegion',
];

test.beforeAll(async (): Promise<void> => {
  copiedDist = await mkdtemp(resolve(tmpdir(), 'metriccanvas-embed-copy-'));
  await cp(new URL('../../dist/', import.meta.url), copiedDist, { recursive: true });
});

test.afterAll(async (): Promise<void> => {
  await rm(copiedDist, { recursive: true, force: true });
});

async function serveCopiedDistribution(page: Page): Promise<void> {
  await page.route('**/copied-project/**', async (route): Promise<void> => {
    const pathname = new URL(route.request().url()).pathname;
    const file = resolve(copiedDist, pathname.slice(publicPath.length));
    if (!pathname.startsWith(publicPath) || !file.startsWith(copiedDist + sep)) {
      await route.fulfill({ status: 404 });
      return;
    }
    await route.fulfill({ path: file });
  });
  await page.route('**/distribution-host', (route): Promise<void> =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><base href="/unrelated-base/"><div id="dashboard"></div>',
    }),
  );
  await page.goto('/distribution-host');
}

test('copied ESM entry mounts synchronously and shares chunks with the global entry', async ({
  page,
}): Promise<void> => {
  const requests: string[] = [];
  page.on('request', (request): number => requests.push(new URL(request.url()).pathname));
  await serveCopiedDistribution(page);
  const exports = await page.evaluate(async (url): Promise<string[]> => {
    const runtime: typeof import('../../src') = await import(url);
    const document = {
      schemaVersion: '6.11',
      layout: 'dashboard',
      id: 'copied-distribution',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'title',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title: 'Copied runtime', decoration: 'shortBar', generatedBy: 'AI' },
            },
          ],
        },
      ],
    };
    window.runtime = runtime.mount('#dashboard', { document });
    return Object.keys(runtime).sort();
  }, `${publicPath}metriccanvas-runtime.es.js`);
  expect(exports).toEqual(runtimeExports);
  expect(await page.evaluate((): boolean => 'metric_canvas' in window)).toBe(false);
  await expect(page.getByRole('heading', { name: 'Copied runtime' }).first()).toBeVisible();
  await expectHeaderImages(page);
  const chunkRequests = requests.filter((path): boolean => path.includes('/chunks/'));
  expect(chunkRequests.length).toBeGreaterThan(5);
  expect(chunkRequests.some((path): boolean => /excel|china|world/.test(path))).toBe(false);

  await page.addScriptTag({ url: `${publicPath}metriccanvas-runtime.global.js` });
  expect(
    await page.evaluate(async (url): Promise<boolean> => {
      await MetricCanvas.ready;
      const esm: typeof import('../../src') = await import(url);
      return (
        MetricCanvas.createDataInspector === esm.createDataInspector &&
        MetricCanvas.mount === esm.mount &&
        window.metric_canvas.downloadReport === esm.downloadReport &&
        window.metric_canvas.downloadReportPdf === esm.downloadReportPdf
      );
    }, `${publicPath}metriccanvas-runtime.es.js`),
  ).toBe(true);
  expect(
    requests.filter((path): boolean => path.includes('/chunks/') && !path.includes('/global-bridge-')),
  ).toEqual(chunkRequests);
  await page.evaluate((): void => {
    window.runtime.destroy();
    window.runtime.destroy();
  });
  await expect(page.locator('[data-metriccanvas-runtime]')).toHaveCount(0);
});

async function expectHeaderImages(page: Page): Promise<void> {
  const images = page.locator('img[data-decorative-image], img[data-decorative-icon]');
  await expect(images).toHaveCount(2);
  await expect
    .poll((): Promise<boolean> =>
      images.evaluateAll((nodes): boolean =>
        nodes.every((node): boolean => {
          const image = node as HTMLImageElement;
          return (
            image.complete && image.naturalWidth > 0 && image.currentSrc.startsWith('data:image/')
          );
        }),
      ),
    )
    .toBe(true);
}

test('classic global entry resolves beside its own URL and exposes the same public API', async ({
  page,
}): Promise<void> => {
  await serveCopiedDistribution(page);
  await page.addScriptTag({ url: `${publicPath}metriccanvas-runtime.global.js` });
  const exports = await page.evaluate(async (): Promise<string[]> => {
    const runtime = await window.metric_canvas.ready;
    if (runtime !== MetricCanvas) {
      throw new Error('Global aliases must share one runtime.');
    }
    return Object.keys(runtime)
      .filter((key): boolean => key !== 'ready')
      .sort();
  });
  expect(exports).toEqual(runtimeExports);
  expect(
    await page.evaluate(async (url): Promise<boolean> => {
      const original = MetricCanvas;
      const script = document.createElement('script');
      script.src = url;
      const loaded = new Promise<void>((onLoad): void => {
        script.onload = (): void => onLoad();
      });
      document.head.append(script);
      await loaded;
      return (
        window.metric_canvas === original &&
        MetricCanvas === original &&
        MetricCanvas.ready === original.ready
      );
    }, `${publicPath}metriccanvas-runtime.global.js`),
  ).toBe(true);
  await page.evaluate((): void => {
    window.runtime = MetricCanvas.mount('#dashboard', {
      document: {
        schemaVersion: '6.11',
        layout: 'dashboard',
        id: 'global-images',
        dataSources: {},
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'title',
                type: 'reportHeader',
                layout: { span: 12 },
                props: { title: 'Global images', decoration: 'shortBar', generatedBy: 'AI' },
              },
            ],
          },
        ],
      },
    });
  });
  await expectHeaderImages(page);
  await page.evaluate((): void => window.runtime.destroy());
});

test('global ready rejects when a required chunk cannot be loaded', async ({ page }): Promise<void> => {
  await serveCopiedDistribution(page);
  await page.route('**/chunks/runtime~*.js', (route): Promise<void> => route.abort('failed'));
  const rejected = await page.evaluate(async (url): Promise<boolean> => {
    const script = document.createElement('script');
    script.src = url;
    const loaded = new Promise<void>((onLoad): void => {
      script.onload = (): void => onLoad();
    });
    document.head.append(script);
    await loaded;
    try {
      await MetricCanvas.ready;
      return false;
    } catch (error) {
      return error instanceof Error && error.message.includes('could not be loaded');
    }
  }, `${publicPath}metriccanvas-runtime.global.js`);
  expect(rejected).toBe(true);
});
