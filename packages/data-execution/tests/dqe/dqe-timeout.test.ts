import { type VitestUtils, afterEach, describe, expect, it, vi } from 'vitest';
import type { EffectiveQuery } from '@metriccanvas/page/internal';
import { createDqeGateway } from '../../src/dqe';
import type { DataGatewayResult, DimensionValuesResult } from '../../src/ports';

const query: EffectiveQuery = {
  language: 'dqe',
  body: {
    dsl_list: [
      {
        output_dims: ['region'],
        output_metrics: ['amount'],
        filter: { dims: [], metrics: [] },
        order: {},
      },
    ],
  },
  fieldMappings: { amount: { queryField: 'amount', type: 'number', role: 'measure' } },
  filterValues: [],
};

function controlledUpstream(): {
  fetchImpl: typeof fetch;
  aborted: () => boolean;
  succeed: () => void;
} {
  const requests: Array<{
    signal: AbortSignal | null | undefined;
    count: number;
    respond: (response: Response) => void;
  }> = [];
  const fetchImpl: typeof fetch = async (_input, init): Promise<Response> => {
    const signal = init?.signal;
    return new Promise<Response>((resolve, reject): void => {
      requests.push({
        signal,
        count: JSON.parse(String(init?.body)).dsl_list.length,
        respond: resolve,
      });
      signal?.addEventListener(
        'abort',
        (): void => reject(new DOMException('Aborted', 'AbortError')),
        {
          once: true,
        },
      );
    });
  };
  return {
    fetchImpl,
    aborted: (): boolean =>
      requests.every((request): boolean | undefined => request.signal?.aborted),
    succeed(): void {
      for (const request of requests) {
        request.respond(
          new Response(
            JSON.stringify({
              retCode: 'CBC.0000',
              results: Array.from(
                { length: request.count },
                (): {
                  code: string;
                  data: Array<{ region: string; amount: number }>;
                  total_count: number;
                } => ({
                  code: 'SUCCESS',
                  data: [{ region: 'east', amount: 7 }],
                  total_count: 1,
                }),
              ),
            }),
          ),
        );
      }
    },
  };
}

const operations = [
  {
    name: 'single query',
    start: (gateway: ReturnType<typeof createDqeGateway>): Promise<DataGatewayResult> =>
      gateway.fetchData(query),
  },
  {
    name: 'concurrent queries',
    start: (
      gateway: ReturnType<typeof createDqeGateway>,
    ): Promise<[DataGatewayResult, DataGatewayResult]> =>
      Promise.all([gateway.fetchData(query), gateway.fetchData(query)]),
  },
  {
    name: 'dimension candidates',
    start: (gateway: ReturnType<typeof createDqeGateway>): Promise<DimensionValuesResult> =>
      gateway.fetchDimensionValues('region'),
  },
];

afterEach((): VitestUtils => vi.useRealTimers());

describe.each(operations)('DQE timeout: $name', ({ start }): void => {
  it('waits past 120s and aborts at the default 180s boundary', async (): Promise<void> => {
    vi.useFakeTimers();
    const upstream = controlledUpstream();
    const pending = start(createDqeGateway({ fetchImpl: upstream.fetchImpl })).catch(
      (error: unknown): unknown => error,
    );
    await vi.advanceTimersByTimeAsync(120_000);
    expect(upstream.aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(upstream.aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(upstream.aborted()).toBe(true);
    expect(await pending).toMatchObject({ code: 'DQE_TIMEOUT', detail: { timeoutMs: 180_000 } });
  });

  it('accepts a successful response after 150s', async (): Promise<void> => {
    vi.useFakeTimers();
    const upstream = controlledUpstream();
    const pending = start(createDqeGateway({ fetchImpl: upstream.fetchImpl })).catch(
      (error: unknown): unknown => error,
    );
    await vi.advanceTimersByTimeAsync(150_000);
    upstream.succeed();
    expect(await pending).not.toBeInstanceOf(Error);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves a longer legal timeout', async (): Promise<void> => {
    vi.useFakeTimers();
    const upstream = controlledUpstream();
    const pending = start(
      createDqeGateway({ fetchImpl: upstream.fetchImpl, timeoutMs: 240_000 }),
    ).catch((error: unknown): unknown => error);
    await vi.advanceTimersByTimeAsync(239_999);
    expect(upstream.aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ code: 'DQE_TIMEOUT', detail: { timeoutMs: 240_000 } });
  });

  it.each([1, 10_000, 60_000, 120_000])(
    'ignores a shorter %s ms override',
    async (timeoutMs): Promise<void> => {
      vi.useFakeTimers();
      const upstream = controlledUpstream();
      const pending = start(createDqeGateway({ fetchImpl: upstream.fetchImpl, timeoutMs })).catch(
        (error: unknown): unknown => error,
      );
      await vi.advanceTimersByTimeAsync(179_999);
      expect(upstream.aborted()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(upstream.aborted()).toBe(true);
      expect(await pending).toMatchObject({ code: 'DQE_TIMEOUT', detail: { timeoutMs: 180_000 } });
    },
  );
});
