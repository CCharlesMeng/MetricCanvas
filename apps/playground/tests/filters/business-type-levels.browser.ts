import { expect, test, type Locator } from '@playwright/test';
import { type DqeReceipt, requireFixture, requiredBox } from '../fixture-values';

interface Predicate {
  dim_name: string;
  dim_value_list: string[];
  is_exclude?: boolean;
}
interface QueryItem {
  output_dims: string[];
  output_metrics: string[];
  filter: { dims: Predicate[] };
  order?: { offset?: number; limit?: number };
}
const regionValues: Record<string, string> = {
  'geo-pc-code': '全球',
  'region-dept-code': '华东地区部',
  'rep-office-code': '上海代表处',
};

async function selectBusinessType(control: Locator, label: string, parent?: string): Promise<void> {
  const trigger = control.getByRole('button', { name: '业务类型', exact: true });
  await trigger.click();
  const tree = control.getByRole('tree');
  if (parent) {
    await tree.getByRole('button', { name: `展开${parent}`, exact: true }).click();
  }
  await tree.getByRole('button', { name: label, exact: true }).click();
  await expect(trigger).toHaveText(label);
}

function businessTypePredicates(request: QueryItem): Predicate[] {
  return request.filter.dims.filter((item): boolean =>
    ['业务类型编码', '子业务类型编码'].includes(item.dim_name),
  );
}

const longCloudService = '合成云服务22（跨区域智能网络与分布式数据治理企业级服务）';

function cloudServiceWindow(item: QueryItem): DqeReceipt<{ 云服务: string; 净付费金额: number }> {
  const values = Array.from(
    { length: 25 },
    (_, index): string => `合成云服务${String(index + 1).padStart(2, '0')}`,
  );
  values[21] = longCloudService;
  const selection = item.filter.dims.find((predicate): boolean => predicate.dim_name === '云服务');
  const matches = selection
    ? values.filter((value): boolean => selection.dim_value_list.includes(value))
    : values;
  const { offset = 0, limit = matches.length } = item.order ?? {};
  return {
    code: 'SUCCESS',
    data: matches
      .slice(offset, offset + limit)
      .map((value): { 云服务: string; 净付费金额: number } => ({ 云服务: value, 净付费金额: 100 })),
    total_count: matches.length,
  };
}

