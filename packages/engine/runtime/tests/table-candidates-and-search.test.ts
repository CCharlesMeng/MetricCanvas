import { expect, it, describe } from 'vitest';
import { createColumnCandidatesSession } from '../src/table/column-candidates/column-candidate-session';
import {
  type ColumnCandidateProgress,
  type ColumnCandidatesPage,
  createPageDataExecutor,
} from '@metriccanvas/data-execution';
import {
  type Page,
  parsePage,
  resolvePageParams as resolveDocument,
  type PageDocument,
} from '@metriccanvas/page';
import {
  type JsonObject,
  type FieldValue,
  type EffectiveQuery,
  type Row,
  tableSearchValue,
  type ConditionContext,
  type TableComponent,
  type TableQueryView,
  type DisplaySnapshot,
  hasHeaderDefaults,
  type Page as __m_Page_2,
} from '@metriccanvas/page/internal';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { effectiveDqeItem, createDqeGateway } from '@metriccanvas/data-execution/dqe';
import approval from '../../../../pages/business/dashboard/ioc/approval/rep-business-result.json';
import {
  type FilterValue,
  tableColumnPresentation,
  initialFilterValues,
  initializePageParams,
} from '@metriccanvas/data-execution/runtime';
import { reconcileColumnView } from '../src/table/reconcile-view';
import sample from '../../../page/fixtures/contract-valid/table-header-filter-defaults.json';
import { createTableController } from '../../runtime-ui/src/table/controller';
import { createTableSession } from '../src/table/table-session';
import { executionSourceKey } from '../src/execution';
import { resolvePageParams } from '../src/page-params';
import { type FixtureBatch, requiredFixture } from './required-fixture';

interface ReadyFacts {
  permissionRevision: string;
  permissions: Record<string, never>;
  values: { ready: { status: 'ready'; value: true } | { status: 'pending'; value?: undefined } };
}

type CandidateReadArgs = Parameters<Parameters<typeof createColumnCandidatesSession>[0]>;

describe('column-candidates', (): void => {
  it('ignores old successes and failures when an adapter ignores abort, and keeps search separate', async (): Promise<void> => {
    const calls: Array<{
      resolve: (page: ColumnCandidatesPage) => void;
      reject: (cause: unknown) => void;
      search: string;
      publish?: ColumnCandidateProgress;
    }> = [];
    let context = 'N';
    const session = createColumnCandidatesSession(
      (...args: CandidateReadArgs): Promise<ColumnCandidatesPage> =>
        new Promise((resolve, reject): number =>
          calls.push({ resolve, reject, search: args[1], publish: args[5] }),
        ),
      (): string => context,
      (): void => {},
    );
    session.open('office');
    calls[0].publish?.([{ value: 'early', label: '旧条件' }]);
    context = 'S';
    session.sync();
    calls[0].publish?.([{ value: 'late', label: '迟到旧值' }]);
    expect(session.snapshots().office.candidates).toEqual([]);
    calls[0].resolve({
      kind: 'values',
      candidates: [{ value: 'old', label: '旧值' }],
      totalCount: 1,
    });
    await Promise.resolve();
    expect(session.snapshots().office.status).toBe('loading');
    calls[1].resolve({ kind: 'values', candidates: [{ value: 1, label: '南区' }], totalCount: 1 });
    await Promise.resolve();
    expect(session.snapshots().office.candidates[0].value).toBe(1);
    context = 'E';
    session.sync();
    context = 'W';
    session.sync();
    calls[2].reject(Error('old error'));
    await Promise.resolve();
    await Promise.resolve();
    expect(session.snapshots().office.status).toBe('loading');
    calls[3].resolve({ kind: 'values', candidates: [], totalCount: 0 });
    await Promise.resolve();
    session.search('office', '天津');
    expect(calls[4].search).toBe('天津');
    session.dispose();
    calls[4].resolve({ kind: 'values', candidates: [{ value: 2, label: 'late' }], totalCount: 1 });
    await Promise.resolve();
    expect(session.snapshots()).toEqual({});
  });

  it('coalesces repeated bottom-scroll continuations while loading and stops after the final page', async (): Promise<void> => {
    const offsets: number[] = [];
    const pending: Array<(page: ColumnCandidatesPage) => void> = [];
    const session = createColumnCandidatesSession(
      (_field, _search, offset): Promise<ColumnCandidatesPage> => {
        offsets.push(offset);
        return new Promise((resolve): number => pending.push(resolve));
      },
      (): string => 'same-context',
      (): void => {},
    );
    session.open('office');
    pending[0]({ kind: 'values', candidates: [{ value: 'A', label: 'A' }], totalCount: 2 });
    await Promise.resolve();
    session.more('office');
    session.more('office');
    session.more('office');
    expect(offsets).toEqual([0, 1]);
    pending[1]({ kind: 'values', candidates: [{ value: 'B', label: 'B' }], totalCount: 2 });
    await Promise.resolve();
    session.more('office');
    expect(offsets).toEqual([0, 1]);
    expect(
      session.snapshots().office.candidates.map((candidate): string | number => candidate.value),
    ).toEqual(['A', 'B']);
    session.dispose();
  });

  it('keeps visible progress in order and serves later candidate pages from the same completed read', async (): Promise<void> => {
    const calls: Array<{
      publish?: ColumnCandidateProgress;
      finish: (page: ColumnCandidatesPage) => void;
    }> = [];
    const session = createColumnCandidatesSession(
      (...args: CandidateReadArgs): Promise<ColumnCandidatesPage> =>
        new Promise((finish): number => calls.push({ publish: args[5], finish })),
      (): string => 'same',
      (): void => {},
      { pageSize: 2 },
    );
    const a = { value: 'A', label: 'A' };
    const b = { value: 'B', label: 'B' };
    const c = { value: 'C', label: 'C' };
    session.open('office');
    calls[0].publish?.([c]);
    expect(session.snapshots().office).toEqual({ status: 'loading', candidates: [c], search: '' });
    calls[0].publish?.([c, b, a]);
    calls[0].finish({ kind: 'values', candidates: [a, b], totalCount: 3 });
    await Promise.resolve();
    expect(session.snapshots().office.candidates).toEqual([c, b]);
    session.more('office');
    expect(session.snapshots().office.candidates).toEqual([c, b, a]);
    expect(calls).toHaveLength(1);
    session.close('office');
    expect(session.snapshots().office.candidates).toEqual([a, b, c]);
    session.dispose();
  });
});

