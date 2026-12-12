import { describe, expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import { createFilterState, type DimensionValuesSnapshots, type FilterValue } from '../../runtime/src';
import {
  clearRemovedSamePageHeaderSlots,
  createHeaderSharedState,
  headerSlotKey,
  recordHeaderFilterValues,
} from '../src/header-shared-state';
import {
  adaptSharedHeaderFilters,
  adaptSharedSlotToFilter,
  enrichSharedRegionParentDept,
  reconcileSharedHeaderCandidates,
} from '../src/header-shared-adapt';

function makeIocPage(id: string, filters: unknown[], components: unknown[], version = '6.148') {
  const parsed = parsePage({
    schemaVersion: version,
    id,
    layout: 'dashboard',
    meta: { title: id },
    filters,
    dataSources: {
      ds: {
        fields: { v: { type: 'number', role: 'measure', label: '值' } },
        source: { type: 'inline', rows: [{ v: 1 }] },
      },
    },
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'hdr',
            type: 'iocHeader',
            layout: { span: 12 },
            props: { identity: { title: id }, components },
          },
          {
            id: 'tbl',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'ds' },
            props: { title: id, columns: [{ field: 'v', title: '值' }] },
          },
        ],
      },
    ],
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.page;
}

describe('header-shared-state', () => {
  it('enforces bounded LRU eviction, lazy TTL expiration, defensive cloning, and dispose cleanup', () => {
    let now = 1000;
    const store = createHeaderSharedState({ maxEntries: 2, ttlMs: 500, now: () => now });
    store.set('dim:a', { kind: 'dimension', values: ['v1'] });
    store.set('dim:b', { kind: 'dimension', values: ['v2'] });
    // Touch dim:a so dim:b becomes least recently used.
    const readA = store.get('dim:a');
    expect(readA).toEqual({ kind: 'dimension', values: ['v1'] });
    if (readA?.kind === 'dimension') (readA.values as string[]).push('mutated');
    expect(store.get('dim:a')).toEqual({ kind: 'dimension', values: ['v1'] });

    store.set('dim:c', { kind: 'dimension', values: ['v3'] });
    expect(store.size).toBe(2);
    expect(store.get('dim:b')).toBeUndefined();
    expect(store.get('dim:a')).toEqual({ kind: 'dimension', values: ['v1'] });
    expect(store.get('dim:c')).toEqual({ kind: 'dimension', values: ['v3'] });

    // Lazy TTL expiration without background timers.
    now += 600;
    expect(store.size).toBe(0);
    expect(store.get('dim:a')).toBeUndefined();
    expect(store.snapshot().size).toBe(0);

    store.set('ioc:key-office', { kind: 'boolean', value: true });
    expect(store.size).toBe(1);
    store.clear();
    expect(store.size).toBe(0);

    store.set('ioc:key-office', { kind: 'boolean', value: true });
    store.dispose();
    expect(store.disposed).toBe(true);
    expect(store.size).toBe(0);
    store.set('ioc:key-office', { kind: 'boolean', value: true });
    expect(store.get('ioc:key-office')).toBeUndefined();
  });

  it('adapts cross-named header filters across pages including period precision, keyOffice, dimension, and officeNavigate convergence', () => {
    const store = createHeaderSharedState();
    const pageA = makeIocPage(
      'page-a',
      [
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          precision: 'date',
          label: '统计期间',
          default: { mode: 'month' },
        },
        { id: 'key-office', type: 'boolean', label: '重点国代', default: false },
        {
          id: 'customer-class',
          type: 'dimension',
          dimension: 'customerCategory',
          label: '客户分类',
          options: [
            { value: '战略NA', label: '战略NA' },
            { value: '商业客户', label: '商业客户' },
          ],
        },
      ],
      [
        { id: 'c-region', type: 'regionFilter' },
        { id: 'c-period', type: 'filterControl', props: { filterId: 'period' } },
        { id: 'c-key', type: 'filterControl', props: { filterId: 'key-office' } },
        { id: 'c-cust', type: 'filterControl', props: { filterId: 'customer-class' } },
      ],
    );

    const pageB = makeIocPage(
      'page-b',
      [
        {
          id: 'customer-category',
          type: 'dimension',
          dimension: 'customerCategory',
          label: '客户分类',
          selection: { mode: 'single' },
          options: [
            { value: '战略NA', label: '战略NA' },
            { value: '卓越NA', label: '卓越NA' },
          ],
        },
      ],
      [
        {
          id: 'b-region',
          type: 'regionFilter',
          props: { officeNavigate: { href: '/pages/office-detail' } },
        },
        { id: 'b-period', type: 'periodFilter', props: { precision: 'month' } },
        { id: 'b-key', type: 'keyOfficeFilter' },
        { id: 'b-cust', type: 'filterControl', props: { filterId: 'customer-category' } },
      ],
    );

    const pageAValues = new Map<string, FilterValue>([
      [
        'region',
        { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['德国代表处'] },
      ],
      [
        'period',
        {
          type: 'timeRange',
          from: '2026-10-01',
          to: '2026-10-31',
          selection: { mode: 'month', value: '2026-10' },
        },
      ],
      ['key-office', { type: 'boolean', value: true }],
      ['customer-class', { type: 'dimension', dimension: 'customerCategory', values: ['战略NA', '商业客户'] }],
    ]);

    recordHeaderFilterValues(
      store,
      pageA,
      pageA.filters ?? [],
      pageAValues,
      new Set(['region', 'period', 'key-office', 'customer-class']),
      (office) => (office === '德国代表处' ? '欧洲地区部' : undefined),
    );

    const adapted = adaptSharedHeaderFilters(store, pageB, pageB.filters ?? [], new Set(), {
      clock: new Date(2026, 11, 9),
    });

    // officeNavigate overview converges office -> parentDept instead of bouncing.
    expect(adapted.values.get('region')).toEqual({
      type: 'dimension',
      dimension: 'region-dept-code',
      level: 'region-dept',
      values: ['欧洲地区部'],
    });
    // date precision period -> month precision period under standard mtime ID.
    expect(adapted.values.get('mtime')).toEqual({
      type: 'timeRange',
      from: '2026-10',
      to: '2026-10',
      selection: { mode: 'month', value: '2026-10' },
    });
    // key-office -> key-national-only via keyOfficeFilter.
    expect(adapted.values.get('key-national-only')).toEqual({ type: 'boolean', value: true });
    // customer-class ['战略NA','商业客户'] intersects pageB static options ['战略NA','卓越NA'] -> single ['战略NA'].
    expect(adapted.values.get('customer-category')).toEqual({
      type: 'dimension',
      dimension: 'customerCategory',
      values: ['战略NA'],
    });

    // Same-page URL removal clears only removed header slots.
    clearRemovedSamePageHeaderSlots(
      store,
      pageB,
      pageB.filters ?? [],
      new Set(['region', 'mtime']),
      new Set(['mtime']),
    );
    expect(store.get('ioc:region')).toBeUndefined();
    expect(store.get('ioc:period')).toBeDefined();
  });

  it('clamps month-to-date timePoint adaptation against finalizationDates and drops out-of-bounds values', () => {
    const slot = {
      kind: 'time' as const,
      from: '2026-12',
      to: '2026-12',
      selection: { mode: 'month' as const, value: '2026-12' },
    };
    const datePoint = {
      id: 'stat-date',
      type: 'timePoint' as const,
      granularity: 'date' as const,
      default: { finalizationName: '业务结果指标' },
    };
    const adapted = adaptSharedSlotToFilter(slot, datePoint, {
      clock: new Date(2026, 11, 20),
      finalizationDates: new Map([['业务结果指标', '2026-12-08']]),
    });
    expect(adapted).toEqual({ type: 'timePoint', granularity: 'date', value: '2026-12-08' });

    const bounded = {
      id: 'stat-date',
      type: 'timePoint' as const,
      granularity: 'date' as const,
      min: '2027-01-01',
    };
    expect(adaptSharedSlotToFilter(slot, bounded, { clock: new Date(2026, 11, 20) })).toBeUndefined();
    expect(headerSlotKey(datePoint)).toBe('ioc:period');
  });

  it('enriches URL-entered office parentDept and reconciles blocked remote candidates without deadlocking', () => {
    const store = createHeaderSharedState();
    store.set('ioc:region', { kind: 'region', value: '德国代表处', level: 'office' });
    const currentValues = new Map<string, FilterValue>([
      ['region', { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['德国代表处'] }],
    ]);
    const candidates: DimensionValuesSnapshots = new Map([
      [
        'office',
        {
          status: 'ready',
          candidates: [
            {
              value: '德国代表处',
              label: '德国代表处',
              level: 'office',
              parent: { level: 'region-dept', value: '欧洲地区部' },
            },
          ],
        },
      ],
    ]);
    enrichSharedRegionParentDept(store, currentValues, candidates);
    expect(store.get('ioc:region')).toEqual({
      kind: 'region',
      value: '德国代表处',
      level: 'office',
      parentDept: '欧洲地区部',
    });

    const page = makeIocPage(
      'reconcile-page',
      [{ id: 'product', type: 'dimension', dimension: 'product', label: '产品' }],
      [
        { id: 'c-region', type: 'regionFilter' },
        { id: 'c-product', type: 'filterControl', props: { filterId: 'product' } },
      ],
    );
    const declarations = page.filters ?? [];
    const initial = new Map<string, FilterValue>([
      ['region', { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['德国代表处'] }],
      ['product', { type: 'dimension', dimension: 'product', values: ['A', 'B'] }],
    ]);
    const state = createFilterState(initial, declarations, new Map(), { candidates: true, iocRegion: true });
    let latest: ReadonlyMap<string, FilterValue> = initial;
    state.subscribe((v) => {
      latest = v;
    });
    const seededIds = new Set(['region', 'product']);

    // While loading or denied, seeded filters stay untouched (no premature eviction / fabricated fallback).
    reconcileSharedHeaderCandidates({
      declarations,
      seededIds,
      currentValues: latest,
      resolveCandidates: (d) => (d.id === 'region' ? { status: 'loading' } : { status: 'denied' }),
      state,
      sharedState: store,
      displaySnapshot: undefined,
      finalizationDates: undefined,
    });
    expect(seededIds.has('region')).toBe(true);
    expect(seededIds.has('product')).toBe(true);

    // Once settled: unauthorized office falls back to authorized parentDept; multi-select narrows to intersection.
    state.candidate('region', 'ready', ['法国代表处']);
    state.candidate('product', 'ready', ['B', 'C']);
    reconcileSharedHeaderCandidates({
      declarations,
      seededIds,
      currentValues: latest,
      resolveCandidates: (d) =>
        d.id === 'region'
          ? {
              status: 'ready',
              candidates: [
                { value: '全球', label: '全球', level: 'geo' },
                { value: '欧洲地区部', label: '欧洲地区部', level: 'region-dept', parent: { level: 'geo', value: '全球' } },
                { value: '法国代表处', label: '法国代表处', level: 'office', parent: { level: 'region-dept', value: '欧洲地区部' } },
              ],
            }
          : { status: 'ready', candidates: [{ value: 'B', label: 'B' }, { value: 'C', label: 'C' }] },
      state,
      sharedState: store,
      displaySnapshot: undefined,
      finalizationDates: undefined,
    });
    expect(latest.get('region')).toEqual({
      type: 'dimension',
      dimension: 'region-dept-code',
      level: 'region-dept',
      values: ['欧洲地区部'],
    });
    expect(latest.get('product')).toEqual({
      type: 'dimension',
      dimension: 'product',
      values: ['B'],
    });
    expect(seededIds.size).toBe(0);
  });
});
