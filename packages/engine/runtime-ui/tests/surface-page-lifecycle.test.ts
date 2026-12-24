import { versionPolicy } from '@metriccanvas/page';
import type { FilterDeclaration } from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import type {
  DisplayInputs,
  DisplaySnapshot,
  RuntimeDataGateway,
  DataGatewayResult,
  DimensionValuesResult,
  MetricDefinition,
} from '../../runtime/src';
import { localFilterInitializationIssue } from '../src/surface/initial-state/filter-input';
import {
  collectPendingInitialFilters,
  computePeriodFactKey,
  seedPendingInitialFilters,
} from '../src/surface/initial-state/period-defaults';
import { parseAndValidateDocument } from '../src/surface/page-document-init';
import {
  createLifecycleView,
  DATA_LIFECYCLE_KEYS,
  FILTER_LIFECYCLE_KEYS,
  NAV_LIFECYCLE_KEYS,
  patchTouches,
  type SurfaceLifecycleSnapshot,
} from '../src/surface/types';
import type { AuthRequiredEvent, RuntimeViewEvent } from '../src/types';
import { pageWatchedURLKeys, samePageURLInputs } from '../src/url-search';
import { createLifecycleHarness, validInlineDocument } from './lifecycle/harness';
import { requiredFixture } from '../../runtime/tests/required-fixture';

type FetchData = RuntimeDataGateway['fetchData'];

type FilterChange = Extract<RuntimeViewEvent, { type: 'filter-change' }>;

