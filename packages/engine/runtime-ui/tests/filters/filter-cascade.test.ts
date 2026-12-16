import { describe, expect, it } from 'vitest';
import type { FilterDeclaration } from '@metriccanvas/page/internal';
import type { FilterValue } from '../../../runtime/src';
import {
  cascadeConstraints,
  clearDependentUpdates,
  dependentFilterIds,
} from '../../src/filters/cascade';
import { preparationBlocksFilter } from '../../src/surface/preparation-blocked';
import { applySearchFilters } from '../../src/filters/inline-search';

const declarations: FilterDeclaration[] = [
  { id: 'industry-l1', type: 'dimension', dimension: 'sub-industry-level1' },
  {
    id: 'industry-l2',
    type: 'dimension',
    dimension: 'sub-industry-level2',
    dependsOn: 'industry-l1',
  },
];

describe('筛选器级联', (): void => {
  it('下游候选约束取上游当前选中值', (): void => {
    const values = new Map<string, FilterValue>([
      ['industry-l1', { type: 'dimension', dimension: 'sub-industry-level1', values: ['运营商'] }],
    ]);
    expect(
      cascadeConstraints(
        declarations[1] as Extract<FilterDeclaration, { type: 'dimension' }>,
        declarations,
        values,
      ),
    ).toEqual({
      'sub-industry-level1': ['运营商'],
    });
  });

  it('多路径级联按层清空且环路不会再次清空起点', (): void => {
    const filters: FilterDeclaration[] = [
      { id: 'shared', type: 'dimension', dimension: 'shared', clearOnChangeOf: ['a', 'b'] },
      { id: 'a', type: 'dimension', dimension: 'a', dependsOn: 'root' },
      { id: 'b', type: 'dimension', dimension: 'b', dependsOn: 'root' },
      { id: 'root', type: 'dimension', dimension: 'root', clearOnChangeOf: ['shared', 'missing'] },
    ];
    expect(dependentFilterIds(filters, 'root')).toEqual(['a', 'b', 'shared']);
    expect(preparationBlocksFilter(filters[0], filters, ['missing'])).toBe(true);
    expect(preparationBlocksFilter(filters[0], filters, ['unrelated'])).toBe(false);
  });

  it('上游变化时列出并清空下游', (): void => {
    expect(dependentFilterIds(declarations, 'industry-l1')).toEqual(['industry-l2']);
    expect(clearDependentUpdates(declarations, 'industry-l1')).toEqual([['industry-l2', null]]);
  });
});

describe('inline 搜索', (): void => {
  it('对字符串字段做不区分大小写包含', (): void => {
    const rows = applySearchFilters(
      [
        { 'opportunity-name': 'XX 云迁移项目', 'party-company-name': 'YY 政务' },
        { 'opportunity-name': '零售中台', 'party-company-name': 'BB 零售' },
      ],
      new Map([['keyword', { type: 'search', query: '云迁移' }]]),
      {
        'opportunity-name': { type: 'string', role: 'dimension' },
        'party-company-name': { type: 'string', role: 'dimension' },
      },
    );
    expect(rows).toEqual([
      { 'opportunity-name': 'XX 云迁移项目', 'party-company-name': 'YY 政务' },
    ]);
  });
});
