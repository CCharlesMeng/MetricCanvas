import { type Page, type PageDocument, supportedVersions, validate } from '@metriccanvas/page';
import type { DataSnapshot, EffectiveQuery, TableComponent } from '@metriccanvas/page/internal';
import { type Mock, describe, expect, it, vi } from 'vitest';
import type {
  RuntimeDataGateway,
  DataGatewayResult,
  DimensionValuesResult,
} from '../../runtime/src';
import { type Presentation, compilePresentation } from '../../runtime/src/internal';
import { IocNavigationController } from '../src/surface/ioc-navigation-controller';
import { PageLifecycleController } from '../src/surface/page-lifecycle';
import type { SessionInput, SurfaceLifecycleSnapshot, UrlSyncSnapshot } from '../src/surface/types';
import { UrlParamSyncController } from '../src/surface/url-param-sync';
import type { RuntimeNavigation, RuntimeViewEvent } from '../src/types';
import { requiredFixture } from '../../runtime/tests/required-fixture';

const queryTemplate = {
  id: 'hot-patch-demo',
  layout: 'dashboard' as const,
  meta: { title: '原始看板标题', description: '原始描述' },
  filters: [
    {
      id: 'region',
      type: 'dimension',
      dimension: 'region',
      label: '区域',
      default: ['华北'],
    },
  ],
  dataSources: {
    orders: {
      fields: {
        orderId: {
          type: 'string',
          role: 'dimension',
          nullable: false,
          label: '订单号',
          queryField: 'order_id',
        },
        region: {
          type: 'string',
          role: 'dimension',
          nullable: false,
          label: '区域',
          queryField: 'region',
        },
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
            region: { target: 'dimension', queryField: 'region' },
          },
          body: {
            dsl_list: [
              {
                output_dims: ['order_id', 'region'],
                output_metrics: ['amount'],
                filter: { dims: [], metrics: [] },
                order: { offset: 0, limit: 1 },
              },
            ],
          },
        },
      },
    },
    summary: {
      fields: {
        totalAmount: {
          type: 'number',
          role: 'measure',
          nullable: false,
          label: '总额',
          queryField: 'total_amount',
        },
      },
      source: {
        type: 'query',
        query: {
          language: 'dqe',
          filterBindings: {
            region: { target: 'dimension', queryField: 'region' },
          },
          body: {
            dsl_list: [
              {
                output_dims: [],
                output_metrics: ['total_amount'],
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
    { id: 'grp-main', label: '主视图', sectionIds: ['sec-kpi', 'sec-table'] },
    { id: 'grp-alt', label: '说明视图', sectionIds: ['sec-notes'] },
  ],
  sections: [
    {
      id: 'sec-kpi',
      title: '指标分区',
      components: [
        {
          id: 'kpi-1',
          type: 'metricCard',
          layout: { span: 6 },
          data: { main: 'summary' },
          props: {
            title: '总成交额',
            rows: [{ label: '金额', valueField: 'totalAmount' }],
          },
        },
        {
          id: 'tabs-1',
          type: 'tabContainer',
          layout: { span: 6 },
          props: {
            defaultTab: 'tab-a',
            tabs: [
              {
                id: 'tab-a',
                label: '页签A',
                components: [
                  {
                    id: 'txt-a',
                    type: 'text',
                    layout: { span: 12 },
                    props: { body: 'A 内容' },
                  },
                ],
              },
              {
                id: 'tab-b',
                label: '页签B',
                components: [
                  {
                    id: 'txt-b',
                    type: 'text',
                    layout: { span: 12 },
                    props: { body: 'B 内容' },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      id: 'sec-table',
      title: '明细分区',
      components: [
        {
          id: 'tbl-1',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'orders' },
          props: {
            title: '订单明细表',
            pagination: { mode: 'query' },
            columns: [
              { field: 'orderId', title: '订单编号', width: 120 },
              { field: 'region', title: '所属区域', width: 100 },
              { field: 'amount', title: '订单金额', width: 140 },
            ],
          },
        },
      ],
    },
    {
      id: 'sec-notes',
      title: '口径说明',
      components: [
        {
          id: 'txt-notes',
          type: 'text',
          layout: { span: 12 },
          props: { body: '数据统计说明' },
        },
      ],
    },
  ],
} satisfies Omit<PageDocument, 'schemaVersion'>;

type QueryDocument = typeof queryTemplate & Pick<PageDocument, 'schemaVersion'>;

function createQueryDocument(): QueryDocument {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
    ...structuredClone(queryTemplate),
  };
}

function createHarness(): {
  lifecycle: PageLifecycleController;
  urlSync: UrlParamSyncController;
  events: RuntimeViewEvent[];
  closeDetail: Mock;
  getState: () => SurfaceLifecycleSnapshot;
} {
  const events: RuntimeViewEvent[] = [];
  let lifecycleState: SurfaceLifecycleSnapshot;
  let navState: UrlSyncSnapshot = { navigationMessage: '', targetInputs: new Map() };

  const currentPresentation = (): Presentation | null => {
    if (lifecycleState.pageState.phase !== 'ready') {
      return null;
    }
    return compilePresentation(lifecycleState.pageState.page).evaluate({
      filters: lifecycleState.filterValues,
      filterRevision: lifecycleState.filterRevision,
      displaySnapshot: undefined,
    });
  };

  const urlSync: UrlParamSyncController = new UrlParamSyncController({
    getPageState: (): SurfaceLifecycleSnapshot['pageState'] => lifecycleState.pageState,
    getDeclarationPage: (): Page | undefined => lifecycle.currentDeclarationPage,
    getDeclarations: (): SurfaceLifecycleSnapshot['declarations'] => lifecycleState.declarations,
    getPreparingFilters: (): string[] => lifecycleState.preparingFilters,
    getBlockedFilters: (): string[] => lifecycleState.blockedFilters,
    getFilterValues: (): SurfaceLifecycleSnapshot['filterValues'] => lifecycleState.filterValues,
    getPageParams: (): SurfaceLifecycleSnapshot['pageParams'] => lifecycleState.pageParams,
    getCandidateClock: (): Date => lifecycleState.candidateClock,
    getFilterState: (): PageLifecycleController['currentFilterState'] => lifecycle.currentFilterState,
    getInitialSearch: (): string => lifecycle.currentAppliedInput?.initialSearch ?? '',
    getNavigation: (): undefined => undefined,
    getEmit: (): ((event: RuntimeViewEvent) => number) => (event): number => events.push(event),
    getSnapshot: (): UrlSyncSnapshot => navState,
    setPendingOffice: (office): void => iocNav.setPendingOffice(office),
    onChange: (next): void => {
      navState = next;
    },
  });

  const iocNav = new IocNavigationController({
    getPageState: (): SurfaceLifecycleSnapshot['pageState'] => lifecycleState.pageState,
    getInitializing: (): boolean => lifecycleState.initializing,
    getDeclarations: (): SurfaceLifecycleSnapshot['declarations'] => lifecycleState.declarations,
    getFilterValues: (): SurfaceLifecycleSnapshot['filterValues'] => lifecycleState.filterValues,
    getFilterEditingReadOnly: (): false => false,
    getRegionMap: (): undefined => undefined,
    getPresentation: currentPresentation,
    getEmit: (): ((event: RuntimeViewEvent) => number) => (event): number => events.push(event),
    sourceFilterCandidates: (): { status: 'empty' } => ({ status: 'empty' }),
    writeDimension: (): void => {},
    targetResult: (target): { ok: true; href: string } => ({ ok: true, href: target.href }),
    navigate: (): void => {},
    textLink: (link): { label: string; href: string; onclick: () => void } => ({
      label: link.label,
      href: link.href,
      onclick: (): void => {},
    }),
    setNavigationMessage: (msg): void => urlSync.setNavigationMessage(msg),
    onChange: (): void => {},
  });

  const closeDetail = vi.fn();
  const lifecycle: PageLifecycleController = new PageLifecycleController({
    getDisplaySnapshot: (): undefined => undefined,
    getFilterEditingReadOnly: (): boolean => false,
    getAiSummary: (): undefined => undefined,
    getOnAuthRequired: (): undefined => undefined,
    getOnEvent: (): ((event: RuntimeViewEvent) => number) => (event): number => events.push(event),
    getPresentation: currentPresentation,
    urlSync,
    iocNav,
    closeDetail,
    resetExports: vi.fn(),
    cancelBlockedExports: vi.fn(),
    clearSummaryCapture: vi.fn(),
    onChange: (next): void => {
      lifecycleState = next;
    },
  });
  lifecycleState = lifecycle.snapshot;

  return {
    lifecycle,
    urlSync,
    events,
    closeDetail,
    getState: (): SurfaceLifecycleSnapshot => lifecycleState,
  };
}

function createCountingGateway(): {
  gateway: RuntimeDataGateway;
  queries: EffectiveQuery[];
  getCandidateCalls: () => number;
} {
  const queries: EffectiveQuery[] = [];
  let candidateCalls = 0;
  const gateway: RuntimeDataGateway = {
    async fetchDimensionValues(): Promise<DimensionValuesResult> {
      candidateCalls += 1;
      return {
        kind: 'values',
        candidates: [
          { value: '华北', label: '华北' },
          { value: '华东', label: '华东' },
          { value: '华南', label: '华南' },
        ],
      };
    },
    async fetchData(query): Promise<DataGatewayResult> {
      queries.push(query);
      const metrics = query.body?.dsl_list?.[0]?.output_metrics;
      if (
        Array.isArray(metrics) &&
        (metrics.includes('total_amount') || metrics.includes('net_total_amount'))
      ) {
        return { rows: [{ totalAmount: 9800 }], totalCount: 1 };
      }
      return {
        rows: [{ orderId: 'O-1', region: '华东', amount: 300 }],
        totalCount: 2,
      };
    },
  };
  return { gateway, queries, getCandidateCalls: (): number => candidateCalls };
}

interface Readiness {
  phase: SurfaceLifecycleSnapshot['pageState']['phase'];
  initializing: boolean;
  orders?: DataSnapshot['status'];
  summary?: DataSnapshot['status'];
  blocked: SurfaceLifecycleSnapshot['blockedFilters'];
}

async function waitUntilReady(getState: () => SurfaceLifecycleSnapshot): Promise<void> {
  await expect
    .poll((): Readiness => {
      const s = getState();
      return {
        phase: s.pageState.phase,
        initializing: s.initializing,
        orders: s.snapshots.get('orders')?.status,
        summary: s.snapshots.get('summary')?.status,
        blocked: s.blockedFilters,
      };
    })
    .toEqual({
      phase: 'ready',
      initializing: false,
      orders: 'ready',
      summary: 'ready',
      blocked: [],
    });
}

function patchPresentation(initialDoc: QueryDocument): QueryDocument {
  // Pure presentation update: title/description, reversed section order, span, section title,
  // component titles, column width/title/order, tab label, group label.
  const patchedDoc = structuredClone(initialDoc);
  patchedDoc.meta = { title: '热更新后的标题', description: '更新描述' };
  patchedDoc.sectionGroups[0].label = '主视图（新）';
  patchedDoc.sections = [patchedDoc.sections[1], patchedDoc.sections[0], patchedDoc.sections[2]];
  patchedDoc.sections[0].title = '调整后的明细分区';
  const patchedTable = patchedDoc.sections[0].components[0] as {
    layout: { span: number };
    props: { title: string; columns: Array<{ field: string; title: string; width: number }> };
  };
  patchedTable.layout.span = 12;
  patchedTable.props.title = '新版订单表';
  patchedTable.props.columns = [
    { field: 'amount', title: '金额（元）', width: 180 },
    { field: 'orderId', title: '单号', width: 150 },
  ];
  const patchedKpi = patchedDoc.sections[1].components[0] as {
    layout: { span: number };
    props: { title: string };
  };
  patchedKpi.layout.span = 8;
  patchedKpi.props.title = '核心成交额';

  return patchedDoc;
}

function applyDocument(
  lifecycle: PageLifecycleController,
  document: SessionInput['document'],
  dataGateway: RuntimeDataGateway,
  emit: (event: RuntimeViewEvent) => number,
): void {
  lifecycle.applySessionInput(
    {
      document,
      dataGateway,
      initialSearch: '',
      pageRevisionId: 'rev-1',
      execution: undefined,
    },
    undefined,
    emit,
  );
}

describe('surface/document-hot-patch', (): void => {
  it('hot-patches pure presentation edits with zero extra DQE queries and preserves filter, pagination, tab, and group state', async (): Promise<void> => {
    const h = createHarness();
    const { gateway, queries, getCandidateCalls } = createCountingGateway();
    const initialDoc = createQueryDocument();
    const emit = (event: RuntimeViewEvent): number => h.events.push(event);

    applyDocument(h.lifecycle, initialDoc, gateway, emit);
    await waitUntilReady(h.getState);

    const initialSession = h.lifecycle.currentSession;
    const initialStream = h.lifecycle.currentStream;

    // User interacts with filter, table pagination, tab, and section group.
    const regionFilter = h.getState().declarations.find((f): boolean => f.id === 'region');
    expect(regionFilter?.type).toBe('dimension');
    if (regionFilter?.type !== 'dimension') {
      return;
    }
    h.lifecycle.writeDimension(regionFilter, ['华东']);
    await expect.poll((): boolean => h.getState().snapshots.get('orders')?.status === 'ready').toBe(true);

    const readyBefore = h.getState().pageState;
    expect(readyBefore.phase).toBe('ready');
    if (readyBefore.phase !== 'ready') {
      return;
    }
    const tableBefore = readyBefore.page.sections[1].components[0] as TableComponent;
    const controller = requiredFixture(h.lifecycle.currentTableController, 'active table controller');
    controller.page(tableBefore, 1);
    await expect
      .poll((): boolean => h.getState().snapshots.get('orders')?.status === 'ready')
      .toBe(true);
    function selectDetailTabAndGroup(): void {
      h.lifecycle.selectTab('tabs-1', 'tab-b');
      h.lifecycle.selectGroup('grp-alt');

      expect(h.getState().tableViews['tbl-1']?.pageIndex).toBe(1);
      expect(h.getState().tabSelections['tabs-1']).toBe('tab-b');
      expect(h.getState().selectedGroup).toBe('grp-alt');
    }
    selectDetailTabAndGroup();

    const queriesBeforeHotPatch = queries.length;
    const candidateCallsBeforeHotPatch = getCandidateCalls();

    const patchedDoc = patchPresentation(initialDoc);
    applyDocument(h.lifecycle, patchedDoc, gateway, emit);

    // 0 additional DQE requests, 0 candidate reloads, same live session & stream, detail overlay closed.
    expect(queries.length).toBe(queriesBeforeHotPatch);
    expect(getCandidateCalls()).toBe(candidateCallsBeforeHotPatch);
    expect(h.closeDetail).toHaveBeenCalledWith(false);
    expect(h.lifecycle.currentSession).toBe(initialSession);
    expect(h.lifecycle.currentStream).toBe(initialStream);

    // Preserved user state.
    expect(h.getState().filterValues.get('region')).toEqual({
      type: 'dimension',
      dimension: 'region',
      values: ['华东'],
    });
    expect(h.getState().tableViews['tbl-1']?.pageIndex).toBe(1);
    expect(h.getState().tabSelections['tabs-1']).toBe('tab-b');
    expect(h.getState().selectedGroup).toBe('grp-alt');

    // Rendered page state reflects the new pure-presentation edits immediately.
    const readyAfter = h.getState().pageState;
    expect(readyAfter.phase).toBe('ready');
    if (readyAfter.phase !== 'ready') {
      return;
    }
    function expectPatchedTable(page: Page): void {
      expect(page.meta?.title).toBe('热更新后的标题');
      expect(page.sections.map((section): string => section.id)).toEqual([
        'sec-table',
        'sec-kpi',
        'sec-notes',
      ]);
      expect(page.sections[0].title).toBe('调整后的明细分区');
      const updatedTable = page.sections[0].components[0] as TableComponent;
      expect(updatedTable.props.title).toBe('新版订单表');
      expect(updatedTable.props.columns).toEqual([
        { field: 'amount', title: '金额（元）', width: 180 },
        { field: 'orderId', title: '单号', width: 150 },
      ]);
    }
    expectPatchedTable(readyAfter.page);

    // Subsequent filter edits keep the hot-patched presentation instead of reverting.
    h.lifecycle.writeDimension(regionFilter, ['华南']);
    await expect.poll((): boolean => queries.length > queriesBeforeHotPatch).toBe(true);
    const afterNextFilter = h.getState().pageState;
    expect(afterNextFilter.phase).toBe('ready');
    if (afterNextFilter.phase === 'ready') {
      expect(afterNextFilter.page.meta?.title).toBe('热更新后的标题');
      expect(afterNextFilter.page.sections.map((section): string => section.id)).toEqual([
        'sec-table',
        'sec-kpi',
        'sec-notes',
      ]);
    }

    h.lifecycle.dispose();
  });

  it('rebuilds session and re-queries when dataSources, filters, component type/data, or dataGateway change', async (): Promise<void> => {
    const h = createHarness();
    const { gateway, queries } = createCountingGateway();
    const baseDoc = createQueryDocument();
    const emit = (event: RuntimeViewEvent): number => h.events.push(event);

    applyDocument(h.lifecycle, baseDoc, gateway, emit);
    await waitUntilReady(h.getState);

    // 1. Changing dataSources triggers full rebuild and new DQE queries.
    const dsSession = h.lifecycle.currentSession;
    const dsQueries = queries.length;
    const changedDsDoc = structuredClone(baseDoc);
    changedDsDoc.dataSources.summary.fields.totalAmount.queryField = 'net_total_amount';
    changedDsDoc.dataSources.summary.source.query.body.dsl_list[0].output_metrics = [
      'net_total_amount',
    ];

    applyDocument(h.lifecycle, changedDsDoc, gateway, emit);
    await waitUntilReady(h.getState);
    expect(h.lifecycle.currentSession).toBeGreaterThan(dsSession);
    expect(queries.length).toBeGreaterThan(dsQueries);

    // 2. Changing filters triggers full rebuild.
    const filterSession = h.lifecycle.currentSession;
    const filterQueries = queries.length;
    const changedFilterDoc = structuredClone(changedDsDoc);
    changedFilterDoc.filters[0].default = ['华南'];

    applyDocument(h.lifecycle, changedFilterDoc, gateway, emit);
    await waitUntilReady(h.getState);
    expect(h.lifecycle.currentSession).toBeGreaterThan(filterSession);
    expect(queries.length).toBeGreaterThan(filterQueries);

    // 3. Changing component data binding or type triggers full rebuild.
    const compSession = h.lifecycle.currentSession;
    const changedCompDoc = structuredClone(changedFilterDoc);
    changedCompDoc.sections[0].components[0] = {
      id: 'kpi-1',
      type: 'text',
      layout: { span: 6 },
      props: { body: '替换为文本' },
    } as never;

    applyDocument(h.lifecycle, changedCompDoc, gateway, emit);
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);
    expect(h.lifecycle.currentSession).toBeGreaterThan(compSession);

    // 4. Swapping dataGateway instance triggers full rebuild against the new gateway.
    const gwSession = h.lifecycle.currentSession;
    const second = createCountingGateway();
    applyDocument(h.lifecycle, changedCompDoc, second.gateway, emit);
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && second.queries.length > 0)
      .toBe(true);
    expect(h.lifecycle.currentSession).toBeGreaterThan(gwSession);

    // 5. Replacing navigation adapter triggers full rebuild so URL cleanup re-runs.
    const navSession = h.lifecycle.currentSession;
    h.lifecycle.applySessionInput(
      {
        document: changedCompDoc,
        dataGateway: second.gateway,
        initialSearch: '',
        pageRevisionId: 'rev-1',
        execution: undefined,
      },
      { replaceSearch: vi.fn() },
      emit,
    );
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);
    expect(h.lifecycle.currentSession).toBeGreaterThan(navSession);

    h.lifecycle.dispose();
  });

  it('falls back to invalid error state when an invalid document arrives after ready', async (): Promise<void> => {
    const h = createHarness();
    const { gateway } = createCountingGateway();
    const baseDoc = createQueryDocument();
    const emit = (event: RuntimeViewEvent): number => h.events.push(event);

    applyDocument(h.lifecycle, baseDoc, gateway, emit);
    await waitUntilReady(h.getState);

    const invalidDoc = {
      schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
      id: 'hot-patch-demo',
      sections: [],
    };
    applyDocument(h.lifecycle, invalidDoc, gateway, emit);
    await expect.poll((): SurfaceLifecycleSnapshot['pageState']['phase'] => h.getState().pageState.phase).toBe('invalid');
    expect(h.events.some((event): boolean => event.type === 'invalid')).toBe(true);

    h.lifecycle.dispose();
  });

  it('reordering iocHeader controls and tabContainer tabs hot-patches without extra DQE queries', async (): Promise<void> => {
    const h = createHarness();
    const { gateway, queries } = createCountingGateway();
    const baseDoc = createQueryDocument();
    const { sectionGroups: _unusedGroups, ...baseWithoutGroups } = baseDoc;
    const withHeader: PageDocument = {
      ...baseWithoutGroups,
      filters: [
        {
          id: 'biz-area',
          type: 'dimension',
          dimension: 'region',
          label: '业务片区',
          default: ['华北'],
        },
      ],
      dataSources: {
        ...baseWithoutGroups.dataSources,
        orders: {
          ...baseWithoutGroups.dataSources.orders,
          source: {
            ...baseWithoutGroups.dataSources.orders.source,
            query: {
              ...baseWithoutGroups.dataSources.orders.source.query,
              filterBindings: { 'biz-area': { target: 'dimension', queryField: 'region' } },
            },
          },
        },
        summary: {
          ...baseWithoutGroups.dataSources.summary,
          source: {
            ...baseWithoutGroups.dataSources.summary.source,
            query: {
              ...baseWithoutGroups.dataSources.summary.source.query,
              filterBindings: { 'biz-area': { target: 'dimension', queryField: 'region' } },
            },
          },
        },
      },
      sections: [
        {
          id: 'header-sec',
          container: 'plain',
          components: [
            {
              id: 'main-header',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: '热更新页头' },
                components: [
                  { id: 'ctrl-period', type: 'periodFilter' },
                  { id: 'ctrl-area', type: 'filterControl', props: { filterId: 'biz-area' } },
                  { id: 'ctrl-key', type: 'keyOfficeFilter' },
                ],
              },
            },
          ],
        },
        ...baseDoc.sections,
      ],
    };
    expect(validate(withHeader)).toEqual([]);
    const emit = (event: RuntimeViewEvent): number => h.events.push(event);
    applyDocument(h.lifecycle, withHeader, gateway, emit);
    await waitUntilReady(h.getState);
    const initialSession = h.lifecycle.currentSession;
    const initialQueryCount = queries.length;

    const reordered = structuredClone(withHeader) as unknown as {
      sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    };
    const headerComps = reordered.sections[0].components[0].props.components as unknown[];
    reordered.sections[0].components[0].props.components = [
      headerComps[1],
      headerComps[2],
      headerComps[0],
    ];
    const tabs = reordered.sections[1].components[1].props.tabs as unknown[];
    reordered.sections[1].components[1].props.tabs = [tabs[1], tabs[0]];

    applyDocument(h.lifecycle, reordered as unknown as PageDocument, gateway, emit);
    expect(h.lifecycle.currentSession).toBe(initialSession);
    expect(queries.length).toBe(initialQueryCount);

    h.lifecycle.dispose();
  });

  it('NAV-URL-06 keeps session when encoding or host params change; restarts on filter change', async (): Promise<void> => {
    const h = createHarness();
    const { gateway, queries } = createCountingGateway();
    const baseDoc = createQueryDocument();
    const emit = (event: RuntimeViewEvent): number => h.events.push(event);
    const replaceSearch = vi.fn<NonNullable<RuntimeNavigation['replaceSearch']>>();
    const navigation: RuntimeNavigation = { replaceSearch };

    await verifyInitialSessionAndHostParams(h, {
      gateway,
      queries,
      baseDoc,
      emit,
      navigation,
    });
    await verifyRevisedAndTenantSessions(h, {
      gateway,
      queries,
      baseDoc,
      emit,
      replaceSearch,
    });

    // 3. Changing an actual page-declared filter value still restarts the session.
    const revisedNav = { replaceSearch };
    h.lifecycle.applySessionInput(
      {
        document: baseDoc,
        dataGateway: gateway,
        initialSearch: '?region=华南&assistantOpen=true',
        pageRevisionId: 'rev-revised',
        execution: undefined,
      },
      revisedNav,
      emit,
    );
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);
    expect(h.lifecycle.currentSession).toBeGreaterThan(1);

    h.lifecycle.dispose();
  });
});

interface SessionHotPatchFixture {
  gateway: ReturnType<typeof createCountingGateway>['gateway'];
  queries: ReturnType<typeof createCountingGateway>['queries'];
  baseDoc: ReturnType<typeof createQueryDocument>;
  emit: (event: RuntimeViewEvent) => number;
  navigation?: RuntimeNavigation;
  replaceSearch?: Mock<NonNullable<RuntimeNavigation['replaceSearch']>>;
}

async function verifyInitialSessionAndHostParams(
  h: ReturnType<typeof createHarness>,
  ctx: SessionHotPatchFixture,
): Promise<void> {
  const { gateway, queries, baseDoc, emit, navigation } = ctx;
  h.lifecycle.applySessionInput(
    {
      document: baseDoc,
      dataGateway: gateway,
      initialSearch: '?region=华北',
      pageRevisionId: 'rev-1',
      execution: undefined,
    },
    navigation,
    emit,
  );
  await waitUntilReady(h.getState);
  const initialSession = h.lifecycle.currentSession;
  const initialQueryCount = queries.length;

  // 1. Encoding-only difference (`华北` vs `%E5%8D%8E%E5%8C%97`) must not restart the session.
  h.lifecycle.applySessionInput(
    {
      document: baseDoc,
      dataGateway: gateway,
      initialSearch: '?region=%E5%8D%8E%E5%8C%97',
      pageRevisionId: 'rev-1',
      execution: undefined,
    },
    navigation,
    emit,
  );
  expect(h.lifecycle.currentSession).toBe(initialSession);
  expect(queries.length).toBe(initialQueryCount);

  // 2. Host toggling an unknown param (`assistantOpen=true`) keeps session alive.
  h.lifecycle.applySessionInput(
    {
      document: baseDoc,
      dataGateway: gateway,
      initialSearch: '?region=华北&assistantOpen=true',
      pageRevisionId: 'rev-1',
      execution: undefined,
    },
    navigation,
    emit,
  );
  expect(h.lifecycle.currentSession).toBe(initialSession);
  expect(queries.length).toBe(initialQueryCount);
  expect(h.urlSync.getSessionSearch()).toContain('assistantOpen=true');

  // 2b. Cloned document arriving with URL feedback matching active sessionSearch hot-patches instead of restarting.
  h.urlSync.setSessionSearch('region=华北&assistantOpen=true');
  const clonedDoc = structuredClone(baseDoc);
  clonedDoc.meta.title = '克隆标题';
  h.lifecycle.applySessionInput(
    {
      document: clonedDoc,
      dataGateway: gateway,
      initialSearch: '?assistantOpen=true&region=%E5%8D%8E%E5%8C%97',
      pageRevisionId: 'rev-1',
      execution: undefined,
    },
    navigation,
    emit,
  );
  expect(h.lifecycle.currentSession).toBe(initialSession);
  expect(queries.length).toBe(initialQueryCount);
}

async function verifyRevisedAndTenantSessions(
  h: ReturnType<typeof createHarness>,
  ctx: SessionHotPatchFixture,
): Promise<void> {
  const { gateway, queries, baseDoc, emit, replaceSearch } = ctx;
  // 2c. After a revision rebuild, the session is kept when incoming search matches sessionSearch.
  const revisedNav = { replaceSearch };
  h.lifecycle.applySessionInput(
    {
      document: baseDoc,
      dataGateway: gateway,
      initialSearch: '?region=华北',
      pageRevisionId: 'rev-revised',
      execution: undefined,
    },
    revisedNav,
    emit,
  );
  await expect
    .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
    .toBe(true);
  const revisedSession = h.lifecycle.currentSession;
  const revisedQueryCount = queries.length;
  h.urlSync.setSessionSearch('region=%E5%8D%8E%E4%B8%9C');
  h.lifecycle.applySessionInput(
    {
      document: baseDoc,
      dataGateway: gateway,
      initialSearch: '?region=华东',
      pageRevisionId: 'rev-revised',
      execution: undefined,
    },
    revisedNav,
    emit,
  );
  expect(h.lifecycle.currentSession).toBe(revisedSession);
  expect(queries.length).toBe(revisedQueryCount);

  // 2d. External host param changes keep the session and every host key stays in sessionSearch.
  const tenantNav = { replaceSearch };
  h.lifecycle.applySessionInput(
    {
      document: baseDoc,
      dataGateway: gateway,
      initialSearch: '?region=华东&tenant=t1',
      pageRevisionId: 'rev-tenant',
      execution: undefined,
    },
    tenantNav,
    emit,
  );
  await expect
    .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
    .toBe(true);
  const tenantSession = h.lifecycle.currentSession;
  const tenantQueryCount = queries.length;
  replaceSearch?.mockClear();
  h.lifecycle.applySessionInput(
    {
      document: structuredClone(baseDoc),
      dataGateway: gateway,
      initialSearch: '?region=华东&tenant=t2&external=drop',
      pageRevisionId: 'rev-tenant',
      execution: undefined,
    },
    { replaceSearch: vi.fn() },
    emit,
  );
  expect(h.lifecycle.currentSession).toBe(tenantSession);
  expect(queries.length).toBe(tenantQueryCount);
  // floor-allow: 用户确认移除严格模式（2026-12-14）
  expect(h.urlSync.getSessionSearch()).toBe('region=%E5%8D%8E%E4%B8%9C&tenant=t2&external=drop');

  // 2e. After clearing a filter to an empty sessionSearch, external host param changes still keep the session alive.
  h.urlSync.setSessionSearch('');
  h.lifecycle.applySessionInput(
    {
      document: structuredClone(baseDoc),
      dataGateway: gateway,
      initialSearch: '?tenant=t3',
      pageRevisionId: 'rev-tenant',
      execution: undefined,
    },
    { replaceSearch: vi.fn() },
    emit,
  );
  expect(h.lifecycle.currentSession).toBe(tenantSession);
  expect(queries.length).toBe(tenantQueryCount);
}
