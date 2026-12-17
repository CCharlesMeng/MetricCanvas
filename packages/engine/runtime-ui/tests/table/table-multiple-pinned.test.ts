import { expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import fixture from '../../../../../pages/capabilities/table/table-presentation-and-columns.json';
import { type Page, parsePage, versionPolicy } from '@metriccanvas/page';
import {
  projectTableRows,
  tableRowColumn,
  alignedCellLoading,
  alignedCellText,
} from '../../../widgets/src/components/table/model/rows';
import { hostRenderSnapshot } from '../../src/component-dispatch/widget-host-state';
import { encodeTableWorkbook } from '../../src/table/export/workbook';
import { prepareTableExport } from '../../src/table/export/prepare';
import { initialFilterValues } from '@metriccanvas/data-execution/runtime';
import type { RuntimeDataGateway } from '../../../runtime/src';
import { tableLeafColumns, type DataSnapshot } from '@metriccanvas/page/internal';
import type { TableComponent } from '@metriccanvas/page/internal';
import { type FixtureBatch, requiredFixture } from '../../../runtime/tests/required-fixture';

interface RegionRow {
  [key: string]: string | number;
  'region-id': string;
  'region-name': string;
  target: number;
  actual: number;
  rate: number;
}
interface SummaryRow {
  [key: string]: string | number;
  'scope-name': string;
  'summary-target': number;
  'summary-actual': number;
  'summary-rate': number;
}
interface PinnedFixture {
  schemaVersion: string;
  dataSources: { extra: typeof fixture.dataSources.summary };
  sections: typeof fixture.sections;
}

interface PinnedTable {
  data: object;
  pinnedTop: { data: string };
  columns: Array<{ pinnedTop: { field: { data: string; field: string } } | { text: string } }>;
}

function pinnedTable(value: PinnedFixture): PinnedTable {
  const section = requiredFixture(
    value.sections.find((item): boolean => item.id === 'table-pinned-summary'),
    'table-pinned-summary',
  );
  const table = section.components[0];
  if (!('pinnedTop' in table.props) || !table.props.pinnedTop) {
    throw new Error('Missing pinned table');
  }
  if (!('data' in table) || !table.data) {
    throw new Error('Missing pinned table');
  }
  return { data: table.data, pinnedTop: table.props.pinnedTop, columns: table.props.columns };
}

function document(): PinnedFixture {
  const value = structuredClone(fixture);
  value.schemaVersion = versionPolicy.current;
  const extra = structuredClone(value.dataSources.summary);
  const dims: Array<{ dim_name: string; dim_value_list: string[] }> =
    extra.source.query.body.dsl_list[0].filter.dims;
  dims.push({ dim_name: 'synthetic_slot', dim_value_list: ['extra'] });
  const input = { ...value, dataSources: { ...value.dataSources, extra } };
  const table = pinnedTable(input);
  Object.assign(table.data, { extra: 'extra' });
  Object.assign(table.pinnedTop, { additionalData: ['extra'] });
  table.columns[0].pinnedTop = { text: '合计' };
  const rate = table.columns[3].pinnedTop;
  if (!('field' in rate)) {
    throw new Error('Missing summary rate binding');
  }
  rate.field.data = 'extra';
  return input;
}
interface ReadySlot<T> {
  fields: Page['dataSources'][string]['fields'];
  snapshot: { status: 'ready'; rows: T[]; totalCount: number };
}
type SummarySlot = ReadySlot<{
  'scope-name': string;
  'summary-target': number;
  'summary-actual': number;
  'summary-rate': number;
}>;

function setup(): {
  component: TableComponent;
  data: {
    main: ReadySlot<{
      'region-id': string;
      'region-name': string;
      target: number;
      actual: number;
      rate: number;
    }>;
    china: SummarySlot;
    extra: SummarySlot;
  };
} {
  const parsed = parsePage(document());
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const component = requiredFixture(
    parsed.page.sections.find((section): boolean => section.id === 'table-pinned-summary'),
    'table-pinned-summary',
  ).components[0] as TableComponent;
  const fields = parsed.page.dataSources.summary.fields;
  return {
    component,
    data: {
      main: {
        fields: parsed.page.dataSources.regions.fields,
        snapshot: {
          status: 'ready' as const,
          rows: [
            {
              'region-id': 'x',
              'region-name': '区域',
              target: 100,
              actual: 80,
              rate: 80,
            },
          ],
          totalCount: 1,
        },
      },
      china: {
        fields,
        snapshot: {
          status: 'ready' as const,
          rows: [
            {
              'scope-name': '后台原标签',
              'summary-target': 1000,
              'summary-actual': 800,
              'summary-rate': 80,
            },
          ],
          totalCount: 1,
        },
      },
      extra: {
        fields,
        snapshot: {
          status: 'ready' as const,
          rows: [
            {
              'scope-name': '其他查询',
              'summary-target': 2000,
              'summary-actual': 1800,
              'summary-rate': 90,
            },
          ],
          totalCount: 1,
        },
      },
    },
  };
}
it('composes independent scalar results and literal text without computing the returned rates', async (): Promise<void> => {
  const { component, data } = setup();
  const rows = projectTableRows(data, component.props);
  expect(rows).toHaveLength(2);
  const columns = tableLeafColumns(component.props.columns);
  expect(alignedCellText(tableRowColumn(columns[0], rows[0], data).field, data, rows[0])).toBe(
    '合计',
  );
  expect(alignedCellText(tableRowColumn(columns[3], rows[0], data).field, data, rows[0])).toBe(
    '90%',
  );
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer);
  expect(book.worksheets[0].getCell('B2').value).toBe('合计');
  expect(book.worksheets[0].getCell('E2').value).toBe(90);
  expect(book.worksheets[0].getCell('B3').value).toBe('区域');
});
it('keeps detail rendering independent and suppresses the summary while an auxiliary source is pending or invalid', (): void => {
  const { component, data } = setup();
  const waiting = {
    ...data,
    extra: {
      ...data.extra,
      sourceStatus: 'loading' as const,
      snapshot: { status: 'ready' as const, rows: [] },
    },
  };
  expect(projectTableRows(waiting, component.props)).toHaveLength(1);
  expect(
    projectTableRows({ ...data, extra: { ...data.extra, sourceStatus: 'error' } }, component.props),
  ).toHaveLength(1);
  expect(
    hostRenderSnapshot(
      component,
      new Map<string, DataSnapshot>([
        ['main', data.main.snapshot],
        ['extra', { status: 'loading' }],
        ['china', { status: 'loading' }],
      ]),
    ),
  ).toMatchObject({ status: 'ready' });
  data.extra.snapshot.rows.push({ ...data.extra.snapshot.rows[0] });
  data.extra.snapshot.totalCount = 2;
  expect(projectTableRows(data, component.props)).toHaveLength(1);
  data.extra.snapshot.rows = [];
  data.extra.snapshot.totalCount = 0;
  expect(projectTableRows(data, component.props)).toHaveLength(2);
  data.china.snapshot.rows = [];
  data.china.snapshot.totalCount = 0;
  expect(projectTableRows(data, component.props)).toHaveLength(1);
});
it('projects a screen-only summary during loading and fills its ready slots', (): void => {
  const { component, data } = setup();
  const waiting = {
    main: { ...data.main, sourceStatus: 'loading' as const },
    china: { ...data.china, sourceStatus: 'loading' as const },
    extra: { ...data.extra, sourceStatus: 'loading' as const },
  };
  const columns = tableLeafColumns(component.props.columns);
  const [placeholder] = projectTableRows(waiting, component.props, {
    showPendingPinned: true,
    showBody: false,
  });
  expect(
    projectTableRows(waiting, component.props, {
      showPinned: false,
      showPendingPinned: true,
      showBody: false,
    }),
  ).toEqual([]);
  expect(placeholder.kind).toBe('pinnedTop');
  expect(
    alignedCellText(tableRowColumn(columns[0], placeholder, waiting).field, waiting, placeholder),
  ).toBe('合计');
  const pending = tableRowColumn(columns[3], placeholder, waiting).field;
  expect(alignedCellLoading(pending, waiting, placeholder)).toBe(true);
  expect(projectTableRows(waiting, component.props)).toHaveLength(1);

  const partial = { ...waiting, extra: data.extra };
  const [progress] = projectTableRows(partial, component.props, {
    showPendingPinned: true,
    showBody: false,
  });
  expect(alignedCellText(pending, partial, progress)).toBe('90%');

  const empty = {
    ...partial,
    china: { ...data.china, snapshot: { status: 'ready' as const, rows: [], totalCount: 0 } },
  };
  expect(
    projectTableRows(empty, component.props, { showPendingPinned: true, showBody: false }),
  ).toEqual([]);
  const failed = { ...partial, extra: { ...data.extra, sourceStatus: 'error' as const } };
  expect(
    projectTableRows(failed, component.props, { showPendingPinned: true, showBody: false }),
  ).toEqual([]);
});
it('rejects duplicate, shared, truncated and old-version declarations', (): void => {
  const old = document();
  old.schemaVersion = '6.78';
  expect(parsePage(old).ok).toBe(false);
  for (const mutate of [
    (v: PinnedFixture): void => {
      Object.assign(pinnedTable(v).pinnedTop, { additionalData: ['china'] });
    },
    (v: PinnedFixture): void => {
      Object.assign(pinnedTable(v).data, { extra: 'regions' });
    },
    (v: PinnedFixture): void => {
      Object.assign(v.dataSources.extra.source.query.body.dsl_list[0].order, { limit: 1 });
    },
    (v: PinnedFixture): void => {
      Object.assign(pinnedTable(v).columns[0], {
        pinnedTop: { text: '合计', field: { data: 'china', field: 'scope-name' } },
      });
    },
  ]) {
    const value = document();
    mutate(value);
    expect(parsePage(value).ok).toBe(false);
  }
});

