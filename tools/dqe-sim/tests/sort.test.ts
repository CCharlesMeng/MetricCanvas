import { describe, expect, it } from 'vitest';
import { sortDqeRows } from '../src/sort';
import { executeDqeItem } from '../src/execute';

describe('service-compatible synthetic ordering', (): void => {
  it('rejects by arrays even before an exact fixture handler can consume them', (): void => {
    expect(sortDqeRows([], { by: [] }, ['amount'])).toBeUndefined();
    expect(
      executeDqeItem({
        output_dims: ['展示样例'],
        order: { by: [{ field: '展示数值', type: 'desc' }] },
      }).code,
    ).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  });
  it('sorts the population with nulls last and preserves equal-value input order', (): void => {
    const rows = [
      { id: 'Z', amount: 2 },
      { id: 'A', amount: 2 },
      { id: 'B', amount: null },
      { id: 'C', amount: 9 },
    ];
    expect(
      sortDqeRows(rows, { order_by_field: 'amount', type: 'desc' }, ['amount'])?.map(
        (row): string => row.id,
      ),
    ).toEqual(['C', 'Z', 'A', 'B']);
    expect(
      sortDqeRows(rows, { order_by_field: 'amount', type: 'asc' }, ['amount'])?.map(
        (row): string => row.id,
      ),
    ).toEqual(['Z', 'A', 'C', 'B']);
    expect(rows.map((row): string => row.id)).toEqual(['Z', 'A', 'B', 'C']);
  });
  it('validates fields and direction on empty results as well', (): void => {
    expect(sortDqeRows([], { order_by_field: 'unknown', type: 'asc' }, ['amount'])).toBeUndefined();
    expect(
      sortDqeRows([], { order_by_field: 'amount', type: 'sideways' }, ['amount']),
    ).toBeUndefined();
    expect(sortDqeRows([], { order_by_field: 'amount', type: 'desc' }, ['amount'])).toEqual([]);
  });
});

describe('仿真查询的分页窗口', (): void => {
  const scenarios = [
    {
      query_type: 'object',
      object_type: 'Business-Manual_Auth_Standard_Info',
      output_fields: ['代表处'],
    },
    { output_dims: ['h_row_id'], output_metrics: [], filter: { dims: [] } },
    { output_dims: ['展示样例'] },
  ];
  it.each([
    { offset: -1 },
    { offset: 'bad' },
    { limit: 1.5 },
    { limit: 0 },
    { limit: { toString: null } },
  ])('拒绝非法分页且不返回部分结果 %j', (order): void => {
    for (const scenario of scenarios) {
      expect(executeDqeItem({ ...scenario, order })).toMatchObject({
        code: 'DQE_SIM_UNSUPPORTED_QUERY',
        total_count: 0,
        data: [],
      });
    }
  });

  it('分页不改变匹配总数，保留原有数字字符串兼容', (): void => {
    for (const scenario of scenarios) {
      const full = executeDqeItem({ ...scenario, order: {} });
      expect(full.code).toBe('SUCCESS');
      expect(full.data.length).toBeGreaterThan(1);
      const page = executeDqeItem({ ...scenario, order: { offset: '1', limit: '1' } });
      expect(page).toMatchObject({
        code: 'SUCCESS',
        total_count: full.total_count,
        data: [full.data[1]],
      });
    }
  });
});
