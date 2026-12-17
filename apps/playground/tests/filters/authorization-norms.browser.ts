import { expect, test, type Page } from '@playwright/test';
import { type DqeReceipt, type FixtureRow, requiredBox } from '../fixture-values';

interface QueryItem {
  output_dims?: string[];
  output_metrics?: string[];
  filter?: { dims?: Array<{ dim_name: string; dim_value_list: string[] }> };
}
const endpoint = '**/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';
const target = '/pages/region-authorization-norms';

const authorizedRegionDepts = [
  '北京',
  '上海',
  '广东',
  '华东地区部',
  '华北地区部',
  '华南地区部',
  '西部地区部',
  '亚太地区部',
];

async function responses(
  page: Page,
  state: 'ready' | 'empty' | 'error' = 'ready',
): Promise<QueryItem[]> {
  const items: QueryItem[] = [];
  await page.route(endpoint, async (route): Promise<void> => {
    const queries: QueryItem[] = route.request().postDataJSON().dsl_list;
    items.push(...queries);
    await route.fulfill({
      json: {
        retCode: 'CBC.0000',
        results: queries.map((query): DqeReceipt => {
          const count = query.output_dims?.includes('地区部') ? authorizedRegionDepts.length : 12;
          return {
            code: state === 'error' ? 'NO_PERMISSION' : 'SUCCESS',
            data:
              state === 'ready'
                ? Array.from(
                    { length: count },
                    (_, index): FixtureRow =>
                      Object.fromEntries([
                        ...(query.output_dims ?? []).map((field): string[] => [
                          field,
                          field === '地区部'
                            ? authorizedRegionDepts[index]
                            : `${field}示例 ${index + 1}`,
                        ]),
                        ...(query.output_metrics ?? []).map(
                          (field): Array<string | number> => [field, 0.5],
                        ),
                      ]),
                  )
                : [],
            total_count: state === 'ready' ? count : 0,
          };
        }),
      },
    });
  });
  return items;
}

function distinctQueryCount(items: QueryItem[]): number {
  return new Set(
    items.map((item): string =>
      JSON.stringify([item.output_dims ?? [], item.output_metrics ?? []]),
    ),
  ).size;
}

test('business page queries on first load and keeps search outside Region scrolling', async ({
  page,
}, info): Promise<void> => {
  const items = await responses(page);
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto(target);
  const table = page.locator('[data-component$="/region-dept-norms-table"]');
  await expect(table.getByText('华东地区部', { exact: true })).toBeVisible();
  await expect.poll((): number => distinctQueryCount(items)).toBe(5);
  expect(
    items.every(
      (query): boolean =>
        !query.filter?.dims?.some((dim): boolean =>
          ['geo_pc_code', '地区部', '代表处'].includes(dim.dim_name),
        ),
    ),
  ).toBe(true);
  await page.getByRole('button', { name: '区域', exact: true }).click();
  const popup = page.getByRole('dialog', { name: '区域候选' });
  const search = page.getByRole('textbox', { name: '搜索区域' });
  await search.fill('代表处');
  const tree = page.getByRole('tree', { name: '区域选项' });
  expect(
    await popup.evaluate((el): number => el.scrollHeight - el.clientHeight),
  ).toBeLessThanOrEqual(1);
  expect(await tree.evaluate((el): number => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  const before = requiredBox(await search.boundingBox());
  await tree.hover();
  await page.mouse.wheel(0, 500);
  await expect
    .poll((): Promise<number> => tree.evaluate((el): number => el.scrollTop))
    .toBeGreaterThan(0);
  expect(requiredBox(await search.boundingBox()).y).toBe(before.y);
  await page.screenshot({ path: info.outputPath('region-single-scroll.png') });
  await search.fill('全球');
  await popup.getByRole('button', { name: '全球', exact: true }).click();
  await expect(popup).toHaveCount(0);
  const count = items.length;
  await page.getByRole('button', { name: '区域', exact: true }).click();
  await search.fill('上海代表处');
  await popup.getByRole('button', { name: '上海代表处', exact: true }).click();
  await expect.poll((): number => items.length).toBeGreaterThan(count);
  expect(
    items
      .slice(count)
      .every((query): boolean | undefined =>
        query.filter?.dims?.some(
          (dim): boolean => dim.dim_name === '代表处' && dim.dim_value_list.includes('上海代表处'),
        ),
      ),
  ).toBe(true);
});

for (const state of ['empty', 'error'] as const) {
  test(`first load completes with ${state} business responses`, async ({ page }): Promise<void> => {
    const items = await responses(page, state);
    await page.goto(target);
    await expect.poll((): number => distinctQueryCount(items)).toBe(5);
    const table = page.locator('[data-component$="/region-dept-norms-table"]');
    await expect(table.getByText('正在加载…', { exact: true })).toHaveCount(0);
    await expect(table.getByText('暂无数据', { exact: true })).toBeVisible();
  });
}

test('both global tables display the missing-value remark with their export controls', async ({
  page,
}): Promise<void> => {
  await responses(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(target);
  const header = page.locator('[data-ioc-header]');
  await expect(header).toHaveCount(1);
  await expect(header.getByRole('heading', { name: '行权规范情况' })).toBeVisible();
  await expect(header.getByRole('button', { name: '区域', exact: true })).toContainText('全球');
  const remark = '— 代表本周期没有合同单/商务单';
  for (const [id, title, sample] of [
    ['region-dept-norms-table', '地区部行权规范情况', '华东地区部'],
    ['rep-office-norms-table', '代表处行权规范情况', '代表处示例 1'],
  ]) {
    const table = page.locator(`[data-component$="/${id}"]`);
    await expect(table.getByText(sample, { exact: true })).toBeVisible();
    await expect(table.getByRole('button', { name: '导出', exact: true })).toBeEnabled();
    const subtitle = table.getByText(remark, { exact: true });
    await expect(subtitle).toHaveCSS('font-size', '12px');
    const titleBox = requiredBox(await table.getByRole('heading', { name: title }).boundingBox());
    const remarkBox = requiredBox(await subtitle.boundingBox());
    expect(remarkBox.x - titleBox.x - titleBox.width).toBeCloseTo(16, 1);
  }

  await header.getByRole('button', { name: '区域', exact: true }).click();
  const popup = page.getByRole('dialog', { name: '区域候选' });
  await popup.getByRole('textbox', { name: '搜索区域' }).fill('上海代表处');
  await popup.getByRole('button', { name: '上海代表处', exact: true }).click();
  await expect(page.getByRole('heading', { name: '地区部行权规范情况' })).toHaveCount(0);
  await expect(page.getByText(remark, { exact: true })).toHaveCount(1);
});
