import { expect, test } from '@playwright/test';
import {
  createTestIdentity,
  injectRuntimeConfig,
  installAssetRoutes,
  loadPlaygroundPageRecord,
} from './workbench-test-harness';

test('apply-page fixture updates workbench on confirmed card and ignores mismatched or failed events', async ({ page }) => {
  await page.route('**/fixture-dqe**', async (route) => route.fulfill({ json: { status: 'ready', rows: [], totalCount: 0 } }));

  await page.goto('/apply-page');
  const canvas = page.getByRole('main', { name: '页面画布', exact: true });
  await expect(page.getByRole('button', { name: '生成下一版卡片', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '生成下一版卡片', exact: true }).click();
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await expect(canvas.getByText('模拟页面第 1 版', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '模拟其他页面通知', exact: true }).click();
  await page.getByRole('button', { name: '模拟非法通知', exact: true }).click();
  await expect(canvas.getByText('模拟页面第 1 版', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '模拟读取失败', exact: true }).click();
  await expect(page.getByText(/模拟读取失败，保留当前页面/)).toBeVisible();
  await expect(canvas.getByText('模拟页面第 1 版', { exact: true })).toBeVisible();
});

test('workbench mounts dialogue region cleanly alongside manual canvas authoring and handles unavailable chat', async ({ page }) => {
  const identity = createTestIdentity('authoring');
  const record = await loadPlaygroundPageRecord('golden-dashboard-detail-table', {
    resourceId: 'res-auth-1',
    revisionNumber: 1,
    isDraft: true,
  });

  await injectRuntimeConfig(page, identity);
  await page.route('**/fixture-dqe**', async (route) => route.fulfill({ json: { status: 'ready', rows: [], totalCount: 0 } }));
  await installAssetRoutes(page, { records: [record] });

  await page.goto(`/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`);
  await expect(page.getByLabel('分析会话')).toBeVisible();
  await expect(page.getByLabel('页面画布')).toBeVisible();
  await expect(page.getByLabel('检查器')).toBeVisible();
  await expect(page.getByTestId('chat-unavailable')).toContainText('公共 Chat 暂不可用');
  const titleInput = page.getByLabel('页面标题');
  await titleInput.fill('手工编辑标题');
  await titleInput.press('Enter');
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeEnabled();
});