describe('surface/page-lifecycle', (): void => {
  it('validates documents and surfaces configuration/bootstrap/schema issues', (): void => {
    const valid = parseAndValidateDocument(validInlineDocument(), '', undefined, undefined);
    expect(valid.ok).toBe(true);

    const mismatched = parseAndValidateDocument(validInlineDocument(), '', undefined, {
      document: { id: 'other' },
      params: new Map(),
      filters: new Map(),
      queries: new Map(),
    } as never);
    expect(mismatched).toMatchObject({ ok: false, phase: 'invalid' });

    const badGateway = parseAndValidateDocument(
      validInlineDocument(),
      '',
      { fetchData: 'not-a-fn' } as never,
      undefined,
    );
    expect(badGateway).toMatchObject({
      ok: false,
      phase: 'configuration-error',
      error: { code: 'DATA_GATEWAY_INVALID' },
    });

    const aheadMinor = `${versionPolicy.major}.${versionPolicy.minor + 1}`;
    const aheadMajor = `${versionPolicy.major + 1}.0`;
    for (const schemaVersion of [aheadMinor, aheadMajor, '4.0', '6.10']) {
      const compatible = parseAndValidateDocument(
        { ...validInlineDocument(), schemaVersion },
        '',
        undefined,
        undefined,
      );
      expect(compatible).toMatchObject({ ok: true, loaded: { id: 'lifecycle-demo' } });

      const unsupportedDoc = {
        ...validInlineDocument(),
        schemaVersion,
        futureUnsupportedRoot: true,
      };
      expect(parseAndValidateDocument(unsupportedDoc, '', undefined, undefined)).toMatchObject({
        ok: false,
        phase: 'version-error',
        error: {
          type: 'version-error',
          requiredSchemaVersion: schemaVersion,
          currentSchemaVersion: versionPolicy.current,
        },
      });
    }

    const withParam = {
      ...validInlineDocument(),
      schemaVersion: aheadMinor,
      meta: { title: { parts: ['Lifecycle ', { param: 'region' }] } },
      params: [{ id: 'region', type: 'string', required: false, default: 'CN' }],
    };
    expect(pageWatchedURLKeys(withParam)).toEqual(['region']);
    expect(samePageURLInputs(withParam, 'region=CN&utm=1', 'region=CN&utm=2')).toBe(true);
    expect(samePageURLInputs(withParam, 'region=CN', 'region=US')).toBe(false);
  });

  it('enforces localFilterInitializationIssue in strict mode and drops invalid values in lenient mode', (): void => {
    const options = new Map<string, readonly string[]>([['region', ['CN', 'US']]]);
    const lenientValues = new Map([
      ['region', { type: 'dimension' as const, dimension: 'region', values: ['INVALID'] }],
    ]);
    expect(
      localFilterInitializationIssue(options, lenientValues, undefined, false),
    ).toBeUndefined();
    expect(lenientValues.has('region')).toBe(false);

    const strictValues = new Map([
      ['region', { type: 'dimension' as const, dimension: 'region', values: ['INVALID'] }],
    ]);
    const issue = localFilterInitializationIssue(options, strictValues, undefined, true);
    expect(issue).toMatchObject({ type: 'DATA_CONTEXT_ERROR', path: '/filters/region' });

    const optionalEmpty = new Map([
      ['region', { type: 'dimension' as const, dimension: 'region', values: [] }],
    ]);
    expect(
      localFilterInitializationIssue(
        options,
        optionalEmpty,
        { filters: new Map(), tables: {}, headerFilters: {}, currentYear: 2026 },
        true,
        new Set(['region']),
      ),
    ).toBeUndefined();
  });

  it('computes period-fact keys and seeds pending initial time filters once', (): void => {
    expect(computePeriodFactKey(undefined)).toBe(
      computePeriodFactKey({ permissionRevision: '1' } as DisplaySnapshot),
    );
    expect(
      computePeriodFactKey({
        permissionRevision: '1',
        timeZone: 'Asia/Shanghai',
      } as DisplaySnapshot),
    ).not.toBe(
      computePeriodFactKey({ permissionRevision: '1', timeZone: 'UTC' } as DisplaySnapshot),
    );

    const declarations = [
      {
        id: 'tp',
        type: 'timePoint',
        granularity: 'month',
        label: '月',
        availability: { initial: 'latest' },
      },
    ] as unknown as FilterDeclaration[];
    const pending = collectPendingInitialFilters(declarations, new Map(), new Map());
    expect([...pending]).toEqual(['tp']);

    const seeded = seedPendingInitialFilters(
      pending,
      new Map(),
      new Map([['tp', { type: 'timePoint', granularity: 'month', value: '2026-05' }]]),
    );
    expect(seeded.get('tp')).toEqual({ type: 'timePoint', granularity: 'month', value: '2026-05' });
    expect(pending.size).toBe(0);
  });

  it('runs a full inline page lifecycle to ready and transitions to auth-required on auth failure', async (): Promise<void> => {
    const authEvents: AuthRequiredEvent[] = [];
    const h = createLifecycleHarness({ onAuthRequired: (event): number => authEvents.push(event) });

    await h.lifecycle.run({
      document: validInlineDocument(),
      initialSearch: '',
      emit: (e): number => h.events.push(e),
      pageRevisionId: 'rev-1',
    });
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));

    expect(h.getState().pageState.phase).toBe('ready');
    expect(h.getState().initializing).toBe(false);
    expect(
      h.events.some(
        (event): boolean => event.type === 'ready' && event.pageId === 'lifecycle-demo',
      ),
    ).toBe(true);

    const authEvent: AuthRequiredEvent = {
      type: 'auth-required',
      status: 401,
    };
    h.lifecycle.receiveAuthRequired(authEvent);
    expect(h.getState().pageState).toEqual({ phase: 'auth-required' });
    expect(authEvents).toEqual([authEvent]);
    expect(h.clearSummaryCapture).toHaveBeenCalledTimes(1);

    // Duplicate auth-required notifications are suppressed after invalidation.
    h.lifecycle.receiveAuthRequired(authEvent);
    expect(authEvents).toHaveLength(1);
  });

  it('subscribes to displayInputs and clears snapshot on invalid permissionRevision', (): void => {
    const h = createLifecycleHarness();
    let listener: ((snapshot: DisplaySnapshot) => void) | undefined;
    const unsubscribe = vi.fn();
    const source: DisplayInputs = {
      getSnapshot: (): DisplaySnapshot => ({
        permissionRevision: 'p1',
        timeZone: 'UTC',
        permissions: {},
        values: {},
      }),
      subscribe: (fn): typeof unsubscribe => {
        listener = fn;
        return unsubscribe;
      },
    };
    const stop = h.lifecycle.subscribeDisplayInputs(source);
    expect(h.getState().sourceSnapshot?.permissionRevision).toBe('p1');

    listener?.({ permissionRevision: '' } as DisplaySnapshot);
    expect(h.getState().sourceSnapshot).toBeUndefined();

    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('isolates data/table patches from pageState and filter slices in createLifecycleView', (): void => {
    const h = createLifecycleHarness();
    const pageState = h.lifecycle.snapshot.pageState;
    const initializing = h.lifecycle.snapshot.initializing;
    const sourceSnapshot = h.lifecycle.snapshot.sourceSnapshot;
    let dataSlice = h.lifecycle.snapshot;
    const filterSlice = h.lifecycle.snapshot;
    const navSlice = h.lifecycle.snapshot;
    const view = createLifecycleView({
      getPageState: (): typeof pageState => pageState,
      getInitializing: (): boolean => initializing,
      getSourceSnapshot: (): DisplaySnapshot | undefined => sourceSnapshot,
      getDataSlice: (): SurfaceLifecycleSnapshot => dataSlice,
      getFilterSlice: (): SurfaceLifecycleSnapshot => filterSlice,
      getNavSlice: (): SurfaceLifecycleSnapshot => navSlice,
    });

    const dataPatch: Partial<SurfaceLifecycleSnapshot> = { tableRevision: 3 };
    expect(patchTouches(dataPatch, DATA_LIFECYCLE_KEYS)).toBe(true);
    expect(patchTouches(dataPatch, FILTER_LIFECYCLE_KEYS)).toBe(false);
    expect(patchTouches(dataPatch, NAV_LIFECYCLE_KEYS)).toBe(false);
    expect('pageState' in dataPatch).toBe(false);

    dataSlice = { ...dataSlice, tableRevision: 3 };
    expect(view.tableRevision).toBe(3);
    expect(view.pageState).toBe(pageState);
    expect(view.filterRevision).toBe(filterSlice.filterRevision);
    expect(view.selectedGroup).toBe(navSlice.selectedGroup);
  });

  it('drops lenient local filterGroup params before preparation and updates activePageSections', async (): Promise<void> => {
    const h = createLifecycleHarness();


    const gateway = {
      fetchData: async (): Promise<{ status: 'ready'; rows: Array<{ amount: number }> }> => ({
        status: 'ready' as const,
        rows: [{ amount: 42 }],
      }),
    };
    await h.lifecycle.run({
      document: groupedFilterDocument(),
      dataGateway: gateway,
      initialSearch: '?metric=unknown',
      emit: (e): number => h.events.push(e),
      pageRevisionId: 'rev-fg',
    });
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));

    const state = h.getState();
    expect(state.pageState.phase).toBe('ready');
    expect(h.events.some((event): boolean => event.type === 'invalid')).toBe(false);
    expect(state.filterValues.get('metric')).toEqual({
      type: 'dimension',
      dimension: 'region',
      values: ['revenue'],
    });

    if (state.pageState.phase !== 'ready') {
      return;
    }
    const readyPage = state.pageState.page;
    expect(
      h.lifecycle
        .activePageSections(readyPage, readyPage.sections, null, h.getState().selectedGroup)
        .map((s): string => s.id),
    ).toEqual(['sec-1']);

    h.lifecycle.selectGroup('b');
    expect(h.getState().selectedGroup).toBe('b');
    expect(
      h.lifecycle
        .activePageSections(readyPage, readyPage.sections, null, h.getState().selectedGroup)
        .map((s): string => s.id),
    ).toEqual(['sec-2']);
  });

  it('emits filter-change when filterRevision advances without value changes', async (): Promise<void> => {
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({ navigation: { replaceSearch } });
    const doc = {
      ...validInlineDocument(),
      filters: [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'office',
          label: '区域',
          default: ['A'],
        },
      ],
    };

    await h.lifecycle.run({
      document: doc,
      initialSearch: 'region=A',
      navigationAdapter: { replaceSearch },
      emit: (e): number => h.events.push(e),
      pageRevisionId: 'rev-sync',
    });
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);

    const filterState = requiredFixture(h.lifecycle.currentFilterState, 'active filter state');
    filterState.preparing('region', true);
    const replaceCalls = replaceSearch.mock.calls.length;
    const closeCalls = h.closeDetail.mock.calls.length;
    filterState.completePreparation(
      new Map([['region', { type: 'dimension', dimension: 'office', values: ['A'] }]]),
    );

    expect(h.getState().filterRevision).toBe(1);
    expect(h.events.filter((e): e is FilterChange => e.type === 'filter-change').at(-1)).toEqual({
      type: 'filter-change',
      search: 'region=A',
      filterRevision: 1,
    });
    expect(replaceSearch).toHaveBeenCalledTimes(replaceCalls);
    expect(h.closeDetail).toHaveBeenCalledTimes(closeCalls);
    h.lifecycle.dispose();
  });

  it('aborts cleanly when dispose() interrupts run() at any microtask boundary', async (): Promise<void> => {
    for (const ticks of [0, 1, 2]) {
      const h = createLifecycleHarness();
      const pendingRun = h.lifecycle.run({
        document: validInlineDocument(),
        initialSearch: '',
        emit: (e): number => h.events.push(e),
        pageRevisionId: `rev-${ticks}`,
      });
      for (let i = 0; i < ticks; i++) {
        await Promise.resolve();
      }
      h.lifecycle.dispose();
      await pendingRun;
      expect(h.lifecycle.currentFilterState).toBeNull();
      expect(h.lifecycle.currentStream).toBeNull();
      expect(h.lifecycle.currentTableController).toBeUndefined();
      expect(
        h.events.some((event): boolean => event.type === 'ready' || event.type === 'invalid'),
      ).toBe(false);
    }
  });

  it('forwards active locale via dataGateway and refetches query pages on hot-switch', async (): Promise<void> => {
    let activeLocale = 'zh-CN';
    const seenDataLocales: Array<string | undefined> = [];
    const seenCandidateLocales: Array<string | undefined> = [];
    const seenMetricLocales: Array<string | undefined> = [];
    const gateway: RuntimeDataGateway = {
      fetchData: vi.fn<FetchData>(async (_query, diagnostics): Promise<DataGatewayResult> => {
        seenDataLocales.push(diagnostics?.locale);
        return { rows: [{ amount: activeLocale === 'en-US' ? 200 : 100 }], totalCount: 1 };
      }),
      fetchDimensionValues: vi.fn<NonNullable<RuntimeDataGateway['fetchDimensionValues']>>(
        async (_dimension, opts): Promise<DimensionValuesResult> => {
          seenCandidateLocales.push(opts?.locale);
          return {
            kind: 'values',
            candidates: [{ value: 'east', label: opts?.locale === 'en-US' ? 'East' : '华东' }],
          };
        },
      ),
      fetchMetricDefinitions: vi.fn<NonNullable<RuntimeDataGateway['fetchMetricDefinitions']>>(
        async (codes, opts): Promise<MetricDefinition[]> => {
          seenMetricLocales.push(opts?.locale);
          return codes.map(
            (code): MetricDefinition => ({
              code,
              name: opts?.locale === 'en-US' ? 'Revenue' : '收入',
              definition: 'def',
              formula: 'f',
              manager: 'owner',
              latestUpdateTime: null,
              url: null,
            }),
          );
        },
      ),
    };

    const h = createLifecycleHarness({ getLocale: (): string => activeLocale });
    const queryDoc = {
      ...validInlineDocument(),
      id: 'locale-query-page',
      filters: [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'region',
          label: '区域',
          default: ['east'],
        },
      ],
      dataSources: {
        sales: {
          fields: {
            amount: {
              type: 'number',
              role: 'measure',
              nullable: false,
              label: '金额',
              queryField: 'amount',
            },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: { region: { target: 'dimension', queryField: 'region' } },
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['amount'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
            },
          },
        },
      },
    };

    await h.lifecycle.run({
      document: queryDoc,
      dataGateway: gateway,
      initialSearch: '',
      emit: (e): number => h.events.push(e),
      pageRevisionId: 'rev-loc',
    });
    await expect.poll((): boolean => seenDataLocales.length >= 1).toBe(true);
    expect(seenDataLocales).toContain('zh-CN');
    expect(seenCandidateLocales).toContain('zh-CN');

    // Metric definitions port also automatically inherits activeLocale.
    await h.getState().fetchMetricDefinitions?.(['M1']);
    expect(seenMetricLocales).toEqual(['zh-CN']);

    // Hot-switch to en-US: refetches query & candidates with en-US while keeping filter selection ['east'].
    activeLocale = 'en-US';
    h.lifecycle.notifyLocaleChange();
    await expect.poll((): boolean => seenDataLocales.includes('en-US')).toBe(true);
    await expect.poll((): boolean => seenCandidateLocales.includes('en-US')).toBe(true);
    expect(h.getState().filterValues.get('region')).toEqual({
      type: 'dimension',
      dimension: 'region',
      values: ['east'],
    });

    // Inline page triggers zero gateway reads on notifyLocaleChange.
    const callsBeforeInline = (gateway.fetchData as ReturnType<typeof vi.fn>).mock.calls.length;
    await h.lifecycle.run({
      document: validInlineDocument(),
      initialSearch: '',
      emit: (e): number => h.events.push(e),
      pageRevisionId: 'rev-in',
    });
    await expect.poll((): boolean => h.getState().pageState.phase === 'ready').toBe(true);
    activeLocale = 'zh-CN';
    h.lifecycle.notifyLocaleChange();
    expect((gateway.fetchData as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      callsBeforeInline,
    );
    h.lifecycle.dispose();
  });
});

function groupedFilterDocument(): unknown {
  const base = validInlineDocument();
  return {
    ...base,
    filters: [
      {
        id: 'metric',
        type: 'dimension',
        dimension: 'region',
        label: '指标',
        default: ['revenue'],
      },
    ],
    dataSources: {
      sales: {
        fields: {
          amount: {
            type: 'number',
            role: 'measure',
            nullable: false,
            label: '金额',
            queryField: 'amount',
          },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            filterBindings: {
              metric: { target: 'dimension', queryField: 'region' },
            },
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['amount'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      },
    },
    sectionGroups: [
      { id: 'a', label: 'A', sectionIds: ['sec-1'] },
      { id: 'b', label: 'B', sectionIds: ['sec-2'] },
    ],
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'fg-1',
            type: 'filterGroup',
            layout: { span: 6 },
            props: {
              filterId: 'metric',
              options: [
                { label: '收入', value: 'revenue' },
                { label: '订单', value: 'orders' },
              ],
            },
          },
          ...base.sections[0].components,
        ],
      },
      {
        id: 'sec-2',
        components: [{ ...base.sections[0].components[0], id: 'tbl-2' }],
      },
    ],
  };
}
