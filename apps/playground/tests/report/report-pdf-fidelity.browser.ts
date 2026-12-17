// Browser invariants for Report PDF fidelity: frozen charts, background/pseudo-elements, gradient text, continuous A4 seams and 0.5px layout parity.
// Spec: docs/report-export.md#版面与保存
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import sdtInput from '../../../../pages/business/report/sdt/commercial-sdt-efficiency-ultimate-monthly.json' with {
  type: 'json',
};
import reportDateFixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json' with {
  type: 'json',
};
import { type FixtureResult, type FixtureRow, requireFixture } from '../fixture-values';

type ExportBoxes = Array<{ id?: string; cells: Array<Record<string, number>> }>;
interface ReportBlock<Props> {
  id: string;
  type: string;
  layout: { span: number };
  data: { main: string };
  props: Props;
}
interface ExportAppearance {
  liveBg: string;
  frozenCharts: Array<{ rows: number; bars: number }>;
  exportBackgrounds: string[];
  encodedImages: string[];
}

interface SectionBounds {
  id?: string;
  cells: Array<{ left: number; top: number; width: number; height: number }>;
}

const markerFont = readFileSync(
  new URL('./fixtures/report-export-marker.woff', import.meta.url),
).toString('base64');

for (const [format, fontSource] of [
  ['pdf', 'FontFace'],
  ['png', '@font-face'],
] as const) {
  test(`Report ${format} draws bold custom glyphs from ${fontSource} at their laid-out spacing`, async ({
    page,
  }): Promise<void> => {
    await page.goto('/preview?prototype=report-date');
    await page.waitForFunction(
      (): boolean => typeof Reflect.get(window, '__mcMountPdfFixture') === 'function',
    );
    await page.evaluate(
      async ({ font, targetFormat, sourceKind }): Promise<void> => {
        // The original test font draws each 8 as a narrow solid bar with a 350/1000-em advance.
        if (sourceKind === 'FontFace') {
          const bytes = Uint8Array.from(atob(font), (character): number => character.charCodeAt(0));
          document.fonts.add(
            await new FontFace('Report Export Marker', bytes, { weight: '700' }).load(),
          );
        } else {
          const rule = document.createElement('style');
          rule.textContent = `@font-face { font-family: "Report Export Marker"; font-weight: 700; src: url(data:font/woff;base64,${font}); }`;
          document.head.append(rule);
          await document.fonts.load('700 24px "Report Export Marker"', '8888');
        }
        const mount = Reflect.get(window, '__mcMountPdfFixture') as (
          target: HTMLElement,
          input: unknown,
        ) => void;
        const host = document.createElement('div');
        host.id = 'font-fidelity';
        host.style.width = '640px';
        document.body.append(host);
        mount(host, {
          id: 'report-font-fidelity',
          layoutForm: 'report',
          dataSources: {},
          sections: [
            {
              id: 'title',
              components: [
                {
                  id: 'header',
                  type: 'reportHeader',
                  layout: { span: 12 },
                  props: {
                    title: '8888',
                    exportButtons: [{ format: targetFormat, filename: 'report-font-fidelity' }],
                  },
                },
              ],
            },
          ],
        });

        const postMessage = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (
          data: { kind?: string; bitmap?: ImageBitmap },
          ...args: unknown[]
        ): void {
          const isBitmapFrame = data.kind === 'bitmap' || data.kind === 'single';
          if (isBitmapFrame && data.bitmap && !Reflect.has(window, '__reportFontInk')) {
            const scale = targetFormat === 'pdf' ? 2 : 3;
            const canvas = document.createElement('canvas');
            canvas.width = data.bitmap.width;
            canvas.height = Math.min(data.bitmap.height, 220 * scale);
            const context = canvas.getContext('2d');
            if (!context) {
              throw Error('缺少二维绘图上下文');
            }
            context.drawImage(data.bitmap, 0, 0);
            const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const columns = new Set<number>();
            for (let pixel = 0; pixel < rgba.length; pixel += 4) {
              if (rgba[pixel] > 220 && rgba[pixel + 1] < 40 && rgba[pixel + 2] > 170) {
                columns.add((pixel / 4) % canvas.width);
              }
            }
            const sorted = [...columns].sort((left, right): number => left - right);
            Reflect.set(window, '__reportFontInk', {
              glyphs: sorted.filter(
                (column, index): boolean => index === 0 || column > sorted[index - 1] + 1,
              ).length,
              width: sorted.length ? (sorted[sorted.length - 1] - sorted[0] + 1) / scale : 0,
            });
          }
          return (postMessage as (data: unknown, ...args: unknown[]) => void).call(
            this,
            data,
            ...args,
          );
        };
      },
      { font: markerFont, targetFormat: format, sourceKind: fontSource },
    );

    const title = page.locator('#font-fidelity h1');
    await expect(title).toHaveText('8888');
    const titleWidth = await title.evaluate((element): number => {
      const content = element.closest<HTMLElement>('.page-content');
      if (!content) {
        throw Error('缺少页面内容区');
      }
      content.style.fontFamily = '"Report Export Marker", sans-serif';
      content.style.setProperty('--mc-page-title-color', '#ff00d4');
      const text = document.createRange();
      text.selectNodeContents(element);
      return text.getBoundingClientRect().width;
    });
    const download = page.waitForEvent('download');
    const attribute = format === 'pdf' ? 'data-report-pdf-download' : 'data-report-image-download';
    await page.locator(`#font-fidelity [${attribute}]`).click();
    expect((await download).suggestedFilename()).toBe(`report-font-fidelity.${format}`);
    const ink = await page.evaluate(
      (): { glyphs: number; width: number } =>
        Reflect.get(window, '__reportFontInk') as { glyphs: number; width: number },
    );
    expect(ink.glyphs).toBe(4);
    expect(Math.abs(ink.width - titleWidth)).toBeLessThanOrEqual(4);
  });
}

