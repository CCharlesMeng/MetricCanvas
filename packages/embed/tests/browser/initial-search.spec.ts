import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type DocumentFixture from '../fixtures/embed-url-params.json';
import type DimensionParams from '../../../page/fixtures/contract-valid/dimension-params-page.json';

type ParamsPage = typeof DimensionParams;
type QueryFixture = Omit<ParamsPage, 'dataSources'> & {
  dataSources: Pick<ParamsPage['dataSources'], 'shared'>;
};

const document: typeof DocumentFixture = JSON.parse(
  readFileSync(new URL('../fixtures/embed-url-params.json', import.meta.url), 'utf8'),
);

async function open(page: Page, mode: string, url: string, initialSearch?: string): Promise<void> {
  await page.goto(`/examples/inline.html${url}`);
  await page.evaluate(
    async ({ pageDocument, runtimeMode, searchInput }): Promise<void> => {
      window.runtime.destroy();
      const moduleURL = '/dist/metriccanvas-runtime.es.js';
      const api: typeof import('../../src') =
        runtimeMode === 'esm' ? await import(moduleURL) : await MetricCanvas.ready;
      window.pageDocument = pageDocument;
      window.runtime = api.mount('#dashboard', {
        document: pageDocument,
        ...(searchInput === undefined ? {} : { initialSearch: searchInput }),
      });
    },
    { pageDocument: document, runtimeMode: mode, searchInput: initialSearch },
  );
}

for (const mode of ['esm', 'classic']) {
  test(`${mode}: omitted initialSearch reads the browser query`, async ({ page }): Promise<void> => {
    await open(page, mode, `?account-name=${encodeURIComponent('合成+账号&=%20')}`);
    await expect(page.getByText('合成+账号&=%20', { exact: true })).toBeVisible();
  });
  test(`${mode}: hash route wins over the same outer query key`, async ({ page }): Promise<void> => {
    await open(page, mode, '?account-name=outer&tenant=x#/detail?account-name=hash');
    await expect(page.getByText('hash', { exact: true })).toBeVisible();
  });
  test(`${mode}: explicit search overrides browser and hash inputs`, async ({ page }): Promise<void> => {
    await open(
      page,
      mode,
      '?account-name=outer#/detail?account-name=hash',
      '?account-name=explicit',
    );
    await expect(page.getByText('explicit', { exact: true })).toBeVisible();
  });
  test(`${mode}: explicit empty search disables URL inheritance`, async ({ page }): Promise<void> => {
    await open(page, mode, '?account-name=outer', '');
    await expect(page.getByText('—', { exact: true })).toBeVisible();
    await expect(page.getByText('outer', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'URL 账号参数', exact: true })).toBeVisible();
  });
  test(`${mode}: URL changes wait for update; omitted update input rereads URL`, async ({
    page,
  }): Promise<void> => {
    await open(page, mode, '?account-name=first');
    await expect(page.getByText('first', { exact: true })).toBeVisible();
    await page.evaluate((): void => history.replaceState(null, '', '?account-name=second'));
    await expect(page.getByText('first', { exact: true })).toBeVisible();
    await page.evaluate((): void => window.runtime.update({ document: window.pageDocument }));
    await expect(page.getByText('second', { exact: true })).toBeVisible();
  });
  test(`${mode}: repeated single account values remain invalid`, async ({ page }): Promise<void> => {
    await open(page, mode, '#/detail?account-name=one&account-name=two');
    await expect(page.getByText('—', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'URL 账号参数', exact: true })).toBeVisible();
  });
}

interface RequestItem {
  output_metrics: string[];
  filter: { dims: unknown[] };
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isRequestItem(value: unknown): value is RequestItem {
  if (!isRecordObject(value)) {
    return false;
  }
  if (!('filter' in value) || !('output_metrics' in value)) {
    return false;
  }
  const filter = value.filter;
  const hasStringMetrics =
    Array.isArray(value.output_metrics) &&
    value.output_metrics.every((item: unknown): boolean => typeof item === 'string');
  return hasStringMetrics && isRecordObject(filter) && Array.isArray(filter.dims);
}

test('automatic input reaches native DQE conditions and missing input blocks requests', async ({
  page,
}): Promise<void> => {
  const raw: QueryFixture = JSON.parse(
    readFileSync(
      new URL('../../../page/fixtures/contract-valid/dimension-params-page.json', import.meta.url),
      'utf8',
    ),
  );
  delete raw.params[0].default;
  // Isolate the immutable parameter consumer from independent candidate-gated filters.
  raw.dataSources = { shared: raw.dataSources.shared };
  raw.filters = [];
  raw.sections[0].components = raw.sections[0].components.filter((component: { id: string }): boolean =>
    ['heading', 'shared-table'].includes(component.id),
  );
  delete raw.sections[0].components[1].props.actions;
  const requests: RequestItem[] = [];
  await page.route('**/url-params-dqe', async (route): Promise<void> => {
    const payload: unknown = route.request().postDataJSON();
    if (!payload || typeof payload !== 'object' || !('dsl_list' in payload)) {
      throw new Error('Missing request items');
    }
    const items = payload.dsl_list;
    if (!Array.isArray(items) || !items.every(isRequestItem)) {
      throw new Error('Invalid request items');
    }
    requests.push(...items);
    await route.fulfill({
      json: {
        retCode: 'CBC.0000',
        results: items.map(
          (): { code: string; data: Array<{ region: string; gmv: number }>; total_count: number } => ({
            code: 'SUCCESS',
            data: [{ region: 'EU', gmv: 1 }],
            total_count: 1,
          }),
        ),
      },
    });
  });
  await page.goto('/examples/inline.html?regions=EU&regions=NA&heading=FromURL&unused=remove');
  await page.evaluate((pageDocument): void => {
    window.runtime.destroy();
    window.runtime = MetricCanvas.mount('#dashboard', {
      document: pageDocument,
      dataGateway: MetricCanvas.createDqeGateway({ endpoint: '/url-params-dqe' }),
    });
  }, raw);
  await expect.poll((): number => requests.filter((q): boolean => q.output_metrics.length > 0).length).toBe(1);
  // floor-allow: 默认改为自动保留未知外部 query 参数（经用户明确确认规格变更）
  expect(new URL(page.url()).searchParams.get('unused')).toBe('remove');
  const bound = requests.filter((q): boolean => q.output_metrics.length > 0 && q.filter.dims.length > 0);
  expect(bound).toHaveLength(1);
  for (const query of bound) {
    expect(query.filter.dims).toContainEqual({ dim_name: 'region', dim_value_list: ['EU', 'NA'] });
  }
  requests.length = 0;
  await page.evaluate((pageDocument): void => {
    history.replaceState(null, '', '/examples/inline.html');
    window.runtime.update({
      document: pageDocument,
      dataGateway: MetricCanvas.createDqeGateway({ endpoint: '/url-params-dqe' }),
    });
  }, raw);
  await expect(page.getByRole('heading', { name: 'Regional sales', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'region', exact: true })).toBeVisible();
  await expect(page.getByRole('table').getByText('暂无数据', { exact: true })).toBeVisible();
  expect(requests).toHaveLength(0);
});
