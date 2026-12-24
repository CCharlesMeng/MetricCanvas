import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { type Mock, expect, it, beforeAll, afterAll, describe, vi } from 'vitest';
import pagedJoinDocument from '../../../page/fixtures/contract-valid/paged-join-page.json';
import { officeGateway } from '../../../data-execution/tests/fixtures/office-gateway';
import { parsePage, resolvePageParams, type Page as __m_Page_2 } from '@metriccanvas/page';
import {
  type NavigationTarget,
  type FieldValue,
  type DataSnapshot,
  type EffectiveQuery,
  type Page,
  type Row,
  type JsonObject,
  type TableComponent,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { createDataInspector } from '../src/inspection/session';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { type DataGatewayResult, createPageDataExecutor } from '@metriccanvas/data-execution';
import { createFilterState } from '../src/filter-state';
import { initialFilterValues } from '@metriccanvas/data-execution/runtime';
import { createRejectionPreview } from '../../../../apps/playground/fixtures/rejection-details/gateway';
import document from '../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import businessDocument from '../../../../pages/business/dashboard/ioc/commercial/business-decision-all-details.json';
import { withIocRegionCandidates } from '../../../../apps/playground/src/lib/ioc-region-preview';
import { createDqeGateway } from '../../../data-execution/src/dqe/dqe';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../../../../tools/dqe-sim/src/server';
import {
  resolvePageParams as resolveRuntimeParams,
  initializePageParams,
  type PageDataSnapshots as __m_PageDataSnapshots_2,
} from '../src';
import {
  type RowTableInstance,
  createRowExpansionController,
  singleExpandableParent,
} from '../src/table/expansion';
import { initialQuerySourceIds } from '../../../data-execution/src/query/source-scope';
import { resolveNavigationTarget } from '../src/navigate';
import { compilePresentation, resolvePresentationRow } from '../src/presentation';
import { alignTableRows } from '../../widgets/src/components/table/model/rows';
import { type NamedDataSlots } from '../../widgets/src/shared/component-data';
import { requiredFixture } from './required-fixture';

describe('paged-join-session', (): void => {
  const root = 'office-overview';
  const flush = (): Promise<unknown> => new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  function page(): Page {
    const p = parsePage(pagedJoinDocument);
    if (!p.ok) {
      throw Error(JSON.stringify(p.errors));
    }
    return p.page;
  }
  function keys(s?: DataSnapshot): FieldValue[] {
    return s?.status === 'ready' ? s.rows.map((row): FieldValue => row['rep-office-code']) : [];
  }
  it('two tables share definitions and requests but commit independent views; ordinary graph stays complete', async (): Promise<void> => {
    const p = page();
    const clone = structuredClone(p.dataSources[root]);
    p.dataSources.other = clone;
    const table = p.sections[0].components.find(
      (c): c is Extract<typeof c, { type: 'table' }> => c.type === 'table',
    );
    if (!table) {
      throw Error('table');
    }
    p.sections[0].components.push({
      ...structuredClone(table),
      id: 'other-table',
      data: { main: 'other' },
    });
    expect(parsePage(p).ok).toBe(true);
    const calls: EffectiveQuery[] = [];
    const gateway = officeGateway(calls);
    let snapshots: PageDataSnapshots = new Map();
    const stream = orchestrate(p, gateway);
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    await flush();
    expect(keys(snapshots.get(root))).toEqual(keys(snapshots.get('other')));
    expect(calls.filter((q): boolean | undefined => q.pagination && 'bidding-amount' in q.fieldMappings)).toHaveLength(
      1,
    );
    stream.setQuerySort(root, [{ field: 'analysis-meeting-rate', direction: 'desc' }]);
    await flush();
    expect(keys(snapshots.get(root))).toEqual(['SH-01', 'SZ-01', 'BJ-01']);
    expect(keys(snapshots.get('other'))).toEqual(['SH-01', 'BJ-01', 'GD-01']);
    expect(keys(snapshots.get('office-meeting'))).toHaveLength(8);
    stream.setQuerySort(root, []);
    await flush();
    expect(stream.getQueryView(root)?.sort).toEqual([
      { field: 'bidding-amount', direction: 'desc' },
    ]);
    expect(keys(snapshots.get(root))).toEqual(['SH-01', 'BJ-01', 'GD-01']);
    stream.setQueryPage(root, 99);
    await flush();
    expect(stream.getQueryView(root)?.pageIndex).toBe(2);
    expect(keys(snapshots.get(root))).toHaveLength(2);
    stop();
  });
  it('late selection error cannot overwrite a newer sort and subsequent page', async (): Promise<void> => {
    const gateway = officeGateway();
    let resolveOld: (result: { rows: Row[]; totalCount: number }) => void = (): void => {};
    let oldSignal: AbortSignal | undefined;
    const slow = {
      fetchData(
        query: EffectiveQuery,
        _context: unknown,
        signal?: AbortSignal,
      ): Promise<DataGatewayResult> | Promise<{ rows: Row[]; totalCount: number }> {
        if (query.pagination && 'bidding-amount' in query.fieldMappings) {
          oldSignal = signal;
          return new Promise<{ rows: Row[]; totalCount: number }>(
            (resolve): typeof resolve => (resolveOld = resolve),
          );
        }
        return gateway.fetchData(query);
      },
    };
    let snapshots: PageDataSnapshots = new Map();
    const stream = orchestrate(page(), slow);
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    stream.setQuerySort(root, [{ field: 'analysis-meeting-rate', direction: 'desc' }]);
    await flush();
    stream.setQueryPage(root, 1);
    await flush();
    expect(oldSignal?.aborted).toBe(true);
    expect(keys(snapshots.get(root))).toEqual(['HZ-01', 'CD-01', 'GD-01']);
    resolveOld({ rows: [], totalCount: 0 });
    await flush();
    expect(stream.getQueryView(root)?.pageIndex).toBe(1);
    expect(keys(snapshots.get(root))).toEqual(['HZ-01', 'CD-01', 'GD-01']);
    stop();
  });
  it('matching combination initial is consumed even if ordinary member initial is missing', async (): Promise<void> => {
    const resolved = resolvePageParams(pagedJoinDocument);
    if (!resolved.ok) {
      throw Error('fixture');
    }
    const output = await createPageDataExecutor({ gateway: officeGateway() }).execute(
      resolved.document,
    );
    const member = output.dataSources['office-meeting'].source;
    if (member.type !== 'query') {
      throw Error('query');
    }
    delete member.initial;
    const parsed = parsePage(output);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const calls: EffectiveQuery[] = [];
    let snapshots: PageDataSnapshots = new Map();
    const stream = orchestrate(parsed.page, officeGateway(calls));
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    expect(keys(snapshots.get(root))).toEqual(['SH-01', 'BJ-01', 'GD-01']);
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].pagination).toBeUndefined();
    stop();
  });
});