describe('candidate-preload', (): void => {
  interface PendingRequest {
    field: string;
    signal: AbortSignal;
    resolve: (page: ColumnCandidatesPage) => void;
    reject: (cause: unknown) => void;
  }

  function setup(): {
    session: ReturnType<typeof createColumnCandidatesSession>;
    calls: PendingRequest[];
    idle: Set<() => void>;
    context: (value: string) => void;
    runIdle: () => void;
  } {
    const idle = new Set<() => void>();
    const calls: PendingRequest[] = [];
    let context = 'one';
    const session = createColumnCandidatesSession(
      (field, _search, _offset, signal): Promise<ColumnCandidatesPage> =>
        new Promise((resolve, reject): number => calls.push({ field, signal, resolve, reject })),
      (): string => context,
      (): void => {},
      {
        fields: (): string[] => ['office', 'region'],
        schedule: (work): (() => void) => {
          idle.add(work);
          return (): void => {
            idle.delete(work);
          };
        },
      },
    );
    return {
      session,
      calls,
      idle,
      context(value: string): void {
        context = value;
      },
      runIdle(): void {
        const work = [...idle][0];
        idle.delete(work);
        work?.();
      },
    };
  }

  it('defers until visible and idle, serially preloads, and reuses the in-flight and ready results on open', async (): Promise<void> => {
    const test = setup();
    try {
      expect(test.calls).toHaveLength(0);
      test.session.preloadVisible(true);
      expect(test.calls).toHaveLength(0);
      test.runIdle();
      expect(test.calls.map((call): string => call.field)).toEqual(['office']);
      test.session.open('office');
      expect(test.calls).toHaveLength(1);
      test.calls[0].resolve({
        kind: 'values',
        candidates: [{ value: 'A', label: 'A' }],
        totalCount: 1,
      });
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      test.session.close('office');
      test.session.open('office');
      expect(test.calls).toHaveLength(1);
      test.runIdle();
      expect(test.calls[1].field).toBe('region');
      test.calls[1].resolve({ kind: 'values', candidates: [], totalCount: 0 });
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(test.idle.size).toBe(0);
    } finally {
      test.session.dispose();
    }
  });

  it('cancels hidden preloads, discards late results, invalidates conditions, and leaves failures for explicit retry', async (): Promise<void> => {
    const test = setup();
    try {
      test.session.preloadVisible(true);
      test.runIdle();
      test.session.preloadVisible(false);
      expect(test.calls[0].signal.aborted).toBe(true);
      test.calls[0].resolve({
        kind: 'values',
        candidates: [{ value: 'old', label: 'old' }],
        totalCount: 1,
      });
      await Promise.resolve();
      expect(test.session.snapshots().office.status).toBe('idle');
      test.context('two');
      test.session.sync();
      test.session.preloadVisible(true);
      test.runIdle();
      test.calls[1].reject(Error('failed'));
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(test.session.snapshots().office.status).toBe('error');
      test.runIdle();
      expect(test.calls[2].field).toBe('region');
      test.session.open('office');
      expect(test.calls[3].field).toBe('office');
    } finally {
      test.session.dispose();
    }
  });

  it('returns cancellation to idle so the next idle period can resume after a foreground query', async (): Promise<void> => {
    const test = setup();
    try {
      test.session.preloadVisible(true);
      test.runIdle();
      test.calls[0].reject(Object.assign(new Error('preempted'), { code: 'DQE_CANCELLED' }));
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(test.session.snapshots().office.status).toBe('idle');
      test.runIdle();
      expect(test.calls[1].field).toBe('office');
    } finally {
      test.session.dispose();
    }
  });
});

