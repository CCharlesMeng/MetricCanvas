import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { PageDocument } from '@metriccanvas/page';
import type { RuntimeHandle } from '../../src';

interface ViewSize {
  width: number;
  height: number;
}

interface CapturedView extends ViewSize {
  chartWidth: number;
  chartPixels: number;
}

type CaptureMessage =
  | { kind: 'bitmap'; bitmap: ViewSize; slices: Array<{ topMm: number }> }
  | { kind?: undefined };

declare global {
  interface Window {
    OriginalWorker: typeof Worker;
    imageFacts: CapturedView & { title?: string | null; parentStage: boolean; bg: string };
    imageLayout: ViewSize;
    fallbackView: CapturedView;
    fallbackPdfWidth: number;
    pdfBlocks: Array<{ width: number; height: number; slices: Array<{ topMm: number }> }>;
  }
}

test('导出图片使用独立文档和真实3倍图表，只下载一张可解码PNG且无父层水印', async ({
  page,
}, testInfo): Promise<void> => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e): number => errors.push(e.message));
  await page.addInitScript((): void => {
    const OriginalWorker = Worker;
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const view = document
          .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
          ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
        if (view) {
          const chart = view.querySelector<HTMLImageElement>('[data-export-chart] img');
          if (!chart) {
            throw new Error('Expected a rendered image in the export frame');
          }
          const stage = view.parentElement;
          if (!stage) {
            throw new Error('Missing report export stage');
          }
          window.imageFacts = {
            width: view.getBoundingClientRect().width,
            height: view.getBoundingClientRect().height,
            chartWidth: chart.width,
            chartPixels: chart.naturalWidth,
            title: view.querySelector('h1')?.textContent,
            parentStage: !!document.querySelector('[data-export-view]'),
            bg: getComputedStyle(stage).backgroundImage,
          };
        }
      }
    };
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/examples/report-image-download.html');
  await page.addStyleTag({
    content: [
      'body::after{content:"PORTAL WATERMARK";position:fixed;inset:0;background:#ff00ff;opacity:.35;pointer-events:none;z-index:99999}',
      '[data-export-view]::before{content:"PARENT ONLY";display:block;height:80px;background:#ff00ff}',
    ].join(' '),
  });
  await page.evaluate((): void => {
    const layer = document.createElement('div');
    layer.id = 'portal-watermark';
    layer.style.cssText =
      'position:fixed;inset:0;background:#ff00ff;opacity:.2;pointer-events:none;z-index:99998';
    document.body.append(layer);
  });
  const toolbar = page.locator('[data-report-toolbar]').first();
  await expect(toolbar.getByRole('button', { name: '导出 PDF', exact: true })).toBeVisible();
  const imageButton = toolbar.getByRole('button', { name: '导出图片', exact: true });
  await expect(imageButton).toBeVisible();
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  let downloads = 0;
  page.on('download', (): number => downloads++);
  const event = page.waitForEvent('download', { timeout: 90_000 });
  await imageButton.click();
  await expect(toolbar.locator('[data-report-pdf-download]')).toBeDisabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const download = await event;
  expect(download.suggestedFilename()).toBe('经营分析报告-2026-09.png');
  const facts = await page.evaluate((): Window['imageFacts'] => window.imageFacts);
  expect(facts.parentStage).toBe(false);
  expect(facts.bg).toBe('none');
  expect(facts.chartPixels).toBeGreaterThanOrEqual((facts.chartWidth * 3) - 1);
  await download.saveAs(testInfo.outputPath('report-image.png'));
  const bytes = await readFile((await download.path()));
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(bytes.readUInt32BE(16)).toBe(Math.ceil(facts.width * 3));
  expect(bytes.readUInt32BE(20)).toBe(Math.ceil(facts.height * 3));
  const decoded = await page.evaluate(
    async (base64): Promise<{ width: number; height: number; magenta: number }> => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${base64}`)).blob(),
      );
      const canvas = new OffscreenCanvas(image.width, 1);
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('Missing context in report-image fixture');
      }
      let magenta = 0;
      for (let y = 0; y < image.height; y += 31) {
        context.drawImage(image, 0, y, image.width, 1, 0, 0, image.width, 1);
        const row = context.getImageData(0, 0, image.width, 1).data;
        for (let x = 0; x < row.length; x += 4) {
          if (row[x] > 245 && row[x + 1] < 10 && row[x + 2] > 245) {
            magenta++;
          }
        }
      }
      const dimensions = { width: image.width, height: image.height, magenta };
      image.close();
      return dimensions;
    },
    bytes.toString('base64'),
  );
  expect(decoded.magenta).toBe(0);
  expect(decoded.width).toBe(bytes.readUInt32BE(16));
  expect(downloads).toBe(1);
  await expect(page.locator('#portal-watermark')).toHaveCount(1);
  await expect(page.locator('[data-report-export-frame], [data-report-pdf-frame]')).toHaveCount(0);
  await expect(imageButton).toBeEnabled();
  expect(errors).toEqual([]);
  await testInfo.attach('image-facts', {
    body: Buffer.from(JSON.stringify({ ...facts, ...decoded, bytes: bytes.length })),
    contentType: 'application/json',
  });
});

test('超出单块预算的完整长报告也只有一个PNG文件', async ({ page }, testInfo): Promise<void> => {
  test.setTimeout(120_000);
  await page.addInitScript((): void => {
    const Original = Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const view = document
          .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
          ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
        if (!view) {
          return;
        }
        // Pixel rulers exercise screenshot block joins without changing the author configuration.
        view.style.position = 'relative';
        const viewHeight = view.getBoundingClientRect().height;
        for (let index = 0; index * 64 < viewHeight; index++) {
          const marker = view.ownerDocument.createElement('div');
          const red = ((index * 43) + 17) % 256;
          const green = ((index * 61) + 29) % 256;
          const blue = ((index * 79) + 41) % 256;
          const color = `rgb(${red},${green},${blue})`;
          marker.style.cssText = `position:absolute;left:0;top:${index * 64}px;width:8px;height:64px;background:${color};z-index:999;`;
          view.append(marker);
        }
      }
    };
  });
  await page.goto('/examples/report-image-download.html?page=fixtures/report-png-long-export');
  let count = 0;
  page.on('download', (): number => count++);
  const pending = page.waitForEvent('download', { timeout: 90_000 });
  await page.locator('[data-report-image-download]').click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('单张长报告.png');
  await download.saveAs(testInfo.outputPath('report-image-long.png'));
  const file = await readFile((await download.path()));
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  expect(height).toBeGreaterThan(8192);
  expect(width * height).toBeGreaterThan(16_777_216);
  const scale = 3;
  const decoded = await page.evaluate(
    async ({ base64, pixelScale }): Promise<{ width: number; height: number; mismatches: number }> => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${base64}`)).blob(),
      );
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      if (!context) {
        throw new Error('Missing context in report-image fixture');
      }
      let mismatches = 0;
      // Every output row, including both sides of every screenshot block join.
      for (let y = 0; y < image.height; y++) {
        context.drawImage(image, 4, y, 1, 1, 0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        const index = Math.floor(y / (64 * pixelScale));
        if (
          pixel[0] !== ((index * 43) + 17) % 256 ||
          pixel[1] !== ((index * 61) + 29) % 256 ||
          pixel[2] !== ((index * 79) + 41) % 256
        ) {
          mismatches++;
        }
      }
      const result = { width: image.width, height: image.height, mismatches };
      image.close();
      return result;
    },
    { base64: file.toString('base64'), pixelScale: scale },
  );
  expect([decoded.width, decoded.height]).toEqual([width, height]);
  expect(decoded.mismatches).toBe(0);
  expect(count).toBe(1);
  await testInfo.attach('long-image-facts', {
    body: Buffer.from(JSON.stringify({ ...decoded, bytes: file.length, scale })),
    contentType: 'application/json',
  });
});

