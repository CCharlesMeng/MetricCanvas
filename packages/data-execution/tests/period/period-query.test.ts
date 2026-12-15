import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import periodFixture from '../../../page/fixtures/contract-valid/dashboard-period-filter.json';
import type { DqeEffectiveQuery, Page } from '@metriccanvas/page/internal';
import { fixtureValue } from '../fixtures/required';
import { parsePage } from '@metriccanvas/page';
import {
  versionPolicy,
  resolvePeriodSelection,
  type QueryDataSource,
  type JsonObject,
  type PeriodQueryPolicy,
} from '@metriccanvas/page/internal';
import { composeEffectiveQuery } from '../../src/query/effective-query';
import { initialFilterValues } from '../../src/query/filter-values';
import { effectiveDqeItem } from '../../src/dqe/dqe';
import { intersectQueryFilters } from '../../src/query/intersect-filters';
function fixture(policy: PeriodQueryPolicy): Page {
  const raw = structuredClone(periodFixture);
  raw.schemaVersion = versionPolicy.current;
  const filter: JsonObject = raw.filters[0];
  filter.default = { mode: 'month', value: '2026-10' };
  const q = raw.dataSources.sales.source.query;
  const binding: JsonObject = q.filterBindings['period-filter'];
  binding.periodPolicy = policy;
  const time: JsonObject = q.body.dsl_list[0].filter.time;
  delete time.period;
  const parsed = parsePage(raw);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}
it.each([
  ['day', '2026-10-01', '2026-10-31'],
  ['month', '2026-10', '2026-10'],
  ['year', '2026', '2026'],
] as const)(
  'encodes independent fixed %s and retains metric aggregation',
  (period, start, end): void => {
    const page = fixture({ kind: 'fixed', period });
    const values = initialFilterValues(fixtureValue(page.filters), new Date(2026, 9, 15));
    const source = page.dataSources.sales as QueryDataSource;
    const before = structuredClone(source);
    const query = composeEffectiveQuery(
      { dataSource: source, filters: page.filters },
      values,
      0,
      [],
      {},
    );
    expect(query.filterValues[0]).toMatchObject({ period, value: { from: start, to: end } });
    expect(effectiveDqeItem(query)).toMatchObject({
      filter: { time: { period, start, end, is_aggregate: false } },
    });
    expect(source).toEqual(before);
  },
);
it('rejects incompatible intersections instead of comparing mixed encoded boundaries', (): void => {
  const page = fixture({ kind: 'fixed', period: 'month' });
  const query = composeEffectiveQuery(
    { dataSource: page.dataSources.sales as QueryDataSource },
    initialFilterValues(fixtureValue(page.filters)),
    0,
    [],
    {},
  );
  query.filterValues.push({ target: 'time', period: 'year', value: { from: '2026', to: '2026' } });
  expect((): DqeEffectiveQuery | undefined => intersectQueryFilters(query)).toThrow('不同查询粒度');
});
it('missing applied selections are rejected rather than silently sending an unbounded query', (): void => {
  const page = fixture({ kind: 'fixed', period: 'month' });
  expect(
    (): DqeEffectiveQuery =>
      composeEffectiveQuery(
        { dataSource: page.dataSources.sales as QueryDataSource },
        new Map(),
        0,
        [],
        {},
      ),
  ).toThrow('已应用的期间选择');
});
it('selects each declared query branch before resolving its own period policy', (): void => {
  const raw: unknown = JSON.parse(
    readFileSync(
      new URL('../../../page/fixtures/contract-valid/period-query-branches.json', import.meta.url),
      'utf8',
    ),
  );
  const result = parsePage(raw);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  const values = initialFilterValues(fixtureValue(result.page.filters));
  values.set('statistics-period', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'year', value: '2026' }, new Date(2026, 9, 15)),
  });
  const source = result.page.dataSources['query-day'] as QueryDataSource;
  const fixed = composeEffectiveQuery({ dataSource: source }, values, 0, [], {});
  expect(effectiveDqeItem(fixed)).toMatchObject({
    filter: { time: { period: 'month', start: '2026-01', end: '2026-12' } },
  });
  values.set('route', { type: 'dimension', dimension: 'route', values: ['following'] });
  const following = composeEffectiveQuery({ dataSource: source }, values, 0, [], {});
  expect(effectiveDqeItem(following)).toMatchObject({
    filter: { time: { period: 'year', start: '2026', end: '2026' } },
  });
});

it('sends quarter endpoints from the applied selection without changing aggregation', (): void => {
  const page = fixture({ kind: 'selection', supportedPeriods: ['quarter'] });
  const values = initialFilterValues(fixtureValue(page.filters));
  values.set('period-filter', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'quarter', value: '2026-Q3' }, new Date(2026, 9, 15)),
  });
  const source = page.dataSources.sales as QueryDataSource;
  const before = structuredClone(source);
  const query = composeEffectiveQuery(
    { dataSource: source, filters: page.filters },
    values,
    0,
    [],
    {},
  );
  expect(effectiveDqeItem(query)).toMatchObject({
    filter: { time: { period: 'quarter', start: '2026-Q3', end: '2026-Q3', is_aggregate: false } },
  });
  expect(source).toEqual(before);
});