describe('空闲预热执行前的表列变化', (): void => {
  function queuedPreload(initialFields = ['office', 'region']): {
    session: ReturnType<typeof createColumnCandidatesSession>;
    jobs: Array<() => void>;
    calls: string[];
    fields: (next: string[]) => void;
  } {
    let fields = initialFields;
    const jobs: Array<() => void> = [];
    const calls: string[] = [];
    const session = createColumnCandidatesSession(
      async (field): Promise<ColumnCandidatesPage> => {
        calls.push(field);
        if (field === 'failed') {
          throw new Error('候选加载失败');
        }
        return { kind: 'values', candidates: [{ value: 0, label: '零' }], totalCount: 1 };
      },
      (field): string => field,
      (): void => {},
      {
        fields: (): string[] => fields,
        schedule(job): () => void {
          jobs.push(job);
          // Model an idle callback that has already crossed the cancellation boundary.
          return (): void => {};
        },
      },
    );
    session.preloadVisible(true);
    return {
      session,
      jobs,
      calls,
      fields(next): void {
        fields = next;
        session.retain(new Set(fields));
        session.sync();
      },
    };
  }

  async function runNext(jobs: Array<() => void>): Promise<void> {
    const next = jobs.shift();
    if (!next) {
      throw new Error('缺少空闲回调');
    }
    next();
    await new Promise<void>((resolve): void => {
      setImmediate(resolve);
    });
  }

  it('隐藏待预热列后仅按最新顺序读取可见列，重新加入时可再预热', async (): Promise<void> => {
    const { session, fields, calls, jobs } = queuedPreload();
    fields(['city', 'region']);
    await runNext(jobs);
    expect(calls).toEqual(['city']);
    expect(session.snapshots()).not.toHaveProperty('office');
    fields(['region', 'office', 'city']);
    await runNext(jobs);
    await runNext(jobs);
    expect(calls).toEqual(['city', 'region', 'office']);
    expect(jobs).toHaveLength(0);
    session.dispose();
  });

  it('手动打开已获得结果的列后，空闲回调不会重复查询', async (): Promise<void> => {
    const { session, calls, jobs } = queuedPreload();
    session.open('office');
    await Promise.resolve();
    expect(session.snapshots().office.status).toBe('ready');
    await runNext(jobs);
    expect(calls).toEqual(['office', 'region']);
    session.dispose();
  });

  it('主动打开失败后保留重试入口，不由旧预约自动重试', async (): Promise<void> => {
    const { session, calls, jobs } = queuedPreload(['failed']);
    session.open('failed');
    await Promise.resolve();
    await Promise.resolve();
    await runNext(jobs);
    expect(calls).toEqual(['failed']);
    expect(session.snapshots().failed.status).toBe('error');
    session.retry('failed');
    expect(calls).toEqual(['failed', 'failed']);
    session.dispose();
  });

  it('所有列离开后取消本次读取，下次出现时按需预热', async (): Promise<void> => {
    const { session, fields, calls, jobs } = queuedPreload();
    fields([]);
    await runNext(jobs);
    expect(calls).toEqual([]);
    expect(jobs).toHaveLength(0);
    fields(['office']);
    await runNext(jobs);
    expect(calls).toEqual(['office']);
    session.dispose();
  });

  it('隐藏、重显及销毁后的旧回调不恢复预热', async (): Promise<void> => {
    const { session, calls, jobs } = queuedPreload();
    session.preloadVisible(false);
    session.preloadVisible(true);
    await runNext(jobs);
    expect(calls).toEqual([]);
    await runNext(jobs);
    expect(calls).toEqual(['office']);
    session.dispose();
    await runNext(jobs);
    expect(calls).toEqual(['office']);
    expect(session.snapshots()).toEqual({});
  });
});

describe('table-search', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  const fixture = (): Page => ({
    schemaVersion: '6.21',
    id: 'query-search',
    dataSources: {
      records: {
        fields: {
          name: { type: 'string', role: 'dimension', queryField: '客户' },
          value: { type: 'number', role: 'measure', queryField: '金额' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['客户'],
                  output_metrics: ['金额'],
                  order: { offset: 0, limit: 10 },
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
            id: 'table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'records' },
            props: {
              pagination: { mode: 'query' },
              toolbar: { search: { fields: ['name'] } },
              columns: [{ field: 'name' }, { field: 'value' }],
            },
          },
        ],
      },
    ],
  });
  it('searches beyond the current page, resets offset, captures scope and restores paging on clear', async (): Promise<void> => {
    const rows: Row[] = Array.from({ length: 35 }, (_, index): { name: string; value: number } => ({
      name: `客户${index + 1}`,
      value: index + 1,
    }));
    const calls: EffectiveQuery[] = [];
    let snapshots: PageDataSnapshots = new Map();
    const page = fixture();
    const before = JSON.stringify(page);
    const stream = orchestrate(page, {
      async fetchData(query): Promise<{ rows: Row[]; totalCount: number }> {
        calls.push(query);
        const { search } = query;
        const matching = search
          ? rows.filter((row): boolean => String(row.name).includes(search.query))
          : rows;
        return {
          rows: matching.slice(
            query.pagination?.offset ?? 0,
            (query.pagination?.offset ?? 0) + (query.pagination?.limit ?? 10),
          ),
          totalCount: matching.length,
        };
      },
    });
    const dispose = stream.subscribe((value): void => {
      snapshots = value;
    });
    await flush();
    stream.setQueryPage('records', 2);
    await flush();
    stream.setQuerySearch('records', { fields: ['name'], query: ' 客户35 ' });
    await flush();
    expect(calls.at(-1)).toMatchObject({
      search: { queryFields: ['客户'], query: '客户35' },
      pagination: { offset: 0, limit: 10 },
    });
    expect(snapshots.get('records')).toMatchObject({
      status: 'ready',
      rows: [rows[34]],
      totalCount: 1,
    });
    expect(stream.captureQueries().get('records')?.search?.query).toBe('客户35');
    stream.setQuerySearch('records', { fields: ['name'], query: '' });
    await flush();
    expect(snapshots.get('records')).toMatchObject({ rows: rows.slice(0, 10), totalCount: 35 });
    expect(JSON.stringify(page)).toBe(before);
    dispose();
  });
  it('fails before transport when multi-field DQE search has no OR encoder', async (): Promise<void> => {
    const source = fixture().dataSources.records;
    const query: EffectiveQuery = {
      language: 'dqe',
      body: { dsl_list: [{}] },
      fieldMappings: source.fields,
      filterValues: [],
      search: { queryFields: ['客户', '项目'], query: '%_test' },
    };
    expect((): JsonObject => effectiveDqeItem(query)).toThrow('OR 匹配');
    let fetched = false;
    const gateway = createDqeGateway({
      fetchImpl: async (): Promise<never> => {
        fetched = true;
        throw new Error('transport must not run');
      },
    });
    await expect(gateway.fetchData(query)).rejects.toMatchObject({ code: 'DQE_CONFIG_ERROR' });
    expect(fetched).toBe(false);
  });
});

