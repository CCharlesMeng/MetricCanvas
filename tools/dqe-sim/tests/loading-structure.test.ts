import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { executeDqeItem } from '../src/execute';
import { componentCatalog, flattenPageComponents } from '../../../packages/page/src/internal';

const page = JSON.parse(
  readFileSync(
    new URL('../../../pages/capabilities/layout/layout-cards-tabs-and-i18n.json', import.meta.url),
    'utf8',
  ),
);
const loadingIds = ['lsd-summary', 'lsd-entries', 'secondary', 'children', 'lsd-gallery'] as const;

it('covers every product component across the two legal review surfaces', (): void => {
  const report = JSON.parse(
    readFileSync(
      new URL(
        '../../../pages/capabilities/report/report-ai-summary-and-export.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const types = new Set(
    [...flattenPageComponents(page), ...flattenPageComponents(report)].map(
      (component): string => component.type,
    ),
  );
  expect([...types].sort()).toEqual(
    componentCatalog.map((component): typeof component.type => component.type).sort(),
  );
  expect(page.sections[0].components[0].type).toBe('iocHeader');
});

it('replays all declared query sources with a new review-round identity', (): void => {
  for (const id of loadingIds) {
    const source = page.dataSources[id];
    const item = structuredClone(source.source.query.body.dsl_list[0]);
    item.filter.dims = [{ dim_name: 'loading_demo_round', dim_value_list: ['2'] }];
    expect(executeDqeItem(item).code).toBe('SUCCESS');
    item.filter.dims[0].dim_value_list = ['unknown'];
    expect(executeDqeItem(item).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  }
});
it('executes every query declared by the loading demo, including its paginated child', (): void => {
  for (const id of loadingIds) {
    const source = page.dataSources[id];
    const item = structuredClone(source.source.query.body.dsl_list[0]);
    item.filter.dims = [{ dim_name: 'chart_demo_region', dim_value_list: ['CN'] }];
    if (id === 'children') {
      item.filter.dims.push({ dim_name: 'chart_demo_category', dim_value_list: ['合成类别1'] });
    }
    const result = executeDqeItem(item);
    expect(result.code, id).toBe('SUCCESS');
    expect(result.data.length, id).toBeGreaterThan(0);
    if (id === 'lsd-entries') {
      expect(result.total_count).toBeGreaterThan(item.order.limit);
      item.order.offset = item.order.limit;
      const next = executeDqeItem(item);
      expect(next.code).toBe('SUCCESS');
      expect(next.data[0]).not.toEqual(result.data[0]);
    }
  }
});

it('rejects unknown predicates in the named synthetic scope', (): void => {
  const item = structuredClone(page.dataSources['lsd-entries'].source.query.body.dsl_list[0]);
  item.filter.dims = [{ dim_name: 'unknown', dim_value_list: ['CN'] }];
  expect(executeDqeItem(item).code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
});
