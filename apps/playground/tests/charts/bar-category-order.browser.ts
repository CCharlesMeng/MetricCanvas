import { readFile } from 'node:fs/promises';
import type { ChartHost, ChartAxes } from '../echart-helper';
import { expect, test, type Locator } from '@playwright/test';
import example from '../../../../packages/page/fixtures/contract-valid/bar-category-order.json' with {
  type: 'json',
};

interface CategoryState {
  categories: string[];
  values: unknown[];
  totals: Array<Array<string | number>>;
  selected: Record<string, boolean>;
  firstBar: [number, number];
}

const descending = ['B 区', 'A 区', 'C 区', 'E 区', 'D 区'];

function chartState(chart: Locator, legend?: string): Promise<CategoryState> {
  return chart.evaluate((element, targetLegend): CategoryState => {
    const instance = (element as unknown as ChartHost<ChartAxes & CategoryOptions>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    if (targetLegend) {
      instance.dispatchAction({ type: 'legendToggleSelect', name: targetLegend });
    }
    const option = instance.getOption();
    const axis = [...option.xAxis, ...option.yAxis].find(
      (item: { type: string }): boolean => item.type === 'category',
    );
    if (!axis) {
      throw new Error('Expected a category axis');
    }
    const series: Array<{
      data: unknown[];
      markPoint?: { data: Array<{ name: string; value: number }> };
    }> = option.series;
    const totals = series.flatMap(
      (item): Array<{ name: string; value: number }> => item.markPoint?.data ?? [],
    );
    return {
      categories: axis.data,
      values: series[0].data,
      totals: totals.map((point): Array<string | number> => [point.name, point.value]),
      selected: option.legend[0].selected,
      firstBar: instance.convertToPixel({ seriesIndex: 0 }, [0, 4]) as [number, number],
    };
  }, legend);
}

test('sorts each chart independently and drills into the displayed row', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(
    '/pages/charts-presentation-and-series?section=bar-category-order#bar-category-order',
  );
  const stacked = page.locator(
    '[data-component="bar-category-order/by-total"] [_echarts_instance_]',
  );
  const horizontal = page.locator(
    '[data-component="bar-category-order/by-region"] [_echarts_instance_]',
  );
  const unordered = page.locator(
    '[data-component="bar-category-order/source-order"] [_echarts_instance_]',
  );
  const totals = [
    ['B 区', 11],
    ['A 区', 11],
    ['C 区', 7],
    ['E 区', 0],
  ];
  await expect
    .poll((): Promise<CategoryState> => chartState(stacked))
    .toMatchObject({
      categories: descending,
      values: [9, 6, 3, 0, undefined],
      totals,
    });
  expect((await chartState(horizontal)).categories).toEqual([
    'A 区',
    'B 区',
    'C 区',
    'D 区',
    'E 区',
  ]);
  expect((await chartState(unordered)).categories).toEqual([
    'C 区',
    'B 区',
    'D 区',
    'A 区',
    'E 区',
  ]);

  const {
    firstBar: [x, y],
  } = await chartState(stacked);
  await stacked.click({ position: { x, y } });
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-detail-title]')).toHaveText('B 区合同明细');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await chartState(stacked, '已签');
  await expect
    .poll((): Promise<CategoryState> => chartState(stacked))
    .toMatchObject({ categories: descending, totals, selected: { 已签: false } });
});

