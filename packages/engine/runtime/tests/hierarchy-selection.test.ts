import { readFileSync } from 'node:fs';
import { expect, it, vi, describe } from 'vitest';
import { hierarchyFixture, hierarchySim, choose } from './hierarchy-fixture';
import {
  resolveHierarchySelection,
  hierarchyRows,
  rowExpansionFilters,
  createHierarchySelectionSession,
  hierarchyChoice,
} from '../src/table/hierarchy-selection';
import { createRowExpansionController } from '../src/table/expansion';
import { orchestrate } from '../src/orchestrator';
import { createFilterState } from '../src/filter-state';
import { initialQuerySourceIds } from '../../../data-execution/src/query/source-scope';
import { parsePage } from '@metriccanvas/page';
import { type Row, flattenPageComponents, type TableComponent } from '@metriccanvas/page/internal';
import { type DataGatewayResult, type FilterValues, type RuntimeDataGateway } from '../src';
import { requiredFixture } from './required-fixture';
import type { HierarchySelection } from '../src/internal';

function parseLegacyHierarchy(
  input: ReturnType<typeof hierarchyFixture>['document'],
): ReturnType<typeof parsePage> {
  const { iocHeader: _header, ...document } = input;
  const { 'office-region-lookup': _lookup, ...sources } = document.dataSources;
  const summary = sources['region-summary'];
  const detail = sources['office-detail'];
  const { resultScope: _scope, ...source } = summary.source;
  source.query.body.dsl_list[0].order = { offset: 0, limit: 2 };
  const {
    year: _year,
    product: _product,
    'detail-office': _office,
    ...detailBindings
  } = detail.source.query.filterBindings;

  const section = document.sections[0];
  const components = section.components.filter((component): boolean => component.type !== 'iocHeader');
  const table = requiredFixture(
    components.find((component): boolean => component.type === 'table'),
    'legacy hierarchy table',
  );
  const { rowExpansion, toolbar } = table.props;
  const { selection: _selection, ...expansion } = rowExpansion;
  const { export: _export, ...legacyToolbar } = toolbar;
  const { 'detail-office': _binding, ...bindings } = expansion.data.bindings;
  const props = {
    ...table.props,
    pagination: { mode: 'query' },
    toolbar: legacyToolbar,
    rowExpansion: {
      ...expansion,
      data: { ...expansion.data, filters: ['detail-region'], bindings },
    },
  };
  const legacyTable = { ...table, props };
  return parsePage({
    ...document,
    schemaVersion: '6.44',
    filters: document.filters.filter((filter): boolean => filter.id === 'detail-region'),
    dataSources: {
      ...sources,
      'region-summary': {
        ...summary,
        source: { ...source, query: { ...source.query, filterBindings: {} } },
      },
      'office-detail': {
        ...detail,
        source: {
          ...detail.source,
          query: { ...detail.source.query, filterBindings: detailBindings },
        },
      },
    },
    sections: [
      {
        ...section,
        components: components.map((component): typeof table | typeof legacyTable =>
          component === table ? legacyTable : component,
        ),
      },
      ...document.sections.slice(1),
    ],
  });
}

