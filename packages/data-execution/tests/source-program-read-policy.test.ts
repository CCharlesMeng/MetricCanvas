import { parsePage } from '@metriccanvas/page';
import type { DataSnapshot, Page, Row } from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import { createUnionPreview } from '../../../apps/playground/fixtures/decision-opinion/union-gateway';
import pagedJoinFixture from '../../page/fixtures/contract-valid/paged-join-page.json';
import pagedUnionFixture from '../../page/fixtures/contract-valid/paged-union-page.json';
import type { DataGateway } from '../src/ports';
import { initialFilterValues } from '../src/query/filter-values';
import { SourceRangeError } from '../src/source-program/range-policy';
import { createSourceProgram, defaultSourceView } from '../src/source-program/session';
import { officeGateway } from './fixtures/office-gateway';

function parseFixture(raw: unknown): Page {
  const parsed = parsePage(raw);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.page;
}

function ordinaryPage(withInitial = false): Page {
  const rows: Row[] = [
    { region: '华东', amount: 100 },
    { region: '华南', amount: 200 },
  ];
  const raw = {
    schemaVersion: '6.152',
    id: 'r3-ordinary-policy',
    meta: { title: '普通读取策略冻结' },
    layout: 'dashboard',
    filters: [
      {
        id: 'region',
        type: 'dimension',
        dimension: 'region',
        label: '区域',
        default: ['华东'],
        options: [
          { value: '华东', label: '华东' },
          { value: '华南', label: '华南' },
        ],
      },
    ],
    dataSources: {
      'static-rows': {
        source: { type: 'inline', rows },
        fields: {
          region: { type: 'string', role: 'dimension', label: '区域' },
          amount: { type: 'number', role: 'measure', label: '金额' },
        },
      },
      sales: {
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['region'],
                  output_metrics: ['amount'],
                },
              ],
            },
            filterBindings: {
              region: {
                target: 'dimension',
                queryField: 'region',
              },
            },
          },
          ...(withInitial
            ? {
                initial: {
                  capturedAt: '2026-12-14T00:00:00.000Z',
                  rows: [{ region: '华东', amount: 100 }],
                  totalCount: 1,
                },
              }
            : {}),
        },
        fields: {
          region: { type: 'string', role: 'dimension', queryField: 'region', label: '区域' },
          amount: { type: 'number', role: 'measure', queryField: 'amount', label: '金额' },
        },
      },
    },
    sections: [
      {
        id: 'main',
        title: '主区',
        components: [
          {
            id: 'sales-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: {
              columns: [
                { field: 'region', title: '区域' },
                { field: 'amount', title: '金额' },
              ],
            },
          },
        ],
      },
    ],
  };
  return parseFixture(raw);
}

async function collectSnapshots(
  iter: AsyncGenerator<{ sourceId: string; snapshot: DataSnapshot }>,
): Promise<Map<string, DataSnapshot>> {
  const outputs = new Map<string, DataSnapshot>();
  for await (const update of iter) {
    outputs.set(update.sourceId, update.snapshot);
  }
  return outputs;
}

