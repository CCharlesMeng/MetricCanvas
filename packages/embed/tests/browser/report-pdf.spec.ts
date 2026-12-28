declare global {
  interface Window {
    workerFacts: { created: number; terminated: number };
    pdfCapturedTitle?: string | null;
  }
}

import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

interface PdfNavigationIntent {
  kind: 'window-open' | 'link';
  href: string;
  target: string;
  download: string;
}
declare global {
  interface Window {
    __observePdfNavigation: (intent: PdfNavigationIntent) => Promise<void>;
  }
}

test('window.metric_canvas 下载对应的 Report PDF，并要求消除多实例歧义', async ({
  page,
}): Promise<void> => {
  await page.goto('/examples/report-pdf-download.html');
  await expect(page.locator('[data-report-pdf-download]').first()).toBeVisible();
  await page.evaluate((): void => window.runtime.destroy());
  await expect(
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReportPdf()),
  ).rejects.toThrow('找不到可下载 PDF');

  const mountReport = (id: string, title: string): Promise<void> =>
    page.evaluate(
      ({ reportId, reportTitle }): Promise<void> => {
        const host = document.createElement('div');
        host.id = reportId;
        document.body.append(host);
        return new Promise<void>((resolve): void => {
          window.metric_canvas.mount(host, {
            document: {
              schemaVersion: '6.11',
              layout: 'report',
              id: reportId,
              dataSources: {},
              sections: [
                {
                  id: 'main',
                  components: [
                    {
                      id: 'title',
                      type: 'reportHeader',
                      layout: { span: 12 },
                      props: { title: reportTitle },
                    },
                  ],
                },
              ],
            },
            onEvent: (event): void => {
              if (event.type === 'ready') {
                resolve();
              }
            },
          });
        });
      },
      { reportId: id, reportTitle: title },
    );

  await mountReport('primary-report', '第一份报告');
  await expect(page.locator('[data-report-pdf-download]')).toHaveCount(0);
  const [first] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReportPdf()),
  ]);
  expect(first.suggestedFilename()).toBe('第一份报告.pdf');

  await mountReport('second-report', '第二份报告');
  await expect(
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReportPdf()),
  ).rejects.toThrow('请指定');
  const [second] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((): Promise<void> => window.metric_canvas.downloadReportPdf('#second-report')),
  ]);
  expect(second.suggestedFilename()).toBe('第二份报告.pdf');
  expect((await readFile(await second.path())).subarray(0, 5).toString()).toBe('%PDF-');
});

test('集成应用通过 Embed 实例下载没有配置导出按钮的 Report PDF', async ({
  page,
}): Promise<void> => {
  await page.goto('/examples/report-pdf-download.html');
  await expect(page.locator('[data-report-pdf-download]').first()).toBeVisible();
  await page.evaluate(async (): Promise<void> => {
    window.runtime.destroy();
    const report = {
      schemaVersion: '6.11',
      layout: 'report',
      id: 'embed-pdf-api',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'title',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title: '集成应用报告' },
            },
          ],
        },
      ],
    };
    await new Promise<void>((resolve): void => {
      window.runtime = MetricCanvas.mount('#report', {
        document: report,
        onEvent: (event): void => {
          if (event.type === 'ready') {
            resolve();
          }
        },
      });
    });
    const button = document.createElement('button');
    button.textContent = '保存报告';
    const status = document.createElement('output');
    button.onclick = async (): Promise<void> => {
      try {
        await window.runtime.downloadReportPdf();
        status.textContent = '开始下载';
      } catch (error) {
        status.textContent = String(error);
      }
    };
    const main = document.querySelector('main');
    if (!main) {
      throw new Error('Missing report container');
    }
    main.prepend(button, status);
  });
  await expect(page.locator('[data-report-pdf-download]')).toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '保存报告' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('集成应用报告.pdf');
  expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe('%PDF-');
  await expect(page.locator('output')).toHaveText('开始下载');
});

