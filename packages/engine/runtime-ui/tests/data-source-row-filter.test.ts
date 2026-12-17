import { describe, expect, it } from 'vitest';
import {
  cloneValueSets,
  filterDataSourceRows,
  filterDataSourceSnapshot,
  freezeValueSets,
  initialFilterValues,
  type ValueSets,
} from '@metriccanvas/data-execution/runtime';
import {
  type FieldValue,
  parsePage,
  type DataSnapshot,
  type MapChartComponent,
  type Row,
  type TableComponent,
} from '@metriccanvas/page/internal';
import type { DimensionValuesSnapshot } from '../../runtime/src';
import { exportComponentData } from '../src/export/export-render-state';
import {
  dataSourceValueSetsPending,
  deriveRegionValueSets,
  mergeValueSets,
} from '../src/filters/value-sets';

const samplePageDoc = {
  schemaVersion: '6.151',
  id: 'row-filter-runtime-demo',
  layout: 'dashboard',
  meta: { title: '数据源命名集合行过滤运行时测试' },
  dataSources: {
    regions: {
      fields: {
        'org-key': { type: 'string', role: 'dimension' },
        discount: { type: 'number', role: 'measure', collapsible: true },
        rowKind: { type: 'string', role: 'dimension', nullable: true },
      },
      source: {
        type: 'inline',
        rows: [
          { 'org-key': '历史已撤并地区部', discount: 51.0 },
          { 'org-key': '欧洲地区部', discount: 38.5 },
          { 'org-key': '总部虚拟汇总区', discount: 26.8 },
          { 'org-key': '中国地区部', discount: 31.2 },
          { 'org-key': '拉美地区部', discount: 44.1 },
        ],
      },
      compute: [
        {
          op: 'grandTotal',
          measures: ['discount'],
          rowKind: { field: 'rowKind', value: 'total' },
          label: { field: 'org-key', value: '合计' },
        },
      ],
      rowFilter: [{ field: 'org-key', in: 'region-dept' }],
    },
    offices: {
      fields: {
        'org-key': { type: 'string', role: 'dimension' },
        discount: { type: 'number', role: 'measure' },
      },
      source: {
        type: 'inline',
        rows: [
          { 'org-key': '北京代表处', discount: 29.8 },
          { 'org-key': '已撤销代表处', discount: 40.0 },
          { 'org-key': '德国代表处', discount: 35.7 },
        ],
      },
      rowFilter: [{ field: 'org-key', in: 'rep-office' }],
    },
    'global-kpi': {
      fields: {
        discount: { type: 'number', role: 'measure' },
      },
      source: {
        type: 'inline',
        rows: [{ discount: 36.4 }],
      },
    },
  },
  sections: [
    {
      id: 'header',
      components: [
        {
          id: 'ioc-header',
          type: 'iocHeader',
          layout: { span: 12 },
          props: {
            identity: { title: '总览' },
            components: [{ id: 'region-ctrl', type: 'regionFilter' }],
          },
        },
      ],
    },
    {
      id: 'body',
      components: [
        {
          id: 'overview-map',
          type: 'mapChart',
          layout: { span: 8 },
          data: { main: 'regions' },
          props: {
            map: 'world',
            scatter: 'point',
            nameField: 'org-key',
            valueField: 'discount',
          },
        },
        {
          id: 'overview-table',
          type: 'table',
          layout: { span: 4 },
          data: { main: 'regions' },
          props: {
            rowKey: 'org-key',
            rowKindField: 'rowKind',
            columns: [{ field: 'org-key' }, { field: 'discount' }],
          },
        },
        {
          id: 'office-table',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'offices' },
          props: {
            rowKey: 'org-key',
            columns: [{ field: 'org-key' }, { field: 'discount' }],
          },
        },
      ],
    },
  ],
};

