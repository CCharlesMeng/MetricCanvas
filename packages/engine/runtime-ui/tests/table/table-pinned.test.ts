import ExcelJS from 'exceljs';
import { expect, it } from 'vitest';
import {
  createSourceProgram,
  initialFilterValues,
  tableColumnPresentation,
} from '@metriccanvas/data-execution/runtime';
import { type Page, type PageDocument, parsePage, versionPolicy } from '@metriccanvas/page';
import {
  type TableColumnNode,
  type CellFallbacks,
  type Row,
  type DataSnapshot,
  type EffectiveQuery,
  normalizeQueryRows,
  type TableColumn,
  type TableComponent,
  tableLeafColumns,
} from '@metriccanvas/page/internal';
import fixture from '../../../../../pages/capabilities/table/table-presentation-and-columns.json';
import { executeTableEnhancements } from '../../../../../tools/dqe-sim/src/table-enhancements';
import {
  type PageSnapshotStream,
  orchestrate,
  type PageDataSnapshots,
  type RuntimeDataGateway,
  type DataGatewayResult,
} from '../../../runtime/src';
import {
  alignedCellLoading,
  alignedCellText,
  projectTableRows,
  tableRowColumn,
} from '../../../widgets/src/components/table/model/rows';
import { createTableController } from '../../src/table/controller';
import { prepareTableExport } from '../../src/table/export/prepare';
import { encodeTableWorkbook } from '../../src/table/export/workbook';
import { hostRenderSnapshot } from '../../src/component-dispatch/widget-host-state';
import { requiredFixture } from '../../../runtime/tests/required-fixture';

function setup(): { page: Page; component: TableComponent } {
  const parsed = parsePage({ ...fixture, schemaVersion: versionPolicy.current });
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const component = requiredFixture(
    parsed.page.sections.find((s): boolean => s.id === 'table-pinned-summary'),
    'table-pinned-summary',
  ).components[0] as TableComponent;
  return { page: parsed.page, component };
}
type DimensionFilter = Extract<EffectiveQuery['filterValues'][number], { target: 'dimension' }>;

interface PinnedResult {
  rows: Row[];
  totalCount: number;
  cellFallbacks?: CellFallbacks;
}