test('页面配置驱动ShadowRoot里的PDF按钮和实际下载，无新窗口', async ({
  page,
  context,
}, testInfo): Promise<void> => {
  test.setTimeout(90_000);
  const navigation: PdfNavigationIntent[] = [];
  await page.exposeFunction('__observePdfNavigation', (intent: PdfNavigationIntent): void => {
    navigation.push(intent);
  });
  await page.addInitScript((): void => {
    const originalOpen = window.open;
    window.open = (...args): Window | null => {
      void window.__observePdfNavigation({
        kind: 'window-open',
        href: String(args[0] ?? ''),
        target: args[1] ?? '',
        download: '',
      });
      return originalOpen.apply(window, args);
    };
    document.addEventListener(
      'click',
      (event): void => {
        const link = event
          .composedPath()
          .find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
        if (link instanceof HTMLAnchorElement) {
          const baseTarget = link.ownerDocument.querySelector('base')?.target ?? '';
          void window.__observePdfNavigation({
            kind: 'link',
            href: link.href,
            target: link.target || baseTarget,
            download: link.download,
          });
        }
      },
      true,
    );
  });
  let popupCount = 0;
  page.on('popup', (): number => popupCount++);
  await page.goto('/examples/report-pdf-download.html');
  const buttons = page.locator('[data-report-pdf-download]');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(0)).toHaveText('下载经营报告');
  await expect(buttons.nth(1)).toHaveText('下载 PDF');
  expect(
    await buttons.first().evaluate((element): string => getComputedStyle(element).backgroundColor),
  ).toBe('rgb(255, 255, 255)');
  await expect(
    page.locator('[data-report-date-toolbar]').first().locator('input').first(),
  ).toBeVisible();
  const existingPages = context.pages();
  const originalUrl = page.url();
  const downloaded = page.waitForEvent('download');
  await buttons.first().click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe('经营分析报告-2026-09.pdf');
  const path = await download.path();
  expect(path).not.toBeNull();
  expect((await readFile(path)).subarray(0, 5).toString()).toBe('%PDF-');
  await expect(buttons.first()).toHaveText('下载经营报告');
  await expect(buttons.first()).toBeEnabled();
  await expect(page.locator('[data-report-pdf-status]')).toHaveCount(0);
  await expect(page.getByText('PDF 已生成并发起下载')).toHaveCount(0);
  await expect(page.locator('[data-report-pdf-frame]')).toHaveCount(0);
  await expect(page.locator('[data-metriccanvas-export-stage]')).toHaveCount(0);
  expect(popupCount).toBe(0);
  // Assert application navigation directly; the browser can also create its own download UI.
  await expect
    .poll(
      (): number =>
        navigation.filter(
          (intent): boolean => intent.kind === 'link' && intent.download.endsWith('.pdf'),
        ).length,
    )
    .toBe(1);
  expect(navigation.filter((intent): boolean => intent.kind === 'window-open')).toEqual([]);
  expect(navigation.filter((intent): boolean => intent.kind === 'link')).toEqual([
    {
      kind: 'link',
      href: expect.stringMatching(/^blob:/),
      target: '',
      download: '经营分析报告-2026-09.pdf',
    },
  ]);
  expect(page.url()).toBe(originalUrl);
  await testInfo.attach('pdf-browser-pages', {
    body: Buffer.from(
      JSON.stringify(
        await Promise.all(
          context
            .pages()
            .filter((candidate): boolean => !existingPages.includes(candidate))
            .map(async (candidate): Promise<{ url: string; hasOpener: boolean }> => ({
              url: candidate.url(),
              hasOpener: !!(await candidate.opener().catch((): null => null)),
            })),
        ),
        null,
        2,
      ),
    ),
    contentType: 'application/json',
  });
});

