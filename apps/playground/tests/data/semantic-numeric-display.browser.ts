import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ChartHost, MapOptions } from '../echart-helper';
import { type Locator, test, expect } from '@playwright/test';
import type { WorkbookReader } from '../fixture-values';
const require = createRequire(import.meta.url);
const ExcelJS: WorkbookReader = createRequire(require.resolve('@metriccanvas/engine/ui'))(
  'exceljs',
);
const fixture: { id: string } = JSON.parse(
  readFileSync(
    new URL('../../../../pages/capabilities/data/data-formats-and-compute.json', import.meta.url),
    'utf8',
  ),
);

test('semantic values react to the device while explicit SLO and headcount formats remain exact', async ({
  page,
}, testInfo): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/pages/${fixture.id}?section=rules#rules`);
  const component = (id: string): Locator => page.locator(`[data-component="rules/${id}"]`);
  for (const [id, expected] of [
    ['cny-card', '1.23万'],
    ['usd-card', '12.3K'],
    ['semnum-rate-card', '12.3%'],
    ['tiny-card', '0.001%'],
    ['limit-card', '>500%'],
    ['slo-card', '99.999%'],
    ['users-card', '1.2万户'],
    ['people-card', '12,345'],
    ['resource-card', '1.23万核'],
    ['resource-tb-card', '1.23万TB'],
    ['storage-card', '1 TB'],
    ['bandwidth-card', '1 Gb/s'],
    ['minutes-card', '1.23千分钟'],
    ['messages-card', '1.23万条'],
    ['billing-card', '1.02小时'],
    ['semnum-missing-card', '—'],
  ]) {
    await expect(component(id).locator('.row-value')).toHaveText(expected);
  }
  await expect(component('cny-card').locator('.unit')).toHaveCount(0);
  await expect(component('slo-card').locator('.unit')).toHaveCount(0);
  await expect(component('people-card').locator('.unit')).toHaveText('个');
  await expect(component('semnum-rate-card').locator('.change-value')).toHaveText('+12.3%');
  await expect(component('semnum-rate-card').locator('.trend-arrow')).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('semantic-numeric-desktop.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(component('cny-card').locator('.row-value')).toHaveText('1.2万');
  await expect(component('slo-card').locator('.row-value')).toHaveText('99.999%');
  await expect(component('limit-card').locator('.row-value')).toHaveText('>500%');
  await expect(component('people-card').locator('.row-value')).toHaveText('12,345');
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean => document.documentElement.scrollWidth <= window.innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('semantic-numeric-mobile.png'),
    fullPage: true,
  });
});

test('growth uses original baselines, preserves the table and exposes the declared export', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${fixture.id}?section=rules`);
  const table = page.locator('[data-component="rules/growth-table"]');
  await expect(table.locator('tbody td[data-column-field="growth"]')).toHaveText([
    '+12.3%',
    '—',
    '—',
    '—',
    '+500%',
    '-50%',
    '>500%',
    '<-500%',
  ]);
  await expect(table.locator('.cell-trend-arrow')).toHaveCount(0);
  const downloaded = page.waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe('数值呈现规则.xlsx');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await download.path());
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('D8').value).toBe(650);
  expect(sheet.getCell('D8').numFmt).toBe('">500%"');
  expect(sheet.getCell('D9').value).toBe(-650);
  expect(sheet.getCell('D9').numFmt).toBe('"<-500%"');
});

test('chart canvas and hover keep physical units and use the em dash placeholder', async ({
  page,
}): Promise<void> => {
  await page.addInitScript((): void => {
    const samples: string[] = [];
    (window as unknown as { numericLabels: string[] }).numericLabels = samples;
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      samples.push(args[0]);
      return fill.apply(this, args);
    };
  });
  await page.goto(`/pages/${fixture.id}?section=rules`);
  const labels = (): Promise<string[]> =>
    page.evaluate((): string[] => (window as unknown as { numericLabels: string[] }).numericLabels);
  for (const text of ['1 TB', '2 TB', '甲: —', '乙: —']) {
    await expect.poll(labels).toContain(text);
  }
  const chart = page.locator('[data-component="rules/storage-chart"] [_echarts_instance_]');
  await chart.hover({ position: { x: 120, y: 100 } });
  await expect(chart.getByText('1 TB', { exact: true })).toBeVisible();
});

test('map tooltip applies the default limit to an explicit raw percent format', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${fixture.id}?section=rules`);
  const chart = page.locator('[data-component="rules/rate-map"] [_echarts_instance_]');
  await chart.scrollIntoViewIfNeeded();
  const [x, y] = await chart.evaluate((element): [number, number] => {
    const instance = (element as unknown as ChartHost<MapOptions>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const point = instance.getOption().series[1].data[0];
    return instance.convertToPixel({ geoIndex: 0 }, point.value.slice(0, 2)) as [number, number];
  });
  await chart.hover({ position: { x, y } });
  await expect(chart.getByText('>500%', { exact: true })).toBeVisible();
});

test('percentage formatting and adaptive money currency switch render, sort and export cleanly', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${fixture.id}?section=percentage#percentage`);
  const rateTable = page.locator('[data-component="percentage/rate-table"]');
  await expect(rateTable.locator('tbody tr')).toHaveCount(5);
  await expect(page.locator('[data-component="percentage/pct-rate-card"]')).toContainText('12.5%');
  await rateTable.getByRole('button', { name: '继承百分比', exact: true }).click();
  await expect(rateTable.locator('tbody tr').first()).toContainText('微小负值');

  await page.goto(`/pages/${fixture.id}?section=money-body#money-body`);
  const moneyCard = page.locator('[data-component="money-body/selected-card"]');
  const moneyTable = page.locator('[data-component="money-body/selected-table"]');
  await expect(moneyCard).toContainText('2.5亿');
  await expect(page.locator('[data-component="money-body/format-table"] tbody tr')).toHaveCount(19);
  await page.getByRole('button', { name: '币种', exact: true }).click();
  await page.getByRole('option', { name: '美元', exact: true }).click();
  await expect(moneyCard).toContainText('250M');
  await expect(moneyTable.locator('tbody')).toContainText('250M');
  const downloaded = page.waitForEvent('download');
  await moneyTable.getByRole('button', { name: '导出', exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await downloaded).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('B1').value).toBe('金额（美元）');
  expect(sheet.getCell('B2').value).toBe(250000000);
});