describe('source-program read policy: cancellation & failure propagation', () => {
  it('rejects pre-aborted ordinary and combined reads before calling gateway', async () => {
    const fetchData = vi.fn<DataGateway['fetchData']>();
    const gateway: DataGateway = { fetchData };
    const controller = new AbortController();
    controller.abort(new DOMException('already aborted', 'AbortError'));

    const ordinary = ordinaryPage();
    const ordinaryProgram = createSourceProgram(ordinary, { gateway });
    try {
      await expect(
        collectSnapshots(
          ordinaryProgram.read({
            roots: ['sales'],
            conditions: initialFilterValues(ordinary.filters ?? []),
            signal: controller.signal,
          }),
        ),
      ).rejects.toThrow();
    } finally {
      ordinaryProgram.dispose();
    }

    const unionPage = parseFixture(pagedUnionFixture);
    const unionProgram = createSourceProgram(unionPage, { gateway });
    try {
      await expect(
        collectSnapshots(
          unionProgram.read({
            roots: ['opinions'],
            conditions: new Map(),
            signal: controller.signal,
          }),
        ),
      ).rejects.toThrow();
    } finally {
      unionProgram.dispose();
    }

    const joinPage = parseFixture(pagedJoinFixture);
    const joinProgram = createSourceProgram(joinPage, { gateway });
    try {
      await expect(
        collectSnapshots(
          joinProgram.read({
            roots: ['office-overview'],
            conditions: initialFilterValues(joinPage.filters ?? []),
            signal: controller.signal,
          }),
        ),
      ).rejects.toThrow();
    } finally {
      joinProgram.dispose();
    }

    expect(fetchData).not.toHaveBeenCalled();
  });

  it('aborts in-flight ordinary read and propagates cancellation without yielding stale data', async () => {
    const page = ordinaryPage();
    const controller = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const gateway: DataGateway = {
      fetchData(_query, _diagnostics, signal) {
        seenSignal = signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          controller.abort(new DOMException('user cancelled', 'AbortError'));
        });
      },
    };
    const program = createSourceProgram(page, { gateway });
    const yielded: string[] = [];
    try {
      await expect(
        (async () => {
          for await (const update of program.read({
            roots: ['sales'],
            conditions: initialFilterValues(page.filters ?? []),
            signal: controller.signal,
          })) {
            yielded.push(update.sourceId);
          }
        })(),
      ).rejects.toThrow();
      expect(seenSignal?.aborted).toBe(true);
      expect(yielded).toEqual([]);
    } finally {
      program.dispose();
    }
  });

  it('aborts in-flight pagedUnion and pagedJoin reads and propagates cancellation', async () => {
    const unionPage = parseFixture(pagedUnionFixture);
    const unionController = new AbortController();
    let unionSignal: AbortSignal | undefined;
    const unionGateway: DataGateway = {
      fetchData(_query, _diagnostics, signal) {
        unionSignal = signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          unionController.abort(new DOMException('cancel union', 'AbortError'));
        });
      },
    };
    const unionProgram = createSourceProgram(unionPage, { gateway: unionGateway });
    try {
      await expect(
        collectSnapshots(
          unionProgram.read({
            roots: ['opinions'],
            conditions: new Map(),
            signal: unionController.signal,
          }),
        ),
      ).rejects.toThrow();
      expect(unionSignal?.aborted).toBe(true);
    } finally {
      unionProgram.dispose();
    }

    const joinPage = parseFixture(pagedJoinFixture);
    const joinController = new AbortController();
    let joinSignal: AbortSignal | undefined;
    const joinGateway: DataGateway = {
      fetchData(_query, _diagnostics, signal) {
        joinSignal = signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          joinController.abort(new DOMException('cancel join', 'AbortError'));
        });
      },
    };
    const joinProgram = createSourceProgram(joinPage, { gateway: joinGateway });
    try {
      await expect(
        collectSnapshots(
          joinProgram.read({
            roots: ['office-overview'],
            conditions: initialFilterValues(joinPage.filters ?? []),
            signal: joinController.signal,
          }),
        ),
      ).rejects.toThrow();
      expect(joinSignal?.aborted).toBe(true);
    } finally {
      joinProgram.dispose();
    }
  });

  it('propagates SourceRangeError on ordinary complete reads even when allowPartial is true', async () => {
    const page = ordinaryPage();
    const gateway: DataGateway = {
      async fetchData() {
        return {
          rows: [
            { region: '华东', amount: 1 },
            { region: '华东', amount: 2 },
            { region: '华东', amount: 3 },
          ],
          totalCount: 3,
        };
      },
    };
    const program = createSourceProgram(page, { gateway });
    try {
      await expect(
        collectSnapshots(
          program.read({
            roots: ['sales'],
            conditions: initialFilterValues(page.filters ?? []),
            purpose: 'complete',
            completeReadMaxRows: 2,
            allowPartial: false,
          }),
        ),
      ).rejects.toBeInstanceOf(SourceRangeError);

      await expect(
        collectSnapshots(
          program.read({
            roots: ['sales'],
            conditions: initialFilterValues(page.filters ?? []),
            purpose: 'complete',
            completeReadMaxRows: 2,
            allowPartial: true,
          }),
        ),
      ).rejects.toBeInstanceOf(SourceRangeError);
    } finally {
      program.dispose();
    }
  });

  it('distinguishes screen, complete, allowPartial, and SourceRangeError propagation for pagedUnion', async () => {
    const page = parseFixture(pagedUnionFixture);
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingGateway: DataGateway = {
      async fetchData() {
        throw Object.assign(new Error('union upstream down'), { code: 'DQE_UPSTREAM_ERROR' });
      },
    };
    const failingProgram = createSourceProgram(page, { gateway: failingGateway });
    try {
      const screen = await collectSnapshots(
        failingProgram.read({
          roots: ['opinions'],
          conditions: new Map(),
          purpose: 'screen',
        }),
      );
      expect(screen.get('opinions')).toMatchObject({
        status: 'error',
        error: { code: 'UNKNOWN', message: 'union upstream down' },
      });

      await expect(
        collectSnapshots(
          failingProgram.read({
            roots: ['opinions'],
            conditions: new Map(),
            purpose: 'complete',
            allowPartial: false,
          }),
        ),
      ).rejects.toMatchObject({ message: 'union upstream down' });

      const partial = await collectSnapshots(
        failingProgram.read({
          roots: ['opinions'],
          conditions: new Map(),
          purpose: 'complete',
          allowPartial: true,
        }),
      );
      expect(partial.get('opinions')).toMatchObject({
        status: 'error',
        error: { code: 'UNKNOWN', message: 'union upstream down' },
      });
    } finally {
      failingProgram.dispose();
    }

    const preview = createUnionPreview({ generatedCount: 10 });
    const rangeProgram = createSourceProgram(page, { gateway: preview.dataGateway });
    try {
      await expect(
        collectSnapshots(
          rangeProgram.read({
            roots: ['opinions'],
            conditions: new Map(),
            purpose: 'complete',
            allowPartial: true,
            completeReadMaxRows: 1,
          }),
        ),
      ).rejects.toBeInstanceOf(SourceRangeError);
    } finally {
      rangeProgram.dispose();
      errorLog.mockRestore();
    }
  });

  it('distinguishes screen, complete, allowPartial, and SourceRangeError propagation for pagedJoin', async () => {
    const page = parseFixture(pagedJoinFixture);
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const conditions = initialFilterValues(page.filters ?? []);
    const failingGateway: DataGateway = {
      async fetchData() {
        throw Object.assign(new Error('join upstream down'), { code: 'DQE_UPSTREAM_ERROR' });
      },
    };
    const failingProgram = createSourceProgram(page, { gateway: failingGateway });
    try {
      const screen = await collectSnapshots(
        failingProgram.read({
          roots: ['office-overview'],
          conditions,
          purpose: 'screen',
        }),
      );
      expect(screen.get('office-overview')).toMatchObject({
        status: 'error',
        error: { code: 'UNKNOWN', message: expect.stringContaining('join upstream down') },
      });

      await expect(
        collectSnapshots(
          failingProgram.read({
            roots: ['office-overview'],
            conditions,
            purpose: 'complete',
            allowPartial: false,
          }),
        ),
      ).rejects.toMatchObject({ message: expect.stringContaining('join upstream down') });

      const partial = await collectSnapshots(
        failingProgram.read({
          roots: ['office-overview'],
          conditions,
          purpose: 'complete',
          allowPartial: true,
        }),
      );
      expect(partial.get('office-overview')).toMatchObject({
        status: 'error',
        error: { code: 'UNKNOWN', message: expect.stringContaining('join upstream down') },
      });
    } finally {
      failingProgram.dispose();
    }

    const joinProgram = createSourceProgram(page, { gateway: officeGateway() });
    try {
      await expect(
        collectSnapshots(
          joinProgram.read({
            roots: ['office-overview'],
            conditions,
            views: new Map([
              [
                'office-overview',
                {
                  ...defaultSourceView(page, 'office-overview'),
                  sort: [{ field: 'analysis-meeting-rate', direction: 'desc' }],
                },
              ],
            ]),
            purpose: 'complete',
            allowPartial: true,
            completeReadMaxRows: 1,
          }),
        ),
      ).rejects.toBeInstanceOf(SourceRangeError);
    } finally {
      joinProgram.dispose();
      errorLog.mockRestore();
    }
  });

  it('captures initialSnapshots and effective queries consistently for inline and query sources', () => {
    const page = ordinaryPage(true);
    const gateway: DataGateway = {
      async fetchData() {
        return { rows: [], totalCount: 0 };
      },
    };
    const program = createSourceProgram(page, { gateway });
    try {
      const defaultConditions = initialFilterValues(page.filters ?? []);
      const defaultInitials = program.initialSnapshots({
        roots: ['static-rows', 'sales'],
        conditions: defaultConditions,
      });
      expect(defaultInitials.get('static-rows')).toMatchObject({
        status: 'ready',
        rows: [
          { region: '华东', amount: 100 },
          { region: '华南', amount: 200 },
        ],
      });
      expect(defaultInitials.get('sales')).toMatchObject({
        status: 'ready',
        totalCount: 1,
        rows: [{ region: '华东', amount: 100 }],
      });

      const changedConditions = new Map(defaultConditions);
      changedConditions.set('region', { type: 'dimension', dimension: 'region', values: ['华南'] });
      const changedInitials = program.initialSnapshots({
        roots: ['static-rows', 'sales'],
        conditions: changedConditions,
      });
      expect(changedInitials.get('static-rows')).toMatchObject({
        status: 'ready',
        rows: [
          { region: '华东', amount: 100 },
          { region: '华南', amount: 200 },
        ],
      });
      expect(changedInitials.get('sales')).toEqual({ status: 'loading' });

      const captured = program.captureQueries(changedConditions, new Map(), new Map());
      expect(captured.has('sales')).toBe(true);
      expect(captured.get('sales')?.filterValues).toEqual([
        expect.objectContaining({
          target: 'dimension',
          queryField: 'region',
          values: ['华南'],
        }),
      ]);
    } finally {
      program.dispose();
    }
  });
});
