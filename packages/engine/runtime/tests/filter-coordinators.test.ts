import { type Mock, describe, expect, it, vi } from 'vitest';
import {
  type FilterDeclaration,
  type EffectiveQuery,
  type Page,
  type OpenDetailAction,
  filterURLKeys,
} from '@metriccanvas/page/internal';
import {
  createFilterState,
  type FilterValue,
  type FilterValues,
  initialFilterValues,
  parseFilterSearch,
  filterSearch,
} from '../src/filter-state';
import { readFileSync } from 'node:fs';
import { parsePage } from '@metriccanvas/page';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { type RuntimeDataGateway } from '../src';
import {
  candidateContextKey,
  filterCandidatesRequest,
  validFilterCandidates,
} from '@metriccanvas/data-execution/runtime';
import {
  filterInputIssue,
  projectNavigationInputs,
  navigationInputIssue,
} from '../src/navigation-inputs';
import {
  type RuntimeDataGateway as __m_RuntimeDataGateway_2,
  type FilterCandidatesRequest,
  type FilterCandidatesResult,
} from '../src/ports';
import { seedPageParamFilters } from '../../../data-execution/src/page-params';
import { detailViewInput } from '../src/detail-view';
import fixture from '../../../../pages/capabilities/ioc-header/ioc-header-layout-and-selection.json';
import { parsePage as __m_parsePage_2 } from '../../../page/src/validate';
import { filterExtensionErrors } from '../../../page/src/filters/filter-dependencies';
import { capabilityFloorErrors } from '../../../page/src/version';
import {
  filterCandidatesRequest as __m_filterCandidatesRequest_2,
  candidateContextKey as __m_candidateContextKey_2,
} from '../../../data-execution/src/candidates/filter-candidates';
import { createDimensionValuesLoader, type DimensionValuesSnapshot } from '../src/dimension-values';
import { compilePresentation } from '../src/presentation';
import { createSharedFilterBridge } from '../../../embed/examples/shared-filter-bridge';
import { createKeyOfficeGateway } from '../../../../apps/playground/fixtures/key-office-filter/gateway';
import {
  type FilterDeclaration as __m_FilterDeclaration_2,
  type DimensionFilterDeclaration,
} from '../../../page/src/filters/filter';
import document from '../../../../pages/capabilities/filters/filters-region-url-and-back-hidden.json';
import { resolveNavigationTarget } from '../src/navigate';
import { type FixtureBatch, type FixtureLevelValues, requiredFixture } from './required-fixture';

describe('filter-coordinator', (): void => {
  const declarations: FilterDeclaration[] = [
    { id: 'a', type: 'dimension', dimension: 'a' },
    { id: 'b', type: 'dimension', dimension: 'b', dependsOn: 'a' },
    { id: 'c', type: 'dimension', dimension: 'c', dependsOn: 'b' },
    { id: 'flag', type: 'boolean' },
    {
      id: 'month',
      type: 'timePoint',
      granularity: 'month',
      required: true,
      disableFuture: false,
      default: '2026-09',
    },
  ];
  const dim = (id: string, values = ['1']): FilterValue => ({
    type: 'dimension',
    dimension: id,
    values,
  });
  const initial = (): Map<string, FilterValue> =>
    new Map<string, FilterValue>([
      ['a', dim('a')],
      ['b', dim('b')],
      ['c', dim('c')],
      ['month', { type: 'timePoint', granularity: 'month', value: '2026-09' }],
    ]);
  describe('shared FilterCoordinator', (): void => {
    it('rejects a mixed group including malformed runtime values without changing revision/state or throwing', (): void => {
      const state = createFilterState(initial(), declarations);
      const push = vi.fn();
      state.subscribe(push);
      const invalid = [
        { type: 'boolean', value: 'false' },
        { type: 'search', query: 0 },
        { type: 'dimension', dimension: 'x', values: ['2'] },
      ];
      for (const value of invalid) {
        expect(
          state.commit({
            type: 'applyDraft',
            changes: [
              ['a', dim('a', ['2'])],
              ['flag', value as FilterValue],
            ],
          }).ok,
        ).toBe(false);
      }
      expect(push).toHaveBeenCalledTimes(1);
      expect(state.commit({ type: 'clear', filterId: 'month' }).ok).toBe(false);
      expect((): ReturnType<typeof createFilterState> =>
        createFilterState(
          new Map([['flag', { type: 'boolean', value: 'bad' } as unknown as FilterValue]]),
          declarations,
        ),
      ).toThrow();
      expect(
        state.commit({ type: 'set', filterId: 'flag', value: { type: 'boolean', value: false } }),
      ).toMatchObject({ ok: true, filterRevision: 1 });
    });
    it('recursively clears in one notification across old write/writeMany and requires explicit confirmation', (): void => {
      const state = createFilterState(initial(), declarations);
      let values: FilterValues = new Map();
      const push = vi.fn((next: FilterValues): FilterValues => (values = next));
      state.subscribe(push);
      state.write('a', dim('a', ['2']));
      expect(push).toHaveBeenCalledTimes(2);
      expect(values.has('b')).toBe(false);
      expect(values.has('c')).toBe(false);
      expect([...state.blocked()]).toEqual(['b', 'c']);
      state.writeMany([
        ['b', null],
        ['c', null],
      ]);
      expect([...state.blocked()]).toEqual([]);
      expect(push).toHaveBeenCalledTimes(3);
    });
    it('checks readonly for every user intent while allowing validated restore', (): void => {
      const state = createFilterState(initial(), declarations, new Map(), { readOnly: (): true => true });
      const push = vi.fn();
      state.subscribe(push);
      state.write('a', dim('a', ['2']));
      state.writeMany([['a', null]]);
      expect(push).toHaveBeenCalledTimes(1);
      expect(state.commit({ type: 'restore', values: initial() }).ok).toBe(true);
    });
    it('gates selected defaults until complete current candidates and preserves discrete month values', (): void => {
      const state = createFilterState(initial(), declarations, new Map(), { candidates: true });
      expect(state.blocked().has('a')).toBe(true);
      state.candidate('a', 'ready', ['1']);
      expect(state.blocked().has('a')).toBe(false);
      state.candidate('a', 'error');
      expect(state.blocked().has('a')).toBe(true);
      const months = createFilterState(undefined, [
        { id: 'months', type: 'dimension', dimension: 'month_code' },
      ]);
      months.write('months', dim('month_code', ['2026-01', '2026-03']));
      expect(months.toURL()).toBe('months=2026-01&months=2026-03');
    });
    it('does not increment revision or notify on no-op completePreparation', (): void => {
      const state = createFilterState(initial(), declarations);
      const push = vi.fn();
      state.preparing('a', true);
      state.subscribe(push);
      const revBefore = state.revision;
      state.completePreparation(new Map());
      state.completePreparation(new Map([['b', dim('b', ['9'])]]));
      expect(state.revision).toBe(revBefore);
      expect(push).toHaveBeenCalledTimes(1);
      expect(state.preparation().has('a')).toBe(true);
      state.completePreparation(new Map([['a', dim('a', ['2'])]]));
      expect(state.revision).toBe(revBefore + 1);
      expect(push).toHaveBeenCalledTimes(2);
      expect(state.preparation().has('a')).toBe(false);
    });
  });
});

