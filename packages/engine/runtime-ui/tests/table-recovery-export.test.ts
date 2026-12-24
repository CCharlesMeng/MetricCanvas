import { expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { parsePage } from '@metriccanvas/page';
import type { Component, TableComponent } from '@metriccanvas/page/internal';
import fixture from '../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { createTableRecoveryPreview } from '../../../../apps/playground/fixtures/table-recovery';
import { initialFilterValues } from '@metriccanvas/data-execution/runtime';
import { prepareTableExport } from '../src/table/export/prepare';
import { encodeTableWorkbook } from '../src/table/export/workbook';
import { createDataInspector, orchestrate } from '../../runtime/src';
import { requiredFixture } from '../../runtime/tests/required-fixture';

for (const source of ['opinions', 'recov-rejection-overview']) {
  it(`exports usable ${source} rows with a persistent warning worksheet`, async (): Promise<void> => {
    const parsed = parsePage(fixture);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    const dataMain = source === 'opinions' ? 'recov-opinions' : source;
    const component = page.sections
      .flatMap((section): Component[] => section.components)
      .find(
        (item): boolean => item.type === 'table' && item.data.main === dataMain,
      ) as TableComponent;
    const data = await prepareTableExport({
      page,
      component,
      queries: new Map(),
      controller: new AbortController(),
      gateway: createTableRecoveryPreview().dataGateway,
      state: {
        currentYear: 2026,
        filters: initialFilterValues(page.filters ?? []),
        tables: {},
        headerFilters: {},
      },
    });
    expect(data.main?.snapshot.rows).toHaveLength(source === 'opinions' ? 6 : 8);
    const workbook = new ExcelJS.Workbook();
    const bytes = await encodeTableWorkbook(component, data, new AbortController().signal);
    await workbook.xlsx.load(bytes.buffer);
    expect(workbook.worksheets.map((sheet): string => sheet.name)).toEqual([
      '表格数据',
      '数据异常说明',
    ]);
    const warnings = requiredFixture(workbook.getWorksheet('数据异常说明'), '数据异常说明');
    expect(warnings.getCell('A1').text).toContain('可能存在缺项');
    expect(warnings.rowCount).toBeGreaterThan(2);
    expect(
      JSON.stringify(
        requiredFixture(workbook.getWorksheet('表格数据'), '表格数据').getSheetValues(),
      ),
    ).toContain('—');
  });
}

it('keeps recovered table warnings separate from direct issues and complete exports', async (): Promise<void> => {
  const parsed = parsePage(fixture);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const component = parsed.page.sections.flatMap((section): Component[] => section.components)
    .find((item): item is TableComponent => item.type === 'table' && item.data.main === 'recov-opinions');
  if (!component) {
    throw Error('Expected the recovery table');
  }
  const page = { ...parsed.page, sections: [{ id: 'only', components: [component] }] };
  const gateway = createTableRecoveryPreview().dataGateway;
  const dataInspector = createDataInspector();
  const stream = orchestrate(page, gateway, undefined, undefined, undefined, { dataInspector });
  const stop = stream.subscribe((): void => {});
  try {
    const readSource = () => dataInspector.read()?.sources.find((source): boolean => source.id === component.data.main);
    await vi.waitFor((): void => expect(readSource()?.status).toBe('ready'));
    const screen = readSource();
    expect(screen?.warnings).toContain('TABLE_RESULT_RECOVERED');
    expect(dataInspector.currentIssues()).toEqual([]);
    const data = await prepareTableExport({
      page, component, gateway, queries: stream.captureQueries(), program: stream.getSourceProgram(),
      controller: new AbortController(),
      state: { currentYear: 2026, filters: initialFilterValues(page.filters ?? []), tables: {}, headerFilters: {} },
    });
    expect(data.main?.snapshot.rows).toHaveLength(6);
    expect(dataInspector.read()?.history.some((item): boolean => item.purpose === 'export')).toBe(true);
    expect(readSource()).toEqual(screen);
    expect(dataInspector.currentIssues()).toEqual([]);
  } finally {
    stop();
  }
});
