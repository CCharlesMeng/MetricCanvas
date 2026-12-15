import { withOperationMapRegion } from '@metriccanvas/data-execution';
import { supportedVersions, versionPolicy } from '@metriccanvas/page';
import type { EffectiveQuery, FilterDeclaration, TableComponent } from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import type { DisplayInputs, DisplaySnapshot, RuntimeDataGateway } from '../../runtime/src';
import { compilePresentation } from '../../runtime/src/internal';
import { createHeaderSharedState, type HeaderSharedState } from '../src/header-shared-state';
import { resolveMetricScrollTarget } from '../src/metric-row-action';
import { IocNavigationController } from '../src/surface/ioc-navigation-controller';
import {
  collectPendingInitialFilters,
  computePeriodFactKey,
  localFilterInitializationIssue,
  PageLifecycleController,
  parseAndValidateDocument,
  seedPendingInitialFilters,
} from '../src/surface/page-lifecycle';
import {
  createLifecycleView,
  DATA_LIFECYCLE_KEYS,
  FILTER_LIFECYCLE_KEYS,
  NAV_LIFECYCLE_KEYS,
  patchTouches,
  type SurfaceLifecycleSnapshot,
  type UrlSyncSnapshot,
} from '../src/surface/types';
import { UrlParamSyncController } from '../src/surface/url-param-sync';
import type { AuthRequiredEvent, RuntimeNavigation, RuntimeViewEvent } from '../src/types';
import { pageWatchedURLKeys, samePageURLInputs } from '../src/url-search';

function validInlineDocument() {
  return {
    schemaVersion: supportedVersions().at(-1)!,
    id: 'lifecycle-demo',
    layout: 'dashboard',
    meta: { title: 'Lifecycle Demo' },
    dataSources: {
      sales: {
        fields: {
          amount: { type: 'number', role: 'measure', nullable: false, label: '金额' },
        },
        source: { type: 'inline', rows: [{ amount: 42 }] },
      },
    },
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'tbl-1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: { title: '销售额', columns: [{ field: 'amount', title: '金额' }] },
          },
        ],
      },
    ],
  };
}

function createLifecycleHarness(
  options: {
    onAuthRequired?: (e: AuthRequiredEvent) => void;
    navigation?: RuntimeNavigation;
    withPresentation?: boolean;
    getLocale?: () => string;
    headerSharedState?: HeaderSharedState;
  } = {},
) {
  const events: RuntimeViewEvent[] = [];
  let lifecycleState!: SurfaceLifecycleSnapshot;
  let navState: UrlSyncSnapshot = { navigationMessage: '', targetInputs: new Map() };
  let displaySnapshot: DisplaySnapshot | undefined;
  const closeDetail = vi.fn();
  const resetExports = vi.fn();
  const clearSummaryCapture = vi.fn();
  const scrollToTarget = vi.fn();

  const currentPresentation = () => {
    if (!options.withPresentation || lifecycleState.pageState.phase !== 'ready') return null;
    return compilePresentation(lifecycleState.pageState.page).evaluate({
      filters: lifecycleState.filterValues,
      filterRevision: lifecycleState.filterRevision,
      displaySnapshot: displaySnapshot ?? lifecycleState.sourceSnapshot,
    });
  };

  const urlSync: UrlParamSyncController = new UrlParamSyncController({
    getPageState: () => lifecycleState.pageState,
    getDeclarationPage: () => lifecycle.currentDeclarationPage,
    getDeclarations: () => lifecycleState.declarations,
    getPreparingFilters: () => lifecycleState.preparingFilters,
    getBlockedFilters: () => lifecycleState.blockedFilters,
    getFilterValues: () => lifecycleState.filterValues,
    getPageParams: () => lifecycleState.pageParams,
    getCandidateClock: () => lifecycleState.candidateClock,
    getFilterState: () => lifecycle.currentFilterState,
    getInitialSearch: () => lifecycle.currentAppliedInput?.initialSearch ?? '',
    getNavigation: () => options.navigation,
    getEmit: () => (e) => events.push(e),
    getSnapshot: () => navState,
    setPendingOffice: (office) => iocNav.setPendingOffice(office),
    onChange: (next) => {
      navState = next;
    },
  });

  const iocNav: IocNavigationController = new IocNavigationController({
    getPageState: () => lifecycleState.pageState,
    getInitializing: () => lifecycleState.initializing,
    getDeclarations: () => lifecycleState.declarations,
    getFilterValues: () => lifecycleState.filterValues,
    getFilterEditingReadOnly: () => false,
    getRegionMap: () => undefined,
    getPresentation: currentPresentation,
    getEmit: () => (e) => events.push(e),
    sourceFilterCandidates: () => ({ status: 'empty' }),
    writeDimension: () => {},
    targetResult: (target) => ({ ok: true, href: target.href }),
    navigate: () => {},
    textLink: (link) => ({ label: link.label, href: link.href, onclick: () => {} }),
    setNavigationMessage: (msg) => urlSync.setNavigationMessage(msg),
    onChange: () => {},
  });

  const lifecycle: PageLifecycleController = new PageLifecycleController({
    getDisplaySnapshot: () => displaySnapshot ?? lifecycleState.sourceSnapshot,
    getFilterEditingReadOnly: () => false,
    getAiSummary: () => undefined,
    getHeaderSharedState: () => options.headerSharedState,
    getOnAuthRequired: () => options.onAuthRequired,
    getOnEvent: () => (e) => events.push(e),
    getPresentation: currentPresentation,
    getLocale: options.getLocale,
    urlSync,
    iocNav,
    closeDetail,
    resetExports,
    scrollToTarget,
    cancelBlockedExports: () => {},
    clearSummaryCapture,
    onChange: (next) => {
      lifecycleState = next;
    },
  });
  lifecycleState = lifecycle.snapshot;

  return {
    lifecycle,
    events,
    closeDetail,
    resetExports,
    clearSummaryCapture,
    scrollToTarget,
    getState: () => lifecycleState,
    getPresentation: currentPresentation,
    setDisplaySnapshot: (next: DisplaySnapshot | undefined) => {
      displaySnapshot = next;
    },
  };
}

