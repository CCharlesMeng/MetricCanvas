import { readFileSync } from 'node:fs';
import { expect, it, describe } from 'vitest';
import { createTableSession } from '../src/table/table-session';
import { normalizeHeaderDraft, createTableController } from '../../runtime-ui/src/table/controller';
import { type Page, parsePage } from '@metriccanvas/page';
import {
  type DataSnapshot,
  type EffectiveQuery,
  type TableComponent,
  type TableQueryView,
  type DisplaySnapshot,
} from '@metriccanvas/page/internal';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { createFilterState, type FilterValues, initialFilterValues } from '../src/filter-state';
import { tableColumnPresentation } from '@metriccanvas/data-execution/runtime';
import document from '../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { createPagedJoinPreview } from '../../../../apps/playground/fixtures/query-join-gateway';
import { type DataGateway, type DataGatewayResult } from '../src/ports';
import raw from '../../../page/fixtures/contract-valid/table-child-keyless.json';
import { createKeylessChildPreview } from '../../../../apps/playground/fixtures/child-keyless';
import { createRowExpansionController } from '../src/table/expansion';
import { requiredFixture } from './required-fixture';

describe('table-session', (): void => {
  it('commits once, resets pages on conditions and isolates stale correction', (): void => {
    const changes: unknown[] = [];
    const table = createTableSession(
      { pageIndex: 0, pageSize: 3, sort: [], predicates: [] },
      (view): number => changes.push(view),
    );
    table.setPage(2);
    const old = table.generation;
    table.setSort([{ field: 'rate', direction: 'desc' }]);
    expect(table.snapshot().pageIndex).toBe(0);
    expect(table.correct({ ...table.snapshot(), pageIndex: 9 }, old)).toBe(false);
    const same = table.generation;
    table.correct({ ...table.snapshot(), pageSize: 5 }, same);
    expect(table.generation).toBe(same);
    const frozen = table.snapshot();
    frozen.sort.length = 0;
    expect(table.snapshot().sort).toHaveLength(1);
    table.setPageSize(-1);
    expect(table.snapshot().pageSize).toBe(5);
    expect(changes).toHaveLength(2);
  });
  it('keeps nonnumeric and reversed drafts out of committed predicates; accepts a single endpoint', (): void => {
    expect(normalizeHeaderDraft({ mode: 'numberRange', from: '-', to: '' })).toBeUndefined();
    expect(normalizeHeaderDraft({ mode: 'numberRange', from: 'Infinity', to: '' })).toBeUndefined();
    expect(normalizeHeaderDraft({ mode: 'numberRange', from: '2', to: '1' })).toBeUndefined();
    expect(normalizeHeaderDraft({ mode: 'numberRange', from: '1.5', to: '' })).toEqual({
      mode: 'numberRange',
      from: 1.5,
    });
  });

  it('preserves ordinary large local select sets; composition row limits belong to the source recipe', (): void => {
    const table = createTableSession({ pageIndex: 0, pageSize: 20, sort: [], predicates: [] });
    expect(
      table.setHeaders({
        name: {
          mode: 'select',
          values: Array.from({ length: 1200 }, (_, index): string => String(index)),
        },
      }),
    ).toBe(true);
    const predicate = table.snapshot().predicates[0];
    expect(predicate.op === 'in' && predicate.values.length).toBe(1200);
  });
});

