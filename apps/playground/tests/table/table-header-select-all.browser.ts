import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
const example: { id: string } = JSON.parse(
  readFileSync(
    new URL('../../../../pages/capabilities/table/table-search-and-filters.json', import.meta.url),
    'utf8',
  ),
);
const tableOf = (page: Page, title: string): Locator =>
  page
    .locator(
      '[data-section-id="thsa-examples"] .table-widget, [data-section-id="parameter-initialization"] .table-widget',
    )
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
async function openField(table: Locator, field: string): Promise<Locator> {
  const column = table.locator(`th[data-column-field="${field}"]`);
  if ((await column.locator('details').getAttribute('open')) === null) {
    await column.locator('summary').click();
  }
  return column;
}
for (const title of ['静态候选：显示全选', '动态候选：显示全选', 'Tab 内动态全选']) {
  test(`${title}: explicit all includes null and can be cancelled`, async ({
    page,
  }): Promise<void> => {
    await page.goto(`/pages/${example.id}#thsa-examples`);
    const table = tableOf(page, title);
    const column = await openField(table, 'status');
    const all = column.getByRole('checkbox', { name: '全选', exact: true });
    await expect(column.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
    await expect(all).toHaveJSProperty('indeterminate', true);
    await all.click();
    await expect(all).toBeChecked();
    await expect(table).toContainText('总条数： 4');
    await expect(column.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
    await column.locator('summary').click();
    await table.getByRole('button', { name: '下一页', exact: true }).click();
    await expect(table.getByRole('cell', { name: 'D', exact: true })).toBeVisible();
    if (title === 'Tab 内动态全选') {
      const tabs = page.locator('[data-component="thsa-examples/selection-tabs"]');
      await tabs.getByRole('tab', { name: '其他面板', exact: true }).click();
      await tabs.getByRole('tab', { name: '参数明细', exact: true }).click();
    }
    await openField(table, 'status');
    await expect(all).toBeChecked();
    await all.click();
    await expect(all).not.toBeChecked();
    await expect(table).toContainText('总条数： 4');
    await expect(column.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
    await column.getByRole('checkbox', { name: '是', exact: true }).check();
    await expect(table).toContainText('总条数： 1');
    await expect(column.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
  });
}
test('false and omission hide all and retain value-set filtering', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${example.id}#thsa-examples`);
  for (const title of ['省略开关：不显示全选', 'false：不显示全选']) {
    const table = tableOf(page, title);
    const column = await openField(table, 'status');
    await expect(column.getByRole('checkbox', { name: '全选', exact: true })).toHaveCount(0);
    await column.getByRole('checkbox', { name: '否', exact: true }).check();
    await expect(table).toContainText('总条数： 2');
    await expect(column.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
    await column.locator('summary').click();
  }
});
test('dynamic all preserves another column and cancelling clears stale selections', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${example.id}#thsa-examples`);
  const table = tableOf(page, '动态候选：显示全选');
  const status = await openField(table, 'status');
  await status.getByRole('checkbox', { name: '全选', exact: true }).click();
  await status.locator('summary').click();
  const area = await openField(table, 'area');
  await area.getByRole('checkbox', { name: '东区', exact: true }).check();
  await expect(table).toContainText('总条数： 3');
  await area.locator('summary').click();
  await openField(table, 'status');
  const all = status.getByRole('checkbox', { name: '全选', exact: true });
  await expect(status.getByRole('checkbox', { name: /待定/ })).toHaveCount(0);
  await expect(all).toBeChecked();
  await all.click();
  await expect(all).not.toBeChecked();
  await expect(table).toContainText('总条数： 3');
});
test('checking the last complete dynamic candidate also means unrestricted', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${example.id}#thsa-examples`);
  const table = tableOf(page, '动态候选：显示全选');
  const column = await openField(table, 'status');
  await column.getByRole('checkbox', { name: '否', exact: true }).check();
  await expect(table).toContainText('总条数： 2');
  await column.getByRole('checkbox', { name: '待定', exact: true }).check();
  await expect(column.getByRole('checkbox', { name: '全选', exact: true })).toBeChecked();
  await expect(table).toContainText('总条数： 4');
});
test('legacy allBehavior keeps its original schema and behavior', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${example.id}?is-valid=是#parameter-initialization`);
  const table = tableOf(page, '参数初值（全选不限）');
  const column = await openField(table, 'is-valid');
  await expect(column.getByRole('checkbox', { name: '全选', exact: true })).toHaveCount(0);
  await column.getByRole('checkbox', { name: '否', exact: true }).check();
  await expect(table).toContainText('总条数： 4');
  await expect(column.getByRole('checkbox', { name: '是', exact: true })).not.toBeChecked();
});
test('an empty non-null candidate list can still select all null rows', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${example.id}#thsa-examples`);
  const table = tableOf(page, '仅空值：全选仍不限');
  const column = await openField(table, 'status');
  const all = column.getByRole('checkbox', { name: '全选', exact: true });
  await expect(all).toBeEnabled();
  await all.click();
  await expect(all).toBeChecked();
  await expect(table).toContainText('总条数： 1');
  await expect(table.getByRole('cell', { name: 'E', exact: true })).toBeVisible();
  await expect(column.locator('.selected')).toHaveCount(0);
});
test('remote dynamic all waits for complete candidate pages and stays outside search', async ({
  page,
}): Promise<void> => {
  await page.goto(`/pages/${example.id}#table-header-select-all-query`);
  const table = page.locator(
    '[data-component="table-header-select-all-query/thsaq-records-table"]',
  );
  const column = await openField(table, 'office');
  const all = column.getByRole('checkbox', { name: '全选', exact: true });
  await expect(all).toBeDisabled();
  await column.locator('.list').hover();
  await page.mouse.wheel(0, 2000);
  await expect(all).toBeEnabled();
  await all.click();
  await expect(all).toBeChecked();
  await expect(table).toContainText('总条数： 620');
  await column.getByRole('searchbox').fill('办事处80');
  await expect(all).toHaveCount(0);
  await column.getByRole('searchbox').fill('');
  await expect(all).toBeEnabled();
  await column.locator('.list').hover();
  await page.mouse.wheel(0, 2000);
  await expect(all).toBeChecked();
  await all.click();
  await expect(all).not.toBeChecked();
  await expect(table).toContainText('总条数： 620');
});

