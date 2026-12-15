import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { parsePage } from '@metriccanvas/page';
import type {
  Component,
  FieldValue,
  EffectiveQuery,
  TableComponent,
} from '@metriccanvas/page/internal';
import { encodeTableWorkbook } from '../src/table/export/workbook';
import { detailExportData, prepareTableExport } from '../src/table/export/prepare';
import { hierarchyWorkbookSheet } from '../src/table/export/workbook-hierarchy';
import { declaredQuerySort } from '../src/table/query-sort';
import { hierarchyFixture } from '../../runtime/tests/hierarchy-fixture';
import { searchTableRows } from '../src/table/search';
import type { DataGatewayResult } from '../../runtime/src';
import type { NamedDataSlots } from '../../widgets/src/shared/component-data';
import { requiredFixture } from '../../runtime/tests/required-fixture';
import type { WorkbookSheet } from '../src/table/export/workbook-sheet';

it('refuses detail export when the main binding is lost or its result is incomplete', (): void => {
  const { page, table } = hierarchyFixture();
  const sourceId = table.data.main;
  const partial = new Map([[sourceId, { status: 'ready' as const, rows: [], totalCount: 2 }]]);
  expect((): NamedDataSlots & { main: NonNullable<NamedDataSlots['main']> } =>
    detailExportData(page, table, partial),
  ).toThrow('详情表格缺少完整结果');
  Reflect.deleteProperty(table.data, 'main');
  expect((): NamedDataSlots & { main: NonNullable<NamedDataSlots['main']> } =>
    detailExportData(page, table, new Map()),
  ).toThrow('详情表格缺少完整结果');
});

it('does not show a default order for a query without a request body', (): void => {
  const { page, table, filters } = hierarchyFixture();
  const source = page.dataSources[table.data.main];
  if (source.source.type !== 'query') {
    throw new Error('Expected a query in the hierarchy fixture');
  }
  Reflect.deleteProperty(source.source.query, 'body');
  expect(declaredQuerySort(source, filters)).toEqual([]);
});

it('rejects a parent worksheet without the corresponding child instances', (): void => {
  const { page, table } = hierarchyFixture();
  const snapshots = new Map([
    [table.data.main, { status: 'ready' as const, rows: [{ 'row-id': 1 }], totalCount: 1 }],
  ]);
  const data = detailExportData(page, table, snapshots);
  const signal = new AbortController().signal;
  for (const children of [undefined, []]) {
    expect((): WorkbookSheet =>
      hierarchyWorkbookSheet({ component: table, data, name: '地区', children }, signal),
    ).toThrow('父子导出实例数量不一致');
  }
});