describe('automatic-table-pagination', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  const rows = (offset = 0, count = 20): Array<{ name: string; value: number }> =>
    Array.from({ length: count }, (_, index): { name: string; value: number } => ({
      name: `row-${offset + index}`,
      value: offset + index,
    }));
  function fixture(initial = true): Page {
    return {
      schemaVersion: '6.11',
      id: 'automatic-tables',
      filters: [{ id: 'region', type: 'dimension', dimension: 'name', label: '区域' }],
      dataSources: {
        records: {
          fields: {
            name: { type: 'string', role: 'dimension', queryField: 'name' },
            value: { type: 'number', role: 'measure', queryField: 'value' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['name'],
                    output_metrics: ['value'],
                    filter: { dims: [], metrics: [] },
                    order: { order_by_field: 'value', type: 'desc' },
                  },
                ],
              },
              filterBindings: { region: { target: 'dimension', queryField: 'name' } },
            },
            ...(initial
              ? { initial: { capturedAt: '2026-10-12T00:00:00Z', rows: rows(), totalCount: 714 } }
              : {}),
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'records' },
              props: { columns: [{ field: 'name' }, { field: 'value' }] },
            },
          ],
        },
      ],
    };
  }
  const table = (page: Page): TableComponent => page.sections[0].components[0] as TableComponent;

  describe('automatic query table pagination', (): void => {
    it('reuses the first screen, fetches later pages and retains page size on the last page', async (): Promise<void> => {
      const received: EffectiveQuery[] = [];
      let snapshots: PageDataSnapshots = new Map();
      const page = fixture();
      const before = JSON.stringify(page);
      const stream = orchestrate(page, {
        async fetchData(
          query,
        ): Promise<{ rows: Array<{ name: string; value: number }>; totalCount: number }> {
          received.push(query);
          const offset = query.pagination?.offset ?? 0;
          return { rows: rows(offset, Math.min(20, 714 - offset)), totalCount: 714 };
        },
      });
      const unsubscribe = stream.subscribe((next): void => {
        snapshots = next;
      });
      expect(received).toHaveLength(0);
      stream.setQueryPage('records', 1);
      await flush();
      expect(received[0]?.pagination).toEqual({ offset: 20, limit: 20 });
      expect(snapshots.get('records')).toMatchObject({ status: 'ready' });
      const secondPage = snapshots.get('records');
      expect(secondPage?.status === 'ready' ? secondPage.rows[0]?.name : undefined).toBe('row-20');
      stream.setQueryPage('records', 35);
      await flush();
      expect(received[1]?.pagination).toEqual({ offset: 700, limit: 20 });
      expect(snapshots.get('records')).toMatchObject({ status: 'ready', totalCount: 714 });
      const lastPage = snapshots.get('records');
      expect(lastPage?.status === 'ready' ? lastPage.rows : []).toHaveLength(14);
      expect(stream.captureQueries().get('records')?.pagination?.limit).toBe(20);
      expect(JSON.stringify(page)).toBe(before);
      unsubscribe();
    });

    it('activates after the first dynamic result without fetching the first page twice', async (): Promise<void> => {
      const received: EffectiveQuery[] = [];
      const stream = orchestrate(fixture(false), {
        async fetchData(
          query,
        ): Promise<{ rows: Array<{ name: string; value: number }>; totalCount: number }> {
          received.push(query);
          return { rows: rows(query.pagination?.offset ?? 0), totalCount: 1000 };
        },
      });
      const unsubscribe = stream.subscribe((): void => {});
      await flush();
      expect(received).toHaveLength(1);
      stream.setQueryPage('records', 49);
      await flush();
      expect(received[1]?.pagination).toEqual({ offset: 980, limit: 20 });
      unsubscribe();
    });

    it('resets to the first page on filters and never falls back to initial after a query error', async (): Promise<void> => {
      const page = fixture();
      const filters = createFilterState();
      const received: EffectiveQuery[] = [];
      let snapshots: PageDataSnapshots = new Map();
      const stream = orchestrate(
        page,
        {
          async fetchData(
            query,
          ): Promise<{ rows: Array<{ name: string; value: number }>; totalCount: number }> {
            received.push(query);
            if (received.length === 3) {
              throw new Error('page failed');
            }
            return { rows: rows(query.pagination?.offset ?? 0), totalCount: 714 };
          },
        },
        filters,
      );
      const unsubscribe = stream.subscribe((next): void => {
        snapshots = next;
      });
      stream.setQueryPage('records', 2);
      await flush();
      filters.write('region', { type: 'dimension', dimension: 'name', values: ['B'] });
      await flush();
      expect(received[1]?.pagination).toEqual({ offset: 0, limit: 20 });
      stream.setQueryPage('records', 1);
      await flush();
      expect(snapshots.get('records')?.status).toBe('error');
      unsubscribe();
    });

    it.each([
      'none',
      'shared',
      'dependency',
      'missing-total',
      'complete',
      'computed',
      'offset',
    ] as const)('does not infer query pagination for %s', async (mode): Promise<void> => {
      const page = fixture();
      const source = page.dataSources.records;
      if (mode === 'none') {
        table(page).props.pagination = { mode: 'none' };
      }
      if (mode === 'shared') {
        page.sections[0].components.push({ ...table(page), id: 'second-table' });
      }
      if (mode === 'dependency') {
        page.dataSources.dependent = {
          fields: { value: { type: 'number', role: 'measure' } },
          source: { type: 'inline', rows: [] },
          compute: [
            {
              op: 'joinAggregate',
              source: 'records',
              keys: [],
              values: [],
              onMissing: 'null',
            },
          ],
        };
      }
      if (source.source.type !== 'query') {
        throw Error('fixture');
      }
      if (mode === 'missing-total') {
        delete requiredFixture(source.source.initial, 'source.source.initial').totalCount;
      }
      if (mode === 'complete') {
        requiredFixture(source.source.initial, 'source.source.initial').totalCount = 20;
      }
      if (mode === 'computed') {
        source.compute = [
          {
            op: 'grandTotal',
            measures: ['value'],
            rowKind: { field: 'kind', value: 'total' },
            label: { field: 'name', value: '合计' },
          },
        ];
      }
      if (mode === 'offset') {
        requiredFixture(source.source.query.body, 'query body').dsl_list[0].order = {
          offset: 20,
          limit: 20,
        };
      }
      const received: EffectiveQuery[] = [];
      const stream = orchestrate(page, {
        async fetchData(
          query,
        ): Promise<{ rows: Array<{ name: string; value: number }>; totalCount: number }> {
          received.push(query);
          return { rows: rows(), totalCount: 714 };
        },
      });
      const unsubscribe = stream.subscribe((): void => {});
      stream.setQueryPage('records', 1);
      await flush();
      expect(received).toHaveLength(0);
      unsubscribe();
    });
  });
});

