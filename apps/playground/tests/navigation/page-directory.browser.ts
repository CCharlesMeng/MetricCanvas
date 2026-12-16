// Browser invariants for /files page directory: total count, folder/type/source filtering, return scroll/history, JSON download and page smoke.
// Spec: apps/playground/README.md#页面目录维护
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { playgroundPageEntries } from '../../../../tools/scripts/page-files.mjs';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const entries = playgroundPageEntries(repoRoot);
const totalPages = entries.length;
const subtreeCount = (folder: string): number =>
  entries.filter((entry): boolean => entry.filePath.startsWith(`${folder}/`)).length;

async function expectFilteredSingle(
  page: Page,
  query: string,
  layout = 'Dashboard',
  source = 'query',
): Promise<void> {
  await expect(page).toHaveURL(/\/files$/);
  await expect(page.getByRole('searchbox', { name: '搜索页面', exact: true })).toHaveValue(query);
  await expect(
    page
      .getByRole('navigation', { name: '布局形态' })
      .getByRole('button', { name: new RegExp(`^${layout}`) }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('组件类型', { exact: true })).toHaveValue('table');
  await expect(page.getByLabel('数据来源', { exact: true })).toHaveValue(source);
  await expect(page.locator('.page-card')).toHaveCount(1);
}

async function openCard(page: Page, id: string): Promise<number> {
  const card = page.locator(`.page-card[href="/pages/${id}"]`);
  await card.scrollIntoViewIfNeeded();
  const scrollY = await page.evaluate((): number => window.scrollY);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/pages/${id}$`));
  await expect(page.getByRole('complementary', { name: '页面 JSON' })).toBeVisible();
  return scrollY;
}

test('page directory restores filters, folder paths and scroll position across reload and browser history', async ({
  page,
  context,
}): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/files');
  await expect(page.locator('.page-card')).toHaveCount(totalPages);

  await page.getByLabel('组件类型', { exact: true }).selectOption('table');
  await page.getByRole('button', { name: /^Dashboard/ }).click();
  await page.getByLabel('数据来源', { exact: true }).selectOption('query');
  await page.getByRole('searchbox', { name: '搜索页面', exact: true }).fill('单源明细宽表');
  await expectFilteredSingle(page, '单源明细宽表');

  const firstY = await openCard(page, 'golden-dashboard-detail-table');
  expect(firstY).toBeGreaterThan(0);
  await page.reload();
  await page.getByRole('link', { name: '← 页面目录' }).click();
  await expectFilteredSingle(page, '单源明细宽表');
  await expect
    .poll((): Promise<number> => page.evaluate((): number => window.scrollY))
    .toBeCloseTo(firstY, 0);

  await page.getByRole('searchbox', { name: '搜索页面', exact: true }).fill('');
  await page.getByRole('button', { name: /^Report/ }).click();
  await page.getByLabel('数据来源', { exact: true }).selectOption('inline');
  await page
    .getByRole('searchbox', { name: '搜索页面', exact: true })
    .fill('golden-report-business-overview');
  await expectFilteredSingle(page, 'golden-report-business-overview', 'Report', 'inline');
  const secondY = await openCard(page, 'golden-report-business-overview');
  await page.goBack();
  await expectFilteredSingle(page, 'golden-report-business-overview', 'Report', 'inline');
  await expect
    .poll((): Promise<number> => page.evaluate((): number => window.scrollY))
    .toBeCloseTo(secondY, 0);
  await page.goBack();
  await expect(page).toHaveURL(/\/pages\/golden-dashboard-detail-table$/);

  await page.goto('/files');
  await page.getByRole('searchbox', { name: '搜索页面', exact: true }).fill('不存在的目录结果');
  await expect(page.getByRole('heading', { name: '没有找到匹配页面' })).toBeVisible();
  await page.locator('.empty').getByRole('button', { name: '重置筛选' }).click();
  await expect(page.locator('.page-card')).toHaveCount(totalPages);

  const fresh = await context.newPage();
  await fresh.goto('/pages/golden-dashboard-detail-table');
  await fresh.getByRole('link', { name: '← 页面目录' }).click();
  await expect(fresh).toHaveURL(/\/$/);
  await fresh.getByRole('link', { name: '全部文件', exact: true }).click();
  await expect(fresh.getByRole('searchbox', { name: '搜索页面', exact: true })).toHaveValue('');
  await expect(fresh.locator('.page-card')).toHaveCount(totalPages);
  await fresh.close();
});

test('folder dropdown, path search, JSON download, mobile directory and all page routes render without error', async ({
  page,
}): Promise<void> => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/files');

  const folder = page.getByLabel('文件夹路径', { exact: true });
  await folder.selectOption('business/report');
  await expect(page.locator('.page-card')).toHaveCount(subtreeCount('business/report'));
  await expect(page.locator('.layout-badge.dashboard')).toHaveCount(0);
  await folder.selectOption('business/dashboard/ioc/project');
  await expect(page.locator('.page-card')).toHaveCount(
    subtreeCount('business/dashboard/ioc/project'),
  );
  await page.getByRole('button', { name: '重置筛选', exact: true }).first().click();

  await page
    .getByRole('searchbox', { name: '搜索页面', exact: true })
    .fill('business/dashboard/ioc/opportunity');
  await expect(page.locator('.page-card')).toHaveCount(
    subtreeCount('business/dashboard/ioc/opportunity'),
  );
  await page.getByRole('searchbox', { name: '搜索页面', exact: true }).fill('');

  const pageDoc = page.getByRole('complementary', { name: '页面 JSON' });
  for (const entry of entries) {
    await page.evaluate((href): void => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
      link.remove();
    }, `/pages/${entry.id}`);
    await expect(pageDoc).toHaveAttribute('data-page-id', entry.id);
    await expect(pageDoc).toBeVisible();
    await expect(page.locator('.page-frame > .error-page'), entry.id).toHaveCount(0);
  }

  await page.goto('/pages/table-hierarchy-and-expansion');
  const docDetails = page.getByRole('complementary', { name: '页面 JSON' });
  await docDetails.locator('summary').click();
  const downloaded = page.waitForEvent('download');
  await docDetails.getByRole('link', { name: '下载完整 JSON' }).click();
  const download = await downloaded;
  const raw: { id?: unknown } = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(raw.id).toBe('table-hierarchy-and-expansion');
  expect(download.suggestedFilename()).toBe('table-hierarchy-and-expansion.json');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/files');
  await expect(page.locator('.page-card')).toHaveCount(totalPages);
  expect(
    await page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  expect(errors).toEqual([]);
});