describe('table-slot-search', (): void => {
  it('keeps the visible supplementary search and removes it when its column is hidden', (): void => {
    const raw = structuredClone(approval);
    const filters: Array<{ id: string; type: string; label?: string; default?: unknown }> =
      raw.filters;
    filters.push({ id: 'show-project', type: 'boolean', label: '显示项目', default: true });
    const container = raw.sections[3].components[0].props;
    if (!('tabs' in container)) {
      throw new Error('Missing approval tabs');
    }
    const tableProps = container.tabs[3].components[0].props;
    if (!('columns' in tableProps) || !tableProps.columns) {
      throw new Error('Missing project columns');
    }
    Object.assign(tableProps.columns[0], {
      visibleWhen: { filter: 'show-project', part: 'value', op: 'eq', value: true },
    });
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const table = parsed.page.sections[3].components[0];
    if (table.type !== 'tabContainer') {
      throw new Error('Expected tabs');
    }
    const tab = table.props.tabs[3];
    if (!('components' in tab) || tab.components[0].type !== 'table') {
      throw new Error('Expected table tab');
    }
    const definition = tab.components[0];
    const context: ConditionContext = {
      declarations: parsed.page.filters ?? [],
      filters: new Map([['show-project', { type: 'boolean', value: true }]]),
    };
    const visible = tableColumnPresentation(parsed.page, definition, context);
    const view = {
      pageIndex: 0,
      pageSize: 10,
      sort: [],
      predicates: [],
      search: tableSearchValue(definition.props.toolbar?.search, '合成项目', 'project-name'),
    };
    expect(reconcileColumnView(view, visible, [], false).search).toEqual(view.search);
    const hidden = tableColumnPresentation(parsed.page, definition, {
      ...context,
      filters: new Map([['show-project', { type: 'boolean', value: false }]]),
    });
    expect(reconcileColumnView(view, hidden, [], false).search).toBeUndefined();
  });
});

