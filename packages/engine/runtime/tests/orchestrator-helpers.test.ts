import type { Page } from '@metriccanvas/page';
import { describe, expect, it, vi } from 'vitest';
import type { FilterValues } from '../src/filter-state';
import {
  canSetQueryPageSize,
  notifySnapshotSubscriber,
  queryCondition,
  resolveQuerySortUpdate,
  reusableSnapshot,
  sameFilterValues,
} from '../src/orchestrator/helpers';

function compositePage(): Page {
  return {
    schemaVersion: '6.5',
    id: 'composite-helpers-test',
    filters: [],
    dataSources: {
      joined: {
        fields: {
          code: { type: 'string', role: 'dimension', nullable: false },
          amount: { type: 'number', role: 'measure', nullable: false },
        },
        source: {
          type: 'pagedUnion',
          rowKey: 'code',
          sourceField: 'origin',
          members: {
            left: { rowKey: 'code', source: 'left', projection: {} },
            right: { rowKey: 'code', source: 'right', projection: {} },
          },
          ordering: {
            default: [{ field: 'amount', direction: 'desc' }],
            sortableFields: ['amount'],
            nulls: 'last',
          },
          pagination: { pageSize: 50 },
        },
      },
      left: {
        fields: {
          code: { type: 'string', role: 'dimension', nullable: false },
          amount: { type: 'number', role: 'measure', nullable: false },
        },
        source: { type: 'inline', rows: [] },
      },
      right: {
        fields: {
          code: { type: 'string', role: 'dimension', nullable: false },
          amount: { type: 'number', role: 'measure', nullable: false },
        },
        source: { type: 'inline', rows: [] },
      },
    },
    sections: [],
  };
}

describe('orchestrator pure helpers', () => {
  it('identifies reusable snapshots and compares filter conditions accurately', () => {
    expect(reusableSnapshot({ status: 'ready', rows: [] })).toBe(true);
    expect(reusableSnapshot({ status: 'empty' })).toBe(true);
    expect(reusableSnapshot({ status: 'loading' })).toBe(false);
    expect(reusableSnapshot(undefined)).toBe(false);

    const a: FilterValues = new Map([
      ['region', { type: 'dimension', dimension: 'region', values: ['华东'] }],
    ]);
    const b: FilterValues = new Map([
      ['region', { type: 'dimension', dimension: 'region', values: ['华东'] }],
    ]);
    const c: FilterValues = new Map([
      ['region', { type: 'dimension', dimension: 'region', values: ['华北'] }],
    ]);
    expect(sameFilterValues(a, b)).toBe(true);
    expect(sameFilterValues(a, c)).toBe(false);

    expect(
      queryCondition({
        type: 'timeRange',
        mode: 'month',
        from: '2026-01-01',
        to: '2026-01-31',
      }),
    ).toBe(
      JSON.stringify({
        type: 'timeRange',
        mode: 'month',
        from: '2026-01-01',
        to: '2026-01-31',
      }),
    );
  });

  it('enforces composite pageSize cap and sortableFields fallback rules', () => {
    const page = compositePage();
    expect(canSetQueryPageSize(page, 'joined', 1000)).toBe(true);
    expect(canSetQueryPageSize(page, 'joined', 1001)).toBe(false);
    expect(canSetQueryPageSize(page, 'left', 5000)).toBe(true);

    expect(resolveQuerySortUpdate(page, 'joined', [{ field: 'code', direction: 'asc' }])).toBeUndefined();
    expect(resolveQuerySortUpdate(page, 'joined', [{ field: 'amount', direction: 'asc' }])).toEqual([
      { field: 'amount', direction: 'asc' },
    ]);
    expect(resolveQuerySortUpdate(page, 'joined', [])).toEqual([
      { field: 'amount', direction: 'desc' },
    ]);
  });

  it('isolates exceptions thrown by snapshot subscribers', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      notifySnapshotSubscriber(() => {
        throw new Error('subscriber boom');
      }, new Map()),
    ).not.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