function gateway(calls: string[]): {
  fetchData: (
    query: EffectiveQuery,
    context?: { dataSourceIds?: readonly string[] },
  ) => Promise<PinnedResult>;
} {
  return {
    async fetchData(
      query: EffectiveQuery,
      context?: { dataSourceIds?: readonly string[] },
    ): Promise<PinnedResult> {
      calls.push(context?.dataSourceIds?.[0] ?? '');
      const item = structuredClone(query.body.dsl_list[0]) as Record<string, unknown>;
      const filter = item.filter as Record<string, unknown>;
      filter.dims = query.filterValues
        .filter((v): v is DimensionFilter => v.target === 'dimension')
        .map((v): { dim_name: string; dim_value_list: Array<string | number> } => ({
          dim_name: v.queryField,
          dim_value_list: v.values,
        }));
      if (query.pagination) {
        item.order = { offset: query.pagination.offset, limit: query.pagination.limit };
      }
      const receipt = requiredFixture(executeTableEnhancements(item), 'table enhancements');
      const normalized = normalizeQueryRows(receipt.data, query.fieldMappings);
      if (!normalized.ok) {
        throw Error('normalization failed');
      }
      return {
        rows: normalized.rows,
        totalCount: receipt.total_count,
        cellFallbacks: normalized.cellFallbacks,
      };
    },
  };
}
it('keeps two query roots independent: region/page changes reuse summary; common business inputs refresh it', async (): Promise<void> => {
  const { page, component } = setup();
  const calls: string[] = [];
  const conditions = initialFilterValues(page.filters ?? []);
  const program = createSourceProgram(page, { gateway: gateway(calls) });
  const snapshots = new Map<string, DataSnapshot>();
  const read = async (): Promise<void> => {
    for await (const update of program.read({
      roots: Object.values(component.data),
      conditions,
      useInitial: false,
    })) {
      snapshots.set(update.sourceId, update.snapshot);
    }
  };
  try {
    await read();
    expect(calls.filter((id): id is 'summary' => id === 'summary')).toHaveLength(1);
    conditions.set('tps-region', {
      type: 'dimension',
      dimension: 'region_code',
      values: ['region-1'],
    });
    await read();
    expect(calls.filter((id): id is 'summary' => id === 'summary')).toHaveLength(1);
    expect(snapshots.get('regions')).toMatchObject({ status: 'ready', totalCount: 1 });
    conditions.set('product', {
      type: 'dimension',
      dimension: 'product_code',
      values: ['premium'],
    });
    await read();
    expect(calls.filter((id): id is 'summary' => id === 'summary')).toHaveLength(2);
  } finally {
    program.dispose();
  }
});
it('does not gate body on optional pinned loading/errors and leaves its sequence cell empty in Excel', async (): Promise<void> => {
  const { component, page } = setup();
  expect(
    hostRenderSnapshot(
      component,
      new Map([
        ['main', { status: 'ready', rows: [] }],
        ['china', { status: 'loading' }],
      ]),
    ),
  ).toMatchObject({ status: 'ready' });
  const data = {
    main: {
      fields: page.dataSources.regions.fields,
      snapshot: {
        status: 'ready' as const,
        rows: [
          {
            'region-id': 'x',
            'region-name': '华东',
            target: 100,
            actual: 80,
            rate: 80,
          },
        ],
      },
    },
    china: {
      fields: page.dataSources.summary.fields,
      snapshot: {
        status: 'ready' as const,
        rows: [
          {
            'scope-name': '中国区',
            'summary-target': 1000,
            'summary-actual': 800,
            'summary-rate': 80,
          },
        ],
        totalCount: 1,
      },
    },
  };
  const rows = projectTableRows(data, component.props);
  expect(rows).toHaveLength(2);
  expect(rows[0].kind).toBe('pinnedTop');
  const column = tableRowColumn(
    component.props.columns[0] as import('@metriccanvas/page/internal').TableColumn,
    rows[0],
    data,
  );
  expect(alignedCellText(column.field, data, rows[0])).toBe('中国区');
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  const sheet = book.worksheets[0];
  expect(sheet.getCell('A2').value).toBeNull();
  expect(sheet.getCell('B2').value).toBe('中国区');
  expect(sheet.getCell('A3').value).toBe(1);
  component.props.columns[1].visibleWhen = { permission: 'finance' };
  const visible = tableColumnPresentation(page, component, {
    declarations: page.filters ?? [],
    filters: initialFilterValues(page.filters ?? []),
  }).component;
  const projectedBytes = await encodeTableWorkbook(visible, data, new AbortController().signal);
  const projectedBook = new ExcelJS.Workbook();
  await projectedBook.xlsx.load(projectedBytes.buffer);
  const projectedSheet = projectedBook.worksheets[0];
  expect(projectedSheet.getRow(1).values).toEqual([
    undefined,
    '序号',
    '地区',
    '完成金额（元）',
    '完成率',
  ]);
  expect(projectedSheet.getCell('B2').value).toBe('中国区');
  expect(projectedSheet.getCell('C2').value).toBe(800);
  data.china.snapshot.rows.push({ ...data.china.snapshot.rows[0] });
  expect(projectTableRows(data, component.props)).toHaveLength(1);
});
it('fails the complete table export for invalid pinned cardinality without discarding valid body rendering', async (): Promise<void> => {
  const { page, component } = setup();
  const conditions = initialFilterValues(page.filters ?? []);
  conditions.set('summary-mode', {
    type: 'dimension',
    dimension: 'summary_mode',
    values: ['multiple'],
  });
  await expect(
    prepareTableExport({
      page,
      component,
      queries: new Map(),
      controller: new AbortController(),
      state: { currentYear: 2026, filters: conditions, tables: {}, headerFilters: {} },
      gateway: gateway([]),
    }),
  ).rejects.toMatchObject({ code: 'EXPORT_INCOMPLETE_DATA' });
});
it('rejects shared main sources, truncated summaries and unsupported schema declarations', (): void => {
  const original: PageDocument = JSON.parse(JSON.stringify(fixture));
  const versioned = { ...original, schemaVersion: '6.58' };
  expect(parsePage(versioned).ok).toBe(false);
  for (const mutate of [
    (doc: typeof fixture): void => {
      const target = requiredFixture(
        doc.sections.find((s): boolean => s.id === 'table-pinned-summary'),
        'table-pinned-summary',
      ).components[0] as {
        data: Record<string, string>;
      };
      target.data.china = 'regions';
    },
    (doc: typeof fixture): void => {
      Object.assign(doc.dataSources.summary.source.query.body.dsl_list[0].order, { limit: 1 });
    },
  ]) {
    const document = structuredClone(fixture);
    mutate(document);
    expect(parsePage(document).ok).toBe(false);
  }
});

