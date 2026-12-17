import { describe, expect, it } from 'vitest';
import { init } from 'echarts';
import type { MainDataSlots, MetricDataSlots } from '../src/shared/component-data';
import {
  type ValueColor,
  valueColor,
  changeValueColor,
  tableValueColor,
} from '../src/shared/formatting/value-color';
import { barOption } from '../src/components/bar-chart/options';
import { lineOption } from '../src/components/line-chart/options';
import { CHART_FONT_FAMILY, withChartTextStyle } from '../src/shared/charts/chart-option';
import { cartesianFrame, pointValueLabel } from '../src/shared/charts/chart-presentation';
import { requiredFixture } from '../../runtime/tests/required-fixture';
import type { FieldValue } from '@metriccanvas/page/internal';

describe('numeric color rules', (): void => {
  it.each([
    ['number-2-signed', 0.004, 0.005],
    ['number-grouped-signed', 0.0004, 0.0005],
  ] as const)(
    '%s uses the same zero threshold for both color consumers',
    (format, roundedZero, nonzero): void => {
      const colorRule = { mode: 'sign', positive: 'red', negative: 'green' } as const;
      for (const value of [roundedZero, -roundedZero]) {
        expect(tableValueColor(value, { field: 'delta', colorRule }, format)).toBeUndefined();
        expect(
          changeValueColor(value, { label: '变化', field: 'delta', colorRule }, format),
        ).toBeUndefined();
      }
      expect(tableValueColor(nonzero, { field: 'delta', colorRule }, format)).toBe('red');
      expect(changeValueColor(-nonzero, { label: '变化', field: 'delta', colorRule }, format)).toBe(
        'green',
      );
      expect(tableValueColor(1234, { field: 'delta', colorRule }, format)).toBe('red');
    },
  );
  it('uses resolved display precision at both consumers while preserving fixed and old rules', (): void => {
    const colorRule = { mode: 'sign', positive: 'red', negative: 'green' } as const;
    for (const value of [0, -0, 0.04, -0.04, '0.04', '-0.04', null, Infinity]) {
      expect(
        tableValueColor(value, { field: 'delta', colorRule }, 'number-1-signed'),
      ).toBeUndefined();
      expect(
        changeValueColor(value, { label: '变化', field: 'delta', colorRule }, 'number-1-signed'),
      ).toBeUndefined();
    }
    for (const [value, expected] of [
      [0.05, 'red'],
      [-0.05, 'green'],
    ] as const) {
      expect(tableValueColor(value, { field: 'delta', colorRule }, 'number-1-signed')).toBe(
        expected,
      );
      expect(
        changeValueColor(value, { label: '变化', field: 'delta', colorRule }, 'number-1-signed'),
      ).toBe(expected);
    }
    expect(valueColor(0.04, colorRule, 'number-1')).toBe('red');
    expect(valueColor(0.04, { mode: 'fixed', color: 'green' }, 'number-1-signed')).toBe('green');
    expect(
      changeValueColor(
        0.04,
        { label: '变化', field: 'delta', tone: 'positive' },
        'number-1-signed',
      ),
    ).toBeUndefined();
  });
  it('maps raw sign independently from display format and keeps zero/missing ordinary', (): void => {
    const rule = { mode: 'sign', positive: 'red', negative: 'green' } as const;
    expect([2, -2, 0, 0.00001, null, undefined].map((value): ValueColor => valueColor(value, rule))).toEqual([
      'red',
      'green',
      undefined,
      'red',
      undefined,
      undefined,
    ]);
    expect(valueColor(2, { ...rule, positive: 'green', negative: 'red' })).toBe('green');
  });
  it('fixed color includes zero and excludes missing values', (): void => {
    for (const color of ['red', 'green'] as const) {
      expect([2, -2, 0].map((value): ValueColor => valueColor(value, { mode: 'fixed', color }))).toEqual([
        color,
        color,
        color,
      ]);
      expect(valueColor(null, { mode: 'fixed', color })).toBeUndefined();
    }
  });
  it('uses the same rule at table and metric change consumers, with independent local overrides', (): void => {
    const colorRule = { mode: 'sign', positive: 'red', negative: 'green' } as const;
    expect(tableValueColor(2, { field: 'delta', colorRule })).toBe('red');
    expect(changeValueColor(2, { label: '变化', field: 'delta', colorRule })).toBe('red');
    expect(
      tableValueColor(2, { field: 'delta', colorRule: { mode: 'fixed', color: 'green' } }),
    ).toBe('green');
    expect(tableValueColor(2, { field: 'delta', visual: 'signed' })).toBe('green');
    expect(changeValueColor(-2, { label: '变化', field: 'delta' })).toBe('red');
  });
});

const data: MainDataSlots = {
  main: {
    fields: {
      name: { type: 'string', role: 'dimension' },
      value: { type: 'number', role: 'measure', defaultFormat: 'number-1' },
    },
    snapshot: {
      status: 'ready',
      rows: Array.from({ length: 60 }, (_, i): { name: string; value: number | null } => ({
        name: `代表处${i}`,
        value: i === 59 ? null : i - 2,
      })),
    },
  },
};
void (data satisfies MetricDataSlots);

