// Browser invariants for Report PDF main-thread budget (longtask < 100ms, 16ms heartbeat P95 < 100ms) and Worker bitmap slice limits.
// Spec: docs/report-export.md#执行与线程分工
import type { FixtureResult, FixtureRow } from '../fixture-values';
import { expect, test } from '@playwright/test';
import sdtInput from '../../../../pages/business/report/sdt/commercial-sdt-efficiency-ultimate-monthly.json' with {
  type: 'json',
};
import reportDateFixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json' with {
  type: 'json',
};

interface ExportMetrics {
  rows: number;
  maxLongTaskMs: number;
  bitmaps: Array<{ width: number; height: number; transfer: number }>;
  pageCount: number;
}

test('SDT multi-page PDF export keeps main-thread longtasks and frame heartbeats below 100ms across three runs', async ({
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
    host.id = 'performance-sdt';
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
    Object.assign(window, { __perfSdtHandle: handle });
  }, sdtInput);

  await page.locator('#performance-sdt canvas').first().waitFor();
  for (let run = 0; run < 3; run++) {
    const downloaded = page.waitForEvent('download');
    const result = await page.evaluate(
      async (): Promise<{
        rows: number;
        maxLongTaskMs: number;
        heartbeatP95Ms: number;
        maxHeartbeatMs: number;
        pageCount: number;
      }> => {
        const tasks: number[] = [];
        const gaps: number[] = [];
        let previous = performance.now();
        const timer = setInterval((): void => {
          const now = performance.now();
          gaps.push(now - previous);
          previous = now;
        }, 16);
        const observer = new PerformanceObserver((list): number =>
          tasks.push(...list.getEntries().map((e): number => e.duration)),
        );
        observer.observe({ type: 'longtask' });
        let rows = 0;
        try {
          const handle = (
            window as unknown as {
              __perfSdtHandle: {
                export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
              };
            }
          ).__perfSdtHandle;
          const pdf = await handle.export((view): void => {
            rows = view.querySelectorAll('tbody tr').length;
          });
          await new Promise((resolve): number =>
            requestAnimationFrame((): number => requestAnimationFrame(resolve)),
          );
          const sorted = gaps.sort((a, b): number => a - b);
          return {
            ...pdf,
            rows,
            maxLongTaskMs: Math.max(0, ...tasks),
            heartbeatP95Ms: sorted[Math.floor((sorted.length - 1) * 0.95)] ?? 0,
            maxHeartbeatMs: Math.max(0, ...gaps),
          };
        } finally {
          clearInterval(timer);
          observer.disconnect();
        }
      },
    );
    await downloaded;
    expect(result.rows).toBe(50);
    expect(result.pageCount).toBe(3);
    expect(result.maxLongTaskMs).toBeLessThan(100);
    expect(result.heartbeatP95Ms).toBeLessThan(100);
    expect(result.maxHeartbeatMs).toBeLessThan(100);
  }
  await expect(
    page.locator('[data-report-pdf-frame],[data-metriccanvas-export-stage],.html2canvas-container'),
  ).toHaveCount(0);
});

test('500-row report PDF slices within canvas area/edge limits and leaves clean DOM', async ({
  page,
}): Promise<void> => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/preview?prototype=report-date');
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcMountPdfFixture')));

  const longDoc = structuredClone(reportDateFixture) as Record<string, unknown> & {
    schemaVersion: string;
    dataSources: {
      sales: {
        fields: Record<string, Record<string, unknown>>;
        source: { type: string; query?: unknown; rows?: unknown[] };
      };
    };
    sections: Array<{ components: Array<Record<string, unknown>> }>;
  };
  longDoc.schemaVersion = '6.18';
  delete longDoc.filters;
  delete longDoc.params;
  const headerProps = { ...(longDoc.sections[0].components[0].props as Record<string, unknown>) };
  delete headerProps.exportButtons;
  delete headerProps.filterIds;
  longDoc.sections[0].components[0].props = headerProps;
  for (const field of Object.values(longDoc.dataSources.sales.fields)) {
    delete field.queryField;
  }
  longDoc.dataSources.sales.source = {
    type: 'inline',
    rows: Array.from({ length: 500 }, (_, i): { entry: string; amount: number } => ({
      entry: `项目 ${i + 1}`,
      amount: i + 1,
    })),
  };
  longDoc.sections[1].components[0].props = {
    ...(longDoc.sections[1].components[0].props as Record<string, unknown>),
    pagination: { mode: 'local', pageSize: 10 },
  };

  await page.evaluate((doc): void => {
    const mountPdf = Reflect.get(window, '__mcMountPdfFixture') as (
      target: HTMLElement,
      input: unknown,
    ) => { export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }> };
    const host = document.createElement('div');
    host.id = 'pdf-long-500';
    host.style.width = '900px';
    document.body.append(host);
    const bitmaps: Array<{ width: number; height: number; transfer: number }> = [];
    Object.assign(window, { __longPdfHandle: mountPdf(host, doc), __longPdfBitmaps: bitmaps });
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      message: { kind?: string; bitmap?: ImageBitmap },
      ...args: unknown[]
    ): void {
      if (message.kind === 'bitmap' && message.bitmap) {
        const transferList = Array.isArray(args[0]) ? args[0].length : 0;
        bitmaps.push({
          width: message.bitmap.width,
          height: message.bitmap.height,
          transfer: transferList,
        });
      }
      return (originalPost as (d: unknown, ...rest: unknown[]) => void).call(
        this,
        message,
        ...args,
      );
    };
  }, longDoc);

  await expect(page.locator('#pdf-long-500 [data-report-pdf-download]')).toBeVisible();
  const downloaded = page.waitForEvent('download');
  const facts = await page.evaluate(async (): Promise<ExportMetrics> => {
    const tasks: number[] = [];
    const observer = new PerformanceObserver((list): number =>
      tasks.push(...list.getEntries().map((e): number => e.duration)),
    );
    observer.observe({ type: 'longtask' });
    let rows = 0;
    const handle = (
      window as unknown as {
        __longPdfHandle: {
          export: (cb: (v: HTMLElement) => void) => Promise<{ pageCount: number }>;
        };
      }
    ).__longPdfHandle;
    const result = await handle.export((view): void => {
      rows = view.querySelectorAll('tbody tr').length;
    });
    await new Promise((resolve): number =>
      requestAnimationFrame((): number => requestAnimationFrame(resolve)),
    );
    observer.takeRecords();
    observer.disconnect();
    const bitmaps = (
      window as unknown as {
        __longPdfBitmaps: Array<{ width: number; height: number; transfer: number }>;
      }
    ).__longPdfBitmaps;
    return { ...result, rows, maxLongTaskMs: Math.max(0, ...tasks), bitmaps };
  });
  await downloaded;
  expect(facts.rows).toBe(500);
  expect(facts.maxLongTaskMs).toBeLessThan(100);
  expect(facts.pageCount).toBeGreaterThan(5);
  expect(facts.bitmaps.length).toBeGreaterThan(1);
  for (const bitmap of facts.bitmaps) {
    expect(bitmap.width).toBeLessThanOrEqual(8192);
    expect(bitmap.height).toBeLessThanOrEqual(8192);
    expect(bitmap.width * bitmap.height).toBeLessThanOrEqual(16_777_216);
    expect(bitmap.transfer).toBe(1);
  }
  await expect(
    page.locator('[data-report-pdf-frame],[data-metriccanvas-export-stage],.html2canvas-container'),
  ).toHaveCount(0);
});