describe('filter-execution-gate', (): void => {
  const flush = (): Promise<unknown> => new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
  it('the acceptance page gates selected candidates and downstream sources, leaving unrelated requests live', async (): Promise<void> => {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../page/fixtures/compat/ioc-header-scenarios/ioc-header-overview-demo.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const page = parsed.page;
    const downstream = structuredClone(page.dataSources.bound);
    if (downstream.source.type !== 'query') {
      throw Error('query fixture required');
    }
    delete downstream.source.query.filterBindings;
    downstream.source.query.resultBindings = [
      {
        source: 'bound',
        field: 'scope',
        target: 'dimension',
        queryField: 'input_scope',
        maxValues: 100,
      },
    ];
    page.dataSources.downstream = downstream;
    const hiddenTable = structuredClone(page.sections[0].components[0]);
    hiddenTable.id = 'hidden-table';
    hiddenTable.data = { main: 'downstream' };
    page.sections.push({ id: 'hidden-body', components: [hiddenTable] });
    page.sectionGroups = [
      { id: 'main', label: '主内容', sectionIds: ['body'] },
      { id: 'other', label: '非当前内容', sectionIds: ['hidden-body'] },
    ];
    page.defaultSectionGroup = 'main';
    const values = new Map(initialFilterValues(page.filters ?? []));
    values.set('region', {
      type: 'dimension',
      dimension: 'geo-pc-code',
      level: 'geo',
      values: ['R99'],
    });
    const state = createFilterState(values, page.filters, new Map(), { candidates: true });
    const calls: EffectiveQuery[] = [];
    const gateway: RuntimeDataGateway = {
      async fetchFilterCandidates(): Promise<FixtureLevelValues> {
        return { kind: 'values', candidates: [{ level: 'geo', value: 'R99', label: '合成中国' }] };
      },
      async fetchData(query): Promise<FixtureBatch<never>> {
        calls.push(query);
        return { rows: [], totalCount: 0 };
      },
    };
    const stream = orchestrate(page, gateway, state);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    await flush();
    expect(calls).toHaveLength(1);
    expect(snapshots.get('bound')?.status).toBe('loading');
    expect(snapshots.get('downstream')?.status).toBe('loading');
    expect(snapshots.get('unbound')?.status).toBe('empty');
    state.candidate('region', 'ready', ['R99']);
    await flush();
    expect(snapshots.get('bound')?.status).toBe('empty');
    expect(snapshots.get('downstream')?.status).toBe('empty');
    const before = calls.length;
    state.candidate('region', 'error');
    await flush();
    expect(calls).toHaveLength(before);
    expect(snapshots.get('bound')?.status).toBe('loading');
    expect(snapshots.get('downstream')?.status).toBe('loading');
    state.commit({
      type: 'restore',
      values: new Map([...values].filter(([id]): boolean => id !== 'region')) as FilterValues,
    });
    await flush();
    expect(snapshots.get('bound')?.status).toBe('empty');
    state.candidate('region', 'ready', ['R99']);
    await flush();
    expect(snapshots.get('bound')?.status).toBe('empty');
    expect(
      calls.filter(
        (query): boolean => !(query.body.dsl_list[0].filter as { time?: unknown } | undefined)?.time,
      ),
    ).toHaveLength(1);
    stop();
  });
});

