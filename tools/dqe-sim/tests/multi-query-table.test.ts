import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createDqeGateway } from '../../../packages/data-execution/src/dqe';
import {
  createSourceProgram,
  defaultSourceView,
  initialFilterValues,
} from '../../../packages/data-execution/src/runtime';
import { parsePage } from '../../../packages/page/src';
import type { DataSnapshot } from '../../../packages/page/src/internal';
import fixture from '../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import { executeMultiQueryTable } from '../src/multi-query-table';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../src/server';

it('executes selection/fill, complete cross-source filters and complete export through HTTP DQE encoding', async (): Promise<void> => {
  const server = createDqeSimServer({ logger: false });
  await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw Error('server');
  }
  const parsed = parsePage(fixture);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  let root = 'mqt-office-overview';
  const program = createSourceProgram(page, {
    gateway: createDqeGateway({ endpoint: `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}` }),
  });
  let view = defaultSourceView(page, root);
  async function read(
    purpose: 'screen' | 'complete' = 'screen',
  ): Promise<DataSnapshot | undefined> {
    let result: DataSnapshot | undefined;
    for await (const update of program.read({
      roots: [root],
      conditions: initialFilterValues(page.filters ?? []),
      views: new Map([[root, view]]),
      purpose,
      freshness: 'refresh',
    })) {
      if (update.sourceId === root) {
        result = update.snapshot;
      }
    }
    return result;
  }
  try {
    expect(await read()).toMatchObject({
      status: 'ready',
      totalCount: 8,
      rows: [
        { 'rep-office-code': 'SH-01' },
        { 'rep-office-code': 'BJ-01' },
        { 'rep-office-code': 'GD-01' },
      ],
    });
    view = { ...view, sort: [{ field: 'analysis-meeting-rate', direction: 'desc' }] };
    expect(await read()).toMatchObject({
      status: 'ready',
      totalCount: 8,
      rows: [
        { 'rep-office-code': 'SH-01' },
        { 'rep-office-code': 'SZ-01' },
        { 'rep-office-code': 'BJ-01' },
      ],
    });
    const full = await read('complete');
    expect(full?.status === 'ready' && full.rows.length).toBe(8);
    view = { ...view, predicates: [{ field: 'bidding-amount', op: 'gte', value: 150000000 }] };
    expect(await read()).toMatchObject({ status: 'ready', totalCount: 3 });
    view = { ...view, predicates: [{ field: 'analysis-meeting-rate', op: 'gte', value: 85 }] };
    expect(await read()).toMatchObject({ status: 'ready', totalCount: 2 });
    root = 'office-overview-fixed-rank';
    view = {
      ...defaultSourceView(page, root),
      sort: [{ field: 'analysis-meeting-rate', direction: 'desc' }],
    };
    expect(await read()).toMatchObject({
      status: 'ready',
      totalCount: 8,
      rows: [
        { 'rep-office-code': 'SH-01', 'bidding-rank': 1 },
        { 'rep-office-code': 'SZ-01', 'bidding-rank': 4 },
        { 'rep-office-code': 'BJ-01', 'bidding-rank': 2 },
      ],
    });
    view = { ...view, pageIndex: 1 };
    expect(await read()).toMatchObject({
      status: 'ready',
      rows: [
        { 'rep-office-code': 'HZ-01', 'bidding-rank': 5 },
        { 'rep-office-code': 'CD-01', 'bidding-rank': 6 },
        { 'rep-office-code': 'GD-01', 'bidding-rank': 3 },
      ],
    });
    view = {
      ...view,
      pageIndex: 0,
      predicates: [{ field: 'analysis-meeting-rate', op: 'gte', value: 85 }],
    };
    expect(await read()).toMatchObject({
      status: 'ready',
      totalCount: 2,
      rows: [
        { 'rep-office-code': 'SH-01', 'bidding-rank': 1 },
        { 'rep-office-code': 'SZ-01', 'bidding-rank': 4 },
      ],
    });
    view = { ...view, predicates: [], search: { query: '天津', fields: ['rep-office-name'] } };
    expect(await read('complete')).toMatchObject({
      status: 'ready',
      totalCount: 1,
      rows: [{ 'rep-office-code': 'TJ-01', 'bidding-rank': 8 }],
    });
  } finally {
    program.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject): typeof server =>
      server.close((e): void => (e ? reject(e) : resolve())),
    );
  }
});

