import type { Row } from '@metriccanvas/page/internal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MainDataSlots } from '../../src/shared/component-data';
import {
  resetDebugWarningSink,
  setDebugWarningSink,
} from '../../src/shared/contexts/debug-warnings';
import { groupChartRows } from '../../src/shared/charts/chart-series-grouping';
import { barLegendProjection, barOption } from '../../src/components/bar-chart/options';
import { lineOption } from '../../src/components/line-chart/options';

function longTableData(rows: Row[]): MainDataSlots {
  return {
    main: {
      snapshot: { status: 'ready', rows },
      fields: {
        month: { type: 'string', role: 'dimension', label: '月份' },
        product: { type: 'string', role: 'dimension', label: '产品' },
        amount: {
          type: 'number',
          role: 'measure',
          label: '销售额',
          unit: '万元',
          defaultFormat: 'number-0',
        },
      },
    },
  };
}

afterEach((): void => {
  resetDebugWarningSink();
});

describe('lineChart / barChart 长表 seriesField 分组渲染', (): void => {
  it('lineOption 按 xField 去重、按 seriesField 动态拆线，缺失日期补 null', (): void => {
    const data = longTableData([
      { month: '2026-01', product: '产品A', amount: 100 },
      { month: '2026-01', product: '产品B', amount: 200 },
      { month: '2026-02', product: '产品A', amount: 150 },
      { month: '2026-03', product: '产品A', amount: 180 },
      { month: '2026-03', product: '产品B', amount: 220 },
    ]);

    const option = lineOption(data, {
      xField: 'month',
      seriesField: 'product',
      series: [{ field: 'amount', unit: '万元' }],
    });

    expect((option.xAxis as { data: string[] }).data).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(option.legend).toEqual({ top: 0, left: 0 });
    const series = option.series as Array<{ name: string; data: Array<number | null> }>;
    expect(
      series.map((s): { name: string; data: Array<number | null> } => ({
        name: s.name,
        data: s.data,
      })),
    ).toEqual([
      { name: '产品A（万元）', data: [100, 150, 180] },
      { name: '产品B（万元）', data: [200, null, 220] },
    ]);
  });

  it('barOption 支持 seriesField 分组柱、堆叠柱与柱顶总高标签及图例切换重算', (): void => {
    const data = longTableData([
      { month: '华东', product: '华为 NA', amount: 2400 },
      { month: '华东', product: '商业客户', amount: 1720 },
      { month: '华南', product: '华为 NA', amount: 1950 },
      { month: '华南', product: '商业客户', amount: 1440 },
    ]);

    const props = {
      categoryField: 'month',
      seriesField: 'product',
      stacked: true,
      showStackTotalLabels: true,
      series: [{ field: 'amount' }],
    };
    const option = barOption(data, props);
    expect((option.xAxis as { data: string[] }).data).toEqual(['华东', '华南']);
    const series = option.series as Array<{
      name: string;
      data: unknown[];
      markPoint?: { data: Array<{ value: number }> };
    }>;
    expect(
      series.map((s): { name: string; data: unknown[] } => ({ name: s.name, data: s.data })),
    ).toEqual([
      { name: '华为 NA', data: [2400, 1950] },
      { name: '商业客户', data: [1720, 1440] },
    ]);
    expect(series[1]?.markPoint?.data.map((p): number => p.value)).toEqual([4120, 3390]);

    const projected = barLegendProjection(option, data, props, {
      selection: { '华为 NA': true, 商业客户: false },
      rows: data.main.snapshot.rows,
    });
    const projectedSeries = projected.series as Array<{
      markPoint?: { data: Array<{ value: number }> };
    }>;
    expect(projectedSeries[0]?.markPoint?.data.map((p): number => p.value)).toEqual([4120, 3390]);
    expect(projectedSeries[1]?.markPoint).toBeUndefined();
  });

  it('同一 (x, series) 出现重复行时保留首个值并输出脱值诊断告警，且点击行索引精准映射原行', (): void => {
    const warn = vi.fn();
    setDebugWarningSink(warn);

    const row1 = { month: '2026-01', product: '产品A', amount: 100 };
    const row2 = { month: '2026-01', product: '产品A', amount: 999 };
    const row3 = { month: '2026-01', product: '产品B', amount: 200 };
    const data = longTableData([row1, row2, row3]);

    const grouped = groupChartRows(data.main.snapshot.rows, data, 'month', 'product', {
      componentId: 'trend-line',
      componentType: 'lineChart',
    });

    expect(grouped.duplicateCount).toBe(1);
    expect(grouped.series[0]?.rows[0]).toBe(row1);
    expect(grouped.series[1]?.rows[0]).toBe(row3);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toEqual({
      componentId: 'trend-line',
      componentType: 'lineChart',
      duplicateCount: 1,
    });
  });
});