it('matches case-insensitive literal text across fields before pagination', (): void => {
  const rows = [
    { name: 'first', city: '深圳' },
    { name: 'Test%_A', city: '上海' },
  ];
  expect(searchTableRows(rows, ['name', 'city'], 'test%_')).toEqual([rows[1]]);
  expect(searchTableRows(rows, ['name', 'city'], '深圳')).toEqual([rows[0]]);
});
it('exports all matched rows without querying unrelated sources and freezes submitted search', async (): Promise<void> => {
  const input = JSON.parse(
    readFileSync(
      new URL('../../../page/fixtures/contract-valid/table-toolbar-page.json', import.meta.url),
      'utf8',
    ),
  );
  input.dataSources.unrelated = structuredClone(input.dataSources.records);
  const parsed = parsePage(input);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const component = page.sections[0].components[0] as TableComponent;
  const state = {
    currentYear: 2026,
    filters: new Map(),
    tables: {
      [component.id]: {
        pageIndex: 2,
        sort: [{ field: 'value', direction: 'desc' as const }],
        headerFilters: {},
        searchQuery: '客户2',
      },
    },
    headerFilters: {},
  };
  const promise = prepareTableExport({
    page,
    component,
    state,
    queries: new Map(),
    controller: new AbortController(),
    gateway: {
      async fetchData(): Promise<never> {
        throw new Error('inline sources must not fetch');
      },
    },
  });
  state.tables[component.id].searchQuery = '客户1';
  const data = await promise;
  expect(data.main?.snapshot.rows.map((row): FieldValue => row.name)).toEqual([
    '客户25',
    '客户24',
    '客户23',
    '客户22',
    '客户21',
    '客户20',
    '客户2',
  ]);
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  expect(workbook.worksheets[0].rowCount).toBe(8);
  expect(workbook.worksheets[0].getCell('B2').value).toBe(25);
});
it('preserves multi-level headers, aligned secondary slots, raw numeric scales and literal formula text', async (): Promise<void> => {
  const component: TableComponent = {
    id: 'complex',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'main', extra: 'extra' },
    props: {
      rowKey: 'id',
      columns: [
        { field: 'id', title: '编码' },
        {
          kind: 'group',
          id: 'group',
          title: '指标',
          children: [
            { field: { data: 'main', field: 'amount', format: 'compact-wan-1' }, title: '金额' },
            { field: { data: 'extra', field: 'score' }, secondaryField: 'note', title: '评分' },
          ],
        },
      ],
    },
  };
  const data: NamedDataSlots = {
    main: {
      fields: {
        id: { type: 'string', role: 'dimension' },
        amount: { type: 'number', role: 'measure' },
        note: { type: 'string', role: 'dimension' },
      },
      snapshot: {
        status: 'ready',
        rows: [
          { id: 'A', amount: 25000, note: '=HYPERLINK("x")' },
          { id: 'B', amount: 0, note: 'ok' },
        ],
      },
    },
    extra: {
      fields: { score: { type: 'number', role: 'measure' } },
      snapshot: {
        status: 'ready',
        rows: [
          { id: 'B', score: 22 },
          { id: 'A', score: 11 },
        ],
      },
    },
  };
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('A1').value).toBe('编码');
  expect(sheet.getCell('B1').value).toBe('指标');
  expect(sheet.getCell('B4').value).toBe(25000);
  expect(sheet.getCell('B2').value).toBe('金额（原值）');
  expect(sheet.getCell('B4').numFmt).toBe(
    '#,##0.##############################;-#,##0.##############################;0',
  );
  expect(sheet.getCell('C4').value).toBe(11);
  expect(sheet.getCell('C5').value).toBe(22);
  expect(sheet.getCell('D4').value).toBe('=HYPERLINK("x")');
});
it.each([10, 500])(
  'exports every row in batches of 1000 with a screen page size of %i',
  async (pageSize): Promise<void> => {
    const input = JSON.parse(
      readFileSync(
        new URL('../../../page/fixtures/contract-valid/table-toolbar-page.json', import.meta.url),
        'utf8',
      ),
    );
    const rows = Array.from({ length: 10001 }, (_, i): { name: string; value: number } => ({
      name: String(i),
      value: i,
    }));
    input.dataSources.records.fields.name.queryField = 'name';
    input.dataSources.records.fields.value.queryField = 'value';
    input.dataSources.records.source = {
      type: 'query',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['name'],
              output_metrics: ['value'],
              order: { offset: 0, limit: pageSize },
            },
          ],
        },
      },
    };
    input.sections[0].components[0].props.pagination = { mode: 'query' };
    const parsed = parsePage(input);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const component = page.sections[0].components[0] as TableComponent;
    const query: EffectiveQuery = {
      language: 'dqe',
      body: { dsl_list: [{}] },
      fieldMappings: page.dataSources.records.fields,
      pagination: { offset: pageSize, limit: pageSize },
      filterValues: [],
    };
    const state = { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} };
    const calls: Array<{ offset: number; limit: number }> = [];
    const run = (changing = false): Promise<NamedDataSlots> =>
      prepareTableExport({
        page,
        component,
        state,
        queries: new Map([['records', query]]),
        controller: new AbortController(),
        gateway: {
          async fetchData(query): Promise<DataGatewayResult> {
            const { offset, limit } = requiredFixture(query.pagination, 'query.pagination');
            calls.push({ offset, limit });
            return {
              rows: rows.slice(offset, offset + limit),
              totalCount: changing && offset ? rows.length - 1 : rows.length,
            };
          },
        },
      });
    expect(requiredFixture((await run()).main, 'main data').snapshot.rows).toEqual(rows);
    expect(calls).toEqual(
      Array.from({ length: 11 }, (_, i): { offset: number; limit: number } => ({
        offset: i * 1000,
        limit: 1000,
      })),
    );
    expect(query.pagination).toEqual({ offset: pageSize, limit: pageSize });
    await expect(run(true)).rejects.toMatchObject({ code: 'EXPORT_INCOMPLETE_DATA' });
  },
);
it('preserves an upstream page window and executes only the selected table dependency chain', async (): Promise<void> => {
  const input = JSON.parse(
    readFileSync(
      new URL(
        '../../../page/fixtures/contract-valid/query-result-page-window-page.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const parsed = parsePage(input);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const component = page.sections
    .flatMap((section): Component[] => section.components)
    .find((component): boolean => component.id === 'details-high-table') as TableComponent;
  const queries = new Map<string, EffectiveQuery>();
  for (const [id, source] of Object.entries(page.dataSources)) {
    if (source.source.type === 'query') {
      queries.set(id, {
        language: 'dqe',
        body: requiredFixture(source.source.query.body, 'query body'),
        fieldMappings: source.fields,
        filterValues: [],
        ...(id === 'projects' ? { pagination: { offset: 10, limit: 5 } } : {}),
      });
    }
  }
  const calls: string[] = [];
  const data = await prepareTableExport({
    page,
    component,
    queries,
    controller: new AbortController(),
    state: { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} },
    gateway: {
      async fetchData(query, context): Promise<DataGatewayResult> {
        const id = requiredFixture(context?.dataSourceIds?.[0], 'request source ID');
        calls.push(id);
        if (id === 'projects') {
          expect(query.pagination).toEqual({ offset: 10, limit: 5 });
          return {
            rows: [
              {
                'project-id': 'A',
                status: '进行中',
                enabled: false,
                amount: 4000000,
                duration: 1,
                day: '2026-10-01',
                at: '2026-10-01T00:00:00Z',
                'project-name': 'A',
              },
            ],
            totalCount: 40,
          };
        }
        expect(query.filterValues).toContainEqual({
          target: 'dimension',
          queryField: '项目编号',
          values: ['A'],
        });
        return {
          rows: [{ 'project-id': 'A', score: 1, 'project-name': 'A', amount: 4000000 }],
          totalCount: 1,
        };
      },
    },
  });
  expect(calls).toEqual(['projects', 'details-high']);
  expect(requiredFixture(data.main, 'main data').snapshot.rows[0]['project-id']).toBe('A');
});
it('cancels preparation even when a gateway ignores the abort signal', async (): Promise<void> => {
  const input = JSON.parse(
    readFileSync(
      new URL('../../../page/fixtures/contract-valid/table-toolbar-page.json', import.meta.url),
      'utf8',
    ),
  );
  input.dataSources.records.fields.name.queryField = 'name';
  input.dataSources.records.fields.value.queryField = 'value';
  input.dataSources.records.source = {
    type: 'query',
    resultScope: 'complete',
    query: {
      language: 'dqe',
      body: { dsl_list: [{ output_dims: ['name'], output_metrics: ['value'] }] },
    },
  };
  const parsed = parsePage(input);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const controller = new AbortController();
  const promise = prepareTableExport({
    page: parsed.page,
    component: parsed.page.sections[0].components[0] as TableComponent,
    queries: new Map([
      [
        'records',
        {
          language: 'dqe',
          body: { dsl_list: [{}] },
          fieldMappings: parsed.page.dataSources.records.fields,
          filterValues: [],
        },
      ],
    ]),
    controller,
    state: { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} },
    gateway: { fetchData: (): Promise<DataGatewayResult> => new Promise((): void => {}) },
  });
  controller.abort(new Error('cancelled'));
  await expect(promise).rejects.toThrow('cancelled');
});

it.each([
  { delay: 61_000, deadline: 61_000, timesOut: false },
  { delay: 1_799_999, deadline: 1_799_999, timesOut: false },
  { delay: 1_800_001, deadline: 1_800_000, timesOut: true },
])(
  'allows export preparation until thirty minutes ($delay ms response)',
  async ({ delay, deadline, timesOut }): Promise<void> => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds): AbortSignal => {
      const controller = new AbortController();
      setTimeout(
        (): void => controller.abort(new DOMException('Timed out', 'TimeoutError')),
        milliseconds,
      );
      return controller.signal;
    });
    try {
      const input = JSON.parse(
        readFileSync(
          new URL('../../../page/fixtures/contract-valid/table-toolbar-page.json', import.meta.url),
          'utf8',
        ),
      );
      input.dataSources.records.fields.name.queryField = 'name';
      input.dataSources.records.fields.value.queryField = 'value';
      input.dataSources.records.source = {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: { dsl_list: [{ output_dims: ['name'], output_metrics: ['value'] }] },
        },
      };
      const parsed = parsePage(input);
      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors));
      }
      const settled = vi.fn();
      const promise = prepareTableExport({
        page: parsed.page,
        component: parsed.page.sections[0].components[0] as TableComponent,
        queries: new Map(),
        controller: new AbortController(),
        state: { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} },
        gateway: {
          fetchData: (): Promise<DataGatewayResult> =>
            new Promise(
              (resolve): NodeJS.Timeout =>
                setTimeout(
                  (): void => resolve({ rows: [{ name: '客户', value: 1 }], totalCount: 1 }),
                  delay,
                ),
            ),
        },
      }).then(
        (data): { data: NamedDataSlots; error: undefined } => {
          settled();
          return { data, error: undefined };
        },
        (error) => {
          settled();
          return { data: undefined, error };
        },
      );
      await vi.advanceTimersByTimeAsync(60_000);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(deadline - 60_000);
      const result = await promise;
      if (timesOut) {
        expect(result.error).toMatchObject({
          code: 'EXPORT_TIMEOUT',
          message: '导出准备超过 30 分钟',
        });
      } else {
        expect(result.data?.main?.snapshot.rows).toEqual([{ name: '客户', value: 1 }]);
      }
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  },
);

