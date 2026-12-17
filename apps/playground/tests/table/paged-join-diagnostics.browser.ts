import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { type DqeReceipt, requireFixture } from '../fixture-values';
const requireTs = createRequire(import.meta.url);
requireTs('tsx/cjs');
const { executeDqeItem } = requireTs(
  '../../../../tools/dqe-sim/src/execute.ts',
) as typeof import('../../../../tools/dqe-sim/src/execute');

interface PagedJoinQuery {
  output_dims?: string[];
  output_metrics?: string[];
  filter?: { time?: { start?: string } };
}

for (const mode of ['ready', 'null', 'duplicate', 'truncated', 'budget'] as const) {
  test(`pagedJoin ${mode}: shows usable data warnings or retains a resource failure`, async ({
    page,
  }, info): Promise<void> => {
    const requests: string[][] = [];
    const logs: Array<Promise<unknown[]>> = [];
    await page.exposeFunction('__recordPagedJoinWarning', (entry: unknown[]): void => {
      logs.push(Promise.resolve(entry));
    });
    await page.addInitScript((): void => {
      window.addEventListener('metriccanvas:debug-warning', (event): void => {
        const detail = (event as CustomEvent<{ message: string; details: unknown[] }>).detail;
        (
          window as typeof window & { __recordPagedJoinWarning?: (entry: unknown[]) => void }
        ).__recordPagedJoinWarning?.([detail.message, ...detail.details]);
      });
    });
    page.on('console', (message): void => {
      if (message.type() === 'error' || message.type() === 'warning') {
        logs.push(
          Promise.all(
            message.args().map((arg): Promise<unknown> => arg.jsonValue().catch((): null => null)),
          ),
        );
      }
    });
    await page.addInitScript((): typeof window =>
      Object.assign(window, {
        __METRICCANVAS__: {
          dqeEndpoint: '/synthetic-join-dqe',
          pageMetadataBaseUrl: '/pages',
          authToken: 'synthetic',
          operatorId: 'synthetic',
          workspaceId: 'synthetic',
        },
      }),
    );
    await page.route('**/synthetic-join-dqe', async (route): Promise<void> => {
      const pjdMetrics = new Set([
        'bidding_amount',
        'bidding_rank',
        'support_rate',
        'analysis_meeting_rate',
        'current_month_new_signed_amount',
        'project_initiation_rate',
      ]);
      const isPjdItem = (item: PagedJoinQuery): boolean =>
        item.filter?.time?.start === '2026-09' &&
        item.output_dims?.includes('rep_office_code') === true &&
        ((item.output_metrics?.length ?? 0) === 0 ||
          requireFixture(item.output_metrics, '输出指标').some((metric): boolean =>
            pjdMetrics.has(metric),
          ));
      const body: { dsl_list: PagedJoinQuery[] } = route.request().postDataJSON();
      const pjdItems = body.dsl_list.filter(isPjdItem);
      if (pjdItems.length > 0) {
        requests.push(pjdItems.map((item): string => (item.output_metrics ?? []).join(',')));
      }
      const results = body.dsl_list.map((item): ReturnType<typeof executeDqeItem> | DqeReceipt =>
        isPjdItem(item) ? executeDqeItem(item) : { code: 'SUCCESS', data: [], total_count: 0 },
      );
      for (let idx = 0; idx < body.dsl_list.length; idx++) {
        const item = body.dsl_list[idx];
        if (isPjdItem(item) && item.output_metrics?.length === 0) {
          const result = results[idx];
          if (mode === 'null' && result.data?.[0]) {
            result.data[0].rep_office_code = null;
          }
          if (mode === 'duplicate' && result.data?.[1] && result.data?.[0]) {
            result.data[1].rep_office_code = result.data[0].rep_office_code;
          }
          if (mode === 'truncated') {
            result.total_count = 9;
          }
          if (mode === 'budget') {
            result.total_count = 1001;
          }
        }
      }
      await route.fulfill({ json: { retCode: 'CBC.0000', results } });
    });
    await page.goto(
      '/pages/table-joins-union-and-recovery?section=pjd-overview&mqt-period.from=2026-08&mqt-period.to=2026-08#pjd-overview',
    );
    const table = page.locator('[data-component="pjd-overview/pjd-office-overview-table"]');
    await expect(table.getByRole('table')).toBeVisible({ timeout: 15_000 });
    await table.scrollIntoViewIfNeeded();
    if (mode === 'ready') {
      await expect(table.locator('tbody tr')).toHaveCount(3);
      await expect(table.getByRole('cell', { name: '上海代表处', exact: true })).toBeVisible();
      // @test-governance-allow-assertion-change: queued DQE execution runs each source member query independently in dqe/transport.ts
      expect(new Set(requests.flat().filter(Boolean)).size).toBe(5);
    } else if (mode !== 'budget') {
      await expect(table.locator('tbody tr')).toHaveCount(3);
      await expect(table.locator('.total')).toContainText(mode === 'truncated' ? '8' : '7');
      await expect(table.getByText('部分数据异常，当前展示可用结果', { exact: true })).toHaveCount(
        0,
      );
      await expect
        .poll(async (): Promise<string> => JSON.stringify(await Promise.all(logs)))
        .toContain('TABLE_RESULT_RECOVERED');
      const text = JSON.stringify(await Promise.all(logs));
      expect(text).toContain('pjd-office-directory');
      expect(text).not.toContain('上海');
      expect(text).not.toContain('SH-01');
    } else {
      await expect(table.getByRole('cell', { name: '暂无数据', exact: true })).toBeVisible();
      const code = 'DQE_QUERY_REJECTED';
      await expect
        .poll(async (): Promise<string> => JSON.stringify(await Promise.all(logs)))
        .toContain(code);
      const output = await Promise.all(logs);
      const text = JSON.stringify(output);
      for (const locator of [
        'pjd-office-overview',
        'directory',
        'pjd-office-directory',
        'rep-office-code',
        'rep_office_code',
        '/dataSources/pjd-office-overview/source/members/directory/key',
      ]) {
        expect(text).toContain(locator);
      }
      expect(text).toContain('maxRows=1000');
      expect(text).not.toContain('上海');
      expect(text).not.toContain('SH-01');
      expect(
        requests.filter((batch): boolean => batch.length === 1 && batch[0] === '').length,
      ).toBeGreaterThanOrEqual(1);
      // @test-governance-allow-assertion-change: queued DQE execution runs each source member query independently in dqe/transport.ts
      expect(requests.some((batch): boolean => batch.some(Boolean))).toBe(false);
      await expect(table.getByText(code)).toHaveCount(0);
    }
    await page.screenshot({ path: info.outputPath(`${mode}.png`) });
  });
}