describe('surface/page-lifecycle', () => {
  it('validates documents and surfaces configuration/bootstrap/schema issues', () => {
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

  it('enforces localFilterInitializationIssue in strict mode and drops invalid values in lenient mode', () => {
    const options = new Map<string, readonly string[]>([['region', ['CN', 'US']]]);
    const lenientValues = new Map([
      ['region', { type: 'dimension' as const, dimension: 'region', values: ['INVALID'] }],
    ]);
    expect(localFilterInitializationIssue(options, lenientValues, undefined, false)).toBeUndefined();
    expect(lenientValues.has('region')).toBe(false);

    const strictValues = new Map([
      ['region', { type: 'dimension' as const, dimension: 'region', values: ['INVALID'] }],
    ]);
    const issue = localFilterInitializationIssue(options, strictValues, undefined, true);
    expect(issue).toMatchObject({ type: 'DATA_CONTEXT_ERROR', path: '/filters/region' });
  });

  it('computes period-fact keys and seeds pending initial time filters once', () => {
    expect(computePeriodFactKey(undefined)).toBe(computePeriodFactKey({ permissionRevision: '1' } as DisplaySnapshot));
    expect(
      computePeriodFactKey({ permissionRevision: '1', timeZone: 'Asia/Shanghai' } as DisplaySnapshot),
    ).not.toBe(
      computePeriodFactKey({ permissionRevision: '1', timeZone: 'UTC' } as DisplaySnapshot),
    );

    const declarations = [
      { id: 'tp', type: 'timePoint', granularity: 'month', label: '月', availability: { initial: 'latest' } },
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

  it('runs a full inline page lifecycle to ready and transitions to auth-required on auth failure', async () => {
    const authEvents: AuthRequiredEvent[] = [];
    const h = createLifecycleHarness({ onAuthRequired: (event) => authEvents.push(event) });

    await h.lifecycle.run(
      validInlineDocument(),
      undefined,
      '',
      undefined,
      (e) => h.events.push(e),
      'rev-1',
      undefined,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(h.getState().pageState.phase).toBe('ready');
    expect(h.getState().initializing).toBe(false);
    expect(h.events.some((event) => event.type === 'ready' && event.pageId === 'lifecycle-demo')).toBe(true);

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

  it('subscribes to displayInputs and clears snapshot on invalid permissionRevision', () => {
    const h = createLifecycleHarness();
    let listener: ((snapshot: DisplaySnapshot) => void) | undefined;
    const unsubscribe = vi.fn();
    const source: DisplayInputs = {
      getSnapshot: () => ({ permissionRevision: 'p1', timeZone: 'UTC', permissions: {}, values: {} }),
      subscribe: (fn) => {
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

  it('isolates data/table patches from pageState and filter slices in createLifecycleView', () => {
    const h = createLifecycleHarness();
    let pageState = h.lifecycle.snapshot.pageState;
    let initializing = h.lifecycle.snapshot.initializing;
    let sourceSnapshot = h.lifecycle.snapshot.sourceSnapshot;
    let dataSlice = h.lifecycle.snapshot;
    let filterSlice = h.lifecycle.snapshot;
    let navSlice = h.lifecycle.snapshot;
    const view = createLifecycleView({
      getPageState: () => pageState,
      getInitializing: () => initializing,
      getSourceSnapshot: () => sourceSnapshot,
      getDataSlice: () => dataSlice,
      getFilterSlice: () => filterSlice,
      getNavSlice: () => navSlice,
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

  it('drops invalid lenient local filterGroup URL params before preparation and updates activePageSections on selectedGroup change', async () => {
    const h = createLifecycleHarness();
    const base = validInlineDocument();
    const groupedDoc = {
      ...base,
      filters: [
        { id: 'metric', type: 'dimension', dimension: 'region', label: '指标', default: ['revenue'] },
      ],
      dataSources: {
        sales: {
          fields: {
            amount: { type: 'number', role: 'measure', nullable: false, label: '金额', queryField: 'amount' },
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
            ...base.sections[0]!.components,
          ],
        },
        {
          id: 'sec-2',
          components: [{ ...base.sections[0]!.components[0]!, id: 'tbl-2' }],
        },
      ],
    };

    const gateway = {
      fetchData: async () => ({ status: 'ready' as const, rows: [{ amount: 42 }] }),
    };
    await h.lifecycle.run(groupedDoc, gateway, '?metric=unknown', undefined, (e) => h.events.push(e), 'rev-fg', undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));

    const state = h.getState();
    expect(state.pageState.phase).toBe('ready');
    expect(h.events.some((event) => event.type === 'invalid')).toBe(false);
    expect(state.filterValues.get('metric')).toEqual({
      type: 'dimension',
      dimension: 'region',
      values: ['revenue'],
    });

    if (state.pageState.phase !== 'ready') return;
    const readyPage = state.pageState.page;
    expect(h.lifecycle.activePageSections(readyPage, readyPage.sections, null, h.getState().selectedGroup).map((s) => s.id)).toEqual(['sec-1']);

    h.lifecycle.selectGroup('b');
    expect(h.getState().selectedGroup).toBe('b');
    expect(h.lifecycle.activePageSections(readyPage, readyPage.sections, null, h.getState().selectedGroup).map((s) => s.id)).toEqual(['sec-2']);
  });

  it('applies local filterTable from metricCard idempotently without navigating or mutating URL', async () => {
    const navigate = vi.fn();
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({
      withPresentation: true,
      navigation: { navigate, replaceSearch },
    });
    const doc = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'metric-filter-local',
      layout: 'dashboard',
      meta: { title: 'Local Metric Filter' },
      dataSources: {
        summary: {
          fields: {
            bizCount: { type: 'number', role: 'measure', label: '商务次数' },
            contractCount: { type: 'number', role: 'measure', label: '合同次数' },
          },
          source: { type: 'inline', rows: [{ bizCount: 2, contractCount: 1 }] },
        },
        detail: {
          fields: {
            id: { type: 'string', role: 'dimension', label: '编号' },
            area: { type: 'string', role: 'dimension', label: '区域' },
            bizType: { type: 'string', role: 'dimension', label: '类型' },
          },
          source: {
            type: 'inline',
            rows: [
              { id: 'r1', area: '东区', bizType: '商务' },
              { id: 'r2', area: '东区', bizType: '合同' },
              { id: 'r3', area: '西区', bizType: '商务' },
              { id: 'r4', area: '东区', bizType: '交付' },
            ],
          },
        },
      },
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'kpi-1',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: {
                rows: [
                  {
                    label: '商务',
                    valueField: 'bizCount',
                    action: {
                      on: 'click',
                      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['商务'] },
                    },
                  },
                ],
                secondaryRows: [
                  {
                    label: '合同',
                    valueField: 'contractCount',
                    action: {
                      on: 'click',
                      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['合同'] },
                    },
                  },
                ],
              },
            },
            {
              id: 'tbl-1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'detail' },
              props: {
                pagination: { mode: 'local', pageSize: 1 },
                columns: [
                  { field: 'id', title: '编号' },
                  { field: 'area', title: '区域', filterable: { mode: 'select' } },
                  {
                    field: 'bizType',
                    title: '类型',
                    enumValues: [
                      { value: '商务', label: '商务' },
                      { value: '合同', label: '合同' },
                      { value: '交付', label: '交付' },
                    ],
                    filterable: { mode: 'select', showSelectAll: true, allBehavior: 'unrestricted' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    await h.lifecycle.run(doc, undefined, '', { navigate, replaceSearch }, (e) => h.events.push(e), 'rev-local', undefined);
    await expect.poll(() => h.getState().pageState.phase === 'ready' && !h.getState().initializing).toBe(true);
    const state = h.getState();
    if (state.pageState.phase !== 'ready') return;
    const table = state.pageState.page.sections[0]!.components[1] as TableComponent;
    const controller = h.lifecycle.currentTableController!;
    const rawRows = state.snapshots.get('detail');
    expect(rawRows?.status).toBe('ready');
    if (rawRows?.status !== 'ready') return;

    controller.header(table, 'area', { mode: 'select', values: ['东区'] });
    controller.header(table, 'bizType', { mode: 'select', values: ['商务', '合同', '交付'], all: true });
    controller.page(table, 1);
    expect(h.getState().tableViews['tbl-1']?.pageIndex).toBe(1);

    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['商务'] },
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.events.some((event) => event.type === 'navigate' || event.type === 'tab-change')).toBe(false);
    expect(h.getState().tableViews['tbl-1']).toMatchObject({
      pageIndex: 0,
      headerFilters: {
        area: { mode: 'select', values: ['东区'] },
        bizType: { mode: 'select', values: ['商务'] },
      },
    });
    expect(h.getState().appliedTableHeaderFilters['tbl-1']?.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    expect(controller.present(table, rawRows.rows, true).rows.map((row) => row.id)).toEqual(['r1']);

    // Idempotent repeated click keeps selection active instead of toggling off.
    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['tbl-1']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    expect(controller.present(table, rawRows.rows, true).rows.map((row) => row.id)).toEqual(['r1']);

    // Clicking another metric row replaces bizType selection.
    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      filterTable: { componentId: 'tbl-1', field: 'bizType', values: ['合同'] },
    });
    expect(h.getState().tableViews['tbl-1']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['合同'],
    });
    expect(controller.present(table, rawRows.rows, true).rows.map((row) => row.id)).toEqual(['r2']);
    h.lifecycle.dispose();
  });

  it('switches tab before filtering remote query table and filters pagedUnion table from metricCard', async () => {
    const navigate = vi.fn();
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({
      withPresentation: true,
      navigation: { navigate, replaceSearch },
    });
    const doc = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'metric-filter-remote',
      layout: 'dashboard',
      meta: { title: 'Remote Metric Filter' },
      dataSources: {
        summary: {
          fields: { count: { type: 'number', role: 'measure', label: '数量' } },
          source: { type: 'inline', rows: [{ count: 10 }] },
        },
        orders: {
          fields: {
            id: { type: 'string', role: 'dimension', queryField: 'id' },
            bizType: { type: 'string', role: 'dimension', queryField: 'biz_type' },
            total: { type: 'number', role: 'measure', queryField: 'total' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['id', 'biz_type'],
                    output_metrics: ['total'],
                    filter: { dims: [], metrics: [] },
                    order: { offset: 0, limit: 10 },
                  },
                ],
              },
            },
          },
        },
        'biz-part': {
          fields: {
            approver: { type: 'string', role: 'dimension', nullable: false, queryField: 'approver' },
            total: { type: 'number', role: 'measure', queryField: 'biz_total' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['approver'],
                    output_metrics: ['biz_total'],
                  },
                ],
              },
            },
          },
        },
        'contract-part': {
          fields: {
            approver: { type: 'string', role: 'dimension', nullable: false, queryField: 'approver' },
            total: { type: 'number', role: 'measure', queryField: 'contract_total' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['approver'],
                    output_metrics: ['contract_total'],
                  },
                ],
              },
            },
          },
        },
        merged: {
          fields: {
            rowId: { type: 'string', role: 'dimension', nullable: false },
            sourceId: { type: 'string', role: 'dimension', nullable: false },
            approver: { type: 'string', role: 'dimension' },
            bizType: { type: 'string', role: 'dimension' },
            total: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'pagedUnion',
            rowKey: 'rowId',
            sourceField: 'sourceId',
            members: {
              commercial: {
                source: 'biz-part',
                rowKey: 'approver',
                projection: {
                  approver: { field: 'approver' },
                  bizType: { value: '商务' },
                  total: { field: 'total' },
                },
              },
              contract: {
                source: 'contract-part',
                rowKey: 'approver',
                projection: {
                  approver: { field: 'approver' },
                  bizType: { value: '合同' },
                  total: { field: 'total' },
                },
              },
            },
            ordering: {
              default: [{ field: 'total', direction: 'desc' }],
              sortableFields: ['total'],
              nulls: 'last',
            },
            pagination: { pageSize: 20 },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'kpi-remote',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: {
                rows: [
                  {
                    label: '商务明细',
                    valueField: 'count',
                    action: {
                      on: 'click',
                      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
                      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['商务'] },
                    },
                  },
                ],
              },
            },
            {
              id: 'detail-tabs',
              type: 'tabContainer',
              layout: { span: 12 },
              props: {
                defaultTab: 'overview',
                initialTabUrlParam: 'tab',
                tabs: [
                  {
                    id: 'overview',
                    label: '总览',
                    components: [
                      {
                        id: 'union-table',
                        type: 'table',
                        layout: { span: 12 },
                        data: { main: 'merged' },
                        props: {
                          rowKey: 'rowId',
                          pagination: { mode: 'query' },
                          columns: [
                            { field: 'approver', title: '审批人' },
                            {
                              field: 'bizType',
                              title: '类型',
                              enumValues: [
                                { value: '商务', label: '商务' },
                                { value: '合同', label: '合同' },
                              ],
                              filterable: { mode: 'select' },
                            },
                            { field: 'total', title: '次数' },
                          ],
                        },
                      },
                    ],
                  },
                  {
                    id: 'detail',
                    label: '订单明细',
                    components: [
                      {
                        id: 'detail-table',
                        type: 'table',
                        layout: { span: 12 },
                        data: { main: 'orders' },
                        props: {
                          pagination: { mode: 'query' },
                          columns: [
                            { field: 'id', title: '订单号' },
                            {
                              field: 'bizType',
                              title: '类型',
                              enumValues: [
                                { value: '商务', label: '商务' },
                                { value: '合同', label: '合同' },
                              ],
                              filterable: { mode: 'select' },
                            },
                            { field: 'total', title: '金额' },
                          ],
                        },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const queries: Array<{ id: string; query: EffectiveQuery }> = [];
    const gateway = {
      async fetchData(query: EffectiveQuery) {
        const rawMetrics = query.body?.dsl_list[0]?.output_metrics;
        const metrics = Array.isArray(rawMetrics) ? rawMetrics : [];
        let id: 'orders' | 'biz-part' | 'contract-part';
        if (metrics.includes('total')) {
          id = 'orders';
        } else if (metrics.includes('biz_total')) {
          id = 'biz-part';
        } else {
          id = 'contract-part';
        }
        queries.push({ id, query });
        if (id === 'orders') {
          return {
            rows: [{ id: 'o1', bizType: '商务', total: 100 }],
            totalCount: 1,
          };
        }
        if (id === 'biz-part') {
          return { rows: [{ approver: '张三', total: 12 }], totalCount: 1 };
        }
        return { rows: [{ approver: '李四', total: 8 }], totalCount: 1 };
      },
    };

    await h.lifecycle.run(doc, gateway, '', { navigate, replaceSearch }, (e) => h.events.push(e), 'rev-remote', undefined);
    expect(h.getState().pageState.phase, JSON.stringify(h.getState().pageState)).toBe('ready');
    await expect.poll(() => !h.getState().initializing).toBe(true);
    await expect.poll(() => h.getState().snapshots.get('merged')?.status === 'ready').toBe(true);

    // 1. Pure filterTable on pagedUnion table keeps only commercial member without URL change.
    const beforeUnionQueries = queries.length;
    h.lifecycle.runMetricRowAction('kpi-remote', {
      on: 'click',
      filterTable: { componentId: 'union-table', field: 'bizType', values: ['商务'] },
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.getState().tableViews['union-table']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    await expect.poll(() => queries.length > beforeUnionQueries && h.getState().snapshots.get('merged')?.status === 'ready').toBe(true);
    const mergedSnap = h.getState().snapshots.get('merged');
    expect(mergedSnap?.status === 'ready' && mergedSnap.rows.map((r) => r.bizType)).toEqual(['商务']);

    // 2. Combined selectTab + filterTable activates detail tab and queries orders with bizType=['商务'].
    h.lifecycle.runMetricRowAction('kpi-remote', {
      on: 'click',
      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tabSelections['detail-tabs']).toBe('detail');
    expect(navigate).not.toHaveBeenCalled();
    expect(h.getState().tableViews['detail-table']).toMatchObject({
      pageIndex: 0,
      headerFilters: { bizType: { mode: 'select', values: ['商务'] } },
    });
    await expect.poll(() =>
      queries.some(
        (entry) =>
          entry.id === 'orders' &&
          entry.query.tableFilters?.some(
            (rule) =>
              rule.target === 'dimension' &&
              rule.queryField === 'biz_type' &&
              JSON.stringify(rule.values) === JSON.stringify(['商务']),
          ),
      ),
    ).toBe(true);

    const afterCombinedCount = queries.filter((entry) => entry.id === 'orders').length;
    // Repeated click on same metric value stays idempotent without issuing an extra query.
    h.lifecycle.runMetricRowAction('kpi-remote', {
      on: 'click',
      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['detail-table']?.headerFilters.bizType).toEqual({
      mode: 'select',
      values: ['商务'],
    });
    expect(queries.filter((entry) => entry.id === 'orders').length).toBe(afterCombinedCount);
    h.lifecycle.dispose();
  });

  it('blocks metricCard filterTable when source card or target table is disabled or target column is hidden', async () => {
    const h = createLifecycleHarness({ withPresentation: true });
    const doc = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'metric-filter-gated',
      layout: 'dashboard',
      meta: { title: 'Gated Metric Filter' },
      filters: [
        { id: 'mode', type: 'dimension', dimension: 'mode', label: '模式', default: ['a'] },
      ],
      dataSources: {
        summary: {
          fields: { count: { type: 'number', role: 'measure', label: '次数' } },
          source: { type: 'inline', rows: [{ count: 3 }] },
        },
        detail: {
          fields: {
            bizType: { type: 'string', role: 'dimension', label: '类型' },
            channel: { type: 'string', role: 'dimension', label: '渠道' },
          },
          source: { type: 'inline', rows: [{ bizType: '商务', channel: '线上' }] },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'kpi-enabled',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: { rows: [{ label: '有效', valueField: 'count' }] },
            },
            {
              id: 'kpi-disabled',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              visibleWhen: { filter: 'mode', part: 'values', op: 'containsAny', values: ['b'] },
              props: { rows: [{ label: '禁用', valueField: 'count' }] },
            },
            {
              id: 'tbl-enabled',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'detail' },
              props: {
                columns: [
                  { field: 'bizType', title: '类型', filterable: { mode: 'select' } },
                  {
                    field: 'channel',
                    title: '渠道',
                    visibleWhen: { filter: 'mode', part: 'values', op: 'containsAny', values: ['b'] },
                    filterable: { mode: 'select' },
                  },
                ],
              },
            },
            {
              id: 'tbl-disabled',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'detail' },
              visibleWhen: { filter: 'mode', part: 'values', op: 'containsAny', values: ['b'] },
              props: {
                columns: [{ field: 'bizType', title: '类型', filterable: { mode: 'select' } }],
              },
            },
          ],
        },
      ],
    };

    // Before page is ready, runMetricRowAction is a safe no-op.
    h.lifecycle.runMetricRowAction('kpi-enabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-enabled', field: 'bizType', values: ['商务'] },
    });

    await h.lifecycle.run(doc, undefined, '', undefined, (e) => h.events.push(e), 'rev-gate', undefined);
    expect(h.getState().pageState.phase, JSON.stringify(h.getState().pageState)).toBe('ready');
    await expect.poll(() => !h.getState().initializing).toBe(true);

    // Disabled source metric card cannot trigger filterTable.
    h.lifecycle.runMetricRowAction('kpi-disabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-enabled', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['tbl-enabled']?.headerFilters).toEqual({});

    // Disabled target table cannot be filtered.
    h.lifecycle.runMetricRowAction('kpi-enabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-disabled', field: 'bizType', values: ['商务'] },
    });
    expect(h.getState().tableViews['tbl-disabled']?.headerFilters).toEqual({});

    // Conditionally hidden column cannot be filtered.
    h.lifecycle.runMetricRowAction('kpi-enabled', {
      on: 'click',
      filterTable: { componentId: 'tbl-enabled', field: 'channel', values: ['线上'] },
    });
    expect(h.getState().tableViews['tbl-enabled']?.headerFilters).toEqual({});

    h.lifecycle.dispose();
  });

  it('emits filter-change when filterRevision advances without value changes', async () => {
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({ navigation: { replaceSearch } });
    const doc = {
      ...validInlineDocument(),
      filters: [{ id: 'region', type: 'dimension', dimension: 'office', label: '区域', default: ['A'] }],
    };

    await h.lifecycle.run(doc, undefined, 'region=A', { replaceSearch }, (e) => h.events.push(e), 'rev-sync', undefined);
    await expect.poll(() => h.getState().pageState.phase === 'ready' && !h.getState().initializing).toBe(true);

    const filterState = h.lifecycle.currentFilterState!;
    filterState.preparing('region', true);
    const replaceCalls = replaceSearch.mock.calls.length;
    const closeCalls = h.closeDetail.mock.calls.length;
    filterState.completePreparation(new Map([['region', { type: 'dimension', dimension: 'office', values: ['A'] }]]));

    expect(h.getState().filterRevision).toBe(1);
    expect(h.events.filter((e) => e.type === 'filter-change').at(-1)).toEqual({
      type: 'filter-change',
      search: 'region=A',
      filterRevision: 1,
    });
    expect(replaceSearch).toHaveBeenCalledTimes(replaceCalls);
    expect(h.closeDetail).toHaveBeenCalledTimes(closeCalls);
    h.lifecycle.dispose();
  });

  it('aborts cleanly when dispose() interrupts run() at any microtask boundary', async () => {
    for (const ticks of [0, 1, 2]) {
      const h = createLifecycleHarness();
      const pendingRun = h.lifecycle.run(
        validInlineDocument(),
        undefined,
        '',
        undefined,
        (e) => h.events.push(e),
        `rev-${ticks}`,
        undefined,
      );
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      h.lifecycle.dispose();
      await pendingRun;
      expect(h.lifecycle.currentFilterState).toBeNull();
      expect(h.lifecycle.currentStream).toBeNull();
      expect(h.lifecycle.currentTableController).toBeUndefined();
      expect(h.events.some((event) => event.type === 'ready' || event.type === 'invalid')).toBe(false);
    }
  });

  it('dispatches metricCard scrollTo action without URL mutation and prioritizes component on ambiguous IDs', async () => {
    const navigate = vi.fn();
    const replaceSearch = vi.fn();
    const h = createLifecycleHarness({ navigation: { navigate, replaceSearch } });
    const doc = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'metric-scroll-runtime',
      layout: 'dashboard',
      meta: { title: 'Metric Scroll Runtime' },
      dataSources: {
        kpi: {
          fields: { count: { type: 'number', role: 'measure' } },
          source: { type: 'inline', rows: [{ count: 5 }] },
        },
        details: {
          fields: { name: { type: 'string', role: 'dimension' } },
          source: { type: 'inline', rows: [{ name: '项目甲' }] },
        },
      },
      sections: [
        {
          id: 'top-section',
          components: [
            {
              id: 'kpi-1',
              type: 'metricCard',
              layout: { span: 12 },
              data: { main: 'kpi' },
              props: {
                rows: [{ label: '超期数', valueField: 'count', action: { on: 'click', scrollTo: 'shared-id' } }],
              },
            },
          ],
        },
        {
          id: 'shared-id',
          components: [
            {
              id: 'shared-id',
              type: 'tabContainer',
              layout: { span: 12 },
              props: {
                defaultTab: 'overview',
                tabs: [
                  {
                    id: 'overview',
                    label: '概览',
                    component: {
                      id: 'overview-text',
                      type: 'text',
                      layout: { span: 12 },
                      props: { body: '说明' },
                    },
                  },
                  {
                    id: 'list',
                    label: '明细',
                    component: {
                      id: 'nested-table',
                      type: 'table',
                      layout: { span: 12 },
                      data: { main: 'details' },
                      props: { columns: [{ field: 'name', title: '名称' }] },
                    },
                  },
                ],
              },
            },
          ],
        },
        {
          id: 'footer-section',
          components: [
            {
              id: 'footer-note',
              type: 'text',
              layout: { span: 12 },
              props: { body: '底部' },
            },
          ],
        },
      ],
    };

    await h.lifecycle.run(doc, undefined, '', { navigate, replaceSearch }, (e) => h.events.push(e), 'rev-scroll', undefined);
    await expect.poll(() => h.getState().pageState.phase === 'ready' && !h.getState().initializing).toBe(true);
    const pageState = h.getState().pageState;
    expect(pageState.phase).toBe('ready');
    if (pageState.phase !== 'ready') return;

    // 1. Ambiguous ID resolves to component first and marks ambiguous=true (no runtime error).
    expect(resolveMetricScrollTarget(pageState.page, 'shared-id')).toEqual({
      kind: 'component',
      sectionId: 'shared-id',
      hostComponentId: 'shared-id',
      componentId: 'shared-id',
      ambiguous: true,
    });
    // 2. Nested component inside tabContainer resolves to its host component and tabTarget in the section.
    expect(resolveMetricScrollTarget(pageState.page, 'nested-table')).toEqual({
      kind: 'component',
      sectionId: 'shared-id',
      hostComponentId: 'shared-id',
      componentId: 'nested-table',
      tabTarget: { componentId: 'shared-id', tabId: 'list' },
      ambiguous: false,
    });
    // 3. Section-only ID resolves to section.
    expect(resolveMetricScrollTarget(pageState.page, 'footer-section')).toEqual({
      kind: 'section',
      sectionId: 'footer-section',
      ambiguous: false,
    });

    // 4. Pure scrollTo triggers scrollToTarget without navigation or URL rewrite.
    h.lifecycle.runMetricRowAction('kpi-1', { on: 'click', scrollTo: 'footer-section' });
    expect(h.scrollToTarget).toHaveBeenLastCalledWith(pageState.page, 'footer-section', 'kpi-1');
    expect(navigate).not.toHaveBeenCalled();
    expect(replaceSearch).not.toHaveBeenCalled();

    // 5. Combined selectTab + scrollTo switches tab and scrolls to target.
    h.lifecycle.runMetricRowAction('kpi-1', {
      on: 'click',
      selectTab: { componentId: 'shared-id', tabId: 'list' },
      scrollTo: 'nested-table',
    });
    expect(h.getState().tabSelections['shared-id']).toBe('list');
    expect(h.scrollToTarget).toHaveBeenLastCalledWith(pageState.page, 'nested-table', 'kpi-1');
    h.lifecycle.dispose();
  });

  it('skips redundant replaceSearch and user-edit side effects when finalization completes an existing URL period, and resets filter gates on cross-page switch', async () => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const finalizationDoc = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'finalization-no-loop',
      layout: 'dashboard',
      meta: { title: 'Finalization Page' },
      filters: [
        {
          id: 'mtime',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          label: '统计期间',
          required: true,
          default: { mode: 'month', finalizationName: '行权规范' },
        },
      ],
      dataSources: {
        sales: {
          fields: { amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['金额'],
                    filter: { time: { period: 'month', is_aggregate: false }, dims: [], metrics: [] },
                  },
                ],
              },
              filterBindings: { mtime: { target: 'time' } },
            },
          },
        },
      },
      sections: [
        {
          id: 'sec-1',
          components: [
            {
              id: 'tbl-1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: { title: '销售额', columns: [{ field: 'amount', title: '金额' }] },
            },
          ],
        },
      ],
    };
    const gateway = {
      finalizationSource: {
        nameField: '名称',
        dateField: '截止日期',
        body: {
          dsl_list: [{ output_dims: ['名称', '截止日期'], output_metrics: [], filter: { dims: [], metrics: [] } }] as [
            { output_dims: string[]; output_metrics: string[]; filter: { dims: never[]; metrics: never[] } },
          ],
        },
      },
      async fetchData(query: EffectiveQuery) {
        const dims = query.body.dsl_list[0]?.output_dims;
        if (Array.isArray(dims) && dims.includes('名称')) {
          return { rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 };
        }
        return { rows: [{ amount: 99 }], totalCount: 1 };
      },
    };

    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    h.lifecycle.applySessionInput(
      {
        document: finalizationDoc,
        dataGateway: gateway,
        initialSearch: '?mtime=month:2026-10',
        pageRevisionId: 'rev-fin',
        execution: undefined,
      },
      navigation,
      emit,
    );
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'finalization-no-loop')).toBe(true);

    // Finalization restored the exact same period already in the URL: no replaceSearch loop, no detail close, filter-change still syncs revision.
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.closeDetail).toHaveBeenCalledTimes(1); // Only initial resetForNewSession, never triggered again by completePreparation.
    expect(h.events.filter((e) => e.type === 'filter-change').at(-1)).toMatchObject({
      filterRevision: 1,
    });

    // Cross-page switch immediately clears stale blocked/preparing filter gates from the previous page.
    h.lifecycle.currentFilterState!.preparing('mtime', true);
    expect(h.getState().blockedFilters).toContain('mtime');
    h.lifecycle.applySessionInput(
      {
        document: validInlineDocument(),
        dataGateway: undefined,
        initialSearch: '',
        pageRevisionId: 'rev-inline',
        execution: undefined,
      },
      navigation,
      emit,
    );
    expect(h.getState().blockedFilters).toEqual([]);
    expect(h.getState().preparingFilters).toEqual([]);
    expect(h.getState().confirmationFilters).toEqual([]);
    await expect.poll(() => h.getState().pageState.phase === 'ready' && !h.getState().initializing).toBe(true);
    h.lifecycle.dispose();
  });

  it('forwards active locale through dataGateway and refetches query pages on hot-switch without disturbing inline pages or filters', async () => {
    let activeLocale = 'zh-CN';
    const seenDataLocales: Array<string | undefined> = [];
    const seenCandidateLocales: Array<string | undefined> = [];
    const seenMetricLocales: Array<string | undefined> = [];
    const gateway: RuntimeDataGateway = {
      fetchData: vi.fn(async (_query, diagnostics) => {
        seenDataLocales.push(diagnostics?.locale);
        return { rows: [{ amount: activeLocale === 'en-US' ? 200 : 100 }], totalCount: 1 };
      }),
      fetchDimensionValues: vi.fn<NonNullable<RuntimeDataGateway['fetchDimensionValues']>>(async (_dimension, opts) => {
        seenCandidateLocales.push(opts?.locale);
        return { kind: 'values', candidates: [{ value: 'east', label: opts?.locale === 'en-US' ? 'East' : '华东' }] };
      }),
      fetchMetricDefinitions: vi.fn<NonNullable<RuntimeDataGateway['fetchMetricDefinitions']>>(async (codes, opts) => {
        seenMetricLocales.push(opts?.locale);
        return codes.map((code) => ({
          code,
          name: opts?.locale === 'en-US' ? 'Revenue' : '收入',
          definition: 'def',
          formula: 'f',
          manager: 'owner',
          latestUpdateTime: null,
          url: null,
        }));
      }),
    };

    const h = createLifecycleHarness({ getLocale: () => activeLocale });
    const queryDoc = {
      ...validInlineDocument(),
      id: 'locale-query-page',
      filters: [{ id: 'region', type: 'dimension', dimension: 'region', label: '区域', default: ['east'] }],
      dataSources: {
        sales: {
          fields: { amount: { type: 'number', role: 'measure', nullable: false, label: '金额', queryField: 'amount' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: { region: { target: 'dimension', queryField: 'region' } },
              body: {
                dsl_list: [
                  { output_dims: [], output_metrics: ['amount'], filter: { dims: [], metrics: [] }, order: {} },
                ],
              },
            },
          },
        },
      },
    };

    await h.lifecycle.run(queryDoc, gateway, '', undefined, (e) => h.events.push(e), 'rev-loc', undefined);
    await expect.poll(() => seenDataLocales.length >= 1).toBe(true);
    expect(seenDataLocales).toContain('zh-CN');
    expect(seenCandidateLocales).toContain('zh-CN');

    // Metric definitions port also automatically inherits activeLocale.
    await h.getState().fetchMetricDefinitions?.(['M1']);
    expect(seenMetricLocales).toEqual(['zh-CN']);

    // Hot-switch to en-US: refetches query & candidates with en-US while keeping filter selection ['east'].
    activeLocale = 'en-US';
    h.lifecycle.notifyLocaleChange();
    await expect.poll(() => seenDataLocales.includes('en-US')).toBe(true);
    await expect.poll(() => seenCandidateLocales.includes('en-US')).toBe(true);
    expect(h.getState().filterValues.get('region')).toEqual({ type: 'dimension', dimension: 'region', values: ['east'] });

    // Inline page triggers zero gateway reads on notifyLocaleChange.
    const callsBeforeInline = (gateway.fetchData as ReturnType<typeof vi.fn>).mock.calls.length;
    await h.lifecycle.run(validInlineDocument(), undefined, '', undefined, (e) => h.events.push(e), 'rev-in', undefined);
    await expect.poll(() => h.getState().pageState.phase === 'ready').toBe(true);
    activeLocale = 'zh-CN';
    h.lifecycle.notifyLocaleChange();
    expect((gateway.fetchData as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeInline);
    h.lifecycle.dispose();
  });

  it('does not write replaceSearch when async finalization defaults resolve on an empty URL, and still emits filter-change', async () => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const docWithFilterGroup = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'finalization-empty-url',
      layout: 'dashboard',
      meta: { title: 'Finalization Empty URL' },
      filters: [
        {
          id: 'mtime',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          label: '统计期间',
          required: true,
          default: { mode: 'month', finalizationName: '行权规范' },
        },
        {
          id: 'site',
          type: 'dimension',
          dimension: 'site',
          label: '站点',
          default: ['国内'],
        },
      ],
      dataSources: {
        sales: {
          fields: { amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['金额'],
                    filter: { time: { period: 'month', is_aggregate: false }, dims: [], metrics: [] },
                  },
                ],
              },
              filterBindings: {
                mtime: { target: 'time' },
                site: { target: 'dimension', queryField: '站点' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'sec-1',
          components: [
            {
              id: 'fg-1',
              type: 'filterGroup',
              layout: { span: 12 },
              props: { filterId: 'site', options: [{ label: '国内', value: '国内' }, { label: '海外', value: '海外' }] },
            },
            {
              id: 'tbl-1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: { title: '销售额', columns: [{ field: 'amount', title: '金额' }] },
            },
          ],
        },
      ],
    };
    const gateway = {
      finalizationSource: {
        nameField: '名称',
        dateField: '截止日期',
        body: {
          dsl_list: [{ output_dims: ['名称', '截止日期'], output_metrics: [], filter: { dims: [], metrics: [] } }] as [
            { output_dims: string[]; output_metrics: string[]; filter: { dims: never[]; metrics: never[] } },
          ],
        },
      },
      async fetchData(query: EffectiveQuery) {
        const dims = query.body.dsl_list[0]?.output_dims;
        if (Array.isArray(dims) && dims.includes('名称')) {
          return { rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 };
        }
        return { rows: [{ amount: 99 }], totalCount: 1 };
      },
    };

    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    h.lifecycle.applySessionInput(
      {
        document: docWithFilterGroup,
        dataGateway: gateway,
        initialSearch: '',
        pageRevisionId: 'rev-empty-fin',
        execution: undefined,
      },
      navigation,
      emit,
    );
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'finalization-empty-url')).toBe(true);

    // Default finalization initialization must not write replaceSearch or dump untouched filterGroup defaults into URL.
    expect(replaceSearch).not.toHaveBeenCalled();
    const lastFilterEvent = h.events.filter((e) => e.type === 'filter-change').at(-1);
    expect(lastFilterEvent).toMatchObject({ filterRevision: 1 });
    expect(lastFilterEvent?.type === 'filter-change' && lastFilterEvent.search).toContain('mtime=month%3A2026-11');
    expect(lastFilterEvent?.type === 'filter-change' && lastFilterEvent.search).not.toContain('site=');

    // External host param arriving afterwards must not restart the session.
    const activeSession = h.lifecycle.currentSession;
    h.lifecycle.applySessionInput(
      {
        document: structuredClone(docWithFilterGroup),
        dataGateway: gateway,
        initialSearch: '?assistantOpen=1',
        pageRevisionId: 'rev-empty-fin',
        execution: undefined,
      },
      { replaceSearch: vi.fn() },
      emit,
    );
    expect(h.lifecycle.currentSession).toBe(activeSession);
    h.lifecycle.dispose();
    expect(h.lifecycle.currentDeclarationPage).toBeUndefined();
  });

  it('NAV-URL-07 shares user-selected IOC header filters across pages with zero replaceSearch, respects URL guardrails, and cleans up on auth/gateway/destroy', async () => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const gateway1 = {
      async fetchData() {
        return { rows: [{ amount: 10 }], totalCount: 1 };
      },
    };
    const gateway2 = {
      async fetchData() {
        return { rows: [{ amount: 20 }], totalCount: 1 };
      },
    };
    const makeDoc = (
      id: string,
      opts: { standardControls?: boolean; periodId?: string; keyId?: string; custId: string; custOptions: string[] },
    ) => ({
      schemaVersion: '6.148',
      id,
      layout: 'dashboard',
      meta: { title: id },
      filters: [
        ...(opts.standardControls
          ? []
          : [
              {
                id: opts.periodId ?? 'period',
                type: 'timeRange',
                display: 'period',
                precision: 'date',
                label: '统计期间',
                required: true,
                default: { mode: 'month' },
              },
              { id: opts.keyId ?? 'key-office', type: 'boolean', label: '重点国代', default: false },
            ]),
        {
          id: opts.custId,
          type: 'dimension',
          dimension: 'customerCategory',
          label: '客户分类',
          options: opts.custOptions.map((v) => ({ value: v, label: v })),
        },
      ],
      dataSources: {
        sales: {
          fields: { amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['金额'],
                    filter: { time: { period: 'month', is_aggregate: false }, dims: [], metrics: [] },
                  },
                ],
              },
              filterBindings: {
                [opts.standardControls ? 'mtime' : (opts.periodId ?? 'period')]: { target: 'time' },
                [opts.custId]: { target: 'dimension', queryField: '客户类型' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: id },
                components: opts.standardControls
                  ? [
                      { id: 'c-key', type: 'keyOfficeFilter' },
                      { id: 'c-period', type: 'periodFilter', props: { precision: 'month' } },
                      { id: 'c-cust', type: 'filterControl', props: { filterId: opts.custId } },
                    ]
                  : [
                      { id: 'c-key', type: 'filterControl', props: { filterId: opts.keyId ?? 'key-office' } },
                      { id: 'c-period', type: 'filterControl', props: { filterId: opts.periodId ?? 'period' } },
                      { id: 'c-cust', type: 'filterControl', props: { filterId: opts.custId } },
                    ],
              },
            },
            {
              id: 'tbl',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: { title: id, columns: [{ field: 'amount', title: '金额' }] },
            },
          ],
        },
      ],
    });

    const pageA = makeDoc('shared-page-a', {
      periodId: 'period',
      keyId: 'key-office',
      custId: 'customer-class',
      custOptions: ['战略NA', '商业客户'],
    });
    const pageB = makeDoc('shared-page-b', {
      standardControls: true,
      custId: 'customer-category',
      custOptions: ['战略NA', '卓越NA'],
    });
    const emit = (e: RuntimeViewEvent) => h.events.push(e);

    // 1. Mount Page A on empty URL: defaults must NOT populate shared slots.
    h.lifecycle.applySessionInput(
      { document: pageA, dataGateway: gateway1, initialSearch: '', pageRevisionId: 'r1', execution: undefined },
      navigation,
      emit,
    );
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'shared-page-a')).toBe(true);
    expect(h.lifecycle.currentHeaderSharedState.size).toBe(0);

    // 2. User edits period, key-office, and customer-class on Page A.
    h.lifecycle.currentFilterState!.write('key-office', { type: 'boolean', value: true });
    h.lifecycle.writeTimeRange('period', {
      from: '2026-09-01',
      to: '2026-09-30',
      selection: { mode: 'month', value: '2026-09' },
    } as Parameters<typeof h.lifecycle.writeTimeRange>[1]);
    const custDeclA = h.getState().declarations.find((d) => d.id === 'customer-class');
    if (custDeclA?.type === 'dimension') {
      h.lifecycle.writeDimension(custDeclA, ['战略NA', '商业客户']);
    }
    expect(h.lifecycle.currentHeaderSharedState.size).toBe(3);

    // 3. Cross-page switch to Page B (6.148 standard periodFilter + keyOfficeFilter) on empty URL:
    // inherits adapted period (month), keyOffice (key-national-only=true), and intersected customer-category (['战略NA']) with ZERO replaceSearch!
    replaceSearch.mockClear();
    h.lifecycle.applySessionInput(
      { document: pageB, dataGateway: gateway1, initialSearch: '', pageRevisionId: 'r2', execution: undefined },
      navigation,
      emit,
    );
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'shared-page-b')).toBe(true);
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.getState().filterValues.get('key-national-only')).toEqual({ type: 'boolean', value: true });
    expect(h.getState().filterValues.get('mtime')).toMatchObject({
      type: 'timeRange',
      from: '2026-09',
      to: '2026-09',
      selection: { mode: 'month', value: '2026-09' },
    });
    expect(h.getState().filterValues.get('customer-category')).toEqual({
      type: 'dimension',
      dimension: 'customerCategory',
      values: ['战略NA'],
    });

    // 4. URL Guardrail 1: Explicit URL param on Page B overrides shared slot AND updates it for future navigation.
    h.lifecycle.applySessionInput(
      {
        document: pageB,
        dataGateway: gateway1,
        initialSearch: '?mtime=month:2026-08&customer-category=%E5%8D%93%E8%B6%8ANA',
        pageRevisionId: 'r2',
        execution: undefined,
      },
      navigation,
      emit,
    );
    await expect
      .poll(() => h.getState().filterValues.get('customer-category'))
      .toEqual({ type: 'dimension', dimension: 'customerCategory', values: ['卓越NA'] });
    expect(h.lifecycle.currentHeaderSharedState.get('dim:customerCategory')).toEqual({
      kind: 'dimension',
      values: ['卓越NA'],
    });

    // 5. URL Guardrail 2: Same-page back to empty URL does NOT resurrect deleted params and clears removed slots.
    h.lifecycle.applySessionInput(
      { document: pageB, dataGateway: gateway1, initialSearch: '', pageRevisionId: 'r2', execution: undefined },
      navigation,
      emit,
    );
    await expect.poll(() => h.getState().filterValues.get('customer-category')).toBeUndefined();
    expect(h.lifecycle.currentHeaderSharedState.get('dim:customerCategory')).toBeUndefined();
    expect(h.lifecycle.currentHeaderSharedState.get('ioc:period')).toBeUndefined();

    // 6. Memory cleanup: switching dataGateway clears shared state; destroy() disposes owned store.
    h.lifecycle.currentFilterState!.write('key-national-only', { type: 'boolean', value: true });
    expect(h.lifecycle.currentHeaderSharedState.size).toBeGreaterThan(0);
    h.lifecycle.applySessionInput(
      { document: pageA, dataGateway: gateway2, initialSearch: '', pageRevisionId: 'r3', execution: undefined },
      navigation,
      emit,
    );
    await expect.poll(() => h.getState().pageState.phase === 'ready' && !h.getState().initializing).toBe(true);
    expect(h.lifecycle.currentHeaderSharedState.size).toBe(0);

    const ownedStore = h.lifecycle.currentHeaderSharedState;
    h.lifecycle.destroy();
    expect(ownedStore.disposed).toBe(true);
    expect(ownedStore.size).toBe(0);
  });

  it('syncs IOC representative office across pages, backfills URL parentDept for officeNavigate overview, and safely unblocks unauthorized offices', async () => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const makeRegionDoc = (id: string, officeNavigateHref?: string) => ({
      schemaVersion: supportedVersions().at(-1)!,
      id,
      layout: 'dashboard',
      meta: { title: id },
      dataSources: {
        sales: {
          fields: { amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: { dsl_list: [{ output_dims: [], output_metrics: ['金额'], filter: { dims: [], metrics: [] } }] },
              filterBindings: {
                region: {
                  target: 'dimension',
                  levelQueryFields: { geo: '地理区域', 'region-dept': '地区部', office: '代表处' },
                },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: id },
                components: [
                  {
                    id: 'region-control',
                    type: 'regionFilter',
                    ...(officeNavigateHref ? { props: { officeNavigate: { href: officeNavigateHref } } } : {}),
                  },
                ],
              },
            },
            {
              id: 'tbl',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: { title: id, columns: [{ field: 'amount', title: '金额' }] },
            },
          ],
        },
      ],
    });
    const makeRegionGateway = (offices: Array<{ dept: string; office: string }>) => {
      const queries: Array<EffectiveQuery['filterValues']> = [];
      const depts = [...new Set(offices.map((o) => o.dept))];
      const allCandidates = [
        { value: '全球', label: '全球', level: 'geo' as const },
        ...depts.map((dept) => ({ value: dept, label: dept, level: 'region-dept' as const, parent: { level: 'geo' as const, value: '全球' } })),
        ...offices.map(({ dept, office }) => ({ value: office, label: office, level: 'office' as const, parent: { level: 'region-dept' as const, value: dept } })),
      ];
      const gateway = withOperationMapRegion(
        {
          async fetchData(query: EffectiveQuery) {
            queries.push(query.filterValues);
            return { rows: [{ amount: 100 }], totalCount: 1 };
          },
        },
        { async fetchRegionCandidates() { return { kind: 'values', candidates: allCandidates }; } },
      );
      return { gateway, queries };
    };

    const full = makeRegionGateway([
      { dept: '欧洲地区部', office: '德国代表处' },
      { dept: '中国地区部', office: '北京代表处' },
    ]);
    const chinaOnly = makeRegionGateway([{ dept: '中国地区部', office: '北京代表处' }]);
    const shared = createHeaderSharedState();
    const h1 = createLifecycleHarness({ navigation, headerSharedState: shared });
    const emit1 = (e: RuntimeViewEvent) => h1.events.push(e);

    // 1. Detail page entered via ?rep-office=德国代表处 backfills parentDept once candidates arrive.
    h1.lifecycle.applySessionInput(
      { document: makeRegionDoc('detail-office'), dataGateway: full.gateway, initialSearch: '?rep-office=%E5%BE%B7%E5%9B%BD%E4%BB%A3%E8%A1%A8%E5%A4%84', pageRevisionId: 'r1', execution: undefined },
      navigation,
      emit1,
    );
    await expect.poll(() => h1.getState().snapshots.get('sales')?.status === 'ready').toBe(true);
    expect(shared.get('ioc:region')).toEqual({ kind: 'region', value: '德国代表处', level: 'office', parentDept: '欧洲地区部' });

    // 2. Switching to a normal IOC page inherits 德国代表处 and queries with 代表处=['德国代表处'] with 0 replaceSearch.
    full.queries.length = 0;
    replaceSearch.mockClear();
    h1.lifecycle.applySessionInput(
      { document: makeRegionDoc('normal-target'), dataGateway: full.gateway, initialSearch: '', pageRevisionId: 'r2', execution: undefined },
      navigation,
      emit1,
    );
    await expect.poll(() => {
      const s = h1.getState();
      return s.pageState.phase === 'ready' && s.pageState.page.id === 'normal-target' && s.snapshots.get('sales')?.status === 'ready';
    }).toBe(true);
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h1.getState().filterValues.get('region')).toEqual({ type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['德国代表处'] });
    expect(full.queries.at(-1)).toContainEqual({ target: 'dimension', queryField: '代表处', values: ['德国代表处'] });

    // 3. Switching to an officeNavigate overview page converges to parentDept (欧洲地区部) instead of dropping to 全球.
    full.queries.length = 0;
    h1.lifecycle.applySessionInput(
      { document: makeRegionDoc('overview-target', '/pages/office-detail'), dataGateway: full.gateway, initialSearch: '', pageRevisionId: 'r3', execution: undefined },
      navigation,
      emit1,
    );
    await expect.poll(() => {
      const s = h1.getState();
      return s.pageState.phase === 'ready' && s.pageState.page.id === 'overview-target' && s.snapshots.get('sales')?.status === 'ready';
    }).toBe(true);
    expect(h1.getState().filterValues.get('region')).toEqual({ type: 'dimension', dimension: 'region-dept-code', level: 'region-dept', values: ['欧洲地区部'] });
    expect(full.queries.at(-1)).toContainEqual({ target: 'dimension', queryField: '地区部', values: ['欧洲地区部'] });
    h1.lifecycle.destroy();

    // 4. Fresh mount on a destination page where 德国代表处 is unauthorized falls back to 全球 and unblocks queries.
    const h2 = createLifecycleHarness({ navigation, headerSharedState: shared });
    h2.lifecycle.applySessionInput(
      { document: makeRegionDoc('china-only-target'), dataGateway: chinaOnly.gateway, initialSearch: '', pageRevisionId: 'r4', execution: undefined },
      navigation,
      (e) => h2.events.push(e),
    );
    await expect.poll(() => h2.getState().snapshots.get('sales')?.status === 'ready').toBe(true);
    expect(h2.getState().blockedFilters).toEqual([]);
    expect(h2.getState().filterValues.get('region')).toEqual({ type: 'dimension', dimension: 'geo-pc-code', level: 'geo', values: ['全球'] });
    expect(chinaOnly.queries).toHaveLength(1);
    h2.lifecycle.destroy();
    shared.dispose();
  });

  it('keeps rep-office in filter-change events across shared-state init and async finalization without writing replaceSearch', async () => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const doc = {
      schemaVersion: supportedVersions().at(-1)!,
      id: 'contract-office-map-sync',
      layout: 'dashboard',
      meta: { title: 'Contract Office Map Sync' },
      filters: [
        {
          id: 'mtime',
          type: 'timeRange',
          display: 'period',
          precision: 'date',
          label: '统计期间',
          required: true,
          default: { mode: 'month', finalizationName: '行权规范' },
        },
      ],
      dataSources: {
        offices: {
          fields: {
            org: { type: 'string', role: 'dimension', label: '代表处', queryField: '代表处' },
            amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['代表处'],
                    output_metrics: ['金额'],
                    filter: { time: { period: 'month', is_aggregate: true }, dims: [], metrics: [] },
                  },
                ],
              },
              filterBindings: {
                region: {
                  target: 'dimension',
                  levelQueryFields: { geo: '地理区域', 'region-dept': '地区部', office: '代表处' },
                },
                mtime: { target: 'time' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: '总览' },
                components: [
                  { id: 'c-period', type: 'filterControl', props: { filterId: 'mtime' } },
                  { id: 'c-region', type: 'regionFilter' },
                ],
              },
            },
            {
              id: 'china-map',
              type: 'table',
              layout: { span: 8 },
              data: { main: 'offices' },
              props: { title: '中国代表处视图', columns: [{ field: 'amount', title: '金额' }] },
              visibleWhen: {
                all: [
                  { filter: 'region', part: 'level', op: 'eq', value: 'office' },
                  { fact: 'regionDepartment', op: 'isNotNull' },
                  { fact: 'regionDepartment', op: 'eq', value: '中国地区部' },
                ],
              },
            },
          ],
        },
      ],
    };

    const makeFacts = (initialSearch: string) => {
      const listeners = new Set<(snapshot: DisplaySnapshot) => void>();
      const resolve = (search: string, revision: number | undefined): DisplaySnapshot => {
        const office = new URLSearchParams(search).get('rep-office');
        return {
          permissionRevision: 'perm-1',
          permissions: {},
          values: {
            regionDepartment: {
              status: 'ready',
              value: office === '上海代表处' ? '中国地区部' : null,
              filterRevision: revision,
            },
          },
        };
      };
      let snapshot = resolve(initialSearch, undefined);
      return {
        displayInputs: {
          getSnapshot: () => snapshot,
          subscribe: (run: (next: DisplaySnapshot) => void) => {
            listeners.add(run);
            return () => listeners.delete(run);
          },
        },
        setSelection: (search: string, revision: number | undefined) => {
          snapshot = resolve(search, revision);
          for (const run of listeners) run(snapshot);
        },
      };
    };

    const makeGateway = (
      candidates: Array<{
        level: 'geo' | 'region-dept' | 'office';
        value: string;
        label: string;
        disabled?: boolean;
        parent?: { level: 'region-dept'; value: string };
      }>,
      delayFinalization?: Promise<void>,
    ) =>
      withOperationMapRegion(
        {
          finalizationSource: {
            nameField: '名称',
            dateField: '截止日期',
            body: {
              dsl_list: [{ output_dims: ['名称', '截止日期'], output_metrics: [], filter: { dims: [], metrics: [] } }],
            },
          },
          async fetchData(query: EffectiveQuery) {
            const dims = query.body.dsl_list[0]?.output_dims;
            if (Array.isArray(dims) && dims.includes('名称')) {
              if (delayFinalization) await delayFinalization;
              return { rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 };
            }
            return { rows: [{ org: '上海代表处', amount: 100 }], totalCount: 1 };
          },
        },
        {
          async fetchRegionCandidates(request) {
            return { kind: 'values', candidates: request.level === 'geo' ? [] : candidates };
          },
        },
      );

    // 1. Returning to overview with shared office on empty URL: init + finalization both carry rep-office, zero replaceSearch.
    const shared = createHeaderSharedState();
    shared.set('ioc:region', { kind: 'region', level: 'office', value: '上海代表处', parentDept: '中国地区部' });
    const facts1 = makeFacts('');
    const h1 = createLifecycleHarness({ navigation, headerSharedState: shared, withPresentation: true });
    const unsub1 = h1.lifecycle.subscribeDisplayInputs(facts1.displayInputs);
    const emit1 = (e: RuntimeViewEvent) => {
      h1.events.push(e);
      if (e.type === 'filter-change') facts1.setSelection(e.search, e.filterRevision);
    };
    h1.lifecycle.applySessionInput(
      {
        document: doc,
        dataGateway: makeGateway([
          { level: 'region-dept', value: '全球', label: '全球' },
          { level: 'region-dept', value: '中国地区部', label: '中国地区部' },
          { level: 'office', value: '上海代表处', label: '上海代表处', parent: { level: 'region-dept', value: '中国地区部' } },
        ]),
        initialSearch: '',
        pageRevisionId: 'r-shared-office',
        execution: undefined,
      },
      navigation,
      emit1,
    );
    await expect.poll(() => h1.events.some((e) => e.type === 'ready' && e.pageId === doc.id)).toBe(true);
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h1.getState().sourceSnapshot?.values?.regionDepartment).toEqual({
      status: 'ready',
      value: '中国地区部',
      filterRevision: h1.getState().filterRevision,
    });
    expect(h1.getPresentation()?.component('china-map').eligible).toBe(true);
    expect(
      h1.events
        .filter((e): e is Extract<RuntimeViewEvent, { type: 'filter-change' }> => e.type === 'filter-change')
        .every((e) => new URLSearchParams(e.search).get('rep-office') === '上海代表处'),
    ).toBe(true);
    unsub1();
    h1.lifecycle.destroy();
    shared.dispose();

    // 2. Single-office authorized user: regionDefault resolves BEFORE mtime finalization; finalization keeps rep-office in event.search.
    replaceSearch.mockClear();
    let releaseFinalization!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFinalization = resolve;
    });
    const facts2 = makeFacts('');
    const h2 = createLifecycleHarness({ navigation, withPresentation: true });
    const unsub2 = h2.lifecycle.subscribeDisplayInputs(facts2.displayInputs);
    const emit2 = (e: RuntimeViewEvent) => {
      h2.events.push(e);
      if (e.type === 'filter-change') facts2.setSelection(e.search, e.filterRevision);
    };
    h2.lifecycle.applySessionInput(
      {
        document: doc,
        dataGateway: makeGateway(
          [
            { level: 'region-dept', value: '中国地区部', label: '中国地区部', disabled: true },
            { level: 'office', value: '上海代表处', label: '上海代表处', parent: { level: 'region-dept', value: '中国地区部' } },
          ],
          gate,
        ),
        initialSearch: '',
        pageRevisionId: 'r-single-office',
        execution: undefined,
      },
      navigation,
      emit2,
    );
    await expect
      .poll(() => {
        const region = h2.getState().filterValues.get('region');
        return region?.type === 'dimension' ? region.values : undefined;
      })
      .toEqual(['上海代表处']);
    releaseFinalization();
    await expect.poll(() => h2.events.some((e) => e.type === 'ready' && e.pageId === doc.id)).toBe(true);
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h2.getState().sourceSnapshot?.values?.regionDepartment).toEqual({
      status: 'ready',
      value: '中国地区部',
      filterRevision: h2.getState().filterRevision,
    });
    expect(h2.getPresentation()?.component('china-map').eligible).toBe(true);
    unsub2();
    h2.lifecycle.destroy();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** 让在途微任务与宏任务全部排空，仅用于“什么都没发生”的否定断言（均配有正向对照）。 */