describe('all labels and persistent values', (): void => {
  it('keeps dense numeric labels close to their own bar end or line node', (): void => {
    const dense: MainDataSlots = {
      main: {
        ...data.main,
        snapshot: {
          status: 'ready',
          rows: Array.from({ length: 30 }, (_, i): { name: string; value: number } => ({
            name: `分类${i}`,
            value: i === 0 ? -2 : i,
          })),
        },
      },
    };
    const props = { categoryLabels: { mode: 'all' as const, rotate: 90 }, showValueLabels: true };
    for (const option of [
      barOption(dense, { ...props, categoryField: 'name', series: [{ field: 'value' }] }),
      lineOption(dense, { ...props, xField: 'name', series: [{ field: 'value' }] }),
      barOption(dense, {
        ...props,
        categoryField: 'name',
        series: [
          { field: 'value', kind: 'bar', axis: 'primary' },
          { field: 'value', kind: 'line', axis: 'primary' },
        ],
      }),
    ]) {
      const frame = cartesianFrame(option, 1076, true);
      const chart = init(null, undefined, {
        renderer: 'svg',
        ssr: true,
        width: 1076,
        height: frame.minHeight,
      });
      try {
        chart.setOption({ ...frame.option, animation: false });
        const isPointValueText = (text: RegExpMatchArray): boolean =>
          (text.groups?.attrs ?? '').includes('font-size:12px') &&
          (text.groups?.attrs ?? '').includes('fill="#191919"');
        const svgTextPattern = /<text(?<attrs>[^>]+)>(?<content>.*?)<\/text>/gu;
        const labels = [...chart.renderToSVGString().matchAll(svgTextPattern)].filter(isPointValueText);
        const seriesCount = Array.isArray(option.series) ? option.series.length : 0;
        expect(labels).toHaveLength(30 * seriesCount);
        labels.forEach((label, i): void => {
          const index = i % 30;
          const seriesIndex = Math.floor(i / 30);
          const value = dense.main.snapshot.rows[index].value;
          if (typeof value !== 'number') {
            throw new Error('Expected numeric test value');
          }
          const point = chart.convertToPixel({ seriesIndex }, [index, value]) as number[];
          const transform = /translate\([\d.-]+ (?<y>[\d.-]+)\)/u.exec(label.groups?.attrs ?? '');
          expect(transform).not.toBeNull();
          const gap = Math.abs(
            Number(requiredFixture(transform?.groups?.y, 'label position')) - point[1],
          );
          expect(
            gap,
            `series ${seriesIndex}, category ${index}, value ${label.groups?.content ?? ''}`,
          ).toBeLessThanOrEqual(16);
        });
      } finally {
        chart.dispose();
      }
    }
  });
  it('actually paints every category and every nonmissing value in ECharts SVG without hover', (): void => {
    const props = { categoryLabels: { mode: 'all' as const, rotate: 90 }, showValueLabels: true };
    const options = [
      barOption(data, { ...props, categoryField: 'name', series: [{ field: 'value' }] }),
      lineOption(data, { ...props, xField: 'name', series: [{ field: 'value' }] }),
      barOption(data, {
        ...props,
        categoryField: 'name',
        series: [
          { field: 'value', kind: 'bar', axis: 'primary' },
          { field: 'value', kind: 'line', axis: 'primary' },
        ],
      }),
    ];
    options.forEach((option, index): void => {
      const frame = cartesianFrame(option, 1190, true);
      const chart = init(null, undefined, {
        renderer: 'svg',
        ssr: true,
        width: 1190,
        height: frame.minHeight,
      });
      try {
        chart.setOption({ ...frame.option, animation: false });
        const isPointValueText = (text: RegExpMatchArray): boolean =>
          (text.groups?.attrs ?? '').includes('font-size:12px') &&
          (text.groups?.attrs ?? '').includes('fill="#191919"');
        const svgTextPattern = /<text(?<attrs>[^>]+)>(?<content>.*?)<\/text>/gu;
        const texts = [...chart.renderToSVGString().matchAll(svgTextPattern)];
        for (const row of data.main.snapshot.rows) {
          expect(texts.some((text): boolean => text.groups?.content === row.name)).toBe(true);
        }
        const valueLabels = texts.filter(isPointValueText);
        expect(valueLabels).toHaveLength(59 * (index === 2 ? 2 : 1));
        expect(valueLabels.filter((text): boolean => text.groups?.content === '0')).toHaveLength(
          index === 2 ? 2 : 1,
        );
        chart.resize({ width: 800, height: frame.minHeight });
        const once = [...chart.renderToSVGString().matchAll(svgTextPattern)]
          .filter(isPointValueText)
          .map((text): string => text[0]);
        chart.resize({ width: 800, height: frame.minHeight });
        const twice = [...chart.renderToSVGString().matchAll(svgTextPattern)]
          .filter(isPointValueText)
          .map((text): string => text[0]);
        expect(twice).toEqual(once);
      } finally {
        chart.dispose();
      }
    });
  });
  it('does not window or omit category names in any chart branch', (): void => {
    for (const option of [
      barOption(data, {
        categoryField: 'name',
        series: [{ field: 'value' }],
        categoryLabels: { mode: 'all', rotate: 45 },
        showValueLabels: true,
      }),
      barOption(data, {
        categoryField: 'name',
        series: [
          { field: 'value', kind: 'bar', axis: 'primary' },
          { field: 'value', kind: 'line', axis: 'primary' },
        ],
        categoryLabels: { mode: 'all', rotate: 45 },
        showValueLabels: true,
      }),
      lineOption(data, {
        xField: 'name',
        series: [{ field: 'value' }],
        categoryLabels: { mode: 'all', rotate: 45 },
        showValueLabels: true,
      }),
    ]) {
      expect(option.dataZoom).toBeUndefined();
      expect(option.xAxis).toMatchObject({
        data: data.main.snapshot.rows.map((row): FieldValue => row.name),
        axisLabel: { interval: 0, hideOverlap: false, rotate: 45 },
      });
      for (const series of Array.isArray(option.series) ? option.series : []) {
        expect(series).toMatchObject({
          label: { show: true, formatter: expect.any(Function) },
          labelLayout: expect.any(Function),
        });
        expect(series.data).toHaveLength(60);
        expect(Array.isArray(series.data) ? series.data[59] : undefined).toBeNull();
      }
    }
  });
  it('formats value labels using the same binding override as tooltips, including zero', (): void => {
    const option = lineOption(data, {
      xField: 'name',
      series: [{ field: { data: 'main', field: 'value', format: 'number-2' } }],
      showValueLabels: true,
    });
    const series = option.series as Array<{
      label: { formatter: (params: unknown) => string };
      tooltip: { valueFormatter: (value: unknown) => string };
    }>;
    for (const value of [0, -2.35, 3.12]) {
      expect(series[0].label.formatter({ value })).toBe(series[0].tooltip.valueFormatter(value));
    }
    expect(series[0].label.formatter({ value: null })).toBe('');
  });
  it('grows the frame for rotated categories and wrapping legends without business knowledge', (): void => {
    const option = lineOption(data, {
      xField: 'name',
      series: [
        { field: 'value', label: '第一条较长的系列名称' },
        { field: 'value', label: '第二条较长的系列名称' },
      ],
      categoryLabels: { mode: 'all', rotate: 45 },
      showValueLabels: true,
    });
    const wide = cartesianFrame(option, 1190, true);
    const narrow = cartesianFrame(option, 260, true);
    expect(narrow.minHeight).toBeGreaterThan(requiredFixture(wide.minHeight, 'wide.minHeight'));
    expect(wide.minHeight).toBeGreaterThan(280);
  });

  it('injects shared root font stack and 12px defaults without overwriting explicit textStyle fields', (): void => {
    expect(pointValueLabel().fontSize).toBe(12);
    expect(withChartTextStyle({})).toMatchObject({
      textStyle: { fontFamily: CHART_FONT_FAMILY, fontSize: 12 },
    });
    expect(withChartTextStyle({ textStyle: { fontSize: 14, color: '#333' } })).toMatchObject({
      textStyle: { fontFamily: CHART_FONT_FAMILY, fontSize: 14, color: '#333' },
    });
    expect(withChartTextStyle({ textStyle: { fontFamily: 'monospace' } })).toMatchObject({
      textStyle: { fontFamily: 'monospace', fontSize: 12 },
    });
  });

  it('auto-scrolls multi-row legends beyond 2 rows and reserves legend + axis-name + 12px grid.top', (): void => {
    const manySeries = Array.from({ length: 6 }, (_, index): { field: string; label: string } => ({
      field: 'value',
      label: `长系列名称${index + 1}`,
    }));
    const option = lineOption(data, { xField: 'name', series: manySeries });
    const framed = cartesianFrame(option, 280, false);
    expect(framed.option.legend).toMatchObject({ top: 0, left: 0, type: 'scroll' });
    expect((framed.option.grid as { top?: number }).top).toBeGreaterThanOrEqual(24 + 12);

    const withAxisUnit = cartesianFrame(
      { ...option, yAxis: { type: 'value', name: '万元' } },
      280,
      false,
    );
    expect((withAxisUnit.option.grid as { top?: number }).top).toBeGreaterThanOrEqual(24 + 20 + 12);

    const explicitPlain = cartesianFrame(
      { ...option, legend: { top: 0, left: 0, type: 'plain' } },
      280,
      false,
    );
    expect(explicitPlain.option.legend).toMatchObject({ type: 'plain' });
    expect((explicitPlain.option.grid as { top?: number }).top).toBeGreaterThan(
      requiredFixture((framed.option.grid as { top?: number }).top, 'grid top'),
    );
  });
});