describe('business-filter-coordinator', (): void => {
  const dim = (dimension: string, ...values: string[]): FilterValue => ({
    type: 'dimension',
    dimension,
    values,
  });
  describe('business selection and dependencies share coordinator', (): void => {
    it('rejects an entire group for a disabled enum or invalid single/required choice', (): void => {
      const defs: FilterDeclaration[] = [
        {
          id: 'choice',
          type: 'dimension',
          dimension: 'kind',
          options: [
            { value: '1', label: '是' },
            { value: '0', label: '否', disabled: true },
          ],
          selection: { mode: 'single', required: true },
        },
        { id: 'note', type: 'search' },
      ];
      const state = createFilterState(new Map([['choice', dim('kind', '1')]]), defs);
      let calls = 0;
      state.subscribe((): number => calls++);
      state.writeMany([
        ['note', { type: 'search', query: 'changed' }],
        ['choice', dim('kind', '0')],
      ]);
      expect(calls).toBe(1);
      expect(state.toURL()).not.toContain('changed');
      state.write('choice', null);
      state.write('choice', dim('kind', '1', '0'));
      expect(calls).toBe(1);
      expect(
        (): ReturnType<typeof createFilterState> =>
          createFilterState(new Map([['choice', dim('kind', '0')]]), defs),
      ).toThrow();
    });
    it('intersects only a current complete ready receipt; empty intersection stays gated until explicit clear', (): void => {
      const defs: FilterDeclaration[] = [
        { id: 'month', type: 'timePoint', granularity: 'month', disableFuture: false },
        {
          id: 'model',
          type: 'dimension',
          dimension: 'model',
          candidateContext: { filterIds: ['month'], reconcile: 'intersection' },
        },
      ];
      const state = createFilterState(
        new Map([
          ['month', { type: 'timePoint', granularity: 'month', value: '2026-08' }],
          ['model', dim('model', 'A', 'B')],
        ]),
        defs,
        new Map(),
        { candidates: true },
      );
      state.candidate('model', 'ready', ['A', 'B']);
      expect([...state.blocked()]).toEqual([]);
      state.write('month', { type: 'timePoint', granularity: 'month', value: '2026-09' });
      expect(state.blocked().has('model')).toBe(true);
      state.candidate('model', 'denied');
      expect(state.toURL()).toContain('A');
      state.candidate('model', 'ready', ['B', 'C']);
      expect(state.toURL()).not.toContain('model=A');
      expect(state.toURL()).toContain('model=B');
      expect([...state.blocked()]).toEqual([]);
      state.write('month', { type: 'timePoint', granularity: 'month', value: '2026-10' });
      state.candidate('model', 'ready', ['C']);
      expect(state.blocked().has('model')).toBe(true);
      state.candidate('model', 'ready', ['C']);
      expect(state.blocked().has('model')).toBe(true);
      state.write('model', null);
      expect([...state.blocked()]).toEqual([]);
    });
    it('keeps a target empty level for the explicit structure tree', (): void => {
      const defs: FilterDeclaration[] = [
        {
          id: 'tree',
          type: 'dimension',
          dimension: 'department',
          display: 'tree',
          treeSelection: 'level',
          hierarchy: [
            { id: 'd', dimension: 'department' },
            { id: 'o', dimension: 'office' },
          ],
        },
      ];
      const state = createFilterState(undefined, defs);
      state.write('tree', { type: 'dimension', dimension: 'office', level: 'o', values: [] });
      expect(state.toURL()).toContain('tree.level=o');
    });
    it('projects actual month/range and full ancestry identity without parsing business codes', (): void => {
      const defs: FilterDeclaration[] = [
        { id: 'month', type: 'timePoint', granularity: 'month' },
        { id: 'region', type: 'dimension', dimension: 'geo' },
        {
          id: 'model',
          type: 'dimension',
          dimension: 'model',
          candidateContext: { filterIds: ['month', 'region'], reconcile: 'clear' },
        },
      ];
      const model = defs[2];
      if (model.type !== 'dimension') {
        throw Error();
      }
      const values = new Map([
        ['month', { type: 'timePoint', granularity: 'month', value: '2026-09' }],
        ['region', dim('geo', 'CN')],
      ] as Array<[string, FilterValue]>);
      expect(filterCandidatesRequest(model, defs, values).constraints).toEqual({
        dimensions: { geo: ['CN'] },
        times: { month: { from: '2026-09', to: '2026-09' } },
      });
      const old = candidateContextKey(model, defs, values);
      values.set('month', { type: 'timePoint', granularity: 'month', value: '2026-08' });
      expect(candidateContextKey(model, defs, values)).not.toBe(old);
      expect(
        validFilterCandidates(
          [
            { level: 'd', value: 'same', label: '部门' },
            { level: 'o', value: 'same', label: '代表处', parent: { level: 'd', value: 'same' } },
          ],
          ['d', 'o'],
        ),
      ).toBe(true);
      expect(
        validFilterCandidates(
          [{ level: 'd', value: 'bad', label: '坏', parent: { level: 'd', value: 'bad' } }],
          ['d', 'o'],
        ),
      ).toBe(false);
    });
  });

  it('a ready descendant cannot run before its intersection ancestor becomes trustworthy', (): void => {
    const defs: FilterDeclaration[] = [
      { id: 'month', type: 'timePoint', granularity: 'month', disableFuture: false },
      {
        id: 'a',
        type: 'dimension',
        dimension: 'a',
        candidateContext: { filterIds: ['month'], reconcile: 'intersection' },
      },
      {
        id: 'b',
        type: 'dimension',
        dimension: 'b',
        candidateContext: { filterIds: ['a'], reconcile: 'intersection' },
      },
    ];
    const state = createFilterState(
      new Map([
        ['month', { type: 'timePoint', granularity: 'month', value: '2026-08' }],
        ['a', dim('a', 'A')],
        ['b', dim('b', 'B')],
      ]),
      defs,
      new Map(),
      { candidates: true },
    );
    state.candidate('a', 'ready', ['A']);
    state.candidate('b', 'ready', ['B']);
    expect([...state.blocked()]).toEqual([]);
    state.write('month', { type: 'timePoint', granularity: 'month', value: '2026-09' });
    state.candidate('b', 'ready', ['B']);
    expect(state.blocked().has('b')).toBe(true);
    state.candidate('a', 'denied');
    expect(state.blocked().has('b')).toBe(true);
    state.candidate('a', 'ready', ['A']);
    expect([...state.blocked()]).toEqual([]);
  });

  it.each(['6.123', '6.124'])(
    'keeps the candidate gate for an empty dimension after a scope change in %s',
    (schemaVersion): void => {
      const declarations: FilterDeclaration[] = [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'region',
          options: [
            { value: '甲', label: '甲' },
            { value: '乙', label: '乙' },
          ],
        },
        {
          id: 'service',
          type: 'dimension',
          dimension: 'service',
          candidateContext: { filterIds: ['region'], reconcile: 'clear' },
        },
      ];
      const state = createFilterState(
        new Map([['region', dim('region', '甲')]]),
        declarations,
        new Map(),
        {
          candidates: true,
          schemaVersion,
        },
      );
      state.candidate('service', 'ready', ['甲服务']);
      expect(state.blocked()).not.toContain('service');

      state.write('region', dim('region', '乙'));
      expect(state.blocked()).toContain('service');
      expect(state.confirmation().has('service')).toBe(schemaVersion === '6.123');
      for (const result of ['loading', 'denied', 'empty', 'unconfigured', 'error'] as const) {
        state.candidate('service', result);
        expect(state.blocked()).toContain('service');
      }
      state.candidate('service', 'ready', ['乙服务']);
      expect(state.blocked().has('service')).toBe(schemaVersion === '6.123');
    },
  );

  it('preserves confirmation across further scope changes after a real selection is lost', (): void => {
    const declarations: FilterDeclaration[] = [
      { id: 'region', type: 'dimension', dimension: 'region' },
      {
        id: 'service',
        type: 'dimension',
        dimension: 'service',
        candidateContext: { filterIds: ['region'], reconcile: 'clear' },
      },
    ];
    const state = createFilterState(
      new Map([
        ['region', dim('region', '甲')],
        ['service', dim('service', '甲服务')],
      ]),
      declarations,
      new Map(),
      { schemaVersion: '6.124' },
    );
    state.write('region', dim('region', '乙'));
    expect(state.toURL()).not.toContain('service=');
    expect(state.confirmation()).toContain('service');
    state.write('region', dim('region', '丙'));
    expect(state.blocked()).toContain('service');
    state.write('service', null);
    expect(state.confirmation()).not.toContain('service');
  });

  it('keeps required and level-based empty dimensions on their original confirmation path', (): void => {
    const declarations: FilterDeclaration[] = [
      { id: 'region', type: 'dimension', dimension: 'region' },
      {
        id: 'required',
        type: 'dimension',
        dimension: 'required',
        selection: { mode: 'single', required: true },
        clearOnChangeOf: ['region'],
      },
      {
        id: 'tree',
        type: 'dimension',
        dimension: 'office',
        treeSelection: 'level',
        hierarchy: [{ id: 'office', dimension: 'office' }],
        clearOnChangeOf: ['region'],
      },
    ];
    const values = new Map([
      ['region', dim('region', '甲')],
      ['tree', { ...dim('office'), level: 'office' } as FilterValue],
    ]);
    const state = createFilterState(values, declarations, new Map(), { schemaVersion: '6.124' });
    state.write('region', dim('region', '乙'));
    expect(state.confirmation()).toEqual(new Set(['required', 'tree']));
    expect(state.blocked()).toContain('required');
  });
});

