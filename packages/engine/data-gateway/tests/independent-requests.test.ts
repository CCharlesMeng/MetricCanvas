import type { EffectiveQuery } from '@metriccanvas/page/internal';
import { expect, it } from 'vitest';
import { createDqeGateway } from '../src/index';
import type { DataGatewayResult } from '@metriccanvas/data-execution';

interface QueryItem {
  output_dims: string[];
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasStringCode(value: unknown): value is { code: string } {
  return isRecordObject(value) && 'code' in value && typeof value.code === 'string';
}

function hasOutputDimensions(value: unknown): value is QueryItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'output_dims' in value &&
    Array.isArray(value.output_dims) &&
    value.output_dims.length > 0 &&
    value.output_dims.every((field: unknown): boolean => typeof field === 'string')
  );
}

function queryBody(init?: RequestInit): { dsl_list: QueryItem[] } {
  const value: unknown = JSON.parse(String(init?.body));
  if (!value || typeof value !== 'object' || !('dsl_list' in value)) {
    throw new Error('Missing DQE query list');
  }
  const items = value.dsl_list;
  if (!Array.isArray(items) || !items.every(hasOutputDimensions)) {
    throw new Error('Invalid output dimensions in query list');
  }
  return { dsl_list: items };
}

const query = (id: string): EffectiveQuery => ({
  language: 'dqe',
  body: { dsl_list: [{ output_dims: [id], output_metrics: [], order: {} }] },
  fieldMappings: { value: { queryField: id, type: 'string', role: 'dimension' } },
  filterValues: [],
});
const turn = (): Promise<unknown> => new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

it('submits fifteen single-query HTTP requests before any response completes by default', async (): Promise<void> => {
  const pending: Array<{ field: string; resolve: (response: Response) => void }> = [];
  const controller = new AbortController();
  const gateway = createDqeGateway({
    fetchImpl: async (_url, init): Promise<Response> => {
      const body = queryBody(init);
      expect(body.dsl_list).toHaveLength(1);
      return new Promise<Response>((resolve): number =>
        pending.push({ field: body.dsl_list[0].output_dims[0], resolve }),
      );
    },
  });
  const work = Array.from({ length: 15 }, (_, id): Promise<DataGatewayResult> =>
    gateway.fetchData(query(`query-${id}`), undefined, controller.signal),
  );
  try {
    await turn();
    expect(pending).toHaveLength(15);
    const settle = (call: (typeof pending)[number]): void =>
      call.resolve(
        Response.json({
          retCode: 'CBC.0000',
          results: [{ code: 'SUCCESS', data: [{ [call.field]: 'ready' }], total_count: 1 }],
        }),
      );
    settle(pending[14]);
    await expect(work[14]).resolves.toMatchObject({ rows: [{ value: 'ready' }] });
    pending.forEach(settle);
    await Promise.all(work);
  } finally {
    controller.abort();
    pending.forEach((call): void => call.resolve(Response.json({})));
    await Promise.allSettled(work);
  }
});

it('releases a fast query while an independent slow query is still pending', async (): Promise<void> => {
  const pending: Array<{ fields: string[]; resolve: (response: Response) => void }> = [];
  const gateway = createDqeGateway({
    fetchImpl: async (_url, init): Promise<Response> => {
      const body = queryBody(init);
      return new Promise<Response>((resolve): number =>
        pending.push({
          fields: body.dsl_list.map((item): string => item.output_dims[0]),
          resolve,
        }),
      );
    },
  });
  let completed = false;
  const slow = gateway.fetchData(query('slow'));
  const fast = gateway.fetchData(query('fast')).then((result): DataGatewayResult => {
    completed = true;
    return result;
  });
  await turn();
  expect(pending.map((call): string[] => call.fields)).toEqual([['slow'], ['fast']]);
  pending[1].resolve(
    Response.json({
      retCode: 'CBC.0000',
      results: [{ code: 'SUCCESS', data: [{ fast: 'fast' }], total_count: 1 }],
    }),
  );
  await expect(fast).resolves.toMatchObject({ rows: [{ value: 'fast' }] });
  expect(completed).toBe(true);
  pending[0].resolve(
    Response.json({
      retCode: 'CBC.0000',
      results: [{ code: 'SUCCESS', data: [{ slow: 'slow' }], total_count: 1 }],
    }),
  );
  await slow;
});

it('limits independent HTTP requests and skips a cancelled queued request', async (): Promise<void> => {
  const pending: Array<{ field: string; resolve: (response: Response) => void }> = [];
  const gateway = createDqeGateway({
    maxConcurrentBatches: 2,
    fetchImpl: async (_url, init): Promise<Response> => {
      const body = queryBody(init);
      expect(body.dsl_list).toHaveLength(1);
      return new Promise<Response>((resolve): number =>
        pending.push({ field: body.dsl_list[0].output_dims[0], resolve }),
      );
    },
  });
  const cancelled = new AbortController();
  const first = gateway.fetchData(query('a'));
  const second = gateway.fetchData(query('b'));
  const third = gateway
    .fetchData(query('c'), undefined, cancelled.signal)
    .catch((cause: unknown): string => {
      if (!hasStringCode(cause)) {
        throw cause;
      }
      return cause.code;
    });
  const fourth = gateway.fetchData(query('d'));
  await turn();
  expect(pending.map((call): string => call.field)).toEqual(['a', 'b']);
  cancelled.abort();
  const settle = (index: number): void =>
    pending[index].resolve(
      Response.json({
        retCode: 'CBC.0000',
        results: [{ code: 'SUCCESS', data: [{ [pending[index].field]: 'value' }], total_count: 1 }],
      }),
    );
  settle(0);
  await first;
  await turn();
  expect(pending.map((call): string => call.field)).toEqual(['a', 'b', 'd']);
  settle(1);
  settle(2);
  await Promise.all([second, fourth]);
  expect(await third).toBe('DQE_CANCELLED');
});