describe('record-join-session', (): void => {
  const original: unknown = JSON.parse(
    fs.readFileSync(
      new URL('../../../page/fixtures/compat/business-rejection-details.json', import.meta.url),
      'utf8',
    ),
  );
  const flush = (): Promise<unknown> => new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  it('invalidates the record source and resets paging when only a local time filter changes', async (): Promise<void> => {
    const parsed = parsePage(original);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const preview = createRejectionPreview({ rows: 25 });
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    let snapshots: PageDataSnapshots = new Map();
    const stream = orchestrate(page, preview.dataGateway, filters);
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    try {
      await flush();
      expect(snapshots.get('rejection-overview')).toMatchObject({
        status: 'ready',
        totalCount: 25,
      });
      stream.setQueryPage('rejection-overview', 1);
      await flush();
      expect(stream.getQueryView('rejection-overview')?.pageIndex).toBe(1);
      filters.write('mtime', { type: 'timeRange', from: '2026-08', to: '2026-08' });
      await flush();
      expect(snapshots.get('rejection-overview')).toMatchObject({ status: 'empty', totalCount: 0 });
      expect(stream.getQueryView('rejection-overview')?.pageIndex).toBe(0);
      filters.write('mtime', { type: 'timeRange', from: '2026-09', to: '2026-09' });
      await flush();
      const result: DataSnapshot | undefined = snapshots.get('rejection-overview');
      expect(result).toMatchObject({ status: 'ready', totalCount: 25 });
    } finally {
      stop();
    }
  });
});