describe('hierarchy-selection', (): void => {
  const parent = { 'row-id': 1, 'region-id': 'R01', 'region-name': '华东', amount: 1200 };
  it('requires an own row binding for private filters with inherited names', (): void => {
    const { page, table, filters } = hierarchyFixture();
    const input = table.props.rowExpansion?.data;
    if (input?.type !== 'query') {
      throw new Error('Expected an expansion query');
    }
    const id = '__proto__';
    page.filters = [{ id, type: 'dimension', dimension: 'h_region' }];
    input.filters = [id];
    input.bindings = { [id]: { source: 'row', field: 'region-id' } };
    const read = (): FilterValues => rowExpansionFilters(page, table, parent, { filters, params: new Map() });
    expect(read().get(id)).toMatchObject({ values: ['R01'] });
    expect(filters.has(id)).toBe(false);
    input.bindings = {};
    expect(read).toThrow('详情参数不完整');
  });

  it('rejects stale child inputs when the table loses its expansion or selection', (): void => {
    const { page, table, filters } = hierarchyFixture();
    const context = { filters, params: new Map() };
    const choice = {
      status: 'selected' as const,
      identity: 'R01/O101',
      parentValue: 'R01',
      childValue: 'O101',
    };
    const expansion = table.props.rowExpansion;
    if (!expansion?.selection) {
      throw new Error('Expected hierarchy fixture');
    }
    const fetchData = vi.fn();
    const changed = vi.fn();
    const session = createHierarchySelectionSession(page, table, { fetchData }, changed);
    try {
      delete expansion.selection;
      expect((): void => session.sync(context)).toThrow('私有选择输入无效');
      expect((): FilterValues => rowExpansionFilters(page, table, parent, context, choice)).toThrow(
        '子级归属与当前父行不匹配',
      );
      delete table.props.rowExpansion;
      expect((): FilterValues => rowExpansionFilters(page, table, parent, context, choice)).toThrow(
        '私有选择输入无效',
      );
      expect(fetchData).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
      expect(filters.has('detail-office')).toBe(false);
    } finally {
      session.dispose();
    }
  });

  it('never injects a child value after its private dimension is removed', (): void => {
    const { page, table, filters } = hierarchyFixture();
    page.filters = page.filters?.filter((filter): boolean => filter.id !== 'detail-office');
    expect(
      (): FilterValues =>
        rowExpansionFilters(
          page,
          table,
          parent,
          { filters, params: new Map() },
          {
            status: 'selected',
            identity: 'R01/O101',
            parentValue: 'R01',
            childValue: 'O101',
          },
        ),
    ).toThrow('私有选择输入无效');
    expect(filters.has('detail-office')).toBe(false);
  });

  it('executes only the complete parent on first screen and keeps selection out of parent inputs', async (): Promise<void> => {
    const { page, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    const calls: string[] = [];
    const gateway = {
      ...sim.gateway,
      fetchData: ((q, c, s): Promise<DataGatewayResult> => {
        calls.push(requiredFixture(c?.dataSourceIds?.[0], 'request source ID'));
        return sim.gateway.fetchData(q, c, s);
      }) as typeof sim.gateway.fetchData,
    };
    const state = createFilterState(filters, page.filters ?? []);
    const stream = orchestrate(page, gateway, state);
    const stop = stream.subscribe((): void => {});
    try {
      expect(initialQuerySourceIds(page)).toEqual(['region-summary']);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            stream.captureRawSnapshots().get('region-summary')?.status,
        )
        .toBe('ready');
      expect(calls).toEqual(['region-summary']);
      state.write('region', {
        type: 'dimension',
        dimension: 'h_office',
        level: 'office',
        values: ['O101'],
      });
      await new Promise((r): NodeJS.Timeout => setTimeout(r, 5));
      expect(calls).toEqual(['region-summary']);
      expect(stream.captureRawSnapshots().get('region-summary')).toMatchObject({
        status: 'ready',
        rows: expect.any(Array),
      });
    } finally {
      stop();
      await sim.close();
    }
  });
  it('locates an office explicitly, projects a numeric-keyed parent and injects a private child input', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    try {
      const selected = choose(filters, 'O101');
      const context = { filters: selected, params: new Map() };
      const receipt = await resolveHierarchySelection(
        page,
        table,
        sim.gateway,
        context,
        new AbortController().signal,
      );
      expect(receipt).toMatchObject({ status: 'selected', parentValue: 'R01', childValue: 'O101' });
      expect(hierarchyRows(table, [parent, { 'row-id': 2, 'region-id': 'R02' }], receipt)).toEqual([
        parent,
      ]);
      const values = rowExpansionFilters(page, table, parent, context, receipt);
      expect(values.get('detail-office')).toMatchObject({ values: ['O101'] });
      expect(selected.has('detail-office')).toBe(false);
      expect((): Row[] => hierarchyRows(table, [parent, { ...parent, 'row-id': 99 }], receipt)).toThrow(
        '多行',
      );
      expect((): FilterValues =>
        rowExpansionFilters(page, table, { 'region-id': 'R02' }, context, receipt),
      ).toThrow('不匹配');
    } finally {
      await sim.close();
    }
  });
  it.each([
    ['O-empty', 'unresolved'],
    ['O-multi', 'ambiguous'],
  ])('fails closed for %s', async (office, status): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    try {
      const receipt = await resolveHierarchySelection(
        page,
        table,
        sim.gateway,
        { filters: choose(filters, office), params: new Map() },
        new AbortController().signal,
      );
      expect(receipt.status).toBe(status);
      expect(hierarchyRows(table, [parent], receipt)).toEqual([]);
    } finally {
      await sim.close();
    }
  });
  it('rejects illegal candidates, lookup failure and unavailable candidate evidence', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    try {
      const run = (
        office: string,
        gateway: import('../src').RuntimeDataGateway = sim.gateway,
      ): Promise<HierarchySelection> =>
        resolveHierarchySelection(
          page,
          table,
          gateway,
          { filters: choose(filters, office), params: new Map() },
          new AbortController().signal,
        );
      const empty = new Map(filters);
      empty.set('region', {
        type: 'dimension',
        dimension: 'h_office',
        level: 'office',
        values: [''],
      });
      await expect(
        resolveHierarchySelection(
          page,
          table,
          sim.gateway,
          { filters: empty, params: new Map() },
          new AbortController().signal,
        ),
      ).rejects.toThrow('稳定值');
      await expect(run('unknown')).rejects.toThrow();
      await expect(run('O-error')).rejects.toThrow();
      await expect(
        run('O101', {
          ...sim.gateway,
          fetchFilterCandidates: async (): Promise<{ kind: 'denied' }> => ({
            kind: 'denied' as const,
          }),
        }),
      ).rejects.toThrow();
    } finally {
      await sim.close();
    }
  });
  it('preserves expansion and committed state on refresh, resets paging before one request and honors manual collapse', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    const calls: number[] = [];
    const gateway = {
      ...sim.gateway,
      fetchData: ((q, c, s): Promise<DataGatewayResult> => {
        calls.push(q.pagination?.offset ?? -1);
        return sim.gateway.fetchData(q, c, s);
      }) as typeof sim.gateway.fetchData,
    };
    const control = createRowExpansionController(
      page,
      table,
      gateway,
      {
        filters,
        params: new Map(),
        changed: (): void => {},
      },
    );
    try {
      control.sync(
        [parent],
        { filters, params: new Map() },
        { status: 'unrestricted', identity: 'null' },
      );
      control.toggle(parent);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            control.get(parent)?.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      const instance = requiredFixture(control.get(parent), 'expanded row');
      requiredFixture(instance.stream, 'instance.stream').setQueryPage('office-detail', 1);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            instance.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      const changed = new Map(filters);
      changed.set('year', { type: 'dimension', dimension: 'h_year', values: ['2025'] });
      const before = calls.length;
      control.sync(
        [{ ...parent, amount: 960 }],
        { filters: changed, params: new Map() },
        { status: 'unrestricted', identity: 'null' },
      );
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            instance.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      expect(control.get(parent)).toBe(instance);
      expect(
        requiredFixture(instance.stream, 'instance.stream').getQueryView('office-detail')
          ?.pageIndex,
      ).toBe(0);
      expect(calls.slice(before)).toEqual([0]);
      control.toggle(parent);
      control.sync(
        [parent],
        { filters, params: new Map() },
        { status: 'unrestricted', identity: 'null' },
      );
      expect(control.get(parent)).toBeUndefined();
    } finally {
      control.dispose();
      await sim.close();
    }
  });
  it('auto-opens a ready singleton and removes the optional input for a parent choice', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    const selected = choose(filters, 'O101');
    const receipt = {
      status: 'selected' as const,
      identity: 'office-O101',
      parentValue: 'R01',
      childValue: 'O101',
    };
    const control = createRowExpansionController(
      page,
      table,
      sim.gateway,
      {
        filters: selected,
        params: new Map(),
        changed: (): void => {},
      },
    );
    try {
      control.sync([parent], { filters: selected, params: new Map() }, receipt, parent);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            control.get(parent)?.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      expect(
        requiredFixture(control.get(parent), 'expanded row').snapshots.get('office-detail'),
      ).toMatchObject({
        rows: [{ 'office-id': 'O101', amount: 360 }],
        totalCount: 1,
      });
      control.toggle(parent);
      control.sync([parent], { filters: selected, params: new Map() }, receipt);
      expect(control.get(parent)).toBeUndefined();
      const values = rowExpansionFilters(
        page,
        table,
        parent,
        { filters: choose(filters, 'R01', 'region-dept'), params: new Map() },
        { status: 'selected', identity: 'p', parentValue: 'R01' },
      );
      expect(values.has('detail-office')).toBe(false);
    } finally {
      control.dispose();
      await sim.close();
    }
  });
  it('cancels stale lookup receipts and does not repeat lookup for unconsumed business conditions', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    let calls = 0;
    const pending: Array<() => void> = [];
    const gateway = {
      ...sim.gateway,
      async fetchData(...args: Parameters<typeof sim.gateway.fetchData>): Promise<DataGatewayResult> {
        calls++;
        await new Promise<void>((resolve): number => pending.push(resolve));
        return sim.gateway.fetchData(...args);
      },
    };
    const session = createHierarchySelectionSession(page, table, gateway, (): void => {});
    try {
      session.sync({ filters: choose(filters, 'O101'), params: new Map() });
      await expect.poll((): number => pending.length).toBe(1);
      session.sync({ filters: choose(filters, 'O201'), params: new Map() });
      await expect.poll((): number => pending.length).toBe(2);
      pending[1]();
      await expect.poll((): string | undefined => session.snapshot().parentValue).toBe('R02');
      pending[0]();
      await new Promise((r): NodeJS.Timeout => setTimeout(r, 5));
      expect(session.snapshot().parentValue).toBe('R02');
      const next = choose(filters, 'O201');
      next.set('year', { type: 'dimension', dimension: 'h_year', values: ['2025'] });
      session.sync({ filters: next, params: new Map() });
      expect(calls).toBe(2);
    } finally {
      session.dispose();
      pending.forEach((done): void => done());
      await sim.close();
    }
  });
  it('restores committed search, sort and page size before refreshing a child', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    const received: import('@metriccanvas/page/internal').EffectiveQuery[] = [];
    const gateway = {
      ...sim.gateway,
      fetchData: ((q, c, s): Promise<DataGatewayResult> => {
        received.push(q);
        return sim.gateway.fetchData(q, c, s);
      }) as typeof sim.gateway.fetchData,
    };
    const control = createRowExpansionController(
      page,
      table,
      gateway,
      {
        filters,
        params: new Map(),
        changed: (): void => {},
      },
    );
    const context = { filters, params: new Map() };
    try {
      control.sync([parent], context, { status: 'unrestricted', identity: 'null' });
      control.toggle(parent);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            control.get(parent)?.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      const instance = requiredFixture(control.get(parent), 'expanded row');
      requiredFixture(instance.stream, 'instance.stream').setQuerySearch('office-detail', {
        fields: ['office-name'],
        query: '上海',
      });
      requiredFixture(instance.stream, 'instance.stream').setQuerySort('office-detail', [
        { field: 'amount', direction: 'desc' },
      ]);
      requiredFixture(instance.stream, 'instance.stream').setQueryPageSize('office-detail', 1);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            instance.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      const next = new Map(filters);
      next.set('year', { type: 'dimension', dimension: 'h_year', values: ['2025'] });
      const count = received.length;
      control.sync(
        [{ ...parent, amount: 960 }],
        { filters: next, params: new Map() },
        { status: 'unrestricted', identity: 'null' },
      );
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            instance.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      expect(received.slice(count)).toHaveLength(1);
      expect(received.at(-1)).toMatchObject({
        pagination: { offset: 0, limit: 1 },
        search: { query: '上海' },
        sort: [{ queryField: 'h_child_amount', direction: 'desc' }],
      });
    } finally {
      control.dispose();
      await sim.close();
    }
  });
  it('aborts a superseded child scope and discards an ignored-abort late response', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    type Result = Awaited<ReturnType<typeof sim.gateway.fetchData>>;
    const pending: Array<{ signal?: AbortSignal; finish: (v: Result) => void }> = [];
    const gateway = {
      ...sim.gateway,
      fetchData: ((_q, _c, signal): Promise<DataGatewayResult> =>
        new Promise<Result>((finish): number =>
          pending.push({ signal, finish }),
        )) as typeof sim.gateway.fetchData,
    };
    const control = createRowExpansionController(
      page,
      table,
      gateway,
      {
        filters,
        params: new Map(),
        changed: (): void => {},
      },
    );
    try {
      control.sync(
        [parent],
        { filters, params: new Map() },
        { status: 'unrestricted', identity: 'null' },
      );
      control.toggle(parent);
      await expect.poll((): number => pending.length).toBe(1);
      const next = new Map(filters);
      next.set('year', { type: 'dimension', dimension: 'h_year', values: ['2025'] });
      control.sync(
        [parent],
        { filters: next, params: new Map() },
        { status: 'unrestricted', identity: 'null' },
      );
      await expect.poll((): number => pending.length).toBe(2);
      expect(requiredFixture(pending[0].signal, 'pending[0].signal').aborted).toBe(true);
      pending[1].finish({
        rows: [{ 'office-id': 'current', 'office-name': '当前', amount: 2025 }],
        totalCount: 1,
      });
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            control.get(parent)?.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      pending[0].finish({
        rows: [{ 'office-id': 'late', 'office-name': '过期', amount: 2026 }],
        totalCount: 1,
      });
      await new Promise((r): NodeJS.Timeout => setTimeout(r, 5));
      expect(
        requiredFixture(control.get(parent), 'expanded row').snapshots.get('office-detail'),
      ).toMatchObject({
        rows: [{ 'office-id': 'current', amount: 2025 }],
      });
    } finally {
      control.dispose();
      await sim.close();
    }
  });

  it('opens the singleton again when the selected child is located under a new parent', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    const selected = choose(filters, 'O101');
    const control = createRowExpansionController(
      page,
      table,
      sim.gateway,
      {
        filters: selected,
        params: new Map(),
        changed: (): void => {},
      },
    );
    const first = {
      status: 'selected' as const,
      identity: 'office-O101',
      parentValue: 'R01',
      childValue: 'O101',
    };
    const second = { ...first, parentValue: 'R02' };
    const other = { 'row-id': 2, 'region-id': 'R02', amount: 900 };
    try {
      control.sync([parent], { filters: selected, params: new Map() }, first, parent);
      expect(control.get(parent)).toBeDefined();
      control.sync([other], { filters: selected, params: new Map() }, second, other);
      expect(control.get(parent)).toBeUndefined();
      expect(control.get(other)).toBeDefined();
      control.toggle(other);
      control.sync([parent], { filters: selected, params: new Map() }, first, parent);
      expect(control.get(parent)).toBeDefined();
    } finally {
      control.dispose();
      await sim.close();
    }
  });
  it('keeps a 6.44 numeric-keyed query-paginated parent working without lookup requests', async (): Promise<void> => {
    const { document } = hierarchyFixture();
    const sim = await hierarchySim();
    const parsed = parseLegacyHierarchy(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const table = requiredFixture(
      page.sections[0].components.find(
        (component): component is import('@metriccanvas/page/internal').TableComponent =>
          component.type === 'table',
      ),
      'table',
    );
    const calls: string[] = [];
    const gateway = {
      ...sim.gateway,
      fetchData: ((q, c, s): Promise<DataGatewayResult> => {
        calls.push(requiredFixture(c?.dataSourceIds?.[0], 'request source ID'));
        return sim.gateway.fetchData(q, c, s);
      }) as typeof sim.gateway.fetchData,
    };
    const stream = orchestrate(page, gateway);
    const stop = stream.subscribe((): void => {});
    const control = createRowExpansionController(
      page,
      table,
      gateway,
      {
        filters: new Map(),
        params: new Map(),
        changed: (): void => {},
      },
    );
    try {
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            stream.captureRawSnapshots().get('region-summary')?.status,
        )
        .toBe('ready');
      expect(calls).toEqual(['region-summary']);
      control.toggle(parent);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            control.get(parent)?.snapshots.get('office-detail')?.status,
        )
        .toBe('ready');
      expect(calls).toEqual(['region-summary', 'office-detail']);
      stream.setQueryPage('region-summary', 1);
      await expect
        .poll(
          (): 'error' | 'loading' | 'ready' | 'empty' | undefined =>
            stream.captureRawSnapshots().get('region-summary')?.status,
        )
        .toBe('ready');
      const snapshot = stream.captureRawSnapshots().get('region-summary');
      control.retain(snapshot?.status === 'ready' ? snapshot.rows : []);
      expect(control.get(parent)).toBeUndefined();
      expect(calls).toEqual(['region-summary', 'office-detail', 'region-summary']);
    } finally {
      stop();
      control.dispose();
      await sim.close();
    }
  });
  it('gates a retained lookup receipt while candidates refresh without rerunning unchanged ownership', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    let calls = 0;
    const gateway = {
      ...sim.gateway,
      async fetchData(...args: Parameters<typeof sim.gateway.fetchData>): Promise<DataGatewayResult> {
        calls++;
        return sim.gateway.fetchData(...args);
      },
    };
    const session = createHierarchySelectionSession(page, table, gateway, (): void => {});
    const context = { filters: choose(filters, 'O101'), params: new Map() };
    try {
      session.sync(context);
      await expect
        .poll(
          (): 'error' | 'unrestricted' | 'pending' | 'selected' | 'unresolved' | 'ambiguous' =>
            session.snapshot().status,
        )
        .toBe('selected');
      expect(calls).toBe(1);
      session.sync({ ...context, blocked: ['region'] });
      expect(session.snapshot().status).toBe('pending');
      session.sync({ ...context, blocked: [] });
      expect(session.snapshot()).toMatchObject({ status: 'selected', parentValue: 'R01' });
      expect(calls).toBe(1);
      session.sync({ filters: choose(filters), params: new Map() });
      expect(session.snapshot().status).toBe('unrestricted');
      session.sync(context);
      await expect.poll((): number => calls).toBe(2);
      await expect
        .poll(
          (): 'error' | 'unrestricted' | 'pending' | 'selected' | 'unresolved' | 'ambiguous' =>
            session.snapshot().status,
        )
        .toBe('selected');
    } finally {
      session.dispose();
      await sim.close();
    }
  });
});