describe('dataSource.rowFilter runtime filtering, IOC bridge, fallback, and export', (): void => {
  it('derives enabled region-dept and rep-office valueSets from IOC candidates, excluding 全球 and disabled nodes', (): void => {
    const candidates: DimensionValuesSnapshot = {
      status: 'ready',
      candidates: [
        { level: 'geo', value: '全球', label: '全球' },
        { level: 'region-dept', value: '全球', label: '全球' },
        { level: 'region-dept', value: '中国地区部', label: '中国地区部' },
        { level: 'region-dept', value: '欧洲地区部', label: '欧洲地区部' },
        { level: 'region-dept', value: '禁用地区部', label: '禁用地区部', disabled: true },
        { level: 'office', value: '北京代表处', label: '北京代表处' },
        { level: 'office', value: '禁用代表处', label: '禁用代表处', disabled: true },
      ],
    };

    const derived = deriveRegionValueSets(candidates);
    expect(derived).toEqual({
      'region-dept': ['中国地区部', '欧洲地区部'],
      'rep-office': ['北京代表处'],
    });

    // Host-supplied valueSets always take precedence over derived IOC sets.
    const merged = mergeValueSets({ 'region-dept': ['拉美地区部'] }, candidates);
    expect(merged?.['region-dept']).toEqual(['拉美地区部']);
    expect(merged?.['rep-office']).toEqual(['北京代表处']);

    // Failed or empty candidates omit derived sets so runtime falls back to keeping source rows.
    expect(
      deriveRegionValueSets({
        status: 'error',
        error: { code: 'DQE_TIMEOUT', message: 'timeout' },
      }),
    ).toBeUndefined();
    expect(deriveRegionValueSets({ status: 'ready', candidates: [] })).toBeUndefined();
  });

  it('waits only while IOC candidates are loading/idle and falls back immediately on error', (): void => {
    const parsed = parsePage(samplePageDoc);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const regionSource = parsed.page.dataSources.regions;
    const kpiSource = parsed.page.dataSources['global-kpi'];

    expect(
      dataSourceValueSetsPending(parsed.page, kpiSource, undefined, { status: 'loading' }),
    ).toBe(false);
    expect(dataSourceValueSetsPending(parsed.page, regionSource, undefined, undefined)).toBe(true);
    expect(
      dataSourceValueSetsPending(parsed.page, regionSource, undefined, { status: 'loading' }),
    ).toBe(true);
    expect(
      dataSourceValueSetsPending(parsed.page, regionSource, undefined, {
        status: 'error',
        error: { code: 'DQE_TIMEOUT', message: 'fail' },
      }),
    ).toBe(false);
    expect(
      dataSourceValueSetsPending(parsed.page, regionSource, undefined, { status: 'unavailable' }),
    ).toBe(false);
    expect(
      dataSourceValueSetsPending(
        parsed.page,
        regionSource,
        { 'region-dept': ['中国地区部'] },
        { status: 'loading' },
      ),
    ).toBe(false);
  });

  it('filters rows by static arrays and predicate functions, preserves grandTotal rows, and falls back safely', (): void => {
    const parsed = parsePage(samplePageDoc);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const regionSource = parsed.page.dataSources.regions;
    const rows: Row[] = [
      { 'org-key': '历史已撤并地区部', discount: 51.0 },
      { 'org-key': '欧洲地区部', discount: 38.5 },
      { 'org-key': '中国地区部', discount: 31.2 },
      { 'org-key': '合计', discount: 120.7, rowKind: 'total' },
    ];

    // Array allow-list keeps matched rows + grandTotal summary row.
    expect(
      filterDataSourceRows(regionSource, rows, { 'region-dept': ['中国地区部', '欧洲地区部'] }).map(
        (r): FieldValue => r['org-key'],
      ),
    ).toEqual(['欧洲地区部', '中国地区部', '合计']);

    // Predicate function works and throwing predicate falls back safely.
    const fnSets: ValueSets = { 'region-dept': (v): boolean => String(v).startsWith('中国') };
    expect(filterDataSourceRows(regionSource, rows, fnSets).map((r): FieldValue => r['org-key'])).toEqual([
      '中国地区部',
      '合计',
    ]);
    const throwingSets: ValueSets = {
      'region-dept': (): never => {
        throw new Error('boom');
      },
    };
    expect(filterDataSourceRows(regionSource, rows, throwingSets).map((r): FieldValue => r['org-key'])).toEqual(
      ['历史已撤并地区部', '欧洲地区部', '中国地区部', '合计'],
    );

    // Missing valueSets (header failure fallback) keeps all source rows untouched.
    const rawSnapshot: DataSnapshot = { status: 'ready', rows, totalCount: rows.length };
    expect(filterDataSourceSnapshot(regionSource, rawSnapshot, undefined)).toBe(rawSnapshot);

    // Filtered snapshot updates totalCount and projects all-filtered to empty.
    const filteredSnap = filterDataSourceSnapshot(regionSource, rawSnapshot, {
      'region-dept': ['中国地区部'],
    });
    expect(filteredSnap).toMatchObject({ status: 'ready', totalCount: 2 });

    const officeSnap: DataSnapshot = {
      status: 'ready',
      rows: [{ 'org-key': '已撤销代表处', discount: 40 }],
      totalCount: 1,
    };
    expect(
      filterDataSourceSnapshot(parsed.page.dataSources.offices, officeSnap, {
        'rep-office': ['北京代表处'],
      }),
    ).toEqual({ status: 'empty', totalCount: 0 });
  });

  it('applies identical frozen valueSets to both mapChart and table in exportComponentData and falls back when absent', (): void => {
    const parsed = parsePage(samplePageDoc);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const mapComp = parsed.page.sections[1].components[0] as MapChartComponent;
    const tableComp = parsed.page.sections[1].components[1] as TableComponent;
    const rawRows = [
      { 'org-key': '历史已撤并地区部', discount: 51.0 },
      { 'org-key': '欧洲地区部', discount: 38.5 },
      { 'org-key': '总部虚拟汇总区', discount: 26.8 },
      { 'org-key': '中国地区部', discount: 31.2 },
    ];
    const snapshots = new Map<string, DataSnapshot>([
      ['regions', { status: 'ready', rows: rawRows, totalCount: rawRows.length }],
    ]);

    const dynamicSets: ValueSets = {
      'region-dept': (value): boolean => value === '中国地区部' || value === '欧洲地区部',
    };
    const frozenSets = freezeValueSets(cloneValueSets(dynamicSets) ?? null, snapshots);

    const exportState = {
      page: parsed.page,
      currentYear: 2026,
      filters: initialFilterValues(parsed.page.filters ?? []),
      snapshots,
      tables: {},
      headerFilters: {},
      summaries: {},
      valueSets: frozenSets,
    };

    const mapExport = exportComponentData(exportState, mapComp);
    const tableExport = exportComponentData(exportState, tableComp);
    expect(mapExport.main?.snapshot.rows.map((r): FieldValue => r['org-key'])).toEqual([
      '欧洲地区部',
      '中国地区部',
    ]);
    expect(tableExport.main?.snapshot.rows.map((r): FieldValue => r['org-key'])).toEqual([
      '欧洲地区部',
      '中国地区部',
    ]);

    // When valueSets is absent (e.g., header candidates failed), both map and table export all original rows.
    const fallbackState = { ...exportState, valueSets: undefined };
    expect(
      exportComponentData(fallbackState, mapComp).main?.snapshot.rows.map((r): FieldValue => r['org-key']),
    ).toEqual(['历史已撤并地区部', '欧洲地区部', '总部虚拟汇总区', '中国地区部']);
    expect(
      exportComponentData(fallbackState, tableComp).main?.snapshot.rows.map((r): FieldValue => r['org-key']),
    ).toEqual(['历史已撤并地区部', '欧洲地区部', '总部虚拟汇总区', '中国地区部']);
  });
});
