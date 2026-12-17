import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, type Mock, vi } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { DataSnapshot, DisplayInputsSnapshot, Page, Row } from '@metriccanvas/page/internal';
import { createUnionPreview } from '../../../apps/playground/fixtures/decision-opinion/union-gateway';
import distinctFixture from '../../page/fixtures/contract-valid/data-source-distinct.json';
import pagedJoinFixture from '../../page/fixtures/contract-valid/paged-join-page.json';
import pagedUnionFixture from '../../page/fixtures/contract-valid/paged-union-page.json';
import type { DataGateway, DataGatewayResult } from '../src/ports';
import { initialFilterValues } from '../src/query/filter-values';
import { SourceRangeError } from '../src/source-program/range-policy';
import { createSourceProgram, defaultSourceView } from '../src/source-program/session';
import { deferred } from './fixtures/required';
import { officeGateway } from './fixtures/office-gateway';

function parseFixture(raw: unknown): Page {
  const parsed = parsePage(raw);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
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

function pauseFirstQuery(gateway: DataGateway): Mock<DataGateway['fetchData']> {
  const fetchData = vi.fn(gateway.fetchData);
  fetchData.mockImplementationOnce(
    (_query, _diagnostics, signal): Promise<DataGatewayResult> =>
      new Promise((_resolve, reject): void => {
        signal?.addEventListener('abort', (): void => reject(signal.reason), { once: true });
      }),
  );
  return fetchData;
}

describe('source-program read policy: cancellation & failure propagation', (): void => {
  it('rejects pre-aborted ordinary and combined reads before calling gateway', async (): Promise<void> => {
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

  it('aborts in-flight ordinary read and propagates cancellation without yielding stale data', async (): Promise<void> => {
    const page = ordinaryPage();
    const controller = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const gateway: DataGateway = {
      fetchData(_query, _diagnostics, signal): Promise<DataGatewayResult> {
        seenSignal = signal;
        return new Promise((_resolve, reject): void => {
          signal?.addEventListener('abort', (): void => reject(signal.reason), { once: true });
          controller.abort(new DOMException('user cancelled', 'AbortError'));
        });
      },
    };
    const program = createSourceProgram(page, { gateway });
    const yielded: string[] = [];
    try {
      await expect(
        (async (): Promise<void> => {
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

  it.each(['华东', '华南'])(
    'resumes background reads for %s while a cancelled gateway reply is outstanding',
    async (region): Promise<void> => {
      const page = ordinaryPage();
      const gate = deferred<DataGatewayResult>();
      const started = deferred<void>();
      const fetchData = vi
        .fn<DataGateway['fetchData']>()
        .mockImplementationOnce((): Promise<DataGatewayResult> => {
          started.resolve();
          return gate.promise;
        })
        .mockResolvedValue({ rows: [{ region, amount: 200 }], totalCount: 1 });
      const program = createSourceProgram(page, { gateway: { fetchData } });
      const controller = new AbortController();
      const reason = new DOMException('cancelled', 'AbortError');
      const conditions = initialFilterValues(page.filters ?? []);
      try {
        const first = collectSnapshots(
          program.read({ roots: ['sales'], conditions, signal: controller.signal }),
        );
        await started.promise;
        controller.abort(reason);
        await expect(first).rejects.toBe(reason);
        expect(fetchData.mock.calls[0][2]?.aborted).toBe(true);
        conditions.set('region', { type: 'dimension', dimension: 'region', values: [region] });
        const retry = collectSnapshots(
          program.read({ roots: ['sales'], conditions, background: true }),
        );
        await setImmediate();
        const dispatched = fetchData.mock.calls.length;
        gate.resolve({ rows: [{ region: '华东', amount: 1 }], totalCount: 1 });
        const snapshots = await retry;
        expect(dispatched).toBe(2);
        expect(fetchData).toHaveBeenCalledTimes(2);
        expect(snapshots.get('sales')).toMatchObject({
          status: 'ready',
          rows: [{ region, amount: 200 }],
        });
      } finally {
        program.dispose();
      }
    },
  );

  it('aborts in-flight pagedUnion and pagedJoin reads and propagates cancellation', async (): Promise<void> => {
    const unionPage = parseFixture(pagedUnionFixture);
    const unionController = new AbortController();
    let unionSignal: AbortSignal | undefined;
    const unionGateway: DataGateway = {
      fetchData(_query, _diagnostics, signal): Promise<DataGatewayResult> {
        unionSignal = signal;
        return new Promise((_resolve, reject): void => {
          signal?.addEventListener('abort', (): void => reject(signal.reason), { once: true });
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
      fetchData(_query, _diagnostics, signal): Promise<DataGatewayResult> {
        joinSignal = signal;
        return new Promise((_resolve, reject): void => {
          signal?.addEventListener('abort', (): void => reject(signal.reason), { once: true });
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

  it.each([true, false])(
    'preserves the original abort reason while selecting a join page (progress enabled: %s)',
    async (progressEnabled): Promise<void> => {
      const page = parseFixture(pagedJoinFixture);
      const fetchData = pauseFirstQuery(officeGateway());
      const program = createSourceProgram(page, { gateway: { fetchData } });
      const controller = new AbortController();
      const reason = new DOMException('selection superseded', 'AbortError');
      const onProgress = vi.fn();
      const root = 'office-overview';
      const request = {
        roots: [root],
        conditions: initialFilterValues(page.filters ?? []),
        views: new Map([
          [
            root,
            {
              ...defaultSourceView(page, root),
              sort: [{ field: 'bidding-amount', direction: 'desc' as const }],
            },
          ],
        ]),
      };
      try {
        const stream = program.read({
          ...request,
          signal: controller.signal,
          onProgress: progressEnabled ? onProgress : undefined,
        });
        const pending = stream.next();
        expect(fetchData).toHaveBeenCalledTimes(1);
        expect(fetchData.mock.calls[0][0].pagination).toEqual({ offset: 0, limit: 3 });
        controller.abort(reason);
        await expect(pending).rejects.toBe(reason);
        expect((await stream.next()).done).toBe(true);
        expect(fetchData.mock.calls[0][2]?.aborted).toBe(true);
        expect(onProgress).not.toHaveBeenCalled();
        expect(fetchData).toHaveBeenCalledTimes(1);

        const recovered = await collectSnapshots(program.read(request));
        expect(recovered.get(root)).toMatchObject({ status: 'ready' });
        expect(fetchData.mock.calls[1][0]).toEqual(fetchData.mock.calls[0][0]);
      } finally {
        program.dispose();
      }
    },
  );

  it('releases an outstanding query when the consumer closes the stream after an inline result', async (): Promise<void> => {
    const page = ordinaryPage();
    const fetchData = pauseFirstQuery({
      async fetchData(): Promise<DataGatewayResult> {
        return { rows: [{ region: '华东', amount: 42 }], totalCount: 1 };
      },
    });
    const program = createSourceProgram(page, { gateway: { fetchData } });
    const conditions = initialFilterValues(page.filters ?? []);
    try {
      const stream = program.read({ roots: ['static-rows', 'sales'], conditions });
      expect(await stream.next()).toMatchObject({
        done: false,
        value: { sourceId: 'static-rows' },
      });
      expect(fetchData).toHaveBeenCalledTimes(1);
      const signal = fetchData.mock.calls[0][2];
      expect(signal?.aborted).toBe(false);
      expect((await stream.return(undefined)).done).toBe(true);
      expect(signal?.aborted).toBe(true);

      const recovered = await collectSnapshots(program.read({ roots: ['sales'], conditions }));
      expect(fetchData).toHaveBeenCalledTimes(2);
      expect(recovered.get('sales')).toMatchObject({
        status: 'ready',
        rows: [{ region: '华东', amount: 42 }],
      });
    } finally {
      program.dispose();
    }
  });

  it('propagates SourceRangeError on ordinary complete reads even when allowPartial is true', async (): Promise<void> => {
    const page = ordinaryPage();
    const gateway: DataGateway = {
      async fetchData(): Promise<{
        rows: Array<{ region: string; amount: number }>;
        totalCount: number;
      }> {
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

  it('distinguishes screen, complete, allowPartial, and SourceRangeError propagation for pagedUnion', async (): Promise<void> => {
    const page = parseFixture(pagedUnionFixture);
    const errorLog = vi.spyOn(console, 'error').mockImplementation((): void => {});
    const failingGateway: DataGateway = {
      async fetchData(): Promise<never> {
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

  it('distinguishes screen, complete, allowPartial, and SourceRangeError propagation for pagedJoin', async (): Promise<void> => {
    const page = parseFixture(pagedJoinFixture);
    const errorLog = vi.spyOn(console, 'error').mockImplementation((): void => {});
    const conditions = initialFilterValues(page.filters ?? []);
    const failingGateway: DataGateway = {
      async fetchData(): Promise<never> {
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

  it('reports conflicting distinct rows without exposing key values in errors or logs', async (): Promise<void> => {
    const page = parseFixture(distinctFixture);
    const key = 'synthetic-private-key';
    const row = { 'region-dept': key, 'has-sales-mgmt-rule': 'yes' };
    const conflict = { ...row, 'has-sales-mgmt-rule': 'no' };
    const fetchData = vi
      .fn<DataGateway['fetchData']>()
      .mockResolvedValueOnce({ rows: [row, conflict], totalCount: 2 })
      .mockResolvedValueOnce({ rows: [row, row], totalCount: 2 });
    const program = createSourceProgram(page, { gateway: { fetchData } });
    const errorLog = vi.spyOn(console, 'error').mockImplementation((): void => {});
    const sourceId = 'region-dept-rules';
    const request = { roots: [sourceId], conditions: new Map(), freshness: 'refresh' as const };
    try {
      const snapshots: DataSnapshot[] = [];
      for await (const update of program.read(request)) {
        snapshots.push(update.snapshot);
      }
      expect(snapshots).toHaveLength(2);
      for (const snapshot of snapshots) {
        expect(snapshot).toMatchObject({
          status: 'error',
          error: { code: 'UNKNOWN', message: expect.stringContaining('字段值不一致') },
        });
        expect(JSON.stringify(snapshot)).not.toContain(key);
      }
      expect(errorLog).toHaveBeenCalledTimes(1);
      expect(errorLog.mock.calls[0][1]).toMatchObject({ dataSourceId: sourceId });
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(key);

      const recovered = await collectSnapshots(program.read(request));
      expect(recovered.get(sourceId)).toMatchObject({
        status: 'ready',
        rows: [row],
        totalCount: 1,
      });
      expect(errorLog).toHaveBeenCalledTimes(1);
    } finally {
      errorLog.mockRestore();
      program.dispose();
    }
  });

  it('captures initialSnapshots and effective queries consistently for inline and query sources', (): void => {
    const page = ordinaryPage(true);
    const gateway: DataGateway = {
      async fetchData(): Promise<{ rows: never[]; totalCount: number }> {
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

describe('computed source publication after a suspended read', (): void => {
  function computedPage(roots: string[]): Page {
    const source = {
      source: { type: 'inline', rows: [{ region: 'east' }, { region: 'east' }] },
      fields: { region: { type: 'string', role: 'dimension', label: '区域' } },
      compute: [{ op: 'distinct', keys: ['region'] }],
    };
    return parseFixture({
      schemaVersion: '6.152',
      id: 'publication',
      meta: { title: '快照发布' },
      layout: 'dashboard',
      dataSources: Object.fromEntries(roots.map((id): [string, typeof source] => [id, source])),
      sections: [
        {
          id: 'main',
          components: roots.map(
            (
              id,
            ): {
              type: string;
              id: string;
              layout: { span: number };
              data: { main: string };
              props: { columns: Array<{ field: string; title: string }> };
            } => ({
              type: 'table',
              id: `table-${id}`,
              layout: { span: 12 },
              data: { main: id },
              props: { columns: [{ field: 'region', title: '区域' }] },
            }),
          ),
        },
      ],
    });
  }

  it('reads the clock only once per stream and respects an explicit request time', async (): Promise<void> => {
    const roots = ['first', 'second'];
    const clock = vi.fn((): Date => new Date('2026-12-15T00:00:00Z'));
    const program = createSourceProgram(computedPage(roots), {
      gateway: { fetchData: vi.fn<DataGateway['fetchData']>() },
      clock,
    });
    try {
      clock.mockClear();
      const request = { roots, conditions: new Map() };
      const updates = await collectSnapshots(program.read(request));
      expect([...updates.keys()]).toEqual(roots);
      expect(clock).toHaveBeenCalledTimes(1);
      const explicit = new Date('2026-12-16T00:00:00Z');
      expect(await collectSnapshots(program.read({ ...request, now: explicit }))).toEqual(updates);
      expect(clock).toHaveBeenCalledTimes(1);
    } finally {
      program.dispose();
    }
  });

  it.each([
    { roots: ['first'], received: ['first'] },
    { roots: ['first', 'second'], received: ['first', 'second', 'first'] },
  ])(
    'stops on abort after $received and releases the read for reuse',
    async ({ roots, received }): Promise<void> => {
      const fetchData = vi.fn<DataGateway['fetchData']>();
      const program = createSourceProgram(computedPage(roots), { gateway: { fetchData } });
      const controller = new AbortController();
      const request = { roots, conditions: new Map() };
      const stream = program.read({ ...request, signal: controller.signal });
      try {
        for (const sourceId of received) {
          expect(await stream.next()).toMatchObject({
            done: false,
            value: { sourceId, snapshot: { status: 'ready', rows: [{ region: 'east' }] } },
          });
        }
        const reason = new DOMException('cancel after yield', 'AbortError');
        controller.abort(reason);
        await expect(stream.next()).rejects.toBe(reason);
        expect((await stream.next()).done).toBe(true);
        const updates = [];
        for await (const { sourceId, snapshot } of program.read(request)) {
          updates.push(sourceId);
          expect(snapshot).toMatchObject({ status: 'ready', rows: [{ region: 'east' }] });
        }
        expect(updates).toEqual([...roots, ...roots]);
        expect(fetchData).not.toHaveBeenCalled();
      } finally {
        program.dispose();
      }
    },
  );

  it('freezes clock, displayInputs, and filterRevision once per captureQueries and initialSnapshots call', (): void => {
    const base = ordinaryPage();
    const firstComponent = base.sections[0].components[0];
    if (firstComponent.type !== 'table') {
      throw new Error('Expected table component in fixture');
    }
    const multiSourcePage: Page = {
      ...base,
      dataSources: {
        ...base.dataSources,
        salesB: structuredClone(base.dataSources.sales),
      },
      sections: [
        {
          ...base.sections[0],
          components: [
            firstComponent,
            {
              ...firstComponent,
              id: 'sales-table-b',
              data: { main: 'salesB' },
            },
          ],
        },
      ],
    };
    let tick = 0;
    const clock = vi.fn((): Date => new Date(Date.UTC(2026, 11, 15, 0, 0, tick++)));
    const displayInputs = vi.fn((): DisplayInputsSnapshot => ({
      permissionRevision: String(tick + 1),
      permissions: {},
      values: {},
    }));
    const filterRevision = vi.fn((): number => tick + 1);
    const program = createSourceProgram(multiSourcePage, {
      gateway: { fetchData: vi.fn<DataGateway['fetchData']>() },
      clock,
      displayInputs,
      filterRevision,
    });
    try {
      clock.mockClear();
      displayInputs.mockClear();
      filterRevision.mockClear();

      const conditions = initialFilterValues(multiSourcePage.filters ?? []);
      const queries = program.captureQueries(conditions, new Map(), new Map());
      expect([...queries.keys()].sort()).toEqual(['sales', 'salesB']);
      expect(clock).toHaveBeenCalledTimes(1);
      expect(displayInputs).toHaveBeenCalledTimes(1);
      expect(filterRevision).toHaveBeenCalledTimes(1);

      clock.mockClear();
      displayInputs.mockClear();
      filterRevision.mockClear();

      const initial = program.initialSnapshots({
        roots: ['sales', 'salesB'],
        conditions,
      });
      expect([...initial.keys()].sort()).toEqual(['sales', 'salesB']);
      expect(clock).toHaveBeenCalledTimes(1);
      expect(displayInputs).toHaveBeenCalledTimes(1);
      expect(filterRevision).toHaveBeenCalledTimes(1);
    } finally {
      program.dispose();
    }
  });
});
