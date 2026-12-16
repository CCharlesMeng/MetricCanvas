import { expect, it } from 'vitest';
import filtersControlsExclusionsAndVisibilityFixture from '../../../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json';
import { executeDqeItem } from '../src/execute';
import { type DimensionQuery, requiredFixture } from './required-fixture';

it('combines the actual toolbar page metric, region and channel predicates for trend and total', (): void => {
  const page = structuredClone(filtersControlsExclusionsAndVisibilityFixture);
  interface DimensionInput {
    id: string;
    dimension: string;
  }
  const byId = (id: string): DimensionInput => {
    const filter = requiredFixture(
      page.filters.find((entry): boolean => entry.id === id),
      id,
    );
    if (typeof filter.dimension !== 'string') {
      throw new Error(`Expected a dimension for ${id}`);
    }
    return { id, dimension: filter.dimension };
  };
  for (const [metric, region, channel, total] of [
    ['revenue', 'all', 'all', 1710],
    ['revenue', 'east', 'all', 951],
    ['revenue', 'east', 'direct', 571],
    ['orders', 'east', 'direct', 1857],
    ['orders', 'east', 'partner', 1238],
  ] as const) {
    const dims = [
      { dim_name: byId('fgp-metric').dimension, dim_value_list: [metric] },
      { dim_name: byId('fgp-region').dimension, dim_value_list: [region] },
      { dim_name: byId('fgp-channel').dimension, dim_value_list: [channel] },
    ];
    const trend: DimensionQuery = structuredClone(
      page.dataSources['fgp-trend-data'].source.query.body.dsl_list[0],
    );
    const summary: DimensionQuery = structuredClone(
      page.dataSources['fgp-summary-data'].source.query.body.dsl_list[0],
    );
    trend.filter.dims = dims;
    summary.filter.dims = dims;
    const result = executeDqeItem(trend);
    expect(result.code).toBe('SUCCESS');
    expect(result.data).toHaveLength(6);
    expect(
      result.data.reduce((sum: number, row): number => {
        const value = row.toolbar_parallel_value;
        if (typeof value !== 'number') {
          throw new Error('Expected a numeric toolbar value');
        }
        return sum + value;
      }, 0),
    ).toBe(total);
    expect(executeDqeItem(summary)).toMatchObject({
      code: 'SUCCESS',
      data: [{ toolbar_parallel_total: total }],
    });
  }
});
