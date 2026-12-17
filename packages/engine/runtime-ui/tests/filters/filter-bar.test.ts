import { describe, expect, it, vi } from 'vitest';
import { createFilterState } from '../../../runtime/src';
import { compilePresentation } from '../../../runtime/src/internal';
import type { PageState } from '../../src/surface/types';
import {
  writeDimensionFilter,
  writeTimePointFilter,
  writeTimeRangeFilter,
  writeSearchFilter,
  writeBooleanFilter,
  writeNumberRangeFilter,
} from '../../src/surface/filter-writers';
import {
  derivePageCapabilities,
  type Page,
  type DimensionFilterDeclaration,
  type DataPeriodFact,
  type FilterDeclaration,
  type TimeRangeFilterDeclaration,
} from '@metriccanvas/page/internal';
import { hasVisibleFilters, visibleFilterDeclarations } from '../../src/filters/filter-bar';

import { timeControlLimits, type TimeControlContext } from '../../src/filters/time-controls';
import {
  visiblePendingPeriodModes,
  resolvePendingPeriodChoice,
} from '../../src/filters/pending-period-mode';

const dimension = (id: string, visible?: boolean): FilterDeclaration => ({
  id,
  type: 'dimension',
  dimension: id,
  label: id,
  ...(visible === undefined ? {} : { visible }),
});

describe('筛选栏可见性', (): void => {
  it('缺省可见，visible: false 只从控件区消失', (): void => {
    const declarations = [dimension('region'), dimension('hidden', false), dimension('team', true)];

    expect(visibleFilterDeclarations(declarations).map((d): string => d.id)).toEqual([
      'region',
      'team',
    ]);
  });

  it('全部隐藏时整条筛选栏不渲染', (): void => {
    expect(hasVisibleFilters([dimension('hidden', false)])).toBe(false);
    expect(hasVisibleFilters([])).toBe(false);
    expect(hasVisibleFilters([dimension('region')])).toBe(true);
  });
});

describe('time controls with asynchronous availability', (): void => {
  const filter: TimeRangeFilterDeclaration = {
    id: 'period',
    type: 'timeRange',
    precision: 'month',
    blockedRanges: [{ from: '2026-01', to: '2026-01' }],
    availability: { fact: 'billing', max: 'latestComplete', blockMissing: true },
  };

  function context(fact: DataPeriodFact): TimeControlContext {
    return {
      revision: 2,
      snapshot: {
        permissionRevision: 'v1',
        timeZone: 'Asia/Shanghai',
        values: {},
        permissions: {},
        periods: { billing: fact },
      },
    };
  }

  it.each([
    ['empty', '暂无期间数据'],
    ['loading', '等待期间事实'],
    ['unavailable', '期间事实不可用'],
    ['error', '期间事实不可用'],
  ] as const)(
    'distinguishes %s availability without erasing declared limits',
    (status, reason): void => {
      expect(timeControlLimits(filter, context({ status }))).toMatchObject({
        reason,
        blockedRanges: [{ from: '2026-01', to: '2026-01' }],
      });
    },
  );

  it('rejects stale or incomplete receipts, intersects maxima and preserves declared gaps', (): void => {
    const fact = { status: 'ready', granularity: 'month', latest: '2026-11' } as const;
    const current = {
      ...fact,
      latestComplete: '2026-10',
      missingRanges: [{ from: '2026-04', to: '2026-05' }],
    };
    expect(timeControlLimits(filter, context({ ...current, filterRevision: 1 })).reason).toBe(
      '等待期间事实',
    );
    expect(timeControlLimits(filter, context(fact)).reason).toBe('完成期间事实未提供');
    expect(timeControlLimits(filter, context(current))).toEqual({
      max: '2026-10',
      blockedRanges: [{ from: '2026-01', to: '2026-01' }, ...current.missingRanges],
    });
    expect(timeControlLimits({ ...filter, max: '2026-08' }, context(current)).max).toBe('2026-08');
    expect(timeControlLimits({ ...filter, min: '2026-11' }, context(current)).reason).toBe(
      '日期约束没有可选期间',
    );
    expect(timeControlLimits({ ...filter, min: '2026-11', max: '2026-10' }).reason).toBe(
      '日期约束没有可选期间',
    );
    expect(filter.blockedRanges).toHaveLength(1);
  });

  it('treats a month maximum as inclusive and prioritizes impossible declared limits', (): void => {
    const declared = { ...filter, min: '2024-02-29', max: '2024-02' };
    const waiting = context({ status: 'loading' });
    expect(timeControlLimits(declared, waiting).reason).toBe('等待期间事实');
    expect(timeControlLimits({ ...declared, min: '2024-03-01' }, waiting).reason).toBe(
      '日期约束没有可选期间',
    );
    const current = context({
      status: 'ready',
      granularity: 'date',
      latest: '2024-03-05',
      latestComplete: '2024-02-29',
    });
    expect(timeControlLimits(declared, current)).toEqual({
      max: '2024-02',
      blockedRanges: declared.blockedRanges,
    });
  });

  it('projects pending modes only and resolves a user choice against the finalized month', (): void => {
    const now = new Date(2026, 9, 18);
    const dates = new Map([['billing', '2026-08-17']]);
    const declaration: TimeRangeFilterDeclaration = {
      ...filter,
      display: 'period',
      default: { mode: 'month', finalizationName: 'billing' },
    };
    const modes = visiblePendingPeriodModes(
      ['period', 'other', 'unknown'],
      new Map([
        ['period', 'year'],
        ['other', 'quarter'],
        ['settled', 'month'],
      ]),
      new Map([['period', { mode: 'last12Months' }]]),
    );
    expect([...modes]).toEqual([
      ['period', 'last12Months'],
      ['other', 'quarter'],
    ]);
    expect(
      resolvePendingPeriodChoice(declaration, { mode: 'last12Months' }, dates, now),
    ).toMatchObject({ from: '2025-09', to: '2026-08' });
    expect(
      resolvePendingPeriodChoice(declaration, { mode: 'month', value: '2026-10' }, dates, now),
    ).toMatchObject({ from: '2026-08', to: '2026-08' });
    expect(
      resolvePendingPeriodChoice(
        { ...declaration, precision: 'date' },
        { mode: 'month', value: '2026-02' },
        dates,
        now,
      ),
    ).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
  });
});