describe('hierarchy-global-selection', (): void => {
  const parents = [
    { 'row-id': 1, 'region-id': 'R01' },
    { 'row-id': 2, 'region-id': 'R02' },
  ];
  function unusedGateway(): RuntimeDataGateway {
    return {
      fetchData: vi
        .fn<RuntimeDataGateway['fetchData']>()
        .mockRejectedValue(Error('unexpected query')),
    };
  }

  it('keeps all parents and parent-scoped child inputs for IOC global without mutating the selection', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const gateway = unusedGateway();
    const selected = choose(filters, '全球', 'region-dept');
    const before = JSON.stringify([...selected]);
    const context = { filters: selected, params: new Map() };
    expect(hierarchyRows(table, parents, hierarchyChoice(table, selected, page))).toEqual(parents);
    await expect(
      resolveHierarchySelection(
        page,
        table,
        gateway,
        { ...context, blocked: ['region'] },
        new AbortController().signal,
      ),
    ).rejects.toThrow('候选确认');
    const receipt = await resolveHierarchySelection(
      page,
      table,
      gateway,
      context,
      new AbortController().signal,
    );
    expect(receipt).toMatchObject({
      status: 'unrestricted',
      identity: JSON.stringify(['region-dept', ['全球']]),
    });
    expect(hierarchyRows(table, parents, receipt)).toEqual(parents);
    const child = rowExpansionFilters(page, table, parents[0], context, receipt);
    expect(child.get('detail-region')).toMatchObject({ values: ['R01'] });
    expect(child.has('detail-office')).toBe(false);
    expect(JSON.stringify([...selected])).toBe(before);
    expect(gateway.fetchData).not.toHaveBeenCalled();
  });

  it('discards a late office lookup after switching to global', async (): Promise<void> => {
    const { page, table, filters } = hierarchyFixture();
    const sim = await hierarchySim();
    let release!: () => void;
    const pending = new Promise<void>((resolve): void => {
      release = resolve;
    });
    const fetchData = vi.fn<RuntimeDataGateway['fetchData']>(
      async (): Promise<{ rows: Array<{ 'located-region-id': string }>; totalCount: number }> => {
        await pending;
        return { rows: [{ 'located-region-id': 'R01' }], totalCount: 1 };
      },
    );
    const session = createHierarchySelectionSession(
      page,
      table,
      { ...sim.gateway, fetchData },
      (): void => {},
    );
    try {
      session.sync({ filters: choose(filters, 'O101'), params: new Map() });
      await expect.poll((): number => fetchData.mock.calls.length).toBe(1);
      session.sync({ filters: choose(filters, '全球', 'region-dept'), params: new Map() });
      expect(session.snapshot().status).toBe('unrestricted');
      release();
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 5));
      expect(session.snapshot()).toMatchObject({
        status: 'unrestricted',
        identity: JSON.stringify(['region-dept', ['全球']]),
      });
      expect(session.snapshot().childValue).toBeUndefined();
      expect(hierarchyRows(table, parents, session.snapshot())).toEqual(parents);
    } finally {
      release();
      session.dispose();
      await sim.close();
    }
  });

  it('uses the same global rule in the live session while preserving candidate blocking', (): void => {
    const { page, table, filters } = hierarchyFixture();
    const gateway = unusedGateway();
    const context = { filters: choose(filters, '全球', 'region-dept'), params: new Map() };
    const session = createHierarchySelectionSession(page, table, gateway, (): void => {});
    try {
      session.sync({ ...context, blocked: ['region'] });
      expect(session.snapshot().status).toBe('pending');
      session.sync(context);
      expect(session.snapshot().status).toBe('unrestricted');
      expect(hierarchyRows(table, parents, session.snapshot())).toEqual(parents);
      expect(gateway.fetchData).not.toHaveBeenCalled();
    } finally {
      session.dispose();
    }
  });

  it('retains strict matching for ordinary trees and for non-global IOC values', (): void => {
    const { page, table, filters } = hierarchyFixture();
    const ordinary = { ...page, sections: [], iocHeader: undefined };
    const global = hierarchyChoice(table, choose(filters, '全球', 'region-dept'), ordinary);
    expect(global).toMatchObject({ status: 'selected', parentValue: '全球' });
    expect(hierarchyRows(table, parents, global)).toEqual([]);
    const region = hierarchyChoice(table, choose(filters, 'R01', 'region-dept'), page);
    expect(region).toMatchObject({ status: 'selected', parentValue: 'R01' });
    expect(hierarchyRows(table, parents, region)).toEqual([parents[0]]);
  });

  it('shows the actual authorization page parents when its Region is global', async (): Promise<void> => {
    const document: unknown = JSON.parse(
      readFileSync(
        new URL(
          '../../../../pages/business/dashboard/ioc/approval/authorization-norms.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const parsed = parsePage(document);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      throw Error('page');
    }
    const table = requiredFixture(
      flattenPageComponents(parsed.page).find((c): c is TableComponent => c.type === 'table'),
      'table',
    );
    const context = { filters: choose(new Map(), '全球', 'region-dept'), params: new Map() };
    const receipt = await resolveHierarchySelection(
      parsed.page,
      table,
      unusedGateway(),
      context,
      new AbortController().signal,
    );
    expect(receipt.status).toBe('unrestricted');
    const rows = [{ 'region-dept': '华东地区部' }, { 'region-dept': '欧洲地区部' }];
    expect(hierarchyRows(table, rows, receipt)).toEqual(rows);
  });
});