it.each(['complete', 'query', 'invalid'])(
  'the copy-ready real-acceptance CLI mechanics run against Sim without claiming real evidence (%s pagination)',
  async (mode): Promise<void> => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const server = createDqeSimServer({ logger: false });
    await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw Error('server');
    }
    const directory = mkdtempSync(join(tmpdir(), 'mc-sim-join-'));
    try {
      let file = 'pages/capabilities/table/table-joins-union-and-recovery.json';
      if (mode !== 'complete') {
        const page = structuredClone(fixture);
        expect(
          Reflect.deleteProperty(page.dataSources['mqt-office-overview'].source, 'fallback'),
        ).toBe(true);
        if (mode === 'query') {
          Object.assign(page.dataSources['mqt-office-overview'].source.pagination, {
            mode: 'query',
            batchSize: 3,
          });
        }
        file = join(directory, 'page.json');
        writeFileSync(file, JSON.stringify(page));
      }
      const execution = promisify(execFile)(
        process.execPath,
        ['--import', 'tsx', 'tools/scripts/verify-paged-join-real.ts', file, 'mqt-office-overview'],
        {
          env: {
            ...process.env,
            METRICCANVAS_DQE_ENDPOINT: `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}`,
            METRICCANVAS_DQE_HEADERS: '{}',
          },
          timeout: 60000,
        },
      );
      if (mode === 'invalid') {
        await expect(execution).rejects.toMatchObject({
          code: 1,
          stdout: expect.stringContaining('"status":"FAIL"'),
        });
        return;
      }
      const result = await execution;
      const receipt: unknown = JSON.parse(result.stdout);
      if (!isRecord(receipt) || !isInputArray(receipt.results)) {
        throw new Error('Expected verification receipt');
      }
      expect(receipt.status).toBe('PASS');
      expect(receipt.domainRows).toBe(8);
      expect(
        receipt.results.find((v): boolean => isRecord(v) && v.case === 'complete-export'),
      ).toMatchObject({ rows: 8, passed: true });
      expect(receipt.results).toContainEqual(
        expect.objectContaining({ case: 'page2:support-rate:desc', passed: true }),
      );
      if (mode === 'complete') {
        expect(receipt.results).toContainEqual(
          expect.objectContaining({ case: 'cross-source-filter', passed: true }),
        );
      } else {
        expect(receipt.results).not.toContainEqual(
          expect.objectContaining({ case: 'cross-source-filter' }),
        );
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
      server.closeAllConnections();
      await new Promise<void>((resolve, reject): typeof server =>
        server.close((e): void => (e ? reject(e) : resolve())),
      );
    }
  },
);

it('uses the full-month rank for a single office and refuses unsupported rank comparisons', (): void => {
  const query = (operator: string): Record<string, unknown> => ({
    output_dims: ['rep_office_code'],
    output_metrics: ['bidding_amount', 'bidding_rank'],
    filter: {
      time: { period: 'month', start: '202609', end: '202609' },
      dims: [{ dim_name: 'rep_office_code', dim_value_list: ['SZ-01'] }],
      metrics: [{ metric_name: 'bidding_rank', metric_value_list: [4], operator }],
    },
    order: { offset: 0, limit: 1 },
  });
  expect(executeMultiQueryTable(query('>='))).toMatchObject({
    code: 'SUCCESS',
    data: [{ rep_office_code: 'SZ-01', bidding_rank: 4 }],
    total_count: 1,
  });
  expect(executeMultiQueryTable(query('>'))).toMatchObject({
    code: 'DQE_SIM_UNSUPPORTED_QUERY',
    data: [],
    total_count: 0,
  });
});