describe('currency-coordinator', (): void => {
  const load = (): Page => {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-currency-demo.json',
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    return result.page;
  };
  describe('amount coordinator', (): void => {
    it('clears amount atomically with currency, waits explicit confirmation, and rejects an entire invalid group', (): void => {
      const page = load();
      const state = createFilterState(initialFilterValues(page.filters ?? []), page.filters);
      let updates = 0;
      let values: FilterValues = initialFilterValues(page.filters ?? []);
      state.subscribe((next): void => {
        updates++;
        values = next;
      });
      state.write('amount', { type: 'numberRange', from: 1000000 });
      expect(values.get('amount')).toMatchObject({ from: 1000000 });
      const count = updates;
      expect(
        state.commit({
          type: 'applyDraft',
          changes: [
            ['currency', { type: 'dimension', dimension: 'currency_code', values: ['USD'] }],
            ['amount', { type: 'numberRange', from: -1 }],
          ],
        }),
      ).toMatchObject({ ok: false });
      expect(updates).toBe(count);
      state.write('currency', { type: 'dimension', dimension: 'currency_code', values: ['USD'] });
      expect(updates).toBe(count + 1);
      expect(values.get('amount')).toBeUndefined();
      expect(state.blocked().has('amount')).toBe(true);
      state.write('amount', null);
      expect(state.blocked().has('amount')).toBe(false);
    });
    it('allows independent period edits while required currency waits without a value', (): void => {
      const page = load();
      const filters = requiredFixture(page.filters, 'filter declarations').map(
        (f): FilterDeclaration => (f.id === 'currency' ? { ...f, default: undefined } : f),
      );
      const state = createFilterState(initialFilterValues(filters), filters);
      expect(
        state.commit({
          type: 'set',
          filterId: 'period',
          value: {
            type: 'timeRange',
            from: '2026-08',
            to: '2026-08',
            selection: { mode: 'month', value: '2026-08' },
          },
        }),
      ).toMatchObject({ ok: true });
      expect(
        state.commit({ type: 'set', filterId: 'amount', value: { type: 'numberRange', from: 1 } }),
      ).toMatchObject({ ok: false });
    });
    it('validates URL/restore constraints without rescaling basic-unit values', (): void => {
      const page = load();
      const state = createFilterState(initialFilterValues(page.filters ?? []), page.filters);
      let values: FilterValues = initialFilterValues(page.filters ?? []);
      state.subscribe((next): FilterValues => (values = next));
      state.fromURL('currency=USD&amount.from=1000000', page.filters ?? []);
      expect(values.get('amount')).toMatchObject({ from: 1000000 });
      const bad = new Map(values).set('amount', { type: 'numberRange', from: 5, to: 5 });
      expect(state.commit({ type: 'restore', values: bad })).toMatchObject({ ok: false });
      expect(values.get('amount')).toMatchObject({ from: 1000000 });
    });
  });

  it.each(['6.123', '6.124'])(
    'applies the page version to an already unrestricted amount in %s',
    (schemaVersion): void => {
      const page = load();
      const initial = new Map(initialFilterValues(page.filters ?? []));
      initial.set('amount', { type: 'numberRange' });
      const state = createFilterState(initial, page.filters, new Map(), { schemaVersion });

      state.write('currency', { type: 'dimension', dimension: 'currency_code', values: ['USD'] });
      expect(state.confirmation().has('amount')).toBe(schemaVersion === '6.123');
      expect(state.toURL()).not.toContain('amount.');
    },
  );

  it('requires explicit confirmation when a zero lower bound is cleared by a currency change', (): void => {
    const page = load();
    const state = createFilterState(
      initialFilterValues(page.filters ?? []),
      page.filters,
      new Map(),
      { schemaVersion: '6.124' },
    );
    state.write('amount', { type: 'numberRange', from: 0 });
    expect(state.toURL()).toContain('amount.from=0');
    state.write('currency', { type: 'dimension', dimension: 'currency_code', values: ['USD'] });
    expect(state.blocked()).toContain('amount');
    expect(state.toURL()).not.toContain('amount.from=');
    state.write('amount', null);
    expect(state.blocked()).not.toContain('amount');
  });
});

describe('exclusion-candidates', (): void => {
  type RuntimeDataGateway = __m_RuntimeDataGateway_2;
  function page(version = '6.125', operator: '!=' | '=' = '!='): Page {
    const raw: unknown = JSON.parse(
      readFileSync(
        'packages/page/fixtures/contract-valid/filter-source-query-pagination.json',
        'utf8',
      ),
    );
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const result = parsed.page;
    result.schemaVersion = version;
    const source = result.dataSources['chart-data'];
    if (source.source.type !== 'query') {
      throw Error('fixture');
    }
    source.source.query.filterBindings = {
      service: { target: 'dimension', queryField: '云服务', operator },
      'service-scope': { target: 'dimension', queryField: '范围' },
    };
    return result;
  }
  function stateFor(document: Page, selected = false): ReturnType<typeof createFilterState> {
    const values = initialFilterValues(document.filters ?? []);
    if (selected) {
      values.set('service', { type: 'dimension', dimension: 'service', values: ['甲云服务01'] });
    }
    return createFilterState(values, document.filters, new Map(), {
      schemaVersion: document.schemaVersion,
      candidates: true,
    });
  }
  function pendingGateway(): {
    fetchData: Mock<RuntimeDataGateway['fetchData']>;
    fetchFilterCandidates: Mock<NonNullable<RuntimeDataGateway['fetchFilterCandidates']>>;
  } {
    const fetchData = vi.fn<RuntimeDataGateway['fetchData']>(
      async (): Promise<FixtureBatch<{ org: string; amount: number }>> => ({
        rows: [{ org: '北区', amount: 70 }],
        totalCount: 1,
      }),
    );
    const fetchFilterCandidates = vi.fn<NonNullable<RuntimeDataGateway['fetchFilterCandidates']>>(
      (_request, { signal }): Promise<FilterCandidatesResult> =>
        new Promise((_resolve, reject): void =>
          signal.addEventListener('abort', (): void => reject(signal.reason), { once: true }),
        ),
    );
    return { fetchData, fetchFilterCandidates };
  }

  it.each([false, true])(
    'runs the exclusion query while its candidate request is pending; selected=%s',
    async (selected): Promise<void> => {
      const document = page();
      const state = stateFor(document, selected);
      const gateway = pendingGateway();
      const stop = orchestrate(document, gateway, state).subscribe((): void => {});
      try {
        await vi.waitFor((): void => expect(gateway.fetchData).toHaveBeenCalledTimes(1), {
          timeout: 800,
        });
        expect(state.blocked()).not.toContain('service');
        expect(gateway.fetchFilterCandidates).not.toHaveBeenCalled();
        if (selected) {
          expect(gateway.fetchData.mock.calls[0][0].filterValues).toContainEqual(
            expect.objectContaining({
              queryField: '云服务',
              operator: '!=',
              values: ['甲云服务01'],
            }),
          );
        }
      } finally {
        stop();
      }
    },
  );

  it('retains an exclusion through scope changes, absent candidates and candidate failures', async (): Promise<void> => {
    const document = page();
    const state = stateFor(document, true);
    const gateway = pendingGateway();
    const stop = orchestrate(document, gateway, state).subscribe((): void => {});
    try {
      state.candidate('service', 'ready', ['甲云服务01']);
      state.write('service-scope', { type: 'dimension', dimension: 'scope', values: ['乙'] });
      expect(new URLSearchParams(state.toURL()).get('service')).toBe('甲云服务01');
      expect(state.confirmation()).not.toContain('service');
      for (const status of ['loading', 'empty', 'denied', 'error', 'unconfigured'] as const) {
        state.candidate('service', status);
        expect(state.blocked()).not.toContain('service');
      }
      state.candidate('service', 'ready', ['乙云服务01']);
      await vi.waitFor((): void =>
        expect(
          gateway.fetchData.mock.calls.some(([query]): boolean =>
            query.filterValues.some(
              (item): boolean =>
                item.target === 'dimension' &&
                item.queryField === '范围' &&
                item.values.includes('乙'),
            ),
          ),
        ).toBe(true),
      );
      const query = requiredFixture(gateway.fetchData.mock.calls.at(-1), 'latest request')[0];
      expect(query.filterValues).toContainEqual(
        expect.objectContaining({ queryField: '云服务', operator: '!=', values: ['甲云服务01'] }),
      );
      state.write('service', null);
      await vi.waitFor((): void =>
        expect(
          requiredFixture(
            gateway.fetchData.mock.calls.at(-1),
            'latest request',
          )[0].filterValues.some(
            (item): boolean => item.target === 'dimension' && item.queryField === '云服务',
          ),
        ).toBe(false),
      );
    } finally {
      stop();
    }
  });

  it.each(['6.124', 'include'])('keeps the existing candidate gate for %s', (version): void => {
    const document = page(
      version === 'include' ? '6.125' : version,
      version === 'include' ? '=' : '!=',
    );
    const state = stateFor(document, true);
    const stop = orchestrate(document, pendingGateway(), state).subscribe((): void => {});
    try {
      expect(state.blocked()).toContain('service');
      state.write('service-scope', { type: 'dimension', dimension: 'scope', values: ['乙'] });
      expect(state.confirmation()).toContain('service');
    } finally {
      stop();
    }
  });

  function conditionalFilters(): FilterDeclaration[] {
    const raw: unknown = JSON.parse(
      readFileSync(
        'packages/page/fixtures/contract-valid/filter-conditional-exclusion-default.json',
        'utf8',
      ),
    );
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return requiredFixture(parsed.page.filters, 'filter declarations');
  }

  it.each([
    ['', ['甲云服务01', '预设专属服务']],
    ['service-scope=丙', undefined],
    ['service-scope=乙&service=手工添加', ['手工添加']],
    ['service=', []],
  ] as const)(
    'initializes conditional exclusions with explicit input precedence (%s)',
    (search, expected): void => {
      const filters = conditionalFilters();
      expect(filterInputIssue(search, filters)).toBeUndefined();
      const explicit = parseFilterSearch(search, filters);
      const defaults = initialFilterValues(
        filters,
        new Date(),
        undefined,
        undefined,
        undefined,
        explicit,
      );
      const applied = new Map([...defaults, ...explicit]).get('service');
      expect(applied?.type === 'dimension' ? applied.values : undefined).toEqual(expected);
    },
  );

  it('publishes the controller and conditional exclusion together and preserves manual edits for a repeated choice', (): void => {
    const filters = conditionalFilters();
    const state = createFilterState(initialFilterValues(filters), filters);
    const snapshots = vi.fn();
    const stop = state.subscribe(snapshots);
    try {
      state.write('service', null);
      expect(new URLSearchParams(state.toURL()).getAll('service')).toEqual(['']);
      state.write('service-scope', { type: 'dimension', dimension: 'scope', values: ['甲'] });
      expect(snapshots).toHaveBeenCalledTimes(2);
      state.write('service-scope', { type: 'dimension', dimension: 'scope', values: ['乙'] });
      expect(snapshots).toHaveBeenCalledTimes(3);
      expect(snapshots.mock.lastCall?.[0]).toEqual(
        new Map([
          ['service-scope', { type: 'dimension', dimension: 'scope', values: ['乙'] }],
          [
            'service',
            { type: 'dimension', dimension: 'service', values: ['甲云服务01', '预设专属服务'] },
          ],
        ]),
      );
      state.write('service-scope', { type: 'dimension', dimension: 'scope', values: ['丙'] });
      expect(snapshots).toHaveBeenCalledTimes(4);
      expect(snapshots.mock.lastCall?.[0].has('service')).toBe(false);
      state.commit({ type: 'reset', baseline: 'initial' });
      expect(snapshots.mock.lastCall?.[0]).toEqual(snapshots.mock.calls[0]?.[0]);
    } finally {
      stop();
    }
  });
});