it('exports generated row numbers across all sorted matches with a merged header', async (): Promise<void> => {
  const input = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/capabilities/table/table-presentation-and-columns.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const parsed = parsePage(input);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const component = requiredFixture(
    page.sections.find((section): boolean => section.id === 'table-row-number'),
    'table-row-number',
  ).components.find((item): boolean => item.id === 'trn-records-table') as TableComponent;
  const data = await prepareTableExport({
    page,
    component,
    state: {
      currentYear: 2026,
      filters: new Map(),
      tables: {
        [component.id]: {
          pageIndex: 2,
          sort: [{ field: 'value', direction: 'desc' }],
          headerFilters: {},
          searchQuery: '客户2',
        },
      },
      headerFilters: {},
    },
    queries: new Map(),
    controller: new AbortController(),
    gateway: {
      async fetchData(): Promise<never> {
        throw new Error('inline');
      },
    },
  });
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('A1').value).toBe('序号');
  expect(sheet.getCell('A2').isMerged).toBe(true);
  expect(sheet.getCell('C1').value).toBe('业务指标');
  expect(sheet.getCell('A3').value).toBe(1);
  expect(sheet.getCell('B3').value).toBe('客户25');
  expect(sheet.getCell('A9').value).toBe(7);
  expect(sheet.getCell('B9').value).toBe('客户2');
  expect(data.main?.snapshot.rows[0]).not.toHaveProperty('rowNumber');
});

