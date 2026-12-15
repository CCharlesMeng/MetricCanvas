import { expect, it, vi } from 'vitest';
import type { EffectiveQuery } from '@metriccanvas/page/internal';
import type { DataGatewayResult } from '../src/ports';
import { executeQuery } from '../src/query/effective-query';

const base: EffectiveQuery = {
  language: 'dqe',
  body: { dsl_list: [{}] },
  fieldMappings: {},
  filterValues: [],
};
it('intersects public/local values and numeric/time boundaries before gateway encoding', async (): Promise<void> => {
  const fetchData = vi.fn(
    async (_query: EffectiveQuery): Promise<DataGatewayResult> => ({ rows: [] }),
  );
  await executeQuery(
    {
      ...base,
      filterValues: [
        { target: 'dimension', queryField: 'region', values: ['CN', 'EU'] },
        { target: 'dimension', queryField: 'region', values: ['CN'] },
        { target: 'time', value: { from: '2026-01', to: '2026-12' } },
        { target: 'time', value: { from: '2026-04', to: '2027-01' } },
        { target: 'metricRange', metric: 'amount', from: 10, to: 100 },
        { target: 'metricRange', metric: 'amount', from: 20 },
        { target: 'dimensionRange', queryField: 'date', from: '2026-01-01', to: '2026-12-31' },
        { target: 'dimensionRange', queryField: 'date', from: '2026-06-01' },
      ],
    },
    { fetchData },
    {},
  );
  expect(fetchData.mock.calls[0][0].filterValues).toEqual([
    { target: 'dimension', queryField: 'region', values: ['CN'] },
    { target: 'time', value: { from: '2026-04', to: '2026-12' } },
    { target: 'metricRange', metric: 'amount', from: 20, to: 100 },
    { target: 'dimensionRange', queryField: 'date', from: '2026-06-01', to: '2026-12-31' },
  ]);
});
it.each<EffectiveQuery['filterValues']>([
  [
    { target: 'dimension', queryField: 'region', values: ['CN'] },
    { target: 'dimension', queryField: 'region', values: ['EU'] },
  ],
  [
    { target: 'time', value: { from: '2026-01', to: '2026-02' } },
    { target: 'time', value: { from: '2026-03', to: '2026-04' } },
  ],
  [
    { target: 'metricRange', metric: 'amount', from: 100 },
    { target: 'metricRange', metric: 'amount', to: 20 },
  ],
])(
  'returns empty without querying for contradictory conditions %#',
  async (...filterValues): Promise<void> => {
    const fetchData = vi.fn();
    expect(await executeQuery({ ...base, filterValues }, { fetchData }, {})).toEqual({
      status: 'empty',
      totalCount: 0,
    });
    expect(fetchData).not.toHaveBeenCalled();
  },
);

it.each(['from', 'to'] as const)(
  'preserves an open range when narrowing two %s bounds',
  async (bound): Promise<void> => {
    const fetchData = vi.fn(
      async (_query: EffectiveQuery): Promise<DataGatewayResult> => ({ rows: [] }),
    );
    const filterValues: EffectiveQuery['filterValues'] = [
      { target: 'metricRange', metric: 'sales', [bound]: 0 },
      { target: 'metricRange', metric: 'sales', [bound]: 25 },
      { target: 'dimensionRange', queryField: 'date', [bound]: '2026-04-01' },
      { target: 'dimensionRange', queryField: 'date', [bound]: '2026-05-01' },
      { target: 'dimension', queryField: 'cleared', values: [] },
    ];
    await executeQuery({ ...base, filterValues }, { fetchData }, {});
    expect(fetchData.mock.calls[0][0].filterValues).toEqual([
      { target: 'metricRange', metric: 'sales', [bound]: bound === 'from' ? 25 : 0 },
      {
        target: 'dimensionRange',
        queryField: 'date',
        [bound]: bound === 'from' ? '2026-05-01' : '2026-04-01',
      },
    ]);
  },
);

it('intersects equality sets with inclusive limits and does not mutate the captured query', async (): Promise<void> => {
  const query: EffectiveQuery = {
    ...base,
    filterValues: [
      {
        target: 'dimension',
        queryField: 'date',
        values: ['2026-04', '2026-05', '2026-06', '2026-07'],
      },
      { target: 'dimensionRange', queryField: 'date', from: '2026-05', to: '2026-06' },
    ],
  };
  const saved = structuredClone(query);
  const fetchData = vi.fn(
    async (_query: EffectiveQuery): Promise<DataGatewayResult> => ({ rows: [] }),
  );
  await executeQuery(query, { fetchData }, {});
  expect(fetchData.mock.calls[0][0].filterValues).toEqual([
    { target: 'dimension', queryField: 'date', values: ['2026-05', '2026-06'] },
  ]);
  expect(query).toEqual(saved);
});

it.each<EffectiveQuery['filterValues']>([
  [
    { target: 'dimensionRange', queryField: 'date', from: '2026-07' },
    { target: 'dimensionRange', queryField: 'date', to: '2026-06' },
  ],
  [
    { target: 'dimension', queryField: 'date', values: ['2026-07'] },
    { target: 'dimensionRange', queryField: 'date', to: '2026-06' },
  ],
])(
  'short-circuits contradictory dimension bounds, including independent binding values %#',
  async (...predicates): Promise<void> => {
    const fetchData = vi.fn();
    for (const query of [
      { ...base, filterValues: predicates },
      { ...base, bindingValues: predicates },
    ]) {
      expect(await executeQuery(query, { fetchData }, {})).toEqual({
        status: 'empty',
        totalCount: 0,
      });
    }
    expect(fetchData).not.toHaveBeenCalled();
  },
);