describe('dimension-selection', (): void => {
  const declarations: FilterDeclaration[] = [
    {
      id: 'region',
      type: 'dimension',
      dimension: 'region',
      selection: { mode: 'single' },
      default: ['SZ'],
    },
  ];
  const multi = { type: 'dimension' as const, dimension: 'region', values: ['SZ', 'BJ'] };
  describe('single cardinality across state entry points', (): void => {
    it('rejects initial/write/writeMany and does not notify on illegal writes', (): void => {
      expect(
        (): ReturnType<typeof createFilterState> =>
          createFilterState(new Map([['region', multi]]), declarations),
      ).toThrow();
      const state = createFilterState(initialFilterValues(declarations), declarations);
      let calls = 0;
      state.subscribe((): number => calls++);
      state.write('region', multi);
      state.writeMany([['region', multi]]);
      expect(calls).toBe(1);
      expect(state.toURL()).toContain('SZ');
    });
    it('ignores multivalue URL while preserving valid applied value; absent URL clears', (): void => {
      expect(parseFilterSearch('region=SZ&region=BJ', declarations).size).toBe(0);
      const state = createFilterState(initialFilterValues(declarations), declarations);
      state.fromURL('region=SZ&region=BJ', declarations);
      expect(state.toURL()).toContain('SZ');
      state.fromURL('', declarations);
      expect(state.toURL()).toBe('');
    });
    it('does not truncate multi-defaults or injected arrays', (): void => {
      expect((): Map<string, FilterValue> =>
        initialFilterValues([{ ...declarations[0], default: ['SZ', 'BJ'] } as FilterDeclaration]),
      ).toThrow();
    });
  });

  it('empty single initial value is a legitimate no-filter state', (): void => {
    expect((): ReturnType<typeof createFilterState> =>
      createFilterState(
        new Map([['region', { type: 'dimension', dimension: 'region', values: [] }]]),
        declarations,
      ),
    ).not.toThrow();
  });
  it('parameter arrays and detail row arrays cannot bypass single cardinality', (): void => {
    const result = parsePage(fixture);
    if (!result.ok) {
      throw Error('fixture');
    }
    const page = {
      ...result.page,
      filters: [
        {
          id: 'region',
          type: 'dimension' as const,
          dimension: 'region',
          selection: { mode: 'single' as const },
          initialParam: 'regions',
          visible: false,
        },
      ],
    };
    expect((): Page => seedPageParamFilters(page, new Map([['regions', ['SZ', 'BJ']]]))).toThrow();
    const view = {
      ...page,
      detailViews: [
        {
          id: 'detail',
          mode: 'query' as const,
          filters: ['region'],
          components: requiredFixture(
            result.page.sections.find((section): boolean => section.id === 'ioc-header-selection'),
            'page section',
          ).components,
        },
      ],
    };
    const action: OpenDetailAction = {
      on: 'click',
      openDetail: {
        surface: 'modal',
        view: 'detail',
        bindings: { region: { source: 'filter', id: 'upstream' } },
      },
    };
    expect((): { page: Page; filters: FilterValues } =>
      detailViewInput(view, action, {}, new Map([['upstream', multi]]), new Map()),
    ).toThrow();
  });
});