function unionPinnedPageDoc(): PageDocument {
  return {
    schemaVersion: versionPolicy.current,
    id: 'union-by-member-pinned',
    meta: { title: '合并表格首行联动合计' },
    dataSources: {
      biz: {
        fields: {
          approver: {
            type: 'string',
            role: 'dimension',
            queryField: 'approver_name',
            nullable: false,
          },
          total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
          valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
          rate: { type: 'number', role: 'measure', queryField: 'valid_rate' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['approver_name'],
                  output_metrics: ['total_cnt', 'valid_cnt', 'valid_rate'],
                  filter: { dims: [{ dim_name: 'src', dim_value_list: ['biz'] }], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      },
      contract: {
        fields: {
          approver: {
            type: 'string',
            role: 'dimension',
            queryField: 'approver_name',
            nullable: false,
          },
          total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
          valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
          rate: { type: 'number', role: 'measure', queryField: 'valid_rate' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['approver_name'],
                  output_metrics: ['total_cnt', 'valid_cnt', 'valid_rate'],
                  filter: {
                    dims: [{ dim_name: 'src', dim_value_list: ['contract'] }],
                    metrics: [],
                  },
                  order: {},
                },
              ],
            },
          },
        },
      },
      'biz-sum': {
        fields: {
          total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
          valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['total_cnt', 'valid_cnt'],
                  filter: { dims: [{ dim_name: 'src', dim_value_list: ['biz'] }], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      },
      'contract-sum': {
        fields: {
          total: { type: 'number', role: 'measure', queryField: 'total_cnt' },
          valid: { type: 'number', role: 'measure', queryField: 'valid_cnt' },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['total_cnt', 'valid_cnt'],
                  filter: {
                    dims: [{ dim_name: 'src', dim_value_list: ['contract'] }],
                    metrics: [],
                  },
                  order: {},
                },
              ],
            },
          },
        },
      },
      merged: {
        fields: {
          'row-id': { type: 'string', role: 'dimension', nullable: false },
          'source-id': { type: 'string', role: 'dimension', nullable: false },
          approver: { type: 'string', role: 'dimension' },
          bizType: { type: 'string', role: 'dimension' },
          total: { type: 'number', role: 'measure' },
          valid: { type: 'number', role: 'measure' },
          rate: { type: 'number', role: 'measure' },
        },
        source: {
          type: 'pagedUnion',
          rowKey: 'row-id',
          sourceField: 'source-id',
          members: {
            commercial: {
              source: 'biz',
              rowKey: 'approver',
              projection: {
                approver: { field: 'approver' },
                bizType: { value: '商务' },
                total: { field: 'total' },
                valid: { field: 'valid' },
                rate: { field: 'rate' },
              },
            },
            contract: {
              source: 'contract',
              rowKey: 'approver',
              projection: {
                approver: { field: 'approver' },
                bizType: { value: '合同' },
                total: { field: 'total' },
                valid: { field: 'valid' },
                rate: { field: 'rate' },
              },
            },
          },
          ordering: {
            default: [{ field: 'total', direction: 'desc' }],
            sortableFields: ['total'],
            nulls: 'last',
          },
          pagination: { pageSize: 20 },
        },
      },
    },
    sections: [
      {
        id: 'body',
        components: [
          {
            id: 'union-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'merged', 'biz-summary': 'biz-sum', 'contract-summary': 'contract-sum' },
            props: {
              rowKey: 'row-id',
              pagination: { mode: 'query' },
              pinnedTop: {
                byMember: { commercial: 'biz-summary', contract: 'contract-summary' },
                followFilters: true,
              },
              columns: [
                {
                  field: 'approver',
                  title: '审批人',
                  pinnedTop: { text: '合计' },
                  filterable: { mode: 'select' },
                  link: true,
                },
                { field: 'bizType', title: '类型', filterable: { mode: 'select' } },
                {
                  field: { data: 'main', field: 'total', format: 'number-0' },
                  title: '决策总次数',
                  pinnedTop: { sum: true },
                  link: true,
                },
                {
                  field: { data: 'main', field: 'valid', format: 'number-0' },
                  title: '有效意见数',
                  pinnedTop: { sum: 'valid' },
                },
                {
                  field: { data: 'main', field: 'rate', format: 'number-2' },
                  title: '有效意见占比',
                  pinnedTop: { ratio: ['valid', 'total'] },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

async function waitFor<T>(
  read: () => T | undefined,
  predicate: (value?: T) => boolean,
): Promise<T> {
  for (let i = 0; i < 60; i++) {
    const value = read();
    if (predicate(value)) {
      return value as T;
    }
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for expected snapshot state');
}

type SummaryValue = Record<string, number | string | null>;
interface PinnedSlot<T, S extends 'ready' | 'empty'> {
  fields: Page['dataSources'][string]['fields'];
  sourceStatus: S;
  snapshot: { status: 'ready'; rows: T[]; totalCount: number };
}
interface PinnedSlots {
  [key: string]:
    | PinnedSlot<SummaryValue, 'ready' | 'empty'>
    | PinnedSlot<
        {
          'row-id': string;
          'source-id': string;
          approver: string;
          bizType: string;
          total: number;
          valid: number;
          rate: number;
        },
        'ready'
      >;
  main: PinnedSlot<
    {
      'row-id': string;
      'source-id': string;
      approver: string;
      bizType: string;
      total: number;
      valid: number;
      rate: number;
    },
    'ready'
  >;
  'biz-summary': PinnedSlot<SummaryValue, 'ready' | 'empty'>;
  'contract-summary': PinnedSlot<SummaryValue, 'ready' | 'empty'>;
}

function makeUnionPinnedSlots(
  page: Page,
  bizRows: SummaryValue[],
  contractRows: SummaryValue[],
): PinnedSlots {
  return {
    main: {
      fields: page.dataSources.merged.fields,
      sourceStatus: 'ready',
      snapshot: {
        status: 'ready',
        rows: [
          {
            'row-id': 'r1',
            'source-id': 'commercial',
            approver: '张三',
            bizType: '商务',
            total: 100,
            valid: 80,
            rate: 0.8,
          },
        ],
        totalCount: 1,
      },
    },
    'biz-summary': {
      fields: page.dataSources['biz-sum'].fields,
      sourceStatus: bizRows.length > 0 ? 'ready' : 'empty',
      snapshot: { status: 'ready', rows: bizRows, totalCount: bizRows.length },
    },
    'contract-summary': {
      fields: page.dataSources['contract-sum'].fields,
      sourceStatus: contractRows.length > 0 ? 'ready' : 'empty',
      snapshot: { status: 'ready', rows: contractRows, totalCount: contractRows.length },
    },
  };
}

function assertByMemberEdgeStates(
  component: TableComponent,
  columns: readonly TableColumn[],
  both: PinnedSlots,
  makeSlots: (bizRows: SummaryValue[], contractRows: SummaryValue[]) => PinnedSlots,
): void {
  // Zero denominator -> '—' (and not loading even if data.main is still loading)
  const zeroDen = {
    ...makeSlots([{ total: 0, valid: 0 }], []),
    main: { ...both.main, sourceStatus: 'loading' as const },
  };
  const zeroRows = projectTableRows(zeroDen, component.props);
  expect(
    alignedCellText(tableRowColumn(columns[4], zeroRows[0], zeroDen).field, zeroDen, zeroRows[0]),
  ).toBe('—');
  expect(
    alignedCellLoading(
      tableRowColumn(columns[4], zeroRows[0], zeroDen).field,
      zeroDen,
      zeroRows[0],
    ),
  ).toBe(false);

  // All members empty -> no pinned row
  expect(projectTableRows(makeSlots([], []), component.props)).toHaveLength(1);

  // Pending state while one member is loading & data.main is ready: sum/ratio loading=true, text loading=false
  const loading = {
    ...both,
    'contract-summary': {
      ...both['contract-summary'],
      sourceStatus: 'loading' as const,
      snapshot: { status: 'ready' as const, rows: [] },
    },
  };
  expect(projectTableRows(loading, component.props)).toHaveLength(1);
  const [pending] = projectTableRows(loading, component.props, {
    showPendingPinned: true,
    showBody: false,
  });
  expect(pending.kind).toBe('pinnedTop');
  expect(
    alignedCellLoading(tableRowColumn(columns[0], pending, loading).field, loading, pending),
  ).toBe(false);
  expect(
    alignedCellText(tableRowColumn(columns[0], pending, loading).field, loading, pending),
  ).toBe('合计');
  expect(
    alignedCellLoading(tableRowColumn(columns[2], pending, loading).field, loading, pending),
  ).toBe(true);
  expect(
    alignedCellLoading(tableRowColumn(columns[4], pending, loading).field, loading, pending),
  ).toBe(true);

  // Error or >1 rows suppresses pinned row without blocking body
  const errored = {
    ...both,
    'contract-summary': { ...both['contract-summary'], sourceStatus: 'error' as const },
  };
  expect(projectTableRows(errored, component.props)).toHaveLength(1);
  const multiRow = makeSlots(
    [
      { total: 100, valid: 80 },
      { total: 50, valid: 10 },
    ],
    [{ total: 200, valid: 40 }],
  );
  expect(projectTableRows(multiRow, component.props)).toHaveLength(1);

  // Fallback on sum preserves raw fallback text
  const withFallback = makeSlots([{ total: null, valid: 80 }], [{ total: 200, valid: 40 }]);
  Object.assign(withFallback['biz-summary'].snapshot, {
    cellFallbacks: { 0: { total: { raw: 'N/A', reason: 'INVALID_NUMERIC_VALUE' as const } } },
  });
  const fbRows = projectTableRows(withFallback, component.props);
  expect(
    alignedCellText(
      tableRowColumn(columns[2], fbRows[0], withFallback).field,
      withFallback,
      fbRows[0],
    ),
  ).toBe('N/A');
}

it('preserves a pinned total whose field name matches an inherited property', (): void => {
  const slot = {
    fields: { ['__proto__']: { type: 'number' as const, role: 'measure' as const } },
    sourceStatus: 'ready' as const,
    snapshot: { status: 'ready' as const, rows: [{ ['__proto__']: 12 }] },
  };
  const rows = projectTableRows(
    { main: slot, summary: slot },
    {
      pinnedTop: { byMember: { member: 'summary' } },
      columns: [{ field: '__proto__', title: '总数', pinnedTop: { sum: true } }],
    },
  );
  expect(rows[0].kind).toBe('pinnedTop');
  expect(Object.hasOwn(rows[0].main, '__proto__')).toBe(true);
  expect(rows[0].main).toHaveProperty(['__proto__'], 12);
});

it('projects byMember sum and weighted ratio with single-member pruning, zero-denominator, loading, error and fallback handling', async (): Promise<void> => {
  const parsed = parsePage(unionPinnedPageDoc());
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const component = parsed.page.sections[0].components[0] as TableComponent;
  const columns = tableLeafColumns(component.props.columns);
  const makeSlots = (bizRows: SummaryValue[], contractRows: SummaryValue[]): PinnedSlots =>
    makeUnionPinnedSlots(parsed.page, bizRows, contractRows);

  // Both active: sum = 100+200 = 300, valid = 80+40 = 120, weighted ratio = 120/300 = 0.40
  const both = makeSlots([{ total: 100, valid: 80 }], [{ total: 200, valid: 40 }]);
  const bothRows = projectTableRows(both, component.props);
  expect(bothRows).toHaveLength(2);
  expect(bothRows[0].kind).toBe('pinnedTop');
  const totalCol = tableRowColumn(columns[2] as TableColumn, bothRows[0], both);
  const rateCol = tableRowColumn(columns[4] as TableColumn, bothRows[0], both);
  expect(totalCol.link).toBe(false);
  expect(
    alignedCellText(tableRowColumn(columns[0], bothRows[0], both).field, both, bothRows[0]),
  ).toBe('合计');
  expect(alignedCellText(totalCol.field, both, bothRows[0])).toBe('300');
  expect(alignedCellText(rateCol.field, both, bothRows[0])).toBe('0.4');

  // Single member pruned (contract empty): sum = 100, ratio = 80/100 = 0.8
  const onlyBiz = makeSlots([{ total: 100, valid: 80 }], []);
  const singleRows = projectTableRows(onlyBiz, component.props);
  expect(singleRows).toHaveLength(2);
  expect(
    alignedCellText(
      tableRowColumn(columns[2], singleRows[0], onlyBiz).field,
      onlyBiz,
      singleRows[0],
    ),
  ).toBe('100');
  expect(
    alignedCellText(
      tableRowColumn(columns[4], singleRows[0], onlyBiz).field,
      onlyBiz,
      singleRows[0],
    ),
  ).toBe('0.8');

  // Percent-formatted ratio column scales 0..1 ratio to 0..100 MetricCanvas percent scale (120/300 -> 40%)
  const percentRateColumn: TableColumn = {
    ...(columns[4] as TableColumn),
    field: { data: 'main', field: 'rate', format: 'percent-1' },
  };
  const percentRows = projectTableRows(both, {
    ...component.props,
    columns: component.props.columns.map((col, index): TableColumnNode => (index === 4 ? percentRateColumn : col)),
  });
  expect(
    alignedCellText(
      tableRowColumn(percentRateColumn, percentRows[0], both).field,
      both,
      percentRows[0],
    ),
  ).toBe('40%');

  assertByMemberEdgeStates(component, columns, both, makeSlots);

  // Excel export matches computed byMember sum & ratio
  const bytes = await encodeTableWorkbook(component, both, new AbortController().signal);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  const sheet = book.worksheets[0];
  expect(sheet.getCell('A2').value).toBe('合计');
  expect(sheet.getCell('C2').value).toBe(300);
  expect(sheet.getCell('D2').value).toBe(120);
  expect(sheet.getCell('E2').value).toBeCloseTo(0.4, 5);
});

it('synchronizes byMember + followFilters across orchestrator screen reads and Excel complete export', async (): Promise<void> => {
  const parsed = parsePage(unionPinnedPageDoc());
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const component = page.sections[0].components[0] as TableComponent;

  const detailData = {
    biz: [
      { approver: '张三', total: 60, valid: 45, rate: 0.75 },
      { approver: '李四', total: 40, valid: 35, rate: 0.875 },
    ],
    contract: [
      { approver: '张三', total: 100, valid: 20, rate: 0.2 },
      { approver: '王五', total: 100, valid: 20, rate: 0.2 },
    ],
  };
  const calls: string[] = [];
  let failBizSum = false;
  const gateway: RuntimeDataGateway = {
    async fetchData(query, context): Promise<DataGatewayResult> {
      const id = context?.dataSourceIds?.[0] ?? '';
      calls.push(id);
      const item = query.body.dsl_list[0] as {
        output_dims?: string[];
        filter?: { dims?: Array<{ dim_name: string; dim_value_list: string[] }> };
      };
      const srcTag = item.filter?.dims?.find((d): boolean => d.dim_name === 'src')
        ?.dim_value_list?.[0];
      const approverFilter = query.filterValues.find(
        (v): boolean => v.target === 'dimension' && v.queryField === 'approver_name',
      );
      const matchApprover = (name: string): boolean =>
        !approverFilter ||
        (approverFilter.target === 'dimension' && approverFilter.values.includes(name));
      if (item.output_dims?.length && (srcTag === 'biz' || srcTag === 'contract')) {
        const rows = detailData[srcTag].filter((row): boolean => matchApprover(row.approver));
        return { rows, totalCount: rows.length };
      }
      if (id === 'biz-sum') {
        if (failBizSum) {
          throw Object.assign(new Error('summary failed'), { code: 'DQE_UPSTREAM_ERROR' });
        }
        const rows = detailData.biz.filter((row): boolean => matchApprover(row.approver));
        if (!rows.length) {
          return { rows: [], totalCount: 0 };
        }
        return {
          rows: [
            {
              sum_approver: null,
              total: rows.reduce((s, r): number => s + r.total, 0),
              valid: rows.reduce((s, r): number => s + r.valid, 0),
            },
          ],
          totalCount: 1,
        };
      }
      if (id === 'contract-sum') {
        const rows = detailData.contract.filter((row): boolean => matchApprover(row.approver));
        if (!rows.length) {
          return { rows: [], totalCount: 0 };
        }
        return {
          rows: [
            {
              sum_approver: null,
              total: rows.reduce((s, r): number => s + r.total, 0),
              valid: rows.reduce((s, r): number => s + r.valid, 0),
            },
          ],
          totalCount: 1,
        };
      }
      return { rows: [], totalCount: 0 };
    },
  };

  let latest: PageDataSnapshots | undefined;
  const stream = orchestrate(page, gateway);
  const stop = stream.subscribe((next): void => {
    latest = next;
  });
  try {
    await waitFor(
      (): PageDataSnapshots | undefined => latest,
      (s): boolean =>
        s?.get('biz-sum')?.status === 'ready' && s?.get('contract-sum')?.status === 'ready',
    );
    expect(requiredFixture(latest, 'latest snapshots').get('biz-sum')).toMatchObject({
      status: 'ready',
      rows: [{ total: 100, valid: 80 }],
    });
    expect(requiredFixture(latest, 'latest snapshots').get('contract-sum')).toMatchObject({
      status: 'ready',
      rows: [{ total: 200, valid: 40 }],
    });

    // Filter bizType='商务' + approver='张三': prunes contract-sum (0 DQE calls) & updates biz-sum to 60/45
    calls.length = 0;
    stream.setQueryHeaderFilters('merged', {
      bizType: { mode: 'select', values: ['商务'] },
      approver: { mode: 'select', values: ['张三'] },
    });
    await waitFor(
      (): PageDataSnapshots | undefined => latest,
      (s): boolean =>
        s?.get('contract-sum')?.status === 'empty' &&
        s?.get('biz-sum')?.status === 'ready' &&
        (s.get('biz-sum') as Extract<DataSnapshot, { status: 'ready' }>).rows[0]?.total === 60,
    );
    expect(calls).not.toContain('contract-sum');
    expect(calls).toContain('biz-sum');

    // Excel export succeeds with pruned contract-sum and matches screen pinned row (total=60, valid=45, rate=0.75)
    calls.length = 0;
    const exportData = await prepareTableExport({
      page,
      component,
      queries: stream.captureQueries(),
      views: stream.captureViews(),
      program: stream.getSourceProgram(),
      gateway,
      controller: new AbortController(),
      state: { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} },
    });
    expect(calls).not.toContain('contract-sum');
    const bytes = await encodeTableWorkbook(component, exportData, new AbortController().signal);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes.buffer);
    const sheet = book.worksheets[0];
    expect(sheet.getCell('A2').value).toBe('合计');
    expect(sheet.getCell('C2').value).toBe(60);
    expect(sheet.getCell('D2').value).toBe(45);
    expect(sheet.getCell('E2').value).toBeCloseTo(0.75, 5);
    expect(sheet.getCell('A3').value).toBe('张三');

    // Active member summary failure still aborts export with EXPORT_INCOMPLETE_DATA
    failBizSum = true;
    await expect(
      prepareTableExport({
        page,
        component,
        queries: stream.captureQueries(),
        views: stream.captureViews(),
        gateway,
        controller: new AbortController(),
        state: { currentYear: 2026, filters: new Map(), tables: {}, headerFilters: {} },
      }),
    ).rejects.toMatchObject({ code: 'EXPORT_INCOMPLETE_DATA' });
  } finally {
    stop();
  }
});

function buildLocalPinnedFollowPageDoc(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'local-table-pinned-follow',
    meta: { title: '本地分页表联动合计' },
    dataSources: {
      items: {
        fields: {
          region: { type: 'string', role: 'dimension', queryField: 'region_name' },
          amount: { type: 'number', role: 'measure', queryField: 'amt' },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['region_name'],
                  output_metrics: ['amt'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
        },
      },
      'items-sum': {
        fields: {
          total_amount: { type: 'number', role: 'measure', queryField: 'amt' },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['amt'],
                  filter: { dims: [{ dim_name: 'kind', dim_value_list: ['sum'] }], metrics: [] },
                  order: {},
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
            id: 'local-tbl',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'items', total: 'items-sum' },
            props: {
              pagination: { mode: 'local', pageSize: 10 },
              pinnedTop: { data: 'total', followFilters: true },
              columns: [
                {
                  field: 'region',
                  title: '区域',
                  filterable: { mode: 'select' },
                  pinnedTop: { text: '合计' },
                },
                {
                  field: 'amount',
                  title: '金额',
                  pinnedTop: { field: { data: 'total', field: 'total_amount' } },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function createLocalPinnedFollowGateway(
  allRows: ReadonlyArray<{ region: string; amount: number }>,
  calls: string[],
): RuntimeDataGateway {
  return {
    async fetchData(query, context): Promise<DataGatewayResult> {
      const id = context?.dataSourceIds?.[0] ?? '';
      calls.push(id);
      if (id === 'items') {
        return { rows: [...allRows], totalCount: allRows.length };
      }
      const filter = query.filterValues.find(
        (v): boolean => v.target === 'dimension' && v.queryField === 'region_name',
      );
      const matched = allRows.filter(
        (r): boolean =>
          !filter || (filter.target === 'dimension' && filter.values.includes(r.region)),
      );
      return {
        rows: [
          { sum_region: null, total_amount: matched.reduce((s, r): number => s + r.amount, 0) },
        ],
        totalCount: 1,
      };
    },
  };
}

it('syncs local ordinary table header filters to pinnedTop summary without refetching main and exports matching totals', async (): Promise<void> => {
  const parsed = parsePage(buildLocalPinnedFollowPageDoc());
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const component = page.sections[0].components[0] as TableComponent;
  const allRows = [
    { region: '华东', amount: 100 },
    { region: '华南', amount: 250 },
  ];
  const calls: string[] = [];
  const gateway = createLocalPinnedFollowGateway(allRows, calls);

  let latest: PageDataSnapshots | undefined;
  const stream = orchestrate(page, gateway);
  const stop = stream.subscribe((next): void => {
    latest = next;
  });
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    await waitFor(
      (): PageDataSnapshots | undefined => latest,
      (s): boolean =>
        s?.get('items')?.status === 'ready' && s?.get('items-sum')?.status === 'ready',
    );
    expect(requiredFixture(latest, 'latest snapshots').get('items-sum')).toMatchObject({
      status: 'ready',
      rows: [{ total_amount: 350 }],
    });

    // Apply local header filter: refetches ONLY items-sum, NOT items
    calls.length = 0;
    controller.header(component, 'region', { mode: 'select', values: ['华东'] });
    await waitFor(
      (): PageDataSnapshots | undefined => latest,
      (s): boolean =>
        s?.get('items-sum')?.status === 'ready' &&
        (s.get('items-sum') as Extract<DataSnapshot, { status: 'ready' }>).rows[0]?.total_amount ===
          100,
    );
    expect(calls).toEqual(['items-sum']);

    // Export pushes local header filters to items-sum and filters main locally
    const exportData = await prepareTableExport({
      page,
      component,
      queries: stream.captureQueries(),
      views: stream.captureViews(),
      program: stream.getSourceProgram(),
      gateway,
      controller: new AbortController(),
      state: {
        currentYear: 2026,
        filters: new Map(),
        tables: { [component.id]: controller.render(component) },
        headerFilters: { [component.id]: controller.headers(component) },
      },
    });
    const bytes = await encodeTableWorkbook(component, exportData, new AbortController().signal);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes.buffer);
    const sheet = book.worksheets[0];
    expect(sheet.getCell('A2').value).toBe('合计');
    expect(sheet.getCell('B2').value).toBe(100);
    expect(sheet.getCell('A3').value).toBe('华东');
    expect(sheet.getCell('B3').value).toBe(100);
    expect(sheet.rowCount).toBe(3);
  } finally {
    controller.dispose();
    stop();
  }
});
