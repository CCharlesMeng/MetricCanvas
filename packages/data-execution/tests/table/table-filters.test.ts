import { describe, expect, it } from 'vitest';
import type { JsonObject } from '@metriccanvas/page/internal';
import { applyTableFilters, TableFilterConflict } from '../../src/dqe/table-filters';

describe('applyTableFilters 与 impossibleIntervals 边界行为', (): void => {
  it('空筛选不修改请求体且直接放行；非法结构抛出 TableFilterConflict', (): void => {
    const untouched: JsonObject = { filter: 'raw' };
    expect(applyTableFilters(untouched, [])).toBe(true);
    expect(applyTableFilters(untouched, undefined)).toBe(true);

    expect((): boolean =>
      applyTableFilters({ filter: 'invalid' }, [
        { target: 'dimension', queryField: 'reg', values: ['CN'] },
      ]),
    ).toThrow(TableFilterConflict);
    expect((): boolean =>
      applyTableFilters({ filter: { dims: 'bad' } }, [
        { target: 'dimension', queryField: 'reg', values: ['CN'] },
      ]),
    ).toThrow(TableFilterConflict);
    expect((): boolean =>
      applyTableFilters({ filter: { metrics: 123 } }, [
        { target: 'dimension', queryField: 'reg', values: ['CN'] },
      ]),
    ).toThrow(TableFilterConflict);
  });

  it('dimension 合并支持等值/集合/大小比较/排除条件，无交集时返回 false', (): void => {
    const item: JsonObject = {
      filter: {
        dims: [
          { dim_name: 'reg', dim_value_list: ['CN', 'US', 'EU'], operator: 'in' },
          { dim_name: 'reg', dim_value_list: ['US'], operator: '=', is_exclude: true },
          { dim_name: 'keep', dim_value_list: ['yes'] },
        ],
      },
    };
    expect(
      applyTableFilters(item, [
        { target: 'dimension', queryField: 'reg', values: ['CN', 'US', 'JP'] },
      ]),
    ).toBe(true);
    expect((item.filter as JsonObject).dims).toEqual([
      { dim_name: 'keep', dim_value_list: ['yes'] },
      { dim_name: 'reg', dim_value_list: ['CN'] },
    ]);

    const emptyItem: JsonObject = {
      filter: {
        dims: [{ dim_name: 'score', dim_value_list: [10], operator: '>=' }],
      },
    };
    expect(
      applyTableFilters(emptyItem, [{ target: 'dimension', queryField: 'score', values: [5, 8] }]),
    ).toBe(false);

    const rangeCompare: JsonObject = {
      filter: {
        dims: [
          { dim_name: 'code', dim_value_list: ['B'], operator: '>' },
          { dim_name: 'code', dim_value_list: ['D'], operator: '<=' },
          { dim_name: 'tier', dim_value_list: ['VIP', 'PRO'], operator: 'IN' },
        ],
      },
    };
    expect(
      applyTableFilters(rangeCompare, [
        { target: 'dimension', queryField: 'code', values: ['A', 'C', 'D', 'E'] },
        { target: 'dimension', queryField: 'tier', values: ['PRO'] },
      ]),
    ).toBe(true);
    expect((rangeCompare.filter as JsonObject).dims).toEqual([
      { dim_name: 'code', dim_value_list: ['C', 'D'] },
      { dim_name: 'tier', dim_value_list: ['PRO'] },
    ]);
  });

  it('dimension 遇到聚合条件、未知操作符或类型不一致比较边界时抛出冲突错误', (): void => {
    expect((): boolean =>
      applyTableFilters(
        { filter: { dims: [{ dim_name: 'reg', dim_value_list: ['CN'], is_aggregate: true }] } },
        [{ target: 'dimension', queryField: 'reg', values: ['CN'] }],
      ),
    ).toThrow(TableFilterConflict);

    expect((): boolean =>
      applyTableFilters(
        { filter: { dims: [{ dim_name: 'reg', dim_value_list: ['CN'], operator: 'like' }] } },
        [{ target: 'dimension', queryField: 'reg', values: ['CN'] }],
      ),
    ).toThrow(TableFilterConflict);

    expect((): boolean =>
      applyTableFilters(
        { filter: { dims: [{ dim_name: 'score', dim_value_list: ['10'], operator: '<' }] } },
        [{ target: 'dimension', queryField: 'score', values: [5] }],
      ),
    ).toThrow(TableFilterConflict);

    expect((): boolean => applyTableFilters({}, [{ target: 'unknown' } as never])).toThrow(
      TableFilterConflict,
    );
  });

  it('dimensionRange 与 metricRange 追加上下界并识别空区间', (): void => {
    const valid: JsonObject = {};
    expect(
      applyTableFilters(valid, [
        { target: 'dimensionRange', queryField: 'dt', from: '2026-01', to: '2026-06' },
        { target: 'metricRange', metric: 'rev', from: 100 },
        { target: 'metricRange', metric: 'cost', to: 50 },
      ]),
    ).toBe(true);
    expect(valid.filter).toEqual({
      dims: [
        { dim_name: 'dt', dim_value_list: ['2026-01'], operator: '>=' },
        { dim_name: 'dt', dim_value_list: ['2026-06'], operator: '<=' },
      ],
      metrics: [
        { metric_name: 'rev', metric_value_list: [100], operator: '>=' },
        { metric_name: 'cost', metric_value_list: [50], operator: '<=' },
      ],
    });

    expect(
      applyTableFilters({}, [{ target: 'metricRange', metric: 'age', from: 30, to: 20 }]),
    ).toBe(false);

    expect(
      applyTableFilters(
        { filter: { metrics: [{ metric_name: 'rev', metric_value_list: [100], operator: '>' }] } },
        [{ target: 'metricRange', metric: 'rev', to: 100 }],
      ),
    ).toBe(false);
  });

  it('impossibleIntervals 严格收紧开闭边界，同时忽略排除/聚合/非有限数值/字符串条件', (): void => {
    expect(
      applyTableFilters(
        {
          filter: {
            dims: [
              { dim_name: 'n', dim_value_list: [5], operator: '>' },
              { dim_name: 'n', dim_value_list: [5], operator: '>=' },
              { dim_name: 'n', dim_value_list: [5], operator: '<=' },
            ],
          },
        },
        [{ target: 'dimensionRange', queryField: 'other', from: '2026-01' }],
      ),
    ).toBe(false);

    expect(
      applyTableFilters(
        {
          filter: {
            metrics: [
              { metric_name: 'm', metric_value_list: [5], operator: '=' },
              { metric_name: 'm', metric_value_list: [5], operator: '<' },
            ],
          },
        },
        [{ target: 'metricRange', metric: 'other', to: 10 }],
      ),
    ).toBe(false);

    expect(
      applyTableFilters(
        {
          filter: {
            metrics: [
              { metric_name: 'x', metric_value_list: [10], operator: '>=', is_exclude: true },
              { metric_name: 'x', metric_value_list: [10], operator: '<=', is_aggregate: true },
              { metric_name: 'x', metric_value_list: [10, 20], operator: '>' },
              { metric_name: 'x', metric_value_list: ['2026-01'], operator: '>' },
              { metric_name: 'x', metric_value_list: [Number.NaN], operator: '<' },
              { metric_name: 'x', metric_value_list: [5], operator: '>=' },
              { metric_name: 'x', metric_value_list: [5], operator: '<=' },
            ],
          },
        },
        [{ target: 'metricRange', metric: 'x', from: 5, to: 5 }],
      ),
    ).toBe(true);
  });
});
