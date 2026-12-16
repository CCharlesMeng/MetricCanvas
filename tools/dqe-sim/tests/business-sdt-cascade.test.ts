import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { createDqeGateway } from '../../../packages/engine/data-gateway/src/index';
import { prepareExportSnapshots } from '../../../packages/engine/runtime/src/export-snapshots';
import {
  orchestrate,
  type PageDataSnapshots,
} from '../../../packages/engine/runtime/src/orchestrator';
import type { FieldValue } from '../../../packages/page/src/internal';
import { parsePage } from '../../../packages/page/src/validate';
import reportFiltersAndQueriesFixture from '../../../pages/capabilities/report/report-filters-and-queries.json';
import fixture from '../fixtures/business-sdt-cascade.json';
import october from '../fixtures/business-sdt-cascade-october.json';
import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import { executeBusinessSdt } from '../src/business-sdt';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../src/server';
import { type DimensionQuery, requiredFixture } from './required-fixture';

it.each([fixture, october])(
  'HTTP accepts ISO and compact $month identically for Top5 and stages',
  async (dataset): Promise<void> => {
    const document = structuredClone(reportFiltersAndQueriesFixture);
    const server = createDqeSimServer({ logger: (): void => {} });
    await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}${DQE_EXECUTE_PATH}`;
    try {
      for (const suffix of ['', '-stages'] as const) {
        const item: DimensionQuery & {
          filter: { time: { period: string; start: unknown; end: unknown } };
        } = structuredClone(
          document.dataSources[`project-efficiency-bottom5${suffix}`].source.query.body.dsl_list[0],
        );
        if (suffix) {
          item.filter.dims = [
            {
              dim_name: '商务编号',
              dim_value_list: dataset.projects.slice(0, 5).map((row): string => row.商务编号),
            },
          ];
        }
        const results = [];
        for (const month of [
          dataset.month,
          `${dataset.month.slice(0, 4)}-${dataset.month.slice(4)}`,
        ]) {
          item.filter.time = { period: 'month', start: month, end: month };
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ dsl_list: [item] }),
          });
          const payload: unknown = await response.json();
          if (!isRecord(payload) || !isInputArray(payload.results)) {
            throw new Error('Expected DQE results');
          }
          const result = payload.results[0];
          if (!isRecord(result) || !isInputArray(result.data)) {
            throw new Error('Expected DQE rows');
          }
          expect(result.code).toBe('SUCCESS');
          expect(result.data.length).toBeGreaterThan(0);
          results.push(result);
        }
        expect(results[0]).toEqual(results[1]);
        for (const month of ['2026--09', '2026-9', '2026-13', '0000-09', 202609, null]) {
          item.filter.time = { period: 'month', start: month, end: month };
          expect(executeBusinessSdt(item)?.code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
        }
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject): typeof server =>
        server.close((error): void => (error ? reject(error) : resolve())),
      );
    }
  },
);

interface SdtExchange {
  request: { dsl_list: Array<Record<string, unknown>> };
  response: unknown;
}

function assertStageResults(
  exchanges: SdtExchange[],
  snapshots: PageDataSnapshots,
  dataset: typeof fixture | typeof october,
): void {
  const first = exchanges
    .slice(0, 2)
    .flatMap((exchange): Record<string, unknown>[] => exchange.request.dsl_list);
  expect(first).toHaveLength(2);
  expect(first.every((item): boolean => (item.output_dims as string[]).includes('客户名称'))).toBe(
    true,
  );
  const second = exchanges
    .slice(2)
    .flatMap((exchange): Record<string, unknown>[] => exchange.request.dsl_list);
  expect(second).toHaveLength(2);
  expect(second.every((item): boolean => (item.output_dims as string[]).includes('阶段名称'))).toBe(
    true,
  );
  for (const rank of ['bottom5', 'top5'] as const) {
    const id = `project-efficiency-${rank}`;
    const snapshot = snapshots.get(id);
    if (snapshot?.status !== 'ready') {
      throw new Error('ready');
    }
    expect(snapshot.rows).toHaveLength(5);
    const ids = snapshot.rows.map((row): FieldValue => row['commerce-id']);
    const request = second.find((item): boolean => {
      const filter = item.filter as { dims: Array<{ dim_value_list: string[] }> };
      return ids.every((value): boolean => filter.dims[0].dim_value_list.includes(String(value)));
    });
    expect(request).toBeDefined();
    expect(
      (requiredFixture(request, id).filter as { dims: Array<{ dim_value_list: string[] }> }).dims[0]
        .dim_value_list,
    ).toHaveLength(5);
    for (const row of snapshot.rows) {
      for (const [category, prefix] of [
        ['代表处SDT', 'rep-office'],
        ['地区部SDT', 'region'],
        ['华为云计算SDT', 'cloud'],
      ]) {
        const stage = dataset.stages.find(
          (value): boolean =>
            value.商务编号 === row['commerce-id'] && value.阶段名称 === category,
        );
        expect(row[`${prefix}-time`]).toBe(stage?.SDT成员决策时长 ?? null);
        expect(row[`${prefix}-count`]).toBe(stage?.SDT成员决策次数 ?? null);
      }
    }
  }
}

function parseSdtScenario(month: string): Extract<ReturnType<typeof parsePage>, { ok: true }> {
  const document = structuredClone(reportFiltersAndQueriesFixture);
  for (const rank of ['bottom5', 'top5'] as const) {
    for (const suffix of ['', '-stages'] as const) {
      const time =
        document.dataSources[`project-efficiency-${rank}${suffix}`].source.query.body.dsl_list[0]
          .filter.time;
      time.start = month;
      time.end = month;
    }
  }
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed;
}

it.each([fixture, october])(
  'real local HTTP: $month uses its own identifiers in both Top5 tables and export',
  async (dataset): Promise<void> => {
    const parsed = parseSdtScenario(dataset.month);
    const sdtSections = new Set([
      'sdtc-report-header',
      'rep-office-sdt-overview',
      'rep-office-efficiency-section',
      'region-efficiency-section',
      'project-efficiency-section',
      'decision-maker-efficiency-section',
    ]);
    const scenarioPage = {
      ...parsed.page,
      sections: parsed.page.sections.filter((section): boolean => sdtSections.has(section.id)),
    };
    const exchanges: SdtExchange[] = [];
    const server = createDqeSimServer({
      logger: (message): number =>
        exchanges.push(JSON.parse(message.slice(message.indexOf('\n') + 1))),
    });
    await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
    const gateway = createDqeGateway({
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}${DQE_EXECUTE_PATH}`,
    });
    const stream = orchestrate(scenarioPage, gateway);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((value): PageDataSnapshots => (snapshots = value));
    try {
      await expect
        .poll(
          (): 'error' | 'ready' | 'loading' | 'empty' | undefined =>
            snapshots.get('project-efficiency-bottom5')?.status,
        )
        .toBe('ready');
      await expect
        .poll(
          (): 'error' | 'ready' | 'loading' | 'empty' | undefined =>
            snapshots.get('project-efficiency-top5')?.status,
        )
        .toBe('ready');
      expect(exchanges).toHaveLength(4);
      expect(exchanges.every((exchange): boolean => exchange.request.dsl_list.length === 1)).toBe(
        true,
      );
      assertStageResults(exchanges, snapshots, dataset);
      const exportPage = {
        ...parsed.page,
        sections: parsed.page.sections.filter(
          (section): boolean => section.id === 'project-efficiency-section',
        ),
      };
      const exported = await prepareExportSnapshots(
        exportPage,
        gateway,
        {
          queries: stream.captureQueries(),
          filters: new Map(),
          signal: new AbortController().signal,
        },
      );
      expect(exported.get('project-efficiency-bottom5')).toEqual(
        snapshots.get('project-efficiency-bottom5'),
      );
      expect(exported.get('project-efficiency-top5')).toEqual(
        snapshots.get('project-efficiency-top5'),
      );
      if (process.env.SDT_EVIDENCE_PATH) {
        writeFileSync(
          dataset.month === '202609'
            ? process.env.SDT_EVIDENCE_PATH
            : process.env.SDT_EVIDENCE_PATH.replace('.json', '-october.json'),
          JSON.stringify(
            {
              kind: 'local-http-simulation',
              month: dataset.month,
              exchanges,
              snapshots: Object.fromEntries(snapshots),
              exported: Object.fromEntries(exported),
            },
            null,
            2,
          ),
        );
      }
    } finally {
      stop();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject): typeof server =>
        server.close((error): void => (error ? reject(error) : resolve())),
      );
    }
  },
);

it('simulator rejects empty or unknown detail sets rather than executing an unfiltered query', (): void => {
  for (const ids of [[], ['UNKNOWN']]) {
    expect(
      executeBusinessSdt({
        output_dims: ['商务编号', '阶段名称'],
        output_metrics: ['SDT成员决策时长', 'SDT成员决策次数'],
        filter: {
          time: { period: 'month', start: '202609', end: '202609' },
          dims: [{ dim_name: '商务编号', dim_value_list: ids }],
          metrics: [],
        },
        order: {},
      })?.code,
    ).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  }
});