describe('table-column-visibility', (): void => {
  function fixture(): {
    page: Page;
    table: TableComponent;
  } {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../page/fixtures/contract-valid/table-column-visibility.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    const table = result.page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('expected fixture table');
    }
    return { page: result.page, table };
  }
  const filters = (value: string): FilterValues =>
    new Map([['columns', { type: 'dimension', dimension: 'column-mode', values: [value] }]]);
  const initial = (): TableQueryView => ({ pageIndex: 1, pageSize: 2, sort: [], predicates: [] });
  it('projects recursive headers and compound search fields without mutating declarations', (): void => {
    const { page, table } = fixture();
    const before = structuredClone(page);
    const model = tableColumnPresentation(page, table, {
      declarations: requiredFixture(page.filters, 'page.filters'),
      filters: filters('summary'),
    });
    expect(model.component.props.columns).toHaveLength(1);
    expect(model.search).toMatchObject({ fields: ['name', 'owner'] });
    expect(page).toEqual(before);
    const empty = tableColumnPresentation(page, table, {
      declarations: requiredFixture(page.filters, 'page.filters'),
      filters: filters('none'),
    });
    expect(empty.component.props.columns).toEqual([]);
    expect(empty.component.props.toolbar).toBeUndefined();
  });
  it('atomically removes hidden user constraints, retains defaults and is idempotent', (): void => {
    const { page, table } = fixture();
    const changes: TableQueryView[] = [];
    const session = createTableSession(
      { ...initial(), sort: [{ field: 'amount', direction: 'desc' }] },
      (view): number => changes.push(view),
    );
    const model = tableColumnPresentation(page, table, {
      declarations: requiredFixture(page.filters, 'page.filters'),
      filters: filters('summary'),
    });
    session.reconcileColumns(model);
    expect(session.snapshot().sort).toEqual([{ field: 'amount', direction: 'desc' }]);
    expect(session.snapshot().pageIndex).toBe(1);
    session.setSort([{ field: 'project', direction: 'asc' }]);
    session.setHeaders({ amount: { mode: 'numberRange', from: 200 } });
    session.setSearch({ fields: ['name', 'project', 'owner'], query: '华南' });
    const count = changes.length;
    expect(session.reconcileColumns(model)).toBe(true);
    expect(changes).toHaveLength(count + 1);
    expect(session.snapshot()).toMatchObject({
      pageIndex: 0,
      sort: [{ field: 'amount', direction: 'desc' }],
      predicates: [],
      search: { fields: ['name', 'owner'], query: '华南' },
    });
    expect(session.reconcileColumns(model)).toBe(false);
  });
  it('expands a surviving keyword when columns return but never resurrects a cleared search', (): void => {
    const { page, table } = fixture();
    let values = filters('full');
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
      { conditions: (): FilterValues => values },
    );
    controller.search(table, '华南');
    values = filters('summary');
    controller.syncColumns(table);
    expect(controller.view(table).search?.fields).toEqual(['name', 'owner']);
    values = filters('full');
    controller.syncColumns(table);
    expect(controller.view(table).search?.fields).toEqual(['name', 'project', 'owner']);
    values = filters('none');
    controller.syncColumns(table);
    expect(controller.view(table).search).toBeUndefined();
    values = filters('full');
    controller.syncColumns(table);
    expect(controller.view(table).search).toBeUndefined();
    controller.dispose();
  });
  it('clears invalid option and draft without submitting the old keyword against the fallback', (): void => {
    const { page } = fixture();
    const table = page.sections[1].components[0];
    if (table.type !== 'table') {
      throw Error();
    }
    let values = filters('full');
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
      { conditions: (): FilterValues => values },
    );
    controller.setSearchDraft(table, '华南项目');
    controller.search(table, '华南项目');
    expect(controller.view(table).search?.fields).toEqual(['project']);
    values = filters('summary');
    controller.syncColumns(table);
    expect(controller.searchOption(table)).toBe('name');
    expect(controller.searchDraft(table)).toBe('');
    expect(controller.view(table).search).toBeUndefined();
    values = filters('full');
    controller.syncColumns(table);
    expect(controller.searchOption(table)).toBe('name');
    controller.dispose();
  });
  it('keeps the page and request generation when an empty search only loses column metadata', (): void => {
    const { page, table } = fixture();
    const session = createTableSession(initial());
    session.setSearch({ fields: ['name', 'project'], query: '' });
    session.setPage(1);
    const generation = session.generation;
    const model = tableColumnPresentation(page, table, {
      declarations: requiredFixture(page.filters, 'page.filters'),
      filters: filters('summary'),
    });
    expect(session.reconcileColumns(model)).toBe(false);
    expect(session.snapshot().pageIndex).toBe(1);
    expect(session.snapshot().search).toBeUndefined();
    expect(session.generation).toBe(generation);
  });
});

