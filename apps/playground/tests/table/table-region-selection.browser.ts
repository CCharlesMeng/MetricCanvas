import { expect, test, type Page } from '@playwright/test';
import { chooseTree, closeSelection, openSelection } from '../selection-actions';

type Receipt = Array<{ target: string; queryField?: string; values?: string[] }>;
declare global {
  interface Window {
    headerControlCalls: Receipt[];
  }
}
const calls = (page: Page): Promise<Receipt[]> =>
  page.evaluate((): Receipt[] => window.headerControlCalls);

test('table selection uses Header Region state, levels and existing query bindings', async ({
  page,
}): Promise<void> => {
  await page.addInitScript((): void => {
    const receipts: Receipt[] = [];
    Object.assign(window, { headerControlCalls: receipts });
    window.addEventListener('metriccanvas:synthetic-header-controls', (event): number =>
      receipts.push((event as CustomEvent<Receipt>).detail),
    );
  });
  await page.goto('/pages/ioc-header-controls-and-map?keep=retained#ioc-header-controls');
  const entry = page.locator('[data-component="ioc-header-controls/organization-entry"]');
  const results = page.locator('[data-component="ioc-header-controls/results"]');
  const region = page.locator('[data-filter-id="region"]');
  const year = page.locator('[data-filter-id="stat-year"]');
  await expect(region.locator('button[aria-haspopup]').first()).toContainText('全球');
  await expect(results).toContainText('全球（当前范围不限）');
  await entry.getByRole('button', { name: '上海代表处', exact: true }).click();
  await expect(region).toContainText('上海代表处');
  await expect(results).toContainText('上海代表处');
  await expect(entry.getByRole('button', { name: '上海代表处', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(entry.locator('tbody tr')).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get('rep-office')).toBe('上海代表处');
  expect((await calls(page)).at(-1)).toContainEqual({
    target: 'dimension',
    queryField: '代表处',
    values: ['上海代表处'],
  });
  const count = (await calls(page)).length;
  await entry.getByRole('button', { name: '上海代表处', exact: true }).click();
  expect(await calls(page)).toHaveLength(count);

  await chooseTree(region, '华北地区部');
  await closeSelection(region);
  await expect(results).toContainText('华北地区部');
  await expect(entry.getByRole('button', { name: '华北地区部', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(entry.getByRole('button', { name: '上海代表处', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect((await calls(page)).at(-1)).toContainEqual({
    target: 'dimension',
    queryField: '地区部',
    values: ['华北地区部'],
  });

  await entry.getByRole('button', { name: '同码代表处', exact: true }).press('Enter');
  await expect(region).toContainText('同码代表处');
  await expect(entry.getByRole('button', { name: '同码代表处', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(entry.getByRole('button', { name: '同码地区部', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect
    .poll(async (): Promise<Receipt | undefined> => (await calls(page)).at(-1))
    .toContainEqual({ target: 'dimension', queryField: '代表处', values: ['SAME'] });
  await entry.getByRole('button', { name: '同码地区部', exact: true }).click();
  await expect(region).toContainText('同码地区部');
  await expect(entry.getByRole('button', { name: '同码地区部', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(entry.getByRole('button', { name: '同码代表处', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect
    .poll(async (): Promise<Receipt | undefined> => (await calls(page)).at(-1))
    .toContainEqual({ target: 'dimension', queryField: '地区部', values: ['SAME'] });
  await openSelection(region);
  await region.getByRole('button', { name: '清空区域', exact: true }).click();
  await closeSelection(region);
  await expect(results).toContainText('全球（当前范围不限）');
  await expect(region.locator('button[aria-haspopup]').first()).not.toContainText('全球');
  await expect(entry.locator('button[aria-pressed="true"]')).toHaveCount(0);
  await expect(year.getByRole('combobox')).toHaveValue('2026 年');
  // floor-allow: 用户确认陌生 URL 参数始终保留（2026-12-14）
  expect(new URL(page.url()).searchParams.get('keep')).toBe('retained');
});

test('an explicit Region URL takes priority over the default global node', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/ioc-header-controls-and-map?rep-office=' +
      encodeURIComponent('上海代表处') +
      '#ioc-header-controls',
  );
  const region = page.locator('[data-filter-id="region"]');
  await expect(region.locator('button[aria-haspopup]').first()).toContainText('上海代表处');
  await expect(page.locator('[data-component="ioc-header-controls/results"]')).toContainText(
    '上海代表处',
  );
  expect(new URL(page.url()).searchParams.get('rep-office')).toBe('上海代表处');
});