test('previews a supported capability under an older declaration and reports actual field errors', async ({
  page,
}): Promise<void> => {
  const warnings: string[] = [];
  await page.exposeFunction('__recordBarCategoryOrderWarning', (text: string): void => {
    warnings.push(text);
  });
  await page.addInitScript((): void => {
    window.addEventListener('metriccanvas:debug-warning', (event): void => {
      const detail = (event as CustomEvent<{ message: string; details: unknown[] }>).detail;
      const parts = [detail.message, ...detail.details.map((item): string => String(item))];
      (
        window as typeof window & { __recordBarCategoryOrderWarning?: (text: string) => void }
      ).__recordBarCategoryOrderWarning?.(parts.join(' '));
    });
  });
  page.on('console', (message): void => {
    if (message.type() === 'warning') {
      warnings.push(message.text());
    }
  });
  await page.goto('/preview', { waitUntil: 'domcontentloaded' });
  const input = { ...structuredClone(example), schemaVersion: '6.131' };
  const editor = page.getByRole('textbox', { name: 'Page JSON 编辑器' });
  await expect(editor).toBeVisible();
  await editor.fill(JSON.stringify(input));
  await expect(page.getByText('可预览，发布前需修复')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('文档声明的是 6.131');
  const stacked = page.locator('[data-component="main/by-total"] [_echarts_instance_]');
  await expect(stacked).toBeVisible();
  await expect
    .poll((): Promise<CategoryState> => chartState(stacked))
    .toMatchObject({ categories: descending });
  await expect
    .poll((): boolean =>
      warnings.some((text): boolean => text.includes('PAGE_SCHEMA_CAPABILITY_FLOOR')),
    )
    .toBe(true);
  await expect(editor).toHaveValue(JSON.stringify(input));

  Object.assign(input.sections[0].components[0].props, {
    order: { field: 'missing-field', direction: 'desc' },
  });
  await editor.fill(JSON.stringify(input));
  await expect(page.getByRole('alert')).toContainText('/sections/0/components/0/props/order/field');
  await expect(page.getByText('暂时无法渲染')).toBeVisible();
  await expect(stacked).toHaveCount(0);
});

test('uses the sorted chart in PDF and PNG downloads', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(
    '/pages/charts-presentation-and-series?section=bar-category-order#bar-category-order',
  );
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));
  await page.evaluate(async (input): Promise<void> => {
    const mountPdfRuntimeFixture = Reflect.get(window, '__mcMountPdfFixture') as
      | ((
          target: HTMLElement,
          input: unknown,
        ) => {
          dispose: () => void;
          export: (consume: (view: HTMLElement) => void) => Promise<unknown>;
        })
      | undefined;
    if (!mountPdfRuntimeFixture) {
      throw Error('__mcMountPdfFixture not registered');
    }
    const host = document.createElement('div');
    host.id = 'bar-order-export-fixture';
    document.body.append(host);
    const cover = {
      id: 'cover',
      components: [
        {
          id: 'header',
          type: 'reportHeader',
          layout: { span: 12 },
          props: { title: '柱图排序导出', pngExport: { filename: 'bar-order' } },
        },
      ],
    };
    mountPdfRuntimeFixture(host, {
      ...input,
      layout: 'report',
      sections: [cover, ...input.sections],
    });
    const BrowserWorker = window.Worker;
    window.Worker = class extends BrowserWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const frame = document.querySelector<HTMLIFrameElement>('[data-report-export-frame]');
        const chart = frame?.contentDocument?.querySelector('[data-export-component="by-total"]');
        if (!chart) {
          return;
        }
        Reflect.set(window, 'barOrderExport', {
          labels: chart.querySelector('.chart-semantics')?.textContent?.trim(),
          imageWidth: chart.querySelector('img')?.naturalWidth,
        });
      }
    };
  }, example);
  const report = page.locator('#bar-order-export-fixture');
  await expect(report.locator('canvas')).not.toHaveCount(0);
  for (const [format, button, signature] of [
    ['pdf', '[data-report-pdf-download]', '25504446'],
    ['png', '[data-report-image-download]', '89504e47'],
  ]) {
    await page.evaluate((): boolean => Reflect.deleteProperty(window, 'barOrderExport'));
    const downloadEvent = page.waitForEvent('download');
    await report.locator(button).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    const file = await readFile(await download.path());
    expect(file.subarray(0, 4).toString('hex')).toBe(signature);
    const result = await page.evaluate(
      (): { labels?: string; imageWidth?: number } => Reflect.get(window, 'barOrderExport'),
    );
    expect(result.labels).toContain(descending.join(' '));
    expect(result.imageWidth).toBeGreaterThan(0);
  }
});

interface CategoryOptions {
  series: Array<{
    data: unknown[];
    markPoint?: { data: Array<{ name: string; value: number }> };
  }>;
  legend: Array<{ selected: Record<string, boolean> }>;
}