test('编码失败显示错误，恢复按钮并清理临时视图', async ({ page }): Promise<void> => {
  await page.addInitScript((): void => {
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.terminate();
        throw new Error('PDF_ENCODE_FAILURE');
      }
    };
  });
  await page.goto('/examples/report-pdf-download.html');
  const button = page.locator('[data-report-pdf-download]').first();
  await button.click();
  await expect(button).toHaveText('导出失败，重试');
  await expect(button).toHaveAttribute('title', /PDF_ENCODE_FAILURE/);
  await expect(button).toBeEnabled();
  await expect(page.locator('[data-report-pdf-frame]')).toHaveCount(0);
  await expect(page.locator('[data-metriccanvas-export-stage]')).toHaveCount(0);
});

test('导出无取消入口，重复点击不创建并行任务，实例销毁清理后台任务', async ({
  page,
}): Promise<void> => {
  await page.addInitScript((): void => {
    const OriginalWorker = Worker;
    window.workerFacts = { created: 0, terminated: 0 };
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        window.workerFacts.created++;
      }
      terminate(): void {
        window.workerFacts.terminated++;
        super.terminate();
      }
    };
  });
  await page.goto('/examples/report-pdf-download.html');
  await expect(page.locator('[data-report-pdf-cancel]')).toHaveCount(0);
  const button = page.locator('[data-report-pdf-download]').first();
  await button.click();
  await expect(button).toBeDisabled();
  await expect
    .poll((): Promise<number> => page.evaluate((): number => window.workerFacts.created))
    .toBe(1);
  await page.evaluate((): void => window.runtime.destroy());
  await expect
    .poll((): Promise<number> => page.evaluate((): number => window.workerFacts.terminated))
    .toBe(1);
  await expect(
    page.locator(
      '[data-report-pdf-frame], [data-metriccanvas-export-stage], .html2canvas-container',
    ),
  ).toHaveCount(0);
});

test('点击后月份交互继续响应，PDF标题和文件名保留点击时的月份', async ({ page }): Promise<void> => {
  await page.clock.install({ time: new Date('2026-11-15T12:00:00+08:00') });
  await page.addInitScript((): void => {
    document.addEventListener(
      'load',
      (event): void => {
        const frame = event.target;
        if (frame instanceof HTMLIFrameElement && frame.hasAttribute('data-report-export-frame')) {
          frame.contentDocument?.addEventListener(
            'load',
            (innerEvent): void => {
              const copy = innerEvent.target;
              if (
                (copy as Element)?.tagName === 'IFRAME' &&
                (copy as Element).hasAttribute('data-report-pdf-frame')
              ) {
                window.pdfCapturedTitle = (
                  copy as HTMLIFrameElement
                ).contentDocument?.querySelector('h1')?.textContent;
              }
            },
            true,
          );
        }
      },
      true,
    );
  });
  await page.goto('/examples/report-pdf-download.html');
  const month = page.getByRole('combobox', { name: '报告月份', exact: true });
  await month.fill('2026-10');
  await month.press('Enter');
  const downloaded = page.waitForEvent('download');
  await page.locator('[data-report-pdf-download]').first().click();
  await month.fill('2026-11');
  await month.press('Enter');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('2026-11 经营分析报告');
  expect((await downloaded).suggestedFilename()).toBe('经营分析报告-2026-10.pdf');
  expect(await page.evaluate((): string | null | undefined => window.pdfCapturedTitle)).toBe(
    '2026-10 经营分析报告',
  );
});

test('宿主禁止Blob Worker时明确失败并释放资源', async ({ page }): Promise<void> => {
  await page.route('**/examples/report-pdf-download.html', async (route): Promise<void> => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'Content-Security-Policy': "worker-src 'none'" },
    });
  });
  await page.goto('/examples/report-pdf-download.html');
  const button = page.locator('[data-report-pdf-download]').first();
  await button.click();
  await expect(button).toHaveText('导出失败，重试');
  await expect(button).toHaveAttribute('title', /Worker|worker-src|SecurityError/i);
  await expect(button).toBeEnabled();
  await expect(
    page.locator('[data-report-pdf-frame],[data-metriccanvas-export-stage],.html2canvas-container'),
  ).toHaveCount(0);
});
