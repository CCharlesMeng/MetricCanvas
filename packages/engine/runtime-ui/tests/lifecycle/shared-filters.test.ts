import { type RuntimeDataGateway, withOperationMapRegion } from '@metriccanvas/data-execution';
import { type PageDocument, supportedVersions } from '@metriccanvas/page';
import type { EffectiveQuery, FilterDeclaration } from '@metriccanvas/page/internal';
import { describe, expect, it, type Mock, vi } from 'vitest';
import type { DisplaySnapshot } from '../../../runtime/src';
import { createHeaderSharedState } from '../../src/header-shared-state';
import type { RuntimeNavigation, RuntimeViewEvent } from '../../src/types';
import { createLifecycleHarness, validInlineDocument } from './harness';
import type { FilterValue } from '@metriccanvas/data-execution/runtime';
import { type FixtureBatch, type FixtureValues, requiredFixture } from '../../../runtime/tests/required-fixture';

type FilterChange = Extract<RuntimeViewEvent, { type: 'filter-change' }>;

interface ChildCandidate<Level extends string, Parent extends string> {
  value: string;
  label: string;
  level: Level;
  parent: { level: Parent; value: string };
}

interface OfficeFacts {
  displayInputs: {
    getSnapshot: () => DisplaySnapshot;
    subscribe: (run: (snapshot: DisplaySnapshot) => void) => () => boolean;
  };
  setSelection: (search: string, revision?: number) => void;
}

type PeriodRows = FixtureBatch<{ name: string; date: string }>;
type MetricRows = FixtureBatch<{ amount: number }>;
type OrganizationRows = FixtureBatch<{ org: string; amount: number }>;

function makeFinalizationGateway(): RuntimeDataGateway {
  return {
    finalizationSource: {
      nameField: '名称',
      dateField: '截止日期',
      body: {
        dsl_list: [
          {
            output_dims: ['名称', '截止日期'],
            output_metrics: [],
            filter: { dims: [], metrics: [] },
          },
        ] as [
          {
            output_dims: string[];
            output_metrics: string[];
            filter: { dims: never[]; metrics: never[] };
          },
        ],
      },
    },
    async fetchData(query: EffectiveQuery): Promise<PeriodRows | MetricRows> {
      const dims = query.body.dsl_list[0]?.output_dims;
      if (Array.isArray(dims) && dims.includes('名称')) {
        return { rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 };
      }
      return { rows: [{ amount: 99 }], totalCount: 1 };
    },
  };
}

