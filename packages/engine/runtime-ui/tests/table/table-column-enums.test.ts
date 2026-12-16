import { expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import document from '../../../../page/fixtures/contract-valid/table-column-enums.json';
import { parsePage, type Page } from '@metriccanvas/page';
import type { TableComponent } from '@metriccanvas/page/internal';
import {
  alignedCellText,
  projectTableRows,
} from '../../../widgets/src/components/table/model/rows';
import { tableEnumLabel } from '../../../widgets/src/components/table/model/cell-presentation';
import type { NamedDataSlots } from '../../../widgets/src/shared/component-data';
import { encodeTableWorkbook } from '../../src/table/export/workbook';
import { createTableController } from '../../src/table/controller';
import { orchestrate } from '../../../runtime/src/orchestrator';
import type { PageSnapshotStream } from '../../../runtime/src';

function fixture(): { page: Page; table: TableComponent; data: NamedDataSlots } {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const table = parsed.page.sections[0].components[0];
  if (table.type !== 'table') {
    throw Error('table');
  }
  const source = parsed.page.dataSources.businesses;
  if (source.source.type !== 'inline') {
    throw Error('inline');
  }
  const data: NamedDataSlots = {
    main: { fields: source.fields, snapshot: { status: 'ready', rows: source.source.rows } },
  };
  return { page: parsed.page, table, data };
}
it('renders and exports enum labels while preserving unknown, missing and raw values', async (): Promise<void> => {
  const { table, data } = fixture();
  const before = structuredClone(data);
  const column = table.props.columns[1];
  if (column.kind === 'group') {
    throw Error('field');
  }
  const rows = projectTableRows(data, table.props);
  expect(
    rows.map((row): string =>
      alignedCellText(column.field, data, row, { enumValues: column.enumValues }),
    ),
  ).toEqual(['项目商务框架', '项目非框架', '9', '—']);
  const bytes = await encodeTableWorkbook(table, data, new AbortController().signal);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  expect(
    [2, 3, 4, 5].map((index): ExcelJS.CellValue => workbook.worksheets[0].getCell(index, 2).value),
  ).toEqual(['项目商务框架', '项目非框架', '9', null]);
  expect(data).toEqual(before);
  expect(
    tableEnumLabel(0, [
      { value: '0', label: '文本零' },
      { value: 0, label: '数字零' },
    ]),
  ).toBe('数字零');
  expect(tableEnumLabel(null, column.enumValues)).toBeUndefined();
});
it('does not preload enum candidates and filters with the raw code', async (): Promise<void> => {
  const { page, table } = fixture();
  const fetchData = vi.fn(async (): Promise<never> => {
    throw Error('inline must not fetch');
  });
  const stream = orchestrate(page, { fetchData });
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    controller.candidateBinding(table).oncandidatepreloadvisible(true);
    expect(controller.candidateBinding(table).columnCandidates['biz-type']).toBeUndefined();
    controller.header(table, 'biz-type', { mode: 'select', values: ['0'] });
    expect(controller.headers(table)['biz-type']).toEqual({ mode: 'select', values: ['0'] });
    expect(fetchData).not.toHaveBeenCalled();
  } finally {
    controller.dispose();
    stop();
  }
});