describe('record-join-query-params', (): void => {
  type PageDataSnapshots = __m_PageDataSnapshots_2;
  const server = createDqeSimServer({ logger: false });
  let endpoint = '';
  beforeAll(async (): Promise<void> => {
    await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Sim HTTP address');
    }
    endpoint = `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}`;
  });
  afterAll(async (): Promise<void> => {
    await new Promise<void>((resolve): typeof server => server.close((): void => resolve()));
  });

  function load(search: string, raw: unknown = document): __m_Page_2 {
    const declared = parsePage(raw);
    if (!declared.ok) {
      throw new Error(JSON.stringify(declared.errors));
    }
    const inputs = resolveRuntimeParams(search, declared.page.params ?? []);
    expect(inputs.missing).toEqual([]);
    const parsed = parsePage(raw, { textValues: { values: inputs.values } });
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return initializePageParams(parsed.page, inputs.values);
  }
  interface RecordJoinRun {
    inspector: ReturnType<typeof createDataInspector>;
    page: Page;
    preview: { calls: EffectiveQuery[] };
    items: JsonObject[];
    candidates: Mock<ReturnType<typeof createDqeGateway>['fetchDimensionValues']>;
    filters: ReturnType<typeof createFilterState>;
    stream: ReturnType<typeof orchestrate>;
    stop: () => void;
    snapshot: () => DataSnapshot | undefined;
  }

  function start(search: string, state = 'ready', raw: unknown = document): RecordJoinRun {
    const loaded = load(search, raw);
    const target = loaded.sections.find((section): boolean => section.id === 'record-join-query-params');
    const page = target
      ? { ...loaded, filters: [], sections: [target], detailViews: undefined }
      : loaded;
    const calls: EffectiveQuery[] = [];
    const items: JsonObject[] = [];
    const dataGateway = createDqeGateway({
      endpoint: state === 'error' ? `${endpoint}/unavailable` : endpoint,
      fetchImpl: async (url, init): Promise<Response> => {
        items.push(...JSON.parse(String(init?.body)).dsl_list);
        return fetch(url, init);
      },
    });
    const fetchData = dataGateway.fetchData.bind(dataGateway);
    vi.spyOn(dataGateway, 'fetchData').mockImplementation((query, context, signal): Promise<DataGatewayResult> => {
      calls.push(structuredClone(query));
      return fetchData(query, context, signal);
    });
    const candidates = vi.spyOn(dataGateway, 'fetchDimensionValues');
    const filters = createFilterState(undefined, page.filters ?? [], new Map(), {
      candidates: true,
    });
    const inspector = createDataInspector();
    const stream = orchestrate(page, dataGateway, filters, undefined, undefined, { dataInspector: inspector });
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): __m_PageDataSnapshots_2 => (snapshots = next));
    return {
      page,
      inspector,
      preview: { calls },
      items,
      candidates,
      filters,
      stream,
      stop,
      snapshot: (): DataSnapshot | undefined => snapshots.get('joined'),
    };
  }

  describe('record join query parameters through runtime', (): void => {
    it('sends approver-name only on the supplied business page main execute request', async (): Promise<void> => {
      const page = load('?approver-name=合成审批人甲', businessDocument);
      const items: JsonObject[] = [];
      const gateway = withIocRegionCandidates(
        createDqeGateway({
          endpoint,
          fetchImpl: async (url, init): Promise<Response> => {
            items.push(...JSON.parse(String(init?.body)).dsl_list);
            return fetch(url, init);
          },
        }),
      );
      const filters = createFilterState(
        new Map([
          [
            'mtime',
            {
              type: 'timeRange',
              from: '2026-11',
              to: '2026-11',
              selection: { mode: 'month', value: '2026-11' },
            },
          ],
        ]),
        page.filters ?? [],
        new Map(),
        { candidates: false },
      );
      const stream = orchestrate(page, gateway, filters);
      let snapshots: PageDataSnapshots = new Map();
      const stop = stream.subscribe((next): __m_PageDataSnapshots_2 => (snapshots = next));
      try {
        await vi.waitFor((): void =>
          expect(snapshots.get('decision-overview')).toMatchObject({
            status: 'ready',
            totalCount: 24,
          }),
        );
        const main = items.filter((item): boolean => item.query_type === 'object');
        expect(main).toHaveLength(1);
        expect(main[0]).toMatchObject({
          filter: {
            fields: expect.arrayContaining([
              { field_name: '审批人姓名', value_list: ['合成审批人甲'], operator: '=' },
            ]),
          },
        });
        const basics = items.filter((item): boolean => item.query_type !== 'object');
        expect(basics).toHaveLength(1);
        expect(JSON.stringify(basics)).not.toContain('审批人姓名');
        expect(JSON.stringify(basics)).toContain('商务ID');
        expect(items).toHaveLength(2);
      } finally {
        stop();
      }
    });
    it('filters only the domain source and preserves duplicate-business records, missing supplements and pagination', async (): Promise<void> => {
      const run = start('?approver-name=合成审批人甲');
      try {
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({ status: 'ready', totalCount: 3 }),
        );
        expect(run.snapshot()).toMatchObject({
          rows: [
            { 'record-id': 'A-1', 'owner-name': '合成责任人甲' },
            { 'record-id': 'A-2', 'owner-name': '合成责任人甲' },
          ],
        });
        const items = run.items;
        expect(items.filter((item): boolean => item.query_type === 'object')).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              filter: {
                fields: [{ field_name: '审批人姓名', value_list: ['合成审批人甲'], operator: '=' }],
              },
            }),
          ]),
        );
        const supplemental = JSON.stringify(items.filter((item): boolean => item.query_type !== 'object'));
        expect(supplemental).not.toContain('审批人姓名');
        expect(supplemental).toContain('商务ID');
        expect(run.page.sections[0].components[0].props.title).toBe('合成审批人甲 - 商务决策明细');
        run.stream.setQueryPage('joined', 1);
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({
            rows: [{ 'record-id': 'A-4', 'owner-name': null }],
            totalCount: 3,
          }),
        );
        expect(run.filters.blocked().size).toBe(0);
        expect(run.candidates).not.toHaveBeenCalled();
      } finally {
        run.stop();
      }
    });
    it('changes input at the next open, and optional missing input does not filter the main source', async (): Promise<void> => {
      for (const [search, totalCount] of [
        ['?approver-name=合成审批人乙', 1],
        ['', 4],
      ] as const) {
        const run = start(search);
        try {
          await vi.waitFor((): void =>
            expect(run.snapshot()).toMatchObject({ status: 'ready', totalCount }),
          );
          expect(run.candidates).not.toHaveBeenCalled();
          if (!search) {
            expect(run.page.sections[0].components[0].props.title).toBeUndefined();
          }
        } finally {
          run.stop();
        }
      }
    });
    it('keeps a supplemental-only parameter local and retains unmatched domain records as null', async (): Promise<void> => {
      const run = start('?owner-name=合成责任人甲');
      try {
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({ status: 'ready', totalCount: 4 }),
        );
        const main = JSON.stringify(run.items.filter((item): boolean => item.query_type === 'object'));
        expect(main).not.toContain('责任人名称');
        run.stream.setQueryPage('joined', 1);
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({
            rows: [
              { 'record-id': 'A-3', 'owner-name': null },
              { 'record-id': 'A-4', 'owner-name': null },
            ],
          }),
        );
        expect(run.candidates).not.toHaveBeenCalled();
      } finally {
        run.stop();
      }
    });
    it('keeps no-match input empty without querying supplements or candidates', async (): Promise<void> => {
      const run = start('?approver-name=没有匹配记录');
      try {
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({ status: 'empty', totalCount: 0 }),
        );
        expect(run.preview.calls.every((query): boolean => 'sequence' in query.fieldMappings)).toBe(true);
        expect(run.candidates).not.toHaveBeenCalled();
      } finally {
        run.stop();
      }
    });
    it('preserves transport failure instead of returning a partial join', async (): Promise<void> => {
      const run = start('?approver-name=合成审批人甲', 'error');
      try {
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({
            status: 'error',
            error: { code: 'DQE_TRANSPORT_ERROR' },
          }),
        );
        expect(run.inspector.currentIssues()).toMatchObject([{ dataSourceId: 'joined', code: 'DQE_TRANSPORT_ERROR' }]);
        expect(run.inspector.read()?.history[0]).toMatchObject({
          purpose: 'screen', roots: ['joined'], disposition: 'adopted', errorCode: 'DQE_TRANSPORT_ERROR',
        });
        expect(run.candidates).not.toHaveBeenCalled();
      } finally {
        run.stop();
      }
    });
    it('also preserves member-local inputs under explicit records query pagination', async (): Promise<void> => {
      const source = document.dataSources.joined.source;
      const { fallback: _fallback, records: _records, ...rest } = source;
      const raw = {
        ...document,
        schemaVersion: '6.76',
        filters: [],
        detailViews: undefined,
        params: {
          query: {
            dimensions: document.params.query.dimensions.filter(
              (param): boolean => param.id === 'approver-name' || param.id === 'owner-name',
            ),
          },
        },
        sections: [
          requiredFixture(
            document.sections.find((section): boolean => section.id === 'record-join-query-params'),
            'page section',
          ),
        ],
        dataSources: {
          decisions: document.dataSources.decisions,
          basics: document.dataSources.basics,
          joined: {
            ...document.dataSources.joined,
            source: {
              ...rest,
              members: {
                decision: { ...source.members.decision, canSelectPage: true },
                basic: { ...source.members.basic, canSelectPage: true },
              },
              pagination: { mode: 'query', pageSize: 2, batchSize: 2 },
              records: { maxBytes: 67108864, timeoutMs: 60000 },
            },
          },
        },
      };
      const run = start('?approver-name=合成审批人甲', 'ready', raw);
      try {
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({ status: 'ready', totalCount: 3 }),
        );
        run.stream.setQueryPage('joined', 1);
        await vi.waitFor((): void =>
          expect(run.snapshot()).toMatchObject({
            rows: [{ 'record-id': 'A-4', 'owner-name': null }],
          }),
        );
        expect(run.candidates).not.toHaveBeenCalled();
        expect(
          JSON.stringify(run.items.filter((item): boolean => item.query_type !== 'object')),
        ).not.toContain('审批人姓名');
      } finally {
        run.stop();
      }
    });
  });
});

