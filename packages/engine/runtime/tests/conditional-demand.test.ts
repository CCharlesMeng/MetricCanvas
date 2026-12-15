import { expect, it, describe } from 'vitest';
import example from '../../../page/fixtures/contract-valid/conditional-query-demand.json';
import { parsePage } from '@metriccanvas/page';
import {
  type FilterDeclaration,
  type JsonValue,
  type DataSnapshot,
  type DisplaySnapshot,
  type EffectiveQuery,
  type Page,
  type TableComponent,
  resolvePeriodSelection,
} from '@metriccanvas/page/internal';
import {
  activeSourceIds,
  presentationQuerySources,
  createSourceProgram,
  initialFilterValues,
} from '@metriccanvas/data-execution/runtime';
import { createPageDataExecutor } from '../../../../packages/data-execution/src/execute';
import { compilePresentation } from '../src/presentation';
import {
  createFilterState,
  type FilterValue,
  initialFilterValues as __m_initialFilterValues_2,
} from '../src/filter-state';
import { orchestrate } from '../src/orchestrator';
import { prepareExportSnapshots } from '../src/export-snapshots';
import { prepareTableExport } from '../../runtime-ui/src/table/export/prepare';
import cardDemand from './fixtures/card-comparison-demand.json';
import __m_example_2 from '../../../page/fixtures/contract-valid/conditional-compute-demand.json';
import { createPageDataExecutor as __m_createPageDataExecutor_2 } from '@metriccanvas/data-execution';
import { readFileSync } from 'node:fs';
import { type RuntimeDataGateway } from '../src';
import { type FixtureBatch, type FixtureGateway, requiredFixture } from './required-fixture';

