import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { fixtureValue } from '../fixtures/required';
import { parsePage } from '@metriccanvas/page';
import {
  type DqeEffectiveQuery,
  resolvePeriodSelection,
  type Page,
  type JsonObject,
  type EffectiveQuery,
  type PeriodSelection,
  type QueryDataSource,
} from '@metriccanvas/page/internal';
import { composeEffectiveQuery } from '../../src/query/effective-query';
import { effectiveDqeItem } from '../../src/dqe/dqe';
import { initialFilterValues, type FilterValue } from '../../src/query/filter-values';
import { createSourceProgram, defaultSourceView } from '../../src/source-program/session';
import { createObjectPeriodPreview } from '../../../../apps/playground/fixtures/object-period-query';

import raw from '../../../page/fixtures/contract-valid/object-period-query.json';
const now = new Date(2026, 10, 9);
const field = (
  name: string,
  value: string,
  operator = '=',
): { field_name: string; value_list: string[]; operator: string } => ({
  field_name: name,
  value_list: [value],
  operator,
});
function load(input: unknown = structuredClone(raw)): Page {
  const result = parsePage(input);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
}
function conditions(selection: PeriodSelection): Map<string, FilterValue> {
  return new Map<string, FilterValue>([
    ['period', { type: 'timeRange', ...resolvePeriodSelection(selection, now) }],
  ]);
}
function compose(page: Page, selection: PeriodSelection, id = 'auto'): EffectiveQuery {
  return composeEffectiveQuery(
    { page, filters: page.filters, dataSource: page.dataSources[id] as QueryDataSource, now },
    conditions(selection),
    0,
    [],
    {},
  );
}
it.each([
  [{ mode: 'month', value: '2026-10' }, 'monthly', '202610'],
  [{ mode: 'year', value: '2026' }, 'yearly', '2026'],
  [{ mode: 'quarter', value: '2026-Q4' }, 'quarterly', '2026Q4'],
] as const)('encodes the exact single-ledger contract for %j', (selection, kind, ledger): void => {
  const page = load();
  const before = structuredClone(page);
  expect(effectiveDqeItem(compose(page, selection)).filter).toEqual({
    fields: [field('业务状态', '有效'), field('周期类型', kind), field('账期', ledger)],
  });
  expect(page).toEqual(before);
});
it.each([
  [{ mode: 'last12Months' }, 'auto', '202512', '202611'],
  [{ mode: 'year', value: '2026' }, 'fixed', '202601', '202612'],
  [{ mode: 'quarter', value: '2026-Q4' }, 'fixed', '202610', '202612'],
] as const)(
  'encodes multiple monthly ledgers using closed bounds: %j',
  (selection, id, from, to): void => {
    expect(effectiveDqeItem(compose(load(), selection, id)).filter).toEqual({
      fields: [
        field('业务状态', '有效'),
        field('周期类型', 'monthly'),
        field('账期', from, '>='),
        field('账期', to, '<='),
      ],
    });
  },
);
it('replaces both bound ledger defaults while preserving unrelated conditions', (): void => {
  const input = structuredClone(raw);
  input.dataSources.auto.source.query.body.dsl_list[0].filter.fields.push(
    field('周期类型', 'monthly'),
    field('账期', '202501', '>='),
    field('账期', '202502', '<='),
  );
  expect(
    effectiveDqeItem(compose(load(input), { mode: 'quarter', value: '2026-Q4' })).filter,
  ).toEqual({
    fields: [field('业务状态', '有效'), field('周期类型', 'quarterly'), field('账期', '2026Q4')],
  });
});
it('preserves explicit date fields and fully hand-written conditions', (): void => {
  const page = load();
  const selection = { mode: 'quarter', value: '2026-Q4' } as const;
  expect(effectiveDqeItem(compose(page, selection, 'custom')).filter).toEqual({
    fields: [
      field('业务状态', '有效'),
      field('审批完成时间', '2026-10-01 00:00:00', '>='),
      field('审批完成时间', '2026-12-31 23:59:59', '<='),
    ],
  });
  expect(effectiveDqeItem(compose(page, selection, 'manual')).filter).toEqual(
    raw.dataSources.manual.source.query.body.dsl_list[0].filter,
  );
});
it('rejects an unsupported selected grain and missing selection before requesting data', (): void => {
  const input = structuredClone(raw);
  const binding: JsonObject = input.dataSources.auto.source.query.filterBindings.period;
  binding.periodPolicy = {
    kind: 'selection',
    supportedPeriods: ['month'],
  };
  const page = load(input);
  expect((): DqeEffectiveQuery => compose(page, { mode: 'year', value: '2026' })).toThrow('不支持');
  expect(
    (): DqeEffectiveQuery =>
      composeEffectiveQuery(
        { page, filters: page.filters, dataSource: page.dataSources.auto as QueryDataSource },
        new Map(),
        0,
        [],
        {},
      ),
  ).toThrow('已应用的期间选择');
});
it.each([
  ['old-version', /6\.101/],
  ['day-policy', /对象账期策略/],
  ['plain-range', /display=period/],
  ['partial-field', /queryField.*valueFormat/],
  ['competing-field', /已拥有/],
  ['window', /object 时间绑定/],
  ['comparison', /object 时间绑定/],
])('rejects ambiguous or incompatible %s declarations', (kind, message): void => {
  const input = structuredClone(raw);
  const bindings: Record<string, JsonObject> = input.dataSources.auto.source.query.filterBindings;
  const binding = bindings.period;
  if (kind === 'old-version') {
    input.schemaVersion = '6.100';
  }
  if (kind === 'day-policy') {
    binding.periodPolicy = { kind: 'fixed', period: 'day' };
  }
  if (kind === 'plain-range') {
    const filter: JsonObject = input.filters[0];
    delete filter.display;
    filter.default = { from: '2026-10-01', to: '2026-10-31' };
  }
  if (kind === 'partial-field') {
    binding.queryField = '日期';
  }
  if (kind === 'competing-field') {
    bindings.other = {
      target: 'dimension',
      queryField: '周期类型',
    };
  }
  if (kind === 'window') {
    binding.window = { kind: 'period', unit: 'month' };
  }
  if (kind === 'comparison') {
    binding.periodComparison = { kind: 'previousYear' };
  }
  const result = parsePage(input);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.errors.some((error): boolean => message.test(error.message))).toBe(true);
  }
});
it('prevents result bindings from replacing the standard ledger fields', (): void => {
  const input = structuredClone(raw);
  const manual: JsonObject = input.dataSources.manual.source;
  manual.resultScope = 'complete';
  const query: JsonObject = input.dataSources.auto.source.query;
  query.resultBindings = [
    {
      source: 'manual',
      field: 'request',
      target: 'dimension',
      queryField: '账期',
      maxValues: 10,
    },
  ];
  const result = parsePage(input);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(
      result.errors.some((error): boolean => error.message.includes('结果输入与已有维度条件重复')),
    ).toBe(true);
  }
});
it('selects object period and hand-written queryModes branches independently', (): void => {
  const input = structuredClone(raw);
  const query: JsonObject = input.dataSources.auto.source.query;
  const filters: JsonObject[] = input.filters;
  filters.push({
    id: 'route',
    type: 'dimension',
    dimension: 'route',
    selection: { mode: 'single', required: true },
    default: ['auto'],
    options: [
      { value: 'auto', label: '自动' },
      { value: 'manual', label: '自定义' },
    ],
  });
  query.queryModes = {
    filterId: 'route',
    cases: {
      auto: { body: query.body, filterBindings: query.filterBindings },
      manual: { body: input.dataSources.manual.source.query.body, filterBindings: {} },
    },
  };
  delete query.body;
  delete query.filterBindings;
  const page = load(input);
  const values = initialFilterValues(fixtureValue(page.filters), now);
  const selected = (): JsonObject =>
    effectiveDqeItem(
      composeEffectiveQuery(
        { page, filters: page.filters, dataSource: page.dataSources.auto as QueryDataSource },
        values,
        0,
        [],
        {},
      ),
    );
  expect(selected().filter).toMatchObject({
    fields: expect.arrayContaining([field('周期类型', 'monthly'), field('账期', '202610')]),
  });
  values.set('route', { type: 'dimension', dimension: 'route', values: ['manual'] });
  expect(selected().filter).toEqual(raw.dataSources.manual.source.query.body.dsl_list[0].filter);
});
it.each(['auto', 'fixed'] as const)(
  'uses the same frozen ledger for screen, complete reads and candidates of %s, ignoring old initials',
  async (id): Promise<void> => {
    const input = structuredClone(raw);
    const source: JsonObject = input.dataSources[id].source;
    source.initial = {
      capturedAt: '2026-10-01T00:00:00Z',
      rows: [{ 请求条件: '旧日期范围' }],
      totalCount: 1,
    };
    const page = load(input);
    const requests: unknown[] = [];
    const values = conditions({ mode: 'quarter', value: '2026-Q4' });
    const program = createSourceProgram(page, {
      now,
      gateway: {
        async fetchData(query): Promise<{ rows: Array<{ request: string }>; totalCount: number }> {
          requests.push(effectiveDqeItem(query));
          return { rows: [{ request: '新账期' }], totalCount: 1 };
        },
        async fetchColumnCandidates(request): Promise<{
          kind: 'values';
          candidates: Array<{ value: string; label: string }>;
          totalCount: number;
        }> {
          requests.push(effectiveDqeItem(request.query));
          return { kind: 'values', candidates: [{ value: '候选', label: '候选' }], totalCount: 1 };
        },
      },
    });
    try {
      expect(program.initialSnapshots({ roots: [id], conditions: values }).get(id)).toEqual({
        status: 'loading',
      });
      for (const purpose of ['screen', 'complete'] as const) {
        for await (const update of program.read({
          roots: [id],
          conditions: values,
          purpose,
          useInitial: true,
          freshness: 'refresh',
        })) {
          expect(update.snapshot).not.toMatchObject({ rows: [{ request: '旧日期范围' }] });
        }
      }
      await program.readColumnCandidates({
        sourceId: id,
        field: 'request',
        conditions: values,
        view: defaultSourceView(page, id),
      });
      expect(requests).toHaveLength(3);
      const fields =
        id === 'auto'
          ? [field('周期类型', 'quarterly'), field('账期', '2026Q4')]
          : [
              field('周期类型', 'monthly'),
              field('账期', '202610', '>='),
              field('账期', '202612', '<='),
            ];
      for (const request of requests) {
        expect(request).toMatchObject({ filter: { fields: expect.arrayContaining(fields) } });
      }
    } finally {
      program.dispose();
    }
  },
);
it('executes the actual Playground page through the synthetic request echo', async (): Promise<void> => {
  const page = load();
  const preview = createObjectPeriodPreview();
  const program = createSourceProgram(page, { gateway: preview.dataGateway, now });
  try {
    const updates = [];
    for await (const update of program.read({
      roots: ['auto'],
      conditions: initialFilterValues(fixtureValue(page.filters), now),
      purpose: 'screen',
    })) {
      updates.push(update);
    }
    expect(updates.at(-1)?.snapshot).toMatchObject({
      status: 'ready',
      rows: [
        {
          request: JSON.stringify({
            fields: [
              field('业务状态', '有效'),
              field('周期类型', 'monthly'),
              field('账期', '202610'),
            ],
          }),
        },
      ],
    });
  } finally {
    program.dispose();
  }
});
it.each([
  ['rep-office-approval-detail', 'approval-detail'],
  ['rep-office-execution-efficiency', 'zb1111'],
  ['rep-office-execution-efficiency', 'contract-closure-main'],
])('migrates the existing %s/%s ledger query without changing custom fields', (name, id): void => {
  const input: unknown = JSON.parse(
    readFileSync(`pages/business/dashboard/ioc/approval/${name}.json`, 'utf8'),
  );
  const page = load(input);
  const values = initialFilterValues(fixtureValue(page.filters), now);
  values.set('period', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'quarter', value: '2026-Q4' }, now),
  });
  const query = composeEffectiveQuery(
    { page, filters: page.filters, dataSource: page.dataSources[id] as QueryDataSource, now },
    values,
    0,
    [],
    {},
  );
  expect(effectiveDqeItem(query)).toMatchObject({
    filter: {
      fields: expect.arrayContaining([field('周期类型', 'quarterly'), field('账期', '2026Q4')]),
    },
  });
});
it.each([
  [{ mode: 'month', value: '2026-10' }, 'monthly', '20261001', '20261031'],
  [{ mode: 'quarter', value: '2026-Q4' }, 'quarterly', '20261001', '20261231'],
  [{ mode: 'year', value: '2026' }, 'yearly', '20260101', '20261231'],
] as const)(
  'writes both 周期类型 and closed compact bounds for 6.152 object period range binding: %j',
  (selection, kind, from, to): void => {
    const input = structuredClone(raw);
    input.schemaVersion = '6.152';
    const bindings: Record<string, JsonObject> = input.dataSources.auto.source.query.filterBindings;
    bindings.period = {
      target: 'time',
      queryField: '账期',
      valueFormat: 'compact',
      periodPolicy: { kind: 'selection', supportedPeriods: ['year', 'quarter', 'month'] },
    };
    expect(effectiveDqeItem(compose(load(input), selection)).filter).toEqual({
      fields: [
        field('业务状态', '有效'),
        field('周期类型', kind),
        field('账期', from, '>='),
        field('账期', to, '<='),
      ],
    });
  },
);
it('rejects 6.152 object period range binding on 6.151 and blocks competing 周期类型 bindings', (): void => {
  const input = structuredClone(raw);
  input.schemaVersion = '6.151';
  const bindings: Record<string, JsonObject> = input.dataSources.auto.source.query.filterBindings;
  bindings.period = {
    target: 'time',
    queryField: '账期',
    valueFormat: 'compact',
    periodPolicy: { kind: 'selection', supportedPeriods: ['year', 'quarter', 'month'] },
  };
  const oldVersion = parsePage(input);
  expect(oldVersion.ok).toBe(false);
  if (!oldVersion.ok) {
    expect(oldVersion.errors.some((error): boolean => error.message.includes('6.152'))).toBe(true);
  }

  input.schemaVersion = '6.152';
  bindings.other = {
    target: 'dimension',
    queryField: '周期类型',
  };
  const competing = parsePage(input);
  expect(competing.ok).toBe(false);
  if (!competing.ok) {
    expect(competing.errors.some((error): boolean => error.message.includes('已拥有'))).toBe(true);
  }
});