describe('table-header-defaults', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  function fixture(remote = false): { page: Page; table: TableComponent } {
    const raw = structuredClone(sample);
    if (remote) {
      raw.sections[2].components = raw.sections[2].components.slice(0, 1);
      Object.assign(raw.dataSources.records, {
        fields: {
          id: { type: 'string', role: 'dimension', queryField: '编号' },
          status: { type: 'string', role: 'dimension', queryField: '状态' },
          code: { type: 'number', role: 'dimension', queryField: '编码' },
          region: { type: 'string', role: 'dimension', queryField: '区域' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['编号', '状态', '编码', '区域'],
                  output_metrics: [],
                  filter: { dims: [], metrics: [] },
                  order: { order_by_field: '编号', type: 'ASC', offset: 0, limit: 2 },
                },
              ],
            },
          },
        },
      });
      Reflect.deleteProperty(raw.sections[2].components[0].props, 'pagination');
    }
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const table = parsed.page.sections[2].components[0];
    if (table.type !== 'table') {
      throw Error('table fixture');
    }
    return { page: parsed.page, table };
  }
  it('applies every selected default value while intersecting the other column default', (): void => {
    const { page, table } = fixture();
    const column = table.props.columns[1];
    const source = page.dataSources.records.source;
    if (
      column.kind === 'group' ||
      column.filterable?.mode !== 'select' ||
      source.type !== 'inline'
    ) {
      throw Error('select fixture');
    }
    column.filterable.defaultValues = ['pending', 'approved'];
    expect(parsePage({ ...page, params: sample.params }).ok).toBe(true);
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
      { conditions: (): Map<string, FilterValue> => initialFilterValues(page.filters ?? []) },
    );
    expect(
      controller.present(table, source.rows, true).rows.map((row): FieldValue => row.id),
    ).toEqual(['A001', 'A002', 'A003']);
    controller.dispose();
  });
  it('isolates local defaults, preserves numeric values and never resurrects cleared or hidden constraints', (): void => {
    const { page, table } = fixture();
    let show = true;
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
      {
        conditions: (): Map<string, { type: 'dimension'; dimension: string; values: string[] }> =>
          new Map([
            [
              'show-status',
              {
                type: 'dimension',
                dimension: 'column-visibility',
                values: [show ? 'show' : 'hide'],
              },
            ],
          ]),
      },
    );
    expect(controller.headers(table)).toEqual({
      status: { mode: 'select', values: ['pending'] },
      code: { mode: 'select', values: [1] },
    });
    const other = page.sections[2].components[1];
    if (other.type !== 'table') {
      throw Error('table');
    }
    expect(controller.headers(other)).toEqual({ status: { mode: 'select', values: ['approved'] } });
    controller.header(table, 'code', null);
    show = false;
    controller.syncColumns(table);
    show = true;
    controller.syncColumns(table);
    expect(controller.headers(table)).toEqual({});
    expect(controller.headers(other)).toEqual({ status: { mode: 'select', values: ['approved'] } });
    controller.dispose();
  });
  it('includes all defaults in the first request and keeps them through inferred pagination and refresh', async (): Promise<void> => {
    const { page } = fixture(true);
    const requests: EffectiveQuery[] = [];
    const stream = orchestrate(page, {
      async fetchData(
        query,
      ): Promise<FixtureBatch<{ id: string; status: string; code: number; region: string }>> {
        requests.push(query);
        return {
          rows: [
            { id: 'A001', status: 'pending', code: 1, region: '华东' },
            { id: 'A003', status: 'pending', code: 1, region: '华北' },
          ],
          totalCount: 6,
        };
      },
    });
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0].tableFilters).toEqual([
      { target: 'dimension', queryField: '状态', values: ['pending'] },
      { target: 'dimension', queryField: '编码', values: [1] },
    ]);
    expect(stream.getQueryPageSize('records')).toBe(2);
    stream.setQueryPage('records', 1);
    await flush();
    expect(stream.getQueryView('records')?.predicates).toHaveLength(2);
    stream.setQueryHeaderFilters('records', {});
    await flush();
    stream.refreshQuery('records');
    await flush();
    expect(requests.at(-1)?.tableFilters).toBeUndefined();
    stop();
  });
  it('restores an explicitly empty view and resets to declaration defaults rather than restored user state', async (): Promise<void> => {
    const { page } = fixture(true);
    const empty: TableQueryView = { pageIndex: 0, pageSize: 2, sort: [], predicates: [] };
    const stream = orchestrate(
      page,
      {
        async fetchData(): Promise<FixtureBatch<never>> {
          return { rows: [], totalCount: 0 };
        },
      },
      undefined,
      undefined,
      undefined,
      {},
      {},
      new Map([['records', empty]]),
    );
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(stream.getQueryView('records')?.predicates).toEqual([]);
    stop();
    const defaults = {
      ...empty,
      predicates: [{ field: 'status', op: 'in' as const, values: ['pending'] }],
    };
    const session = createTableSession(
      empty,
      (): void => {},
      (value): TableQueryView => value,
      defaults,
    );
    session.resetDefault();
    expect(session.snapshot()).toEqual(defaults);
  });
  it('gates pending default column facts and releases one correctly filtered first request', async (): Promise<void> => {
    const { page, table } = fixture(true);
    const requests: EffectiveQuery[] = [];
    const column = table.props.columns[1];
    if (column.kind === 'group') {
      throw Error('field');
    }
    column.visibleWhen = { fact: 'ready', op: 'eq', value: true };
    Object.assign(page.dataSources.records.source, {
      initial: {
        capturedAt: '2026-11-03T00:00:00Z',
        rows: [{ 编号: 'STALE', 状态: 'approved', 编码: 2, 区域: '华南' }],
        totalCount: 1,
      },
    });
    let snapshot: DisplaySnapshot = {
      permissionRevision: '1',
      permissions: {},
      values: { ready: { status: 'pending' } },
    };
    const stream = orchestrate(
      page,
      {
        async fetchData(query): Promise<FixtureBatch<never>> {
          requests.push(query);
          return { rows: [], totalCount: 0 };
        },
      },
      undefined,
      undefined,
      undefined,
      { displayInputs: (): DisplaySnapshot => snapshot },
    );
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(requests).toEqual([]);
    snapshot = { ...snapshot, values: { ready: { status: 'ready', value: true } } };
    stream.syncPresentation?.();
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0].tableFilters).toHaveLength(2);
    stream.setQueryHeaderFilters('records', {});
    await flush();
    stream.syncPresentation?.();
    await flush();
    expect(stream.getQueryView('records')?.predicates).toEqual([]);
    stop();
  });
  it('rejects shared remote consumers and dependency users before they can inherit table defaults', (): void => {
    const { page, table } = fixture(true);
    page.sections[2].components.push({ ...table, id: 'other-table' });
    expect(parsePage({ ...page, params: sample.params })).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('必须独占') }),
      ]),
    });
    page.sections[2].components.pop();
    page.dataSources.downstream = structuredClone(page.dataSources.records);
    Object.assign(page.dataSources.downstream.source, {
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: ['编号'], output_metrics: [] }] },
        resultBindings: [
          {
            source: 'records',
            sourceField: 'id',
            target: { type: 'dimension', queryField: '编号' },
          },
        ],
      },
    });
    expect(parsePage({ ...page, params: sample.params }).ok).toBe(false);
  });
  it('rejects an unmapped remote default field instead of silently showing an unfiltered result', (): void => {
    const { page } = fixture(true);
    Reflect.deleteProperty(page.dataSources.records.fields.status, 'queryField');
    expect(parsePage({ ...page, params: sample.params })).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: '远程默认筛选字段必须具有 queryField 映射' }),
      ]),
    });
  });
  it('uses shared defaults in headless execution without serializing a filtered ordinary initial', async (): Promise<void> => {
    const { page } = fixture(true);
    const queries: EffectiveQuery[] = [];
    const output = await createPageDataExecutor({
      gateway: {
        async fetchData(query): Promise<FixtureBatch<never>> {
          queries.push(query);
          return { rows: [], totalCount: 0 };
        },
      },
    }).execute({ ...page, params: sample.params });
    expect(queries).toHaveLength(1);
    expect(queries[0].tableFilters).toHaveLength(2);
    expect(output.dataSources.records.source).not.toHaveProperty('initial');
  });
  it('does not reuse an execution receipt without proof of the table view even after an empty restore', async (): Promise<void> => {
    const { page } = fixture(true);
    const requests: EffectiveQuery[] = [];
    const receipt = {
      filters: new Map(),
      snapshots: new Map([
        ['records', { status: 'ready' as const, rows: [{ id: 'STALE' }], totalCount: 1 }],
      ]),
      sourceKeys: new Map([['records', executionSourceKey(page.dataSources.records)]]),
    };
    const restored = new Map([
      ['records', { pageIndex: 0, pageSize: 2, sort: [], predicates: [] }],
    ]);
    const stream = orchestrate(
      page,
      {
        async fetchData(query): Promise<FixtureBatch<never>> {
          requests.push(query);
          return { rows: [], totalCount: 0 };
        },
      },
      undefined,
      undefined,
      receipt,
      {},
      {},
      restored,
    );
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(requests).toHaveLength(1);
    expect(stream.captureRawSnapshots().get('records')).toMatchObject({ status: 'empty' });
    stop();
  });
  it('keeps successful-empty intersections empty without issuing an unbounded query', async (): Promise<void> => {
    const { page } = fixture(true);
    const source = page.dataSources.records.source;
    if (source.type !== 'query') {
      throw Error('query');
    }
    const body = source.query.body;
    if (!body) {
      throw Error('ordinary query');
    }
    body.dsl_list[0].filter = {
      dims: [{ dim_name: '状态', dim_value_list: ['approved'] }],
      metrics: [],
    };
    let calls = 0;
    const gateway = createDqeGateway({
      fetchImpl: async (): Promise<never> => {
        calls++;
        throw Error('empty intersection must not issue HTTP');
      },
    });
    const stream = orchestrate(page, gateway);
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(calls).toBe(0);
    expect(stream.captureRawSnapshots().get('records')).toMatchObject({
      status: 'empty',
      totalCount: 0,
    });
    stop();
  });
  it('ignores a late first-default response after the user clears the selection', async (): Promise<void> => {
    const { page } = fixture(true);
    let finish: (value: {
      rows: Array<{ id: string; status: string; code: number; region: string }>;
      totalCount: number;
    }) => void = (): void => {};
    const initial = new Promise<{
      rows: Array<{ id: string; status: string; code: number; region: string }>;
      totalCount: number;
    }>((resolve): typeof resolve => (finish = resolve));
    let calls = 0;
    const stream = orchestrate(page, {
      async fetchData(): typeof initial {
        calls++;
        return calls === 1 ? initial : { rows: [], totalCount: 0 };
      },
    });
    const stop = stream.subscribe((): void => {});
    await flush();
    stream.setQueryHeaderFilters('records', {});
    await flush();
    finish({ rows: [{ id: 'STALE', status: 'pending', code: 1, region: '华东' }], totalCount: 1 });
    await flush();
    expect(stream.getQueryView('records')?.predicates).toEqual([]);
    expect(stream.captureRawSnapshots().get('records')).toMatchObject({ status: 'empty' });
    stop();
  });
  it('keeps complete-query defaults local when the same complete result has multiple table consumers', (): void => {
    const { page, table } = fixture();
    const source = page.dataSources.records.source;
    if (source.type !== 'inline') {
      throw Error('inline');
    }
    Object.assign(page.dataSources.records, {
      fields: {
        id: { type: 'string', role: 'dimension', queryField: '编号' },
        status: { type: 'string', role: 'dimension', queryField: '状态' },
        code: { type: 'number', role: 'dimension', queryField: '编码' },
        region: { type: 'string', role: 'dimension', queryField: '区域' },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              { output_dims: ['编号', '状态', '编码', '区域'], output_metrics: [], order: {} },
            ],
          },
        },
      },
    });
    expect(parsePage({ ...page, params: sample.params }).ok).toBe(true);
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
      {
        conditions: (): Map<string, { type: 'dimension'; dimension: string; values: string[] }> =>
          new Map([
            [
              'show-status',
              { type: 'dimension', dimension: 'column-visibility', values: ['show'] },
            ],
          ]),
      },
    );
    expect(controller.headers(table)).toHaveProperty('status');
    controller.header(table, 'status', null);
    const other = page.sections[2].components[1];
    if (other.type !== 'table') {
      throw Error('table');
    }
    expect(controller.headers(other)).toEqual({ status: { mode: 'select', values: ['approved'] } });
    controller.dispose();
  });
});