describe('conditional-query-demand', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));
  function fixture(): Page {
    const parsed = parsePage(structuredClone(example));
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  function state(shown = true): ReturnType<typeof createFilterState> {
    return createFilterState(
      new Map<string, FilterValue>([
        ['show-detail', { type: 'boolean', value: shown }],
        ['scope', { type: 'dimension', dimension: 'scope', values: ['A'] }],
      ]),
    );
  }
  function context(
    filters: ReturnType<typeof state>,
    page: Page,
  ): { declarations: FilterDeclaration[]; filters: Map<string, FilterValue> } {
    let values = new Map<string, FilterValue>();
    filters.subscribe((next): Map<string, FilterValue> => (values = new Map(next)))();
    return { declarations: page.filters ?? [], filters: values };
  }
  function rows(query: EffectiveQuery): Array<{ name: string }> {
    return [
      {
        name: '合成对象',
        ...Object.fromEntries(
          Object.entries(query.fieldMappings)
            .filter(([id]): boolean => id !== 'name')
            .map(([id]): [string, number] => [id, 10]),
        ),
      },
    ];
  }
  function gateway(requests: EffectiveQuery[]): FixtureGateway<{ name: string }> {
    return {
      async fetchData(
        query: EffectiveQuery,
      ): Promise<{ rows: Array<{ name: string }>; totalCount: number }> {
        requests.push(structuredClone(query));
        return { rows: rows(query), totalCount: 1 };
      },
    };
  }

  it('stops hidden-only slots, narrows shared metrics and restores current filters without mutating declarations', async (): Promise<void> => {
    const page = fixture();
    const before = structuredClone(page);
    const requests: EffectiveQuery[] = [];
    const filters = state(false);
    const stream = orchestrate(page, gateway(requests), filters);
    const dispose = stream.subscribe((): void => {});
    await flush();
    expect(requests).toHaveLength(2);
    expect(
      requests.every(
        (query): boolean => !('score' in query.fieldMappings) && !('rate' in query.fieldMappings),
      ),
    ).toBe(true);
    const rendered = compilePresentation(page).evaluate(context(filters, page)).sections[0]
      .components[0] as TableComponent;
    expect(rendered.data).toEqual({ main: 'records' });
    filters.write('scope', { type: 'dimension', dimension: 'scope', values: ['B'] });
    await flush();
    expect(requests).toHaveLength(4);
    filters.write('show-detail', { type: 'boolean', value: true });
    await flush();
    expect(requests).toHaveLength(6);
    for (const query of requests.slice(4)) {
      expect(query.filterValues).toEqual(
        expect.arrayContaining([expect.objectContaining({ values: ['B'] })]),
      );
    }
    expect(requests.slice(4).some((query): boolean => 'score' in query.fieldMappings)).toBe(true);
    expect(requests.slice(4).some((query): boolean => 'rate' in query.fieldMappings)).toBe(true);
    expect(page).toEqual(before);
    dispose();
  });

  it('unions shared consumers and keeps business ordering and calculation dependencies', (): void => {
    const page = fixture();
    const filters = state(false);
    const input = context(filters, page);
    const chart = page.sections[0].components[1];
    page.sections[0].components.push({
      ...chart,
      id: 'shared-chart',
      props: { ...chart.props },
    } as typeof chart);
    const shared = page.sections[0].components[2];
    if (shared.type !== 'barChart') {
      throw Error('chart expected');
    }
    shared.props.series = [{ field: 'rate' }];
    expect(presentationQuerySources(page, input).get('trend')).toEqual(page.dataSources.trend);
    page.sections[0].components.pop();
    const trend = page.dataSources.trend;
    if (trend.source.type !== 'query') {
      throw Error('query expected');
    }
    requiredFixture(trend.source.query.body, 'query body').dsl_list[0].order = {
      order_by_field: 'rate',
      type: 'desc',
    };
    expect(presentationQuerySources(page, input).get('trend')).toEqual(trend);
    page.dataSources.records.compute = [
      {
        op: 'joinAggregate',
        source: 'details',
        keys: [{ local: 'name', foreign: 'name' }],
        values: [{ field: 'score', output: 'computed', aggregate: 'unique' }],
        onMissing: 'null',
      },
    ];
    expect(activeSourceIds(page, {}, input).has('details')).toBe(false);
    page.dataSources.records.compute.push({
      op: 'sumFields',
      fields: ['computed'],
      output: 'derived',
      onMissing: 'null',
    });
    expect(activeSourceIds(page, {}, input).has('details')).toBe(true);
  });

  it('retains a chart order field even when its series is hidden', (): void => {
    const page = fixture();
    const chart = page.sections[0].components[1];
    if (chart.type !== 'barChart') {
      throw Error('chart expected');
    }
    chart.props.order = { field: 'rate', direction: 'desc' };
    const input = context(state(false), page);
    const trend = presentationQuerySources(page, input).get('trend');
    expect(trend).toMatchObject({
      fields: { rate: { queryField: 'rate' } },
      source: {
        query: {
          body: {
            dsl_list: [
              expect.objectContaining({ output_metrics: expect.arrayContaining(['rate']) }),
            ],
          },
        },
      },
    });
  });

  it('stops an all-hidden table but preserves chart category queries and visible constants', async (): Promise<void> => {
    const page = fixture();
    const filters = state(false);
    const requests: EffectiveQuery[] = [];
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('table expected');
    }
    table.props.columns.forEach(
      (column): { filter: string; part: 'value'; op: 'eq'; value: true } =>
        (column.visibleWhen = { filter: 'show-detail', part: 'value', op: 'eq', value: true }),
    );
    const chart = page.sections[0].components[1];
    if (chart.type !== 'barChart') {
      throw Error('chart expected');
    }
    chart.props.series.forEach(
      (series): { filter: string; part: 'value'; op: 'eq'; value: true } =>
        (series.visibleWhen = { filter: 'show-detail', part: 'value', op: 'eq', value: true }),
    );
    const stream = orchestrate(page, gateway(requests), filters);
    const dispose = stream.subscribe((): void => {});
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0].body.dsl_list[0]).toMatchObject({
      output_dims: ['name'],
      output_metrics: [],
    });
    expect(Object.keys(requests[0].fieldMappings)).toEqual(['name']);
    filters.write('show-detail', { type: 'boolean', value: true });
    await flush();
    expect(requests).toHaveLength(4);
    dispose();
  });

  it('cancels hidden-only in-flight reads and ignores late receipts when showing again', async (): Promise<void> => {
    const page = fixture();
    const filters = state();
    const requests: EffectiveQuery[] = [];
    let finish:
      | ((value: { rows: Array<{ name: string; score: number }>; totalCount: number }) => void)
      | undefined;
    let oldSignal: AbortSignal | undefined;
    let latest = new Map<string, DataSnapshot>();
    const port = {
      async fetchData(
        query: EffectiveQuery,
        _diagnostics?: unknown,
        signal?: AbortSignal,
      ): Promise<{ rows: Array<{ name: string }>; totalCount: number }> {
        requests.push(query);
        if ('score' in query.fieldMappings && !finish) {
          oldSignal = signal;
          return new Promise<{ rows: Array<{ name: string; score: number }>; totalCount: number }>(
            (resolve): typeof resolve => (finish = resolve),
          );
        }
        return { rows: rows(query), totalCount: 1 };
      },
    };
    const stream = orchestrate(page, port, filters);
    const dispose = stream.subscribe(
      (value): Map<string, DataSnapshot> => (latest = new Map(value)),
    );
    await flush();
    filters.write('show-detail', { type: 'boolean', value: false });
    await flush();
    expect(oldSignal?.aborted).toBe(true);
    requiredFixture(
      finish,
      'pending request completion',
    )({ rows: [{ name: '迟到旧值', score: 999 }], totalCount: 1 });
    await flush();
    filters.write('show-detail', { type: 'boolean', value: true });
    await flush();
    expect(latest.get('details')).toMatchObject({
      status: 'ready',
      rows: [{ name: '合成对象', score: 10 }],
    });
    dispose();
  });

  it('handles fact-only visibility changes, repeated synchronization and pending/error facts', async (): Promise<void> => {
    const page = fixture();
    const filters = state();
    const requests: EffectiveQuery[] = [];
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('table expected');
    }
    table.props.columns[2].visibleWhen = { fact: 'detail', op: 'eq', value: true };
    let display: DisplaySnapshot = {
      permissionRevision: 'same',
      permissions: {},
      values: { detail: { status: 'pending' } },
    };
    const stream = orchestrate(page, gateway(requests), filters, undefined, undefined, {
      displayInputs: (): DisplaySnapshot => display,
    });
    const dispose = stream.subscribe((): void => {});
    await flush();
    expect(requests).toHaveLength(2);
    display = { ...display, values: { detail: { status: 'ready', value: true } } };
    stream.syncPresentation?.();
    await flush();
    expect(requests).toHaveLength(3);
    stream.syncPresentation?.();
    await flush();
    expect(requests).toHaveLength(3);
    display = { ...display, values: { detail: { status: 'error' } } };
    stream.syncPresentation?.();
    await flush();
    expect(requests).toHaveLength(3);
    dispose();
  });

  it('exports the frozen visible metric set even when captured queries contain hidden fields', async (): Promise<void> => {
    const page = fixture();
    const filters = state(false);
    const requests: EffectiveQuery[] = [];
    const program = createSourceProgram(page, { gateway: gateway(requests) });
    const input = context(filters, page);
    const captured = program.captureQueries(input.filters, new Map(), new Map());
    await prepareExportSnapshots(
      page,
      gateway(requests),
      captured,
      input.filters,
      new AbortController().signal,
    );
    expect(requests).toHaveLength(2);
    expect(
      requests.every(
        (query): boolean => !('score' in query.fieldMappings) && !('rate' in query.fieldMappings),
      ),
    ).toBe(true);
    program.dispose();
  });

  it('one-shot execution skips hidden-only sources and never persists a partial initial', async (): Promise<void> => {
    const page = fixture();
    const requests: EffectiveQuery[] = [];
    requiredFixture(
      page.filters?.find((filter): boolean => filter.id === 'show-detail'),
      'show-detail',
    ).default = false;
    const output = await createPageDataExecutor({ gateway: gateway(requests) }).execute(page);
    expect(requests).toHaveLength(2);
    expect(output.dataSources.trend.source).not.toHaveProperty('initial');
    expect(parsePage(output).ok).toBe(true);
  });

  it('retains shared raw aliases and filter-bound metrics while pruning independent hidden outputs', (): void => {
    const page = fixture();
    const filters = state(false);
    const source = page.dataSources.trend;
    if (source.source.type !== 'query') {
      throw Error('query expected');
    }
    source.fields.alias = { ...source.fields.rate };
    const chart = page.sections[0].components[1];
    if (chart.type !== 'barChart') {
      throw Error('chart expected');
    }
    chart.props.series.push({ field: 'alias' });
    expect(presentationQuerySources(page, context(filters, page)).get('trend')).toEqual(source);
    chart.props.series.pop();
    requiredFixture(source.source.query.filterBindings, 'filter bindings')['metric-range'] = {
      target: 'numberRange',
      metric: 'rate',
    };
    expect(presentationQuerySources(page, context(filters, page)).get('trend')).toEqual(source);
  });

  it('does not reset pagination for a visibility-only metric projection change', async (): Promise<void> => {
    const page = fixture();
    const filters = state();
    const requests: EffectiveQuery[] = [];
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('table expected');
    }
    table.props.columns[1].visibleWhen = {
      filter: 'show-detail',
      part: 'value',
      op: 'eq',
      value: true,
    };
    table.props.pagination = { mode: 'query' };
    const source = page.dataSources.records;
    if (source.source.type !== 'query') {
      throw Error('query expected');
    }
    requiredFixture(source.source.query.body, 'query body').dsl_list[0].order = { limit: 1 };
    const port = {
      async fetchData(
        query: EffectiveQuery,
      ): Promise<{ rows: Array<{ name: string }>; totalCount: number }> {
        requests.push(query);
        return { rows: rows(query), totalCount: 3 };
      },
    };
    const stream = orchestrate(page, port, filters);
    const dispose = stream.subscribe((): void => {});
    await flush();
    stream.setQueryPage('records', 1);
    await flush();
    filters.write('show-detail', { type: 'boolean', value: false });
    await flush();
    expect(stream.getQueryView('records')?.pageIndex).toBe(1);
    expect(
      requests
        .filter((query): { offset: number; limit: number } | undefined => query.pagination)
        .at(-1)?.pagination,
    ).toMatchObject({
      offset: 1,
      limit: 1,
    });
    dispose();
  });

  it('table export retains the declaration when its rendered columns already lost hidden conditions', async (): Promise<void> => {
    const page = fixture();
    const filters = state(false);
    const requests: EffectiveQuery[] = [];
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('table expected');
    }
    table.props.columns[1].visibleWhen = {
      filter: 'show-detail',
      part: 'value',
      op: 'eq',
      value: true,
    };
    const input = context(filters, page);
    const projected = compilePresentation(page).evaluate(input).sections[0].components[0];
    if (projected.type !== 'table') {
      throw Error('table expected');
    }
    const data = await prepareTableExport({
      page,
      component: projected,
      queries: new Map(),
      gateway: gateway(requests),
      controller: new AbortController(),
      state: { filters: input.filters, tables: {}, headerFilters: {}, currentYear: 2026 },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].body.dsl_list[0].output_metrics).toEqual([]);
    expect(data.main?.snapshot.rows).toEqual([{ name: '合成对象' }]);
  });

  it('does not abort a deduplicated request still owned by a visible consumer', async (): Promise<void> => {
    const page = fixture();
    const filters = state();
    const table = page.sections[0].components[0];
    if (table.type !== 'table') {
      throw Error('table expected');
    }
    table.data = { main: 'records' };
    table.props.columns = table.props.columns.slice(0, 2);
    const hidden = structuredClone(table);
    hidden.id = 'hidden-table';
    hidden.data = { main: 'hidden-records' };
    hidden.props.columns.forEach(
      (column): { filter: string; part: 'value'; op: 'eq'; value: true } =>
        (column.visibleWhen = { filter: 'show-detail', part: 'value', op: 'eq', value: true }),
    );
    page.dataSources['hidden-records'] = structuredClone(page.dataSources.records);
    page.sections[0].components = [table, hidden];
    let signal: AbortSignal | undefined;
    let finish:
      | ((value: { rows: Array<{ name: string; amount: number }>; totalCount: number }) => void)
      | undefined;
    let calls = 0;
    const stream = orchestrate(
      page,
      {
        async fetchData(
          _query,
          _diagnostics,
          nextSignal,
        ): Promise<{ rows: Array<{ name: string; amount: number }>; totalCount: number }> {
          calls++;
          signal = nextSignal;
          return new Promise<{ rows: Array<{ name: string; amount: number }>; totalCount: number }>(
            (resolve): typeof resolve => (finish = resolve),
          );
        },
      },
      filters,
    );
    const dispose = stream.subscribe((): void => {});
    await flush();
    expect(calls).toBe(1);
    filters.write('show-detail', { type: 'boolean', value: false });
    expect(signal?.aborted).toBe(false);
    requiredFixture(
      finish,
      'pending request completion',
    )({ rows: [{ name: '合成对象', amount: 10 }], totalCount: 1 });
    await flush();
    expect(stream.captureRawSnapshots().get('records')).toMatchObject({ status: 'ready' });
    dispose();
  });

  it('preserves complex metric expressions and period comparison strategies', (): void => {
    const page = fixture();
    const filters = state(false);
    const source = page.dataSources.trend;
    if (source.source.type !== 'query') {
      throw Error('query expected');
    }
    const dsl = requiredFixture(source.source.query.body, 'query body').dsl_list[0];
    const metrics = dsl.output_metrics;
    dsl.output_metrics = ['sales', { metric_name: 'rate', formula: 'sales / target' }];
    expect(presentationQuerySources(page, context(filters, page)).get('trend')).toEqual(source);
    dsl.output_metrics = metrics;
    requiredFixture(source.source.query.filterBindings, 'filter bindings')['period'] = {
      target: 'time',
      periodComparison: { kind: 'previousYear' },
    };
    expect(presentationQuerySources(page, context(filters, page)).get('trend')).toEqual(source);
  });

  it('line charts keep the category domain for visible constants while hidden field series stop querying', async (): Promise<void> => {
    const page = fixture();
    const filters = state(false);
    const requests: EffectiveQuery[] = [];
    page.sections[0].components = [
      {
        id: 'line-demand',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: {
          xField: 'name',
          series: [
            { value: 2, label: '固定基线' },
            {
              field: 'rate',
              visibleWhen: { filter: 'show-detail', part: 'value', op: 'eq', value: true },
            },
          ],
        },
      },
    ];
    const stream = orchestrate(page, gateway(requests), filters);
    const dispose = stream.subscribe((): void => {});
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0].body.dsl_list[0]).toMatchObject({
      output_dims: ['name'],
      output_metrics: [],
    });
    filters.write('show-detail', { type: 'boolean', value: true });
    await flush();
    expect(requests.at(-1)?.body.dsl_list[0].output_metrics).toEqual(['rate']);
    dispose();
  });
});

