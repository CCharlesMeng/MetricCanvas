import { describe, expect, it } from 'vitest';
import { dualOrSingleAxis } from '../../src/shared/charts/chart-option';
import { lineOption } from '../../src/components/line-chart/options';
import { barOption } from '../../src/components/bar-chart/options';
import type { MainDataSlots } from '../../src/shared/component-data';

const data: MainDataSlots = {
  main: {
    snapshot: { status: 'ready', rows: [{ month: '2026-01', tokens: 11358989639011.566 }] },
    fields: {
      month: { type: 'string', role: 'dimension' },
      tokens: { type: 'number', role: 'measure', defaultFormat: 'compact-yi-1' },
    },
  },
};

describe('numeric axis display formats', (): void => {
  it('line and horizontal bar axes use the field format without scaling series data', (): void => {
    const series = [{ field: 'tokens' }];
    const line = lineOption(data, { xField: 'month', series });
    const bar = barOption(data, { categoryField: 'month', horizontal: true, series });
    for (const axis of [line.yAxis, bar.xAxis]) {
      expect(axis).toMatchObject({ axisLabel: { formatter: expect.any(Function) } });
      const formatter = (axis as { axisLabel: { formatter: (value: number) => string } }).axisLabel
        .formatter;
      expect(axis).toMatchObject({ name: '亿' });
      expect(formatter(11358989639011.566)).toBe('113,589.9');
    }
    expect(line.series).toMatchObject([{ data: [11358989639011.566] }]);
    expect(bar.series).toMatchObject([{ data: [11358989639011.566] }]);
  });

  it('mixed formats on a shared axis use basic two-decimal ticks; separate axes retain their own units', (): void => {
    const mixed = dualOrSingleAxis(false, 2, false, ['compact-yi-1', 'percent-2']);
    expect(mixed).toMatchObject({ type: 'value', axisLabel: { formatter: expect.any(Function) } });
    expect(
      (mixed as { axisLabel: { formatter: (value: number) => string } }).axisLabel.formatter(
        12345.6789,
      ),
    ).toBe('12,345.68');
    const axes = dualOrSingleAxis(true, 2, false, ['compact-yi-1', 'percent-2']);
    expect(axes).toMatchObject([
      { axisLabel: { formatter: expect.any(Function) } },
      { axisLabel: { formatter: expect.any(Function) } },
    ]);
    expect(dualOrSingleAxis(false, 1, true, ['compact-yi-1'])).toMatchObject({
      axisLabel: { show: false },
    });
  });
});

it('windows large category sets without discarding series or category rows', (): void => {
  const rows = Array.from({ length: 714 }, (_, i): { month: string; tokens: number } => ({
    month: `category-${i}`,
    tokens: i + 1,
  }));
  const full = { main: { ...data.main, snapshot: { status: 'ready' as const, rows } } };
  for (const horizontal of [false, true]) {
    const option = barOption(full, {
      categoryField: 'month',
      series: [{ field: 'tokens' }],
      horizontal,
    });
    expect(option.dataZoom).toMatchObject([
      {
        type: 'slider',
        [horizontal ? 'yAxisIndex' : 'xAxisIndex']: 0,
        filterMode: 'none',
        endValue: 19,
      },
      { type: 'inside' },
    ]);
    expect(option.series).toMatchObject([{ data: rows.map((r): number => r.tokens) }]);
    expect(horizontal ? option.yAxis : option.xAxis).toMatchObject({
      data: rows.map((r): string => r.month),
    });
  }
  const line = lineOption(full, { xField: 'month', series: [{ field: 'tokens' }] });
  expect(line.dataZoom).toMatchObject([{ xAxisIndex: 0, filterMode: 'none' }, { type: 'inside' }]);
  expect(line.series).toMatchObject([{ data: rows.map((r): number => r.tokens) }]);
});

