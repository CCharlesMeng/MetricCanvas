import { describe, expect, it, vi } from 'vitest';
import type { EChartsOption } from 'echarts';
import scene from '../../../../page/fixtures/contract-valid/chart-echarts-option-page.json';
import {
  type Component,
  type FieldValue,
  flattenPageComponents,
  parsePage,
  resolveDataSourceFields,
} from '@metriccanvas/page/internal';
import type { MainDataSlots } from '../../src/shared/component-data';
import { barOption, barSeriesOrder } from '../../src/components/bar-chart/options';
import { pieOption, pieRows } from '../../src/components/pie-chart/options';
import { cartesianFrame } from '../../src/shared/charts/chart-presentation';
import {
  chartSource,
  mergeChartOption,
  logChartFailure,
} from '../../src/shared/charts/chart-option-extension';
import {
  resetDebugWarningSink,
  setDebugWarningSink,
} from '../../src/shared/contexts/debug-warnings';
import { requiredFixture } from '../../../runtime/tests/required-fixture';

function parsed(): { components: Component[]; data: MainDataSlots } {
  const result = parsePage(scene);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  const data: MainDataSlots = {
    main: {
      fields: resolveDataSourceFields(result.page.dataSources.sales),
      snapshot: { status: 'ready', rows: scene.dataSources.sales.source.rows },
    },
  };
  return { components: flattenPageComponents(result.page), data };
}

describe('ECharts 呈现合并', (): void => {
  it('按声明序补充重排后的柱系列，不污染基础 option 和数据', (): void => {
    const { components, data } = parsed();
    const bar = components.find(
      (component): component is Extract<typeof component, { type: 'barChart' }> =>
        component.type === 'barChart',
    );
    if (bar?.type !== 'barChart') {
      throw Error('fixture missing bar');
    }
    const base = barOption(data, bar.props);
    const original = structuredClone(scene);
    const merged = mergeChartOption(
      base,
      requiredFixture(bar.props.echartsOption, 'bar.props.echartsOption'),
      barSeriesOrder(bar.props),
    );
    type SeriesStyle<T> = Extract<T, { itemStyle?: object }>['itemStyle'];
    expect(
      Array.isArray(merged.series) &&
        merged.series.map((series): Array<typeof series.name | SeriesStyle<typeof series>> => [
          series.name,
          'itemStyle' in series ? series.itemStyle : undefined,
        ]),
    ).toEqual([
      ['目标', expect.objectContaining({ color: '#0891b2' })],
      ['实际', expect.objectContaining({ color: '#7c3aed', opacity: 0.7 })],
    ]);
    expect(merged.series).not.toBe(base.series);
    expect(base.grid).not.toEqual(merged.grid);
    expect(scene).toEqual(original);
  });
  it('普通数组替换，空 series 补丁保留数据和内部 formatter 函数', (): void => {
    const formatter = (): string => 'engine';
    const base = {
      color: ['red', 'green'],
      tooltip: { formatter },
      series: [{ type: 'pie' as const, radius: ['10%', '70%'], data: [1, 2] }],
    };
    const merged = mergeChartOption(base, {
      color: ['blue'],
      series: [{ radius: ['30%', '60%'] }],
    });
    expect(merged.color).toEqual(['blue']);
    expect(merged.tooltip).toEqual({ formatter });
    expect(merged.series).toEqual([{ type: 'pie', radius: ['30%', '60%'], data: [1, 2] }]);
    expect(mergeChartOption(base, { series: [] }).series).toEqual(base.series);
    expect(base.color).toEqual(['red', 'green']);
  });
  it('legend 仅声明对侧锚点时自动清除基础默认同轴锚点，显式双侧声明则原样保留', (): void => {
    const defaultTopLeft: EChartsOption = { legend: { top: 0, left: 0 } };
    expect(mergeChartOption(defaultTopLeft, { legend: { right: 0 } }).legend).toEqual({
      top: 0,
      right: 0,
    });
    expect(mergeChartOption(defaultTopLeft, { legend: { bottom: 0 } }).legend).toEqual({
      left: 0,
      bottom: 0,
    });
    expect(
      mergeChartOption(defaultTopLeft, { legend: { left: 'auto', right: 0 } }).legend,
    ).toEqual({
      top: 0,
      left: 'auto',
      right: 0,
    });
    expect(mergeChartOption(defaultTopLeft, { legend: { left: 12, right: 12 } }).legend).toEqual({
      top: 0,
      left: 12,
      right: 12,
    });
    expect(mergeChartOption(defaultTopLeft, { legend: { right: 'auto' } }).legend).toEqual({
      top: 0,
      left: 0,
      right: 'auto',
    });
    const forecastTopRight: EChartsOption = { legend: { top: 0, right: 0 } };
    expect(mergeChartOption(forecastTopRight, { legend: { left: 0 } }).legend).toEqual({
      top: 0,
      left: 0,
    });
  });
  it('构造异常变成失败值，非法数据补丁不能回退绕过校验', (): void => {
    const diagnostic = {
      componentId: 'fixture',
      componentType: 'lineChart' as const,
      path: '/sections/0/components/0/props/echartsOption',
    };
    const cause = Error('base unavailable');
    expect(
      chartSource(
        (): never => {
          throw cause;
        },
        {},
        diagnostic,
      ),
    ).toMatchObject({ failure: { stage: 'build', cause } });
    const source = chartSource(
      (): { series: never[] } => ({ series: [] }),
      { series: [{}], echartsOption: { series: [{ data: [5] }] } },
      diagnostic,
    );
    expect(source.base).toBeUndefined();
    expect(source.failure).toMatchObject({
      stage: 'validate',
      path: `${diagnostic.path}/series/0/data`,
    });
    const warn = vi.fn();
    setDebugWarningSink(warn);
    try {
      logChartFailure(source, 'apply', cause, true);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('CHART_OPTION_DEGRADED'),
        expect.objectContaining({ ...diagnostic, stage: 'apply', cause }),
      );
    } finally {
      resetDebugWarningSink();
    }
  });
  it('饼图扇区与点击共享有效行，保留真实零和重复类别身份', (): void => {
    const { components, data } = parsed();
    const pie = components.find(
      (component): component is Extract<typeof component, { type: 'pieChart' }> =>
        component.type === 'pieChart',
    );
    if (pie?.type !== 'pieChart') {
      throw Error('fixture missing pie');
    }
    const rows = pieRows(data, pie.props);
    expect(rows.map((row): FieldValue => row.actual)).toEqual([12, 0, 26]);
    expect(rows[1]).toBe(data.main.snapshot.rows[2]);
    const option = pieOption(data, pie.props);
    expect(Array.isArray(option.series) && option.series[0]?.data).toHaveLength(3);
    const repeated = { month: '一月', actual: 19, target: 20 };
    const duplicateData: MainDataSlots = {
      main: {
        ...data.main,
        snapshot: { status: 'ready', rows: [...data.main.snapshot.rows, repeated] },
      },
    };
    const projected = pieRows(duplicateData, pie.props);
    expect(projected).toHaveLength(4);
    expect(projected[0]).toBe(data.main.snapshot.rows[0]);
    expect(projected[3]).toBe(repeated);
  });
});

