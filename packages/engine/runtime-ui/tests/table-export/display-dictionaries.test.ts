import { describe, expect, it } from 'vitest';
import type { MapChartProps, Page, TableColumn, TableComponent } from '@metriccanvas/page/internal';
import { exportComponentData } from '../../src/export/export-render-state';
import { deliverTableExport, type McExportRequest } from '../../src/table/export/host';
import { tableWorkbookCell } from '../../src/table/export/workbook-cell';
import { mapOption } from '../../../widgets/src/components/map-chart/options';
import { mapRows } from '../../../widgets/src/components/map-chart/geography';
import {
  alignedCellText,
  cloneDisplayDictionaries,
  freezeDisplayDictionaries,
  lookupDisplayDictionary,
  projectTableRows,
  type DisplayDictionaries,
} from '../../../widgets/src/internal';

describe('通用展示字典（displayDictionaries + { type: "dictionary", id }）', (): void => {
  const dictionaries: DisplayDictionaries = {
    'region-dept-short': (value): string => {
      const raw = String(value);
      return raw === '中国地区部' ? '中国区' : raw.replace(/地区部$/, '');
    },
    'rep-office-short': (value): string => String(value).replace(/代表处$/, ''),
    'status-code': { 0: '草稿', 1: '生效', 2: '   ' },
    throwing: (): never => {
      throw new Error('boom');
    },
  };

  const page = {
    schemaVersion: '6.145',
    id: 'dict-runtime-test',
    layout: 'dashboard',
    meta: { title: '字典运行时测试' },
    dataSources: {
      offices: {
        fields: {
          'org-key': {
            type: 'string',
            role: 'dimension',
            defaultFormat: { type: 'dictionary', id: 'rep-office-short' },
          },
          'region-key': {
            type: 'string',
            role: 'dimension',
            defaultFormat: { type: 'dictionary', id: 'region-dept-short' },
          },
          'raw-region': {
            type: 'string',
            role: 'dimension',
          },
          status: {
            type: 'number',
            role: 'dimension',
            defaultFormat: { type: 'dictionary', id: 'status-code' },
          },
          discount: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
        },
        source: { type: 'inline', rows: [] },
      },
    },
    sections: [],
  } as unknown as Page;

  const tableComponent: TableComponent = {
    id: 'office-table',
    type: 'table',
    layout: { span: 6 },
    data: { main: 'offices' },
    props: {
      rowKey: 'org-key',
      columns: [
        { title: '区域', field: { data: 'main', field: 'org-key' } },
        { title: '地区部', field: { data: 'main', field: 'region-key' } },
        { title: '原名对照', field: { data: 'main', field: 'org-key', format: 'text' } },
        { title: '未声明列', field: { data: 'main', field: 'raw-region' } },
        { title: '状态', field: { data: 'main', field: 'status' } },
      ],
    },
  };

  it('preserves a dictionary ID matching an inherited property during capture', (): void => {
    const labels = { current: '本期' };
    const source = { ['__proto__']: labels };
    const copy = cloneDisplayDictionaries(source);
    labels.current = '上期';
    expect(lookupDisplayDictionary(copy ?? null, '__proto__', 'current')).toBe('本期');
    expect(lookupDisplayDictionary(copy ?? null, 'constructor', 'current')).toBeUndefined();
  });

  it('preserves both static and evaluated keys when freezing export labels', (): void => {
    const source = { ['__proto__']: { current: '本期' }, dynamic: (): string => '已确认' };
    const snapshots = new Map([
      ['offices', { status: 'ready' as const, rows: [{ id: '__proto__' }] }],
    ]);
    const frozen = structuredClone(freezeDisplayDictionaries(source, snapshots));
    expect(lookupDisplayDictionary(frozen ?? null, '__proto__', 'current')).toBe('本期');
    expect(lookupDisplayDictionary(frozen ?? null, 'dynamic', '__proto__')).toBe('已确认');
  });

  it('keeps every declared slot when preparing the export', (): void => {
    const data = exportComponentData(
      {
        page,
        currentYear: 2026,
        filters: new Map(),
        snapshots: new Map([['offices', { status: 'ready', rows: [{ status: 1 }] }]]),
        tables: {},
        headerFilters: {},
        summaries: {},
      },
      { ...tableComponent, data: { main: 'offices', ['__proto__']: 'offices' } },
    );
    expect(Object.hasOwn(data, '__proto__')).toBe(true);
    const slot = Object.entries(data).find(([name]): boolean => name === '__proto__')?.[1];
    expect(slot?.snapshot).toEqual({ status: 'ready', rows: [{ status: 1 }] });
  });

  it('支持纯函数与静态字典，异常、空白和未注册 ID 均安全回退 undefined', (): void => {
    expect(lookupDisplayDictionary(dictionaries, 'region-dept-short', '中国地区部')).toBe('中国区');
    expect(lookupDisplayDictionary(dictionaries, 'region-dept-short', '欧洲地区部')).toBe('欧洲');
    expect(lookupDisplayDictionary(dictionaries, 'rep-office-short', '德国代表处')).toBe('德国');
    expect(lookupDisplayDictionary(dictionaries, 'rep-office-short', '代表处')).toBeUndefined();
    expect(lookupDisplayDictionary(dictionaries, 'status-code', 1)).toBe('生效');
    expect(lookupDisplayDictionary(dictionaries, 'status-code', 2)).toBeUndefined();
    expect(lookupDisplayDictionary(dictionaries, 'throwing', '德国代表处')).toBeUndefined();
    expect(lookupDisplayDictionary(dictionaries, 'unknown', '德国代表处')).toBeUndefined();
  });

  function officeRows(): Array<{
    'org-key': string;
    'region-key': string;
    'raw-region': string;
    status: number;
    discount: number;
  }> {
    return [
      {
        'org-key': '德国代表处',
        'region-key': '欧洲地区部',
        'raw-region': '欧洲地区部',
        status: 1,
        discount: 35.7,
      },
      {
        'org-key': '深圳办事处',
        'region-key': '中国地区部',
        'raw-region': '中国地区部',
        status: 2,
        discount: 32.6,
      },
      {
        'org-key': '代表处',
        'region-key': '拉美地区部',
        'raw-region': '拉美地区部',
        status: 9,
        discount: 45.2,
      },
    ];
  }

  it('表格屏幕、Workbook 导出和宿主 Excel 导出同步消费 dictionary 格式，未声明列与显式 text 保持原文，enumValues 优先', async (): Promise<void> => {
    const rows = officeRows();
    const snapshots = new Map([['offices', { status: 'ready' as const, rows }]]);
    const frozen = freezeDisplayDictionaries(dictionaries, snapshots);
    // 冻结后的产物可安全 structuredClone（不含函数）
    expect((): typeof frozen => structuredClone(frozen)).not.toThrow();

    const data = exportComponentData(
      {
        page,
        displayDictionaries: frozen,
        currentYear: 2026,
        filters: new Map(),
        snapshots,
        tables: {},
        headerFilters: {},
        summaries: {},
      },
      tableComponent,
    );
    const aligned = projectTableRows(data, tableComponent.props);
    const [orgCol, regionCol, optOutCol, undeclaredCol, statusCol] = tableComponent.props
      .columns as TableColumn[];

    expect(aligned.map((row): string => alignedCellText(orgCol.field, data, row))).toEqual([
      '德国',
      '深圳办事处',
      '代表处',
    ]);
    expect(aligned.map((row): string => alignedCellText(regionCol.field, data, row))).toEqual([
      '欧洲',
      '中国区',
      '拉美',
    ]);
    // 局部 format: "text" 覆盖 defaultFormat，恢复原文
    expect(aligned.map((row): string => alignedCellText(optOutCol.field, data, row))).toEqual([
      '德国代表处',
      '深圳办事处',
      '代表处',
    ]);
    // 未声明 dictionary 格式的列完全不受影响
    expect(aligned.map((row): string => alignedCellText(undeclaredCol.field, data, row))).toEqual([
      '欧洲地区部',
      '中国地区部',
      '拉美地区部',
    ]);
    // 静态字典支持数字值；空白与未命中回退原值
    expect(aligned.map((row): string => alignedCellText(statusCol.field, data, row))).toEqual([
      '生效',
      '2',
      '9',
    ]);

    // 显式 enumValues 优先于 dictionary 格式
    const withEnum: TableColumn = {
      ...orgCol,
      enumValues: [{ value: '德国代表处', label: 'DE' }],
    };
    expect(
      alignedCellText(withEnum.field, data, aligned[0], { enumValues: withEnum.enumValues }),
    ).toBe('DE');
    expect(tableWorkbookCell(withEnum, aligned[0], data, null)).toEqual({
      value: 'DE',
      type: String,
    });

    // Workbook 单元格导出与屏幕一致
    expect(
      aligned.map(
        (row): ReturnType<typeof tableWorkbookCell> => tableWorkbookCell(orgCol, row, data, null),
      ),
    ).toEqual([
      { value: '德国', type: String },
      { value: '深圳办事处', type: String },
      { value: '代表处', type: String },
    ]);

    // 宿主 Excel 导出与屏幕一致
    let captured: McExportRequest | undefined;
    await deliverTableExport(tableComponent, data, {
      signal: new AbortController().signal,
      pageId: page.id,
      handler: async (request): Promise<{ status: 'submitted'; taskId: string }> => {
        captured = request;
        return { status: 'submitted', taskId: 'ok' };
      },
    });
    expect(captured?.sheets[0].rows).toEqual([
      ['德国', '欧洲', '德国代表处', '欧洲地区部', '生效'],
      ['深圳办事处', '中国区', '深圳办事处', '中国地区部', '2'],
      ['代表处', '拉美', '代表处', '拉美地区部', '9'],
    ]);
  });

  it('地图 nameField 声明 dictionary 格式时优先于旧 regionMap.displayNames，且保留原始散点身份', (): void => {
    const rows = [{ 'org-key': '德国代表处', 'region-key': '欧洲地区部', discount: 35.7 }];
    const mapProps: MapChartProps = {
      map: 'world',
      nameField: {
        data: 'main',
        field: 'org-key',
        format: { type: 'dictionary', id: 'rep-office-short' },
      },
      valueField: { data: 'main', field: 'discount', format: 'percent-1' },
      scatter: 'point',
      pointLabel: 'nameAndValue',
      hierarchyFilter: 'region',
      parentField: 'region-key',
      codeField: 'org-key',
      nameMap: { 德国代表处: 'Germany' },
    };
    const data = {
      main: {
        fields: {
          'org-key': { type: 'string' as const, role: 'dimension' as const },
          'region-key': { type: 'string' as const, role: 'dimension' as const },
          discount: { type: 'number' as const, role: 'measure' as const },
        },
        snapshot: { status: 'ready' as const, rows },
        displayDictionaries: dictionaries,
      },
    };
    const legacyGeo = mapRows(rows, 'org-key', mapProps, {
      displayNames: { office: { 德国代表处: '旧德国别名' } },
    });
    const option = mapOption(data, mapProps, new Map([['Germany', [10.45, 51.16]]]), {
      compact: false,
      geography: legacyGeo,
    });
    const series = option.series as Array<{
      data?: Array<{ name: string }>;
      label?: { formatter?: (params: unknown) => string };
    }>;
    const scatter = series[1];
    // 散点原始身份保持全称
    expect(scatter.data?.[0]?.name).toBe('德国代表处');
    // 页面 dictionary 格式优先于旧 regionMap.displayNames
    expect(scatter.label?.formatter?.({ name: '德国代表处' })).toBe('德国 {metric|35.7%}');
    const tooltipFormatter = (option.tooltip as { formatter?: (params: unknown) => string })
      .formatter;
    expect(tooltipFormatter?.({ seriesType: 'scatter', name: '德国代表处' })).toContain('德国');
    expect(tooltipFormatter?.({ seriesType: 'scatter', name: '德国代表处' })).not.toContain(
      '旧德国别名',
    );
  });
});