async function mountRuntimeExportFixture(
  page: Page,
  doc: unknown,
  width: number,
  id: string,
): Promise<void> {
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));
  await page.evaluate(
    ({ targetDoc, containerWidth, hostId }): void => {
      const mountPdf = Reflect.get(window, '__mcMountPdfFixture') as (
        target: HTMLElement,
        input: unknown,
        gw?: unknown,
      ) => {
        dispose: () => void;
        export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
      };
      const clone = structuredClone(targetDoc) as {
        sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
      };
      delete clone.sections[0].components[0].props.exportButtons;
      clone.sections[0].components[0].props.pdfExport = { label: '导出 PDF' };
      const host = document.createElement('div');
      host.id = hostId;
      const typed = clone as unknown as {
        dataSources?: Record<string, { fields?: Record<string, { type: string; label?: string }> }>;
      };
      const gateway = {
        async fetchData(_q: unknown, ctx: { dataSourceIds: string[] }): Promise<FixtureResult> {
          const fields = typed.dataSources?.[ctx.dataSourceIds[0]]?.fields ?? {};
          const row = Object.fromEntries<string | number>(
            Object.entries(fields).map(([name, field]): [string, string] | [string, number] => {
              if (field.type === 'number' || field.type === 'money') {
                return [name, 10];
              }
              return [name, name === 'time' ? '2026-05' : `${field.label ?? name} 1`];
            }),
          );
          return { rows: [row], totalCount: 1 };
        },
      };
      host.style.width = `${containerWidth}px`;
      document.body.append(host);
      Object.assign(window, { __activePdfFixture: mountPdf(host, clone, gateway) });
    },
    { targetDoc: doc, containerWidth: width, hostId: id },
  );
  await expect(page.locator(`#${id} [data-report-pdf-download]`)).toBeVisible();
}

