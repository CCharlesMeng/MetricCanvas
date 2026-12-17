import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { parsePage, normalizePageDocument } from '@metriccanvas/page';
import {
  type Page,
  type OpenDetailAction,
  tabChildren,
  type EffectiveQuery,
  type DataSnapshot,
} from '@metriccanvas/page/internal';
import { detailViewInput, scopedFilterValues } from '../src/detail-view';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { createFilterState, initialFilterValues } from '../src/filter-state';
import tabDocument from '../../../page/fixtures/contract-valid/tab-mixed-content.json';
import { type DataGatewayResult, createPageDataExecutor } from '@metriccanvas/data-execution';
import { type DataGateway } from '../src/ports';
import { prepareExportSnapshots } from '../src/export-snapshots';
import reportDocument from '../../../page/fixtures/contract-valid/report-date-filters-page.json';
import { initializePageParams, resolvePageParams } from '../src/page-params';
import {
  resetDebugWarningSink,
  setDebugWarningSink,
  type FilterValues,
} from '@metriccanvas/data-execution/runtime';
import { requiredFixture } from './required-fixture';

interface CategoryPage {
  rows: Array<{ category: string; value: number }>;
  totalCount: number;
}

describe('detail-view', (): void => {
  function fixture(): Page {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          new URL('../../../page/fixtures/contract-valid/detail-views.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  const action: OpenDetailAction = {
    on: 'click',
    openDetail: {
      surface: 'drawer',
      view: 'trend',
      bindings: { 'detail-customer': { source: 'row', field: 'name' } },
    },
  };
  describe('isolated detail query input', (): void => {
    it('does not eagerly query parameterized views; binding is mandatory and isolated from page filters', (): void => {
      const page = fixture();
      let calls = 0;
      const stop = orchestrate(page, {
        async fetchData(): Promise<{ rows: never[] }> {
          calls++;
          return { rows: [] };
        },
      }).subscribe((): void => {});
      expect(calls).toBe(0);
      const filters = new Map();
      const input = detailViewInput(page, action, { name: 'A' }, filters, new Map());
      expect(input.filters.get('detail-customer')).toMatchObject({ values: ['A'] });
      expect(filters.size).toBe(0);
      expect(input.page.sections[0].components[0].id).toBe('detail-table');
      expect((): { page: Page; filters: FilterValues } =>
        detailViewInput(page, action, {}, filters, new Map()),
      ).toThrow('缺失');
      stop();
    });
    it('projects a private currency after row bindings rather than the page default', (): void => {
      const page = fixture();
      requiredFixture(page.filters, 'filter declarations').push({
        id: 'currency',
        type: 'dimension',
        dimension: 'currency_code',
        selection: { mode: 'single', required: true },
        options: [
          { label: '人民币', value: 'RMB' },
          { label: '美元', value: 'USD' },
        ],
        default: ['RMB'],
      });
      const view = requiredFixture(page.detailViews, 'detail views')[0];
      const table = view.components[0];
      if (table.type !== 'table') {
        throw Error();
      }
      const column = table.props.columns[0];
      if (!('field' in column)) {
        throw Error();
      }
      column.field = { byFilter: { filterId: 'currency', cases: { RMB: 'rmb', USD: 'usd' } } };
      requiredFixture(view.filters, 'detail filters').push('currency');
      const scopedAction: OpenDetailAction = {
        on: 'click',
        openDetail: {
          surface: 'drawer',
          view: 'trend',
          bindings: {
            'detail-customer': { source: 'row', field: 'name' },
            currency: { source: 'row', field: 'currency' },
          },
        },
      };
      const input = detailViewInput(
        page,
        scopedAction,
        { name: 'A', currency: 'USD' },
        new Map(),
        new Map(),
      );
      const selected = input.page.sections[0].components[0];
      if (selected.type !== 'table') {
        throw Error();
      }
      const selectedColumn = selected.props.columns[0];
      if (!('field' in selectedColumn)) {
        throw Error();
      }
      expect(selectedColumn.field).toBe('usd');
      expect(column.field).toHaveProperty('byFilter');
    });
    it('closing the detail stream aborts its request and late completion cannot publish', async (): Promise<void> => {
      const input = detailViewInput(fixture(), action, { name: 'A' }, new Map(), new Map());
      let signal: AbortSignal | undefined;
      let finish:
        | ((result: { rows: Array<{ period: string; value: number }> }) => void)
        | undefined;
      let ready = 0;
      const stop = orchestrate(
        input.page,
        {
          fetchData(_query, _context, abort): Promise<DataGatewayResult> {
            signal = abort;
            return new Promise((resolve): void => {
              finish = resolve;
            });
          },
        },
        createFilterState(input.filters),
      ).subscribe((snapshots): void => {
        if (snapshots.get('detail')?.status === 'ready') {
          ready++;
        }
      });
      stop();
      expect(signal?.aborted).toBe(true);
      finish?.({ rows: [{ period: 'late', value: 999 }] });
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(ready).toBe(0);
    });
  });

  describe('scopedFilterValues 边界行为', (): void => {
    it('缺少 binding 或筛选声明时抛出 详情参数不完整', (): void => {
      const page = fixture();
      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['detail-customer'],
            {},
            { name: 'A' },
            { filters: new Map(), params: new Map() },
          ),
      ).toThrow('详情参数不完整');
      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['missing-filter'],
            { 'missing-filter': { source: 'row', field: 'x' } },
            { x: '1' },
            { filters: new Map(), params: new Map() },
          ),
      ).toThrow('详情参数不完整');
    });

    it('从 param 解包标量时间点与时间区间', (): void => {
      const page = fixture();
      requiredFixture(page.filters, 'filter declarations').push(
        { id: 'tp', type: 'timePoint', granularity: 'month', disableFuture: false },
        { id: 'tr', type: 'timeRange', disableFuture: false },
      );
      const singlePoint = scopedFilterValues(
        page,
        ['tp', 'tr'],
        { tp: { source: 'param', id: 'pSingle' }, tr: { source: 'param', id: 'pRange' } },
        {},
        {
          filters: new Map(),
          params: new Map([
            ['pSingle', { start: '2026-03', end: '2026-03' }],
            ['pRange', { start: '2026-01', end: '2026-06' }],
          ]),
        },
      );
      expect(singlePoint.get('tp')).toEqual({
        type: 'timePoint',
        granularity: 'month',
        value: '2026-03',
      });
      expect(singlePoint.get('tr')).toEqual({ type: 'timeRange', from: '2026-01', to: '2026-06' });

      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['tp'],
            { tp: { source: 'param', id: 'pRange' } },
            {},
            {
              filters: new Map(),
              params: new Map([['pRange', { start: '2026-01', end: '2026-06' }]]),
            },
          ),
      ).toThrow('详情日期参数无效');
    });

    it('从 filter 按 part 读取时间区间、维度值/层级和标量值', (): void => {
      const page = fixture();
      requiredFixture(page.filters, 'filter declarations').push(
        { id: 'tp', type: 'timePoint', granularity: 'month', disableFuture: false },
        { id: 'tr', type: 'timeRange', disableFuture: false },
        { id: 'lvl', type: 'dimension', dimension: 'geo' },
        { id: 'tpCopy', type: 'timePoint', granularity: 'month', disableFuture: false },
      );
      const filters = new Map<string, import('../src').FilterValue>([
        ['srcRange', { type: 'timeRange', from: '2026-01', to: '2026-03' }],
        ['srcDim', { type: 'dimension', dimension: 'geo', level: 'province', values: ['GD'] }],
        ['srcPoint', { type: 'timePoint', granularity: 'month', value: '2026-02' }],
      ]);
      const scoped = scopedFilterValues(
        page,
        ['tp', 'tr', 'lvl', 'detail-customer', 'tpCopy'],
        {
          tp: { source: 'filter', id: 'srcRange', part: 'from' },
          tr: { source: 'filter', id: 'srcRange' },
          lvl: { source: 'filter', id: 'srcDim', part: 'level' },
          'detail-customer': { source: 'filter', id: 'srcDim' },
          tpCopy: { source: 'filter', id: 'srcPoint' },
        },
        {},
        { filters, params: new Map() },
      );
      expect(scoped.get('tp')).toEqual({
        type: 'timePoint',
        granularity: 'month',
        value: '2026-01',
      });
      expect(scoped.get('tr')).toEqual({ type: 'timeRange', from: '2026-01', to: '2026-03' });
      expect(scoped.get('lvl')).toEqual({
        type: 'dimension',
        dimension: 'geo',
        values: ['province'],
      });
      expect(scoped.get('detail-customer')).toEqual({
        type: 'dimension',
        dimension: 'customer',
        values: ['GD'],
      });
      expect(scoped.get('tpCopy')).toEqual({
        type: 'timePoint',
        granularity: 'month',
        value: '2026-02',
      });
    });

    it('拒绝合法性失败的维度、日期、时间范围及不支持的筛选类型', (): void => {
      const page = fixture();
      requiredFixture(page.filters, 'filter declarations').push(
        { id: 'dNum', type: 'dimension', dimension: 'code' },
        { id: 'dSingle', type: 'dimension', dimension: 'reg', selection: { mode: 'single' } },
        { id: 'tr', type: 'timeRange', disableFuture: false },
        { id: 'qSearch', type: 'search' },
      );
      const numOk = scopedFilterValues(
        page,
        ['dNum'],
        { dNum: { source: 'row', field: 'codes' } },
        { codes: [101, 202] } as never,
        { filters: new Map(), params: new Map() },
      );
      expect(numOk.get('dNum')).toEqual({
        type: 'dimension',
        dimension: 'code',
        values: ['101', '202'],
      });

      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['dNum'],
            { dNum: { source: 'row', field: 'codes' } },
            { codes: [] },
            { filters: new Map(), params: new Map() },
          ),
      ).toThrow('详情维度参数缺失');
      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['dNum'],
            { dNum: { source: 'row', field: 'codes' } },
            { codes: Number.NaN },
            { filters: new Map(), params: new Map() },
          ),
      ).toThrow('详情维度参数缺失');
      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['dSingle'],
            { dSingle: { source: 'row', field: 'regs' } },
            { regs: ['CN', 'US'] } as never,
            { filters: new Map(), params: new Map() },
          ),
      ).toThrow('详情维度参数不符合选择规则');
      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['tr'],
            { tr: { source: 'param', id: 'badRange' } },
            {},
            {
              filters: new Map(),
              params: new Map([['badRange', { start: '2026-06', end: '2026-01' }]]),
            },
          ),
      ).toThrow('详情时间范围无效');
      expect(
        (): FilterValues =>
          scopedFilterValues(
            page,
            ['qSearch'],
            { qSearch: { source: 'row', field: 'kw' } },
            { kw: 'abc' },
            { filters: new Map(), params: new Map() },
          ),
      ).toThrow('详情参数类型不支持');
    });
  });
});

