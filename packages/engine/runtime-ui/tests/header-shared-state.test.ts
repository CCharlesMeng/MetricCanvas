import { describe, expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import {
  createFilterState,
  type DimensionValuesSnapshots,
  type FilterValue,
} from '../../runtime/src';
import {
  clearRemovedSamePageHeaderSlots,
  createHeaderSharedState,
  headerSlotKey,
  recordHeaderFilterValues,
  serializeFilterValueToSlot,
} from '../src/header-shared-state';
import {
  adaptSharedHeaderFilters,
  adaptSharedSlotToFilter,
  enrichSharedRegionParentDept,
  reconcileSharedHeaderCandidates,
} from '../src/header-shared-adapt';
import type { Page, TimePointFilterDeclaration } from '@metriccanvas/page/internal';

interface SharedCandidate {
  value: string;
  label: string;
}
type SharedRegion = SharedCandidate & { level: string };
type SharedReady =
  | { status: 'ready'; candidates: SharedCandidate[] }
  | {
      status: 'ready';
      candidates: Array<
        SharedRegion & ({ parent?: undefined } | { parent: { level: string; value: string } })
      >;
    };

function makeIocPage(
  id: string,
  filters: unknown[],
  components: unknown[],
  version = '6.148',
): Page {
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
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}

function crossNamedPages(): { pageA: Page; pageB: Page } {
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

  return { pageA, pageB };
}

function settledHeaderCandidates(declarationId: string): SharedReady {
  if (declarationId === 'region') {
    return {
      status: 'ready',
      candidates: [
        { value: '全球', label: '全球', level: 'geo' },
        {
          value: '欧洲地区部',
          label: '欧洲地区部',
          level: 'region-dept',
          parent: { level: 'geo', value: '全球' },
        },
        {
          value: '法国代表处',
          label: '法国代表处',
          level: 'office',
          parent: { level: 'region-dept', value: '欧洲地区部' },
        },
      ],
    };
  }
  return {
    status: 'ready',
    candidates: [
      { value: 'B', label: 'B' },
      { value: 'C', label: 'C' },
    ],
  };
}

function createReconcileHeaderFixture(): {
  store: ReturnType<typeof createHeaderSharedState>;
  declarations: NonNullable<Page['filters']>;
  state: ReturnType<typeof createFilterState>;
  seededIds: Set<string>;
  getLatest: () => ReadonlyMap<string, FilterValue>;
} {
  const store = createHeaderSharedState();
  store.set('ioc:region', { kind: 'region', value: '德国代表处', level: 'office' });
  const currentValues = new Map<string, FilterValue>([
    [
      'region',
      {
        type: 'dimension',
        dimension: 'rep-office-code',
        level: 'office',
        values: ['德国代表处'],
      },
    ],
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
  enrichSharedRegionParentDept(currentValues, candidates, store);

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
    [
      'region',
      {
        type: 'dimension',
        dimension: 'rep-office-code',
        level: 'office',
        values: ['德国代表处'],
      },
    ],
    ['product', { type: 'dimension', dimension: 'product', values: ['A', 'B'] }],
  ]);
  const state = createFilterState(initial, declarations, new Map(), {
    candidates: true,
    iocRegion: true,
  });
  let latest: ReadonlyMap<string, FilterValue> = initial;
  state.subscribe((v): void => {
    latest = v;
  });
  return {
    store,
    declarations,
    state,
    seededIds: new Set(['region', 'product']),
    getLatest: (): ReadonlyMap<string, FilterValue> => latest,
  };
}

describe('header-shared-state', (): void => {
  it('enforces bounded LRU eviction, lazy TTL expiration, defensive cloning, and dispose cleanup', (): void => {
    let now = 1000;
    const store = createHeaderSharedState({ maxEntries: 2, ttlMs: 500, now: (): number => now });
    store.set('dim:a', { kind: 'dimension', values: ['v1'] });
    store.set('dim:b', { kind: 'dimension', values: ['v2'] });
    // Touch dim:a so dim:b becomes least recently used.
    const readA = store.get('dim:a');
    expect(readA).toEqual({ kind: 'dimension', values: ['v1'] });
    if (readA?.kind === 'dimension') {
      (readA.values as string[]).push('mutated');
    }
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

  it('adapts cross-named header filters across pages including period precision, keyOffice, dimension, and officeNavigate convergence', (): void => {
    const store = createHeaderSharedState();
    const { pageA, pageB } = crossNamedPages();
    const pageAValues = new Map<string, FilterValue>([
      [
        'region',
        {
          type: 'dimension',
          dimension: 'rep-office-code',
          level: 'office',
          values: ['德国代表处'],
        },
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
      [
        'customer-class',
        { type: 'dimension', dimension: 'customerCategory', values: ['战略NA', '商业客户'] },
      ],
    ]);

    recordHeaderFilterValues(store, pageA, {
      declarations: pageA.filters ?? [],
      values: pageAValues,
      changedIds: new Set(['region', 'period', 'key-office', 'customer-class']),
      resolveRegionParentDept: (office): '欧洲地区部' | undefined =>
        office === '德国代表处' ? '欧洲地区部' : undefined,
    });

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

  it('clamps month-to-date timePoint adaptation against finalizationDates and drops out-of-bounds values', (): void => {
    const slot = {
      kind: 'time' as const,
      from: '2026-12',
      to: '2026-12',
      selection: { mode: 'month' as const, value: '2026-12' },
    };
    const datePoint: TimePointFilterDeclaration = {
      id: 'stat-date',
      type: 'timePoint',
      granularity: 'date',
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
    expect(
      adaptSharedSlotToFilter(slot, bounded, { clock: new Date(2026, 11, 20) }),
    ).toBeUndefined();
    expect(headerSlotKey(datePoint)).toBe('ioc:period');
  });

  it('enriches URL-entered office parentDept and reconciles blocked remote candidates without deadlocking', (): void => {
    const { store, declarations, state, seededIds, getLatest } = createReconcileHeaderFixture();
    expect(store.get('ioc:region')).toEqual({
      kind: 'region',
      value: '德国代表处',
      level: 'office',
      parentDept: '欧洲地区部',
    });

    // While loading or denied, seeded filters stay untouched (no premature eviction / fabricated fallback).
    reconcileSharedHeaderCandidates({
      declarations,
      seededIds,
      currentValues: getLatest(),
      resolveCandidates: (d): { status: 'loading' } | { status: 'denied' } =>
        d.id === 'region' ? { status: 'loading' } : { status: 'denied' },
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
      currentValues: getLatest(),
      resolveCandidates: (d): SharedReady => settledHeaderCandidates(d.id),
      state,
      sharedState: store,
      displaySnapshot: undefined,
      finalizationDates: undefined,
    });
    expect(getLatest().get('region')).toEqual({
      type: 'dimension',
      dimension: 'region-dept-code',
      level: 'region-dept',
      values: ['欧洲地区部'],
    });
    expect(getLatest().get('product')).toEqual({
      type: 'dimension',
      dimension: 'product',
      values: ['B'],
    });
    expect(seededIds.size).toBe(0);
  });
});

describe('cross-page header slots at the destination filter boundary', (): void => {
  const clock = new Date(2026, 5, 15);
  const range = { type: 'timeRange', id: 'window' } as const;
  const point = { type: 'timePoint', id: 'point', granularity: 'month' } as const;
  const period = { kind: 'time', from: '2024-02', to: '2024-02' } as const;

  it.each([
    ['2024-02', '2024-02-29'],
    ['2025-02', '2025-02-28'],
    ['2026-04', '2026-04-30'],
    ['2026-05', '2026-05-31'],
  ])('expands %s to full calendar boundaries', (month, to): void => {
    const slot = { ...period, from: month, to: month };
    expect(adaptSharedSlotToFilter(slot, range, { clock })).toEqual({
      type: 'timeRange',
      from: `${month}-01`,
      to,
    });
    expect(adaptSharedSlotToFilter(slot, { ...point, granularity: 'date' }, { clock })).toEqual({
      type: 'timePoint',
      granularity: 'date',
      value: to,
    });
  });

  it.each([
    ['quarter', '2024-01', '2024-03'],
    ['month', '2024-02', '2024-02'],
    ['year', '2024-01', '2024-12'],
    ['last12Months', '2023-03', '2024-02'],
  ] as const)('converts an incoming month to the allowed %s mode', (mode, from, to): void => {
    const declaration = {
      ...range,
      display: 'period' as const,
      precision: 'month' as const,
      periodModes: [mode],
    };
    expect(adaptSharedSlotToFilter(period, declaration, { clock })).toMatchObject({
      from,
      to,
      selection: { mode },
    });
    expect(
      adaptSharedSlotToFilter(period, { ...declaration, min: '2025-01' }, { clock }),
    ).toBeUndefined();
  });

  it('keeps the destination date limits when materializing shared ranges and points', (): void => {
    const slot = { kind: 'time', from: '2026-06-07', to: '2026-06-26' } as const;
    const dates = new Map([
      ['first', '2026-06-01'],
      ['last', '2026-06-10'],
    ]);
    const finalization = { finalizationName: 'last' };
    const options = { clock, finalizationDates: dates };
    expect(
      adaptSharedSlotToFilter(
        slot,
        { ...point, granularity: 'date', default: finalization },
        options,
      ),
    ).toMatchObject({ value: '2026-06-10' });
    expect(adaptSharedSlotToFilter(slot, { ...range, disableFuture: true }, options)).toMatchObject(
      { from: '2026-06-07', to: '2026-06-15' },
    );
    expect(adaptSharedSlotToFilter(slot, { ...range, max: '2026-06-05' }, options)).toMatchObject({
      from: '2026-06-05',
      to: '2026-06-05',
    });
    expect(adaptSharedSlotToFilter(slot, { ...range, precision: 'month' }, options)).toMatchObject({
      from: '2026-06',
      to: '2026-06',
    });
    expect(
      adaptSharedSlotToFilter(slot, { ...range, precision: 'datetime' }, options),
    ).toBeUndefined();
    expect(adaptSharedSlotToFilter(slot, { ...point, max: '2026-05' }, options)).toBeUndefined();
    expect(adaptSharedSlotToFilter(slot, point, options)).toMatchObject({ value: '2026-06' });
  });

  it('rejects impossible and future months without silently changing the requested period', (): void => {
    const invalid = { ...period, to: '2026-13' };
    const future = { ...period, to: '2026-08' };
    expect(adaptSharedSlotToFilter(invalid, range, { clock })).toBeUndefined();
    expect(adaptSharedSlotToFilter(invalid, point, { clock })).toBeUndefined();
    expect(adaptSharedSlotToFilter(future, point, { clock })).toBeUndefined();
    expect(
      adaptSharedSlotToFilter(future, { ...point, disableFuture: false }, { clock }),
    ).toMatchObject({ value: '2026-08' });
    const bounded = { ...range, precision: 'month' as const, disableFuture: true };
    expect(adaptSharedSlotToFilter(future, bounded, { clock })).toBeUndefined();
    expect(
      adaptSharedSlotToFilter(future, { ...bounded, max: '2026-06' }, { clock }),
    ).toBeUndefined();
  });

  it.each([{ from: 0 }, { to: 10 }, { from: 0, to: 10 }])(
    'preserves zero and absent numeric bounds through persistence %j',
    (limits): void => {
      const declaration = {
        type: 'numberRange',
        id: 'n',
        constraints: { min: 0, max: 10 },
      } as const;
      const value = { type: 'numberRange' as const, ...limits };
      const store = createHeaderSharedState();
      const slot = serializeFilterValueToSlot(declaration, value);
      if (!slot) {
        throw Error('expected a number range');
      }
      store.set(headerSlotKey(declaration), slot);
      const saved = store.snapshot().get('filter:numberRange:n');
      if (!saved) {
        throw Error('missing saved range');
      }
      expect(adaptSharedSlotToFilter(saved, declaration, { clock })).toEqual(value);
    },
  );

  it.each([{}, { from: 1, to: 0 }, { from: -1 }, { to: 11 }])(
    'drops unusable numeric selections %j',
    (bounds): void => {
      const declaration = {
        type: 'numberRange',
        id: 'n',
        constraints: { min: 0, max: 10 },
      } as const;
      expect(
        adaptSharedSlotToFilter({ kind: 'numberRange', ...bounds }, declaration, { clock }),
      ).toBeUndefined();
    },
  );

  it('isolates duplicate dimensions, applies local options first and refuses ambiguous single choices', (): void => {
    const dimension = { id: 'city', type: 'dimension', dimension: 'area' } as const;
    const single = { ...dimension, selection: { mode: 'single' as const } };
    const slot = { kind: 'dimension' as const, values: ['A', 'B'] };
    expect(headerSlotKey(single, new Set(['area']))).toBe('dim:area:city');
    expect(adaptSharedSlotToFilter(slot, single, { clock })).toBeUndefined();
    const localOptions = new Map([['city', ['B']]]);
    expect(adaptSharedSlotToFilter(slot, single, { clock, localOptions })).toMatchObject({
      values: ['B'],
    });
    expect(
      adaptSharedSlotToFilter({ ...slot, values: ['C'] }, single, { clock, localOptions }),
    ).toBeUndefined();
    const hierarchy = [
      { id: 'dept', dimension: 'dept' },
      { id: 'office', dimension: 'office' },
    ];
    const target = { ...dimension, hierarchy, defaultLevel: 'office' };
    expect(adaptSharedSlotToFilter(slot, target, { clock })).toMatchObject({
      level: 'office',
      dimension: 'office',
    });
    expect(adaptSharedSlotToFilter({ ...slot, level: 'dept' }, target, { clock })).toMatchObject({
      level: 'dept',
    });
  });

  it('shares currency selection across legacy currency_code filters and built-in currencyFilter controls', (): void => {
    const legacyPage = makeIocPage(
      'legacy-currency-page',
      [
        {
          id: 'cur',
          type: 'dimension',
          dimension: 'currency_code',
          label: '币种',
          display: 'tabs',
          selection: { mode: 'single', required: true },
          options: [
            { value: 'RMB', label: '人民币' },
            { value: 'USD', label: '美元' },
          ],
          default: ['RMB'],
        },
      ],
      [{ id: 'c-cur', type: 'filterControl', props: { filterId: 'cur' } }],
      '6.153',
    );
    const builtinPage = makeIocPage(
      'builtin-currency-page',
      [],
      [{ id: 'c-cur', type: 'currencyFilter' }],
      '6.153',
    );
    const store = createHeaderSharedState();
    const values = new Map<string, FilterValue>([
      ['cur', { type: 'dimension', dimension: 'currency_code', values: ['USD'] }],
    ]);
    recordHeaderFilterValues(store, legacyPage, {
      declarations: legacyPage.filters ?? [],
      values,
      changedIds: new Set(['cur']),
    });
    expect(store.get('ioc:currency')).toEqual({ kind: 'dimension', values: ['USD'] });

    const adapted = adaptSharedHeaderFilters(
      store,
      builtinPage,
      builtinPage.filters ?? [],
      new Set(),
      { clock },
    );
    expect(adapted.values.get('currency')).toEqual({
      type: 'dimension',
      dimension: 'currency',
      values: ['USD'],
    });

    // Also verifies RMB -> CNY canonical token equivalence across pages
    store.set('ioc:currency', { kind: 'dimension', values: ['RMB'] });
    const adaptedRmb = adaptSharedHeaderFilters(
      store,
      builtinPage,
      builtinPage.filters ?? [],
      new Set(),
      { clock },
    );
    expect(adaptedRmb.values.get('currency')).toEqual({
      type: 'dimension',
      dimension: 'currency',
      values: ['CNY'],
    });
  });
});
