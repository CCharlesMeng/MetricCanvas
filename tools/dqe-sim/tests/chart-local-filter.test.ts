import { expect, it } from 'vitest';
import chartsPresentationAndSeriesFixture from '../../../pages/capabilities/chart/charts-presentation-and-series.json';
import filtersControlsExclusionsAndVisibilityFixture from '../../../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json';
import layoutCardsTabsAndI18nFixture from '../../../pages/capabilities/layout/layout-cards-tabs-and-i18n.json';
import { executeDqeItem } from '../src/execute';
import { type DimensionQuery, requiredFixture } from './required-fixture';

it('serves the actual acceptance page and refuses unknown demo predicates', (): void => {
  const page = structuredClone(chartsPresentationAndSeriesFixture);
  for (const id of ['orders-data', 'revenue-data', 'share-data', 'map-data'] as const) {
    const source = page.dataSources[id];
    const item: DimensionQuery = structuredClone(source.source.query.body.dsl_list[0]);
    const filterId = Object.keys(source.source.query.filterBindings ?? {})[0];
    if (filterId) {
      const initial = requiredFixture(
        page.filters.find((f): boolean => f.id === filterId),
        filterId,
      ).default;
      if (!Array.isArray(initial)) {
        throw new Error('Expected initial chart values');
      }
      item.filter.dims = [
        {
          dim_name: 'chart_demo_region',
          dim_value_list: initial,
        },
      ];
    }
    expect(executeDqeItem(item)).toMatchObject({ code: 'SUCCESS', total_count: filterId ? 2 : 6 });
    item.filter.dims = [{ dim_name: 'chart_demo_region', dim_value_list: ['EU'] }];
    expect(executeDqeItem(item)).toMatchObject({ code: 'SUCCESS', data: [], total_count: 0 });
    item.filter.dims = [{ dim_name: 'unknown', dim_value_list: ['CN'] }];
    expect(executeDqeItem(item).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  }
});

it('serves both toolbar predicates and an independently totaled summary', (): void => {
  const page = structuredClone(filtersControlsExclusionsAndVisibilityFixture);
  for (const [metric, region, total] of [
    ['revenue', 'all', 1710],
    ['orders', 'all', 5579],
    ['orders', 'east', 3095],
    ['revenue', 'south', 759],
  ] as const) {
    const dims = [
      { dim_name: 'toolbar_metric', dim_value_list: [metric] },
      { dim_name: 'toolbar_region', dim_value_list: [region] },
    ];
    const trend: DimensionQuery = structuredClone(
      page.dataSources['fg-trend-data'].source.query.body.dsl_list[0],
    );
    trend.filter.dims = dims;
    const summary: DimensionQuery = structuredClone(
      page.dataSources['fg-summary-data'].source.query.body.dsl_list[0],
    );
    summary.filter.dims = dims;
    const result = executeDqeItem(trend);
    expect(result.code).toBe('SUCCESS');
    expect(result.data).toHaveLength(6);
    expect(
      result.data.reduce((sum: number, row): number => {
        const value = row.toolbar_value;
        if (typeof value !== 'number') {
          throw new Error('Expected a numeric toolbar value');
        }
        return sum + value;
      }, 0),
    ).toBe(total);
    expect(executeDqeItem(summary)).toMatchObject({
      code: 'SUCCESS',
      data: [{ toolbar_total: total }],
    });
  }
});

it('serves four connected metrics from the declared synthetic region and rejects unknown predicates', (): void => {
  const page = structuredClone(layoutCardsTabsAndI18nFixture);
  for (const [region, total, product, service, other] of [
    ['all', 1200, 680, 360, 160],
    ['east', 720, 408, 216, 96],
    ['south', 480, 272, 144, 64],
  ] as const) {
    const item: DimensionQuery = structuredClone(
      page.dataSources['region-metrics'].source.query.body.dsl_list[0],
    );
    item.filter.dims = [{ dim_name: 'metric_equation_region', dim_value_list: [region] }];
    expect(executeDqeItem(item)).toMatchObject({
      code: 'SUCCESS',
      total_count: 1,
      data: [
        {
          metric_equation_total: total,
          metric_equation_product: product,
          metric_equation_service: service,
          metric_equation_other: other,
        },
      ],
    });
    item.filter.dims = [{ dim_name: 'unknown_region', dim_value_list: [region] }];
    expect(executeDqeItem(item).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  }
});
