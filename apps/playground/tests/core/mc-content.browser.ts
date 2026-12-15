import { expect, test } from '@playwright/test';
import { requireFixture } from '../fixture-values';

test('MC diagnostics render in the product engine with sorting and narrow scrolling', async ({
  page,
}, info): Promise<void> => {
  const failures: string[] = [];
  page.on('pageerror', (error): number => failures.push(error.message));
  await page.goto('/pages/mc-content-layout-demo');
  await expect(page.getByText('同源知识有界读取', { exact: true })).toBeVisible();
  await expect(page.getByText('完整工具参数', { exact: true })).toBeVisible();
  await expect(page.getByText('来源覆盖对账', { exact: true })).toBeVisible();
  await expect(page.getByText('安装文件完整性', { exact: true })).toBeVisible();
  await expect(page.getByText('运行依赖预检', { exact: true })).toBeVisible();
  await expect(page.getByText('换行转换拒绝', { exact: true })).toBeVisible();
  const composition = page.getByRole('row').filter({ hasText: '装配失败定位' });
  await expect(composition).toContainText('failed');
  await expect(composition).toContainText('input:/sections/0/blocks/0');
  await expect(composition).toContainText('document:/dataSources/sample/fields/region');
  const detail = page.getByRole('paragraph').filter({ hasText: '装配失败定位（合成）：' });
  await expect(detail).toBeVisible();
  await expect(detail).toContainText(
    'QUERY_MAPPING_ERROR document: → dataSources → sample → fields → region → queryField',
  );
  const table = page.locator('table').first();
  await expect(table).toContainText('not_run');
  await expect(table).toContainText('CONTENT_RESOURCE_MISMATCH / line-endings');
  const before = await table.locator('tbody tr').first().textContent();
  await table.getByRole('button', { name: '检查项', exact: true }).click();
  await expect(table.locator('tbody tr').first()).not.toHaveText(
    requireFixture(before, '表格初始正文'),
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(table).toBeVisible();
    await expect(detail).toBeVisible();
    expect(
      await detail.evaluate((element): boolean => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    expect(
      await page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath(`mc-content-${width}.png`), fullPage: true });
  }
  expect(failures).toEqual([]);
});

// @test-governance-allow-assertion-change: retire legacy /compat/ mc-layout/schema-upgrade UI tests per Wave T3 plan §4 (unit-tested in packages/page & tests/local-authoring/local-authoring-upgrade.test.ts)
test('semantic chart-filter migration replays with the real engine and local DQE simulator', async ({
  page,
}, info): Promise<void> => {
  const { readFileSync } = await import('node:fs');
  const { createRequire } = await import('node:module');
  const { upgradePageDocument } = await import('../../../../packages/page/src/upgrade/upgrade-document');
  const requireTs = createRequire(import.meta.url);
  requireTs('tsx/cjs');
  const { executeDqeItem } = requireTs(
    '../../../../tools/dqe-sim/src/execute.ts',
  ) as typeof import('../../../../tools/dqe-sim/src/execute');
  const input: unknown = JSON.parse(
    readFileSync(
      new URL(
        '../../../../tools/fixtures/local-authoring-upgrade/chart-filter.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const migrated = upgradePageDocument(input);
  expect(migrated.ok).toBe(true);
  if (!migrated.ok) {
    return;
  }
  expect(migrated.changes.filter((change): boolean => change.rule === 'chart-filter')).toHaveLength(
    4,
  );
  const requests: string[] = [];
  await page.addInitScript((): typeof window =>
    Object.assign(window, {
      __METRICCANVAS__: {
        dqeEndpoint: '/synthetic-mc-dqe',
        pageMetadataBaseUrl: '/pages',
        authToken: 'synthetic',
        operatorId: 'synthetic',
        workspaceId: 'synthetic',
      },
    }),
  );
  await page.route('**/synthetic-mc-dqe', async (route): Promise<void> => {
    const body: { dsl_list: unknown[] } = route.request().postDataJSON();
    requests.push(JSON.stringify(body));
    await route.fulfill({
      json: { retCode: 'CBC.0000', retDesc: null, results: body.dsl_list.map(executeDqeItem) },
    });
  });
  await page.goto('/preview');
  await page
    .getByRole('textbox', { name: 'Page JSON 编辑器' })
    .fill(JSON.stringify(migrated.document));
  await expect(page.getByText('契约有效', { exact: true })).toBeVisible();
  const filter = page.getByRole('group', { name: '订单对比区域', exact: true });
  await expect(filter.getByRole('button', { name: '海外', exact: true })).toBeVisible();
  const previousRequests = requests.length;
  await filter.getByRole('button', { name: '海外', exact: true }).click();
  await expect(filter.getByRole('button', { name: '海外', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect
    .poll((): boolean =>
      requests
        .slice(previousRequests)
        .some(
          (value): boolean => value.includes('chart_demo_orders') && value.includes('OVERSEAS'),
        ),
    )
    .toBe(true);
  await expect(page.getByText('Page 文档未通过契约校验', { exact: true })).toHaveCount(0);
  await page
    .locator('.render-panel')
    .screenshot({ path: info.outputPath('semantic-migration-sim.png') });
});

test('the browser context requests reduced motion before navigation', async ({
  page,
}): Promise<void> => {
  const reduced = await page.evaluate(
    (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  expect(reduced).toBe(true);
});
