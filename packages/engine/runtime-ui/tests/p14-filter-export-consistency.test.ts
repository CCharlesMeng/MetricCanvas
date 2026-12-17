import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Page, type PageDocument, parsePage, supportedVersions } from '@metriccanvas/page';
import type { EffectiveQuery, TableComponent } from '@metriccanvas/page/internal';
import type {
  DataGatewayResult,
  DisplaySnapshot,
  FilterValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../runtime/src';
import * as filterNormalize from '../../runtime/src/filter-state/normalize';
import * as filterChanges from '../src/filters/filter-changes';

vi.mock('../../runtime/src/filter-state/normalize', async (importOriginal): Promise<typeof filterNormalize> => {
  const actual = await importOriginal<typeof filterNormalize>();
  return {
    ...actual,
    diffFilterValueIds: vi.fn(actual.diffFilterValueIds),
  };
});
import { createHeaderSharedState } from '../src/header-shared-state';
import { ActivePageSession } from '../src/surface/active-page-session';
import { computeDataSemanticSignature } from '../src/surface/document-hot-patch';
import {
  type SurfaceExportAdapters,
  SurfaceExportController,
} from '../src/surface/page-export';
import type { PageLifecycleController } from '../src/surface/page-lifecycle';
import type { SurfaceLifecycleSnapshot } from '../src/surface/types';
import { createTableController } from '../src/table/controller';
import { createLifecycleHarness } from './lifecycle/harness';
import { requiredFixture } from '../../runtime/tests/required-fixture';

type ReportAdapter = NonNullable<SurfaceExportAdapters['withReportView']>;
type ReportInput = Parameters<ReportAdapter>[0];
type TableExportAdapter = NonNullable<SurfaceExportAdapters['exportVisibleTable']>;
type TableExportInput = Parameters<TableExportAdapter>[0];

interface DeferredRequest {
  region: string;
  signal?: AbortSignal;
  resolve: (result: DataGatewayResult) => void;
}

function makeMultiTableReportDocument(): PageDocument {
  const rows = [
    { item: '条目-1', score: 10 },
    { item: '条目-2', score: 20 },
    { item: '条目-3', score: 30 },
  ];
  return {
    schemaVersion: requiredFixture(supportedVersions().at(-1), 'supported page version'),
    id: 'p14-filter-export-report',
    meta: { title: 'P14 筛选与导出一致性报告' },
    filters: [
      {
        id: 'region',
        type: 'dimension',
        dimension: 'region',
        label: '区域',
        default: ['华北'],
        options: [
          { label: '华北', value: '华北' },
          { label: '华东', value: '华东' },
          { label: '华南', value: '华南' },
          { label: '西南', value: '西南' },
          { label: '华中', value: '华中' },
        ],
      },
      {
        id: 'unrelated',
        type: 'dimension',
        dimension: 'channel',
        label: '无关筛选',
        default: ['线上'],
        options: [
          { label: '线上', value: '线上' },
          { label: '线下', value: '线下' },
        ],
      },
    ],
    dataSources: {
      sales: {
        fields: {
          orderId: {
            type: 'string',
            role: 'dimension',
            nullable: false,
            label: '订单号',
            queryField: 'order_id',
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
          resultScope: 'complete',
          query: {
            language: 'dqe',
            filterBindings: {
              region: { target: 'dimension', queryField: 'region' },
            },
            body: {
              dsl_list: [
                {
                  output_dims: ['order_id'],
                  output_metrics: ['amount'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      },
      'static-notes': {
        fields: {
          item: { type: 'string', role: 'dimension', nullable: false, label: '项目' },
          score: { type: 'number', role: 'measure', nullable: false, label: '分值' },
        },
        source: { type: 'inline', rows },
      },
    },
    sections: [
      {
        id: 'sec-main',
        components: [
          {
            id: 'tbl-sales',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: {
              title: '销售明细',
              pagination: { mode: 'local', pageSize: 2 },
              toolbar: { export: { format: 'xlsx' } },
              columns: [
                { field: 'orderId', title: '订单号' },
                { field: 'amount', title: '金额' },
              ],
            },
          },
          {
            id: 'tbl-unaffected-1',
            type: 'table',
            layout: { span: 4 },
            data: { main: 'static-notes' },
            props: {
              title: '静态表一',
              pagination: { mode: 'local', pageSize: 1 },
              columns: [
                { field: 'item', title: '项目' },
                { field: 'score', title: '分值' },
              ],
            },
          },
          {
            id: 'tbl-unaffected-2',
            type: 'table',
            layout: { span: 4 },
            data: { main: 'static-notes' },
            props: {
              title: '静态表二',
              pagination: { mode: 'local', pageSize: 1 },
              columns: [
                { field: 'item', title: '项目' },
                { field: 'score', title: '分值' },
              ],
            },
          },
          {
            id: 'tbl-unaffected-3',
            type: 'table',
            layout: { span: 4 },
            data: { main: 'static-notes' },
            props: {
              title: '静态表三',
              pagination: { mode: 'local', pageSize: 1 },
              columns: [
                { field: 'item', title: '项目' },
                { field: 'score', title: '分值' },
              ],
            },
          },
        ],
      },
    ],
  };
}

function createDeferredGateway(): {
  gateway: RuntimeDataGateway;
  requests: DeferredRequest[];
} {
  const requests: DeferredRequest[] = [];
  const gateway: RuntimeDataGateway = {
    fetchData(
      query: EffectiveQuery,
      _context?: unknown,
      signal?: AbortSignal,
    ): Promise<DataGatewayResult> {
      const regionFilter = query.filterValues.find(
        (item): boolean => item.target === 'dimension' && item.queryField === 'region',
      );
      const region =
        regionFilter && regionFilter.target === 'dimension'
          ? String(regionFilter.values[0] ?? '')
          : '';
      return new Promise<DataGatewayResult>((resolve): void => {
        requests.push({ region, signal, resolve });
      });
    },
  };
  return { gateway, requests };
}

function createBoundExportController(
  lifecycle: PageLifecycleController,
  getState: () => SurfaceLifecycleSnapshot,
  adapters: SurfaceExportAdapters,
): SurfaceExportController {
  const fakeRoot = { ownerDocument: {} as Document } as unknown as HTMLElement;
  return new SurfaceExportController({
    getPageState: (): SurfaceLifecycleSnapshot['pageState'] => getState().pageState,
    getDeclarationPage: (): Page | undefined => lifecycle.currentDeclarationPage,
    getDeclarations: (): SurfaceLifecycleSnapshot['declarations'] => getState().declarations,
    getInitializing: (): boolean => getState().initializing,
    getHostCanExport: (): boolean => true,
    getExportHandler: (): undefined => undefined,
    getStream: (): PageSnapshotStream | null => lifecycle.currentStream,
    getSurfaceRoot: (): HTMLElement => fakeRoot,
    getActiveGateway: (): RuntimeDataGateway => lifecycle.currentGateway,
    getDisplaySnapshot: (): DisplaySnapshot | undefined => getState().sourceSnapshot,
    getFilterRevision: (): number => getState().filterRevision,
    getFilterValues: (): FilterValues => getState().filterValues,
    getPageParams: (): SurfaceLifecycleSnapshot['pageParams'] => getState().pageParams,
    getSnapshots: (): SurfaceLifecycleSnapshot['snapshots'] => getState().snapshots,
    getBlockedFilters: (): string[] => getState().blockedFilters,
    getTableViews: (): SurfaceLifecycleSnapshot['tableViews'] => getState().tableViews,
    getAppliedTableHeaderFilters: (): SurfaceLifecycleSnapshot['appliedTableHeaderFilters'] =>
      getState().appliedTableHeaderFilters,
    getTableController: (): PageLifecycleController['currentTableController'] =>
      lifecycle.currentTableController,
    getRegionMap: (): undefined => undefined,
    getLiveViewports: (): ReadonlyMap<string, () => undefined> => new Map(),
    getSummaryCapture: (): Map<string, () => { status: 'empty' }> => new Map(),
    sourceFilterCandidates: lifecycle.sourceFilterCandidatesFor,
    currentRegionMapSelection: (): undefined => undefined,
    actionAllowed: (): boolean => true,
    onChange: (): void => {},
    adapters,
  });
}

afterEach((): void => {
  vi.restoreAllMocks();
});

describe('P14 filter, table render state, and page export consistency', (): void => {
  it('aborts superseded filter queries, blocks late receipts, and aligns page revision, table state, and exports', async (): Promise<void> => {
    const h = createLifecycleHarness();
    const { gateway, requests } = createDeferredGateway();
    try {
      await h.lifecycle.run({
        document: makeMultiTableReportDocument(),
        dataGateway: gateway,
        initialSearch: '',
        emit: (e): number => h.events.push(e),
        pageRevisionId: 'p14-rev-1',
      });
      await expect.poll((): number => requests.length).toBe(1);
      expect(requests[0].region).toBe('华北');

      requests[0].resolve({
        rows: [
          { orderId: 'NORTH-1', amount: 100 },
          { orderId: 'NORTH-2', amount: 110 },
          { orderId: 'NORTH-3', amount: 120 },
        ],
        totalCount: 3,
      });
      await expect
        .poll((): string | undefined => h.getState().snapshots.get('sales')?.status)
        .toBe('ready');

      const page = requiredFixture(h.lifecycle.currentDeclarationPage, 'declaration page');
      const salesTable = page.sections[0].components[0] as TableComponent;
      const unaffectedTable = page.sections[0].components[1] as TableComponent;
      const tableController = requiredFixture(
        h.lifecycle.currentTableController,
        'table controller',
      );
      const filterState = requiredFixture(h.lifecycle.currentFilterState, 'filter state');

      // Advance pagination on both affected and unaffected tables before rapid filter commits.
      tableController.page(salesTable, 1);
      tableController.page(unaffectedTable, 1);
      expect(h.getState().tableViews['tbl-sales']?.pageIndex).toBe(1);
      expect(h.getState().tableViews['tbl-unaffected-1']?.pageIndex).toBe(1);

      // Rapid consecutive filter changes while previous requests remain in-flight: 华东 -> 华南 -> 西南.
      filterState.write('region', { type: 'dimension', dimension: 'region', values: ['华东'] });
      await expect.poll((): number => requests.length).toBe(2);
      filterState.write('region', { type: 'dimension', dimension: 'region', values: ['华南'] });
      await expect.poll((): number => requests.length).toBe(3);
      filterState.write('region', { type: 'dimension', dimension: 'region', values: ['西南'] });
      await expect.poll((): number => requests.length).toBe(4);
      const [, eastReq, southReq, westReq] = requests;
      expect(eastReq.region).toBe('华东');
      expect(southReq.region).toBe('华南');
      expect(westReq.region).toBe('西南');

      // Superseded requests must be aborted; only latest request stays live.
      expect(eastReq.signal?.aborted).toBe(true);
      expect(southReq.signal?.aborted).toBe(true);
      expect(westReq.signal?.aborted).toBe(false);

      // Late stale receipt 1 arrives before latest completes: must not pollute.
      eastReq.resolve({
        rows: [{ orderId: 'STALE-EAST', amount: 999 }],
        totalCount: 1,
      });
      await Promise.resolve();

      // Latest request resolves with authoritative data.
      westReq.resolve({
        rows: [
          { orderId: 'SW-1', amount: 300 },
          { orderId: 'SW-2', amount: 400 },
        ],
        totalCount: 2,
      });
      await expect
        .poll((): string | undefined => h.getState().snapshots.get('sales')?.status)
        .toBe('ready');

      // Late stale receipt 2 arrives after latest settled: must still not pollute.
      southReq.resolve({
        rows: [{ orderId: 'STALE-SOUTH', amount: 888 }],
        totalCount: 1,
      });
      await Promise.resolve();

      const settled = h.getState();
      expect(settled.filterRevision).toBe(3);
      expect(settled.filterValues.get('region')).toEqual({
        type: 'dimension',
        dimension: 'region',
        values: ['西南'],
      });
      expect(settled.snapshots.get('sales')).toMatchObject({
        status: 'ready',
        rows: [
          { orderId: 'SW-1', amount: 300 },
          { orderId: 'SW-2', amount: 400 },
        ],
      });
      // Affected table reset to page 0; unaffected local table kept page 1.
      expect(settled.tableViews['tbl-sales']?.pageIndex).toBe(0);
      expect(settled.tableViews['tbl-unaffected-1']?.pageIndex).toBe(1);

      let capturedReport: ReportInput | undefined;
      let capturedTableExport: TableExportInput | undefined;
      const exportController = createBoundExportController(h.lifecycle, h.getState, {
        withReportView: async <T>(
          input: ReportInput,
          consume: (view: { target: HTMLElement; signal: AbortSignal }) => Promise<T>,
        ): Promise<T> => {
          capturedReport = input;
          return consume({ target: {} as HTMLElement, signal: new AbortController().signal });
        },
        exportVisibleTable: async (input: TableExportInput): Promise<void> => {
          capturedTableExport = input;
        },
      });

      await exportController.prepareReport(async (): Promise<string> => 'done', 2, false);
      await exportController.exportTable(salesTable);

      const report = requiredFixture(capturedReport, 'captured report export input');
      const tableExport = requiredFixture(capturedTableExport, 'captured table export input');
      expect(report.state.filterRevision).toBe(settled.filterRevision);
      expect(report.state.filters.get('region')).toEqual(settled.filterValues.get('region'));
      expect(report.state.snapshots.get('sales')).toMatchObject({
        status: 'ready',
        rows: [
          { orderId: 'SW-1', amount: 300 },
          { orderId: 'SW-2', amount: 400 },
        ],
      });
      expect(report.state.tables['tbl-sales']?.pageIndex).toBe(0);
      expect(tableExport.state.filterRevision).toBe(settled.filterRevision);
      expect(tableExport.state.filters.get('region')).toEqual(settled.filterValues.get('region'));
      expect(tableExport.state.tables['tbl-sales']?.pageIndex).toBe(0);
    } finally {
      h.lifecycle.destroy();
    }
  });

  it('computes filter diff once per commit and eliminates N+1 recaptures for unaffected local tables', async (): Promise<void> => {
    const h = createLifecycleHarness();
    const { gateway, requests } = createDeferredGateway();
    try {
      await h.lifecycle.run({
        document: makeMultiTableReportDocument(),
        dataGateway: gateway,
        initialSearch: '',
        pageRevisionId: 'p14-rev-2',
      });
      await expect.poll((): number => requests.length).toBe(1);
      requests[0].resolve({
        rows: [
          { orderId: 'N-1', amount: 10 },
          { orderId: 'N-2', amount: 20 },
          { orderId: 'N-3', amount: 30 },
        ],
        totalCount: 3,
      });
      await expect
        .poll((): string | undefined => h.getState().snapshots.get('sales')?.status)
        .toBe('ready');

      const page = requiredFixture(h.lifecycle.currentDeclarationPage, 'declaration page');
      const salesTable = page.sections[0].components[0] as TableComponent;
      const unaffected1 = page.sections[0].components[1] as TableComponent;
      const tableController = requiredFixture(
        h.lifecycle.currentTableController,
        'table controller',
      );
      const filterState = requiredFixture(h.lifecycle.currentFilterState, 'filter state');

      tableController.page(salesTable, 1);
      tableController.page(unaffected1, 1);

      const diffSpy = vi.spyOn(filterChanges, 'changedFilters');
      const rawDiffMock = vi.mocked(filterNormalize.diffFilterValueIds);
      const captureSpy = vi.spyOn(tableController, 'captureTables');

      // 1) Filter affecting 0 tables: 1 UI diff, 1 underlying raw diff, 0 recaptures, tableRevision unchanged.
      rawDiffMock.mockClear();
      const revisionBeforeUnrelated = h.getState().tableRevision;
      filterState.write('unrelated', {
        type: 'dimension',
        dimension: 'channel',
        values: ['线下'],
      });
      expect(diffSpy).toHaveBeenCalledTimes(1);
      expect(rawDiffMock).toHaveBeenCalledTimes(1);
      expect(captureSpy).toHaveBeenCalledTimes(0);
      expect(h.getState().tableRevision).toBe(revisionBeforeUnrelated);
      expect(tableController.view(unaffected1).pageIndex).toBe(1);
      expect(tableController.view(salesTable).pageIndex).toBe(1);

      // 2) Filter affecting 1 of 4 tables: 1 UI diff, 1 underlying raw diff, and single batched capture (not N+1 = 5).
      diffSpy.mockClear();
      rawDiffMock.mockClear();
      captureSpy.mockClear();
      filterState.write('region', {
        type: 'dimension',
        dimension: 'region',
        values: ['华中'],
      });
      expect(diffSpy).toHaveBeenCalledTimes(1);
      expect(rawDiffMock).toHaveBeenCalledTimes(1);
      // 1 from affected local table reset + 1 from stream loading emission = 2 max, never N+1 (5+).
      expect(captureSpy.mock.calls.length).toBeLessThanOrEqual(2);
      expect(tableController.view(salesTable).pageIndex).toBe(0);
      expect(tableController.view(unaffected1).pageIndex).toBe(1);

      // 3) Undo back to 华北: still 1 UI diff and 1 underlying raw diff.
      diffSpy.mockClear();
      rawDiffMock.mockClear();
      filterState.write('region', {
        type: 'dimension',
        dimension: 'region',
        values: ['华北'],
      });
      expect(diffSpy).toHaveBeenCalledTimes(1);
      expect(rawDiffMock).toHaveBeenCalledTimes(1);

      // 4) No-op write (same value 华北): 0 UI notifications/diffs, 0 table recaptures.
      diffSpy.mockClear();
      rawDiffMock.mockClear();
      captureSpy.mockClear();
      filterState.write('region', {
        type: 'dimension',
        dimension: 'region',
        values: ['华北'],
      });
      expect(diffSpy).toHaveBeenCalledTimes(0);
      expect(rawDiffMock).toHaveBeenCalledTimes(1);
      expect(captureSpy).toHaveBeenCalledTimes(0);
    } finally {
      h.lifecycle.destroy();
    }
  });

  it('does not invoke changed callback on unaffected local table in standalone TableController reset/resetForFilterChange', (): void => {
    const parsed = parsePage(makeMultiTableReportDocument());
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const salesTable = parsed.page.sections[0].components[0] as TableComponent;
    const unaffectedTable = parsed.page.sections[0].components[1] as TableComponent;
    const onChanged = vi.fn();
    const controller = createTableController(parsed.page, (): null => null, onChanged);
    try {
      controller.page(salesTable, 1);
      controller.page(unaffectedTable, 1);
      onChanged.mockClear();

      const prev = new Map([
        ['region', { type: 'dimension' as const, dimension: 'region', values: ['华北'] }],
      ]);
      const next = new Map([
        ['region', { type: 'dimension' as const, dimension: 'region', values: ['华东'] }],
      ]);

      // Unaffected table: neither reset() nor resetForFilterChange() fires onChanged.
      controller.reset(unaffectedTable, prev, next);
      expect(controller.resetForFilterChange(unaffectedTable, new Set(['region']))).toBe(false);
      expect(onChanged).toHaveBeenCalledTimes(0);
      expect(controller.view(unaffectedTable).pageIndex).toBe(1);

      // Affected table: resetForFilterChange resets pageIndex and fires onChanged exactly once.
      expect(controller.resetForFilterChange(salesTable, new Set(['region']))).toBe(true);
      expect(onChanged).toHaveBeenCalledTimes(1);
      expect(controller.view(salesTable).pageIndex).toBe(0);
    } finally {
      controller.dispose();
    }
  });

  it('disconnects ActivePageSession before aborting requests, is idempotent, and preserves borrowed HeaderSharedState', (): void => {
    const order: string[] = [];
    let current = true;
    const session = new ActivePageSession(1, (): boolean => current);
    session.signal.addEventListener('abort', (): void => {
      order.push(`abort:current=${String(session.isCurrent())}`);
    });
    session.addDisposer((): void => {
      order.push(`disposer:current=${String(session.isCurrent())}`);
    });

    session.dispose();
    session.dispose();
    expect(session.disposed).toBe(true);
    expect(session.isCurrent()).toBe(false);
    expect(order).toEqual(['disposer:current=false', 'abort:current=false']);

    const externalShared = createHeaderSharedState();
    const disposeSpy = vi.spyOn(externalShared, 'dispose');
    const h = createLifecycleHarness({ headerSharedState: externalShared });
    h.lifecycle.destroy();
    expect(disposeSpy).not.toHaveBeenCalled();
    externalShared.dispose();
  });

  it('reuses tabChildren in computeDataSemanticSignature with sorted childIds and incomplete-tab fallback', (): void => {
    const base = makeMultiTableReportDocument();
    const parsed = parsePage(base);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const pageWithTabs: Page = {
      ...parsed.page,
      sections: [
        {
          id: 'sec-tabs',
          components: [
            {
              id: 'tabs-1',
              type: 'tabContainer',
              layout: { span: 12 },
              props: {
                defaultTab: 't1',
                tabs: [
                  {
                    id: 't1',
                    label: '多组件',
                    components: [
                      { id: 'z-text', type: 'text', layout: { span: 6 }, props: { body: 'z' } },
                      { id: 'a-text', type: 'text', layout: { span: 6 }, props: { body: 'a' } },
                    ],
                  },
                  {
                    id: 't2',
                    label: '单组件',
                    component: { id: 'single-text', type: 'text', layout: { span: 12 }, props: { body: 's' } },
                  },
                  {
                    id: 't3',
                    label: '不完整回退',
                    component: undefined as never,
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const reorderedTabs: Page = structuredClone(pageWithTabs);
    const tabsComp = reorderedTabs.sections[0].components[0];
    if (tabsComp.type === 'tabContainer' && 'components' in tabsComp.props.tabs[0]) {
      tabsComp.props.tabs[0].components.reverse();
    }
    const params = { values: new Map(), missing: [] as string[] };
    const sig1 = computeDataSemanticSignature(pageWithTabs, params, []);
    const sig2 = computeDataSemanticSignature(reorderedTabs, params, []);
    expect(sig1).toBe(sig2);
  });
});