describe('table-column-query', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  function fixture(): Page {
    return {
      schemaVersion: '6.62',
      id: 'column-query',
      dataSources: {
        records: {
          fields: {
            name: { type: 'string', role: 'dimension', queryField: 'name' },
            amount: { type: 'number', role: 'measure', queryField: 'amount' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['name'],
                    output_metrics: ['amount'],
                    order: { order_by_field: 'amount', type: 'desc' },
                  },
                ],
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              type: 'table',
              id: 'table',
              data: { main: 'records' },
              layout: { span: 12 },
              props: {
                columns: [
                  { field: 'name' },
                  {
                    field: 'amount',
                    sortable: true,
                    filterable: { mode: 'numberRange' },
                    visibleWhen: { fact: 'detail', op: 'eq', value: true },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }
  it('reconciles fact changes before query capture and sends one cleaned request', async (): Promise<void> => {
    const page = fixture();
    const requests: EffectiveQuery[] = [];
    let snapshot: DisplaySnapshot = {
      permissionRevision: 'same',
      permissions: {},
      values: { detail: { status: 'ready', value: true } },
    };
    const stream = orchestrate(
      page,
      {
        async fetchData(
          query,
        ): Promise<{ rows: Array<{ name: string; amount: number }>; totalCount: number }> {
          requests.push(structuredClone(query));
          return { rows: [{ name: 'A', amount: 1 }], totalCount: 1 };
        },
      },
      createFilterState(),
      undefined,
      undefined,
      { displayInputs: (): DisplaySnapshot => snapshot },
    );
    const dispose = stream.subscribe((): void => {});
    await flush();
    stream.setQuerySort('records', [{ field: 'amount', direction: 'asc' }]);
    await flush();
    stream.setQueryHeaderFilters('records', { amount: { mode: 'numberRange', from: 2 } });
    await flush();
    const count = requests.length;
    snapshot = { ...snapshot, values: { detail: { status: 'ready', value: false } } };
    stream.syncPresentation?.();
    await flush();
    expect(requests).toHaveLength(count + 1);
    expect(stream.captureViews().get('records')).toMatchObject({
      sort: [],
      predicates: [],
      pageIndex: 0,
    });
    expect(requests.at(-1)?.sort).toBeUndefined();
    expect(requests.at(-1)?.body.dsl_list[0].order).toEqual({
      order_by_field: 'amount',
      type: 'desc',
    });
    stream.syncPresentation?.();
    await flush();
    expect(requests).toHaveLength(count + 1);
    dispose();
  });
});

describe('progressive-columns', (): void => {
  const turn = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  it('keeps partial rows out of execution snapshots and discards a late prior-page supplement', async (): Promise<void> => {
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const section = requiredFixture(
      parsed.page.sections.find((item): boolean => item.id === 'paged-join-on-demand'),
      'paged-join-on-demand',
    );
    const scoped = { ...parsed.page, sections: [section] };
    const pending: Array<{
      result: Promise<DataGatewayResult>;
      resolve: (result: DataGatewayResult) => void;
    }> = [];
    const preview = createPagedJoinPreview();
    const gateway: DataGateway = {
      fetchData(query): Promise<DataGatewayResult> {
        if (!('project-status' in query.fieldMappings)) {
          return preview.dataGateway.fetchData(query);
        }
        return new Promise((resolve): number =>
          pending.push({ resolve, result: preview.dataGateway.fetchData(query) }),
        );
      },
    };
    const stream = orchestrate(scoped, gateway);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((value): PageDataSnapshots => (snapshots = value));
    await turn();
    expect(snapshots.get('pjod-projects')?.status).toBe('loading');
    expect(stream.captureRawSnapshots().get('pjod-projects')?.status).toBe('loading');
    expect(stream.captureProgress?.().get('pjod-projects')?.snapshot.rows[0]['project-name']).toBe(
      '测试项目1',
    );
    stream.setQueryPage('pjod-projects', 1);
    await turn();
    expect(stream.captureProgress?.().get('pjod-projects')?.snapshot.rows[0]['project-name']).toBe(
      '测试项目11',
    );
    pending[0].resolve(await pending[0].result);
    await turn();
    expect(stream.captureProgress?.().get('pjod-projects')?.snapshot.rows[0]['project-name']).toBe(
      '测试项目11',
    );
    expect(snapshots.get('pjod-projects')?.status).toBe('loading');
    pending[1].resolve(await pending[1].result);
    await turn();
    expect(snapshots.get('pjod-projects')?.status).toBe('ready');
    expect(stream.captureProgress?.().has('pjod-projects')).toBe(false);
    stop();
  });

  it('displays raw main columns while a bound aggregate is pending, with zero fallbacks still masked', async (): Promise<void> => {
    const pageInput: unknown = JSON.parse(
      readFileSync(
        new URL('../../../page/fixtures/contract-valid/query-cascade-page.json', import.meta.url),
        'utf8',
      ),
    );
    const parsed = parsePage(pageInput);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const calls: Array<{ id: string; resolve: (result: DataGatewayResult) => void }> = [];
    const gateway: DataGateway = {
      fetchData(_query, context): Promise<DataGatewayResult> {
        return new Promise((resolve): number =>
          calls.push({
            id: requiredFixture(context?.dataSourceIds?.[0], 'request source ID'),
            resolve,
          }),
        );
      },
    };
    const stream = orchestrate(parsed.page, gateway);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((value): PageDataSnapshots => (snapshots = value));
    calls[0].resolve({
      rows: [
        { 'commerce-id': 'A', 'customer-name': '客户', 'project-name': '项目', 'decision-time': 0 },
      ],
      totalCount: 1,
    });
    await turn();
    const main = 'project-efficiency-bottom5';
    const partial = stream.captureProgress?.().get(main);
    expect(snapshots.get(main)?.status).toBe('loading');
    expect(partial?.snapshot.rows[0]['project-name']).toBe('项目');
    expect(partial?.snapshot.rows[0]['rep-office-count']).toBeNull();
    expect(partial?.pendingFields).toContain('rep-office-count');
    requiredFixture(
      calls.find((call): boolean => call.id !== main),
      'secondary request',
    ).resolve({
      rows: [
        {
          'commerce-id': 'A',
          'stage-name': '代表处SDT',
          'decision-time': 0,
          'decision-count': 10,
        },
      ],
      totalCount: 1,
    });
    await turn();
    expect(snapshots.get(main)?.status).toBe('ready');
    stop();
  });
});

describe('child-row-key-optional', (): void => {
  function setup(declared = false): {
    controller: ReturnType<typeof createRowExpansionController>;
    row: { 'row-id': number; 'region-id': string; 'region-name': string; amount: number };
  } {
    const pageDocument = structuredClone(raw);
    const parsed = parsePage(pageDocument);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const table = requiredFixture(
      page.sections[0].components.find(
        (component): component is TableComponent => component.type === 'table',
      ),
      'table',
    );
    if (declared) {
      requiredFixture(table.props.rowExpansion, 'table.props.rowExpansion').table.rowKey =
        'office-id';
    }
    const filters = initialFilterValues(page.filters ?? []);
    const params = new Map();
    const controller = createRowExpansionController(
      page,
      table,
      createKeylessChildPreview().dataGateway,
      {
        filters,
        params,
        changed: (): void => {},
      },
    );
    const row = { 'row-id': 1, 'region-id': 'R01', 'region-name': '华东', amount: 1200 };
    controller.sync([row], { filters, params }, { status: 'unrestricted', identity: 'empty' });
    return { controller, row };
  }
  it('keeps repeated child keys as independent rows and resumes the folded page', async (): Promise<void> => {
    const { controller, row } = setup();
    try {
      controller.toggle(row);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            controller.get(row)?.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      const instance = requiredFixture(controller.get(row), 'expanded row');
      expect(instance.snapshots.get('office-detail')).toMatchObject({
        status: 'ready',
        totalCount: 6,
        rows: [
          { 'office-id': 'O101', amount: 360 },
          { 'office-id': 'O101', amount: 999 },
        ],
      });
      requiredFixture(instance.stream, 'instance.stream').setQueryPage('office-detail', 1);
      await expect
        .poll((): DataSnapshot | undefined => instance.snapshots.get('office-detail'))
        .toMatchObject({
          status: 'ready',
          rows: [{ 'office-id': 'O102' }, { 'office-id': 'O103' }],
        });
      controller.toggle(row);
      controller.toggle(row);
      expect(controller.get(row)).toBe(instance);
      expect(
        requiredFixture(instance.stream?.getQueryView('office-detail'), 'office-detail view')
          .pageIndex,
      ).toBe(1);
    } finally {
      controller.dispose();
    }
  });
  it('still rejects duplicated values when a child key is explicitly declared', async (): Promise<void> => {
    const { controller, row } = setup(true);
    try {
      controller.toggle(row);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            controller.get(row)?.snapshots.get('office-detail')?.status,
        )
        .toBe('error');
    } finally {
      controller.dispose();
    }
  });
});