it('puts the fixed unit above the axis while preserving units in labels and tooltips', (): void => {
  const fixed: MainDataSlots = {
    main: {
      fields: {
        month: { type: 'string', role: 'dimension' },
        tokens: { type: 'number', role: 'measure', unit: '元', defaultFormat: 'compact-wan-1' },
      },
      snapshot: {
        status: 'ready',
        rows: [
          { month: 'a', tokens: 5000 },
          { month: 'b', tokens: 125000000 },
        ],
      },
    },
  };
  for (const horizontal of [true, false]) {
    for (const variant of [undefined, 'reportForecast'] as const) {
      const option = barOption(fixed, {
        categoryField: 'month',
        series: [{ field: 'tokens' }],
        horizontal,
        variant,
        showSegmentLabels: true,
      });
      const axis = (horizontal ? option.xAxis : option.yAxis) as {
        axisLabel: { formatter: (v: number) => string };
      };
      const series = (
        option.series as Array<{
          label: { formatter: (p: { value: number }) => string };
          tooltip: { valueFormatter: (v: number) => string };
        }>
      )[0];
      for (const [value, expected] of [
        [5000, '0.5万'],
        [125000000, '12,500万'],
      ] as const) {
        expect(axis).toMatchObject({ name: '万元' });
        expect(axis.axisLabel.formatter(value)).toBe(expected.replace('万', ''));
        expect(series.label.formatter({ value })).toBe(expected);
        expect(series.tooltip.valueFormatter(value)).toBe(expected);
      }
    }
  }
});

it('explicit mixed series use each axis group format, including reordered primary series', (): void => {
  const mixed: MainDataSlots = {
    main: {
      fields: {
        ...data.main.fields,
        amount: { type: 'number', role: 'measure', unit: '元', defaultFormat: 'compact-wan-1' },
        rate: { type: 'number', role: 'measure', unit: '%', defaultFormat: 'percent-2' },
      },
      snapshot: { status: 'ready', rows: [{ month: 'a', amount: 125000000, rate: 12 }] },
    },
  };
  const option = barOption(mixed, {
    categoryField: 'month',
    dualAxis: true,
    series: [
      { field: 'rate', kind: 'line', axis: 'secondary' },
      { field: 'amount', kind: 'bar', axis: 'primary' },
    ],
  });
  const axes = option.yAxis as Array<{ axisLabel: { formatter: (v: number) => string } }>;
  expect(axes[0]).toMatchObject({ name: '万元' });
  expect(axes[1]).toMatchObject({ name: undefined });
  expect(axes[0]?.axisLabel?.formatter(125000000)).toBe('12,500');
  expect(axes[1]?.axisLabel?.formatter(12)).toBe('12%');
  expect(option.series).toMatchObject([
    { yAxisIndex: 1, data: [12] },
    { yAxisIndex: 0, data: [125000000] },
  ]);
});

it.each(['bar', 'line'] as const)(
  'explicit %s respects binding override on the numeric axis',
  (kind): void => {
    const option = barOption(data, {
      categoryField: 'month',
      series: [
        {
          field: { data: 'main', field: 'tokens', format: 'compact-wan-1' },
          kind,
          axis: 'primary',
        },
      ],
    });
    const axis = option.yAxis as { axisLabel: { formatter: (v: number) => string } };
    expect(axis).toMatchObject({ name: '万' });
    expect(axis.axisLabel?.formatter(100000000)).toBe('10,000');
  },
);

it('keeps a shared percentage axis for adaptive fields and explicit fixed-format constants', (): void => {
  const axis = dualOrSingleAxis(false, 2, false, [
    { format: 'percent-adaptive', unit: '%' },
    { format: 'percent-0' },
  ]) as { axisLabel: { formatter: (value: number) => string } };
  expect(axis).toMatchObject({ name: undefined });
  expect(axis.axisLabel.formatter(25)).toBe('25%');
  expect(axis.axisLabel.formatter(12.345)).toBe('12.3%');
});