test('report PDF freezes charts, aligns iframe background and preserves isolated pseudo-element gradients', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/preview?prototype=report-date');
  await expect(page.getByText('项目 01', { exact: false }).first()).toBeVisible();

  await page.evaluate((): void => {
    const frozenCharts: Array<{ rows: number; bars: number }> = [];
    const exportBackgrounds: string[] = [];
    const encodedImages: string[] = [];
    Object.assign(window, { __pdfAppear: { frozenCharts, exportBackgrounds, encodedImages } });
    const listenFreeze = (doc?: Document | null): void => {
      doc?.addEventListener(
        'metriccanvas:freeze-export-chart',
        (event): void => {
          const target = event.target as HTMLElement;
          const canvas = target.querySelector('canvas');
          if (!canvas) {
            throw Error('缺少图表画布');
          }
          const drawing = canvas.getContext('2d');
          if (!drawing) {
            throw Error('缺少二维绘图上下文');
          }
          const framePixels = drawing.getImageData(0, 0, canvas.width, canvas.height).data;
          let bars = 0;
          let previous = false;
          for (let x = 0; x < canvas.width; x++) {
            let colored = false;
            for (let y = 30; y < canvas.height - 45; y++) {
              const i = ((y * canvas.width) + x) * 4;
              if (
                framePixels[i + 2] > framePixels[i] + 60 &&
                framePixels[i + 2] > framePixels[i + 1] + 30 &&
                framePixels[i + 3] > 200
              ) {
                colored = true;
                break;
              }
            }
            if (colored && !previous) {
              bars++;
            }
            previous = colored;
          }
          const chart = target.closest<HTMLElement>('.bar-chart');
          if (!chart) {
            throw Error('缺少柱状图容器');
          }
          frozenCharts.push({
            rows: Number(chart.dataset.monthCount),
            bars,
          });
        },
        true,
      );
    };
    listenFreeze(document);
    document.addEventListener(
      'load',
      (event): void => {
        const frame = event.target as Element | null;
        if (frame?.tagName === 'IFRAME' && frame.hasAttribute('data-report-export-frame')) {
          const contentDoc = (frame as HTMLIFrameElement).contentDocument;
          listenFreeze(contentDoc);
          contentDoc?.addEventListener(
            'load',
            (inner): void => {
              const copy = inner.target as Element | null;
              if (copy?.tagName === 'IFRAME' && copy.hasAttribute('data-report-pdf-frame')) {
                const copyDoc = (copy as HTMLIFrameElement).contentDocument;
                listenFreeze(copyDoc);
                const view = copyDoc?.querySelector<HTMLElement>('[data-export-view]');
                if (view) {
                  exportBackgrounds.push(getComputedStyle(view).backgroundColor);
                }
              }
            },
            true,
          );
          return;
        }
        if (frame?.tagName === 'IFRAME' && frame.hasAttribute('data-report-pdf-frame')) {
          const frameDoc = (frame as HTMLIFrameElement).contentDocument;
          listenFreeze(frameDoc);
          const view = frameDoc?.querySelector<HTMLElement>('[data-export-view]');
          if (view) {
            exportBackgrounds.push(getComputedStyle(view).backgroundColor);
          }
        }
      },
      true,
    );
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      data: {
        kind?: string;
        bitmap?: ImageBitmap;
        slices?: Array<{ sourceTop: number; sourceBottom: number }>;
      },
      ...args: unknown[]
    ): void {
      if (data.kind === 'bitmap' && data.bitmap && data.slices) {
        for (const slice of data.slices) {
          const c = document.createElement('canvas');
          c.width = data.bitmap.width;
          c.height = slice.sourceBottom - slice.sourceTop;
          const drawing = c.getContext('2d');
          if (!drawing) {
            throw Error('缺少二维绘图上下文');
          }
          drawing.drawImage(
            data.bitmap,
            0,
            slice.sourceTop,
            c.width,
            c.height,
            0,
            0,
            c.width,
            c.height,
          );
          encodedImages.push(c.toDataURL('image/png'));
        }
      }
      return (originalPost as (d: unknown, ...rest: unknown[]) => void).call(this, data, ...args);
    };
  });

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 PDF', exact: true }).click();
  await download;
  const appear = await page.evaluate((): ExportAppearance => {
    const data = (
      window as unknown as {
        __pdfAppear: {
          frozenCharts: Array<{ rows: number; bars: number }>;
          exportBackgrounds: string[];
          encodedImages: string[];
        };
      }
    ).__pdfAppear;
    const content = document.querySelector('.page-content');
    if (!content) {
      throw Error('缺少页面内容区');
    }
    return {
      ...data,
      liveBg: getComputedStyle(content).backgroundColor,
    };
  });
  expect(appear.exportBackgrounds[0]).toBe(appear.liveBg);
  expect(appear.frozenCharts).toHaveLength(1);
  expect(appear.frozenCharts[0].bars).toBe(appear.frozenCharts[0].rows);

  await mountRuntimeExportFixture(page, reportDateFixture, 718, 'bg-fixture');
  await page.evaluate((): void => {
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const view = document
          .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
          ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
        if (!view || view.dataset.injectedBg) {
          return;
        }
        view.dataset.injectedBg = '1';
        view.style.cssText = 'width:718px;padding:0;margin:0';
        view.innerHTML = [
          '<style>',
          '.pdf-background-fixture{position:relative;width:718px;padding:40px 0;line-height:20px;isolation:isolate}',
          '.pdf-background-fixture::before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#dbeafe,#22c55e);z-index:-1}',
          '</style><div class="pdf-background-fixture">背景</div>',
        ].join('');
      }
    };
  });
  await expect(page.locator('#bg-fixture [data-report-pdf-download]')).toBeVisible();
  const bgDownload = page.waitForEvent('download');
  const pixels = await page.evaluate(async (): Promise<{ left: number[]; right: number[] }> => {
    const handle = (
      window as unknown as {
        __activePdfFixture: { export: (cb: (v: HTMLElement) => void) => Promise<unknown> };
      }
    ).__activePdfFixture;
    await handle.export((): void => {});
    const images = (window as unknown as { __pdfAppear: { encodedImages: string[] } }).__pdfAppear
      .encodedImages;
    const image = new Image();
    const lastImage = images.at(-1);
    if (lastImage === undefined) {
      throw Error('缺少最后一幅导出图像');
    }
    image.src = lastImage;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw Error('缺少二维绘图上下文');
    }
    ctx.drawImage(image, 0, 0);
    return {
      left: Array.from(ctx.getImageData(40, 30, 1, 1).data),
      right: Array.from(ctx.getImageData(1380, 30, 1, 1).data),
    };
  });
  await bgDownload;
  expect(pixels.left[2]).toBeGreaterThan(pixels.left[0]);
  expect(pixels.right[1]).toBeGreaterThan(pixels.right[0] + 80);
});

