import { describe, expect, it } from 'vitest';
import type { FieldValue, PieChartProps } from '@metriccanvas/page/internal';
import type { PieSeriesOption } from 'echarts';
import type { MainDataSlots } from '../../src/shared/component-data';
import {
  pieRows,
  pieLegendData,
  pieCategoryDomain,
} from '../../src/components/pie-chart/presentation';
import { pieOption, pieTableLegendGeometry } from '../../src/components/pie-chart/options';
import { categoryBreakdownView } from '../../src/components/category-breakdown/rows';
import type { ValueColor } from '../../src/shared/formatting/value-color';

const data: MainDataSlots = {
  main: {
    fields: {
      band: { type: 'string', role: 'dimension' },
      count: { type: 'number', role: 'measure' },
      share: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
    },
    snapshot: {
      status: 'ready',
      rows: [
        { band: '低', count: 2, share: 15 },
        { band: '中', count: 6, share: 75 },
        { band: '高', count: 2, share: 10 },
        { band: '缺失', count: null, share: null },
        { band: '零', count: 0, share: 0 },
      ],
    },
  },
};
const props: PieChartProps = {
  categoryField: 'band',
  valueField: 'count',
  legend: {
    type: 'table',
    columns: [
      { label: '数量', field: 'count' },
      { label: '占比', value: 'percentage' },
    ],
  },
};
const palette = ['#111', '#222', '#333', '#444', '#555'];

function table(config = props, input = data): ReturnType<typeof categoryBreakdownView> {
  const projection = pieLegendData(input, config);
  return categoryBreakdownView(
    projection.data,
    projection.props,
    palette,
    pieCategoryDomain(input, config),
    projection.columnPresentation,
  );
}