describe('conditional-compute-demand', (): void => {
  const example = __m_example_2;
  const createPageDataExecutor = __m_createPageDataExecutor_2;
  const now = new Date('2026-11-13T04:00:00Z');
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 20));
  function fixture(): Page {
    const parsed = parsePage(structuredClone(example));
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  function state(page: Page): ReturnType<typeof createFilterState> {
    return createFilterState(initialFilterValues(page.filters ?? [], now));
  }
  function period(mode: 'month' | 'quarter' | 'year'): { type: 'timeRange' } & ReturnType<typeof resolvePeriodSelection> {
    return {
      type: 'timeRange' as const,
      ...resolvePeriodSelection(
        { mode, value: { month: '2026-09', quarter: '2026-Q3', year: '2026' }[mode] },
        now,
        'month',
      ),
    };
  }
  function gateway(
    requests: EffectiveQuery[],
    failure?: string,
  ): FixtureGateway<Record<string, string | number>> {
    return {
      async fetchData(
        query: EffectiveQuery,
      ): Promise<{ rows: Array<{ [k: string]: string | number }>; totalCount: number }> {
        requests.push(query);
        const metrics = query.body.dsl_list[0].output_metrics ?? [];
        if (failure && Array.isArray(metrics) && metrics.includes(failure)) {
          throw Object.assign(Error('synthetic failure'), { code: 'DQE_QUERY_REJECTED' });
        }
        const row = Object.fromEntries(
          Object.entries(query.fieldMappings)
            .filter(([, field]): boolean => 'queryField' in field)
            .map(([id, field]): [string, string | number] => [
              id,
              field.role === 'dimension' ? '合成组织' : 10,
            ]),
        );
        return { rows: [row], totalCount: 1 };
      },
    };
  }
  function outputs(requests: EffectiveQuery[]): JsonValue[] {
    return requests.flatMap((query): JsonValue[] =>
      query.body.dsl_list.flatMap((item): NonNullable<JsonValue> => item.output_metrics ?? []),
    );
  }

  it('switches period-specific joins without rejecting the main source or mutating the page', async (): Promise<void> => {
    const page = fixture();
    const original = structuredClone(page);
    const filters = state(page);
    const requests: EffectiveQuery[] = [];
    let snapshots = new Map<string, DataSnapshot>();
    const stream = orchestrate(page, gateway(requests), filters, undefined, undefined, { now });
    const dispose = stream.subscribe(
      (value): Map<string, DataSnapshot> => (snapshots = new Map(value)),
    );
    for (const mode of ['month', 'quarter', 'year'] as const) {
      requests.length = 0;
      filters.write('period', period(mode));
      await flush();
      expect(snapshots.get('trend')).toMatchObject({
        status: 'ready',
        rows: [{ name: '合成组织', amount: 10, average: 10, [`change-${mode}`]: 10 }],
      });
      expect([
        ...new Set(
          outputs(requests).filter(
            (metric): boolean => typeof metric === 'string' && metric.startsWith('change-'),
          ),
        ),
      ]).toEqual([`change-${mode}`]);
      expect(stream.captureQueries().has(`change-${mode}`)).toBe(true);
    }
    expect(page).toEqual(original);
    dispose();
  });

  it('keeps shared consumers and calculations as strict dependencies', async (): Promise<void> => {
    const page = fixture();
    const filters = state(page);
    const requests: EffectiveQuery[] = [];
    const shared = {
      id: 'shared',
      type: 'barChart' as const,
      layout: { span: 12 },
      data: { main: 'trend' },
      props: { categoryField: 'name', series: [{ field: 'amount' }] },
    };
    page.sections[1].components.push(shared);
    const context = {
      declarations: page.filters ?? [],
      filters: initialFilterValues(page.filters ?? [], now),
    };
    expect(presentationQuerySources(page, context).get('trend')?.compute).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source: 'change-quarter' })]),
    );
    shared.props.series = [{ field: 'change-quarter' }];
    let latest = new Map<string, DataSnapshot>();
    const dispose = orchestrate(page, gateway(requests), filters, undefined, undefined, {
      now,
    }).subscribe((value): Map<string, DataSnapshot> => (latest = new Map(value)));
    await flush();
    expect(latest.get('trend')).toMatchObject({
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED' },
    });
    dispose();
    page.sections[1].components.pop();
    page.dataSources.trend.fields.derived = { type: 'number', role: 'measure' };
    page.dataSources.trend.compute = [
      ...requiredFixture(page.dataSources.trend.compute, 'trend computation'),
      { op: 'sumFields', fields: ['change-quarter'], output: 'derived', onMissing: 'null' },
    ];
    const sources = presentationQuerySources(page, {
      declarations: page.filters ?? [],
      filters: initialFilterValues(page.filters ?? [], now),
    });
    expect(sources.get('trend')?.compute).toEqual(
      expect.arrayContaining([expect.objectContaining({ source: 'change-quarter' })]),
    );
  });

  it('propagates errors from visible dependencies instead of treating rejections as empty', async (): Promise<void> => {
    const page = fixture();
    const requests: EffectiveQuery[] = [];
    let latest = new Map<string, DataSnapshot>();
    const dispose = orchestrate(
      page,
      gateway(requests, 'change-month'),
      state(page),
      undefined,
      undefined,
      { now },
    ).subscribe((value): Map<string, DataSnapshot> => (latest = new Map(value)));
    await flush();
    expect(latest.get('trend')).toMatchObject({
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED' },
    });
    dispose();
  });

  it('uses the same projected dependencies for frozen exports and one-shot execution', async (): Promise<void> => {
    const page = fixture();
    const conditions = initialFilterValues(page.filters ?? [], now);
    const requests: EffectiveQuery[] = [];
    const port = gateway(requests);
    const program = createSourceProgram(page, { gateway: port, now });
    const captured = program.captureQueries(conditions, new Map(), new Map());
    const snapshots = await prepareExportSnapshots(
      page,
      port,
      captured,
      conditions,
      new AbortController().signal,
      undefined,
      2026,
    );
    expect(snapshots.get('trend')).toMatchObject({ status: 'ready' });
    expect(outputs(requests)).not.toContain('change-quarter');
    expect(outputs(requests)).not.toContain('change-year');
    program.dispose();
    requests.length = 0;
    const result = await createPageDataExecutor({ gateway: port, now }).execute(page);
    expect(parsePage(result).ok).toBe(true);
    expect(result.dataSources.trend.source).not.toHaveProperty('initial');
    expect(outputs(requests)).not.toContain('change-quarter');
    expect(outputs(requests)).not.toContain('change-year');
  });

  it('protects view fields and exports only frozen consumers even with a shared program', async (): Promise<void> => {
    const page = fixture();
    const conditions = initialFilterValues(page.filters ?? [], now);
    const requests: EffectiveQuery[] = [];
    const view = {
      pageIndex: 0,
      pageSize: 20,
      sort: [{ field: 'change-quarter', direction: 'desc' as const }],
      predicates: [],
    };
    const protectedSources = presentationQuerySources(
      page,
      { declarations: page.filters ?? [], filters: conditions },
      { views: new Map([['trend', view]]) },
    );
    expect(protectedSources.get('trend')?.compute).toEqual(
      expect.arrayContaining([expect.objectContaining({ source: 'change-quarter' })]),
    );
    const tablePage = structuredClone(page);
    tablePage.sections[1].components.shift();
    page.sections[1].components.push({
      id: 'shared',
      type: 'barChart',
      layout: { span: 12 },
      data: { main: 'trend' },
      props: { categoryField: 'name', series: [{ field: 'change-quarter' }] },
    });
    const port = gateway(requests);
    const program = createSourceProgram(page, { gateway: port, now });
    const snapshots = await prepareExportSnapshots(
      tablePage,
      port,
      new Map(),
      conditions,
      new AbortController().signal,
      undefined,
      2026,
      [],
      undefined,
      program,
    );
    expect(snapshots.get('trend')).toMatchObject({ status: 'ready' });
    expect(outputs(requests)).not.toContain('change-quarter');
    program.dispose();
  });

  it('cancels a no-longer-consumed join and ignores its late receipt when switching periods', async (): Promise<void> => {
    const page = fixture();
    const filters = state(page);
    const requests: EffectiveQuery[] = [];
    const port = gateway(requests);
    let oldSignal: AbortSignal | undefined;
    let finish:
      | ((value: { rows: Array<{ name: string; value: number }>; totalCount: number }) => void)
      | undefined;
    let latest = new Map<string, DataSnapshot>();
    const stream = orchestrate(
      page,
      {
        async fetchData(
          query,
          diagnostics,
          signal,
        ): Promise<
          | FixtureBatch<Record<string, string | number>>
          | FixtureBatch<{ name: string; value: number }>
        > {
          if (diagnostics?.dataSourceIds?.includes('change-month') && !finish) {
            oldSignal = signal;
            return new Promise<{
              rows: Array<{ name: string; value: number }>;
              totalCount: number;
            }>((resolve): typeof resolve => (finish = resolve));
          }
          return port.fetchData(query);
        },
      },
      filters,
      undefined,
      undefined,
      { now },
    );
    const dispose = stream.subscribe(
      (value): Map<string, DataSnapshot> => (latest = new Map(value)),
    );
    await flush();
    filters.write('period', period('quarter'));
    await flush();
    expect(oldSignal?.aborted).toBe(true);
    requiredFixture(
      finish,
      'pending request completion',
    )({ rows: [{ name: '迟到旧组织', value: 999 }], totalCount: 1 });
    await flush();
    expect(latest.get('trend')).toMatchObject({
      status: 'ready',
      rows: [{ name: '合成组织', 'change-quarter': 10 }],
    });
    expect(latest.get('trend')).not.toHaveProperty('rows.0.change-month');
    filters.write('period', period('month'));
    await flush();
    expect(latest.get('trend')).toMatchObject({
      status: 'ready',
      rows: [{ name: '合成组织', 'change-month': 10 }],
    });
    dispose();
  });

  it('prunes nested unused joins even when a read explicitly includes its active dependency closure', async (): Promise<void> => {
    const page = fixture();
    const conditions = initialFilterValues(page.filters ?? [], now);
    const requests: EffectiveQuery[] = [];
    const monthly = page.dataSources['change-month'];
    monthly.fields.unused = { type: 'number', role: 'measure', nullable: true };
    monthly.compute = [
      {
        op: 'joinAggregate',
        source: 'change-quarter',
        keys: [{ local: 'name', foreign: 'name' }],
        values: [{ field: 'value', output: 'unused', aggregate: 'unique' }],
        onMissing: 'null',
      },
    ];
    const program = createSourceProgram(page, { gateway: gateway(requests), now });
    let snapshot: DataSnapshot | undefined;
    for await (const update of program.read({
      roots: ['trend', 'baseline', 'change-month'],
      conditions,
    })) {
      if (update.sourceId === 'trend') {
        snapshot = update.snapshot;
      }
    }
    expect(snapshot).toMatchObject({ status: 'ready' });
    expect(outputs(requests)).not.toContain('change-quarter');
    expect(page.dataSources['change-month'].compute).toHaveLength(1);
    program.dispose();
  });

  it('keeps the category domain when all computed series are hidden', async (): Promise<void> => {
    const page = fixture();
    const requests: EffectiveQuery[] = [];
    page.sections[1].components.pop();
    const chart = page.sections[1].components[0];
    if (chart.type !== 'barChart') {
      throw Error('chart fixture');
    }
    for (const series of chart.props.series) {
      series.visibleWhen = { filter: 'scope', part: 'values', op: 'containsAny', values: ['B'] };
    }
    let latest = new Map<string, DataSnapshot>();
    const dispose = orchestrate(page, gateway(requests), state(page), undefined, undefined, {
      now,
    }).subscribe((value): Map<string, DataSnapshot> => (latest = new Map(value)));
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0].body.dsl_list[0].output_metrics).toEqual([]);
    expect(latest.get('trend')).toMatchObject({ status: 'ready', rows: [{ name: '合成组织' }] });
    dispose();
  });

  function cardDemandPage(): Page {
    const parsed = parsePage(cardDemand);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  it('keeps only the table-owned comparison when the rolling-year card and map hide theirs', (): void => {
    const page = cardDemandPage();
    const conditions = initialFilterValues(page.filters ?? [], now);
    conditions.set('period', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode: 'last12Months' }, now, 'date'),
    });
    const table = requiredFixture(
      page.sections[1].components.find(
        (component): component is Extract<typeof component, { type: 'table' }> =>
          component.type === 'table',
      ),
      'table',
    );
    table.props.columns.push({ title: '付费同比', field: 'paidChange' });
    const program = createSourceProgram(page, { gateway: gateway([]), now });
    try {
      const queries = program.captureQueries(conditions, new Map(), new Map());
      expect(queries.has('comparisons')).toBe(false);
      expect(queries.get('by-region')?.body.dsl_list[0].output_metrics).toEqual(['paidChange']);
      expect(queries.get('current')?.body.dsl_list[0].output_metrics).toEqual(['rate']);
    } finally {
      program.dispose();
    }
  });

  it.each([
    ['month', 'mom'],
    ['quarter', 'yoy'],
    ['year', 'yoy'],
  ] as const)(
    'requests the visible %s comparison and keeps identically named fields in separate slots',
    (mode, metric): void => {
      const page = cardDemandPage();
      const filters = initialFilterValues(page.filters ?? [], now);
      filters.set('period', period(mode));
      const program = createSourceProgram(page, { gateway: gateway([]), now });
      try {
        const queries = program.captureQueries(filters, new Map(), new Map());
        expect(queries.get('comparisons')?.body.dsl_list[0].output_metrics).toEqual([metric]);
        expect(queries.get('current')?.body.dsl_list[0].output_metrics).toEqual(['rate']);
        expect(queries.get('by-region')?.body.dsl_list[0].output_metrics).toEqual(
          mode === 'month' ? ['change'] : undefined,
        );
      } finally {
        program.dispose();
      }
    },
  );
});