test('Worker失败可重试，销毁清理准备中的独立文档', async ({ page }): Promise<void> => {
  await page.addInitScript((): void => {
    const Original = Worker;
    window.OriginalWorker = Original;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.terminate();
        throw Error('PNG_WORKER_FAILURE');
      }
    };
  });
  await page.goto('/examples/report-image-download.html?page=fixtures/report-png-long-export');
  await page.locator('[data-report-image-download]').click();
  await expect(page.getByRole('alert')).toContainText('PNG_WORKER_FAILURE');
  await expect(page.locator('[data-report-image-download]')).toBeEnabled();
  await expect(page.locator('[data-report-export-frame]')).toHaveCount(0);
  await page.evaluate((): typeof Worker => (window.Worker = window.OriginalWorker));
  await page.locator('[data-report-image-download]').click();
  await expect(page.locator('[data-report-export-frame]')).toHaveCount(1);
  await page.evaluate((): void => window.runtime.destroy());
  await expect(page.locator('[data-report-export-frame], .html2canvas-container')).toHaveCount(0);
});

test('DPR2和窄容器不叠加倍率，配置3/4倍直接下载，键盘操作且文件名冻结点击时月份', async ({
  browser,
}): Promise<void> => {
  test.setTimeout(90_000);
  const context = await browser.newContext({
    deviceScaleFactor: 2,
    viewport: { width: 800, height: 800 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  try {
    await page.addInitScript((): void => {
      const Original = Worker;
      window.Worker = class extends Original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          const view = document
            .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
            ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
          if (view) {
            window.imageLayout = {
              width: view.getBoundingClientRect().width,
              height: view.getBoundingClientRect().height,
            };
          }
        }
      };
    });
    await page.goto(
      `http://127.0.0.1:${process.env.MC_EMBED_EXAMPLE_PORT ?? 4175}/examples/report-image-download.html`,
    );
    const pending = page.waitForEvent('download', { timeout: 60_000 });
    const button = page.locator('[data-report-image-download]').first();
    await button.focus();
    await page.keyboard.press('Enter');
    // A later applied filter must not change the captured filename or generated file.
    const month = page.getByRole('combobox', { name: '报告月份', exact: true });
    await month.fill('2026-08');
    await month.press('Enter');
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(
      '2026-08 经营分析报告',
    );
    const download = await pending;
    expect(download.suggestedFilename()).toBe('经营分析报告-2026-09.png');
    const bytes = await readFile((await download.path()));
    const box = await page.evaluate((): ViewSize => window.imageLayout);
    expect(bytes.readUInt32BE(16)).toBe(Math.ceil(box.width * 3));
    expect(bytes.readUInt32BE(20)).toBe(Math.ceil(box.height * 3));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const high = page.waitForEvent('download', { timeout: 60_000 });
    await page.locator('[data-report-image-download]').nth(1).click();
    const highBytes = await readFile((await (await high).path()));
    const highBox = await page.evaluate((): ViewSize => window.imageLayout);
    expect(highBytes.readUInt32BE(16)).toBe(Math.ceil(highBox.width * 4));
    expect(highBytes.readUInt32BE(20)).toBe(Math.ceil(highBox.height * 4));
  } finally {
    await context.close();
  }
});

test('同一按钮支持元数据4倍PDF，超单页画布预算时保持配置倍率', async ({ page }): Promise<void> => {
  test.setTimeout(90_000);
  await page.addInitScript((): void => {
    const Original = Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const original = this.postMessage.bind(this);
        this.postMessage = ((data: CaptureMessage, transfer: Transferable[]): void => {
          if (data.kind === 'bitmap') {
            window.pdfBlocks ??= [];
            const facts = window.pdfBlocks;
            facts.push({
              width: data.bitmap.width,
              height: data.bitmap.height,
              slices: data.slices,
            });
          }
          return original(data, transfer);
        }) as typeof this.postMessage;
      }
    };
  });
  await page.goto('/examples/report-image-download.html');
  const pending = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: '导出 PDF（4倍）', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const bytes = await readFile((await download.path()));
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  await download.saveAs(test.info().outputPath('report-pdf-4x.pdf'));
  const blocks = await page.evaluate((): Window['pdfBlocks'] => window.pdfBlocks);
  expect(blocks.length).toBeGreaterThan(1);
  expect(blocks[0].width).toBe(4800);
  expect(blocks.every((b): boolean => b.width * b.height <= 16_777_216 && b.height <= 8192)).toBe(
    true,
  );
  expect(
    blocks
      .flatMap((b): Window['pdfBlocks'][number]['slices'] => b.slices)
      .some((s): boolean => s.topMm > 0),
  ).toBe(true);
  await expect(page.locator('[data-report-export-frame]')).toHaveCount(0);
});