test('continuous SDT report pagination and 3500px A4 slice seams maintain zero pixel mismatch', async ({
  page,
}): Promise<void> => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/preview?prototype=report-date');
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));

  await page.evaluate((input): void => {
    const mountPdf = Reflect.get(window, '__mcMountPdfFixture') as (
      target: HTMLElement,
      doc: unknown,
      gw: unknown,
    ) => {
      dispose: () => void;
      export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
    };
    const host = document.createElement('div');
    host.id = 'sdt-continuous';
    host.style.width = '1200px';
    document.body.append(host);
    const typed = input as {
      dataSources: Record<string, { fields: Record<string, { type: string; label?: string }> }>;
    };
    const handle = mountPdf(host, input, {
      async fetchData(_q: unknown, ctx: { dataSourceIds: string[] }): Promise<FixtureResult> {
        const id = ctx.dataSourceIds[0];
        const fields = typed.dataSources[id].fields;
        const rows = Array.from(
          { length: id.includes('trend') ? 6 : 10 },
          (_, index): FixtureRow =>
            Object.fromEntries(
              Object.entries(fields).map(([name, field]): [string, string] | [string, number] => {
                if (field.type === 'number' || field.type === 'money') {
                  return [name, Number(((index + 1) * 0.51).toFixed(2))];
                }
                return [
                  name,
                  name === 'time'
                    ? `2026-${String(index + 5).padStart(2, '0')}`
                    : `${field.label ?? name} ${index + 1}`,
                ];
              }),
            ),
        );
        return { rows, totalCount: rows.length };
      },
    });
    Object.assign(window, { __sdtContinuous: handle });
  }, sdtInput);

  await expect(page.locator('#sdt-continuous h1')).toContainText('商务SDT');
  await page.locator('#sdt-continuous canvas').first().waitFor();
  const sdtDownload = page.waitForEvent('download');
  const sdtResult = await page.evaluate(
    async (): Promise<{
      pageCount: number;
      width: number;
      height: number;
      sections: number;
      rows: number;
    }> => {
      const handle = (
        window as unknown as {
          __sdtContinuous: {
            export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
          };
        }
      ).__sdtContinuous;
      let facts: { width: number; height: number; sections: number; rows: number } | undefined;
      const pdf = await handle.export((view): void => {
        const rect = view.getBoundingClientRect();
        facts = {
          width: rect.width,
          height: rect.height,
          sections: view.querySelectorAll('[data-section-id]').length,
          rows: view.querySelectorAll('tbody tr').length,
        };
      });
      if (!facts) {
        throw Error('导出未提供布局信息');
      }
      return { ...facts, ...pdf };
    },
  );
  await sdtDownload;
  expect(sdtResult.sections).toBe(6);
  expect(sdtResult.rows).toBeGreaterThanOrEqual(40);
  expect(sdtResult.pageCount).toBe(
    Math.ceil(sdtResult.height / Math.floor((sdtResult.width * 297) / 210)),
  );

  await page.evaluate((): void => {
    const slices: string[] = [];
    Object.assign(window, { __seamSlices: slices });
    const OriginalWorker = window.Worker;
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      data: {
        kind?: string;
        bitmap?: ImageBitmap;
        slices?: Array<{ sourceTop: number; sourceBottom: number }>;
      },
      ...args: unknown[]
    ): void {
      if (data.kind === 'bitmap' && data.bitmap && data.slices) {
        for (const slice of data.slices) {
          const c = document.createElement('canvas');
          c.width = data.bitmap.width;
          c.height = slice.sourceBottom - slice.sourceTop;
          const drawing = c.getContext('2d');
          if (!drawing) {
            throw Error('缺少二维绘图上下文');
          }
          drawing.drawImage(
            data.bitmap,
            0,
            slice.sourceTop,
            c.width,
            c.height,
            0,
            0,
            c.width,
            c.height,
          );
          slices.push(c.toDataURL('image/png'));
        }
      }
      return (originalPost as (d: unknown, ...rest: unknown[]) => void).call(this, data, ...args);
    };
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const view = document
          .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
          ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
        if (!view || view.dataset.injectedSeam) {
          return;
        }
        view.dataset.injectedSeam = '1';
        view.style.cssText = 'width:718px;height:3500px;margin:0;padding:0';
        const raster = document.createElement('canvas');
        raster.width = 718;
        raster.height = 3500;
        const ctx = raster.getContext('2d');
        if (!ctx) {
          throw Error('缺少二维绘图上下文');
        }
        for (let y = 0; y < 3500; y++) {
          ctx.fillStyle = `rgb(${y % 251},${Math.floor(y / 251) * 17},${250 - (y % 251)})`;
          ctx.fillRect(0, y, 718, 1);
        }
        Object.assign(window, { __seamRaster: raster });
        view.innerHTML = `<img src="${raster.toDataURL()}" style="display:block;width:718px;height:3500px">`;
      }
    };
  });

  const seamDownload = page.waitForEvent('download');
  const seamResult = await page.evaluate(
    async (): Promise<{ sourceRows: number; mismatch: number; pageCount: number }> => {
      const handle = (
        window as unknown as {
          __sdtContinuous: {
            export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
          };
        }
      ).__sdtContinuous;
      const pdf = await handle.export((): void => {});
      const raster = (window as unknown as { __seamRaster: HTMLCanvasElement }).__seamRaster;
      const reference = document.createElement('canvas');
      reference.width = 1436;
      reference.height = 7000;
      const drawing = reference.getContext('2d');
      if (!drawing) {
        throw Error('缺少参考绘图上下文');
      }
      drawing.drawImage(raster, 0, 0, 1436, 7000);
      const expectedPixels = drawing.getImageData(4, 0, 1, 7000).data;
      const slices = (window as unknown as { __seamSlices: string[] }).__seamSlices;
      let row = 0;
      let mismatch = 0;
      for (const url of slices) {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw Error('缺少二维绘图上下文');
        }
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(4, 0, 1, canvas.height).data;
        for (let y = 0; y < canvas.height; y++, row++) {
          if (
            [0, 1, 2].some(
              (ch): boolean => Math.abs(expectedPixels[(row * 4) + ch] - pixels[(y * 4) + ch]) > 2,
            )
          ) {
            mismatch++;
          }
        }
      }
      return { ...pdf, sourceRows: row / 2, mismatch };
    },
  );
  await seamDownload;
  expect(seamResult.sourceRows).toBe(3500);
  expect(seamResult.mismatch).toBe(0);
  expect(seamResult.pageCount).toBe(4);
});