describe('row-expansion', (): void => {
  function expandedView(id: string, instance?: RowTableInstance): TableQueryView {
    const row = requiredFixture(instance, 'expanded row');
    const stream = requiredFixture(row.stream, 'expanded row stream');
    return requiredFixture(stream.getQueryView(id), 'expanded table view');
  }

  interface Order {
    [key: string]: string | number;
    'customer-id': string;
    'order-id': string;
    product: string;
    amount: number;
  }
  interface OrderPage {
    rows: Order[];
    totalCount: number;
  }

  type Page = __m_Page_2;
  const flush = (): Promise<unknown> => new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  function fixture(kind = 'query'): { page: Page; table: TableComponent; rows: Row[] } {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            `../../../page/fixtures/contract-valid/table-row-expansion-${kind}.json`,
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const table = page.sections[0].components[0] as TableComponent;
    const source = page.dataSources.customers;
    if (source.source.type !== 'inline') {
      throw Error('fixture');
    }
    return { page, table, rows: source.source.rows };
  }
  function result(query: EffectiveQuery): OrderPage {
    const id = query.filterValues.find(
      (value): value is Extract<typeof value, { target: 'dimension' }> =>
        value.target === 'dimension',
    );
    const customer = id?.target === 'dimension' ? id.values[0] : 'none';
    const all = Array.from({ length: 25 }, (_, index): Order => ({
      'customer-id': String(customer),
      'order-id': `${customer}-${index}`,
      product: `产品${index}`,
      amount: index,
    }));
    const { search } = query;
    const matching = search
      ? all.filter((row): boolean => row.product.includes(search.query))
      : all;
    const { offset, limit } = requiredFixture(query.pagination, 'expanded query pagination');
    return {
      rows: matching.slice(offset, offset + limit),
      totalCount: matching.length,
    };
  }

  describe('isolated expanded table scopes', (): void => {
    it('counts expandable detail parents independently of subtotal and total rows', (): void => {
      const {
        table,
        rows: [first, second],
      } = fixture('inline');
      table.props.rowKindField = 'tier';
      const subtotal = { 'customer-id': 'subtotal', tier: 'subtotal' };
      const total = { 'customer-id': 'total', tier: 'total' };
      expect(singleExpandableParent(table, [subtotal, first, total])).toBe(first);
      expect(singleExpandableParent(table, [subtotal, total])).toBeUndefined();
      expect(singleExpandableParent(table, [first, second, total])).toBeUndefined();
      expect(singleExpandableParent(table, [first, { ...first }])).toBeUndefined();
    });
    it('does not execute child queries until expansion, including the initial page program', async (): Promise<void> => {
      const { page } = fixture();
      let calls = 0;
      expect(initialQuerySourceIds(page)).toEqual([]);
      const stop = orchestrate(page, {
        async fetchData(): Promise<{ rows: never[] }> {
          calls++;
          return { rows: [] };
        },
      }).subscribe((): void => {});
      await flush();
      expect(calls).toBe(0);
      stop();
    });
    it('keeps parent predicates, pages, page sizes and searches independent; ties use the mapped row key', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      const received: EffectiveQuery[] = [];
      const filters = new Map();
      const controller = createRowExpansionController(
        page,
        table,
        {
          async fetchData(query): Promise<OrderPage> {
            received.push(query);
            return result(query);
          },
        },
        {
          filters,
          params: new Map(),
          changed: (): void => {},
        },
      );
      controller.toggle(rows[0]);
      controller.toggle(rows[1]);
      await flush();
      expect(received).toHaveLength(2);
      expect(filters.size).toBe(0);
      expect(received[0].sort).toEqual([{ queryField: 'row_order_id', direction: 'asc' }]);
      const first = requiredFixture(controller.get(rows[0]), 'expanded row');
      const second = requiredFixture(controller.get(rows[1]), 'expanded row');
      requiredFixture(first.stream, 'expanded row stream').setQueryPage(first.table.data.main, 1);
      await flush();
      expect(requiredFixture(received.at(-1), 'latest query').pagination).toEqual({
        offset: 10,
        limit: 10,
      });
      expect(expandedView(second.table.data.main, second).pageIndex).toBe(0);
      requiredFixture(first.stream, 'expanded row stream').setQuerySort(first.table.data.main, [
        { field: 'product', direction: 'desc' },
      ]);
      await flush();
      expect(requiredFixture(received.at(-1), 'latest query').sort).toEqual([
        { queryField: 'row_product', direction: 'desc' },
      ]);
      requiredFixture(first.stream, 'expanded row stream').setQuerySearch(first.table.data.main, {
        fields: ['product'],
        query: '产品24',
      });
      await flush();
      expect(first.snapshots.get(first.table.data.main)).toMatchObject({
        status: 'ready',
        totalCount: 1,
      });
      expect(expandedView(second.table.data.main, second).search).toBeUndefined();
      requiredFixture(first.stream, 'expanded row stream').setQueryPageSize(
        first.table.data.main,
        20,
      );
      await flush();
      expect(requiredFixture(received.at(-1), 'latest query').pagination).toEqual({
        offset: 0,
        limit: 20,
      });
      controller.dispose();
    });
    it('cancels folded instances, discards ignored-abort late responses and starts afresh', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      const pending: Array<{
        query: EffectiveQuery;
        signal?: AbortSignal;
        finish: (value: ReturnType<typeof result>) => void;
      }> = [];
      const controller = createRowExpansionController(
        page,
        table,
        {
          fetchData(query, _context, signal): Promise<DataGatewayResult> {
            return new Promise((finish): number => pending.push({ query, signal, finish }));
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      controller.toggle(rows[0]);
      await flush();
      const old = requiredFixture(controller.get(rows[0]), 'expanded row');
      controller.toggle(rows[0]);
      expect(requiredFixture(pending[0].signal, 'abort signal').aborted).toBe(true);
      controller.toggle(rows[0]);
      await flush();
      pending[0].finish(result(pending[0].query));
      await flush();
      expect(controller.get(rows[0])).not.toBe(old);
      expect(
        requiredFixture(controller.get(rows[0]), 'expanded row').snapshots.get(old.table.data.main)
          ?.status,
      ).toBe('loading');
      pending[1].finish(result(pending[1].query));
      await flush();
      expect(expandedView(old.table.data.main, controller.get(rows[0])).pageIndex).toBe(
        0,
      );
      controller.dispose();
    });
    it('fails closed on missing bindings and duplicate child keys; retry retains its target window', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      let calls = 0;
      let fail = false;
      const controller = createRowExpansionController(
        page,
        table,
        {
          async fetchData(query): Promise<OrderPage> {
            calls++;
            if (fail) {
              throw Error('temporary');
            }
            return result(query);
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      // Valid instance identity with a missing bound input must not query.
      const binding = requiredFixture(table.props.rowExpansion, 'row expansion').data;
      if (binding.type !== 'query') {
        throw Error('fixture');
      }
      binding.bindings['customer-default'] = { source: 'row', field: 'customer-name' };
      controller.toggle({ 'customer-id': 'missing', 'customer-name': null });
      await flush();
      expect(calls).toBe(0);
      expect(
        requiredFixture(controller.get({ 'customer-id': 'missing' }), 'expanded row').snapshots.get(
          'orders-default',
        )?.status,
      ).toBe('error');
      controller.clear();
      binding.bindings['customer-default'] = { source: 'row', field: 'customer-id' };
      controller.toggle(rows[0]);
      await flush();
      const instance = requiredFixture(controller.get(rows[0]), 'expanded row');
      fail = true;
      requiredFixture(instance.stream, 'expanded row stream').setQueryPage(
        instance.table.data.main,
        1,
      );
      await flush();
      expect(instance.snapshots.get(instance.table.data.main)?.status).toBe('error');
      fail = false;
      controller.retry(rows[0]);
      await flush();
      expect(expandedView(instance.table.data.main, instance).pageIndex).toBe(1);
      expect(instance.snapshots.get(instance.table.data.main)?.status).toBe('ready');
      controller.dispose();
      const nested = fixture('inline');
      const duplicate = structuredClone(nested.rows[0]);
      const items = duplicate.orders;
      if (!Array.isArray(items)) {
        throw Error('fixture');
      }
      items[1]['order-id'] = items[0]['order-id'];
      const local = createRowExpansionController(
        nested.page,
        nested.table,
        {
          async fetchData(): Promise<never> {
            throw Error('unexpected');
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      local.toggle(duplicate);
      const duplicateChild = requiredFixture(local.get(duplicate), 'duplicate child row');
      expect(duplicateChild.snapshots.get(duplicateChild.table.data.main)?.status).toBe('error');
      local.dispose();
    });
    it('bounds concurrent scopes and removes a folded request from the queue', async (): Promise<void> => {
      const { page, table } = fixture();
      const pending: Array<{
        query: EffectiveQuery;
        finish: (value: ReturnType<typeof result>) => void;
      }> = [];
      const controller = createRowExpansionController(
        page,
        table,
        {
          fetchData(query): Promise<DataGatewayResult> {
            return new Promise((finish): number => pending.push({ query, finish }));
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      const parents = Array.from({ length: 6 }, (_, i): { 'customer-id': string } => ({
        'customer-id': `C${i}`,
      }));
      for (const parent of parents) {
        controller.toggle(parent);
      }
      await flush();
      expect(pending).toHaveLength(4);
      // This queued request must never reach the gateway.
      controller.toggle(parents[4]);
      pending[0].finish(result(pending[0].query));
      await flush();
      expect(pending).toHaveLength(5);
      expect(pending[4].query.filterValues).toContainEqual({
        target: 'dimension',
        queryField: 'row_customer',
        values: ['C5'],
      });
      controller.dispose();
      for (const request of pending) {
        request.finish(result(request.query));
      }
      await flush();
    });
  });

  describe('folded child table cache', (): void => {
    it('reopens the same successful child page without another request', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      let calls = 0;
      const control = createRowExpansionController(
        page,
        table,
        {
          async fetchData(query): Promise<OrderPage> {
            calls++;
            return result(query);
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      try {
        control.toggle(rows[0]);
        await flush();
        const child = requiredFixture(control.get(rows[0]), 'expanded row');
        requiredFixture(child.stream, 'expanded row stream').setQueryPage(child.table.data.main, 1);
        await flush();
        expect(calls).toBe(2);
        control.toggle(rows[0]);
        expect(control.get(rows[0])).toBeUndefined();
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(2);
        expect(expandedView(child.table.data.main, control.get(rows[0])).pageIndex).toBe(1);
        expect(
          requiredFixture(control.get(rows[0]), 'expanded row').snapshots.get(
            child.table.data.main,
          ),
        ).toMatchObject({
          status: 'ready',
          rows: [
            expect.objectContaining({ 'order-id': 'C01-10' }),
            ...Array.from({ length: 9 }, (): { asymmetricMatch: (other: unknown) => boolean } =>
              expect.anything(),
            ),
          ],
        });
      } finally {
        control.dispose();
      }
    });

    it('keeps parents isolated and evicts changed parent data and removed rows', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      let calls = 0;
      const control = createRowExpansionController(
        page,
        table,
        {
          async fetchData(query): Promise<OrderPage> {
            calls++;
            return result(query);
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      try {
        control.toggle(rows[0]);
        control.toggle(rows[1]);
        await flush();
        control.toggle(rows[0]);
        control.toggle(rows[1]);
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(2);
        control.toggle(rows[0]);
        const changed = { ...rows[0], amount: 42 };
        control.retain([changed, rows[1]]);
        control.toggle(changed);
        await flush();
        expect(calls).toBe(3);
        control.toggle(changed);
        control.retain([]);
        control.toggle(rows[1]);
        await flush();
        expect(calls).toBe(4);
      } finally {
        control.dispose();
      }
    });

    it('invalidates folded results on conditions, parameters, presentation revision and explicit clear', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      let calls = 0;
      const control = createRowExpansionController(
        page,
        table,
        {
          async fetchData(query): Promise<OrderPage> {
            calls++;
            return result(query);
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      const contexts = [
        {
          filters: new Map([
            [
              'customer-optional',
              { type: 'dimension' as const, dimension: 'row_customer', values: ['new'] },
            ],
          ]),
          params: new Map(),
        },
        { filters: new Map(), params: new Map([['tenant', 'new']]) },
      ];
      try {
        control.toggle(rows[0]);
        await flush();
        control.toggle(rows[0]);
        expect(calls).toBe(1);
        for (const [index, context] of contexts.entries()) {
          control.sync(rows, context);
          control.toggle(rows[0]);
          await flush();
          expect(calls).toBe(index + 2);
          control.toggle(rows[0]);
        }
        control.updatePresentation(undefined, 1);
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(4);
        control.toggle(rows[0]);
        control.clear();
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(5);
        control.toggle(rows[0]);
        control.invalidateCache();
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(6);
      } finally {
        control.dispose();
      }
    });

    it('retries a failed fold and caches a successful empty result', async (): Promise<void> => {
      const { page, table, rows } = fixture();
      let calls = 0;
      const control = createRowExpansionController(
        page,
        table,
        {
          async fetchData(): Promise<{ rows: never[]; totalCount: number }> {
            calls++;
            if (calls === 1) {
              throw Error('failed');
            }
            return { rows: [], totalCount: 0 };
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      try {
        control.toggle(rows[0]);
        await flush();
        expect(
          requiredFixture(control.get(rows[0]), 'expanded row').snapshots.get('orders-default')
            ?.status,
        ).toBe('error');
        control.toggle(rows[0]);
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(2);
        control.toggle(rows[0]);
        control.toggle(rows[0]);
        await flush();
        expect(calls).toBe(2);
        expect(
          requiredFixture(control.get(rows[0]), 'expanded row').snapshots.get('orders-default'),
        ).toMatchObject({
          status: 'empty',
          totalCount: 0,
        });
      } finally {
        control.dispose();
      }
    });

    it('bounds retained closed parents to twenty and disposes on page teardown', async (): Promise<void> => {
      const { page, table } = fixture();
      let calls = 0;
      const parents = Array.from({ length: 21 }, (_, i): { 'customer-id': string } => ({
        'customer-id': `P${i}`,
      }));
      const control = createRowExpansionController(
        page,
        table,
        {
          async fetchData(query): Promise<OrderPage> {
            calls++;
            return result(query);
          },
        },
        {
          filters: new Map(),
          params: new Map(),
          changed: (): void => {},
        },
      );
      try {
        for (const row of parents) {
          control.toggle(row);
          await flush();
          control.toggle(row);
        }
        expect(calls).toBe(21);
        control.toggle(parents[20]);
        await flush();
        expect(calls).toBe(21);
        control.toggle(parents[20]);
        control.toggle(parents[0]);
        await flush();
        expect(calls).toBe(22);
      } finally {
        control.dispose();
      }
    });
  });
});

describe('table-row-navigation', (): void => {
  const parsed = parsePage(
    JSON.parse(
      readFileSync(
        new URL(
          '../../../../pages/capabilities/navigation/navigation-source-capabilities.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const table = requiredFixture(
    page.sections.find((section): boolean => section.id === 'table-multi-source-navigation'),
    'navigation section',
  ).components.find(
    (component): component is Extract<typeof component, { type: 'table' }> =>
      component.type === 'table',
  );
  if (!table || table.type !== 'table') {
    throw Error('missing table');
  }
  const slots: NamedDataSlots = {};
  for (const [slot, id] of Object.entries(table.data)) {
    const source = page.dataSources[id];
    if (source.source.type !== 'inline') {
      throw Error('expected inline scenario');
    }
    slots[slot] = {
      fields: source.fields,
      snapshot: { status: 'ready', rows: source.source.rows },
    };
  }
  const rows = requiredFixture(slots.main, 'main source').snapshot.rows;
  const column = table.props.columns.find(
    (candidate): false | NavigationTarget | undefined =>
      'navigate' in candidate && candidate.navigate,
  );
  if (!column || !('navigate' in column) || !column.navigate) {
    throw Error('missing navigation');
  }
  const target = column.navigate;

  it.each(rows.map((row): { label: string; row: Row } => ({ label: `${row['biz-code']} / ${row['stage-name']}`, row })))(
    'navigates the current $label despite a shared join key',
    ({ row }): void => {
      const current = resolvePresentationRow(table, rows, row);
      expect(current).toBe(row);
      const result = resolveNavigationTarget(target, new Map(), new Map(), current);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw Error(result.message);
      }
      const url = new URL(result.href, 'https://example.invalid');
      expect(url.searchParams.get('project-name')).toBe(row['project-name']);
      expect(url.searchParams.get('rep-office-name')).toBe(row['rep-office-name']);
      expect(url.searchParams.get('stage-name')).toBe(row['stage-name']);
    },
  );

  it('continues rejecting stale ambiguous callbacks, removed rows and missing keys', (): void => {
    expect(resolvePresentationRow(table, rows, { ...rows[1] })).toBeUndefined();
    expect(resolvePresentationRow(table, [], rows[1])).toBeUndefined();
    const missing = {};
    expect(resolvePresentationRow(table, [missing], missing)).toBeUndefined();
    const refreshed = { ...rows[0], label: 'latest' };
    expect(resolvePresentationRow(table, [refreshed], rows[0])).toBe(refreshed);
  });

  it('keeps supplemental values joined by business code rather than visible row position', (): void => {
    const aligned = alignTableRows(slots, table.props.rowKey);
    expect(aligned.map((row): FieldValue | undefined => row.bySlot.headcount?.['approval-headcount'])).toEqual([
      1, 12, 12, 12,
    ]);
    expect(aligned.map((row): FieldValue | undefined => row.bySlot.basic?.['customer-name'])).toEqual([
      '合成客户甲',
      '合成客户乙',
      '合成客户乙',
      '合成客户乙',
    ]);
  });

  it('still evaluates action eligibility against the exact clicked stage', (): void => {
    const presentation = compilePresentation(page).evaluate({ filters: new Map() });
    const guarded = {
      ...target,
      enabledWhen: { row: 'stage-name', op: 'ne' as const, value: '地区部SDT' },
    };
    const allowed = resolvePresentationRow(table, rows, rows[1]);
    const disabled = resolvePresentationRow(table, rows, rows[2]);
    expect(presentation.gate(guarded, allowed, presentation.component(table.id)).enabled).toBe(
      true,
    );
    expect(presentation.gate(guarded, disabled, presentation.component(table.id)).enabled).toBe(
      false,
    );
  });
});
