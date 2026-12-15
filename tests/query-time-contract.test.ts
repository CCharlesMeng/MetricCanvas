import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { normalizeQueryTime } from '../packages/page/src/query/query-time';
import { createDqeGateway, effectiveDqeItem } from '../packages/data-execution/src/dqe/dqe';
import type { EffectiveQuery, JsonObject } from '../packages/page/src/internal';

const cases = JSON.parse(readFileSync('tools/fixtures/query-time-contract.json', 'utf8')) as Array<{
  input: { period: string; start: string; end: string };
  expected?: { period: string; start: string; end: string };
  error?: string;
}>;
function query(time: JsonObject): EffectiveQuery {
  return {
    language: 'dqe',
    body: { dsl_list: [{ output_metrics: ['amount'], output_dims: [], filter: { time } }] },
    fieldMappings: { amount: { type: 'number', role: 'measure' } },
    filterValues: [],
  };
}
describe('authoring and runtime query time contract', (): void => {
  for (const entry of cases) {
    it(JSON.stringify(entry.input), (): void => {
      if (entry.expected) {
        expect(normalizeQueryTime(entry.input)).toEqual(entry.expected);
      } else {
        expect((): ReturnType<typeof normalizeQueryTime> => normalizeQueryTime(entry.input)).toThrow(entry.error);
      }
    });
  }
  it('normalizes the saved definition and browser requery identically without mutating scope', (): void => {
    const first = query({ period: 'M', start: '202604', end: '202609', is_aggregate: true });
    const original = structuredClone(first);
    const repeated = query({
      period: 'month',
      start: '2026-01',
      end: '2026-02',
      is_aggregate: true,
    });
    repeated.filterValues = [{ target: 'time', value: { from: '2026-04', to: '2026-09' } }];
    expect(effectiveDqeItem(first)).toEqual(effectiveDqeItem(repeated));
    expect(first).toEqual(original);
  });
  it('rejects a day range under month before transport, including browser requery', async (): Promise<void> => {
    const fetchImpl = vi.fn();
    const gateway = createDqeGateway({ fetchImpl });
    const first = query({ period: 'month', start: '20260401', end: '20260930' });
    await expect(gateway.fetchData(first)).rejects.toMatchObject({ code: 'DQE_QUERY_REJECTED' });
    const repeated = query({ period: 'month', start: '2026-04', end: '2026-09' });
    repeated.filterValues = [{ target: 'time', value: { from: '2026-04-01', to: '2026-09-30' } }];
    await expect(gateway.fetchData(repeated)).rejects.toMatchObject({ code: 'DQE_QUERY_REJECTED' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

interface InvalidTimeFixture {
  dataSources: {
    'invalid-time': {
      source: { query: { body: EffectiveQuery['body'] } };
      fields: EffectiveQuery['fieldMappings'];
    };
  };
}

it('executes the exact Playground rejection fixture before transport', async (): Promise<void> => {
  const page: InvalidTimeFixture = JSON.parse(
    readFileSync('pages/capabilities/authoring/authoring-capabilities.json', 'utf8'),
  );
  const source = page.dataSources['invalid-time'];
  const fetchImpl = vi.fn();
  await expect(
    createDqeGateway({ fetchImpl }).fetchData({
      language: 'dqe',
      body: source.source.query.body,
      fieldMappings: source.fields,
      filterValues: [],
    }),
  ).rejects.toMatchObject({ code: 'DQE_QUERY_REJECTED' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each([
  ['20261005', '20261011'],
  ['2026-10-05', '2026-10-11'],
])('preserves the existing week transport period with calendar dates: %s to %s', (start, end): void => {
  const request = query({ period: 'week', start, end });
  expect(effectiveDqeItem(request).filter).toEqual({
    time: { period: 'week', start: '2026-10-05', end: '2026-10-11' },
  });
});
it.each(['2026-W41', '2026-10', '2026-10-05T12:00'])(
  'rejects unsupported week endpoint precision: %s',
  (start): void => {
    expect((): JsonObject => effectiveDqeItem(query({ period: 'week', start, end: start }))).toThrow(
      'TIME_VALUE_PRECISION_INVALID',
    );
  },
);

it.each([
  ['2026-Q3', '2026-Q3'],
  ['2025-Q4', '2026-Q1'],
  ['0001-Q1', '9999-Q4'],
])('preserves quarter endpoints in the final request: %s to %s', (start, end): void => {
  expect(
    effectiveDqeItem(query({ period: 'quarter', start, end, is_aggregate: true })).filter,
  ).toEqual({ time: { period: 'quarter', start, end, is_aggregate: true } });
});
it.each([
  ['2026-Q0', '2026-Q3', 'TIME_VALUE_PRECISION_INVALID'],
  ['2026-Q5', '2026-Q5', 'TIME_VALUE_PRECISION_INVALID'],
  ['2026-07', '2026-09', 'TIME_VALUE_PRECISION_INVALID'],
  ['2026-07-01', '2026-09-30', 'TIME_VALUE_PRECISION_INVALID'],
  ['0000-Q1', '2026-Q1', 'TIME_VALUE_CALENDAR_INVALID'],
  ['2026-Q4', '2026-Q3', 'TIME_RANGE_REVERSED'],
])('rejects invalid quarterly requests before transport: %s to %s', async (start, end, code): Promise<void> => {
  const fetchImpl = vi.fn();
  await expect(
    createDqeGateway({ fetchImpl }).fetchData(query({ period: 'quarter', start, end })),
  ).rejects.toMatchObject({ code: 'DQE_QUERY_REJECTED', message: expect.stringContaining(code) });
  expect(fetchImpl).not.toHaveBeenCalled();
});