describe('key-office-filter', (): void => {
  const parsePage = __m_parsePage_2;
  const filterCandidatesRequest = __m_filterCandidatesRequest_2;
  const candidateContextKey = __m_candidateContextKey_2;
  type FilterDeclaration = __m_FilterDeclaration_2;
  // Generic boolean candidate dependency remains available outside the standard key-office identifiers.
  const source: unknown = JSON.parse(
    readFileSync(
      'packages/page/fixtures/contract-valid/key-office-filter-demo.json',
      'utf8',
    ).replaceAll('key-office', 'focus-only'),
  );
  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
  if (!isRecord(source) || !Array.isArray(source.filters) || !source.filters.every(isRecord)) {
    throw new Error('Missing key-office filters');
  }
  const raw = { ...source, filters: source.filters };
  raw.filters[0].candidateContext = { filterIds: ['focus-only'], reconcile: 'intersection' };
  raw.filters[1].enabledWhen = { filter: 'region', part: 'values', op: 'isNotEmpty' };
  const parsed = parsePage(raw);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const inputs = projectNavigationInputs(raw);
  const page = parsed.page;
  const filters = requiredFixture(page.filters, 'filter declarations');
  const office = filters.find((f): boolean => f.id === 'region') as DimensionFilterDeclaration;
  const key = (value: boolean): Map<string, FilterValue> =>
    new Map<string, import('../src/filter-state').FilterValue>([
      ['focus-only', { type: 'boolean', value }],
    ]);
  const dimension = (
    values: string[],
  ): { type: 'dimension'; dimension: string; level: string; values: string[] } => ({
    type: 'dimension' as const,
    dimension: 'demo_office',
    level: 'office',
    values,
  });

  describe('boolean candidate declaration and input', (): void => {
    it('validates the complete demo and rejects new capabilities in old versions', (): void => {
      expect(parsePage(raw).ok).toBe(true);
      const errors = capabilityFloorErrors({ ...raw, schemaVersion: '6.73' });
      expect(errors.some((e): boolean => e.path === '/filters/1')).toBe(true);
      expect(errors.some((e): boolean => e.path === '/filters/0')).toBe(true);
    });
    it('keeps invalid dependencies, cycles and illegal condition references rejected', (): void => {
      expect(
        filterExtensionErrors([
          ...filters,
          {
            id: 'bad',
            type: 'dimension',
            dimension: 'bad',
            candidateContext: { filterIds: ['missing'], reconcile: 'intersection' },
          },
        ]).length,
      ).toBeGreaterThan(0);
      const copy = structuredClone(raw);
      const condition = copy.filters[1].enabledWhen;
      if (!isRecord(condition)) {
        throw new Error('Missing key-office condition');
      }
      condition.filter = 'missing';
      expect(parsePage(copy).ok).toBe(false);
      const search: FilterDeclaration = { id: 'search', type: 'search' };
      expect(
        filterExtensionErrors([
          search,
          { ...office, candidateContext: { filterIds: ['search'], reconcile: 'intersection' } },
        ]).length,
      ).toBeGreaterThan(0);
      expect(
        filterExtensionErrors([
          { ...office, candidateContext: { filterIds: ['rep-office'], reconcile: 'intersection' } },
        ]).length,
      ).toBeGreaterThan(0);
    });
    it.each([true, false])('serializes explicit %s and changes the context key', (value): void => {
      expect(filterCandidatesRequest(office, filters, key(value)).constraints.booleans).toEqual({
        'focus-only': value,
      });
      expect(candidateContextKey(office, filters, key(value))).not.toBe(
        candidateContextKey(office, filters, new Map()),
      );
    });
    it('does not send undeclared booleans and preserves default:false compatibility', (): void => {
      const values = key(true);
      values.set('private', { type: 'boolean', value: true });
      expect(filterCandidatesRequest(office, filters, values).constraints.booleans).toEqual({
        'focus-only': true,
      });
      expect(
        initialFilterValues([{ id: 'focus-only', type: 'boolean', default: false }]).size,
      ).toBe(0);
    });
    it('collects transitive boolean dependencies', (): void => {
      const middle: DimensionFilterDeclaration = {
        id: 'middle',
        type: 'dimension',
        dimension: 'middle',
        candidateContext: { filterIds: ['focus-only'], reconcile: 'intersection' },
      };
      const target = {
        ...office,
        candidateContext: { filterIds: ['middle'], reconcile: 'intersection' as const },
      };
      expect(
        filterCandidatesRequest(target, [...filters, middle], key(false)).constraints.booleans,
      ).toEqual({ 'focus-only': false });
    });
  });

  describe('candidate reconciliation and legality gate', (): void => {
    function state(selected?: string[]): ReturnType<typeof createFilterState> {
      const input = key(false);
      if (selected) {
        input.set('region', dimension(selected));
      }
      // Generic non-IOC multi-selection still uses the same coordinator.
      const declarations = filters.map((f): __m_FilterDeclaration_2 =>
        f.id === 'region' && f.type === 'dimension'
          ? { ...f, selection: { mode: 'multiple' as const } }
          : f,
      );
      const state = createFilterState(input, declarations, new Map(), { candidates: true });
      state.candidate('region', 'ready', ['A1', 'A2']);
      return state;
    }
    it('continues after a nonempty receipt when no office was previously selected', (): void => {
      const s = state();
      s.write('focus-only', { type: 'boolean', value: true });
      expect(s.blocked().has('region')).toBe(true);
      s.candidate('region', 'ready', ['A1']);
      expect(s.blocked().has('region')).toBe(false);
    });
    it('keeps the valid intersection', (): void => {
      const s = state(['A1', 'A2']);
      s.write('focus-only', { type: 'boolean', value: true });
      s.candidate('region', 'ready', ['A1']);
      expect(s.toURL()).toContain('region=A1');
      expect(s.toURL()).not.toContain('A2');
      expect(s.blocked().has('region')).toBe(false);
    });
    it('requires explicit confirmation after losing a selection, including another upstream change', (): void => {
      const s = state(['A2']);
      s.write('focus-only', { type: 'boolean', value: true });
      s.candidate('region', 'ready', ['A1']);
      expect(s.blocked().has('region')).toBe(true);
      s.write('focus-only', { type: 'boolean', value: false });
      s.candidate('region', 'ready', ['A1', 'A2']);
      expect(s.blocked().has('region')).toBe(true);
      s.write('region', null);
      expect(s.blocked().has('region')).toBe(false);
    });
    it.each(['empty', 'error', 'unavailable', 'denied', 'unconfigured'] as const)(
      'does not broaden on %s',
      (status): void => {
        const s = state();
        s.write('focus-only', { type: 'boolean', value: true });
        s.candidate('region', status);
        expect(s.blocked().has('region')).toBe(true);
      },
    );
    it('enables through the unified presentation gate without changing existing values', (): void => {
      const program = compilePresentation(page);
      expect(program.evaluate({ filters: key(true) }).gate(filters[1]).enabled).toBe(false);
      const values = key(true);
      values.set('region', {
        type: 'dimension',
        dimension: 'demo_region',
        level: 'region-dept',
        values: ['A'],
      });
      expect(program.evaluate({ filters: values }).gate(filters[1]).enabled).toBe(true);
      expect(values.get('focus-only')).toEqual({ type: 'boolean', value: true });
    });
  });

  it('loader sends booleans, cancels stale responses and isolates false from true cache', async (): Promise<void> => {
    const pending: Array<{
      request: FilterCandidatesRequest;
      signal: AbortSignal;
      resolve: (result: FilterCandidatesResult) => void;
    }> = [];
    const loader = createDimensionValuesLoader({
      async fetchData(): Promise<{ rows: never[] }> {
        return { rows: [] };
      },
      fetchFilterCandidates(request, { signal }): Promise<FilterCandidatesResult> {
        return new Promise((resolve): number => pending.push({ request, signal, resolve }));
      },
    });
    let latest: DimensionValuesSnapshot | undefined;
    loader.subscribe((value): DimensionValuesSnapshot | undefined => (latest = [...value.values()].at(-1)));
    loader.loadFilter(filterCandidatesRequest(office, filters, key(true)), 'true');
    loader.loadFilter(filterCandidatesRequest(office, filters, key(false)), 'false');
    expect(pending.map((p): Readonly<Record<string, boolean>> | undefined => p.request.constraints.booleans)).toEqual([
      { 'focus-only': true },
      { 'focus-only': false },
    ]);
    expect(pending[0].signal.aborted).toBe(true);
    pending[1].resolve({ kind: 'values', candidates: [{ value: 'A2', label: 'ordinary' }] });
    await Promise.resolve();
    pending[0].resolve({ kind: 'values', candidates: [{ value: 'A1', label: 'key' }] });
    await Promise.resolve();
    expect(latest?.status === 'ready' ? latest.candidates[0].value : undefined).toBe('A2');
    loader.loadFilter(filterCandidatesRequest(office, filters, key(true)), 'true');
    expect(pending).toHaveLength(3);
    loader.dispose();
    expect(pending[2].signal.aborted).toBe(true);
  });

  describe('host shared filter example', (): void => {
    const bindings = { 'focus-only': 'focus-only', region: 'region', mtime: 'mtime' };
    it('carries true and false, preserves explicit URL and nonfilter parameters, and records clears', (): void => {
      const bridge = createSharedFilterBridge();
      bridge.recordSearch(inputs, 'focus-only=true&region=A&mtime=2026-09&rep-office=A1', bindings);
      const next = new URLSearchParams(
        bridge.initialSearch(inputs, 'heading=keep&focus-only=false', bindings),
      );
      expect(next.get('focus-only')).toBe('false');
      expect(next.get('region')).toBe('A1');
      expect(next.get('region.level')).toBe('office');
      expect(next.get('heading')).toBe('keep');
      expect(next.has('rep-office')).toBe(false);
      bridge.recordSearch(inputs, 'focus-only=false', bindings);
      expect(bridge.initialSearch(inputs, '', bindings)).toBe('focus-only=false');
    });
    it('maps IDs and rejects incompatible dimensions and precision', (): void => {
      const bridge = createSharedFilterBridge();
      bridge.recordSearch(inputs, 'focus-only=true&region=A&mtime=2026-09', bindings);
      expect(
        bridge.initialSearch([{ id: 'other', type: 'boolean' }], '', { 'focus-only': 'other' }),
      ).toBe('other=true');
      expect(
        bridge.initialSearch(
          [
            { id: 'region', type: 'dimension', dimension: 'different' },
            { id: 'mtime', type: 'timePoint', granularity: 'date' },
          ],
          '',
          bindings,
        ),
      ).toBe('');
      bridge.recordSearch([], '', bindings);
      expect(bridge.snapshot()['focus-only'].parts.value).toEqual(['true']);
    });
  });

  it('default Region candidate requests preserve the complete organization tree while checked', async (): Promise<void> => {
    const document: unknown = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/key-office-filter-demo.json', 'utf8'),
    );
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const declarations = requiredFixture(parsed.page.filters, 'filter declarations');
    const region = declarations[0] as DimensionFilterDeclaration;
    const gateway = createKeyOfficeGateway();
    const controller = new AbortController();
    for (const value of [true, false]) {
      const request = filterCandidatesRequest(
        region,
        declarations,
        new Map([['key-office', { type: 'boolean', value }]]),
      );
      expect(request.constraints.booleans).toBeUndefined();
      if (!gateway.fetchFilterCandidates) {
        throw new Error('Missing filter candidate gateway');
      }
      const result = await gateway.fetchFilterCandidates(request, { signal: controller.signal });
      expect(result.kind === 'values' && result.candidates.map((c): string => c.value)).toEqual([
        'A',
        'B',
        'A1',
        'A2',
        'B1',
        'B2',
      ]);
    }
  });
});