it('merge-stage exceptions remain recoverable values rather than escaping the parent derivation', (): void => {
  const cause = Error('merge fault');
  const base = Object.defineProperty({}, 'series', {
    enumerable: true,
    get(): never {
      throw cause;
    },
  });
  const result = chartSource(
    (): EChartsOption => base,
    { series: [{}], echartsOption: { color: ['red'] } },
    { componentId: 'fault', componentType: 'lineChart', path: '/props/echartsOption' },
  );
  expect(result.base).toBe(base);
  expect(result.failure).toEqual({ stage: 'merge', cause });
});
it('percentage grid input is converted against the actual drawing box before safe-space clamping', (): void => {
  const result = cartesianFrame(
    {
      grid: { top: '10%', left: '10%', right: '10%', bottom: '10%' },
      xAxis: { type: 'category', data: ['A'] },
      yAxis: { type: 'value' },
    },
    500,
    true,
    400,
  );
  expect(result.option.grid).toMatchObject({ top: 40, left: 50, right: 50 });
  expect(result.minHeight).toBeGreaterThan(300);
});

it('reserves space for horizontal numeric-axis units without requiring expanded category labels', (): void => {
  const result = cartesianFrame(
    {
      grid: { right: 12 },
      xAxis: { type: 'value', name: 'GB/s' },
      yAxis: { type: 'category', data: ['A'] },
    },
    300,
    false,
    200,
  );
  expect(Number((result.option.grid as { right: number }).right)).toBeGreaterThan(40);
});
