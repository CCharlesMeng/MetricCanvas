import { type Locator, expect, test, type Page } from '@playwright/test';
import { chooseTree, closeSelection } from '../selection-actions';

const overview = '/pages/ioc-header-office-drill-and-title-link';
const detail = '/pages/navigation-target-capabilities';
const previous = '/pages/ioc-header-controls-and-map';
const region = (page: Page): Locator => page.locator('[data-filter-id="region"]');
const period = (page: Page): Locator => page.locator('[data-filter-id="stat-period"]');

test.beforeEach(async ({ page }): Promise<void> => {
  await page.addInitScript((): void => {
    window.addEventListener('metriccanvas:synthetic-header-controls', (event): void => {
      const received: unknown[] = JSON.parse(
        sessionStorage.getItem('office-drill-queries') ?? '[]',
      );
      received.push((event as CustomEvent).detail);
      sessionStorage.setItem('office-drill-queries', JSON.stringify(received));
    });
  });
});

test('selecting an office drills with the applied period and returns to the prior department', async ({
  page,
}): Promise<void> => {
  await page.goto(`${overview}?period=quarter%3A2026-Q2`);
  await chooseTree(region(page), '同码地区部');
  await closeSelection(region(page));
  await expect(page.locator('[data-component="ioc-office-drill-overview/results"]')).toContainText(
    'SAME',
  );
  await expect(page).toHaveURL(/ioc-header-office-drill-and-title-link.*region-dept=SAME/);
  const before = await page.evaluate((): string | null =>
    sessionStorage.getItem('office-drill-queries'),
  );

  await chooseTree(region(page), '同码代表处');
  await expect(page).toHaveURL(new RegExp(`${detail}\\?`));
  await expect(region(page)).toContainText('同码代表处');
  const query = new URL(page.url()).searchParams;
  expect(query.get('rep-office')).toBe('SAME');
  expect(query.get('period')).toBe('quarter:2026-Q2');
  // @test-governance-allow-assertion-change: 370a37a59 stops automatic mount-time replaceSearch, so officeNavigate preserves explicit period-from/period-to query params
  expect(query.get('period-from')).toMatch(/^2026-04/);
  expect(query.get('period-to')).toMatch(/^2026-06/);
  await expect(
    page.locator('[data-filter-id="stat-period"]').getByRole('combobox', { name: '统计期间' }),
  ).toHaveValue('2026 年 Q2');
  expect(
    await page.evaluate((): string | null => sessionStorage.getItem('office-drill-queries')),
  ).toBe(before);

  await page.getByRole('button', { name: '返回上一页', exact: true }).click();
  await expect(page).toHaveURL(/ioc-header-office-drill-and-title-link.*region-dept=SAME/);
  await expect(region(page)).toContainText('同码地区部');
  await expect(period(page).getByRole('combobox')).toHaveValue('2026 年 Q2');
  expect(new URL(page.url()).searchParams.get('period')).toBe('quarter:2026-Q2');
});

test('opening an office in the overview replaces history before running overview queries', async ({
  page,
}): Promise<void> => {
  await page.goto(previous);
  await expect(region(page)).toContainText('全球');
  await expect
    .poll(
      (): Promise<string | null> =>
        page.evaluate((): string | null => sessionStorage.getItem('office-drill-queries')),
    )
    .not.toBeNull();
  await page.evaluate((): void => sessionStorage.removeItem('office-drill-queries'));
  await page.goto(
    `${overview}?rep-office=SAME&period=last12Months&period-from=2025-10&period-to=2026-09`,
  );
  await expect(page).toHaveURL(new RegExp(`${detail}\\?`));
  const query = new URL(page.url()).searchParams;
  expect(query.get('period')).toBe('last12Months');
  expect(query.get('period-from')).toBe('2025-10');
  expect(query.get('period-to')).toBe('2026-09');
  await expect(region(page)).toContainText('同码代表处');
  expect(
    await page.evaluate((): string | null => sessionStorage.getItem('office-drill-queries')),
  ).toBeNull();

  await page.getByRole('button', { name: '返回上一页', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${previous}(?:\\?|$)`));
});

test('a fresh tab with a direct office entry has no overview to return to', async ({
  page,
}): Promise<void> => {
  await page.goto(`${overview}?rep-office=SAME`);
  await expect(page).toHaveURL(new RegExp(`${detail}\\?`));
  await expect(region(page)).toContainText('同码代表处');
  await expect(page.locator('[data-dashboard-back]')).toHaveCount(0);
  expect(
    await page.evaluate((): string | null => sessionStorage.getItem('office-drill-queries')),
  ).toBeNull();
});

test('a value-only office link resolves the authorized level before drilling', async ({
  page,
}): Promise<void> => {
  await page.goto(`${overview}?region=上海代表处&period=quarter%3A2026-Q2`);
  await expect(page).toHaveURL(new RegExp(`${detail}\\?`));
  await expect(region(page)).toContainText('上海代表处');
  expect(new URL(page.url()).searchParams.get('rep-office')).toBe('上海代表处');
  expect(new URL(page.url()).searchParams.get('period')).toBe('quarter:2026-Q2');
  expect(
    await page.evaluate((): string | null => sessionStorage.getItem('office-drill-queries')),
  ).toBeNull();
});

test('shares selected office across Playground SPA pages and converges to parent department on officeNavigate overview', async ({
  page,
}): Promise<void> => {
  await page.goto(previous);
  await expect(region(page)).toContainText('全球');
  await chooseTree(region(page), '上海代表处');
  await closeSelection(region(page));
  await expect(region(page)).toContainText('上海代表处');

  // Navigate via Playground SPA directory to another non-officeNavigate page with an empty URL.
  await page.getByRole('link', { name: '← 页面目录' }).click();
  await page.getByRole('link', { name: '全部文件' }).click();
  await page.locator(`a[href="${detail}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`${detail}$`));
  await expect(region(page)).toContainText('上海代表处');
  expect(new URL(page.url()).searchParams.get('rep-office')).toBeNull();

  // Navigate via Playground SPA directory to an officeNavigate overview page: converges to parent region-dept without bouncing.
  await page.getByRole('link', { name: '← 页面目录' }).click();
  await page.locator(`a[href="${overview}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`${overview}$`));
  await expect(region(page)).toContainText('华东地区部');

  // Fresh URL entry (?rep-office=上海代表处) backfills parentDept and also converges cleanly to 华东地区部 on overview.
  await page.goto(`${detail}?rep-office=${encodeURIComponent('上海代表处')}`);
  await expect(region(page)).toContainText('上海代表处');
  await page.getByRole('link', { name: '← 页面目录' }).click();
  await page.locator(`a[href="${overview}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`${overview}$`));
  await expect(region(page)).toContainText('华东地区部');
});