describe('table-header-params', (): void => {
  type Page = __m_Page_2;
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  function document(remote = false): typeof sample {
    const raw = structuredClone(sample);
    raw.sections = raw.sections.filter(
      (section): boolean => section.id === 'parameter-initialization',
    );
    delete (raw as Partial<typeof raw>).filters;
    const decisions = raw.dataSources.decisions;
    raw.dataSources = { decisions } as typeof raw.dataSources;
    if (remote) {
      raw.sections[0].components = raw.sections[0].components.slice(0, 1);
      Object.assign(decisions, {
        fields: {
          'record-id': { type: 'string', role: 'dimension', queryField: '编号' },
          'is-valid': { type: 'string', role: 'dimension', queryField: '是否有效意见' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['编号', '是否有效意见'],
                  output_metrics: [],
                  filter: { dims: [], metrics: [] },
                  order: { offset: 0, limit: 2 },
                },
              ],
            },
          },
        },
      });
      Object.assign(raw.sections[0].components[0].props, { pagination: { mode: 'query' } });
    }
    return raw;
  }
  function instance(search = '', remote = false): { page: Page; table: TableComponent } {
    const parsed = parsePage(document(remote));
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const inputs = resolvePageParams(search, parsed.page.params ?? []);
    if (inputs.missing.length > 0) {
      throw Error('missing');
    }
    const page = initializePageParams(parsed.page, inputs.values);
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('table');
    }
    return { page, table };
  }
  const empty: TableQueryView = { pageIndex: 0, pageSize: 2, sort: [], predicates: [] };
  it('freezes repeated URL keys as initial input and gives local tables independent mutable views', (): void => {
    const { page, table } = instance('?is-valid=是');
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
    );
    expect(controller.headers(table)).toEqual({ 'is-valid': { mode: 'select', values: ['是'] } });
    controller.header(table, 'is-valid', { mode: 'select', values: ['否'] });
    expect(controller.headers(table)).toEqual({ 'is-valid': { mode: 'select', values: ['否'] } });
    controller.header(table, 'is-valid', null);
    controller.page(table, 1);
    controller.syncColumns(table);
    expect(controller.headers(table)).toEqual({});
    const other = page.sections[0].components[1];
    if (other.type !== 'table') {
      throw Error('table');
    }
    expect(controller.headers(other)).toEqual({ 'is-valid': { mode: 'select', values: ['是'] } });
    controller.header(table, 'is-valid', { mode: 'select', values: ['否', '是'] });
    expect(controller.headers(table)).toEqual({});
    controller.header(other, 'is-valid', { mode: 'select', values: ['否', '是'] });
    const source = page.dataSources.decisions.source;
    if (source.type !== 'inline') {
      throw Error('inline');
    }
    expect(controller.present(table, source.rows, true).rows).toHaveLength(4);
    expect(controller.present(other, source.rows, true).rows).toHaveLength(2);
    controller.dispose();
  });
  it.each(['', '?is-valid=是&is-valid=否'])(
    'optional absence or unrestricted full enum initializes empty: %s',
    (search): void => {
      const { page, table } = instance(search);
      const controller = createTableController(
        page,
        (): null => null,
        (): void => {},
      );
      expect(hasHeaderDefaults(table.props.columns)).toBe(true);
      expect(controller.headers(table)).toEqual({});
      controller.dispose();
    },
  );
  it('puts initial predicates on the first request; clear, page, refresh and frozen complete reads do not reapply input', async (): Promise<void> => {
    const { page } = instance('?is-valid=是', true);
    const queries: EffectiveQuery[] = [];
    const stream = orchestrate(page, {
      async fetchData(query): Promise<FixtureBatch<never>> {
        queries.push(query);
        return { rows: [], totalCount: 0 };
      },
    });
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(queries).toHaveLength(1);
    expect(queries[0].tableFilters).toEqual([
      { target: 'dimension', queryField: '是否有效意见', values: ['是'] },
    ]);
    stream.setQueryHeaderFilters('decisions', { 'is-valid': { mode: 'select', values: ['否'] } });
    await flush();
    expect(queries.at(-1)?.tableFilters?.[0]).toMatchObject({ values: ['否'] });
    stream.setQueryHeaderFilters('decisions', {});
    await flush();
    stream.setQueryPage('decisions', 1);
    await flush();
    stream.refreshQuery('decisions');
    await flush();
    const views = stream.captureViews();
    expect(views.get('decisions')?.predicates).toEqual([]);
    for await (const _ of requiredFixture(stream.getSourceProgram(), 'source program').read({
      roots: ['decisions'],
      conditions: new Map(),
      views,
      purpose: 'complete',
      freshness: 'refresh',
    })) {
      /* frozen export read */
    }
    expect(queries.at(-1)?.tableFilters).toBeUndefined();
    stop();
  });
  it('normalizes full enum before paged plan preparation and rejects invalid restored values', async (): Promise<void> => {
    const { page } = instance('?is-valid=是', true);
    const restored = {
      ...empty,
      predicates: [{ field: 'is-valid', op: 'in' as const, values: ['否', '是'] }],
    };
    const stream = orchestrate(
      page,
      {
        async fetchData(): Promise<FixtureBatch<never>> {
          return { rows: [], totalCount: 0 };
        },
      },
      undefined,
      undefined,
      undefined,
      {},
      {},
      new Map([['decisions', restored]]),
    );
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(stream.getQueryView('decisions')?.predicates).toEqual([]);
    stop();
    const invalid = orchestrate(
      page,
      {
        async fetchData(): Promise<never> {
          throw Error('must not query');
        },
      },
      undefined,
      undefined,
      undefined,
      {},
      {},
      new Map([
        [
          'decisions',
          { ...empty, predicates: [{ field: 'is-valid', op: 'in', values: ['unknown'] }] },
        ],
      ]),
    );
    expect((): (() => void) => invalid.subscribe((): void => {})).toThrow('表头筛选值不合法');
  });
  it('never trusts an ordinary initial or receipt without view proof, even with absent input or empty restore', async (): Promise<void> => {
    const { page } = instance('', true);
    Object.assign(page.dataSources.decisions.source, {
      initial: {
        capturedAt: '2026-11-04T00:00:00Z',
        rows: [{ 编号: 'STALE', 是否有效意见: '是' }],
        totalCount: 1,
      },
    });
    for (const execution of [
      undefined,
      {
        filters: new Map(),
        snapshots: new Map([
          [
            'decisions',
            {
              status: 'ready' as const,
              rows: [{ 'record-id': 'STALE', 'is-valid': '是' }],
              totalCount: 1,
            },
          ],
        ]),
        sourceKeys: new Map([['decisions', executionSourceKey(page.dataSources.decisions)]]),
      },
    ]) {
      let calls = 0;
      const stream = orchestrate(
        page,
        {
          async fetchData(): Promise<FixtureBatch<never>> {
            calls++;
            return { rows: [], totalCount: 0 };
          },
        },
        undefined,
        undefined,
        execution,
        {},
        {},
        new Map([['decisions', empty]]),
      );
      const stop = stream.subscribe((): void => {});
      await flush();
      expect(calls).toBe(1);
      expect(stream.captureRawSnapshots().get('decisions')).toMatchObject({ status: 'empty' });
      stop();
    }
  });
  it.each([undefined, ['是'], ['是', '否']])(
    'headless execution shares initialization and never writes viewless ordinary results: %j',
    async (value): Promise<void> => {
      const raw = document(true);
      if (value) {
        Object.assign(raw.params.query.dimensions[0], { dim_value_list: value });
      }
      const queries: EffectiveQuery[] = [];
      const output = await createPageDataExecutor({
        gateway: {
          async fetchData(query): Promise<FixtureBatch<never>> {
            queries.push(query);
            return { rows: [], totalCount: 0 };
          },
        },
      }).execute(raw as PageDocument);
      expect(queries).toHaveLength(1);
      expect(!!queries[0].tableFilters).toBe(value?.length === 1);
      expect(output.dataSources.decisions.source).not.toHaveProperty('initial');
    },
  );
  it('saved values seed once; explicit bad URL values never silently restore saved values', (): void => {
    const raw = document();
    Object.assign(raw.params.query.dimensions[0], { dim_value_list: ['是'] });
    const resolved = resolveDocument(raw);
    expect(resolved.ok).toBe(true);
    for (const value of [[], ['unknown'], ['是', '是'], [1], ['["是"]']]) {
      expect(resolveDocument(raw, { 'is-valid': value })).toMatchObject({ ok: false });
    }
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error('page');
    }
    expect(resolvePageParams('?is-valid=', parsed.page.params ?? []).missing).toEqual(['is-valid']);
    const inputs = resolvePageParams('?is-valid=unknown', parsed.page.params ?? []);
    expect((): __m_Page_2 => initializePageParams(parsed.page, inputs.values)).toThrow(
      '表头参数初值',
    );
  });
  it('invalidates a combination initial when a header-only parameter changes', (): void => {
    const raw = document(true);
    const resolved = resolveDocument(raw, { 'is-valid': ['否'] });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.resolvedPage.params?.[0].value).toEqual(['否']);
    }
  });
  it('gates a parameter-bearing pending column even when optional input is absent', async (): Promise<void> => {
    const { page, table } = instance('', true);
    const column = table.props.columns[1];
    if (column.kind === 'group') {
      throw Error('column');
    }
    column.visibleWhen = { fact: 'ready', op: 'eq', value: true };
    let ready = false;
    let calls = 0;
    const stream = orchestrate(
      page,
      {
        async fetchData(): Promise<FixtureBatch<never>> {
          calls++;
          return { rows: [], totalCount: 0 };
        },
      },
      undefined,
      undefined,
      undefined,
      {
        displayInputs: (): ReadyFacts => ({
          permissionRevision: '1',
          permissions: {},
          values: { ready: ready ? { status: 'ready', value: true } : { status: 'pending' } },
        }),
      },
    );
    const stop = stream.subscribe((): void => {});
    await flush();
    expect(calls).toBe(0);
    ready = true;
    stream.syncPresentation?.();
    await flush();
    expect(calls).toBe(1);
    expect(stream.getQueryView('decisions')?.predicates).toEqual([]);
    stop();
  });
  it('aborts initial parameter reads and discards their late responses after clear', async (): Promise<void> => {
    const { page } = instance('?is-valid=是', true);
    let finish: (result: { rows: []; totalCount: number }) => void = (): void => {};
    const first = new Promise<{ rows: []; totalCount: number }>(
      (resolve): typeof resolve => (finish = resolve),
    );
    let calls = 0;
    let signal: AbortSignal | undefined;
    const stream = orchestrate(page, {
      async fetchData(_query, _diagnostics, requestSignal): Promise<FixtureBatch<never>> {
        calls++;
        if (calls === 1) {
          signal = requestSignal;
          return first;
        }
        return { rows: [], totalCount: 0 };
      },
    });
    const stop = stream.subscribe((): void => {});
    await flush();
    stream.setQueryHeaderFilters('decisions', {});
    await flush();
    expect(signal?.aborted).toBe(true);
    finish({ rows: [], totalCount: 0 });
    await flush();
    expect(stream.getQueryView('decisions')?.predicates).toEqual([]);
    expect(stream.captureRawSnapshots().get('decisions')).toMatchObject({ status: 'empty' });
    stop();
  });
  it('normalizes a local select commit without discarding another column draft', (): void => {
    const { page, table } = instance('?is-valid=是');
    page.dataSources.decisions.fields.amount = { type: 'number', role: 'measure' };
    table.props.columns.push({ field: 'amount', filterable: { mode: 'numberRange' } });
    const controller = createTableController(
      page,
      (): null => null,
      (): void => {},
    );
    controller.header(table, 'amount', { mode: 'numberRange', from: 'invalid', to: '' });
    controller.header(table, 'is-valid', { mode: 'select', values: ['是', '否'] });
    expect(controller.headers(table)).toEqual({});
    expect(controller.render(table).headerFilters).toEqual({
      amount: { mode: 'numberRange', from: 'invalid', to: '' },
    });
    controller.dispose();
  });
});