describe('region-url', (): void => {
  const fullParsed = parsePage(document);
  if (!fullParsed.ok) {
    throw Error(JSON.stringify(fullParsed.errors));
  }
  type RegionSection = (typeof document.sections)[number];
  type RawComponent = RegionSection['components'][number];
  type WithFilters<T> = T extends RawComponent
    ? Omit<T, 'props'> & { props: RawComponent['props'] & { filterIds: string[] } }
    : never;
  type RegionComponent = WithFilters<RawComponent>;
  type HeaderSection<T = RegionSection> = T extends RegionSection
    ? Omit<T, 'components'> & { components: RegionComponent[] }
    : never;
  const rurlDocument = {
    ...document,
    params: undefined,
    filters: document.filters.filter((filter): boolean => filter.id === 'region'),
    dataSources: { offices: document.dataSources.offices },
    sections: document.sections
      .filter((section): boolean => section.id === 'page-header-section' || section.id === 'rurl-results')
      .map((section): RegionSection | HeaderSection =>
        section.id === 'page-header-section'
          ? {
              ...section,
              components: section.components.map((component): RegionComponent => ({
                ...component,
                props: { ...component.props, filterIds: ['region'] },
              })),
            }
          : section,
      ),
  };
  const parsed = parsePage(rurlDocument);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const filters = requiredFixture(parsed.page.filters, 'page filters');
  const contract = projectNavigationInputs(rurlDocument);

  describe('Region URL 参数名表示层级', (): void => {
    it.each([
      ['region-dept=中国地区部', 'region-dept', 'demo_region', '中国地区部'],
      ['rep-office=上海代表处', 'office', 'demo_office', '上海代表处'],
      ['region-dept=中国地区部&rep-office=上海代表处', 'office', 'demo_office', '上海代表处'],
      ['rep-office=上海代表处&region-dept=欧洲地区部', 'region-dept', 'demo_region', '欧洲地区部'],
      ['rep-office=北京代表处&rep-office=上海代表处', 'office', 'demo_office', '上海代表处'],
      [
        'region=中国地区部&region.level=region-dept&rep-office=上海代表处',
        'office',
        'demo_office',
        '上海代表处',
      ],
      [
        'rep-office=上海代表处&region=欧洲地区部&region.level=unknown',
        'office',
        'demo_office',
        '上海代表处',
      ],
      ['region=上海代表处&region.level=office', 'office', 'demo_office', '上海代表处'],
    ])('解析 %s', (search, level, dimension, value): void => {
      expect(
        parseFilterSearch(search, filters, undefined, contract.iocRegion).get('region'),
      ).toEqual({ type: 'dimension', level, dimension, values: [value] });
      expect(filterInputIssue(search, filters, undefined, contract.iocRegion)).toBeUndefined();
      expect(
        navigationInputIssue(`/pages/filters-region-url-and-back-hidden?${search}`, contract),
      ).toBeUndefined();
    });

    it('候选稳定值含中文、连接符及 URL 特殊字符，原样往返', (): void => {
      const value: FilterValue = {
        type: 'dimension',
        level: 'office',
        dimension: 'demo_office',
        values: ['上海-代表处&甲+乙/%'],
      };
      const state = createFilterState(new Map([['region', value]]), filters, new Map(), {
        iocRegion: contract.iocRegion,
      });
      const search = state.toURL();
      expect([...new URLSearchParams(search)]).toEqual([['rep-office', '上海-代表处&甲+乙/%']]);
      expect(
        parseFilterSearch(search, filters, undefined, contract.iocRegion).get('region'),
      ).toEqual(value);
    });

    it('fromURL 使用同一最后值规则，回写只保留选中层级', (): void => {
      const state = createFilterState(initialFilterValues(filters), filters, new Map(), {
        iocRegion: contract.iocRegion,
      });
      state.fromURL('region=A&region=B&rep-office=上海代表处', filters);
      expect([...new URLSearchParams(state.toURL())]).toEqual([['rep-office', '上海代表处']]);
      state.fromURL('rep-office=上海代表处&region-dept=欧洲地区部', filters);
      expect([...new URLSearchParams(state.toURL())]).toEqual([['region-dept', '欧洲地区部']]);
    });

    it('可选树清空后保留空选层级，刷新不重新套用默认节点', (): void => {
      const state = createFilterState(initialFilterValues(filters), filters, new Map(), {
        iocRegion: contract.iocRegion,
      });
      state.write('region', {
        type: 'dimension',
        level: 'office',
        dimension: 'demo_office',
        values: [],
      });
      expect([...new URLSearchParams(state.toURL())]).toEqual([['region.level', 'office']]);
      expect(
        parseFilterSearch(state.toURL(), filters, undefined, contract.iocRegion).get('region'),
      ).toEqual({ type: 'dimension', level: 'office', dimension: 'demo_office', values: [] });
      expect(
        filterInputIssue(state.toURL(), filters, undefined, contract.iocRegion),
      ).toBeUndefined();
    });

    it('空的最后值不得恢复先前候选，严格模式明确拒绝', (): void => {
      expect(
        parseFilterSearch(
          'region-dept=中国地区部&rep-office=',
          filters,
          undefined,
          contract.iocRegion,
        ).has('region'),
      ).toBe(false);
      expect(
        filterInputIssue(
          'region-dept=中国地区部&rep-office=',
          filters,
          undefined,
          contract.iocRegion,
        ),
      ).toBe('目标筛选输入为空：region');
      expect(
        filterInputIssue(
          'rep-office=&region-dept=中国地区部',
          filters,
          undefined,
          contract.iocRegion,
        ),
      ).toBeUndefined();
    });

    it('未提供参数保留页面默认值；新 URL 不绕过候选门禁', (): void => {
      const state = createFilterState(initialFilterValues(filters), filters, new Map(), {
        iocRegion: contract.iocRegion,
        candidates: true,
      });
      expect(new URLSearchParams(state.toURL()).get('region-dept')).toBe('中国地区部');
      state.fromURL('rep-office=无权限代表处', filters);
      expect(state.blocked().has('region')).toBe(true);
      state.candidate('region', 'ready', ['上海代表处', '北京代表处']);
      expect(state.blocked().has('region')).toBe(true);
    });

    it('非 IOC 页面不读取组织专用键，不改变既有多值 URL', (): void => {
      const ordinary = [{ id: 'region', type: 'dimension' as const, dimension: 'region' }];
      expect(parseFilterSearch('region-dept=中国地区部&rep-office=上海代表处', ordinary).size).toBe(
        0,
      );
      const values = parseFilterSearch('region=甲&region=乙', ordinary);
      expect(new URLSearchParams(filterSearch(values, ordinary)).getAll('region')).toEqual([
        '甲',
        '乙',
      ]);
      expect(Object.values(filterURLKeys(filters[0], contract.iocRegion))).toEqual([
        'region',
        'region.level',
        'region-dept',
        'rep-office',
      ]);
    });

    it('旧 IOC 地区部层级 ID department 无需页面映射也按标准参数读取', (): void => {
      const old = structuredClone(filters);
      const region = old[0];
      if (region.type !== 'dimension') {
        throw Error('region');
      }
      requiredFixture(region.hierarchy, 'region hierarchy')[0].id = 'department';
      region.defaultLevel = 'department';
      expect(
        parseFilterSearch('region-dept=中国地区部', old, undefined, true).get('region'),
      ).toMatchObject({ level: 'department', values: ['中国地区部'] });
      expect(parseFilterSearch('region-dept=中国地区部&rep-office=上海代表处', old).size).toBe(0);
    });

    it('导航校验使用参数名推导层级，拒绝把代表处值送进地区部参数', (): void => {
      const values = parseFilterSearch(
        'rep-office=上海代表处',
        filters,
        undefined,
        contract.iocRegion,
      );
      const target = {
        href: '/pages/filters-region-url-and-back-hidden',
        validateTargetInputs: true as const,
        query: { 'rep-office': { source: 'filter' as const, id: 'region' } },
      };
      expect(resolveNavigationTarget(target, values, new Map(), {}, contract).ok).toBe(true);
      const bad = {
        ...target,
        query: { 'region-dept': { source: 'filter' as const, id: 'region' } },
      };
      expect(resolveNavigationTarget(bad, values, new Map(), {}, contract)).toMatchObject({
        ok: false,
        code: 'NAVIGATION_INPUT_INVALID',
      });
    });

    it('宿主共享状态保留最后节点，显式新参数优先于共享状态', (): void => {
      const bridge = createSharedFilterBridge();
      const bindings = { region: 'region' };
      bridge.recordSearch(contract, 'rep-office=上海代表处&region-dept=欧洲地区部', bindings);
      const inherited = bridge.initialSearch(contract, '', bindings);
      expect(
        parseFilterSearch(inherited, filters, undefined, contract.iocRegion).get('region'),
      ).toMatchObject({ level: 'region-dept', values: ['欧洲地区部'] });
      const explicit = bridge.initialSearch(contract, 'rep-office=北京代表处', bindings);
      expect([...new URLSearchParams(explicit)]).toEqual([['rep-office', '北京代表处']]);
    });
  });

  it('disabled dimensions are omitted from URL state and destination inputs', (): void => {
    const original = filters.find((filter): boolean => filter.id === 'region');
    if (original?.type !== 'dimension') {
      throw Error('Missing fixture region');
    }
    const local = { ...original, urlParams: false as const };
    const raw = { ...rurlDocument, schemaVersion: '6.131', filters: [local] };
    const destination = projectNavigationInputs(raw);
    expect(destination.filters.some((filter): boolean => filter.id === 'region')).toBe(false);
    expect(navigationInputIssue('/test?rep-office=上海代表处', destination)).toMatch(
      /目标未声明URL输入/,
    );

    const search = 'rep-office=上海代表处&region=其他&undefined=甲&undefined=乙';
    const values = new Map<string, FilterValue>([
      [
        'region',
        {
          type: 'dimension',
          dimension: 'demo_office',
          level: 'office',
          values: ['本地选择'],
        },
      ],
    ]);
    const state = createFilterState(values, [local], undefined, { iocRegion: true });
    expect(parseFilterSearch(search, [local], undefined, true).size).toBe(0);
    expect(state.toURL()).toBe('');
    state.fromURL(search, [local]);
    const receive = vi.fn();
    const stop = state.subscribe(receive);
    expect(receive).toHaveBeenLastCalledWith(values);
    stop();
  });
});