describe('control writes to the applied filter state', (): void => {
  const dimensionFilter: DimensionFilterDeclaration = {
    id: 'city',
    type: 'dimension',
    dimension: 'area',
    hierarchy: [
      { id: 'office', dimension: 'code' },
      { id: 'dept', dimension: 'dept' },
    ],
  };
  const declarations: FilterDeclaration[] = [
    dimensionFilter,
    { id: 'window', type: 'timeRange', required: true },
    { id: 'as-of', type: 'timePoint', granularity: 'month', required: true },
    { id: 'enabled', type: 'boolean' },
    { id: 'search', type: 'search' },
    { id: 'amount', type: 'numberRange' },
  ];
  const page: Page = {
    id: 'controls',
    schemaVersion: '6.148',
    layout: 'dashboard',
    filters: declarations,
    sections: [],
    dataSources: {},
  };
  const ready: PageState = { phase: 'ready', page, capabilities: derivePageCapabilities(page) };

  it('ignores all control events until a writable page is ready', (): void => {
    const state = createFilterState();
    const write = vi.spyOn(state, 'write');
    for (const status of [
      { phase: 'loading' },
      { phase: 'ready', page, capabilities: { ...ready.capabilities, filters: false } },
    ] as const) {
      writeDimensionFilter(status, state, dimensionFilter, ['A']);
      writeTimeRangeFilter(status, declarations, state, 'window', {
        from: '2026-01-01',
        to: '2026-01-31',
      });
      writeTimePointFilter(status, declarations, state, {
        filterId: 'as-of',
        granularity: 'month',
        value: '2026-01',
      });
      writeBooleanFilter(status, declarations, {
        presentation: null,
        filterState: state,
        filterId: 'enabled',
        checked: true,
      });
      writeSearchFilter(status, state, 'search', 'A');
      writeNumberRangeFilter(status, state, 'amount', { from: 0 });
    }
    expect(write).not.toHaveBeenCalled();
  });

  it('preserves hierarchy level, zero bounds and explicit false while clearing ordinary empty values', (): void => {
    const state = createFilterState();
    const write = vi.spyOn(state, 'write');
    const presentation = compilePresentation(page).evaluate({
      filters: new Map(),
      filterRevision: 0,
    });
    writeDimensionFilter(ready, state, dimensionFilter, [], 'office');
    expect(write).toHaveBeenLastCalledWith('city', {
      type: 'dimension',
      level: 'office',
      dimension: 'code',
      values: [],
    });
    writeDimensionFilter(ready, state, dimensionFilter, []);
    expect(write).toHaveBeenLastCalledWith('city', null);
    writeBooleanFilter(ready, declarations, {
      presentation: null,
      filterState: state,
      filterId: 'enabled',
      checked: true,
    });
    expect(write).toHaveBeenCalledTimes(2);
    writeBooleanFilter(ready, declarations, {
      presentation,
      filterState: state,
      filterId: 'enabled',
      checked: false,
    });
    expect(write).toHaveBeenLastCalledWith('enabled', { type: 'boolean', value: false });
    writeNumberRangeFilter(ready, state, 'amount', { from: 0 });
    expect(write).toHaveBeenLastCalledWith('amount', { type: 'numberRange', from: 0 });
    writeNumberRangeFilter(ready, state, 'amount', null);
    expect(write).toHaveBeenLastCalledWith('amount', null);
    writeSearchFilter(ready, state, 'search', '华东');
    writeSearchFilter(ready, state, 'search', '  ');
    expect(write.mock.calls.slice(-2)).toEqual([
      ['search', { type: 'search', query: '华东' }],
      ['search', null],
    ]);
  });

  it('refuses invalid dates and required clears, but accepts leap days and optional clears', (): void => {
    const state = createFilterState();
    const write = vi.spyOn(state, 'write');
    writeTimeRangeFilter(ready, declarations, state, 'window', {
      from: '2025-02-29',
      to: '2025-03-01',
    });
    writeTimeRangeFilter(ready, declarations, state, 'window', null);
    writeTimeRangeFilter(ready, declarations, state, 'enabled', null);
    writeTimePointFilter(ready, declarations, state, {
      filterId: 'as-of',
      granularity: 'month',
      value: null,
    });
    expect(write).not.toHaveBeenCalled();
    const leap = { from: '2024-02-29', to: '2024-03-01' };
    writeTimeRangeFilter(ready, declarations, state, 'window', leap);
    writeTimePointFilter(ready, declarations, state, {
      filterId: 'as-of',
      granularity: 'month',
      value: '2024-02',
    });
    const optional = [
      { type: 'timeRange', id: 'window' },
      { type: 'timePoint', id: 'as-of', granularity: 'month' },
    ] as const;
    writeTimeRangeFilter(ready, optional, state, 'window', null);
    writeTimePointFilter(ready, optional, state, {
      filterId: 'as-of',
      granularity: 'month',
      value: null,
    });
    expect(write.mock.calls).toEqual([
      ['window', { type: 'timeRange', ...leap }],
      ['as-of', { type: 'timePoint', granularity: 'month', value: '2024-02' }],
      ['window', null],
      ['as-of', null],
    ]);
  });
});
