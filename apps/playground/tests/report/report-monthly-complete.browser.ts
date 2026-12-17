import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import reportDateFixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json' with {
  type: 'json',
};
import reportFiltersFixture from '../../../../pages/capabilities/report/report-filters-and-queries.json' with {
  type: 'json',
};

test.use({ acceptDownloads: true });

async function settleCharts(charts: ReturnType<Page['locator']>): Promise<void> {
  let previous = Buffer.alloc(0);
  await expect
    .poll(
      async (): Promise<boolean> => {
        const items = await charts.all();
        const current = Buffer.concat(
          await Promise.all(
            items.map((chart): Promise<Buffer<ArrayBufferLike>> => chart.screenshot()),
          ),
        );
        const stable = current.equals(previous);
        previous = current;
        return stable;
      },
      { intervals: [250, 500], timeout: 10000 },
    )
    .toBe(true);
}

const REPORT_MONTHLY_METRICS = new Set([
  '营业收入',
  '订单数',
  '毛利率',
  '完成率',
  '毛利率变化',
  '完成率变化',
]);
const REPORT_MONTHLY_DIMS = new Set(['月份', '区域']);

test('完整月报的月份联动、响应布局与当前月份 PDF', async ({ page }, info): Promise<void> => {
  test.setTimeout(150000);
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  page.on('request', (request): void => {
    if (!request.url().includes('/dsl/execute')) {
      return;
    }
    const items = (request.postDataJSON()?.dsl_list ?? []) as Array<{
      output_metrics?: string[];
      output_dims?: string[];
    }>;
    if (
      items.some(
        (item): boolean | undefined =>
          item.output_metrics?.some((m): boolean => REPORT_MONTHLY_METRICS.has(m)) ||
          item.output_dims?.some((d): boolean => REPORT_MONTHLY_DIMS.has(d)),
      )
    ) {
      requests.push(request.url());
    }
  });
  await page.goto(
    '/pages/report-filters-and-queries?section=cover,rmc-overview,performance,regional-detail#cover',
  );
  const cover = page.locator('[data-section-id="cover"]');
  const cards = page.locator('[data-section-id="rmc-overview"] .metric-card');
  const table = page.locator('[data-component="regional-detail/regional-table"]');
  const charts = page.locator('[data-section-id="performance"] .echart');
  await expect(
    cover.getByRole('heading', { name: '2026-10 经营分析月报', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-ioc-header]')).toHaveCount(0);
  await expect(cards).toHaveCount(4);
  for (const [index, value] of ['1,186', '4,380', '22.1%', '95.6%'].entries()) {
    await expect(cards.nth(index)).toContainText(value);
  }
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await expect(charts.locator('canvas')).toHaveCount(2);
  await settleCharts(charts);
  const trend = await charts.first().screenshot({ animations: 'disabled' });

  const month = cover.getByRole('combobox', { name: '报告月份' });
  await month.fill('2026-09');
  await month.press('Enter');
  await expect(
    cover.getByRole('heading', { name: '2026-09 经营分析月报', exact: true }),
  ).toBeVisible();
  for (const [index, value] of ['1,144.6', '4,272', '21.9%', '94.2%'].entries()) {
    await expect(cards.nth(index)).toContainText(value);
  }
  await expect(table.locator('tbody tr').first()).toContainText('370.6');
  await expect(table.locator('tbody tr').last()).toContainText('204.6');
  await settleCharts(charts);
  expect(
    Buffer.compare(await charts.first().screenshot({ animations: 'disabled' }), trend),
  ).not.toBe(0);
  await page.reload();
  await expect(
    cover.getByRole('heading', { name: '2026-09 经营分析月报', exact: true }),
  ).toBeVisible();
  await expect(cards.first()).toContainText('1,144.6');

  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    await expect
      .poll(
        (): Promise<boolean> =>
          page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await settleCharts(charts);
    await page.screenshot({
      path: info.outputPath(`report-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  }
  await page.setViewportSize({ width: 1440, height: 1100 });
  const downloaded = page.waitForEvent('download', { timeout: 90000 });
  await cover.getByRole('button', { name: '下载 PDF', exact: true }).click();
  const download = await downloaded;
  const pdf = info.outputPath('report.pdf');
  await download.saveAs(pdf);
  expect(readFileSync(pdf).subarray(0, 5).toString()).toBe('%PDF-');
  expect(download.suggestedFilename()).toBe('2026-09 经营分析月报.pdf');
  expect(errors).toEqual([]);
  expect(requests).toEqual([]);
});

test('报告 PDF 与 PNG 导出在离屏捕获后冻结列显隐筛选', async ({ page }): Promise<void> => {
  test.setTimeout(120_000);
  await page.goto('/pages/report-filters-and-queries?section=cover#cover');
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));
  await page.evaluate((full): void => {
    const mountPdf = Reflect.get(window, '__mcMountPdfFixture') as (
      target: HTMLElement,
      doc: unknown,
      gw?: unknown,
    ) => { dispose: () => void };
    const container = document.createElement('div');
    container.id = 'tcvr-export-fixture';
    container.style.width = '1200px';
    document.body.append(container);
    const sections = structuredClone(
      full.sections.filter(
        (s: { id: string }): boolean =>
          s.id === 'tcvr-report-header' || s.id.startsWith('visibility-'),
      ),
    ) as Array<{ id: string; components: Array<{ type: string; props: Record<string, unknown> }> }>;
    const header = sections[0]?.components.find((c): boolean => c.type === 'reportHeader');
    if (header) {
      delete header.props.exportButtons;
      header.props.pngExport = { scale: 3 };
    }
    const scoped = {
      schemaVersion: full.schemaVersion,
      id: 'tcvr-scoped-export',
      layout: 'report',
      meta: full.meta,
      filters: full.filters.filter((f: { id: string }): boolean => f.id === 'columns'),
      dataSources: { 'tcvr-records': full.dataSources['tcvr-records'] },
      sections,
    };
    Object.assign(window, { __tcvrHandle: mountPdf(container, scoped) });
  }, reportFiltersFixture);
  const host = page.locator('#tcvr-export-fixture');
  await expect(
    host
      .locator('[data-section-id="tcvr-report-header"]')
      .getByRole('button', { name: '下载 PDF', exact: true }),
  ).toBeVisible();
  await page.evaluate((): void => {
    const columnExportFacts: Array<{ headers: string[] }> = [];
    Object.assign(window, { __columnExportFacts: columnExportFacts });
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const view = document
          .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
          ?.contentDocument?.querySelector('[data-export-view]');
        if (view) {
          columnExportFacts.push({
            headers: [...view.querySelectorAll('[data-section-id^="visibility-"] th')].map(
              (n): string => n.textContent?.trim() ?? '',
            ),
          });
        }
      }
    };
  });
  const setColumnMode = async (label: string): Promise<void> => {
    const filter = host.locator('[data-filter-id="columns"]');
    await filter.getByRole('button', { name: '列范围', exact: true }).click();
    await filter.getByRole('option', { name: label, exact: true }).click();
  };
  for (const [buttonName, magic] of [
    ['下载 PDF', '%PDF'],
    ['导出图片', 'PNG'],
  ] as const) {
    await setColumnMode('仅客户');
    const pending = page.waitForEvent('download', { timeout: 65_000 });
    await host
      .locator('[data-section-id="tcvr-report-header"]')
      .getByRole('button', { name: buttonName, exact: true })
      .click();
    await setColumnMode('完整列');
    const bytes = await readFile(await (await pending).path());
    expect(bytes.toString('utf8', 0, 5)).toContain(magic);
  }
  const facts = await page.evaluate(
    (): Array<{ headers: string[] }> =>
      (window as unknown as { __columnExportFacts: Array<{ headers: string[] }> })
        .__columnExportFacts,
  );
  expect(facts.length).toBeGreaterThanOrEqual(2);
  for (const fact of facts) {
    expect(fact.headers).toContain('客户');
    expect(fact.headers).not.toContain('项目资料');
    expect(fact.headers).not.toContain('金额');
  }
});

test('局部数据源失败且含 aiSummary 时报告仍可导出可用内容 PDF 且无残留错误控件', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/report-filters-and-queries?section=cover#cover');
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));
  await page.evaluate((fixture): void => {
    const mountPdf = Reflect.get(window, '__mcMountPdfFixture') as (
      target: HTMLElement,
      doc: unknown,
      gw: unknown,
    ) => {
      dispose: () => void;
      export: (consume: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
    };
    const host = document.createElement('div');
    host.id = 'partial-pdf-fixture';
    host.style.width = '1100px';
    document.body.append(host);
    const doc = structuredClone(fixture) as {
      schemaVersion: string;
      dataSources: Record<
        string,
        {
          source: {
            query: { body: { dsl_list: Array<{ filter: { time: { is_aggregate: boolean } } }> } };
          };
        }
      >;
      sections: Array<{
        components: Array<
          Record<string, unknown> & {
            id: string;
            data?: { main?: string };
            props: Record<string, unknown>;
          }
        >;
      }>;
    };
    doc.schemaVersion = '6.18';
    delete doc.sections[0].components[0].props.exportButtons;
    doc.dataSources.failed = structuredClone(doc.dataSources.sales);
    doc.dataSources.failed.source.query.body.dsl_list[0].filter.time.is_aggregate = true;
    doc.dataSources['failed-summary-source'] = structuredClone(doc.dataSources.failed);
    const failedTable = structuredClone(doc.sections[1].components[0]);
    failedTable.id = 'failed-table';
    if (failedTable.data) {
      failedTable.data.main = 'failed';
    }
    doc.sections[1].components.push(failedTable);
    doc.sections[1].components.unshift({
      id: 'failed-summary',
      type: 'aiSummary',
      layout: { span: 12 },
      props: {
        title: '总结',
        promptTemplate: '总结经营表现',
        relatedData: {
          failed: {
            source: 'failed-summary-source',
            description: '未取得的数据',
            fields: [{ field: 'amount', term: '金额' }],
          },
        },
      },
    });
    const handle = mountPdf(host, doc, {
      async fetchData(
        _q: unknown,
        ctx?: { dataSourceIds?: string[] },
      ): Promise<{ rows: Array<{ entry: string; amount: number }>; totalCount: number }> {
        if (ctx?.dataSourceIds?.some((id): boolean => id.startsWith('failed'))) {
          throw new Error('simulated unavailable source');
        }
        return {
          rows: Array.from({ length: 10 }, (_, i): { entry: string; amount: number } => ({
            entry: `available-${i}`,
            amount: i + 1,
          })),
          totalCount: 10,
        };
      },
    });
    Object.assign(window, { __partialHandle: handle });
  }, reportDateFixture);
  await expect(
    page.locator('#partial-pdf-fixture').getByText('available-0', { exact: true }),
  ).toBeVisible();
  const downloaded = page.waitForEvent('download', { timeout: 65_000 });
  const exportFacts = await page.evaluate(
    async (): Promise<{
      pageCount: number;
      rows: number;
      customErrors: number;
      controls: number;
      text: string;
    }> => {
      const handle = (
        window as unknown as {
          __partialHandle: {
            export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
          };
        }
      ).__partialHandle;
      let facts: { rows: number; customErrors: number; controls: number; text: string } | undefined;
      const pdf = await handle.export((view): void => {
        facts = {
          rows: view.querySelectorAll('[data-export-component="sales-table"] tbody tr').length,
          customErrors: view.querySelectorAll('[data-export-error]').length,
          controls: view.querySelectorAll('button,input,select').length,
          text: view.textContent ?? '',
        };
      });
      if (!facts) {
        throw Error('导出未提供布局信息');
      }
      return { ...facts, ...pdf };
    },
  );
  const bytes = await readFile(await (await downloaded).path());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(exportFacts.rows).toBe(10);
  expect(exportFacts.text).toContain('available-9');
  expect(exportFacts.customErrors).toBe(0);
  expect(exportFacts.controls).toBe(0);
});
