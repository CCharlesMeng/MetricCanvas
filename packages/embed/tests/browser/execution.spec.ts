import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { LastFilterRequest, LastFilterStatus, RuntimeDataGateway } from '../../src';
import type TemplateFixture from '../../../page/fixtures/contract-valid/dimension-params-page.json';

type Query = Parameters<RuntimeDataGateway['fetchData']>[0];

interface RegionCandidate {
  value: string;
  label: string;
}

interface ExecutionState {
  calls: Query[];
  records: LastFilterRequest[];
  statuses: LastFilterStatus[];
}

declare global {
  interface Window {
    executionState: ExecutionState;
  }
}

const template: typeof TemplateFixture = JSON.parse(
  readFileSync(
    new URL('../../../page/fixtures/contract-valid/dimension-params-page.json', import.meta.url),
    'utf8',
  ),
);
for (const mode of ['classic', 'esm']) {
  test(`${mode} IOC执行初始快照、实际取值、部分错误与最后筛选记录`, async ({ page }): Promise<void> => {
    const document = structuredClone(template);
    Object.assign(document.filters[0], { display: 'tabs' });
    await page.goto('/examples/inline.html');
    await page.evaluate(
      async ({ pageDocument, runtimeMode }): Promise<void> => {
        window.runtime.destroy();
        const url = '/dist/metriccanvas-runtime.es.js';
        const api: typeof import('../../src') =
          runtimeMode === 'classic' ? MetricCanvas : await import(url);
        const state: ExecutionState = {
          calls: [],
          records: [],
          statuses: [],
        };
        window.executionState = state;
        const request = {
          target: {
            kind: 'draft' as const,
            ref: { pageId: pageDocument.id, revisionId: 'r1', resourceId: 'metadata' },
          },
          operationId: 'execute',
          explicitInputs: { regions: ['FORBIDDEN'] },
        };
        const response = {
          status: 'partial',
          target: request.target,
          operationId: 'execute',
          executionId: 'execution',
          conditionKey: 'allowed',
          document: pageDocument,
          appliedInputs: { regions: ['NA'], heading: 'Executed instance' },
          filterValues: {
            'region-filter': { type: 'dimension', dimension: 'region', values: ['NA'] },
          },
          dataSources: {
            sales: {
              status: 'success',
              rows: [{ region: 'NA', gmv: 100 }],
              totalCount: 1,
              conditionKey: 'allowed',
            },
            shared: {
              status: 'error',
              error: { code: 'DQE_TIMEOUT', message: 'private-provider-details' },
              conditionKey: 'allowed',
            },
            unbound: { status: 'success', rows: [], totalCount: 0, conditionKey: 'allowed' },
          },
        };
        const recorder = api.createLastFilterRecorder(
          {
            actorId: 'alice',
            workspaceId: 'workspace',
            targetMetadata: 'metadata',
            clientId: 'instance',
          },
          {
            async recordLastFilters(r: LastFilterRequest): Promise<never> {
              state.records.push(r);
              throw new Error('history offline');
            },
          },
          (s: LastFilterStatus): number => state.statuses.push(s),
        );
        const execution = api.prepareExecution(request, response, recorder.record);
        window.runtime = api.mount('#dashboard', {
          document: execution.document,
          execution,
          initialSearch: 'regions=FORBIDDEN&heading=Wrong',
          dataGateway: {
            async fetchData(
              q: Query,
            ): Promise<{ rows: Array<{ region: string; gmv: number }>; totalCount: number }> {
              state.calls.push(q);
              const filter = q.filterValues[0];
              const selected = filter && 'values' in filter ? filter.values : [];
              return { rows: [{ region: selected.join('|') || 'ALL', gmv: 1 }], totalCount: 1 };
            },
            async fetchDimensionValues(): Promise<{
              kind: 'values';
              candidates: RegionCandidate[];
            }> {
              return {
                kind: 'values',
                candidates: ['NA', 'APAC'].map(
                  (value): RegionCandidate => ({ value, label: value }),
                ),
              };
            },
          },
        });
      },
      { pageDocument: document, runtimeMode: mode },
    );
    await expect(
      page.getByRole('heading', { name: 'Executed instance', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('table').first().getByText('NA', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('table').nth(1).locator('tbody')).toHaveText('暂无数据');
    await expect(page.getByText('private-provider-details', { exact: false })).toHaveCount(0);
    expect(await page.evaluate((): number => window.executionState.calls.length)).toBe(0);
    await page.evaluate((): void => history.replaceState(null, '', '?regions=FORBIDDEN'));
    await page.getByRole('tab', { name: 'APAC', exact: true }).click();
    await expect(page.getByRole('table').first().getByText('APAC', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: '全部', exact: true }).click();
    await expect(page.getByRole('table').first().getByText('ALL', { exact: true })).toBeVisible();
    await expect
      .poll((): Promise<number> => page.evaluate((): number => window.executionState.records.length))
      .toBe(2);
    expect(
      await page.evaluate(
        (): Array<Array<string | number>> =>
          window.executionState.records.map(
            (r): Array<string | number> => [
              r.actorId,
              r.workspaceId,
              r.targetMetadata,
              r.clientSequence,
            ],
          ),
      ),
    ).toEqual([
      ['alice', 'workspace', 'metadata', 1],
      ['alice', 'workspace', 'metadata', 2],
    ]);
    await expect
      .poll(
        (): Promise<'unavailable' | 'recorded' | 'failed' | undefined> =>
          page.evaluate(
            (): 'unavailable' | 'recorded' | 'failed' | undefined =>
              window.executionState.statuses.at(-1)?.status,
          ),
      )
      .toBe('failed');
    await expect(page.getByRole('table').first().getByText('ALL', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate((): number => window.executionState.calls.length)).toBe(2);
  });
}