test('runtime PDF layout preserves subpixel box alignment and gradient/parallel table fidelity', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/preview?prototype=report-date');

  const metric = (
    id: string,
    title: string,
  ): ReportBlock<{ title: string; rows: Array<{ label: string; valueField: string }> }> => ({
    id,
    type: 'metricCard',
    layout: { span: 6 },
    data: { main: 'sample' },
    props: { title, rows: [{ label: '当月', valueField: 'value' }] },
  });
  const runtimeDoc = {
    id: 'pdf-runtime-fidelity',
    schemaVersion: '6.143',
    layoutForm: 'report',
    dataSources: {
      sample: {
        fields: {
          name: { type: 'string', role: 'dimension' },
          value: { type: 'number', role: 'measure' },
        },
        source: {
          type: 'inline',
          rows: Array.from({ length: 12 }, (_, i): { name: string; value: number } => ({
            name: `${i + 1}月`,
            value: (i + 1) * 10,
          })),
        },
      },
    },
    sections: [
      {
        id: 'cover',
        container: 'plain',
        components: [
          {
            id: 'header',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: '完整呈现回归', decoration: 'shortBar' },
          },
        ],
      },
      {
        id: 'metrics',
        container: 'plain',
        components: [
          metric('short', '收入'),
          metric('long', '较长的指标名称用于检查同一行的指标卡内部行轨是否仍然保持对齐'),
        ],
      },
      {
        id: 'nested',
        container: 'card',
        components: [
          {
            id: 'composite',
            type: 'compositeCard',
            layout: { span: 12 },
            props: {
              title: '组合卡',
              components: [metric('child-a', '指标 A'), metric('child-b', '指标 B')],
            },
          },
        ],
      },
      {
        id: 'charts',
        container: 'plain',
        components: ['bar-a', 'bar-b'].map(
          (
            id,
          ): ReportBlock<{
            title: string;
            categoryField: string;
            series: Array<{ field: string; label: string }>;
          }> => ({
            id,
            type: 'barChart',
            layout: { span: 6 },
            data: { main: 'sample' },
            props: {
              title: id,
              categoryField: 'name',
              series: [{ field: 'value', label: '金额' }],
            },
          }),
        ),
      },
    ],
  };
  await mountRuntimeExportFixture(page, runtimeDoc, 1200, 'runtime-fidelity');
  await expect(page.locator('#runtime-fidelity [data-section-id="charts"] canvas')).toHaveCount(2);

  await page.evaluate((): void => {
    const factsFn = (root: HTMLElement): SectionBounds[] =>
      Array.from(root.querySelectorAll<HTMLElement>('[data-section-id]')).map(
        (section): SectionBounds => {
          const origin = section.getBoundingClientRect();
          const box = (
            el: HTMLElement,
          ): { left: number; top: number; width: number; height: number } => {
            const r = el.getBoundingClientRect();
            return {
              left: r.left - origin.left,
              top: r.top - origin.top,
              width: r.width,
              height: r.height,
            };
          };
          return {
            id: section.dataset.sectionId,
            cells: Array.from(
              section.querySelectorAll<HTMLElement>(
                '.cell,.metric-card,.composite-grid,.slot,.echart,.report-cover,.header-flow-background,h1',
              ),
            ).map(box),
          };
        },
      );
    Object.assign(window, { __runtimeFacts: factsFn });
    document.addEventListener(
      'load',
      (event): void => {
        const frame = event.target;
        if (frame instanceof HTMLIFrameElement && frame.hasAttribute('data-report-export-frame')) {
          frame.contentDocument?.addEventListener(
            'load',
            (inner): void => {
              const copy = inner.target as Element | null;
              if (copy?.tagName === 'IFRAME' && copy.hasAttribute('data-report-pdf-frame')) {
                const view = (
                  copy as HTMLIFrameElement
                ).contentDocument?.querySelector<HTMLElement>('[data-export-view]');
                if (!view) {
                  throw Error('缺少导出副本视图');
                }
                Object.assign(window, { __runtimeCopied: factsFn(view) });
              }
            },
            true,
          );
        }
      },
      true,
    );
  });

  const download = page.waitForEvent('download');
  const result = await page.evaluate(
    async (): Promise<{
      screen: ExportBoxes;
      prepared: ExportBoxes;
      copied: ExportBoxes;
      toolbarHeight: number;
    }> => {
      await document.fonts.ready;
      await new Promise((resolve): number =>
        requestAnimationFrame((): number => requestAnimationFrame(resolve)),
      );
      const factsFn = (
        window as unknown as {
          __runtimeFacts: (r: HTMLElement) => ExportBoxes;
        }
      ).__runtimeFacts;
      const source = document.querySelector<HTMLElement>('#runtime-fidelity');
      if (!source) {
        throw Error('缺少屏幕参考视图');
      }
      const screen = factsFn(source);
      const handle = (
        window as unknown as {
          __activePdfFixture: {
            export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
          };
        }
      ).__activePdfFixture;
      let prepared: ExportBoxes = [];
      await handle.export((view): void => {
        prepared = factsFn(view);
      });
      const copied = (window as unknown as { __runtimeCopied: typeof prepared }).__runtimeCopied;
      const toolbar = document.querySelector<HTMLElement>(
        '#runtime-fidelity [data-report-toolbar]',
      );
      if (!toolbar) {
        throw Error('缺少报告工具栏');
      }
      const toolbarHeight = toolbar.getBoundingClientRect().height;
      return { screen, prepared, copied, toolbarHeight };
    },
  );
  await download;

  const expectSameBoxes = (
    actual: Array<Record<string, number>>,
    expected: Array<Record<string, number>>,
  ): void => {
    expect(actual).toHaveLength(expected.length);
    for (const [idx, box] of actual.entries()) {
      for (const key of ['left', 'top', 'width', 'height']) {
        expect(Math.abs(box[key] - expected[idx][key])).toBeLessThanOrEqual(0.5);
      }
    }
  };
  expect(result.copied.map((s): string | undefined => s.id)).toEqual(
    result.prepared.map((s): string | undefined => s.id),
  );
  result.copied.forEach((sec, idx): void => expectSameBoxes(sec.cells, result.prepared[idx].cells));
  for (const id of ['cover', 'metrics', 'nested', 'charts']) {
    const scr = requireFixture(
      result.screen.find((s): boolean => s.id === id),
      '屏幕区域',
    );
    const prep = requireFixture(
      result.prepared.find((s): boolean => s.id === id),
      '导出区域',
    );
    if (id === 'cover') {
      const adjusted = scr.cells.map((box, index): { top: number; height: number } => ({
        ...box,
        top: index ? box.top - result.toolbarHeight : box.top,
        height: index ? box.height : box.height - result.toolbarHeight,
      }));
      expectSameBoxes(prep.cells, adjusted);
    } else {
      expectSameBoxes(prep.cells, scr.cells);
    }
  }
  expect(errors).toEqual([]);
});