async function drainTasks(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done));
}

type GatewayResult = Awaited<ReturnType<RuntimeDataGateway['fetchData']>>;

const FINALIZATION_SOURCE = {
  nameField: '名称',
  dateField: '截止日期',
  body: {
    dsl_list: [{ output_dims: ['名称', '截止日期'], output_metrics: [], filter: { dims: [], metrics: [] } }] as [
      { output_dims: string[]; output_metrics: string[]; filter: { dims: never[]; metrics: never[] } },
    ],
  },
};

function isFinalizationQuery(query: EffectiveQuery): boolean {
  const dims = query.body.dsl_list[0]?.output_dims;
  return Array.isArray(dims) && dims.includes('名称');
}

function finalizationSessionDocument(id: string) {
  return {
    schemaVersion: supportedVersions().at(-1)!,
    id,
    layout: 'dashboard',
    meta: { title: id },
    filters: [
      {
        id: 'mtime',
        type: 'timeRange',
        display: 'period',
        precision: 'month',
        label: '统计期间',
        required: true,
        default: { mode: 'month', finalizationName: '行权规范' },
      },
    ],
    dataSources: {
      sales: {
        fields: { amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' } },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['金额'],
                  filter: { time: { period: 'month', is_aggregate: false }, dims: [], metrics: [] },
                },
              ],
            },
            filterBindings: { mtime: { target: 'time' } },
          },
        },
      },
    },
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'tbl-1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: { title: '销售额', columns: [{ field: 'amount', title: '金额' }] },
          },
        ],
      },
    ],
  };
}

