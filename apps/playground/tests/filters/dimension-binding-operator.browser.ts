import { createRequire } from 'node:module';
import { type Locator, expect, test, type Page } from '@playwright/test';
const ExcelJS: typeof import('../../../../packages/engine/node_modules/exceljs') = createRequire(
  import.meta.url,
)('../../../../packages/engine/node_modules/exceljs');
const table = (page: Page, id: string): Locator =>
  page.locator(`[data-component="dimop-results/${id}-table"]`);
const entry = '/pages/filters-controls-exclusions-and-visibility#dimop-results';
test('ordinary inclusion, exclusion, multiselect, clear and XLSX share the selected set', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto(entry);
  await expect(table(page, 'included')).toContainText('总条数： 2');
  await expect(table(page, 'explicit')).toContainText('总条数： 2');
  await expect(table(page, 'excluded')).toContainText('总条数： 1');
  await expect(
    table(page, 'excluded').getByRole('cell', { name: '广州', exact: true }),
  ).toBeVisible();
  const pending = page.waitForEvent('download');
  await table(page, 'excluded').getByRole('button', { name: '导出', exact: true }).click();
  const file = await (await pending).path();
  if (!file) {
    throw Error('download missing');
  }
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  expect(book.worksheets[0].rowCount).toBe(2);
  expect(book.worksheets[0].getRow(2).values).toEqual([, '南区', '广州', 30]);
  await page.getByRole('button', { name: '打开所选区域：北区', exact: true }).click();
  await page.getByRole('option', { name: '南区', exact: true }).click();
  await expect(table(page, 'included')).toContainText('总条数： 3');
  await expect(table(page, 'excluded')).toContainText('暂无数据');
  await expect(table(page, 'hierarchy')).toContainText('总条数： 1');
  await page.getByRole('group', { name: '所选区域', exact: true }).hover();
  await page.getByRole('button', { name: '清空所选区域', exact: true }).click();
  await expect(table(page, 'excluded')).toContainText('总条数： 3');
  await expect(table(page, 'explicit')).toContainText('总条数： 3');
  expect(errors).toEqual([]);
});
test('switching the hierarchy field excludes the office and clearing removes only that condition', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/filters-controls-exclusions-and-visibility?dimop-organization.level=office&dimop-organization=' +
      encodeURIComponent('北京') +
      '#dimop-results',
  );
  await expect(table(page, 'hierarchy')).toContainText('总条数： 2');
  await expect(
    table(page, 'hierarchy').getByRole('cell', { name: '天津', exact: true }),
  ).toBeVisible();
  await expect(
    table(page, 'hierarchy').getByRole('cell', { name: '北京', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('group', { name: '排除组织', exact: true }).hover();
  await page.getByRole('button', { name: '清空排除组织', exact: true }).click();
  await expect(table(page, 'hierarchy')).toContainText('总条数： 3');
  await expect(table(page, 'excluded')).toContainText('总条数： 1');
});
test('synthetic failures emit runtime diagnostics and empty responses do not', async ({
  page,
}): Promise<void> => {
  await page.addInitScript((): void => {
    window.__dimensionEvents = [];
    window.addEventListener('metriccanvas:dimension-operator-runtime', (event): number =>
      window.__dimensionEvents.push((event as CustomEvent<DimensionEvent>).detail),
    );
  });
  await page.goto('/pages/filters-controls-exclusions-and-visibility?state=error#dimop-results');
  await expect
    .poll(
      (): Promise<number> =>
        page.evaluate(
          (): number =>
            window.__dimensionEvents.filter(
              (event): boolean =>
                event.type === 'data-error' &&
                ['included', 'explicit', 'excluded', 'hierarchy'].includes(event.dataSourceId),
            ).length,
        ),
    )
    .toBe(4);
  await page.goto('/pages/filters-controls-exclusions-and-visibility?state=empty#dimop-results');
  await expect(table(page, 'excluded')).toContainText('暂无数据');
  expect(
    await page.evaluate((): DimensionEvent[] =>
      window.__dimensionEvents.filter(
        (event): boolean =>
          event.type === 'data-error' &&
          ['included', 'explicit', 'excluded', 'hierarchy'].includes(event.dataSourceId),
      ),
    ),
  ).toEqual([]);
});

interface DimensionEvent {
  type: string;
  dataSourceId: string;
}

declare global {
  interface Window {
    __dimensionEvents: DimensionEvent[];
  }
}
