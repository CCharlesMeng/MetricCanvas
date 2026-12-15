import { describe, expect, it } from 'vitest';
import { executeFixtureItem } from '../../../packages/embed/tests/dqe-fixture-endpoint.mjs';
import { executeDqeItem } from '../src/execute';

const header = { output_dims: ['ioc_header_scope'], output_metrics: ['ioc_header_count'] };
const regional = { output_dims: ['region_code'], output_metrics: ['regional_actual'] };
const summary = { output_dims: ['summary_scope'], output_metrics: ['summary_actual'] };
const union = { output_dims: ['区域_合表'], output_metrics: ['商务决策次数_合表'] };

describe('仿真页头和表格的筛选输入', (): void => {
  it.each([
    { dims: {} },
    { dims: [null] },
    { dims: [false] },
    { dims: [{ dim_name: 'product_code', dim_value_list: 'premium' }] },
    { dims: [{ dim_name: 'region_code', dim_value_list: [{ toString: null }] }] },
    { time: { start: 202610 } },
  ])('拒绝不符合结构的筛选且不修改输入 %j', (filter): void => {
    for (const fields of [header, regional, summary, union]) {
      const input = { ...fields, filter };
      const before = structuredClone(input);
      const result = executeDqeItem(input);
      expect(result).toMatchObject({ code: 'DQE_SIM_UNSUPPORTED_QUERY', data: [], total_count: 0 });
      if (fields === header) {
        expect(executeFixtureItem(input)).toStrictEqual(result);
      }
      expect(input).toStrictEqual(before);
    }
  });

  it('保留合法筛选、时间缩放和未提供筛选时的原始行', (): void => {
    const filter = {
      dims: [
        { dim_name: 'region_code', dim_value_list: ['region-2'] },
        { dim_name: 'product_code', dim_value_list: ['premium'] },
      ],
      time: { start: '2026-10', end: '2026-11' },
    };
    const before = structuredClone(filter);
    const input = { ...header, filter };
    expect(executeFixtureItem(input)).toStrictEqual(executeDqeItem(input));
    expect(executeDqeItem(input).data[0]).toMatchObject({
      ioc_header_scope: '合成 · 2026-10 至 2026-11；region_code=region-2；product_code=premium',
    });
    expect(executeDqeItem({ ...regional, filter })).toMatchObject({
      data: [{ region_code: 'region-2', regional_actual: 960000 }],
      total_count: 1,
    });
    expect(executeDqeItem({ ...summary, filter }).data[0]?.summary_actual).toBe(10080000);
    expect(executeDqeItem(regional).total_count).toBe(6);
    expect(executeDqeItem(union).total_count).toBe(3);
    expect(filter).toEqual(before);
  });
});