/** 区域筛选使用本地选项（不经候选门禁）；`remoteChannel` 追加一个走维度候选端口、不参与查询的筛选。 */
function regionQueryDocument(id: string, remoteChannel = false) {
  const region = {
    id: 'region',
    type: 'dimension',
    dimension: 'region',
    label: '区域',
    default: ['east'],
    options: [
      { value: 'east', label: '华东' },
      { value: 'west', label: '华西' },
    ],
  };
  const channel = { id: 'channel', type: 'dimension', dimension: 'channel', label: '渠道' };
  return {
    ...validInlineDocument(),
    id,
    filters: remoteChannel ? [region, channel] : [region],
    dataSources: {
      sales: {
        fields: { amount: { type: 'number', role: 'measure', nullable: false, label: '金额', queryField: 'amount' } },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            filterBindings: { region: { target: 'dimension', queryField: 'region' } },
            body: {
              dsl_list: [{ output_dims: [], output_metrics: ['amount'], filter: { dims: [], metrics: [] }, order: {} }],
            },
          },
        },
      },
    },
  };
}

function finalizationGateway(finalization: Promise<GatewayResult>) {
  const dataQueries: EffectiveQuery[] = [];
  const gateway = {
    finalizationSource: FINALIZATION_SOURCE,
    async fetchData(query: EffectiveQuery) {
      if (isFinalizationQuery(query)) return finalization;
      dataQueries.push(query);
      return { rows: [{ amount: 99 }], totalCount: 1 };
    },
  };
  return { gateway, dataQueries };
}

