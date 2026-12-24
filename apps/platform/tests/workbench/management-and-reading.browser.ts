import { expect, test } from '@playwright/test';
import {
  collectDqeErrors,
  createTestIdentity,
  injectRuntimeConfig,
  installAssetRoutes,
  installEmptyDqe,
  loadPlaygroundPageRecord,
  type AssetWriteEvent,
} from './workbench-test-harness';

function recordTitle(record: { page_id: string; page_metadata_definition: string }): string {
  const parsed = JSON.parse(record.page_metadata_definition) as { meta?: { title?: string } };
  return parsed.meta?.title ?? record.page_id;
}

test('management list filters draft/published assets, edits page info, reads and navigates between views', async ({ page }): Promise<void> => {
  const lifecycleWarnings: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'warning' && message.text().includes('derived_inert')) {
      lifecycleWarnings.push(message.text());
    }
  });
  const identity = createTestIdentity('mgmt');
  const gatewayErrors = collectDqeErrors(page);
  const draftRecord = await loadPlaygroundPageRecord('golden-dashboard-detail-table', {
    isDraft: true,
    resourceId: 'res-draft-1',
    revisionNumber: 2,
  });
  const pubRecord = await loadPlaygroundPageRecord('navigation-source-capabilities', {
    isDraft: false,
    resourceId: 'res-pub-1',
    revisionNumber: 3,
  });
  const records = [draftRecord, pubRecord];
  const writes: AssetWriteEvent[] = [];
  const listedLayouts: Array<string | null> = [];

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records,
    onWrite: (event): number => writes.push(event),
    onList: (_state, layout): number => listedLayouts.push(layout),
  });

  await page.goto('/manage');
  await expect(page.getByRole('heading', { name: '页面管理', exact: true })).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(3);
  expect(listedLayouts.length).toBeGreaterThan(0);
  expect(listedLayouts.every((layout): boolean => layout === 'dashboard')).toBe(true);

  await page.getByRole('button', { name: '页面状态', exact: true }).click();
  await page.getByRole('option', { name: '草稿', exact: true }).click();
  await expect(page.getByRole('row')).toHaveCount(2);
  const draftTitle = recordTitle(draftRecord);
  await expect(page.getByText(draftTitle)).toBeVisible();

  await page.getByRole('button', { name: '页面状态', exact: true }).click();
  await page.getByRole('option', { name: '已发布', exact: true }).click();
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('button', { name: '页面状态', exact: true }).click();
  await page.getByRole('option', { name: '全部', exact: true }).click();
  await expect(page.getByRole('row')).toHaveCount(3);

  const firstRow = page.getByRole('row').filter({ hasText: draftTitle });
  await firstRow.getByRole('link', { name: '基本信息', exact: true }).click();
  await expect(page.getByRole('heading', { name: '编辑页面信息', exact: true })).toBeVisible();
  await page.getByLabel('页面标题').fill('已更新页面标题');
  await page.getByLabel('页面描述').fill('更新后的页面描述');
  await page.getByRole('button', { name: '保存信息', exact: true }).click();

  await expect(page.getByRole('heading', { name: '页面管理', exact: true })).toBeVisible();
  await expect(page.getByText('已更新页面标题')).toBeVisible();
  expect(
    writes.some(
      (entry): boolean =>
        entry.method === 'PUT' &&
        (entry.definition?.meta as { title?: string } | undefined)?.title === '已更新页面标题',
    ),
  ).toBe(true);

  await page.goto(`/manage/pages/${draftRecord.page_id}?resource=${draftRecord.page_metadata_id}`);
  await expect(page.getByTestId('reading-header')).toContainText('已保存内容');
  await expect(page.getByText('暂无数据', { exact: true })).toBeVisible();
  expect(gatewayErrors).toEqual([]);
  await expect(page.getByRole('link', { name: '进入编辑' })).toBeVisible();
  await page.getByRole('button', { name: '返回页面管理', exact: true }).click();
  await expect(page.getByRole('heading', { name: '页面管理', exact: true })).toBeVisible();

  const updatedRow = page.getByRole('row').filter({ hasText: '已更新页面标题' });
  await expect(updatedRow.getByRole('link', { name: '查看', exact: true })).toBeVisible();
  await updatedRow.getByRole('link', { name: '编辑', exact: true }).click();
  await expect(page.getByRole('button', { name: '更多', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.getByRole('button', { name: '删除当前记录', exact: true }).click();
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await expect.poll((): boolean => writes.some((entry): boolean => entry.method === 'DELETE')).toBe(true);
  await expect(page.getByRole('heading', { name: '页面管理', exact: true })).toBeVisible();
  expect(lifecycleWarnings).toEqual([]);
});

test('management empty state and unknown routes render explicit fallbacks', async ({ page }): Promise<void> => {
  const identity = createTestIdentity('empty-mgmt');
  await injectRuntimeConfig(page, identity);
  await installAssetRoutes(page, { records: [] });

  await page.goto('/manage');
  await expect(page.getByRole('link', { name: '新建页面', exact: true }).or(page.getByRole('button', { name: '新建页面', exact: true }))).toBeVisible();

  await page.goto('/unknown/platform-route');
  await expect(page.getByRole('alert')).toContainText('页面不存在');
});

test('java CDI asset adapter sends cftk without legacy identity headers and surfaces 401 errors', async ({ page }): Promise<void> => {
  const identity = {
    ...createTestIdentity('java'),
    pageMetadataBaseUrl: '/rest/cdi/cdinl2databuilderservice/v1',
    cftk: 'cftk-token-value',
  };
  const record = await loadPlaygroundPageRecord('golden-dashboard-detail-table', {
    resourceId: 'cdi-res-1',
    revisionNumber: 1,
  });
  const capturedHeaders: Array<{ method: string; auth: string | null; op: string | null; cftk: string | null }> = [];
  let forceUnauthorized = false;

  await injectRuntimeConfig(page, identity);
  await page.route(
    /\/rest\/cdi\/cdinl2databuilderservice\/v1\/(?:user-page-metadata|query-page-metadata-for-edit)/,
    async (route): Promise<void> => {
      const req = route.request();
      capturedHeaders.push({
        method: req.method(),
        auth: req.headers()['x-auth-token'] ?? null,
        op: req.headers()['x-operator-id'] ?? null,
        cftk: req.headers().cftk ?? null,
      });
      if (forceUnauthorized) {
        await route.fulfill({ status: 401, json: { retCode: 'CBC.401', retMsg: 'unauthorized' } });
        return;
      }
      const url = new URL(req.url());
      if (req.method() === 'PUT') {
        const body = req.postDataJSON() as {
          base_revision_id: string;
          layout?: string;
          page_metadata_definition: Record<string, unknown>;
        };
        expect(body.base_revision_id).toBe(record.revision_id);
        expect(body.layout).toBe('dashboard');
        expect('layout' in body.page_metadata_definition).toBe(false);
        record.revision_number += 1;
        record.revision_id = `r${record.revision_number}-${record.page_id}`;
        record.page_metadata_definition = JSON.stringify(body.page_metadata_definition);
        await route.fulfill({ json: { retCode: 'CBC.0000', layout: body.layout, ...record } });
        return;
      }
      if (
        url.pathname.endsWith('/cdi-res-1') ||
        (url.pathname.endsWith('/query-page-metadata-for-edit') &&
          url.searchParams.get('page_metadata_id') === 'cdi-res-1')
      ) {
        await route.fulfill({ json: { retCode: 'CBC.0000', ...record } });
        return;
      }
      await route.fulfill({ json: { retCode: 'CBC.0000', total: 1, page_metadata_list: [record] } });
    },
  );

  await page.goto('/manage');
  await expect(page.getByText(recordTitle(record))).toBeVisible();
  expect(
    capturedHeaders.some(
      (h): boolean =>
        h.method === 'GET' && h.auth === null && h.op === null && h.cftk === 'cftk-token-value',
    ),
  ).toBe(true);

  await page.getByRole('link', { name: '基本信息', exact: true }).click();
  await page.getByLabel('页面标题').fill('CDI 修订标题');
  await page.getByRole('button', { name: '保存信息', exact: true }).click();
  await expect(page.getByText('CDI 修订标题')).toBeVisible();
  expect(capturedHeaders.some((h): boolean => h.method === 'PUT' && h.cftk === 'cftk-token-value')).toBe(true);

  forceUnauthorized = true;
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('需要登录后才能访问页面资产(401)');
});

test('IOC page reading supports cross-page navigation and auto-back button', async ({ page }): Promise<void> => {
  const identity = createTestIdentity('ioc-back');
  const sourceRecord = await loadPlaygroundPageRecord('navigation-source-capabilities', { resourceId: 'res-src' });
  const targetRecord = await loadPlaygroundPageRecord('navigation-target-capabilities', { resourceId: 'res-tgt' });

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, { records: [sourceRecord, targetRecord] });

  await page.goto('/manage/pages/navigation-source-capabilities?resource=res-src');
  await expect(page.getByRole('link', { name: /^下钻项目 1/ })).toBeVisible();
  await page.getByRole('link', { name: /^下钻项目 1/ }).click();

  await expect(page).toHaveURL(/\/manage\/pages\/navigation-target-capabilities/);
  await expect(page.locator('[data-section-id="ioc-auto-back-detail"]').getByText('1', { exact: true })).toBeVisible();
  await expect(page.locator('[data-dashboard-back]')).toBeVisible();
  await page.locator('[data-dashboard-back]').click();
  await expect(page).toHaveURL(/\/manage\/pages\/navigation-source-capabilities/);
});
