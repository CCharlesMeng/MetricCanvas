import {
  chartAxisFormats,
  chartDeclaration,
  chartSeriesAxis,
  chartSeriesIndex,
} from '@metriccanvas/data-execution/runtime';
import type { LineChartProps } from '@metriccanvas/page/internal';
import type { EChartsOption } from 'echarts';
import { chartAxisField } from '../../shared/charts/chart-axis-presentation';
import {
  CHART_PALETTE,
  categoryWindow,
  dualOrSingleAxis,
  formatChartNumber,
  formatterValue,
  GRID,
} from '../../shared/charts/chart-option';
import { type ColorList, serialColor } from '../../shared/charts/chart-palette';
import {
  categoryLabelOption,
  pointValueLabel,
  valueLabelLayout,
} from '../../shared/charts/chart-presentation';
import { chartSeriesColor } from '../../shared/charts/chart-series-presentation';
import { chartTooltip, seriesTooltipValue } from '../../shared/charts/chart-tooltip';
import type { MainDataSlots } from '../../shared/component-data';
import { fieldLabel, resolveField, slotRows } from '../../shared/component-data';
import { resolveComponentValue } from '../../shared/component-value';
import { chartLegendVisible, seriesDisplayName } from '../../shared/formatting/display-unit';
import { formatRowFieldValue } from '../../shared/formatting/field-presentation';
import { currentWidgetLocale } from '../../shared/contexts/locale-context';
import { finiteNumber } from '../../shared/formatting/value-format';

/**
 * 已解析命名数据槽 + 折线图 props → ECharts option 的纯翻译。
 * 标签继承字段契约;最终格式由组件字段绑定覆盖 defaultFormat 展示建议。
 *
 * `palette` 缺席即沿用包内 `CHART_PALETTE`(报表形态的既有取值)。
 */
export function lineOption(
  data: MainDataSlots,
  props: LineChartProps,
  palette?: ColorList,
): EChartsOption {
  const rows = slotRows(data.main);
  const x = resolveField(props.xField, data);
  const entries = props.series.map((series) => ({
    series,
    field: resolveComponentValue(series, data, props.emptyBehavior),
  }));

  return {
    ...(palette ? { color: [...palette] } : {}),
    ...(props.categoryLabels?.mode === 'all' ? {} : categoryWindow(rows.length)),
    grid: {
      ...GRID,
      ...(props.showPointLabels ? { top: 36, right: 30 } : {}),
      ...(rows.length > 20 && props.categoryLabels?.mode !== 'all' ? { bottom: 36 } : {}),
    },
    tooltip: chartTooltip(entries, props.echartsOption?.tooltip, { hideDelay: 200 }),
    ...(chartLegendVisible(chartDeclaration(props).series) ? { legend: { top: 0, left: 0 } } : {}),
    xAxis: {
      type: 'category',
      name: fieldLabel(props.xField, data),
      data: rows.map((row) => formatRowFieldValue(row, x, { displayDictionaries: data.main.displayDictionaries })),
      ...categoryLabelOption(props.categoryLabels, props.showValueLabels),
    },
    yAxis: dualOrSingleAxis(
      props.dualAxis,
      chartDeclaration(props).series.length,
      props.hideYAxis,
      chartAxisFormats(
        props,
        entries.map(({ field, series }) => chartAxisField(field, rows, series.unit)),
      ),
    ),
    series: entries.map((entry, i) => {
      const { series, field } = entry;
      const activeLocale = currentWidgetLocale();
      return {
        name: seriesDisplayName(series.label ?? field.label, series.unit),
        type: 'line' as const,
        smooth: props.smooth ?? false,
        ...(props.showValueLabels
          ? {
              label: pointValueLabel(field.format, field.missingText, field.unit, series.unit),
              labelLayout: valueLabelLayout(
                rows.map((row) => finiteNumber(field.read(row))),
                true,
              ),
              showAllSymbol: true,
            }
          : {}),
        ...(props.stacked ? { stack: 'total' } : {}),
        yAxisIndex: chartSeriesAxis(props, i),
        itemStyle: { color: chartSeriesColor(props, i, palette) },
        ...(props.areaGradient
          ? { areaStyle: gradientArea(chartSeriesIndex(props, i), palette) }
          : {}),
        ...(props.showPointLabels
          ? {
              label: {
                show: true,
                position: 'top' as const,
                color: '#191919',
                fontSize: 12,
                formatter: (params: unknown) =>
                  formatChartNumber(
                    formatterValue(params),
                    field.format,
                    field.missingText,
                    field.unit,
                    series.unit,
                    activeLocale,
                  ),
              },
            }
          : {}),
        tooltip: {
          valueFormatter: (value: unknown) => seriesTooltipValue(entry, value, activeLocale),
        },
        data: rows.map((row) =>
          props.showValueLabels
            ? (finiteNumber(field.read(row)) ?? null)
            : finiteNumber(field.read(row)),
        ),
      };
    }),
  };
}

/**
 * 面积渐变:按系列色从 35% 不透明度渐隐到底部。
 * 系列色跟着形态色板走,缺席时取包内 `CHART_PALETTE`(真源在 shared/chart-option.ts)。
 */
function gradientArea(seriesIndex: number, palette?: ColorList) {
  const color =
    serialColor(palette, seriesIndex) ?? CHART_PALETTE[seriesIndex % CHART_PALETTE.length]!;
  return {
    color: {
      type: 'linear' as const,
      x: 0,
      y: 0,
      x2: 0,
      y2: 1,
      colorStops: [
        { offset: 0, color: withAlpha(color, 0.35) },
        { offset: 1, color: withAlpha(color, 0.02) },
      ],
    },
  };
}

/** 只认 `#rrggbb`;形态色板给出别的写法时原样返回,不算出 NaN 通道。 */
function withAlpha(hex: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/iu.test(hex)) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