it('uses original units for unsupported scales and keeps percentage values numeric', async (): Promise<void> => {
  const component: TableComponent = {
    id: 'semantic',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'main' },
    props: {
      columns: ['amount', 'storage', 'billing', 'rate'].map((field): { field: string } => ({
        field,
      })),
    },
  };
  const data: NamedDataSlots = {
    main: {
      fields: {
        amount: { type: 'money', role: 'measure', currency: 'CNY' },
        storage: { type: 'number', role: 'measure', unit: 'GB' },
        billing: { type: 'number', role: 'measure', unit: '秒', defaultFormat: 'billing-hours' },
        rate: { type: 'number', role: 'measure', unit: '%' },
      },
      snapshot: {
        status: 'ready',
        rows: [{ amount: 12345, storage: 1024, billing: 3666, rate: 12.345 }],
      },
    },
  };
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  const sheet = workbook.worksheets[0];
  expect(
    ['A2', 'B2', 'C2', 'D2'].map((cell): ExcelJS.CellValue => sheet.getCell(cell).value),
  ).toEqual([12345, 1024, 3666, 12.345]);
  expect(['A1', 'B1', 'C1'].map((cell): ExcelJS.CellValue => sheet.getCell(cell).value)).toEqual([
    'amount（元）',
    'storage（GB）',
    'billing（秒）',
  ]);
  expect(sheet.getCell('D2').numFmt).toBe('0.#"%"');
});