describe('tab-activation', (): void => {
  function loaded(): Page {
    const result = parsePage(tabDocument);
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  it('loads active dependency closure, retains inactive results and defers dirty hidden sources', async (): Promise<void> => {
    const page = loaded();
    const filters = createFilterState(initialFilterValues(page.filters ?? []), page.filters);
    const requests: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<CategoryPage> {
        requests.push(query);
        return { rows: [{ category: '类别', value: 10 }], totalCount: 1 };
      },
    };
    const stream = orchestrate(page, gateway, filters);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    try {
      await vi.waitFor((): void => expect(snapshots.get('orders-data')?.status).toBe('ready'));
      expect(requests).toHaveLength(1);
      expect(snapshots.get('revenue-data')?.status).toBe('loading');
      stream.setActiveTabs({ analysis: 'details' });
      await vi.waitFor((): void => expect(snapshots.get('revenue-data')?.status).toBe('ready'));
      expect(snapshots.has('summary-data')).toBe(false);
      expect(requests).toHaveLength(2);
      stream.setActiveTabs({ analysis: 'overview' });
      const details = snapshots.get('revenue-data');
      stream.setActiveTabs({ analysis: 'details' });
      expect(stream.captureRawSnapshots().get('revenue-data')?.status).toBe('ready');
      expect(snapshots.get('revenue-data')).toEqual(details);
      expect(requests).toHaveLength(2);
      stream.setActiveTabs({ analysis: 'overview' });
      filters.write('domestic', { type: 'boolean', value: true });
      await vi.waitFor((): void => expect(snapshots.get('orders-data')?.status).toBe('ready'));
      expect(requests).toHaveLength(3);
      expect(snapshots.get('revenue-data')?.status).toBe('loading');
      stream.setActiveTabs({ analysis: 'details' });
      // OVERSEAS AND CN produces empty without invoking the gateway.
      await vi.waitFor((): void =>
        expect(snapshots.get('revenue-data')).toEqual({ status: 'empty', totalCount: 0 }),
      );
      stream.setActiveTabs({ analysis: 'overview' });
      stream.setActiveTabs({ analysis: 'details' });
      expect(stream.captureRawSnapshots().get('revenue-data')).toEqual({
        status: 'empty',
        totalCount: 0,
      });
      expect(requests).toHaveLength(3);
      expect(filters.toURL()).toContain('revenue-region=OVERSEAS');
    } finally {
      stop();
    }
  });
  it('shared one-shot execution follows the default Tab; Report complete reads still expand all Tabs', async (): Promise<void> => {
    const calls: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<CategoryPage> {
        calls.push(query);
        return { rows: [{ category: '类别', value: 7 }], totalCount: 1 };
      },
    };
    const metadata = normalizePageDocument(tabDocument);
    if (!metadata.ok) {
      throw Error('fixture');
    }
    const result = await createPageDataExecutor({ gateway }).execute(metadata.document);
    expect(calls).toHaveLength(1);
    expect(result.dataSources['revenue-data'].source).not.toHaveProperty('initial');
    calls.length = 0;
    const page = loaded();
    const snapshots = await prepareExportSnapshots(
      page,
      gateway,
      {
        queries: new Map(),
        filters: initialFilterValues(page.filters ?? []),
        signal: new AbortController().signal,
      },
    );
    expect(snapshots.get('revenue-data')?.status).toBe('ready');
    expect(snapshots.has('summary-data')).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('keeps a pending query when both tabs need the same projection', async (): Promise<void> => {
    const page = loaded();
    const container = page.sections[0].components[0];
    if (container.type !== 'tabContainer') {
      throw Error('fixture');
    }
    const chart = container.props.tabs
      .flatMap(tabChildren)
      .find((component): boolean => component.id === 'revenue');
    if (chart?.type !== 'lineChart') {
      throw Error('fixture');
    }
    chart.data.main = 'orders-data';

    const fetchData = vi.fn<DataGateway['fetchData']>(
      (): Promise<DataGatewayResult> => new Promise((): void => {}),
    );
    const stream = orchestrate(page, { fetchData });
    const stop = stream.subscribe((): void => {});
    try {
      await vi.waitFor((): void => expect(fetchData).toHaveBeenCalledTimes(1));
      const signal = fetchData.mock.calls[0][2];
      stream.setActiveTabs({ analysis: 'details' });
      expect(signal?.aborted).toBe(false);
    } finally {
      stop();
    }
  });

  it('an obsolete hidden response cannot overwrite the new filter generation', async (): Promise<void> => {
    const page = loaded();
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    let release: ((value: CategoryPage) => void) | undefined;
    const gateway: DataGateway = {
      fetchData(query): Promise<DataGatewayResult> {
        if (JSON.stringify(query.body.dsl_list[0].output_metrics).includes('chart_demo_revenue')) {
          return new Promise<DataGatewayResult>((resolve): typeof resolve => (release = resolve));
        }
        return Promise.resolve({ rows: [{ category: '类别', value: 7 }], totalCount: 1 });
      },
    };
    const stream = orchestrate(page, gateway, filters);
    let snapshots: ReadonlyMap<string, DataSnapshot> = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    try {
      stream.setActiveTabs({ analysis: 'details' });
      await vi.waitFor((): void => expect(release).toBeDefined());
      stream.setActiveTabs({ analysis: 'overview' });
      filters.write('domestic', { type: 'boolean', value: true });
      requiredFixture(
        release,
        'pending request resolver',
      )({ rows: [{ category: '迟到旧数据', value: 999 }], totalCount: 1 });
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(snapshots.get('revenue-data')?.status).toBe('loading');
      stream.setActiveTabs({ analysis: 'details' });
      await vi.waitFor((): void => expect(snapshots.get('revenue-data')?.status).toBe('empty'));
    } finally {
      stop();
    }
  });

  it('a contradictory default condition never displays nonempty embedded initial rows', (): void => {
    const page = loaded();
    const publicFilter = page.filters?.find((filter): boolean => filter.id === 'domestic');
    if (publicFilter?.type !== 'boolean') {
      throw Error('fixture');
    }
    publicFilter.default = true;
    const source = page.dataSources['revenue-data'].source;
    if (source.type !== 'query') {
      throw Error('fixture');
    }
    source.initial = {
      capturedAt: '2026-10-22T00:00:00Z',
      rows: [{ chart_demo_category: '旧海外结果', chart_demo_revenue: 999 }],
    };
    const gateway: DataGateway = {
      async fetchData(): Promise<{ rows: never[] }> {
        return { rows: [] };
      },
    };
    const stream = orchestrate(page, gateway, undefined, undefined, undefined, undefined, {
      analysis: 'details',
    });
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    expect(snapshots.get('revenue-data')).toEqual({ status: 'empty', totalCount: 0 });
    stop();
  });
});

describe('report-export', (): void => {
  interface Entry {
    [key: string]: string | number;
    entry: string;
    amount: number;
  }
  interface EntryPage {
    rows: Entry[];
    totalCount: number;
  }
  function loaded(): Page {
    const parsed = parsePage(reportDocument);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const params = resolvePageParams('', parsed.page.params ?? []);
    return initializePageParams(parsed.page, params.values);
  }
  function setup(gateway: DataGateway): {
    page: Page;
    filters: ReturnType<typeof createFilterState>;
    stream: ReturnType<typeof orchestrate>;
    unsubscribe: () => void;
  } {
    const page = loaded();
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const stream = orchestrate(page, gateway, filters);
    const unsubscribe = stream.subscribe((): void => {});
    return { page, filters, stream, unsubscribe };
  }
  it('exports all matching pages, captures filters/sort/header filters before subsequent interaction', async (): Promise<void> => {
    const requests: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<EntryPage> {
        requests.push(query);
        return {
          rows: Array.from(
            {
              length: Math.min(query.pagination?.limit ?? 10, 53 - (query.pagination?.offset ?? 0)),
            },
            (_, i): { entry: string; amount: number } => ({
              entry: `row-${i + (query.pagination?.offset ?? 0)}`,
              amount: i,
            }),
          ),
          totalCount: 53,
        };
      },
    };
    const { page, filters, stream, unsubscribe } = setup(gateway);
    stream.setQuerySort('sales', [{ field: 'amount', direction: 'desc' }]);
    stream.setQueryHeaderFilters('sales', { entry: { mode: 'select', values: ['target'] } });
    const frozen = stream.captureQueries();
    filters.write('period-filter', { type: 'timeRange', from: '2026-02', to: '2026-04' });
    requests.length = 0;
    const result = await prepareExportSnapshots(
      page,
      gateway,
      {
        queries: frozen,
        filters: initialFilterValues(page.filters ?? []),
        signal: new AbortController().signal,
      },
    );
    const snapshot = result.get('sales');
    expect(snapshot?.status === 'ready' && snapshot.rows.length).toBe(53);
    expect(requests.map((r): number | undefined => r.pagination?.offset)).toEqual([
      0, 10, 20, 30, 40, 50,
    ]);
    for (const query of requests) {
      expect(query.filterValues).toContainEqual({
        target: 'time',
        value: { from: '2026-01', to: '2026-06' },
      });
      expect(query.filterValues).toContainEqual({
        target: 'dimension',
        queryField: 'entry',
        values: ['target'],
      });
      expect(query.sort).toEqual([{ queryField: 'amount', direction: 'desc' }]);
    }
    unsubscribe();
  });
  it('fails over the row limit, on incomplete pagination and when total changes', async (): Promise<void> => {
    for (const mode of ['limit', 'incomplete', 'changed']) {
      const gateway: DataGateway = {
        async fetchData(query): Promise<EntryPage> {
          const currentTotal = mode === 'changed' && query.pagination?.offset ? 51 : 53;
          return {
            rows:
              mode === 'incomplete'
                ? []
                : Array.from({ length: 10 }, (_, i): { entry: string; amount: number } => ({
                    entry: String(i),
                    amount: i,
                  })),
            totalCount: mode === 'limit' ? 10001 : currentTotal,
          };
        },
      };
      const { page, stream, unsubscribe } = setup(gateway);
      const expected = mode === 'limit' ? 'EXPORT_ROW_LIMIT' : 'EXPORT_INCOMPLETE_DATA';
      await expect(
        prepareExportSnapshots(
          page,
          gateway,
          {
            queries: stream.captureQueries(),
            filters: initialFilterValues(page.filters ?? []),
            signal: new AbortController().signal,
          },
        ),
      ).rejects.toMatchObject({ code: expected });
      unsubscribe();
    }
  });
  it.each([
    {
      paged: true,
      totalCount: 53,
      pageRows: 10,
      exportedRows: 60,
      offsets: [0, 10, 20, 30, 40, 50],
    },
    {
      paged: true,
      totalCount: 0,
      pageRows: 1,
      exportedRows: 1,
      offsets: [0],
    },
    {
      paged: false,
      totalCount: 0,
      pageRows: 1,
      exportedRows: 1,
      offsets: [undefined],
    },
  ])(
    'warns and exports received rows when the total is understated: %j',
    async (scenario): Promise<void> => {
      const page = loaded();
      if (!scenario.paged) {
        const source = page.dataSources.sales.source;
        if (source.type !== 'query') {
          throw Error('fixture');
        }
        delete requiredFixture(source.query.body, 'query body').dsl_list[0].order;
        const table = page.sections[1].components[0];
        if (table.type === 'table') {
          table.props.pagination = { mode: 'none' };
        }
      }
      const requests: EffectiveQuery[] = [];
      const gateway: DataGateway = {
        async fetchData(query): Promise<EntryPage> {
          requests.push(query);
          return {
            rows: Array.from(
              { length: scenario.pageRows },
              (_, i): { entry: string; amount: number } => ({
                entry: `private-entry-${i}`,
                amount: i,
              }),
            ),
            totalCount: scenario.totalCount,
          };
        },
      };
      const warning = vi.fn();
      setDebugWarningSink((message, ...details): void => {
        warning(message, ...details);
      });
      try {
        const result = await prepareExportSnapshots(
          page,
          gateway,
          {
            queries: new Map(),
            filters: initialFilterValues(page.filters ?? []),
            signal: new AbortController().signal,
            diagnosticBase: { pageRevisionId: 'revision-for-export' },
          },
        );
        const snapshot = result.get('sales');
        expect(snapshot?.status).toBe('ready');
        if (snapshot?.status !== 'ready') {
          throw Error('export did not retain received rows');
        }
        expect(snapshot.rows).toHaveLength(scenario.exportedRows);
        expect(snapshot.rows.at(-1)).toEqual({
          entry: `private-entry-${scenario.pageRows - 1}`,
          amount: scenario.pageRows - 1,
        });
        expect(snapshot.totalCount).toBe(scenario.exportedRows);
        expect(requests.map((query): number | undefined => query.pagination?.offset)).toEqual(
          scenario.offsets,
        );
        expect(warning).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining('EXPORT_TOTAL_COUNT_MISMATCH'),
          {
            code: 'EXPORT_TOTAL_COUNT_MISMATCH',
            pageId: page.id,
            pageRevisionId: 'revision-for-export',
            dataSourceIds: ['sales'],
            dataSourceId: 'sales',
            dataSourcePath: '/dataSources/sales',
            components: [
              {
                componentId: 'sales-table',
                componentType: 'table',
                componentTitle: '经营明细',
                componentPath: '/sections/1/components/0',
                sectionId: 'detail',
                sectionTitle: '经营明细',
                bindingPath: '/sections/1/components/0/data/main',
                boundSourceId: 'sales',
                relation: 'direct',
              },
            ],
            expectedTotalCount: scenario.totalCount,
            accumulatedRowCount: scenario.exportedRows,
            pageRowCount: scenario.pageRows,
            pagination: scenario.paged ? { offset: scenario.offsets.at(-1), limit: 10 } : undefined,
            completeness: 'unverified',
          },
        );
        expect(JSON.stringify(warning.mock.calls)).not.toContain('private-entry');
        expect(JSON.stringify(warning.mock.calls)).not.toContain('filterValues');
      } finally {
        resetDebugWarningSink();
      }
    },
  );
  it('identifies every shared-source consumer including nested Tab tables in the warning', async (): Promise<void> => {
    const page = loaded();
    const table = page.sections[1].components[0];
    if (table.type !== 'table') {
      throw Error('fixture');
    }
    page.sections[1].components.push({
      id: 'sales-tabs',
      type: 'tabContainer',
      layout: { span: 12 },
      props: {
        tabs: [
          {
            id: 'additional',
            label: '补充明细',
            component: {
              ...structuredClone(table),
              id: 'nested-sales',
              props: { ...table.props, title: '补充明细' },
            },
          },
        ],
      },
    });
    const warning = vi.fn();
    setDebugWarningSink((message, ...details): void => {
      warning(message, ...details);
    });
    try {
      const gateway: DataGateway = {
        async fetchData(): Promise<EntryPage> {
          return { rows: [{ entry: 'private-entry', amount: 1 }], totalCount: 0 };
        },
      };
      const result = await prepareExportSnapshots(
        page,
        gateway,
        {
          queries: new Map(),
          filters: initialFilterValues(page.filters ?? []),
          signal: new AbortController().signal,
        },
      );
      expect(result.get('sales')?.status).toBe('ready');
      expect(warning).toHaveBeenCalledTimes(1);
      expect(warning.mock.calls[0][0]).toContain('数据源 sales');
      expect(warning.mock.calls[0][0]).toContain('经营明细 (sales-table)');
      expect(warning.mock.calls[0][0]).toContain('补充明细 (nested-sales)');
      expect(warning.mock.calls[0][1].components).toEqual([
        expect.objectContaining({
          componentId: 'sales-table',
          boundSourceId: 'sales',
          relation: 'direct',
        }),
        expect.objectContaining({
          componentId: 'nested-sales',
          componentTitle: '补充明细',
          componentType: 'table',
          componentPath: '/sections/1/components/1/props/tabs/0/component',
          bindingPath: '/sections/1/components/1/props/tabs/0/component/data/main',
          boundSourceId: 'sales',
          relation: 'direct',
        }),
      ]);
    } finally {
      resetDebugWarningSink();
    }
  });
  it('ignores embedded first-screen rows and fetches partial unpaged results to completion', async (): Promise<void> => {
    const page = loaded();
    const source = page.dataSources.sales.source;
    if (source.type !== 'query') {
      throw Error('fixture');
    }
    source.initial = {
      capturedAt: '2026-01-01T00:00:00Z',
      rows: [{ entry: 'stale', amount: 0 }],
      totalCount: 53,
    };
    const calls: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<EntryPage> {
        calls.push(query);
        return { rows: [{ entry: 'fresh', amount: 1 }], totalCount: 1 };
      },
    };
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const stream = orchestrate(page, gateway, filters);
    const off = stream.subscribe((): void => {});
    const result = await prepareExportSnapshots(
      page,
      gateway,
      {
        queries: stream.captureQueries(),
        filters: initialFilterValues(page.filters ?? []),
        signal: new AbortController().signal,
      },
    );
    expect(result.get('sales')).toMatchObject({
      status: 'ready',
      rows: [{ entry: 'fresh', amount: 1 }],
    });
    expect(calls.length).toBeGreaterThan(0);
    off();
  });
  it('explicit time-point windows share a mutable base without changing immutable parameters', async (): Promise<void> => {
    const raw = structuredClone(reportDocument) as unknown as Omit<
      typeof reportDocument,
      'filters' | 'dataSources'
    > & {
      filters: Array<Record<string, unknown>>;
      dataSources: { sales: { source: { query: { filterBindings?: Record<string, unknown> } } } };
    };
    raw.params.query.times[0].end = '2026-04';
    raw.params.query.times[0].start = '2026-04';
    raw.filters[0] = {
      id: 'period-filter',
      type: 'timePoint',
      granularity: 'month',
      required: true,
      initialParam: 'period',
    };
    raw.dataSources.sales.source.query.filterBindings = {
      'period-filter': { target: 'time', window: { kind: 'yearToDate' } },
    };
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const params = resolvePageParams('', parsed.page.params ?? []);
    const page = initializePageParams(parsed.page, params.values);
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const stream = orchestrate(
      page,
      {
        async fetchData(): Promise<{ rows: never[]; totalCount: number }> {
          return { rows: [], totalCount: 0 };
        },
      },
      filters,
    );
    const off = stream.subscribe((): void => {});
    expect(stream.captureQueries().get('sales')?.filterValues).toContainEqual({
      target: 'time',
      value: { from: '2026-01', to: '2026-04' },
    });
    filters.write('period-filter', { type: 'timePoint', granularity: 'month', value: '2026-07' });
    expect(stream.captureQueries().get('sales')?.filterValues).toContainEqual({
      target: 'time',
      value: { from: '2026-01', to: '2026-07' },
    });
    expect(params.values.get('period')).toEqual({ start: '2026-04', end: '2026-04' });
    off();
  });

  it('requires completeness evidence for an unpaged query', async (): Promise<void> => {
    const page = loaded();
    const source = page.dataSources.sales.source;
    if (source.type !== 'query') {
      throw Error('fixture');
    }
    delete (requiredFixture(source.query.body, 'query body').dsl_list[0] as { order?: unknown })
      .order;
    const table = page.sections[1].components[0];
    if (table.type === 'table') {
      table.props.pagination = { mode: 'none' };
    }
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const gateway: DataGateway = {
      async fetchData(): Promise<{ rows: Entry[] }> {
        return { rows: [{ entry: 'only visible', amount: 1 }] };
      },
    };
    const stream = orchestrate(page, gateway, filters);
    const off = stream.subscribe((): void => {});
    await expect(
      prepareExportSnapshots(
        page,
        gateway,
        {
          queries: stream.captureQueries(),
          filters: initialFilterValues(page.filters ?? []),
          signal: new AbortController().signal,
        },
      ),
    ).rejects.toMatchObject({ code: 'EXPORT_INCOMPLETE_DATA' });
    source.resultScope = 'complete';
    expect(
      (
        await prepareExportSnapshots(
          page,
          gateway,
          {
            queries: stream.captureQueries(),
            filters: initialFilterValues(page.filters ?? []),
            signal: new AbortController().signal,
          },
        )
      ).get('sales'),
    ).toMatchObject({ status: 'ready' });
    off();
  });

  it('keeps a static business TopN on a graph without treating it as an export page window', async (): Promise<void> => {
    const page = loaded();
    const source = page.dataSources.sales.source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    requiredFixture(source.query.body, 'query body').dsl_list[0].order = { limit: 5 };
    const table = page.sections[1].components[0];
    if (table.type === 'table') {
      table.props.pagination = { mode: 'none' };
    }
    const calls: EffectiveQuery[] = [];
    const gateway: DataGateway = {
      async fetchData(query): Promise<EntryPage> {
        calls.push(query);
        return {
          rows: Array.from({ length: 5 }, (_, i): { entry: string; amount: number } => ({
            entry: String(i),
            amount: i,
          })),
          totalCount: 100,
        };
      },
    };
    const stream = orchestrate(page, gateway);
    const off = stream.subscribe((): void => {});
    const result = await prepareExportSnapshots(
      page,
      gateway,
      {
        queries: stream.captureQueries(),
        filters: initialFilterValues(page.filters ?? []),
        signal: new AbortController().signal,
      },
    );
    expect(result.get('sales')).toMatchObject({ status: 'ready', rows: expect.any(Array) });
    const snapshot = result.get('sales');
    expect(snapshot?.status === 'ready' && snapshot.rows.length).toBe(5);
    expect(calls.every((query): boolean => query.pagination === undefined)).toBe(true);
    off();
  });

  function availableExport(
    page: ReturnType<typeof loaded>,
    gateway: DataGateway,
  ): Promise<Map<string, DataSnapshot>> {
    return prepareExportSnapshots(
      page,
      gateway,
      {
        queries: new Map(),
        filters: initialFilterValues(page.filters ?? []),
        signal: new AbortController().signal,
        currentYear: 2026,
        completeSources: [],
        options: { allowPartial: true },
      },
    );
  }
  it('downloads healthy sources even when another source fails', async (): Promise<void> => {
    const page = loaded();
    page.dataSources.failed = structuredClone(page.dataSources.sales);
    const failed = page.dataSources.failed.source;
    if (failed.type !== 'query') {
      throw Error('fixture');
    }
    requiredFixture(failed.query.body, 'query body').dsl_list[0].filter = {
      time: { period: 'month', is_aggregate: true },
    };
    const table = structuredClone(page.sections[1].components[0]);
    table.id = 'failed-table';
    table.data = { main: 'failed' };
    page.sections[1].components.push(table);
    const result = await availableExport(page, {
      async fetchData(_query, context): Promise<EntryPage> {
        if (context?.dataSourceIds?.includes('failed')) {
          throw new Error('unavailable');
        }
        return { rows: [{ entry: 'available', amount: 7 }], totalCount: 1 };
      },
    });
    expect(result.get('sales')).toMatchObject({
      status: 'ready',
      rows: [{ entry: 'available', amount: 7 }],
    });
    expect(result.get('failed')).toMatchObject({ status: 'error' });
  });
  it('keeps downloaded pages when a later page fails and leaves strict exports strict', async (): Promise<void> => {
    const page = loaded();
    const gateway: DataGateway = {
      async fetchData(query): Promise<EntryPage> {
        if (query.pagination?.offset) {
          throw new Error('later page failed');
        }
        return {
          rows: Array.from({ length: 10 }, (_, i): { entry: string; amount: number } => ({
            entry: String(i),
            amount: i,
          })),
          totalCount: 23,
        };
      },
    };
    const result = await availableExport(page, gateway);
    expect(result.get('sales')).toMatchObject({
      status: 'ready',
      rows: Array.from({ length: 10 }, (_, i): { entry: string; amount: number } => ({
        entry: String(i),
        amount: i,
      })),
      totalCount: 10,
    });
    await expect(
      prepareExportSnapshots(
        page,
        gateway,
        {
          queries: new Map(),
          filters: initialFilterValues(page.filters ?? []),
          signal: new AbortController().signal,
        },
      ),
    ).rejects.toMatchObject({ code: 'EXPORT_INCOMPLETE_DATA' });
  });
});