describe('pie table legend', (): void => {
  it('shares constant-value resolution with sectors, percentages and stable row identities', (): void => {
    const config: PieChartProps = {
      categoryField: 'band',
      value: 3,
      sort: 'desc',
      legend: { type: 'table', columns: [{ label: '占比', value: 'percentage' }] },
    };
    expect(pieRows(data, config)).toEqual(data.main.snapshot.rows);
    expect(table(config).rows.map((row): string[] => row.values)).toEqual(Array(5).fill(['20%']));
    expect(pieOption(data, config).series).toMatchObject([{ data: Array(5).fill({ value: 3 }) }]);
    expect(pieRows(data, config)[0]).toBe(data.main.snapshot.rows[0]);
  });

  it('preserves empty and error source behavior for constant-value legends', (): void => {
    const config: PieChartProps = {
      categoryField: 'band',
      value: 3,
      legend: { type: 'table', columns: [{ label: '占比', value: 'percentage' }] },
    };
    const empty = structuredClone(data);
    empty.main.snapshot.rows = [];
    expect(table(config, empty).rows).toEqual([]);
    const error = structuredClone(data);
    error.main.sourceStatus = 'error';
    expect(table(config, error).rows).toEqual([]);
    expect(pieRows(error, config)).toEqual([]);
  });

  it('appends optional units after formatting without changing numeric sectors or input rows', (): void => {
    const config: PieChartProps = {
      ...props,
      legend: {
        type: 'table',
        columns: [
          {
            label: '客户数量',
            field: { data: 'main', field: 'count', format: 'number-1' },
            unit: '家',
            align: 'center',
          },
          { label: '占比', value: 'percentage', align: 'left' },
        ],
      },
    };
    const original = structuredClone(data);
    expect(table(config).rows[0].values).toEqual(['2 家', '20%']);
    expect(table(config).rows[3].values).toEqual(['0 家', '0%']);
    expect(pieRows(data, config)[0].count).toBe(2);
    expect(data).toEqual(original);
    expect(pieLegendData(data, config).columnPresentation).toEqual([
      { unit: '家', align: 'center' },
      { unit: undefined, align: 'left' },
    ]);
  });

  it('keeps missing values free of unit suffixes and leaves omitted options unchanged', (): void => {
    const input = structuredClone(data);
    input.main.snapshot.rows[0].share = null;
    const config: PieChartProps = {
      ...props,
      legend: {
        type: 'table',
        columns: [
          {
            label: '缺失字段',
            field: { data: 'main', field: 'share', missingText: '暂无' },
            unit: '家',
          },
          { label: '数量', field: 'count' },
        ],
      },
    };
    expect(table(config, input).rows[0].values).toEqual(['暂无', '2']);
    expect(table().rows[0].values).toEqual(['2', '20%']);
    expect(pieLegendData(data, props).columnPresentation).toEqual([
      { unit: undefined, align: undefined },
      { unit: undefined, align: undefined },
    ]);
  });

  it('avoids duplicating preset or field-derived units and ignores non-numeric strings', (): void => {
    const input: MainDataSlots = {
      main: {
        fields: {
          band: { type: 'string', role: 'dimension' },
          amount: { type: 'number', role: 'measure', defaultFormat: 'compact-wan-1' },
          revenue: { type: 'number', role: 'measure', defaultFormat: 'usd-adaptive' },
          times: { type: 'number', role: 'measure', unit: '次', defaultFormat: 'count-adaptive' },
          share: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
          note: { type: 'string', role: 'measure' },
        },
        snapshot: {
          status: 'ready',
          rows: [{ band: '低', amount: 125000, revenue: 12, times: 15, share: 25, note: '100 家' }],
        },
      },
    };
    const config: PieChartProps = {
      categoryField: 'band',
      valueField: 'amount',
      legend: {
        type: 'table',
        columns: [
          { label: '金额', field: 'amount', unit: '万元' },
          { label: '收入', field: 'revenue', unit: '美元' },
          { label: '次数', field: 'times', unit: '次' },
          { label: '占比', field: 'share', unit: '%' },
          { label: '备注', field: 'note', unit: '家' },
        ],
      },
    };
    expect(table(config, input).rows[0].values).toEqual([
      '12.5 万元',
      '12美元',
      '15次',
      '25%',
      '100 家',
    ]);
  });

  it('keeps source order by default and stable ties in explicit value sorting, without mutating source', (): void => {
    const original = structuredClone(data);
    expect(pieRows(data, props).map((row): FieldValue => row.band)).toEqual(['低', '中', '高', '零']);
    expect(pieRows(data, { ...props, sort: 'desc' }).map((row): FieldValue => row.band)).toEqual([
      '中',
      '低',
      '高',
      '零',
    ]);
    expect(pieRows(data, { ...props, sort: 'asc' }).map((row): FieldValue => row.band)).toEqual([
      '零',
      '低',
      '高',
      '中',
    ]);
    expect(data).toEqual(original);
  });

  it('fixes configured category order and colors across value and input-order changes', (): void => {
    const config: PieChartProps = { ...props, categoryOrder: ['低', '中', '高', '缺失', '零'] };
    const changed = structuredClone(data);
    changed.main.snapshot.rows.reverse();
    changed.main.snapshot.rows[2].count = 100;
    expect(
      table(config, changed).rows.map(
        (row): Array<string | undefined> => [row.category, row.swatch],
      ),
    ).toEqual(
      table(config).rows.map((row): Array<string | undefined> => [row.category, row.swatch]),
    );
  });

  it('keeps source row identities for sorted sector clicks, with zero rows and no missing-number rows', (): void => {
    const rows = pieRows(data, { ...props, sort: 'desc' });
    expect(rows[0]).toBe(data.main.snapshot.rows[1]);
    expect(rows[3]).toBe(data.main.snapshot.rows[4]);
    expect(table({ ...props, sort: 'desc' }).rows.map((row): string => row.category)).toEqual(
      rows.map((row): FieldValue => row.band),
    );
  });

  it('distinguishes returned percentage fields from calculated percentages and retains column order', (): void => {
    expect(table().rows[0].values).toEqual(['2', '20%']);
    const bound: PieChartProps = {
      ...props,
      legend: {
        type: 'table',
        columns: [
          { label: '返回占比', field: 'share' },
          { label: '数量', field: 'count' },
        ],
      },
    };
    expect(table(bound).columns).toEqual(['返回占比', '数量']);
    expect(table(bound).rows[0].values).toEqual(['15%', '2']);
    expect(table().categoryLabel).toBeUndefined();
  });

  it('leaves a zero-total percentage missing and retains distinct rows with duplicate display labels', (): void => {
    const zero = structuredClone(data);
    zero.main.snapshot.rows = [
      { band: '重复', count: 0 },
      { band: '重复', count: 0 },
    ];
    const view = table(props, zero);
    expect(view.rows).toHaveLength(2);
    expect(view.rows[0].values[1]).toBe('—');
  });

  it('uses shared numeric colors and leaves sector data and category swatches intact', (): void => {
    const input = structuredClone(data);
    input.main.fields.share = { type: 'number', role: 'measure', defaultFormat: 'points-1-signed' };
    input.main.snapshot.rows[0].share = 0.04;
    input.main.snapshot.rows[1].share = -2.5;
    input.main.snapshot.rows[2].share = null;
    const baseline: PieChartProps = {
      ...props,
      legend: {
        type: 'table',
        columns: [
          { label: '变化', field: 'share', align: 'left' },
          { label: '数量', field: 'count', unit: '家' },
          { label: '占比', value: 'percentage' },
        ],
      },
    };
    const colored: PieChartProps = {
      ...props,
      legend: {
        type: 'table',
        columns: [
          {
            label: '变化',
            field: 'share',
            align: 'left',
            colorRule: { mode: 'sign', positive: 'green', negative: 'red' },
          },
          {
            label: '数量',
            field: 'count',
            unit: '家',
            colorRule: { mode: 'fixed', color: 'green' },
          },
          { label: '占比', value: 'percentage' },
        ],
      },
    };
    const view = table(colored, input);
    expect(view.rows.map((row): ValueColor[] | undefined => row.valueColors)).toEqual([
      [undefined, 'green', undefined],
      ['red', 'green', undefined],
      [undefined, 'green', undefined],
      [undefined, 'green', undefined],
    ]);
    expect(
      view.rows.map(
        ({ valueColors, ...row }): { category: string; swatch?: string; values: string[] } => row,
      ),
    ).toEqual(table(baseline, input).rows);
    const [coloredSeries] = pieOption(input, colored, palette).series as PieSeriesOption[];
    const [baselineSeries] = pieOption(input, baseline, palette).series as PieSeriesOption[];
    expect(coloredSeries.data).toEqual(baselineSeries.data);
  });

  it('hides outer labels only by default for table legends and keeps existing charts unchanged', (): void => {
    expect(pieOption(data, props).series).toMatchObject([{ label: { show: false } }]);
    expect(pieOption(data, { ...props, labelLine: true }).series).toMatchObject([
      { label: { show: true } },
    ]);
    expect(pieOption(data, { categoryField: 'band', valueField: 'count' }).series).toMatchObject([
      { label: { show: true } },
    ]);
  });

  it('centers both orientations while preserving the ring thickness and legend gap', (): void => {
    const config: PieChartProps = { ...props, ring: '46%' };
    const plot = { width: 400, height: 300 };
    const right = pieTableLegendGeometry(config.ring, { ...plot, legendEdge: 'right' });
    const left = pieTableLegendGeometry(config.ring, { ...plot, legendEdge: 'left' });
    expect(right).toEqual({ series: { radius: [52, 64], center: [196, 150] }, legendOffset: -132 });
    expect(left).toEqual({ series: { radius: [52, 64], center: [204, 150] }, legendOffset: 132 });
    expect(pieOption(data, config, undefined, right.series).series).toMatchObject([right.series]);
    expect(pieOption(data, config).series).toMatchObject([{ radius: ['46%', '72%'] }]);
    expect(
      pieTableLegendGeometry(undefined, { ...plot, legendEdge: 'right' }).series,
    ).toMatchObject({ radius: 108 });
  });

  it('moves no legend on the stacked row and keeps the radius limit', (): void => {
    const plot = { width: 400, height: 300, legendEdge: 'bottom' } as const;
    expect(pieTableLegendGeometry('46%', plot)).toEqual({
      series: { radius: [52, 64], center: [200, 228] },
      legendOffset: 0,
    });
    expect(pieTableLegendGeometry('70%', plot).series.radius).toEqual([61, 64]);
    expect(pieTableLegendGeometry('99%', plot).series).toEqual({
      radius: [23.5, 64],
      center: [200, 228],
    });

    const wideRing = pieTableLegendGeometry('96%', {
      width: 250,
      height: 300,
      legendEdge: 'right',
    });
    expect(wideRing.series.radius).toEqual([34, 64]);
    expect(wideRing.series.center).toEqual([121, 150]);
    expect(wideRing.legendOffset).toBe(-57);
    expect(
      pieTableLegendGeometry('58%', { width: 100, height: 200, legendEdge: 'bottom' }).series
        .radius,
    ).toEqual([43, 50]);
  });
});