test('无效scale不会阻止打开，新旧配置均直接下载默认倍率', async ({ page }): Promise<void> => {
  test.setTimeout(90_000);
  await page.addInitScript((): void => {
    const Original = Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const view = document
          .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
          ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
        if (view) {
          const chart = view.querySelector<HTMLImageElement>('[data-export-chart] img');
          if (!chart) {
            throw new Error('Expected a rendered image in the fallback frame');
          }
          window.fallbackView = {
            width: view.getBoundingClientRect().width,
            height: view.getBoundingClientRect().height,
            chartWidth: chart.width,
            chartPixels: chart.naturalWidth,
          };
        }
        const original = this.postMessage.bind(this);
        this.postMessage = ((data: CaptureMessage, transfer: Transferable[]): void => {
          if (data.kind === 'bitmap' && data.slices) {
            window.fallbackPdfWidth = data.bitmap.width;
          }
          return original(data, transfer);
        }) as typeof this.postMessage;
      }
    };
  });
  await page.goto(
    '/examples/report-image-download.html?page=fixtures/report-export-scale-fallback',
  );
  await expect(page.locator('[data-report-pdf-download]')).toBeVisible();
  for (const index of [0, 1]) {
    const itemPending = page.waitForEvent('download', { timeout: 60_000 });
    await page.locator('[data-report-image-download]').nth(index).click();
    const download = await itemPending;
    const itemBytes = await readFile((await download.path()));
    expect(itemBytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const itemFacts = await page.evaluate((): CapturedView => window.fallbackView);
    expect(itemBytes.readUInt32BE(16)).toBe(Math.ceil(itemFacts.width * 3));
    expect(itemBytes.readUInt32BE(20)).toBe(Math.ceil(itemFacts.height * 3));
    expect(itemFacts.chartPixels).toBeGreaterThanOrEqual((itemFacts.chartWidth * 3) - 1);
  }
  const pending = page.waitForEvent('download', { timeout: 60_000 });
  await page.locator('[data-report-pdf-download]').click();
  const bytes = await readFile((await (await pending).path()));
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  const facts = await page.evaluate((): { width: number; bitmapWidth: number } => ({
    width: window.fallbackView.width,
    bitmapWidth: window.fallbackPdfWidth,
  }));
  expect(facts.bitmapWidth).toBe(Math.floor(facts.width * 2));
});