test('业务类型按层下推并与分页的云服务排除一起作用', async ({ page }): Promise<void> => {
  await page.setViewportSize({ width: 1600, height: 850 });
  const requests: QueryItem[] = [];
  const cloudPages: number[] = [];
  await page.addInitScript((): typeof window =>
    Object.assign(window, {
      __METRICCANVAS__: {
        dqeEndpoint: '/synthetic-business-type-dqe',
        pageMetadataBaseUrl: '/pages',
        authToken: 'synthetic',
        operatorId: 'synthetic',
        workspaceId: 'synthetic',
      },
    }),
  );
  await page.route('**/synthetic-business-type-dqe', async (route): Promise<void> => {
    const items: QueryItem[] = route.request().postDataJSON().dsl_list;
    const results = items.map((item): DqeReceipt => {
      const dimension = item.output_dims[0];
      const region = regionValues[dimension];
      if (region) {
        return { code: 'SUCCESS', data: [{ [dimension]: region }], total_count: 1 };
      }
      if (dimension === '云服务' && item.output_metrics.includes('净付费金额')) {
        expect(item.order?.limit).toBe(20);
        cloudPages.push(requireFixture(item.order?.offset, '排序偏移量'));
        return cloudServiceWindow(item);
      }
      if (item.output_metrics.some((metric): boolean => metric.startsWith('净商务折扣（原价）'))) {
        requests.push(item);
      }
      return { code: 'SUCCESS', data: [], total_count: 0 };
    });
    await route.fulfill({ json: { retCode: 'CBC.0000', results } });
  });
  await page.goto(
    '/pages/business-result-metrics?mtime=last12Months&mtime.from=2025-11&mtime.to=2026-10&region=华东地区部',
  );
  await expect(page).toHaveURL(/business-result-metrics.*region-dept=/);
  await expect
    .poll((): boolean =>
      requests.some((item): boolean => item.output_metrics.includes('净商务折扣（原价）')),
    )
    .toBe(true);
  await expect.poll((): number[] => cloudPages).toEqual([0]);
  const header = page.locator('[data-ioc-header]');
  const control = header.locator('[data-filter-id="business-type"]');
  await expect(
    page.locator('[data-filter-group="business-type"], [data-filter-group="cloud-service"]'),
  ).toHaveCount(0);
  const parent = '华为公有云CORE';
  const child = '公网REGION';

  const childPredicate = {
    dim_name: '子业务类型编码',
    dim_value_list: ['SUB_SERVICE_TYPE_PUBLIC_REGION'],
  };
  await expect
    .poll(
      (): Array<{ dimensions: string[]; predicates: Predicate[] }> =>
        requests
          .filter((request): boolean =>
            businessTypePredicates(request).some(
              (item): boolean => item.dim_name === childPredicate.dim_name,
            ),
          )
          .map((request): { dimensions: string[]; predicates: Predicate[] } => ({
            dimensions: request.output_dims,
            predicates: businessTypePredicates(request),
          })),
    )
    .toEqual(
      expect.arrayContaining([
        { dimensions: ['代表处'], predicates: [childPredicate] },
        { dimensions: [], predicates: [childPredicate] },
      ]),
    );

  await selectBusinessType(control, parent);
  await expect
    .poll((): boolean =>
      requests.some((request): boolean =>
        businessTypePredicates(request).some(
          (predicate): boolean =>
            predicate.dim_name === '业务类型编码' &&
            predicate.dim_value_list.includes('SERVICE_TYPE_HUAWEI_PUBLIC_CLOUD_CORE'),
        ),
      ),
    )
    .toBe(true);

  requests.length = 0;
  await selectBusinessType(control, child, parent);
  await expect(control.getByRole('button', { name: '业务类型', exact: true })).toHaveText(child);
  await expect(page).toHaveURL(/business-type=SUB_SERVICE_TYPE_PUBLIC_REGION/);
  expect(cloudPages).toEqual([0]);
  const restoredUrl = page.url();
  cloudPages.length = 0;
  await page.reload();
  await expect(control.getByRole('button', { name: '业务类型', exact: true })).toHaveText(child);
  await expect(page).toHaveURL(restoredUrl);

  requests.length = 0;
  await selectBusinessType(control, '全部业务类型');
  await expect.poll((): Predicate[][] => requests.map(businessTypePredicates)).toContainEqual([]);

  await selectBusinessType(control, child, parent);
  const cloudControl = header.locator('[data-filter-id="cloud-service"]');
  await cloudControl.getByRole('button', { name: '云服务排除项', exact: true }).press('ArrowDown');
  const cloudPopup = cloudControl.getByRole('dialog', { name: '云服务排除项候选' });
  const list = cloudControl.getByRole('listbox');
  await expect(list.getByRole('option', { name: '合成云服务10', exact: true })).toBeVisible();
  const initialPopupWidth = requiredBox(await cloudPopup.boundingBox()).width;
  expect(initialPopupWidth).toBeGreaterThanOrEqual(160);
  expect(cloudPages).toEqual([0]);
  await list.evaluate((element): void => {
    element.scrollTop = element.scrollHeight;
  });
  const choice = list.getByRole('option', { name: longCloudService, exact: true });
  await expect(choice).toBeVisible();
  expect(cloudPages).toEqual([0, 20]);
  await expect
    .poll(async (): Promise<number> => requiredBox(await cloudPopup.boundingBox()).width)
    .toBeGreaterThan(initialPopupWidth);
  const label = choice.getByText(longCloudService, { exact: true });
  await expect
    .poll(
      (): Promise<number> => label.evaluate((node): number => node.scrollWidth - node.clientWidth),
    )
    .toBe(0);
  await choice.click();
  await expect
    .poll((): boolean =>
      requests.some(
        ({ filter }): boolean =>
          filter.dims.some(
            (predicate): boolean => predicate.dim_name === childPredicate.dim_name,
          ) &&
          filter.dims.some(
            (predicate): boolean | undefined =>
              predicate.dim_name === '云服务' &&
              predicate.is_exclude &&
              predicate.dim_value_list.includes(longCloudService),
          ),
      ),
    )
    .toBe(true);
});

test('独立示例支持搜索并恢复子层节点', async ({ page }): Promise<void> => {
  await page.goto('/pages/filters-controls-exclusions-and-visibility#organization-chart');
  const control = page.locator('[data-filter-group="fscl-organization"]');
  const trigger = control.getByRole('button', { name: '组织', exact: true });
  await expect(trigger).toHaveText('北区');
  await trigger.click();
  await control.getByRole('textbox').fill('深圳');
  await control.getByRole('tree').getByRole('button', { name: '深圳', exact: true }).click();
  await expect(trigger).toHaveText('深圳');
  await expect(page).toHaveURL(/fscl-organization\.level=office/);
  await page.reload();
  await expect(trigger).toHaveText('深圳');
});
