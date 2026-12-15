import { expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { encodeTableWorkbook } from '../../src/table/export/workbook';
import type { TableComponent } from '@metriccanvas/page/internal';
import type { NamedDataSlots } from '../../../widgets/src/shared/component-data';
it('exports display units without changing numeric values, zero or missing cells', async (): Promise<void> => {
  const component: TableComponent = {
    id: 'table',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'sample' },
    props: {
      columns: [
        { field: { data: 'main', field: 'amount', format: 'compact-wan-1' }, unit: '万元' },
        { field: 'duration', unit: '天' },
      ],
    },
  };
  const data: NamedDataSlots = {
    main: {
      fields: {
        amount: { type: 'number', role: 'measure' },
        duration: { type: 'number', role: 'measure', defaultFormat: 'number-1' },
      },
      snapshot: {
        status: 'ready',
        rows: [
          { amount: 125000, duration: 12.5 },
          { amount: 0, duration: 0 },
          { amount: null, duration: null },
        ],
      },
    },
  };
  const before = structuredClone(data);
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('A1').value).toBe('amount（元）');
  expect(sheet.getCell('A2').value).toBe(125000);
  expect(sheet.getCell('A2').numFmt).toBe(
    '#,##0.##############################" 元";-#,##0.##############################" 元";0" 元"',
  );
  expect(sheet.getCell('B2').value).toBe(12.5);
  expect(sheet.getCell('B2').numFmt).toBe('#,##0.#" 天";-#,##0.#" 天";0" 天"');
  expect(sheet.getCell('B3').value).toBe(0);
  expect(sheet.getCell('B3').numFmt).toBe(sheet.getCell('B2').numFmt);
  expect(sheet.getCell('B4').value).toBeNull();
  expect(data).toEqual(before);
});

it('exports English workbook with zero residual CJK in sheet names, headers, numFmt, and anomaly sheet', async (): Promise<void> => {
  const component: TableComponent = {
    id: 'en-table',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'sample' },
    props: {
      rowNumber: {},
      columns: [
        { field: { data: 'main', field: 'revenue', format: 'usd-adaptive' }, title: 'Revenue' },
        {
          field: { data: 'main', field: 'customers', format: 'count-adaptive' },
          title: 'Customers',
          unit: '家',
        },
        { field: { data: 'main', field: 'users', format: 'number-0' }, title: 'Users', unit: '位' },
        {
          field: { data: 'main', field: 'duration', format: 'number-1' },
          title: 'Duration',
          unit: '天',
        },
        { field: { data: 'main', field: 'delta', format: 'points-1-signed' }, title: 'Change' },
      ],
    },
  };
  const data: NamedDataSlots = {
    main: {
      fields: {
        revenue: { type: 'money', currency: 'USD', role: 'measure' },
        customers: { type: 'number', role: 'measure', unit: '家' },
        users: { type: 'number', role: 'measure', unit: '位' },
        duration: { type: 'number', role: 'measure', unit: '天' },
        delta: { type: 'number', role: 'measure' },
      },
      snapshot: {
        status: 'ready',
        rows: [
          {
            revenue: 1_500_000,
            customers: 25_000,
            users: 42,
            duration: 3.5,
            delta: 1.2,
          },
        ],
        warnings: [
          {
            code: 'TABLE_RESULT_RECOVERED',
            sourceId: 'sample',
            message: '页面取数未完成',
            count: 1,
          },
        ],
      },
    },
  };
  const bytes = await encodeTableWorkbook(component, data, new AbortController().signal, 'en-US');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  expect(workbook.worksheets.map((ws): string => ws.name)).toEqual(['Table Data', 'Data Anomalies']);
  const mainSheet = workbook.worksheets[0]!;
  expect(mainSheet.getCell('A1').value).toBe('No.');
  expect(mainSheet.getCell('C1').value).toBe('Customers');
  expect(mainSheet.getCell('D1').value).toBe('Users');
  expect(mainSheet.getCell('E1').value).toBe('Duration (d)');
  expect(mainSheet.getCell('F2').numFmt).toContain('"p"');

  const anomalySheet = workbook.worksheets[1]!;
  expect(anomalySheet.getCell('A2').value).toBe('Table');
  expect(anomalySheet.getCell('C3').value).toBe('Data loading did not complete');

  for (const ws of workbook.worksheets) {
    expect(ws.name).not.toMatch(/[\u4e00-\u9fff]/);
    ws.eachRow((row): void => {
      row.eachCell((cell): void => {
        expect(String(cell.value ?? '')).not.toMatch(/[\u4e00-\u9fff]/);
        expect(String(cell.numFmt ?? '')).not.toMatch(/[\u4e00-\u9fff]/);
      });
    });
  }
});
