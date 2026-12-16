import { expect, it } from 'vitest';
import { componentCatalog, flattenPageComponents } from '../../../packages/page/src/internal';
import layoutCardsTabsAndI18nFixture from '../../../pages/capabilities/layout/layout-cards-tabs-and-i18n.json';
import reportAiSummaryAndExportFixture from '../../../pages/capabilities/report/report-ai-summary-and-export.json';
import { executeDqeItem } from '../src/execute';
import { type DimensionQuery, requiredFixture } from './required-fixture';

const page = structuredClone(layoutCardsTabsAndI18nFixture);
type LoadingQuery = DimensionQuery & { order: { limit?: number; offset?: number } };
const loadingIds = ['lsd-summary', 'lsd-entries', 'secondary', 'children', 'lsd-gallery'] as const;

it('covers every product component across the two legal review surfaces', (): void => {
  const report = structuredClone(reportAiSummaryAndExportFixture);
  const types = new Set(
    [
      ...flattenPageComponents<{ type: string }>(page),
      ...flattenPageComponents<{ type: string }>(report),
    ].map((component): string => component.type),
  );
  expect([...types].sort()).toEqual(
    componentCatalog.map((component): typeof component.type => component.type).sort(),
  );
  expect(page.sections[0].components[0].type).toBe('iocHeader');
});

it('replays all declared query sources with a new review-round identity', (): void => {
  for (const id of loadingIds) {
    const source = page.dataSources[id];
    const item: LoadingQuery = structuredClone(source.source.query.body.dsl_list[0]);
    item.filter.dims = [{ dim_name: 'loading_demo_round', dim_value_list: ['2'] }];
    expect(executeDqeItem(item).code).toBe('SUCCESS');
    item.filter.dims[0].dim_value_list = ['unknown'];
    expect(executeDqeItem(item).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  }
});
it('executes every query declared by the loading demo, including its paginated child', (): void => {
  for (const id of loadingIds) {
    const source = page.dataSources[id];
    const item: LoadingQuery = structuredClone(source.source.query.body.dsl_list[0]);
    item.filter.dims = [{ dim_name: 'chart_demo_region', dim_value_list: ['CN'] }];
    if (id === 'children') {
      item.filter.dims.push({ dim_name: 'chart_demo_category', dim_value_list: ['合成类别1'] });
    }
    const result = executeDqeItem(item);
    expect(result.code, id).toBe('SUCCESS');
    expect(result.data.length, id).toBeGreaterThan(0);
    if (id === 'lsd-entries') {
      const limit = requiredFixture(item.order.limit, 'lsd-entries limit');
      expect(result.total_count).toBeGreaterThan(limit);
      item.order.offset = limit;
      const next = executeDqeItem(item);
      expect(next.code).toBe('SUCCESS');
      expect(next.data[0]).not.toEqual(result.data[0]);
    }
  }
});

it('rejects unknown predicates in the named synthetic scope', (): void => {
  const item: LoadingQuery = structuredClone(
    page.dataSources['lsd-entries'].source.query.body.dsl_list[0],
  );
  item.filter.dims = [{ dim_name: 'unknown', dim_value_list: ['CN'] }];
  expect(executeDqeItem(item).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
});