test('window.metric_canvas.downloadReport 与实例句柄默认 2 倍 PNG 且不重查数据，显式 completeData 才重查', async ({
  page,
}): Promise<void> => {
  await page.goto('/examples/report-image-download.html');
  await expect(page.locator('[data-report-image-download]').first()).toBeVisible();
  await page.evaluate((): void => window.runtime.destroy());
  await expect(page.evaluate((): Promise<void> => window.metric_canvas.downloadReport())).rejects.toThrow(
    '找不到可下载报告',
  );

  const mountQueryReport = (id: string, title: string): Promise<void> =>
    page.evaluate(
      ({ reportId, reportTitle }): Promise<void> => {
        const hostWindow = window as Window & { __exportQueryCounts?: Record<string, number> };
        const host = document.createElement('div');
        host.id = reportId;
        document.body.append(host);
        hostWindow.__exportQueryCounts ??= {};
        hostWindow.__exportQueryCounts[reportId] = 0;
        const dataGateway = {
          async fetchData(): Promise<{
            rows: Array<{ region: string; gmv: number }>;
            totalCount: number;
            resultScope: 'complete';
          }> {
            const counts = hostWindow.__exportQueryCounts;
            if (!counts) {
              throw new Error('Missing report query counts');
            }
            counts[reportId]++;
            return {
              rows: [{ region: '华东', gmv: 1280 }],
              totalCount: 1,
              resultScope: 'complete' as const,
            };
          },
        };
        return new Promise<void>((resolve, reject): void => {
          window.runtime = window.metric_canvas.mount(host, {
            document: {
              schemaVersion: '6.11',
              layout: 'report',
              id: reportId,
              dataSources: {
                summary: {
                  fields: {
                    region: {
                      queryField: '区域',
                      type: 'string',
                      role: 'dimension',
                      nullable: false,
                    },
                    gmv: {
                      queryField: '成交总额',
                      type: 'number',
                      role: 'measure',
                      defaultFormat: 'number-grouped',
                      nullable: false,
                    },
                  },
                  source: {
                    type: 'query',
                    query: {
                      language: 'dqe',
                      body: {
                        dsl_list: [
                          {
                            output_dims: ['区域'],
                            output_metrics: ['成交总额'],
                            filter: { dims: [], metrics: [] },
                            order: { offset: 0, limit: 10 },
                          },
                        ],
                      },
                    },
                  },
                },
              },
              sections: [
                {
                  id: 'main',
                  components: [
                    { id: 'title', type: 'reportHeader', layout: { span: 12 }, props: { title: reportTitle } },
                    {
                      id: 'summary-table',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'summary' },
                      props: {
                        title: '区域成交额',
                        columns: [{ field: 'region' }, { field: 'gmv' }],
                      },
                    },
                  ],
                },
              ],
            },
            dataGateway,
            onEvent: (event): void => {
              if (event.type === 'ready') {
                resolve();
              }
              if (event.type === 'invalid') {
                reject(new Error(JSON.stringify(event.errors)));
              }
            },
          });
        });
      },
      { reportId: id, reportTitle: title },
    );

  const queryCount = (id: string): Promise<number> =>
    page.evaluate((key): number => {
      const hostWindow = window as Window & { __exportQueryCounts?: Record<string, number> };
      return hostWindow.__exportQueryCounts?.[key] ?? 0;
    }, id);

  await mountQueryReport('primary-png-report', '默认图片报告');
  await expect(page.locator('[data-report-image-download]')).toHaveCount(0);
  await expect(page.getByText('1,280').first()).toBeVisible();
  expect(await queryCount('primary-png-report')).toBe(1);

  const [pngDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport()),
  ]);
  expect(pngDownload.suggestedFilename()).toBe('默认图片报告.png');
  const pngBytes = await readFile((await pngDownload.path()));
  expect([...pngBytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  // Default programmatic download reuses loaded screen snapshots without re-querying backend.
  expect(await queryCount('primary-png-report')).toBe(1);

  const [completeDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport({ completeData: true })),
  ]);
  expect(completeDownload.suggestedFilename()).toBe('默认图片报告.png');
  expect(await queryCount('primary-png-report')).toBe(2);

  const [pdfDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport({ format: 'pdf' })),
  ]);
  expect(pdfDownload.suggestedFilename()).toBe('默认图片报告.pdf');
  expect((await readFile((await pdfDownload.path()))).subarray(0, 5).toString()).toBe('%PDF-');
  expect(await queryCount('primary-png-report')).toBe(2);

  await mountQueryReport('second-png-report', '第二份图片报告');
  await expect(page.evaluate((): Promise<void> => window.metric_canvas.downloadReport())).rejects.toThrow(
    '请指定',
  );
  const [secondDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport('#second-png-report')),
  ]);
  expect(secondDownload.suggestedFilename()).toBe('第二份图片报告.png');
  expect([...(await readFile((await secondDownload.path()))).subarray(0, 8)]).toEqual([
    137, 80, 78, 71, 13, 10, 26, 10,
  ]);

  const [handleDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.runtime.downloadReport()),
  ]);
  expect(handleDownload.suggestedFilename()).toBe('第二份图片报告.png');
  expect([...(await readFile((await handleDownload.path()))).subarray(0, 8)]).toEqual([
    137, 80, 78, 71, 13, 10, 26, 10,
  ]);
});

