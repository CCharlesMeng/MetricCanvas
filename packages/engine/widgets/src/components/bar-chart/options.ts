import {
  chartAxisFormats,
  chartDeclaration,
  chartRoleIndex,
  chartSeriesAxis,
  chartSeriesIndex,
  explicitChartAxes,
  sortTableRows,
} from '@metriccanvas/data-execution/runtime';
import type { BarChartProps, Row, ValueFormat } from '@metriccanvas/page/internal';
import type {
  BarSeriesOption,
  EChartsOption,
  LabelLayoutOptionCallbackParams,
  SeriesOption,
} from 'echarts';
import { type AxisField, chartAxisField } from '../../shared/charts/chart-axis-presentation';
import {
  alignedSecondaryAxis,
  CHART_PALETTE,
  categoryWindow,
  dualOrSingleAxis,
  formatChartNumber,
  formattedValueAxis,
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
import { resolveField, slotRows } from '../../shared/component-data';
import { resolveComponentValue, type ResolvedComponentValue } from '../../shared/component-value';
import { chartLegendVisible, seriesDisplayName } from '../../shared/formatting/display-unit';
import { formatRowFieldValue } from '../../shared/formatting/field-presentation';
import { currentWidgetLocale } from '../../shared/contexts/locale-context';
import { finiteNumber } from '../../shared/formatting/value-format';
import { resolveBarSeriesValue } from './series-value';

const DEFAULT_BAR_WIDTH = 16;
const MARKER_COLORS = { red: '#f5222d', green: '#52c41a' } as const;
const REPORT_COLORS = ['#1476ff', '#0cb8b2'] as const;
const REPORT_FORECAST_COLORS = ['rgba(20, 118, 255, 0.2)', 'rgba(12, 184, 178, 0.2)'] as const;
const FLOATING_LABEL_MIN_LENGTH = 7;

type LegendSelection = Readonly<Record<string, boolean>>;

interface BarSeriesEntry {
  series: BarChartProps['series'][number];
  originalIndex: number;
  roleIndex?: number;
  field: ResolvedComponentValue;
  values: Array<number | undefined>;
}

type GroupedBarEntry = BarSeriesEntry & { series: { label: string }; roleIndex?: undefined };

export function barDisplayRows(data: MainDataSlots, order: BarChartProps['order']): readonly Row[] {
  const rows = slotRows(data.main);
  return order ? sortTableRows(rows, [order]) : rows;
}

function buildGroupedBarModel(
  data: MainDataSlots,
  props: BarChartProps,
  grouped: GroupedChartRows,
): {
  categories: string[];
  declaredEntries: BarSeriesEntry[];
  seriesEntries: BarSeriesEntry[];
  order: number[];
  legendData: string[];
  showLegend: boolean;
} {
  const template = props.series[0];
  if (!template) {
    return {
      categories: grouped.categories,
      declaredEntries: [],
      seriesEntries: [],
      order: [],
      legendData: [],
      showLegend: false,
    };
  }
  const field = resolveBarSeriesValue(template, data, props.emptyBehavior);
  const declaredEntries: BarSeriesEntry[] = grouped.series.map(
    (item, idx): GroupedBarEntry => ({
      series: { ...template, label: item.name },
      originalIndex: idx,
      roleIndex: undefined,
      field,
      values: item.rows.map((row): number | undefined =>
        row ? finiteNumber(field.read(row)) : undefined,
      ),
    }),
  );
  const order = declaredEntries.map((_, idx): number => idx);
  const legendData = declaredEntries.map((entry): string =>
    seriesDisplayName(entry.series.label ?? entry.field.label, entry.series.unit),
  );
  return {
    categories: grouped.categories,
    declaredEntries,
    seriesEntries: declaredEntries,
    order,
    legendData,
    showLegend: declaredEntries.length > 0,
  };
}

function buildBarModel(
  data: MainDataSlots,
  props: BarChartProps,
  rows: readonly Row[],
  grouped?: GroupedChartRows,
): {
  categories: string[];
  declaredEntries: BarSeriesEntry[];
  seriesEntries: BarSeriesEntry[];
  order: number[];
  legendData: string[];
  showLegend: boolean;
} {
  if (grouped) {
    return buildGroupedBarModel(data, props, grouped);
  }
  const categories = barCategories(data, props, rows);
  const declaredEntries: BarSeriesEntry[] = props.series.map(
    (series, originalIndex): BarSeriesEntry => {
      const field = resolveBarSeriesValue(series, data, props.emptyBehavior);
      return {
        series,
        originalIndex,
        roleIndex: chartRoleIndex(props, originalIndex),
        field,
        values: rows.map((row): number | undefined => finiteNumber(field.read(row))),
      };
    },
  );
  const order = barSeriesOrder(props);
  const seriesEntries = order.map((index): BarSeriesEntry => declaredEntries[index]);
  const legendData = declaredEntries.map((entry): string =>
    seriesDisplayName(entry.series.label ?? entry.field.label, entry.series.unit),
  );
  return {
    categories,
    declaredEntries,
    seriesEntries,
    order,
    legendData,
    showLegend: chartLegendVisible(chartDeclaration(props).series),
  };
}

interface BarSeriesRenderContext {
  props: BarChartProps;
  palette?: ColorList;
  grouped: boolean;
  reportForecast: boolean;
  topEntryByGroup: ReadonlyMap<string, BarSeriesEntry>;
  stackLabels: ReadonlyMap<number, StackLabel>;
}

function barSeriesRoleColors(
  reportForecast: boolean,
  roleIndex?: number,
  palette?: ColorList,
): { roleColor?: string; forecastColor?: string } {
  if (roleIndex === undefined) {
    return {};
  }
  const roleColor = reportForecast
    ? REPORT_COLORS[roleIndex % REPORT_COLORS.length]
    : (serialColor(palette, roleIndex) ?? CHART_PALETTE[roleIndex % CHART_PALETTE.length]);
  const forecastColor = reportForecast
    ? REPORT_FORECAST_COLORS[roleIndex % REPORT_FORECAST_COLORS.length]
    : roleColor;
  return { roleColor, forecastColor };
}

type BarItemStyle = NonNullable<BarSeriesOption['itemStyle']>;

function buildBarItemStyle(
  entry: BarSeriesEntry,
  ctx: BarSeriesRenderContext,
  roleColor?: string,
  forecastColor?: string,
): BarItemStyle {
  const { series, originalIndex } = entry;
  const isTopSeries =
    !ctx.props.stacked || ctx.topEntryByGroup.get(series.role ?? 'default') === entry;
  const style: BarItemStyle = {
    color: ctx.grouped ? undefined : chartSeriesColor(ctx.props, originalIndex, ctx.palette),
  };
  if (ctx.props.rounded) {
    style.borderRadius = isTopSeries ? roundedCorners(ctx.props) : [0, 0, 0, 0];
  }
  if (series.role === 'actual') {
    style.color = roleColor;
  }
  if (series.role === 'forecast') {
    style.color = forecastColor;
    if (!ctx.reportForecast) {
      style.opacity = 0.35;
    }
    style.borderColor = roleColor;
    style.borderType = 'dashed';
    style.borderWidth = 1;
  }
  return style;
}

function barLabelPosition(
  value: number,
  horizontal?: boolean,
): 'left' | 'right' | 'top' | 'bottom' {
  if (horizontal) {
    return value < 0 ? 'left' : 'right';
  }
  return value < 0 ? 'bottom' : 'top';
}

interface PositionedBar {
  value: number;
  label: { position: ReturnType<typeof barLabelPosition> };
}
interface FloatingBar {
  value: number;
  label: ReturnType<typeof floatingLabelStyle>;
}

function buildBarDisplayedValues(
  values: Array<number | undefined>,
  props: BarChartProps,
  segmentLabelFormatter: (params: unknown) => string,
  roleColor?: string,
): unknown[] {
  if (props.showValueLabels) {
    return values.map((value): PositionedBar | null =>
      value === undefined
        ? null
        : {
            value,
            label: {
              position: barLabelPosition(value, props.horizontal),
            },
          },
    );
  }
  if (!props.showSegmentLabels) {
    return values;
  }
  return values.map((value): number | FloatingBar | undefined => {
    if (value === undefined) {
      return undefined;
    }
    return isFloatingLabel(segmentLabelFormatter({ value }))
      ? { value, label: floatingLabelStyle(roleColor) }
      : value;
  });
}

function segmentLabelColor(
  series: BarSeriesEntry['series'],
  roleColor?: string,
): string | undefined {
  return series.role === 'forecast' ? roleColor : '#fff';
}

function buildBarSeriesItem(entry: BarSeriesEntry, ctx: BarSeriesRenderContext): BarSeriesOption {
  const { series, originalIndex, roleIndex, field, values } = entry;
  const { roleColor, forecastColor } = barSeriesRoleColors(
    ctx.reportForecast,
    roleIndex,
    ctx.palette,
  );
  const itemStyle = buildBarItemStyle(entry, ctx, roleColor, forecastColor);
  const activeLocale = currentWidgetLocale();
  const segmentLabelFormatter = valueLabelFormatter(
    field.format,
    field.unit,
    series.unit,
    activeLocale,
  );
  const displayedValues = buildBarDisplayedValues(
    values,
    ctx.props,
    segmentLabelFormatter,
    roleColor,
  );
  return {
    name: seriesDisplayName(series.label ?? field.label, series.unit),
    type: 'bar' as const,
    ...(ctx.props.stacked ? { stack: 'total' } : {}),
    barWidth: DEFAULT_BAR_WIDTH,
    ...(ctx.grouped ? {} : barAxisIndex(ctx.props, originalIndex)),
    ...(Object.keys(itemStyle).length > 0 ? { itemStyle } : {}),
    ...(ctx.props.showValueLabels
      ? {
          label: pointValueLabel(field.format, field.missingText, field.unit, series.unit),
          labelLayout: valueLabelLayout(values, false, ctx.props.horizontal),
        }
      : {}),
    ...(ctx.props.showSegmentLabels
      ? {
          // 短金额保持柱内居中；长金额才横向避让，避免在画布边缘被截断。
          labelLayout: floatingLabelLayout,
          label: {
            show: true,
            position: 'inside' as const,
            color: segmentLabelColor(series, roleColor),
            fontSize: 12,
            formatter: segmentLabelFormatter,
          },
        }
      : {}),
    ...ctx.stackLabels.get(originalIndex),
    ...(series.role === 'forecast'
      ? { lineStyle: { color: roleColor, opacity: 0.35, type: 'dashed' as const, width: 1 } }
      : {}),
    tooltip: {
      valueFormatter: (value: unknown): string => seriesTooltipValue(entry, value, activeLocale),
    },
    data: displayedValues,
  } as BarSeriesOption;
}

function barGridOption(
  reportForecast: boolean,
  categoryCount: number,
  props: BarChartProps,
): Record<string, unknown> {
  let extraPadding: Record<string, number> = {};
  if (categoryCount > 20 && props.categoryLabels?.mode !== 'all') {
    extraPadding = props.horizontal ? { right: 40 } : { bottom: 36 };
  }
  return {
    ...GRID,
    ...(reportForecast ? { top: 44, right: 0, bottom: 20, left: 0 } : {}),
    ...extraPadding,
  };
}

function buildBarValueAxis(
  props: BarChartProps,
  rows: readonly Row[],
  declaredEntries: readonly BarSeriesEntry[],
  grouped: boolean,
): ReturnType<typeof dualOrSingleAxis> {
  const axisEntries =
    grouped && declaredEntries.length > 0 ? [declaredEntries[0]] : declaredEntries;
  return dualOrSingleAxis(
    grouped ? false : props.dualAxis,
    grouped ? 1 : chartDeclaration(props).series.length,
    false,
    chartAxisFormats(
      props,
      axisEntries.map(({ field, series }): AxisField => chartAxisField(field, rows, series.unit)),
    ),
  );
}

/**
 * 已解析命名数据槽 + 柱状图 props → ECharts option 的纯翻译。
 * 标签继承字段契约;最终格式由组件字段绑定覆盖 defaultFormat 展示建议。
 *
 * `palette` 缺席即沿用包内 `CHART_PALETTE`(报表形态的既有取值);给出时
 * 它同时接管 role 档位色与未显式着色系列的取色。`reportForecast` 变体的
 * 实测/预测双色是该变体自己的语义色,不受形态色板影响。
 */
export function barOption(
  data: MainDataSlots,
  props: BarChartProps,
  palette?: ColorList,
  rows: readonly Row[] = barDisplayRows(data, props.order),
  preGrouped?: GroupedChartRows,
): EChartsOption {
  if (explicitChartAxes(props)) {
    return mixedOption(data, props, palette);
  }
  const grouped =
    props.seriesField !== undefined
      ? (preGrouped ?? groupChartRows(rows, data, props.categoryField, props.seriesField))
      : undefined;
  const model = buildBarModel(data, props, rows, grouped);
  const { categories, declaredEntries, seriesEntries, legendData, showLegend } = model;
  const categoryAxis = {
    type: 'category' as const,
    data: categories,
    ...(props.horizontal ? { inverse: true } : {}),
    ...categoryLabelOption(props.categoryLabels, props.showValueLabels),
  };
  const valueAxis = buildBarValueAxis(props, rows, declaredEntries, Boolean(grouped));
  const horizontalAxis = Array.isArray(valueAxis)
    ? valueAxis.map(horizontalValueLabels)
    : horizontalValueLabels(valueAxis);
  const reportForecast = props.variant === 'reportForecast';
  const topEntryByGroup = new Map<string, BarSeriesEntry>();
  for (const entry of seriesEntries) {
    topEntryByGroup.set(entry.series.role ?? 'default', entry);
  }
  const stackLabels = barStackLabels({
    data,
    props,
    rows,
    model,
    grouped: Boolean(grouped),
  });
  const seriesCtx: BarSeriesRenderContext = {
    props,
    palette,
    grouped: Boolean(grouped),
    reportForecast,
    topEntryByGroup,
    stackLabels,
  };
  return {
    ...(palette ? { color: [...palette] } : {}),
    ...(props.categoryLabels?.mode === 'all'
      ? {}
      : categoryWindow(categories.length, props.horizontal)),
    grid: barGridOption(reportForecast, categories.length, props),
    tooltip: chartTooltip(seriesEntries, props.echartsOption?.tooltip),
    ...barLegend(props, legendData, showLegend),
    // 横向条形:类目轴与数值轴对调(覆盖存量两个水平条形组件的场景)
    xAxis: props.horizontal ? horizontalAxis : categoryAxis,
    yAxis: props.horizontal ? categoryAxis : valueAxis,
    series: seriesEntries.map((entry): BarSeriesOption => buildBarSeriesItem(entry, seriesCtx)),
  };
}

function barCategories(data: MainDataSlots, props: BarChartProps, rows: readonly Row[]): string[] {
  slotRows(data.main);
  const category = resolveField(props.categoryField, data);
  return rows.map((row): string =>
    formatRowFieldValue(row, category, { displayDictionaries: data.main.displayDictionaries }),
  );
}

function barLegend(
  props: BarChartProps,
  names: string[],
  showLegend: boolean,
): Pick<EChartsOption, 'legend'> {
  if (!showLegend) {
    return {};
  }
  if (props.variant !== 'reportForecast') {
    return { legend: { top: 0, left: 0 } };
  }
  const data = props.series.some((series): boolean => series.stackOrder !== undefined)
    ? names
    : undefined;
  return { legend: { top: 0, right: 0, ...(data ? { data } : {}) } };
}

/** Reapply the current selection after option replacement and move labels to surviving series. */
export function barLegendProjection(
  option: EChartsOption,
  data: MainDataSlots,
  props: BarChartProps,
  {
    selection,
    rows,
    preGrouped,
  }: {
    selection?: LegendSelection;
    rows: readonly Row[];
    preGrouped?: GroupedChartRows;
  },
): EChartsOption {
  const legend = option.legend;
  if (!legend || Array.isArray(legend) || !Array.isArray(option.series)) {
    return option;
  }
  const selected = selection ?? legend.selected;
  if (!selected) {
    return option;
  }
  const grouped =
    props.seriesField !== undefined
      ? (preGrouped ?? groupChartRows(rows, data, props.categoryField, props.seriesField))
      : undefined;
  const model = buildBarModel(data, props, rows, grouped);
  const labels = barStackLabels({
    data,
    props,
    rows,
    model,
    selected,
    grouped: Boolean(grouped),
  });
  return {
    ...option,
    legend: { ...legend, selected },
    series: option.series.map(
      (series, index): SeriesWithMarkPoint => ({
        ...series,
        markPoint: labels.get(model.order[index])?.markPoint,
      }),
    ),
  };
}

type SeriesWithMarkPoint = SeriesOption & { markPoint: BarSeriesOption['markPoint'] };
type StackLabel = Required<Pick<BarSeriesOption, 'markPoint'>>;

interface StackLabelInput {
  data: MainDataSlots;
  props: BarChartProps;
  rows: readonly Row[];
  model: ReturnType<typeof buildBarModel>;
  selected?: LegendSelection;
  grouped: boolean;
}

function barStackLabels(input: StackLabelInput): Map<number, StackLabel> {
  const { data, props, rows, model, selected, grouped } = input;
  const { categories, declaredEntries, order, legendData: names } = model;
  const labels = new Map<number, StackLabel>();
  if (!props.showStackTotalLabels) {
    return labels;
  }
  const shown = order.filter((index): boolean => selected?.[names[index]] !== false);
  const groups = stackLabelGroups(props, shown, declaredEntries);
  const rawSeriesValues = grouped
    ? declaredEntries.map((entry): BarSeriesEntry['values'] => entry.values)
    : props.series.map((series): BarSeriesEntry['values'] => {
        const field = resolveComponentValue(series, data, props.emptyBehavior);
        return rows.map((row): number | undefined => finiteNumber(field.read(row)));
      });
  const totals = categories.map((_, index): number =>
    rawSeriesValues.reduce((total, values): number => total + (values[index] ?? 0), 0),
  );
  for (const group of groups) {
    const owner = group.at(-1);
    if (owner === undefined) {
      continue;
    }
    const entry = declaredEntries[owner];
    const points = categories.flatMap((category, index): StackTotalPoint[] => {
      if (!group.some((member): boolean => declaredEntries[member].values[index] !== undefined)) {
        return [];
      }
      const anchorValues = props.stacked
        ? declaredEntries.map((item): BarSeriesEntry['values'] => item.values)
        : rawSeriesValues;
      const visible = shown.map((member): number => anchorValues[member][index] ?? 0);
      return [stackTotalPoint(category, totals[index], visible, props.horizontal)];
    });
    labels.set(owner, {
      markPoint: {
        symbol: 'circle',
        symbolSize: 0,
        silent: true,
        label: {
          show: true,
          position: 'top',
          distance: 8,
          color: '#121e3b',
          fontSize: 12,
          formatter: valueLabelFormatter(entry.field.format, entry.field.unit, entry.series.unit),
        },
        data: points,
      },
    });
  }
  return labels;
}

function stackLabelGroups(
  props: BarChartProps,
  shown: number[],
  declaredEntries: readonly BarSeriesEntry[],
): number[][] {
  if (!props.stacked) {
    return shown.map((index): number[] => [index]);
  }
  const groups = new Map<string, number[]>();
  for (const index of shown) {
    const key = declaredEntries[index].series.role ?? 'default';
    const group = groups.get(key) ?? [];
    group.push(index);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Anchor outside the visible stack while retaining the net total, including deductions. */
interface StackTotalPoint {
  name: string;
  coord: Array<number | string>;
  value: number;
  label: { position: ReturnType<typeof barLabelPosition> };
}

function stackTotalPoint(
  category: string,
  value: number,
  amounts: number[],
  horizontal?: boolean,
): StackTotalPoint {
  const positive = amounts.reduce((sum, amount): number => sum + Math.max(amount, 0), 0);
  const negative = amounts.reduce((sum, amount): number => sum + Math.min(amount, 0), 0);
  const end = positive > 0 ? positive : negative;
  const position = barLabelPosition(end, horizontal);
  const label: { position: 'left' | 'right' | 'top' | 'bottom' } = { position };
  return { name: category, coord: horizontal ? [end, category] : [category, end], value, label };
}

interface HorizontalValueLabels {
  nameGap: number;
  nameTextStyle: { align: 'left'; padding: number };
  axisLabel: { hideOverlap: boolean; alignMinLabel: 'left'; alignMaxLabel: 'right' };
}

/** Keep long formatted ticks inside narrow horizontal drawing areas. All data
 * remain in the series and tooltip; only colliding automatic ticks are omitted. */
function horizontalValueLabels<T extends { axisLabel?: object }>(
  axis: T,
): T & HorizontalValueLabels {
  return {
    ...axis,
    nameGap: 12,
    nameTextStyle: { align: 'left' as const, padding: 0 },
    axisLabel: {
      ...axis.axisLabel,
      hideOverlap: true,
      alignMinLabel: 'left' as const,
      alignMaxLabel: 'right' as const,
    },
  };
}

function valueLabelFormatter(
  format?: ValueFormat,
  unit?: string,
  displayUnit?: string,
  locale?: string,
): (params: unknown) => string {
  const activeLocale = currentWidgetLocale(locale);
  return (params: unknown): string => {
    const value = finiteNumber(formatterValue((params as { value?: unknown })?.value));
    if (value === undefined) {
      return '';
    }
    return formatChartNumber(value, { format, unit, displayUnit, locale: activeLocale });
  };
}

function floatingLabelLayout({
  text,
}: LabelLayoutOptionCallbackParams): { moveOverlap: 'shiftX' } | { moveOverlap?: undefined } {
  return isFloatingLabel(text) ? { moveOverlap: 'shiftX' as const } : {};
}

function isFloatingLabel(text: string): boolean {
  return text.length >= FLOATING_LABEL_MIN_LENGTH;
}

function floatingLabelStyle(color?: string): {
  color: string;
  backgroundColor: string;
  borderRadius: number;
  padding: number[];
} {
  return {
    color: color ?? '#121e3b',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 2,
    padding: [1, 3],
  };
}

/** 圆角只加在堆叠整体的"生长端"；底层色块保持直角以便连接边缘齐平。 */
function roundedCorners(props: BarChartProps): number[] {
  return props.horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
}

/** Indices refer to the original declaration, even when stackOrder changes drawing order. */
export function barSeriesOrder(props: BarChartProps): number[] {
  const indices = props.series.map((_, index): number => index);
  if (explicitChartAxes(props)) {
    return indices;
  }
  return indices.sort(
    (left, right): number =>
      (props.series[left].stackOrder ?? chartSeriesIndex(props, left)) -
        (props.series[right].stackOrder ?? chartSeriesIndex(props, right)) || left - right,
  );
}

type MixedPoint =
  | number
  | null
  | {
      value: number;
      itemStyle: { color: (typeof MARKER_COLORS)[keyof typeof MARKER_COLORS] };
      label?: undefined;
    }
  | { value: number; label: { position: 'top' | 'bottom' }; itemStyle?: undefined };

type MixedSeries = {
  type: 'bar' | 'line';
  name: string;
  yAxisIndex: number;
  itemStyle: { color?: string };
  symbol?: string;
  showSymbol?: true;
  showAllSymbol?: true;
  label?: ReturnType<typeof pointValueLabel>;
  labelLayout?: ReturnType<typeof valueLabelLayout>;
  tooltip: { valueFormatter: (value: unknown) => string };
  data: MixedPoint[];
} & ({ connectNulls: false } | { barWidth: number });

function mixedValueLabels(
  series: BarSeriesEntry['series'],
  field: BarSeriesEntry['field'],
  rows: readonly Row[],
): Pick<MixedSeries, 'label' | 'labelLayout' | 'showAllSymbol'> {
  return {
    label: pointValueLabel(field.format, field.missingText, field.unit, series.unit),
    labelLayout: valueLabelLayout(
      rows.map((row): number | undefined => finiteNumber(field.read(row))),
      series.kind === 'line',
    ),
    ...(series.kind === 'line' ? { showAllSymbol: true } : {}),
  };
}

/** 显式系列只翻译封闭角色和轴声明；不接受外部 ECharts option。 */
function mixedOption(
  data: MainDataSlots,
  props: BarChartProps,
  palette?: ColorList,
): EChartsOption {
  const activeLocale = currentWidgetLocale();
  const rows = slotRows(data.main);
  const entries = props.series.map(
    (series): Pick<BarSeriesEntry, 'series' | 'field'> => ({
      series,
      field: resolveBarSeriesValue(series, data, props.emptyBehavior),
    }),
  );
  const axis = (name: 'primary' | 'secondary'): ReturnType<typeof formattedValueAxis> => {
    const fields = entries
      .filter(({ series }): boolean => (series.axis ?? 'primary') === name)
      .map(({ field, series }): AxisField => chartAxisField(field, rows, series.unit));
    return formattedValueAxis(fields);
  };
  return {
    color: [...(palette ?? CHART_PALETTE)],
    grid: GRID,
    legend: { top: 0, left: 0 },
    tooltip: chartTooltip(entries, props.echartsOption?.tooltip),
    xAxis: {
      type: 'category',
      data: barCategories(data, props, rows),
      ...categoryLabelOption(props.categoryLabels, props.showValueLabels),
    },
    yAxis: props.dualAxis
      ? [axis('primary'), alignedSecondaryAxis(axis('secondary'))]
      : axis('primary'),
    series: entries.map((entry, index): MixedSeries => {
      const { series, field } = entry;
      const markerColorRule =
        series.kind === 'line' && 'markerColorRule' in series ? series.markerColorRule : undefined;
      return {
        type: series.kind ?? 'bar',
        name: seriesDisplayName(series.label ?? field.label, series.unit),
        yAxisIndex: chartSeriesAxis(props, index),
        itemStyle: { color: chartSeriesColor(props, index, palette) },
        ...(series.kind === 'line' ? { connectNulls: false } : { barWidth: DEFAULT_BAR_WIDTH }),
        ...(markerColorRule ? { symbol: 'circle', showSymbol: true, showAllSymbol: true } : {}),
        ...(props.showValueLabels ? mixedValueLabels(series, field, rows) : {}),
        tooltip: {
          valueFormatter: (value: unknown): string =>
            seriesTooltipValue(entry, value, activeLocale),
        },
        data: rows.map((row): MixedPoint => {
          const value = finiteNumber(field.read(row));
          if (value === undefined) {
            return null;
          }
          if (markerColorRule) {
            const color = markerColorRule[value < 0 ? 'negative' : 'nonNegative'];
            return { value, itemStyle: { color: MARKER_COLORS[color] } };
          }
          if (props.showValueLabels && series.kind !== 'line') {
            return { value, label: { position: value < 0 ? 'bottom' : 'top' } };
          }
          return value;
        }),
      };
    }),
  };
}

function barAxisIndex(
  props: BarChartProps,
  index: number,
):
  | { xAxisIndex?: undefined; yAxisIndex?: undefined }
  | { xAxisIndex: number; yAxisIndex?: undefined }
  | { xAxisIndex?: undefined; yAxisIndex: number } {
  const axis = chartSeriesAxis(props, index);
  if (!axis) {
    return {};
  }
  return props.horizontal ? { xAxisIndex: axis } : { yAxisIndex: axis };
}
