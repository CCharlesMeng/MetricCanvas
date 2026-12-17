import { expect, it } from 'vitest';
import { applyComputation } from '../src/compute';
import { cloneSortOrders, freezeSortOrders, lookupSortOrderRank } from '../src/table/sort-orders';
import { cloneValueSets, freezeValueSets, lookupValueSetMembership } from '../src/value-sets';
import type { DataSnapshot } from '@metriccanvas/page/internal';

const key = '__proto__';
const snapshots = new Map<string, DataSnapshot>([
  ['sample', { status: 'ready', rows: [{ region: 'east' }, { region: 'west' }] }],
]);

it('keeps a named value set as an own property when copied or frozen for export', (): void => {
  const values = { [key]: ['east'] };
  const restored = cloneValueSets(values);
  expect(lookupValueSetMembership(restored ?? null, key, 'west')).toBe(false);
  const frozen = freezeValueSets({ [key]: (id): boolean => id === 'east' }, snapshots);
  expect(lookupValueSetMembership(frozen ?? null, key, 'east')).toBe(true);
  expect(lookupValueSetMembership(frozen ?? null, key, 'west')).toBe(false);
  expect(Object.getPrototypeOf(frozen)).toBe(Object.prototype);
  expect(Object.keys(freezeValueSets(values, snapshots) ?? {})).toEqual([key]);
});

it('preserves zero and nonzero ranks for sort orders named like inherited properties', (): void => {
  const ranks = { [key]: ['west', 'east'] };
  expect(lookupSortOrderRank(cloneSortOrders(ranks) ?? null, key, 'west')).toBe(0);
  const frozen = freezeSortOrders({ [key]: (id): number => (id === 'east' ? 1 : 0) }, snapshots);
  expect(lookupSortOrderRank(frozen ?? null, key, 'east')).toBe(1);
  expect(lookupSortOrderRank(frozen ?? null, key, 'west')).toBe(0);
  expect(Object.getPrototypeOf(frozen)).toBe(Object.prototype);
  expect(Object.keys(freezeSortOrders(ranks, snapshots) ?? {})).toEqual([key]);
});

it('projects and aggregates own row fields even when their names are inherited', (): void => {
  const rows = applyComputation(
    [
      {
        op: 'pivot',
        keyFields: ['region'],
        categoryField: 'kind',
        valueField: 'amount',
        columns: [{ categories: ['signed'], output: key }],
      },
      {
        op: 'grandTotal',
        measures: [key],
        rowKind: { field: 'kind', value: 'total' },
        label: { field: 'region', value: 'all' },
      },
    ],
    [{ region: 'east', kind: 'signed', amount: 7 }, { region: 'west', kind: 'signed', amount: 0 }],
  );
  expect(rows.map((row): unknown => Object.getOwnPropertyDescriptor(row, key)?.value)).toEqual([7, 0, 7]);
  expect(Object.getPrototypeOf(rows[2])).toBe(Object.prototype);
});