describe('optional-region-startup', (): void => {
  const initialFilterValues = __m_initialFilterValues_2;
  function businessPage(): Page {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          'pages/business/dashboard/ioc/approval/region-authorization-norms.json',
          'utf8',
        ),
      ),
    );
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  it('starts Region-bound business queries without selecting an optional Region or loading its candidates', async (): Promise<void> => {
    const page = businessPage();
    const state = createFilterState(
      initialFilterValues(page.filters ?? []),
      page.filters,
      new Map(),
      { candidates: true },
    );
    const calls: EffectiveQuery[] = [];
    const gateway: RuntimeDataGateway = {
      async fetchData(query): Promise<{ rows: never[]; totalCount: number }> {
        calls.push(query);
        return { rows: [], totalCount: 0 };
      },
    };
    const stop = orchestrate(page, gateway, state).subscribe((): void => {});
    try {
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      const dimensions = calls.map((query): JsonValue => query.body.dsl_list[0].output_dims);
      expect(dimensions).toContainEqual(['地区部']);
      expect(dimensions).toContainEqual(['代表处']);
    } finally {
      stop();
    }
  });

  it('does not gate an empty optional tree on candidate availability, but still gates a selected node', (): void => {
    const declaration = requiredFixture(
      businessPage().filters?.find((filter): boolean => filter.id === 'region'),
      'region',
    );
    const state = createFilterState(undefined, [declaration], new Map(), { candidates: true });
    for (const status of ['loading', 'empty', 'error', 'unavailable', 'denied'] as const) {
      state.candidate('region', status);
      expect([...state.blocked()], status).toEqual([]);
    }
    state.write('region', {
      type: 'dimension',
      dimension: 'rep-office-name',
      level: 'office',
      values: ['示例代表处'],
    });
    expect([...state.blocked()]).toEqual(['region']);
    state.candidate('region', 'ready', ['示例代表处']);
    expect([...state.blocked()]).toEqual([]);
  });
});