const filterChangeEvents = (events: readonly RuntimeViewEvent[]) =>
  events.filter((e): e is Extract<RuntimeViewEvent, { type: 'filter-change' }> => e.type === 'filter-change');

describe('surface/page-lifecycle filter session races and late receipts', () => {
  // 晚到回执 × 快速切页（两次 run()）：定稿日期回执晚于新会话到达时，旧会话不写地址、不发事件、不发查询。
  // 对照组同时冻结 S1/系统补值：当前会话的定稿补值写回地址（宿主参数保留）并发 filter-change（现状冻结，待规格确认）。
  it.each([
    { label: 'current session (control)', superseded: false },
    { label: 'session superseded by a second run()', superseded: true },
  ])('handles a late finalization receipt for $label', async ({ superseded }) => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const finalization = deferred<GatewayResult>();
    const { gateway, dataQueries } = finalizationGateway(finalization.promise);
    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    await h.lifecycle.run(
      finalizationSessionDocument('late-page-a'),
      gateway,
      '?mtime=month:2026-12&assistantOpen=1',
      navigation,
      emit,
      'rev-a',
      undefined,
    );
    expect(h.getState().preparingFilters).toEqual(['mtime']);
    if (superseded) {
      await h.lifecycle.run(validInlineDocument(), undefined, '', undefined, emit, 'rev-b', undefined);
    }
    finalization.resolve({ rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 });

    if (!superseded) {
      await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'late-page-a')).toBe(true);
      await expect.poll(() => dataQueries.length).toBeGreaterThan(0);
      expect(replaceSearch.mock.calls).toEqual([
        ['assistantOpen=1&mtime=month%3A2026-11', { managedKeys: ['mtime', 'mtime.from', 'mtime.to'] }],
      ]);
      expect(filterChangeEvents(h.events)).toEqual([
        { type: 'filter-change', search: 'assistantOpen=1&mtime=month%3A2026-11', filterRevision: 1 },
      ]);
      // 系统补值后的实际查询参数：查询携带定稿补值后的期间，而非地址里的越界月份。
      expect(dataQueries.at(-1)?.filterValues).toEqual([
        { target: 'time', period: 'month', value: { from: '2026-11', to: '2026-11' } },
      ]);
    } else {
      await drainTasks();
      expect(replaceSearch).not.toHaveBeenCalled();
      expect(filterChangeEvents(h.events)).toEqual([]);
      expect(h.events.some((e) => e.type === 'ready' && e.pageId === 'late-page-a')).toBe(false);
      expect(dataQueries).toEqual([]);
      const pageState = h.getState().pageState;
      expect(pageState.phase === 'ready' && pageState.page.id).toBe('lifecycle-demo');
      expect(h.getState().filterValues.has('mtime')).toBe(false);
    }
    h.lifecycle.dispose();
  });

  // 快速切页：run() 在首个异步接缝前被第二次 run() 取代，旧页面既不发查询也不发事件。
  it('drops a run() superseded before its first await without querying or emitting for the old page', async () => {
    const fetchData = vi.fn(async () => ({ rows: [{ amount: 1 }], totalCount: 1 }));
    const h = createLifecycleHarness();
    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    const first = h.lifecycle.run(regionQueryDocument('superseded-page'), { fetchData }, '', undefined, emit, 'rev-a', undefined);
    const second = h.lifecycle.run(validInlineDocument(), undefined, '', undefined, emit, 'rev-b', undefined);
    await Promise.all([first, second]);
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'lifecycle-demo')).toBe(true);
    await drainTasks();
    expect(fetchData).not.toHaveBeenCalled();
    expect(h.events.some((e) => 'pageId' in e && e.pageId === 'superseded-page')).toBe(false);
    expect(filterChangeEvents(h.events)).toEqual([]);
    h.lifecycle.dispose();
  });

  // 连续直接调用 run()（未显式 dispose()）：第二次 run() 应立即清理并中止前一次会话的在途请求与订阅。
  it('aborts in-flight signals and flushes disposers when run() is invoked consecutively without dispose()', async () => {
    const h = createLifecycleHarness();
    const data = deferred<GatewayResult>();
    const candidates = deferred<{ kind: 'values'; candidates: { value: string; label: string }[] }>();
    const signals: { data?: AbortSignal; candidates?: AbortSignal } = {};
    const gateway: RuntimeDataGateway = {
      fetchData: (_query, _diagnostics, signal) => {
        signals.data = signal;
        return data.promise;
      },
      fetchDimensionValues: (_dimension, options) => {
        signals.candidates = options?.signal;
        return candidates.promise;
      },
    };
    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    await h.lifecycle.run(regionQueryDocument('first-run-page', true), gateway, '', undefined, emit, 'rev-1', undefined);
    await expect.poll(() => signals.data !== undefined && signals.candidates !== undefined).toBe(true);
    expect(signals.data?.aborted).toBe(false);
    expect(signals.candidates?.aborted).toBe(false);

    await h.lifecycle.run(validInlineDocument(), undefined, '', undefined, emit, 'rev-2', undefined);
    expect(signals.data?.aborted).toBe(true);
    expect(signals.candidates?.aborted).toBe(true);
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'lifecycle-demo')).toBe(true);
    h.lifecycle.dispose();
  });

  // 定稿回执失败（含 DQE_CANCELLED）在数据执行层即被吸收为空定稿日期：不报 invalid，待定期间按当前日期回退并照常 ready。
  // 因此绑定层 attachFinalizationCompletion / failTimeInitialization 的 DQE_CANCELLED 静默分支无法经数据网关触达（现状冻结）。
  it.each(['DQE_CANCELLED', 'DQE_QUERY_REJECTED'])(
    'falls back silently when the finalization receipt is rejected with %s',
    async (code) => {
      const h = createLifecycleHarness();
      const finalization = deferred<GatewayResult>();
      const { gateway } = finalizationGateway(finalization.promise);
      const emit = (e: RuntimeViewEvent) => h.events.push(e);
      await h.lifecycle.run(finalizationSessionDocument('rejected-page'), gateway, '', undefined, emit, 'rev-c', undefined);
      finalization.reject(Object.assign(new Error('finalization lookup failed'), { code }));

      await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'rejected-page')).toBe(true);
      expect(h.events.some((e) => e.type === 'invalid')).toBe(false);
      expect(h.getState().pageState.phase).toBe('ready');
      expect(h.getState().preparingFilters).toEqual([]);
      expect(h.getState().filterValues.get('mtime')).toMatchObject({ type: 'timeRange' });
      h.lifecycle.dispose();
    },
  );

  // 会话销毁 / 快速切页：在途数据与候选查询被取消，晚到回执不发布、不发事件；旧筛选状态上的用户提交不写地址也不发事件。
  it.each([
    { label: 'dispose()', switchPage: false },
    { label: 'applySessionInput to another page', switchPage: true },
  ])('cancels in-flight queries and ignores late receipts after $label', async ({ switchPage }) => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const data = deferred<GatewayResult>();
    const candidates = deferred<{ kind: 'values'; candidates: { value: string; label: string }[] }>();
    const signals: { data?: AbortSignal; candidates?: AbortSignal } = {};
    const gateway: RuntimeDataGateway = {
      fetchData: (_query, _diagnostics, signal) => {
        signals.data = signal;
        return data.promise;
      },
      fetchDimensionValues: (_dimension, options) => {
        signals.candidates = options?.signal;
        return candidates.promise;
      },
    };
    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    h.lifecycle.applySessionInput(
      { document: regionQueryDocument('disposed-page', true), dataGateway: gateway, initialSearch: 'region=east', pageRevisionId: 'rev-d', execution: undefined },
      navigation,
      emit,
    );
    await expect.poll(() => signals.data !== undefined && signals.candidates !== undefined).toBe(true);
    const staleFilterState = h.lifecycle.currentFilterState!;
    expect(signals.data?.aborted).toBe(false);

    if (switchPage) {
      h.lifecycle.applySessionInput(
        { document: validInlineDocument(), dataGateway: undefined, initialSearch: '', pageRevisionId: 'rev-e', execution: undefined },
        navigation,
        emit,
      );
      await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'lifecycle-demo')).toBe(true);
    } else {
      h.lifecycle.dispose();
    }
    expect(signals.data?.aborted).toBe(true);
    expect(signals.candidates?.aborted).toBe(true);
    const eventsAfterTrigger = h.events.length;
    const snapshotsAfterTrigger = h.getState().snapshots;
    const candidatesAfterTrigger = h.getState().dimensionCandidates;

    data.resolve({ rows: [{ amount: 7 }], totalCount: 1 });
    candidates.resolve({ kind: 'values', candidates: [{ value: 'east', label: '华东' }] });
    await drainTasks();
    expect(h.getState().snapshots).toBe(snapshotsAfterTrigger);
    expect(h.getState().dimensionCandidates).toBe(candidatesAfterTrigger);

    // 用户提交落在已销毁会话：旧筛选状态已解除订阅，不写地址、不发 filter-change。
    staleFilterState.write('region', { type: 'dimension', dimension: 'region', values: ['west'] });
    await drainTasks();
    expect(h.events.length).toBe(eventsAfterTrigger);
    expect(replaceSearch).not.toHaveBeenCalled();
    h.lifecycle.dispose();
  });

  // 外部 URL：页面加载后宿主仅改动陌生参数时不发 filter-change、不重查、不重置会话；宿主参数始终保留在会话地址里，
  // 用户随后提交筛选时写回的地址仍带宿主参数（关键不变量）。
  // floor-allow: 用户确认移除严格模式（2026-12-14）
  it('NAV-URL-05 keeps the session and host params when only host URL keys change', async () => {
    const replaceSearch = vi.fn();
    const navigation: RuntimeNavigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const fetchData = vi.fn(async () => ({ rows: [{ amount: 5 }], totalCount: 1 }));
    const gateway: RuntimeDataGateway = { fetchData };
    const document = regionQueryDocument('host-url-page');
    const emit = (e: RuntimeViewEvent) => h.events.push(e);
    const input = (initialSearch: string) => ({
      document,
      dataGateway: gateway,
      initialSearch,
      pageRevisionId: 'rev-h',
      execution: undefined,
    });
    h.lifecycle.applySessionInput(input('region=east'), navigation, emit);
    await expect.poll(() => h.events.some((e) => e.type === 'ready' && e.pageId === 'host-url-page')).toBe(true);
    await expect.poll(() => fetchData.mock.calls.length).toBeGreaterThan(0);
    await drainTasks();
    const session = h.lifecycle.currentSession;
    const queriesBefore = fetchData.mock.calls.length;
    const filterChangesBefore = filterChangeEvents(h.events).length;
    replaceSearch.mockClear();

    h.lifecycle.applySessionInput(input('region=east&assistantOpen=1'), navigation, emit);
    await drainTasks();
    expect(h.lifecycle.currentSession).toBe(session);
    expect(fetchData).toHaveBeenCalledTimes(queriesBefore);
    expect(filterChangeEvents(h.events)).toHaveLength(filterChangesBefore);
    expect(replaceSearch.mock.calls).toEqual([]);

    replaceSearch.mockClear();
    const region = h.getState().declarations.find((d) => d.id === 'region');
    if (region?.type === 'dimension') h.lifecycle.writeDimension(region, ['west']);
    expect(replaceSearch).toHaveBeenCalledTimes(1);
    expect(replaceSearch.mock.calls[0]?.[0]).toBe('assistantOpen=1&region=west');
    expect(filterChangeEvents(h.events).at(-1)?.search).toBe('assistantOpen=1&region=west');
    h.lifecycle.dispose();
  });
});
