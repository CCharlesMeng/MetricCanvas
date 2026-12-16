import { test, expect, type Locator } from '@playwright/test';
import { readTablePresentation } from './table-presentation-fixture';

const fixture = readTablePresentation();
const viewportSections = [
  't12v-ordinary',
  't12v-forecast',
  't12v-embedded',
  't12v-compact',
  't12v-multi',
  'short',
].map(fixture.section);

async function viewportFacts(
  widget: Locator,
): Promise<{ height: number; cap: number; overflow: number; count: number }> {
  return widget.evaluate(
    (root): { height: number; cap: number; overflow: number; count: number } => {
      const scroll = root.querySelector<HTMLElement>('.scroll');
      if (!scroll) {
        throw Error('缺少滚动区');
      }
      const table = scroll.querySelector('table');
      if (!table) {
        throw Error('缺少表格');
      }
      const rows = Array.from(
        table.querySelectorAll<HTMLElement>(
          ':scope > tbody > tr:not(.row-expansion-row):not([data-pinned-top])',
        ),
      );
      const headElement = table.querySelector('thead');
      if (!headElement) {
        throw Error('缺少表头');
      }
      const head = headElement.getBoundingClientRect().height;
      const firstTwelve = rows
        .slice(0, 12)
        .reduce((sum, row): number => sum + row.getBoundingClientRect().height, 0);
      return {
        height: scroll.clientHeight,
        cap: head + firstTwelve,
        overflow: scroll.scrollHeight - scroll.clientHeight,
        count: rows.length,
      };
    },
  );
}

for (const section of viewportSections) {
  test(`${section.id}: twelve-row viewport keeps all rows reachable and the header fixed`, async ({
    page,
  }): Promise<void> => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/pages/${fixture.id}?section=${section.id}#${section.id}`);
    const widget = page.locator(
      `[data-component="${section.id}/${section.components[0].id}"] .table-widget`,
    );
    let count: number;
    if (section.id === 'short') {
      count = 10;
    } else if (section.id === 't12v-multi') {
      count = 25;
    } else {
      count = 20;
    }
    await expect(widget.locator('tbody tr')).toHaveCount(count);
    await expect
      .poll(
        async (): Promise<number> =>
          Math.abs((await viewportFacts(widget)).height - (await viewportFacts(widget)).cap),
      )
      .toBeLessThan(2);
    if (section.id === 'short') {
      expect((await viewportFacts(widget)).overflow).toBeLessThan(2);
      return;
    }
    expect((await viewportFacts(widget)).overflow).toBeGreaterThan(100);
    await widget.locator('.scroll').evaluate((scroll): void => {
      scroll.scrollTop = scroll.scrollHeight;
    });
    await expect
      .poll(
        (): Promise<number> =>
          widget.locator('.scroll').evaluate((scroll): number => scroll.scrollTop),
      )
      .toBeGreaterThan(100);
    const positions = await widget.evaluate((root): { header: number; last: number } => {
      const scrollElement = root.querySelector('.scroll');
      if (!scrollElement) {
        throw Error('缺少滚动区');
      }
      const scroll = scrollElement.getBoundingClientRect();
      const headerElement = root.querySelector('thead th');
      if (!headerElement) {
        throw Error('缺少表头');
      }
      const header = headerElement.getBoundingClientRect();
      const lastElement = root.querySelector('tbody tr:last-child');
      if (!lastElement) {
        throw Error('缺少末行');
      }
      const last = lastElement.getBoundingClientRect();
      return { header: header.top - scroll.top, last: last.bottom - scroll.bottom };
    });
    expect(Math.abs(positions.header)).toBeLessThan(2);
    expect(positions.last).toBeLessThanOrEqual(2);
    if (section.id === 't12v-multi') {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect
        .poll(
          async (): Promise<number> =>
            Math.abs((await viewportFacts(widget)).height - (await viewportFacts(widget)).cap),
        )
        .toBeLessThan(2);
    }
  });
}

test('page size, final page and search resize the viewport without truncating data', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${fixture.id}?section=t12v-ordinary#t12v-ordinary`);
  const widget = page.locator('[data-component="t12v-ordinary/t12v-ordinary-table"] .table-widget');
  for (const size of [10, 20, 50]) {
    await widget.locator('.page-size-select summary').click();
    await widget.getByRole('option', { name: String(size), exact: true }).click();
    await expect(widget.locator('tbody tr')).toHaveCount(Math.min(size, 25));
    await expect
      .poll(
        async (): Promise<number> =>
          Math.abs((await viewportFacts(widget)).height - (await viewportFacts(widget)).cap),
      )
      .toBeLessThan(2);
  }
  await widget.locator('.page-size-select summary').click();
  await widget.getByRole('option', { name: '20', exact: true }).click();
  await widget.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(widget.locator('tbody tr')).toHaveCount(5);
  await expect
    .poll(async (): Promise<number> => (await viewportFacts(widget)).overflow)
    .toBeLessThan(2);
  await widget.getByRole('searchbox').fill('客户25');
  await widget.getByRole('searchbox').press('Enter');
  await expect(widget.locator('tbody tr')).toHaveCount(1);
  await expect
    .poll(async (): Promise<number> => (await viewportFacts(widget)).overflow)
    .toBeLessThan(2);
});

test('固定表格外框能滚到最后一行，放大还原时保持高度，同行默认表仍按十二行计高', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/table-presentation-and-columns?section=tfh-comparison#tfh-comparison');
  const fixed = page.locator('[data-component="tfh-comparison/fixed"] .table-widget');
  const standard = page.locator('[data-component="tfh-comparison/tfh-default"] .table-widget');

  await expect(fixed).toHaveCSS('height', '320px');
  await expect(fixed.locator('tbody tr')).toHaveCount(20);
  await expect
    .poll(async (): Promise<number> => {
      const { height, cap } = await viewportFacts(standard);
      return Math.abs(height - cap);
    })
    .toBeLessThan(2);
  await fixed.scrollIntoViewIfNeeded();
  await fixed.locator('.scroll').evaluate((scroll): void => {
    scroll.scrollTop = scroll.scrollHeight;
  });
  await expect(fixed.getByRole('cell', { name: '记录 20', exact: true })).toBeInViewport();
  await fixed.getByRole('button', { name: '放大表格' }).click();
  await expect(fixed).toHaveCSS('height', '320px');
  await fixed.getByRole('button', { name: '还原表格' }).click();
  await expect(fixed).toHaveCSS('height', '320px');
});
