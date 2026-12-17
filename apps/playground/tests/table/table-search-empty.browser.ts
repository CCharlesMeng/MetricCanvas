import { expect, test } from '@playwright/test';

test('table search shows an empty state and recovers after clearing', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/table-search-and-filters#table-search-options-demo');
  for (const id of ['local-table', 'query-table', 'legacy-table']) {
    const table = page.locator(`[data-component="table-search-options-demo/${id}"]`);
    const search = table.getByRole('searchbox');
    await expect(table.getByRole('cell', { name: '星河项目', exact: true })).toBeVisible();
    await search.fill('不存在的项目');
    await expect(table.getByText('暂无数据', { exact: true })).toBeVisible();
    await expect(table.locator('thead')).toBeVisible();
    await expect(search).toHaveValue('不存在的项目');
    await table.getByRole('button', { name: '清空表格搜索' }).click();
    await expect(table.getByText('暂无数据', { exact: true })).toHaveCount(0);
    await expect(table.getByRole('cell', { name: '星河项目', exact: true })).toBeVisible();
  }
});

test('rapid typing in a query table sends a single DQE search for the final term', async ({
  page,
}): Promise<void> => {
  const terms: string[] = [];
  page.on('request', (request): void => {
    if (!request.url().endsWith('/dsl/execute') || request.method() !== 'POST') {
      return;
    }
    const items = request.postDataJSON().dsl_list as Array<{
      filter?: { dims?: Array<{ dim_name: string; operator?: string; dim_value_list: string[] }> };
    }>;
    for (const item of items) {
      const searchFilter = item.filter?.dims?.find(
        (dim): boolean => dim.dim_name === 'search_demo_name' && dim.operator === 'contains',
      );
      if (searchFilter) {
        terms.push(...searchFilter.dim_value_list);
      }
    }
  });
  await page.goto('/pages/table-search-and-filters#table-search-options-demo');
  const table = page.locator('[data-component="table-search-options-demo/query-table"]');
  await expect(table.getByRole('cell', { name: '星河项目', exact: true })).toBeVisible();
  const search = table.getByRole('searchbox');
  await search.fill('星');
  await search.fill('星河');
  await search.fill('星河项目二期');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.getByRole('cell', { name: '星河项目二期', exact: true })).toBeVisible();
  expect(terms).toEqual(['星河项目二期']);
});

test('applied table search hides the independent summary until cleared', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/table-presentation-and-columns?section=table-pinned-summary#table-pinned-summary',
  );
  const table = page.locator('[data-component="table-pinned-summary/regional-table"]');
  const summary = table.locator('[data-pinned-top]');
  const search = table.getByRole('searchbox');
  await search.focus();
  await expect(summary).toContainText('中国区');

  await search.fill('region-2');
  await expect(table.getByRole('cell', { name: '华南地区部', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: '华东地区部', exact: true })).toHaveCount(0);
  await expect.soft(summary).toHaveCount(0);

  await search.fill('region-missing');
  await expect(table.getByText('暂无数据', { exact: true })).toBeVisible();
  await expect.soft(summary).toHaveCount(0);
  await expect(table.locator('thead')).toBeVisible();

  await table.getByRole('button', { name: '清空表格搜索' }).click();
  await expect(table.getByText('暂无数据', { exact: true })).toHaveCount(0);
  await expect(table.getByRole('cell', { name: '华东地区部', exact: true })).toBeVisible();
  await expect(summary).toContainText('中国区');
  await page.getByRole('button', { name: '汇总场景', exact: true }).click();
  await page.getByRole('option', { name: '多行', exact: true }).click();
  await expect(summary).toHaveCount(0);
  await table.getByRole('button', { name: '导出', exact: true }).click();
  await expect(table.getByRole('alert')).toContainText('置顶');
});
