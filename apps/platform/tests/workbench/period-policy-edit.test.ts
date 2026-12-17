import { expect, it } from 'vitest';
import type { DqeQueryDefinition } from '@metriccanvas/page/internal';
import {
  dateBindingsForFilter,
  dateQueryLeaves,
  editDateQueryBindings,
  inferredPeriodPolicy,
} from '../../src/lib/workbench/editing/report-date-bindings';
import {
  periodPolicyPreview,
  policyFromChoice,
} from '../../src/lib/workbench/editing/period-policy-edit';
import {
  filterConditionChoices,
  basicFilterCondition,
  basicConditionSelection,
} from '../../src/lib/workbench/editing/condition-editor';
import { requireFixtureValue } from '../support/require-fixture-value';
const leaf = (period: string): import('@metriccanvas/page/internal').DqeQueryCase => ({
  body: { dsl_list: [{ filter: { time: { period, is_aggregate: true } } }] },
  filterBindings: { period: { target: 'time' } },
});
function query(kind: 'body' | 'queryModes' | 'timeModes'): DqeQueryDefinition {
  if (kind === 'body') {
    return { language: 'dqe', ...leaf('month') };
  }
  return {
    language: 'dqe',
    [kind]: { filterId: 'selector', cases: { first: leaf('month'), second: leaf('month') } },
  } as DqeQueryDefinition;
}
it.each(['body', 'queryModes'] as const)(
  'migrates every %s branch and preserves aggregation',
  (kind): void => {
    const q = query(kind);
    expect(inferredPeriodPolicy(q)).toEqual({ kind: 'fixed', period: 'month' });
    editDateQueryBindings(q, 'period', {
      dataSourceId: 'test',
      binding: { target: 'time', periodPolicy: { kind: 'fixed', period: 'day' } },
    });
    for (const queryLeaf of dateQueryLeaves(q)) {
      expect(requireFixtureValue(queryLeaf.body, '查询体').dsl_list[0].filter).toEqual({
        time: { is_aggregate: true },
      });
      expect(requireFixtureValue(queryLeaf.filterBindings, '筛选绑定').period).toEqual({
        target: 'time',
        periodPolicy: { kind: 'fixed', period: 'day' },
      });
    }
    editDateQueryBindings(q, 'period', undefined);
    expect(dateQueryLeaves(q).every((queryLeaf): boolean => !queryLeaf.filterBindings)).toBe(true);
  },
);
it('removes a legacy binding from every timeModes leaf', (): void => {
  const q = query('timeModes');
  expect(editDateQueryBindings(q, 'period', undefined)).toBe(true);
  expect(dateQueryLeaves(q).every((queryLeaf): boolean => !queryLeaf.filterBindings)).toBe(true);
});
it('preserves different per-case legacy declarations until explicit migration', (): void => {
  const q = query('queryModes');
  const leaves = dateQueryLeaves(q);
  requireFixtureValue(leaves[1].body, '第二个查询体').dsl_list[0] = {
    filter: { time: { period: 'day', is_aggregate: false } },
  };
  const before = structuredClone(q);
  expect(
    dateBindingsForFilter(
      { test: { fields: {}, source: { type: 'query', query: q } } },
      'period',
    )[0].mixed,
  ).toBe(true);
  expect(inferredPeriodPolicy(q)).toBeUndefined();
  expect(
    editDateQueryBindings(q, 'period', {
      dataSourceId: 'test',
      binding: { target: 'time' },
      preserve: true,
    }),
  ).toBe(false);
  expect(q).toEqual(before);
  delete requireFixtureValue(leaves[1].filterBindings, '第二个筛选绑定').period;
  const withGap = structuredClone(q);
  editDateQueryBindings(q, 'period', {
    dataSourceId: 'test',
    binding: { target: 'time' },
    preserve: true,
  });
  expect(q).toEqual(withGap);
});
it('previews expansion and unsupported modes and never invents a default', (): void => {
  const now = new Date(2026, 9, 15);
  expect(policyFromChoice('', [])).toBeUndefined();
  expect(periodPolicyPreview('month', '2026-10', { kind: 'fixed', period: 'year' }, now)).toContain(
    '已扩大',
  );
  expect(
    periodPolicyPreview('year', '2026', { kind: 'selection', supportedPeriods: ['month'] }, now),
  ).toContain('不支持');
});
it('edits period-mode column conditions through the existing basic editor', (): void => {
  const choices = filterConditionChoices([
    { id: 'period', type: 'timeRange', display: 'period', label: '统计期间' },
  ]);
  const quarter = requireFixtureValue(
    choices.find((choice): boolean => choice.mode === 'quarter'),
    '季度选项',
  );
  const condition = basicFilterCondition(quarter, true);
  expect(condition).toEqual({ filter: 'period', part: 'mode', op: 'eq', value: 'quarter' });
  expect(basicConditionSelection(condition, choices)).toEqual({
    choice: quarter.value,
    selected: true,
  });
});

it('previews quarter query encoding and explicit expansion', (): void => {
  const now = new Date(2026, 9, 15);
  expect(
    periodPolicyPreview(
      'quarter',
      '2026-Q3',
      { kind: 'selection', supportedPeriods: ['quarter'] },
      now,
    ),
  ).toBe('quarter · 2026-Q3 ～ 2026-Q3');
  expect(periodPolicyPreview('month', '2026-10', { kind: 'fixed', period: 'quarter' }, now)).toBe(
    'quarter · 2026-Q4 ～ 2026-Q4（已扩大到完整自然季）',
  );
});