it('rejects complete Excel export when any additional summary is invalid', async (): Promise<void> => {
  const parsed = parsePage(document());
  if (!parsed.ok) {
    throw Error('fixture invalid');
  }
  const { component, data } = setup();
  const gateway: RuntimeDataGateway = {
    async fetchData(_query, context): Promise<FixtureBatch<RegionRow> | FixtureBatch<SummaryRow>> {
      if (context?.dataSourceIds?.includes('regions')) {
        return { rows: data.main.snapshot.rows, totalCount: 1 };
      }
      if (context?.dataSourceIds?.includes('extra')) {
        return { rows: [...data.extra.snapshot.rows, ...data.extra.snapshot.rows], totalCount: 2 };
      }
      return { rows: data.china.snapshot.rows, totalCount: 1 };
    },
  };
  await expect(
    prepareTableExport({
      page: parsed.page,
      component,
      gateway,
      queries: new Map(),
      controller: new AbortController(),
      state: {
        currentYear: 2026,
        filters: initialFilterValues(parsed.page.filters ?? []),
        tables: {},
        headerFilters: {},
      },
    }),
  ).rejects.toMatchObject({ code: 'EXPORT_INCOMPLETE_DATA' });
});
it('restores raw display evidence from every independent summary slot', (): void => {
  const { component, data } = setup();
  const receipts = {
    ...data,
    extra: {
      ...data.extra,
      snapshot: {
        ...data.extra.snapshot,
        rows: [{ ...data.extra.snapshot.rows[0], 'summary-rate': null }],
        cellFallbacks: { 0: { 'summary-rate': { raw: '--', reason: 'TYPE_MISMATCH' as const } } },
      },
    },
  };
  const projected = projectTableRows(receipts, component.props);
  const column = tableRowColumn(
    tableLeafColumns(component.props.columns)[3],
    projected[0],
    receipts,
  );
  expect(alignedCellText(column.field, receipts, projected[0])).toBe('--');
});