test('header param navigation, remote parameter initialization and invalid URL errors work together', async ({
  page,
}): Promise<void> => {
  const requests: Array<
    Array<{
      object_type?: string;
      output_fields?: string[];
      filter?: { fields?: Array<{ value_list?: string[] }> };
    }>
  > = [];
  page.on('request', (request): void => {
    if (request.method() === 'POST' && request.url().includes('/dsl/execute')) {
      requests.push(request.postDataJSON().dsl_list ?? []);
    }
  });
  await page.goto(`/pages/${example.id}#table-header-filter-param-source`);
  const paramSource = page.locator('[data-section-id="table-header-filter-param-source"]');
  const urlButtons = page.locator('[data-section-id="description"]');
  await paramSource.getByRole('button', { name: '有效意见数', exact: true }).click();
  await expect(page.locator('.table-widget').first().getByRole('heading')).toHaveText(
    '参数初值（全选不限）',
  );
  await urlButtons.getByRole('button', { name: 'URL：否', exact: true }).click();
  await expect(page).toHaveURL(/is-valid=%E5%90%A6/);
  await expect(
    tableOf(page, '参数初值（全选不限）').getByRole('cell', { name: '无效记录', exact: true }),
  ).toBeVisible();
  await urlButtons.getByRole('button', { name: 'URL：不限', exact: true }).click();
  await expect(tableOf(page, '参数初值（全选不限）')).toContainText('总条数： 4');

  requests.length = 0;
  await page.goto(`/pages/${example.id}?region-input=%E8%A5%BF%E5%8C%BA#parameter-queries`);
  const remote = page.locator('[data-section-id="parameter-queries"] .table-widget').filter({
    has: page.getByRole('heading', { name: '参数初始化区域（合成 DQE）', exact: true }),
  });
  await expect(remote.getByRole('cell', { name: 'R002', exact: true })).toBeVisible();
  const objectQueries = (): Array<{
    object_type?: string;
    output_fields?: string[];
    filter?: { fields?: Array<{ value_list?: string[] }> };
  }> =>
    requests
      .flat()
      .filter(
        (item): boolean =>
          item.object_type === 'Demo/Approval Details' && item.output_fields?.length === 4,
      );
  expect(
    objectQueries()
      .slice(0, 2)
      .map((q): string | undefined => q.filter?.fields?.[0]?.value_list?.[0])
      .sort(),
  ).toEqual(['东区', '西区']);
  const column = await openField(remote, 'region');
  await column.getByRole('checkbox', { name: '西区', exact: true }).uncheck();
  await column.locator('summary').click();
  await expect(remote.getByRole('cell', { name: 'R001', exact: true })).toBeVisible();

  for (const query of ['is-valid=', 'is-valid=是&is-valid=是']) {
    await page.goto(`/pages/${example.id}?${query}`);
    const blocked = tableOf(page, '参数初值（全选不限）');
    await expect(blocked.getByRole('cell', { name: '暂无数据', exact: true })).toBeVisible();
    await expect(blocked).toContainText('总条数： 0');
  }
  for (const query of ['is-valid=unknown', 'is-valid=%5B%22%E6%98%AF%22%5D']) {
    await page.goto(`/pages/${example.id}?${query}`);
    await expect(page.locator('.table-widget')).toHaveCount(0);
    await expect(page.locator('body')).toContainText(/参数|initialParam/);
  }
});
