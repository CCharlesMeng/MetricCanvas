import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator } from '@playwright/test';
import { requireFixture } from '../fixture-values';

interface TextLayout {
  width: number;
  clientWidth: number;
  scrollWidth: number;
  overflow: string;
  textOverflow: string;
  whiteSpace: string;
}

const ExcelJS: typeof import('../../../../packages/engine/node_modules/exceljs') = createRequire(
  import.meta.url,
)('../../../../packages/engine/node_modules/exceljs');
interface OpinionRow {
  id: string;
  opinion: string | null;
}

const fixture: {
  id: string;
  dataSources: { opinions: { source: { rows: OpinionRow[] } } };
} = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/table/table-presentation-and-columns.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const sourceRows = fixture.dataSources.opinions.source.rows;
const longText = requireFixture(sourceRows[0].opinion, '首行意见');
const shortText = requireFixture(
  sourceRows.find((row): boolean => row.id === '未配置导航')?.opinion,
  '未配置行意见',
);

async function textMetrics(cell: Locator): Promise<TextLayout> {
  return cell.locator('.cell-text').evaluate(
    (element): TextLayout => ({
      width: element.getBoundingClientRect().width,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      overflow: getComputedStyle(element).overflow,
      textOverflow: getComputedStyle(element).textOverflow,
      whiteSpace: getComputedStyle(element).whiteSpace,
    }),
  );
}

async function hoverText(text: Locator): Promise<void> {
  // Center the value below the sticky page header before moving the pointer.
  await text.evaluate((element): void => element.scrollIntoView({ block: 'center' }));
  await text
    .page()
    .evaluate(
      (): Promise<void> =>
        new Promise<void>((resolve): number =>
          requestAnimationFrame((): number => requestAnimationFrame((): void => resolve())),
        ),
    );
  await text.hover();
}

for (const id of [
  'tlt-default',
  'embedded',
  'forecast-matrix',
  'report-compact',
  'link-fallback',
]) {
  test(`${id}: plain text has width, truncates overflow, reveals full text and exports it`, async ({
    page,
  }): Promise<void> => {
    await page.goto(`/pages/${fixture.id}?section=table-long-text#table-long-text`);
    const table = page.locator(`[data-component="table-long-text/${id}"]`);
    const longCell = table.locator('tbody tr').first().locator('td[data-column-field="opinion"]');
    const longValue = longCell.locator('.cell-text');
    await expect(longValue).toHaveText(longText);
    const metrics = await textMetrics(longCell);
    expect(metrics.width).toBeGreaterThan(0);
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
    expect(metrics).toMatchObject({
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    });
    await hoverText(longValue);
    const tooltip = longCell.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText(longText);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();

    const shortCell = table
      .locator('tbody tr')
      .filter({ hasText: '未配置导航' })
      .locator('td[data-column-field="opinion"]');
    await expect(shortCell.locator('.cell-text')).toHaveText(shortText);
    const shortMetrics = await textMetrics(shortCell);
    expect(shortMetrics.width).toBeGreaterThan(0);
    expect(shortMetrics.scrollWidth).toBeLessThanOrEqual(shortMetrics.clientWidth);
    await hoverText(shortCell.locator('.cell-text'));
    await expect(shortCell.getByRole('tooltip')).toBeHidden();

    if (id === 'link-fallback') {
      await expect(longCell.locator('a, button')).toHaveCount(0);
      const linked = table
        .locator('tbody tr')
        .filter({ hasText: '短意见' })
        .locator('td[data-column-field="opinion"] a');
      await expect(linked).toHaveText('同意，按流程执行。');
      await expect(linked).toHaveAttribute('href', /\/pages\/table-presentation-and-columns/);
    }

    const pending = page.waitForEvent('download');
    await table.getByRole('button', { name: '导出', exact: true }).click();
    const download = await pending;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await download.path());
    const sheet = workbook.worksheets[0];
    expect(sheet.getCell('B1').value).toBe('审批意见');
    for (const [index, row] of sourceRows.entries()) {
      expect(sheet.getCell(index + 2, 2).value).toBe(row.opinion);
    }
  });
}