test('Web Component Shadow DOM（open/nested/closed）中的选择器挂载与 PNG/PDF 导出均可解析并校验唯一性', async ({
  page,
}): Promise<void> => {
  type ShadowTestWindow = Window & {
    __makeReportDoc: (id: string, title: string) => unknown;
    __closedSlots: WeakMap<HTMLElement, HTMLDivElement>;
    __closedSlot?: HTMLDivElement;
  };
  await page.goto('/examples/report-image-download.html');
  await expect(page.locator('[data-report-image-download]').first()).toBeVisible();
  await page.evaluate((): void => {
    const win = window as unknown as ShadowTestWindow;
    window.runtime.destroy();
    const makeDoc = (id: string, title: string): PageDocument => ({
      schemaVersion: '6.11',
      layout: 'report',
      id,
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'title',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title },
            },
          ],
        },
      ],
    });
    const closedSlots = new WeakMap<HTMLElement, HTMLDivElement>();
    function slotId(host: HTMLElement): string {
      const id = host.getAttribute('slot-id');
      if (!id) {
        throw new Error('Missing slot-id on report shell');
      }
      return id;
    }
    class InnerSlot extends HTMLElement {
      connectedCallback(): void {
        if (this.shadowRoot) {
          return;
        }
        const root = this.attachShadow({ mode: 'open' });
        const slot = document.createElement('div');
        slot.id = slotId(this);
        root.append(slot);
      }
    }
    class OuterShell extends HTMLElement {
      connectedCallback(): void {
        if (this.shadowRoot) {
          return;
        }
        const root = this.attachShadow({ mode: 'open' });
        const inner = document.createElement('mc-inner-slot');
        inner.setAttribute('slot-id', slotId(this));
        root.append(inner);
      }
    }
    class ClosedShell extends HTMLElement {
      connectedCallback(): void {
        if (closedSlots.has(this)) {
          return;
        }
        const root = this.attachShadow({ mode: 'closed' });
        const slot = document.createElement('div');
        slot.id = slotId(this);
        root.append(slot);
        closedSlots.set(this, slot);
      }
    }
    customElements.define('mc-inner-slot', InnerSlot);
    customElements.define('mc-outer-shell', OuterShell);
    customElements.define('mc-closed-shell', ClosedShell);
    win.__makeReportDoc = makeDoc;
    win.__closedSlots = closedSlots;

    const openShell = document.createElement('mc-outer-shell');
    openShell.setAttribute('slot-id', 'wc-open-report');
    document.body.append(openShell);

    const closedShell = document.createElement('mc-closed-shell');
    closedShell.setAttribute('slot-id', 'wc-closed-report');
    document.body.append(closedShell);
    win.__closedSlot = closedSlots.get(closedShell);
  });

  // 1. Nested open Shadow DOM: mount by selector works, and MetricCanvas's own ShadowRoot is not matched.
  await page.evaluate(
    (): Promise<void> =>
      new Promise<void>((resolve): void => {
        const win = window as unknown as ShadowTestWindow;
        window.metric_canvas.mount('#wc-open-report', {
          document: win.__makeReportDoc('wc-open', '开放组件报告'),
          onEvent: (event): void => {
            if (event.type === 'ready') {
              resolve();
            }
          },
        });
      }),
  );
  await expect(
    page.evaluate((): RuntimeHandle => {
      const win = window as unknown as ShadowTestWindow;
      return window.metric_canvas.mount('h1', {
        document: win.__makeReportDoc('no-internal', '不应命中内部'),
      });
    }),
  ).rejects.toThrow('找不到挂载目标:h1');

  const [openPng] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport('#wc-open-report')),
  ]);
  expect(openPng.suggestedFilename()).toBe('开放组件报告.png');
  expect([...(await readFile((await openPng.path()))).subarray(0, 8)]).toEqual([
    137, 80, 78, 71, 13, 10, 26, 10,
  ]);

  const [openPdf] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReportPdf('#wc-open-report')),
  ]);
  expect(openPdf.suggestedFilename()).toBe('开放组件报告.pdf');
  expect((await readFile((await openPdf.path()))).subarray(0, 5).toString()).toBe('%PDF-');

  // 2. Closed Shadow DOM: mounted via HTMLElement, then resolved by selector for downloadReport / downloadReportPdf / update mount.
  await page.evaluate(
    (): Promise<void> =>
      new Promise<void>((resolve): void => {
        const win = window as unknown as ShadowTestWindow;
        if (!win.__closedSlot) {
          throw new Error('Missing closed report slot');
        }
        window.metric_canvas.mount(win.__closedSlot, {
          document: win.__makeReportDoc('wc-closed', '封闭组件报告'),
          onEvent: (event): void => {
            if (event.type === 'ready') {
              resolve();
            }
          },
        });
      }),
  );
  const [closedPng] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport('#wc-closed-report')),
  ]);
  expect(closedPng.suggestedFilename()).toBe('封闭组件报告.png');
  expect([...(await readFile((await closedPng.path()))).subarray(0, 8)]).toEqual([
    137, 80, 78, 71, 13, 10, 26, 10,
  ]);

  const [closedPdf] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReportPdf('#wc-closed-report')),
  ]);
  expect(closedPdf.suggestedFilename()).toBe('封闭组件报告.pdf');
  expect((await readFile((await closedPdf.path()))).subarray(0, 5).toString()).toBe('%PDF-');

  // Re-mounting by selector updates the existing closed Shadow DOM instance without duplicating roots.
  await page.evaluate(
    (): Promise<void> =>
      new Promise<void>((resolve): void => {
        const win = window as unknown as ShadowTestWindow;
        window.metric_canvas.mount('#wc-closed-report', {
          document: win.__makeReportDoc('wc-closed-v2', '封闭组件更新报告'),
          onEvent: (event): void => {
            if (event.type === 'ready') {
              resolve();
            }
          },
        });
      }),
  );
  const [updatedClosedPng] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport('#wc-closed-report')),
  ]);
  expect(updatedClosedPng.suggestedFilename()).toBe('封闭组件更新报告.png');

  // 3. Duplicate selectors across Web Components are rejected cleanly.
  await page.evaluate(
    (): Promise<void> =>
      new Promise<void>((resolve): void => {
        const win = window as unknown as ShadowTestWindow;
        const dupA = document.createElement('mc-outer-shell');
        dupA.setAttribute('slot-id', 'wc-dup');
        const dupB = document.createElement('mc-closed-shell');
        dupB.setAttribute('slot-id', 'wc-dup');
        document.body.append(dupA, dupB);
        let ready = 0;
        const done = (): void => {
          ready++;
          if (ready === 2) {
            resolve();
          }
        };
        const first = dupA.shadowRoot?.querySelector('mc-inner-slot')
          ?.shadowRoot?.querySelector<HTMLElement>('#wc-dup');
        const second = win.__closedSlots.get(dupB);
        if (!first || !second) {
          throw new Error('Expected both duplicate report slots');
        }
        window.metric_canvas.mount(first, {
          document: win.__makeReportDoc('dup-a', '重复 A'),
          onEvent: (event): void => {
            if (event.type === 'ready') {
              done();
            }
          },
        });
        window.metric_canvas.mount(second, {
          document: win.__makeReportDoc('dup-b', '重复 B'),
          onEvent: (event): void => {
            if (event.type === 'ready') {
              done();
            }
          },
        });
      }),
  );
  await expect(
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReport('#wc-dup')),
  ).rejects.toThrow('挂载目标必须唯一');
  await expect(
    page.evaluate((): RuntimeHandle => {
      const win = window as unknown as ShadowTestWindow;
      return window.metric_canvas.mount('#wc-dup', {
        document: win.__makeReportDoc('dup-c', '重复 C'),
      });
    }),
  ).rejects.toThrow('挂载目标必须唯一');
});
