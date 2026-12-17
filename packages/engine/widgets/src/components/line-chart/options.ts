import {
  chartAxisFormats,
  chartDeclaration,
  chartSeriesAxis,
  chartSeriesIndex,
} from '@metriccanvas/data-execution/runtime';
import type { LineChartProps } from '@metriccanvas/page/internal';
import type { EChartsOption } from 'echarts';
import { type AxisField, chartAxisField } from '../../shared/charts/chart-axis-presentation';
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
import { groupChartRows, type GroupedChartRows } from '../../shared/charts/chart-series-grouping';
import { chartTooltip, seriesTooltipValue } from '../../shared/charts/chart-tooltip';
import type { MainDataSlots } from '../../shared/component-data';
import { fieldLabel, resolveField, slotRows } from '../../shared/component-data';
import { resolveComponentValue, type ResolvedComponentValue } from '../../shared/component-value';
import { chartLegendVisible, seriesDisplayName } from '../../shared/formatting/display-unit';
import { formatRowFieldValue } from '../../shared/formatting/field-presentation';
import { currentWidgetLocale } from '../../shared/contexts/locale-context';
import { finiteNumber } from '../../shared/formatting/value-format';

interface GradientArea {
  color: {
    type: 'linear';
    x: number;
    y: number;
    x2: number;
    y2: number;
    colorStops: Array<{ offset: number; color: string }>;
  };
}

type PointLabel = ReturnType<typeof pointValueLabel>;

interface RenderedLineSeries {
  name: string;
  type: 'line';
  smooth: boolean;
  label?: PointLabel | (Omit<PointLabel, 'distance'> & { show: true });
  labelLayout?: ReturnType<typeof valueLabelLayout>;
  showAllSymbol?: true;
  stack?: string;
  yAxisIndex: number;
  itemStyle: { color?: string };
  areaStyle?: GradientArea;
  tooltip: { valueFormatter: (value: unknown) => string };
  data: Array<number | null | undefined>;
}

interface LineSeriesEntry {
  series: LineChartProps['series'][number];
  field: ResolvedComponentValue;
  values: Array<number | undefined>;
}

function buildLineEntries(
  data: MainDataSlots,
  props: LineChartProps,
  rows: ReturnType<typeof slotRows>,
  grouped?: GroupedChartRows,
): { categories: string[]; entries: LineSeriesEntry[]; showLegend: boolean } {
  if (grouped) {
    const template = props.series[0];
    if (!template) {
      return { categories: grouped.categories, entries: [], showLegend: false };
    }
    const field = resolveComponentValue(template, data, props.emptyBehavior);
    const groupedEntries = grouped.series.map((item): LineSeriesEntry & { series: { label: string } } => ({
      series: { ...template, label: item.name },
      field,
      values: item.rows.map((row): number | undefined =>
        row ? finiteNumber(field.read(row)) : undefined,
      ),
    }));
    return {
      categories: grouped.categories,
      entries: groupedEntries,
      showLegend: groupedEntries.length > 0,
    };
  }
  const x = resolveField(props.xField, data);
  const categories = rows.map((row): string =>
    formatRowFieldValue(row, x, { displayDictionaries: data.main.displayDictionaries }),
  );
  const entries = props.series.map((series): LineSeriesEntry => {
    const field = resolveComponentValue(series, data, props.emptyBehavior);
    return {
      series,
      field,
      values: rows.map((row): number | undefined => finiteNumber(field.read(row))),
    };
  });
  return { categories, entries, showLegend: chartLegendVisible(chartDeclaration(props).series) };
}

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
  preGrouped?: GroupedChartRows,
): EChartsOption {
  const rows = slotRows(data.main);
  const grouped =
    props.seriesField !== undefined
      ? (preGrouped ?? groupChartRows(rows, data, props.xField, props.seriesField))
      : undefined;
  const { categories, entries, showLegend } = buildLineEntries(data, props, rows, grouped);
  const axisEntries = grouped != null && entries.length > 0 ? [entries[0]] : entries;

  return {
    ...(palette ? { color: [...palette] } : {}),
    ...(props.categoryLabels?.mode === 'all' ? {} : categoryWindow(categories.length)),
    grid: {
      ...GRID,
      ...(props.showPointLabels ? { top: 36, right: 30 } : {}),
      ...(categories.length > 20 && props.categoryLabels?.mode !== 'all' ? { bottom: 36 } : {}),
    },
    tooltip: chartTooltip(entries, props.echartsOption?.tooltip, { hideDelay: 200 }),
    ...(showLegend ? { legend: { top: 0, left: 0 } } : {}),
    xAxis: {
      type: 'category',
      name: fieldLabel(props.xField, data),
      data: categories,
      ...categoryLabelOption(props.categoryLabels, props.showValueLabels),
    },
    yAxis: dualOrSingleAxis(
      grouped ? false : props.dualAxis,
      grouped ? 1 : chartDeclaration(props).series.length,
      props.hideYAxis,
      chartAxisFormats(
        props,
        axisEntries.map(({ field, series }): AxisField => chartAxisField(field, rows, series.unit)),
      ),
    ),
    series: entries.map((entry, i): RenderedLineSeries => {
      const { series, field, values } = entry;
      const activeLocale = currentWidgetLocale();
      return {
        name: seriesDisplayName(series.label ?? field.label, series.unit),
        type: 'line' as const,
        smooth: props.smooth ?? false,
        ...(props.showValueLabels
          ? {
              label: pointValueLabel(field.format, field.missingText, field.unit, series.unit),
              labelLayout: valueLabelLayout(values, true),
              showAllSymbol: true,
            }
          : {}),
        ...(props.stacked ? { stack: 'total' } : {}),
        yAxisIndex: grouped ? 0 : chartSeriesAxis(props, i),
        itemStyle: { color: grouped ? undefined : chartSeriesColor(props, i, palette) },
        ...(props.areaGradient ? { areaStyle: gradientArea(props, i, grouped, palette) } : {}),
        ...(props.showPointLabels
          ? {
              label: {
                show: true,
                position: 'top' as const,
                color: '#191919',
                fontSize: 12,
                formatter: (params: unknown): string =>
                  formatChartNumber(formatterValue(params), {
                    format: field.format,
                    missingText: field.missingText,
                    unit: field.unit,
                    displayUnit: series.unit,
                    locale: activeLocale,
                  }),
              },
            }
          : {}),
        tooltip: {
          valueFormatter: (value: unknown): string =>
            seriesTooltipValue(entry, value, activeLocale),
        },
        data: values.map((value): number | null | undefined =>
          props.showValueLabels || grouped ? (value ?? null) : value,
        ),
      };
    }),
  };
}

/**
 * 面积渐变:按系列色从 35% 不透明度渐隐到底部。
 * 系列色跟着形态色板走,缺席时取包内 `CHART_PALETTE`(真源在 shared/chart-option.ts)。
 */
function gradientArea(
  props: LineChartProps,
  index: number,
  grouped?: GroupedChartRows,
  palette?: ColorList,
): GradientArea {
  const seriesIndex = grouped ? index : chartSeriesIndex(props, index);
  const color =
    serialColor(palette, seriesIndex) ?? CHART_PALETTE[seriesIndex % CHART_PALETTE.length];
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
  if (!/^#[0-9a-f]{6}$/iu.test(hex)) {
    return hex;
  }
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
