import { type Locator, expect, test } from '@playwright/test';

test('colors only configured primary values and stacks primary-detail changes by default', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/layout-cards-tabs-and-i18n?section=mcvc-metrics#mcvc-metrics');
  const card = (id: string): Locator => page.locator(`[data-component="mcvc-metrics/${id}"]`);
  await expect(card('gain').locator('.row-value')).toHaveCSS('color', 'rgb(82, 196, 26)');
  await expect(card('loss').locator('.row-value')).toHaveCSS('color', 'rgb(245, 34, 45)');

  for (const id of ['flat', 'missing', 'default']) {
    await expect(card(id).locator('.row-value')).toHaveCSS('color', 'rgb(0, 0, 0)');
  }

  const changes = card('gain').locator('.changes');
  await expect(changes).toHaveCSS('flex-direction', 'column');
  await expect(changes.locator('.change-label')).toHaveText(['同比', '环比']);
  await expect(changes.locator('.change-value')).toHaveText(['>500P', '<-500P']);
  for (const label of await changes.locator('.change-label').all()) {
    await expect(label).toHaveCSS('color', 'rgb(113, 113, 122)');
  }
});

test('wraps long changes and narrow metric cards without overlap, glued deltas, or card overflow', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/preview');
  const overflowDocument = {
    schemaVersion: '6.151',
    id: 'metric-card-overflow-guard',
    layout: 'dashboard',
    dataSources: {
      edge: {
        fields: {
          rev: { type: 'number', role: 'measure', defaultFormat: 'number-2' },
          yoyPct: { type: 'number', role: 'measure', defaultFormat: 'percent-2-signed' },
          momPct: { type: 'number', role: 'measure', defaultFormat: 'percent-2-signed' },
          yoyAbs: { type: 'number', role: 'measure', defaultFormat: 'number-2-signed' },
          rate: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
        },
        source: {
          type: 'inline',
          rows: [
            {
              rev: 12345678.95,
              yoyPct: 486.75,
              momPct: -392.48,
              yoyAbs: 123456789.45,
              rate: 112.5,
            },
          ],
        },
      },
    },
    sections: [
      {
        id: 'overflow-guard',
        components: [
          {
            id: 'pd-progress',
            type: 'metricCard',
            layout: { span: 3 },
            data: { main: 'edge' },
            props: {
              variant: 'primaryDetail',
              showTrendArrows: true,
              rows: [
                {
                  label: '带进度环超长同环比',
                  valueField: 'rev',
                  changes: [
                    { label: '较去年同期累计', field: 'yoyAbs' },
                    { label: '环比', field: 'momPct' },
                  ],
                },
              ],
              progress: { valueField: 'rate', label: '完成率' },
            },
          },
          {
            id: 'stack-dual',
            type: 'metricCard',
            layout: { span: 3 },
            data: { main: 'edge' },
            props: {
              variant: 'compactStack',
              rows: [
                {
                  label: '双同环比间距防粘连测试',
                  valueField: 'rev',
                  changes: [
                    { label: '同比', field: 'yoyPct' },
                    { label: '环比', field: 'momPct' },
                  ],
                },
              ],
            },
          },
          {
            id: 'strip-two',
            type: 'metricCard',
            layout: { span: 4 },
            data: { main: 'edge' },
            props: {
              variant: 'compactStrip',
              rows: [
                {
                  label: '左列指标',
                  valueField: 'rev',
                  changes: [
                    { label: '同比', field: 'yoyPct' },
                    { label: '环比', field: 'momPct' },
                  ],
                },
                {
                  label: '右列指标',
                  valueField: 'rev',
                  changes: [{ label: '同比', field: 'yoyAbs' }],
                },
              ],
            },
          },
          {
            id: 'summary-fixed',
            type: 'metricCard',
            layout: { span: 4 },
            data: { main: 'edge' },
            props: {
              title: 'summary 自适应高度',
              variant: 'summary',
              rows: [
                {
                  label: '累计收入',
                  valueField: 'rev',
                  changes: [
                    { label: '同比', field: 'yoyAbs' },
                    { label: '环比', field: 'momPct' },
                  ],
                },
              ],
            },
          },
          {
            id: 'dual-panel',
            type: 'metricCard',
            layout: { span: 8 },
            data: { main: 'edge' },
            props: {
              title: 'dualSummary 左',
              secondaryTitle: 'dualSummary 右',
              variant: 'dualSummary',
              panelLayout: 'twoColumn',
              rows: [
                {
                  label: '年累计',
                  valueField: 'rev',
                  changes: [
                    { label: '同比', field: 'yoyPct' },
                    { label: '环比', field: 'momPct' },
                  ],
                },
              ],
              secondaryRows: [
                { label: '当月', valueField: 'rev', changes: [{ label: '同比', field: 'yoyAbs' }] },
              ],
            },
          },
        ],
      },
    ],
  };

  await page.getByLabel('Page JSON 编辑器').fill(JSON.stringify(overflowDocument));
  await expect(page.locator('[data-component="overflow-guard/dual-panel"]')).toBeVisible();

  const defects = await page.evaluate((): string[] => {
    const overlaps = (a: DOMRect, b: DOMRect): boolean =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;

    const checkCardBounds = (card: Element, id: string, found: string[]): void => {
      const cardRect = card.getBoundingClientRect();
      for (const el of card.querySelectorAll(
        '.metric-row, .value-line, .changes, .change, .progress-slot',
      )) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          continue;
        }
        if (rect.right - cardRect.right > 2) {
          found.push(`${id}:right-overflow:${el.className}`);
        }
        if (rect.bottom - cardRect.bottom > 2) {
          found.push(`${id}:bottom-overflow:${el.className}`);
        }
      }
    };

    const checkRowLayout = (row: Element, id: string, found: string[]): void => {
      const val = row.querySelector('.value-line');
      const changes = row.querySelector('.changes');
      if (
        val &&
        changes &&
        overlaps(val.getBoundingClientRect(), changes.getBoundingClientRect())
      ) {
        found.push(`${id}:value-changes-overlap`);
      }
      const items = Array.from(row.querySelectorAll('.change'));
      for (let i = 0; i < items.length - 1; i++) {
        const a = items[i].getBoundingClientRect();
        const b = items[i + 1].getBoundingClientRect();
        if (Math.abs(a.top - b.top) < 8 && b.left - a.right <= 2) {
          found.push(`${id}:changes-glued`);
        }
      }
    };

    const checkProgressCollision = (card: Element, id: string, found: string[]): void => {
      const prog = card.querySelector('.progress-slot');
      if (!prog) {
        return;
      }
      const pr = prog.getBoundingClientRect();
      for (const el of card.querySelectorAll(
        '.metric-values .value-line, .metric-values .change',
      )) {
        if (overlaps(el.getBoundingClientRect(), pr)) {
          found.push(`${id}:progress-collision`);
        }
      }
    };

    const found: string[] = [];
    for (const card of document.querySelectorAll(
      '.render-surface [data-component^="overflow-guard/"]',
    )) {
      const id = card.getAttribute('data-component') ?? 'unknown';
      checkCardBounds(card, id, found);
      for (const row of card.querySelectorAll('.metric-row')) {
        checkRowLayout(row, id, found);
      }
      checkProgressCollision(card, id, found);
    }
    return found;
  });

  expect(defects).toEqual([]);
});