function makeFinalizationDoc(): Record<string, unknown> {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'current version'),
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
        fields: {
          amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['金额'],
                  filter: {
                    time: { period: 'month', is_aggregate: false },
                    dims: [],
                    metrics: [],
                  },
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

function makeFilterGroupFinalizationDoc(): Record<string, unknown> {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'current version'),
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
        fields: {
          amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['金额'],
                  filter: {
                    time: { period: 'month', is_aggregate: false },
                    dims: [],
                    metrics: [],
                  },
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
            props: {
              filterId: 'site',
              options: [
                { label: '国内', value: '国内' },
                { label: '海外', value: '海外' },
              ],
            },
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
}

interface SharedHeaderDocOptions {
  standardControls?: boolean;
  periodId?: string;
  keyId?: string;
  custId: string;
  custOptions: string[];
}

function makeSharedHeaderDataSources(
  opts: SharedHeaderDocOptions,
): PageDocument['dataSources'] {
  return {
    sales: {
      fields: {
        amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
      },
      source: {
        type: 'query',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: [],
                output_metrics: ['金额'],
                filter: {
                  time: { period: 'month', is_aggregate: false },
                  dims: [],
                  metrics: [],
                },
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
  };
}

function makeSharedHeaderDoc(id: string, opts: SharedHeaderDocOptions): PageDocument {
  const filters: FilterDeclaration[] = [
    ...(opts.standardControls
      ? []
      : ([
          {
            id: opts.periodId ?? 'period',
            type: 'timeRange',
            display: 'period',
            precision: 'date',
            label: '统计期间',
            required: true,
            default: { mode: 'month' },
          },
          {
            id: opts.keyId ?? 'key-office',
            type: 'boolean',
            label: '重点国代',
            default: false,
          },
        ] satisfies FilterDeclaration[])),
    {
      id: opts.custId,
      type: 'dimension',
      dimension: 'customerCategory',
      label: '客户分类',
      options: opts.custOptions.map((v): { value: string; label: string } => ({
        value: v,
        label: v,
      })),
    },
  ];
  const headerComponents = opts.standardControls
    ? [
        { id: 'c-key', type: 'keyOfficeFilter' as const },
        { id: 'c-period', type: 'periodFilter' as const, props: { precision: 'month' as const } },
        { id: 'c-cust', type: 'filterControl' as const, props: { filterId: opts.custId } },
      ]
    : [
        {
          id: 'c-key',
          type: 'filterControl' as const,
          props: { filterId: opts.keyId ?? 'key-office' },
        },
        {
          id: 'c-period',
          type: 'filterControl' as const,
          props: { filterId: opts.periodId ?? 'period' },
        },
        { id: 'c-cust', type: 'filterControl' as const, props: { filterId: opts.custId } },
      ];
  return {
    schemaVersion: '6.148',
    id,
    layout: 'dashboard',
    meta: { title: id },
    filters,
    dataSources: makeSharedHeaderDataSources(opts),
    sections: [
      {
        id: 's1',
        components: [
          {
            id: 'hdr',
            type: 'iocHeader',
            layout: { span: 12 },
            props: { identity: { title: id }, components: headerComponents },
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
  };
}

function makeOfficeRegionDoc(id: string, officeNavigateHref?: string): PageDocument {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'current version'),
    id,
    layout: 'dashboard',
    meta: { title: id },
    dataSources: {
      sales: {
        fields: {
          amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                { output_dims: [], output_metrics: ['金额'], filter: { dims: [], metrics: [] } },
              ],
            },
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
                  ...(officeNavigateHref
                    ? { props: { officeNavigate: { href: officeNavigateHref } } }
                    : {}),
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
  };
}

function makeOfficeRegionGateway(
  offices: Array<{ dept: string; office: string }>,
): { gateway: RuntimeDataGateway; queries: Array<EffectiveQuery['filterValues']> } {
  const queries: Array<EffectiveQuery['filterValues']> = [];
  const depts = [...new Set(offices.map((o): string => o.dept))];
  const allCandidates = [
    { value: '全球', label: '全球', level: 'geo' as const },
    ...depts.map((dept): ChildCandidate<'region-dept', 'geo'> => ({
      value: dept,
      label: dept,
      level: 'region-dept' as const,
      parent: { level: 'geo' as const, value: '全球' },
    })),
    ...offices.map(({ dept, office }): ChildCandidate<'office', 'region-dept'> => ({
      value: office,
      label: office,
      level: 'office' as const,
      parent: { level: 'region-dept' as const, value: dept },
    })),
  ];
  const gateway = withOperationMapRegion(
    {
      async fetchData(query: EffectiveQuery): Promise<FixtureBatch<{ amount: number }>> {
        queries.push(query.filterValues);
        return { rows: [{ amount: 100 }], totalCount: 1 };
      },
    },
    {
      async fetchRegionCandidates(): Promise<{ kind: 'values'; candidates: typeof allCandidates }> {
        return { kind: 'values', candidates: allCandidates };
      },
    },
  );
  return { gateway, queries };
}

function makeOfficeMapSyncDoc(): PageDocument {
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'current version'),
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
                  filter: {
                    time: { period: 'month', is_aggregate: true },
                    dims: [],
                    metrics: [],
                  },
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
}

function makeOfficeFacts(initialSearch: string): OfficeFacts {
  const listeners = new Set<(snapshot: DisplaySnapshot) => void>();
  const resolve = (search: string, revision?: number): DisplaySnapshot => {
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
  let snapshot = resolve(initialSearch);
  return {
    displayInputs: {
      getSnapshot: (): DisplaySnapshot => snapshot,
      subscribe: (run: (next: DisplaySnapshot) => void): () => boolean => {
        listeners.add(run);
        return (): boolean => listeners.delete(run);
      },
    },
    setSelection: (search: string, revision?: number): void => {
      snapshot = resolve(search, revision);
      for (const run of listeners) {
        run(snapshot);
      }
    },
  };
}

interface OfficeMapCandidate {
  level: 'geo' | 'region-dept' | 'office';
  value: string;
  label: string;
  disabled?: boolean;
  parent?: { level: 'region-dept'; value: string };
}

function makeOfficeMapGateway(
  candidates: OfficeMapCandidate[],
  delayFinalization?: Promise<void>,
): RuntimeDataGateway {
  return withOperationMapRegion(
    {
      finalizationSource: {
        nameField: '名称',
        dateField: '截止日期',
        body: {
          dsl_list: [
            {
              output_dims: ['名称', '截止日期'],
              output_metrics: [],
              filter: { dims: [], metrics: [] },
            },
          ],
        },
      },
      async fetchData(query: EffectiveQuery): Promise<PeriodRows | OrganizationRows> {
        const dims = query.body.dsl_list[0]?.output_dims;
        if (Array.isArray(dims) && dims.includes('名称')) {
          if (delayFinalization) {
            await delayFinalization;
          }
          return { rows: [{ name: '行权规范', date: '2026-11-15' }], totalCount: 1 };
        }
        return { rows: [{ org: '上海代表处', amount: 100 }], totalCount: 1 };
      },
    },
    {
      async fetchRegionCandidates(request): Promise<FixtureValues<OfficeMapCandidate>> {
        return { kind: 'values', candidates: request.level === 'geo' ? [] : candidates };
      },
    },
  );
}

describe('surface/page-lifecycle', (): void => {
  it('skips redundant replaceSearch when finalization completes URL period, and resets gates on switch', async (): Promise<void> => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const finalizationDoc = makeFinalizationDoc();
    const gateway = makeFinalizationGateway();

    const emit = (e: RuntimeViewEvent): number => h.events.push(e);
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
    await expect
      .poll((): boolean => h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'finalization-no-loop'))
      .toBe(true);

    // Finalization restored the exact same period already in the URL: no replaceSearch loop, no detail close, filter-change still syncs revision.
    expect(replaceSearch).not.toHaveBeenCalled();
    // Only initial resetForNewSession, never triggered again by completePreparation.
    expect(h.closeDetail).toHaveBeenCalledTimes(1);
    expect(h.events.filter((e): e is FilterChange => e.type === 'filter-change').at(-1)).toMatchObject({
      filterRevision: 1,
    });

    // Cross-page switch immediately clears stale blocked/preparing filter gates from the previous page.
    requiredFixture(h.lifecycle.currentFilterState, 'active filters').preparing('mtime', true);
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
    await expect
      .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
      .toBe(true);
    h.lifecycle.dispose();
  });

  it('does not write replaceSearch when async finalization defaults resolve on an empty URL, and still emits filter-change', async (): Promise<void> => {
    const replaceSearch = vi.fn();
    const navigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const docWithFilterGroup = makeFilterGroupFinalizationDoc();
    const gateway = makeFinalizationGateway();

    const emit = (e: RuntimeViewEvent): number => h.events.push(e);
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
    await expect
      .poll((): boolean => h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'finalization-empty-url'))
      .toBe(true);

    // Default finalization initialization must not write replaceSearch or dump untouched filterGroup defaults into URL.
    expect(replaceSearch).not.toHaveBeenCalled();
    const lastFilterEvent = h.events.filter((e): e is FilterChange => e.type === 'filter-change').at(-1);
    expect(lastFilterEvent).toMatchObject({ filterRevision: 1 });
    expect(lastFilterEvent?.type === 'filter-change' && lastFilterEvent.search).toContain(
      'mtime=month%3A2026-11',
    );
    expect(lastFilterEvent?.type === 'filter-change' && lastFilterEvent.search).not.toContain(
      'site=',
    );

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

  it('NAV-URL-07 shares user IOC header filters across pages without replaceSearch and cleans up state', async (): Promise<void> => {
    const replaceSearch = vi.fn<NonNullable<RuntimeNavigation['replaceSearch']>>();
    const navigation: RuntimeNavigation = { replaceSearch };
    const h = createLifecycleHarness({ navigation });
    const gateway1 = {
      async fetchData(): Promise<FixtureBatch<{ amount: number }>> {
        return { rows: [{ amount: 10 }], totalCount: 1 };
      },
    };
    const gateway2 = {
      async fetchData(): Promise<FixtureBatch<{ amount: number }>> {
        return { rows: [{ amount: 20 }], totalCount: 1 };
      },
    };
    const pageA = makeSharedHeaderDoc('shared-page-a', {
      periodId: 'period',
      keyId: 'key-office',
      custId: 'customer-class',
      custOptions: ['战略NA', '商业客户'],
    });
    const pageB = makeSharedHeaderDoc('shared-page-b', {
      standardControls: true,
      custId: 'customer-category',
      custOptions: ['战略NA', '卓越NA'],
    });
    const emit = (e: RuntimeViewEvent): number => h.events.push(e);

    await verifySharedHeaderCrossPageTransfer({
      h,
      navigation,
      replaceSearch,
      gateway1,
      pageA,
      pageB,
      emit,
    });
    await verifySharedHeaderGuardrailsAndCleanup({
      h,
      navigation,
      gateway1,
      gateway2,
      pageA,
      pageB,
      emit,
    });
  });

  it('syncs IOC representative office across pages, backfills parentDept, and unblocks unauthorized offices', async (): Promise<void> => {
    const replaceSearch = vi.fn<NonNullable<RuntimeNavigation['replaceSearch']>>();
    const navigation: RuntimeNavigation = { replaceSearch };
    const full = makeOfficeRegionGateway([
      { dept: '欧洲地区部', office: '德国代表处' },
      { dept: '中国地区部', office: '北京代表处' },
    ]);
    const chinaOnly = makeOfficeRegionGateway([{ dept: '中国地区部', office: '北京代表处' }]);
    const shared = createHeaderSharedState();

    await verifyOfficeBackfillAndInheritance(navigation, replaceSearch, full, shared);
    await verifyUnauthorizedOfficeFallback(navigation, chinaOnly, shared);
    shared.dispose();
  });

  it('keeps rep-office in filter-change events across shared-state init and async finalization without writing replaceSearch', async (): Promise<void> => {
    const replaceSearch = vi.fn<NonNullable<RuntimeNavigation['replaceSearch']>>();
    const navigation: RuntimeNavigation = { replaceSearch };
    const doc = makeOfficeMapSyncDoc();

    await verifySharedOfficeFinalizationSync(doc, navigation, replaceSearch);
    await verifySingleOfficeFinalizationSync(doc, navigation, replaceSearch);
  });
});

interface SharedHeaderTransferContext {
  h: ReturnType<typeof createLifecycleHarness>;
  navigation: RuntimeNavigation;
  replaceSearch: Mock<NonNullable<RuntimeNavigation['replaceSearch']>>;
  gateway1: RuntimeDataGateway;
  pageA: PageDocument;
  pageB: PageDocument;
  emit: (e: RuntimeViewEvent) => number;
}

async function verifySharedHeaderCrossPageTransfer(ctx: SharedHeaderTransferContext): Promise<void> {
  const { h, navigation, replaceSearch, gateway1, pageA, pageB, emit } = ctx;
  // 1. Mount Page A on empty URL: defaults must NOT populate shared slots.
  h.lifecycle.applySessionInput(
    {
      document: pageA,
      dataGateway: gateway1,
      initialSearch: '',
      pageRevisionId: 'r1',
      execution: undefined,
    },
    navigation,
    emit,
  );
  await expect
    .poll((): boolean => h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'shared-page-a'))
    .toBe(true);
  expect(h.lifecycle.currentHeaderSharedState.size).toBe(0);

  // 2. User edits period, key-office, and customer-class on Page A.
  requiredFixture(h.lifecycle.currentFilterState, 'active filters').write('key-office', {
    type: 'boolean',
    value: true,
  });
  h.lifecycle.writeTimeRange('period', {
    from: '2026-09-01',
    to: '2026-09-30',
    selection: { mode: 'month', value: '2026-09' },
  } as Parameters<typeof h.lifecycle.writeTimeRange>[1]);
  const custDeclA = h.getState().declarations.find((d): boolean => d.id === 'customer-class');
  if (custDeclA?.type === 'dimension') {
    h.lifecycle.writeDimension(custDeclA, ['战略NA', '商业客户']);
  }
  expect(h.lifecycle.currentHeaderSharedState.size).toBe(3);

  // 3. Cross-page switch to Page B (6.148 standard periodFilter + keyOfficeFilter) on empty URL:
  // inherits adapted period (month), keyOffice (key-national-only=true), and intersected customer-category (['战略NA']) with ZERO replaceSearch!
  replaceSearch.mockClear();
  h.lifecycle.applySessionInput(
    {
      document: pageB,
      dataGateway: gateway1,
      initialSearch: '',
      pageRevisionId: 'r2',
      execution: undefined,
    },
    navigation,
    emit,
  );
  await expect
    .poll((): boolean => h.events.some((e): boolean => e.type === 'ready' && e.pageId === 'shared-page-b'))
    .toBe(true);
  expect(replaceSearch).not.toHaveBeenCalled();
  expect(h.getState().filterValues.get('key-national-only')).toEqual({
    type: 'boolean',
    value: true,
  });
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
}

async function verifySharedHeaderGuardrailsAndCleanup(
  ctx: Omit<SharedHeaderTransferContext, 'replaceSearch'> & { gateway2: RuntimeDataGateway },
): Promise<void> {
  const { h, navigation, gateway1, gateway2, pageA, pageB, emit } = ctx;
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
    .poll((): FilterValue | undefined => h.getState().filterValues.get('customer-category'))
    .toEqual({ type: 'dimension', dimension: 'customerCategory', values: ['卓越NA'] });
  expect(h.lifecycle.currentHeaderSharedState.get('dim:customerCategory')).toEqual({
    kind: 'dimension',
    values: ['卓越NA'],
  });

  // 5. URL Guardrail 2: Same-page back to empty URL does NOT resurrect deleted params and clears removed slots.
  h.lifecycle.applySessionInput(
    {
      document: pageB,
      dataGateway: gateway1,
      initialSearch: '',
      pageRevisionId: 'r2',
      execution: undefined,
    },
    navigation,
    emit,
  );
  await expect.poll((): FilterValue | undefined => h.getState().filterValues.get('customer-category')).toBeUndefined();
  expect(h.lifecycle.currentHeaderSharedState.get('dim:customerCategory')).toBeUndefined();
  expect(h.lifecycle.currentHeaderSharedState.get('ioc:period')).toBeUndefined();

  // 6. Memory cleanup: switching dataGateway clears shared state; destroy() disposes owned store.
  requiredFixture(h.lifecycle.currentFilterState, 'active filters').write('key-national-only', {
    type: 'boolean',
    value: true,
  });
  expect(h.lifecycle.currentHeaderSharedState.size).toBeGreaterThan(0);
  h.lifecycle.applySessionInput(
    {
      document: pageA,
      dataGateway: gateway2,
      initialSearch: '',
      pageRevisionId: 'r3',
      execution: undefined,
    },
    navigation,
    emit,
  );
  await expect
    .poll((): boolean => h.getState().pageState.phase === 'ready' && !h.getState().initializing)
    .toBe(true);
  expect(h.lifecycle.currentHeaderSharedState.size).toBe(0);

  const ownedStore = h.lifecycle.currentHeaderSharedState;
  h.lifecycle.destroy();
  expect(ownedStore.disposed).toBe(true);
  expect(ownedStore.size).toBe(0);
}

async function verifyOfficeBackfillAndInheritance(
  navigation: RuntimeNavigation,
  replaceSearch: Mock<NonNullable<RuntimeNavigation['replaceSearch']>>,
  full: ReturnType<typeof makeOfficeRegionGateway>,
  shared: ReturnType<typeof createHeaderSharedState>,
): Promise<void> {
  const h1 = createLifecycleHarness({ navigation, headerSharedState: shared });
  const emit1 = (e: RuntimeViewEvent): number => h1.events.push(e);

  // 1. Detail page entered via ?rep-office=德国代表处 backfills parentDept once candidates arrive.
  h1.lifecycle.applySessionInput(
    {
      document: makeOfficeRegionDoc('detail-office'),
      dataGateway: full.gateway,
      initialSearch: '?rep-office=%E5%BE%B7%E5%9B%BD%E4%BB%A3%E8%A1%A8%E5%A4%84',
      pageRevisionId: 'r1',
      execution: undefined,
    },
    navigation,
    emit1,
  );
  await expect.poll((): boolean => h1.getState().snapshots.get('sales')?.status === 'ready').toBe(true);
  expect(shared.get('ioc:region')).toEqual({
    kind: 'region',
    value: '德国代表处',
    level: 'office',
    parentDept: '欧洲地区部',
  });

  // 2. Switching to a normal IOC page inherits 德国代表处 and queries with 代表处=['德国代表处'] with 0 replaceSearch.
  full.queries.length = 0;
  replaceSearch.mockClear();
  h1.lifecycle.applySessionInput(
    {
      document: makeOfficeRegionDoc('normal-target'),
      dataGateway: full.gateway,
      initialSearch: '',
      pageRevisionId: 'r2',
      execution: undefined,
    },
    navigation,
    emit1,
  );
  await expect
    .poll((): boolean => {
      const s = h1.getState();
      return (
        s.pageState.phase === 'ready' &&
        s.pageState.page.id === 'normal-target' &&
        s.snapshots.get('sales')?.status === 'ready'
      );
    })
    .toBe(true);
  expect(replaceSearch).not.toHaveBeenCalled();
  expect(h1.getState().filterValues.get('region')).toEqual({
    type: 'dimension',
    dimension: 'rep-office-code',
    level: 'office',
    values: ['德国代表处'],
  });
  expect(full.queries.at(-1)).toContainEqual({
    target: 'dimension',
    queryField: '代表处',
    values: ['德国代表处'],
  });

  // 3. Switching to an officeNavigate overview page converges to parentDept (欧洲地区部) instead of dropping to 全球.
  full.queries.length = 0;
  h1.lifecycle.applySessionInput(
    {
      document: makeOfficeRegionDoc('overview-target', '/pages/office-detail'),
      dataGateway: full.gateway,
      initialSearch: '',
      pageRevisionId: 'r3',
      execution: undefined,
    },
    navigation,
    emit1,
  );
  await expect
    .poll((): boolean => {
      const s = h1.getState();
      return (
        s.pageState.phase === 'ready' &&
        s.pageState.page.id === 'overview-target' &&
        s.snapshots.get('sales')?.status === 'ready'
      );
    })
    .toBe(true);
  expect(h1.getState().filterValues.get('region')).toEqual({
    type: 'dimension',
    dimension: 'region-dept-code',
    level: 'region-dept',
    values: ['欧洲地区部'],
  });
  expect(full.queries.at(-1)).toContainEqual({
    target: 'dimension',
    queryField: '地区部',
    values: ['欧洲地区部'],
  });
  h1.lifecycle.destroy();
}

async function verifyUnauthorizedOfficeFallback(
  navigation: RuntimeNavigation,
  chinaOnly: ReturnType<typeof makeOfficeRegionGateway>,
  shared: ReturnType<typeof createHeaderSharedState>,
): Promise<void> {
  // 4. Fresh mount on a destination page where 德国代表处 is unauthorized falls back to 全球 and unblocks queries.
  const h2 = createLifecycleHarness({ navigation, headerSharedState: shared });
  h2.lifecycle.applySessionInput(
    {
      document: makeOfficeRegionDoc('china-only-target'),
      dataGateway: chinaOnly.gateway,
      initialSearch: '',
      pageRevisionId: 'r4',
      execution: undefined,
    },
    navigation,
    (e): number => h2.events.push(e),
  );
  await expect.poll((): boolean => h2.getState().snapshots.get('sales')?.status === 'ready').toBe(true);
  expect(h2.getState().blockedFilters).toEqual([]);
  expect(h2.getState().filterValues.get('region')).toEqual({
    type: 'dimension',
    dimension: 'geo-pc-code',
    level: 'geo',
    values: ['全球'],
  });
  expect(chinaOnly.queries).toHaveLength(1);
  h2.lifecycle.destroy();
}

async function verifySharedOfficeFinalizationSync(
  doc: PageDocument,
  navigation: RuntimeNavigation,
  replaceSearch: Mock<NonNullable<RuntimeNavigation['replaceSearch']>>,
): Promise<void> {
  // 1. Returning to overview with shared office on empty URL: init + finalization both carry rep-office, zero replaceSearch.
  const shared = createHeaderSharedState();
  shared.set('ioc:region', {
    kind: 'region',
    level: 'office',
    value: '上海代表处',
    parentDept: '中国地区部',
  });
  const facts1 = makeOfficeFacts('');
  const h1 = createLifecycleHarness({
    navigation,
    headerSharedState: shared,
    withPresentation: true,
  });
  const unsub1 = h1.lifecycle.subscribeDisplayInputs(facts1.displayInputs);
  const emit1 = (e: RuntimeViewEvent): void => {
    h1.events.push(e);
    if (e.type === 'filter-change') {
      facts1.setSelection(e.search, e.filterRevision);
    }
  };
  h1.lifecycle.applySessionInput(
    {
      document: doc,
      dataGateway: makeOfficeMapGateway([
        { level: 'region-dept', value: '全球', label: '全球' },
        { level: 'region-dept', value: '中国地区部', label: '中国地区部' },
        {
          level: 'office',
          value: '上海代表处',
          label: '上海代表处',
          parent: { level: 'region-dept', value: '中国地区部' },
        },
      ]),
      initialSearch: '',
      pageRevisionId: 'r-shared-office',
      execution: undefined,
    },
    navigation,
    emit1,
  );
  await expect
    .poll((): boolean => h1.events.some((e): boolean => e.type === 'ready' && e.pageId === doc.id))
    .toBe(true);
  expect(replaceSearch).not.toHaveBeenCalled();
  expect(h1.getState().sourceSnapshot?.values?.regionDepartment).toEqual({
    status: 'ready',
    value: '中国地区部',
    filterRevision: h1.getState().filterRevision,
  });
  expect(h1.getPresentation()?.component('china-map').eligible).toBe(true);
  expect(
    h1.events
      .filter(
        (e): e is Extract<RuntimeViewEvent, { type: 'filter-change' }> =>
          e.type === 'filter-change',
      )
      .every((e): boolean => new URLSearchParams(e.search).get('rep-office') === '上海代表处'),
  ).toBe(true);
  unsub1();
  h1.lifecycle.destroy();
  shared.dispose();
}

async function verifySingleOfficeFinalizationSync(
  doc: PageDocument,
  navigation: RuntimeNavigation,
  replaceSearch: Mock<NonNullable<RuntimeNavigation['replaceSearch']>>,
): Promise<void> {
  // 2. Single-office authorized user: regionDefault resolves BEFORE mtime finalization; finalization keeps rep-office in event.search.
  replaceSearch.mockClear();
  let releaseFinalization!: () => void;
  const gate = new Promise<void>((resolve): void => {
    releaseFinalization = resolve;
  });
  const facts2 = makeOfficeFacts('');
  const h2 = createLifecycleHarness({ navigation, withPresentation: true });
  const unsub2 = h2.lifecycle.subscribeDisplayInputs(facts2.displayInputs);
  const emit2 = (e: RuntimeViewEvent): void => {
    h2.events.push(e);
    if (e.type === 'filter-change') {
      facts2.setSelection(e.search, e.filterRevision);
    }
  };
  h2.lifecycle.applySessionInput(
    {
      document: doc,
      dataGateway: makeOfficeMapGateway(
        [
          { level: 'region-dept', value: '中国地区部', label: '中国地区部', disabled: true },
          {
            level: 'office',
            value: '上海代表处',
            label: '上海代表处',
            parent: { level: 'region-dept', value: '中国地区部' },
          },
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
    .poll((): string[] | undefined => {
      const region = h2.getState().filterValues.get('region');
      return region?.type === 'dimension' ? region.values : undefined;
    })
    .toEqual(['上海代表处']);
  releaseFinalization();
  await expect
    .poll((): boolean => h2.events.some((e): boolean => e.type === 'ready' && e.pageId === doc.id))
    .toBe(true);
  expect(replaceSearch).not.toHaveBeenCalled();
  expect(h2.getState().sourceSnapshot?.values?.regionDepartment).toEqual({
    status: 'ready',
    value: '中国地区部',
    filterRevision: h2.getState().filterRevision,
  });
  expect(h2.getPresentation()?.component('china-map').eligible).toBe(true);
  unsub2();
  h2.lifecycle.destroy();
}
