import fs from 'node:fs';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { useDqeTimeoutClock } from '../../../../tests/helpers/dqe-timeout-clock';
import { parsePage } from '@metriccanvas/page';
import type { DataSnapshot, EffectiveQuery } from '@metriccanvas/page/internal';
import type { DataGatewayResult, DataGateway } from '../../src/ports';
import { type SourceProgram, createSourceProgram, initialFilterValues } from '../../src/runtime';
import { createRejectionPreview } from '../../../../apps/playground/fixtures/rejection-details/gateway';
import { fixtureValue } from '../fixtures/required';

afterEach((): void => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const document: unknown = JSON.parse(
  fs.readFileSync(
    new URL(
      '../../../../pages/capabilities/table/table-joins-union-and-recovery.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const root = 'rjbt-rejection-overview';
function setup(
  gateway: DataGateway,
  timeoutMs = 1000,
): {
  program: SourceProgram;
  read: (signal?: AbortSignal) => Promise<DataSnapshot | undefined>;
} {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const source = page.dataSources[root].source;
  if (source.type !== 'pagedJoin') {
    throw Error('join');
  }
  fixtureValue(source.records).timeoutMs = timeoutMs;
  const program = createSourceProgram(page, { gateway });
  async function read(signal?: AbortSignal): Promise<DataSnapshot | undefined> {
    let snapshot: DataSnapshot | undefined;
    for await (const update of program.read({
      roots: [root],
      conditions: initialFilterValues(page.filters ?? []),
      signal,
    })) {
      if (update.sourceId === root) {
        snapshot = update.snapshot;
      }
    }
    return snapshot;
  }
  return { program, read };
}
function isTarget(query: EffectiveQuery, member: 'main' | 'supplement'): boolean {
  if (member === 'main') {
    return 'approval-stage' in query.fieldMappings && (query.pagination?.offset ?? 0) >= 2;
  }
  return !('approval-stage' in query.fieldMappings);
}

describe('records per-batch timeout', (): void => {
  it('completes main and supplement batches whose cumulative wait exceeds timeoutMs', async (): Promise<void> => {
    useDqeTimeoutClock();
    const preview = createRejectionPreview({ rows: 12, delayMs: 60_000 });
    const test = setup(preview.dataGateway);
    try {
      const start = performance.now();
      const pending = test.read();
      await vi.advanceTimersByTimeAsync(540_000);
      expect(await pending).toMatchObject({ status: 'ready', totalCount: 12 });
      expect(performance.now() - start).toBeGreaterThan(180_000);
      expect(
        preview.calls.filter((query): boolean => 'approval-stage' in query.fieldMappings),
      ).toHaveLength(6);
      expect(
        preview.calls.filter((query): boolean => !('approval-stage' in query.fieldMappings)),
      ).toHaveLength(3);
      await test.read();
      expect(preview.calls).toHaveLength(9);
    } finally {
      test.program.dispose();
    }
  });

  it.each(['main', 'supplement'] as const)(
    'rejects a slow %s batch, ignores its late result, and retries from the start',
    async (member): Promise<void> => {
      useDqeTimeoutClock();
      const preview = createRejectionPreview({ rows: 12 });
      let release!: () => void;
      let blocked = false;
      let aborted = false;
      const gate = new Promise<void>((resolve): void => {
        release = resolve;
      });
      const gateway: DataGateway = {
        async fetchData(query, context, signal): Promise<DataGatewayResult> {
          if (!blocked && isTarget(query, member)) {
            blocked = true;
            signal?.addEventListener(
              'abort',
              (): void => {
                aborted = true;
              },
              { once: true },
            );
            // Intentionally ignores cancellation to exercise late upstream replies.
            await gate;
            return preview.dataGateway.fetchData(query, context);
          }
          return preview.dataGateway.fetchData(query, context, signal);
        },
      };
      const test = setup(gateway, 30);
      try {
        let settled = false;
        const pending = test.read().then((result): DataSnapshot | undefined => {
          settled = true;
          return result;
        });
        await vi.advanceTimersByTimeAsync(179_999);
        expect(settled).toBe(false);
        expect(aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await pending).toMatchObject({ status: 'error', error: { code: 'DQE_TIMEOUT' } });
        expect(aborted).toBe(true);
        expect(await test.read()).toMatchObject({ status: 'ready', totalCount: 12 });
        expect(
          preview.calls.filter(
            (query): boolean =>
              'approval-stage' in query.fieldMappings && query.pagination?.offset === 0,
          ),
        ).toHaveLength(2);
        release();
        await gate;
        await vi.advanceTimersByTimeAsync(0);
        const calls = preview.calls.length;
        expect(await test.read()).toMatchObject({ status: 'ready', totalCount: 12 });
        expect(preview.calls).toHaveLength(calls);
      } finally {
        release();
        test.program.dispose();
      }
    },
  );

  it('keeps caller cancellation effective during a supplement request', async (): Promise<void> => {
    const preview = createRejectionPreview({ rows: 12 });
    const controller = new AbortController();
    const gateway: DataGateway = {
      async fetchData(query, context, signal): Promise<DataGatewayResult> {
        if (!('approval-stage' in query.fieldMappings)) {
          controller.abort();
        }
        return preview.dataGateway.fetchData(query, context, signal);
      },
    };
    const test = setup(gateway);
    try {
      await expect(test.read(controller.signal)).rejects.toBeDefined();
    } finally {
      test.program.dispose();
    }
  });
});
