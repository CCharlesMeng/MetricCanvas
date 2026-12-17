import type { EChartsOption } from 'echarts';
import { appendDisplayUnit } from '../formatting/display-unit';
import type { FieldValue, ValueFormat } from '@metriccanvas/page/internal';
import { currentWidgetLocale } from '../contexts/locale-context';
import { formatValue } from '../formatting/value-format';
import { numericAxisPresentation, type AxisField } from './chart-axis-presentation';

/**
 * 直角坐标系图表共用的 ECharts option 片段。
 * 只放被两个以上图表目录消费的部分,单一图表私有的构造留在各自的 options.ts。
 */

/** 与统一运行时根字体栈保持一致的图表字体。 */
export const CHART_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

/** 为 ECharts 配置补齐默认字体与字号，保留用户显式声明的 textStyle 子项。 */
export function withChartTextStyle(option: EChartsOption): EChartsOption {
  const existing =
    option.textStyle != null && typeof option.textStyle === 'object' ? option.textStyle : undefined;
  return {
    ...option,
    textStyle: {
      ...existing,
      fontFamily: existing?.fontFamily ?? CHART_FONT_FAMILY,
      fontSize: existing?.fontSize ?? 12,
    },
  };
}

/** 绘图区内边距 */
export const GRID = {
  left: 8,
  right: 12,
  top: 28,
  bottom: 4,
  containLabel: false,
  outerBoundsMode: 'same',
  outerBoundsContain: 'all',
} as const;

/**
 * 业务图表默认色板(ECharts 默认七色)。
 * 柱状图 role 着色与折线面积渐变共用,单一真源,不得在组件目录内复制。
 */
export const CHART_PALETTE = [
  '#5470c6',
  '#91cc75',
  '#fac858',
  '#ee6666',
  '#73c0de',
  '#3ba272',
  '#fc8452',
] as const;

/** 柱、线与混合图的数值入口：显式格式优先，缺省最多两位小数。 */
export function formatChartNumber(
  value?: FieldValue,
  {
    format,
    missingText,
    unit,
    displayUnit,
    locale,
  }: {
    format?: ValueFormat;
    missingText?: string;
    unit?: string;
    displayUnit?: string;
    locale?: string;
  } = {},
): string {
  const activeLocale = currentWidgetLocale(locale);
  return appendDisplayUnit(
    formatValue(value, format ?? 'number-2', missingText, {
      unit,
      displayUnit,
      locale: activeLocale,
    }),
    value,
    displayUnit,
    format,
    activeLocale,
  );
}

interface AxisFormatHolder {
  format?: ValueFormat | AxisField;
  dualAxis?: boolean;
}
type AxisFormat = AxisFormatHolder['format'];

type NumericAxis = ReturnType<typeof numericAxisPresentation>;
type ValueAxis = Omit<NumericAxis, 'axisLabel'> & {
  type: 'value';
  axisLabel: NumericAxis['axisLabel'] | { show: boolean };
  axisTick?: { show: boolean };
  axisLine?: { show: boolean };
  nameTextStyle: { align: 'right'; padding: number[] };
};

interface SecondaryAxis {
  nameTextStyle: { align: 'left'; padding: number[] };
  alignTicks: boolean;
  splitLine: { show: boolean };
}

/** 双轴:第二个及之后的指标走右轴;单轴时只留左轴 */
export function dualOrSingleAxis(
  dualAxis: AxisFormatHolder['dualAxis'],
  metricCount: number,
  hideAxis = false,
  formats: AxisFormat[] = [],
): ValueAxis | ValueAxis[] {
  if (dualAxis && metricCount > 1) {
    return [
      formattedValueAxis(formats.slice(0, 1), hideAxis),
      alignedSecondaryAxis(formattedValueAxis(formats.slice(1), hideAxis)),
    ];
  }
  return formattedValueAxis(formats, hideAxis);
}

/** 副数值轴跟随主轴刻度，只由主轴绘制网格线。保留轴格式与单位。 */
export function alignedSecondaryAxis<T extends object>(axis: T): T & SecondaryAxis {
  return {
    ...axis,
    nameTextStyle: { align: 'left' as const, padding: [0, 0, 0, 8] },
    alignTicks: true,
    splitLine: { show: false },
  };
}

/** All numeric chart branches share the same format consensus and hidden-axis policy. */
export function formattedValueAxis(group: AxisFormat[], hideAxis = false): ValueAxis {
  // One axis has one scale. Mixed formats use basic two-decimal ticks rather than choosing
  // the first series' unit for unrelated values on that axis.
  const fields = group.map(
    (item): AxisField => (typeof item === 'object' && !('type' in item) ? item : { format: item }),
  );
  return {
    type: 'value' as const,
    ...numericAxisPresentation(fields),
    nameTextStyle: { align: 'right' as const, padding: [0, 8, 0, 0] },
    ...(hideAxis
      ? {
          name: '',
          axisLabel: { show: false },
          axisTick: { show: false },
          axisLine: { show: false },
        }
      : {}),
  };
}

/** ECharts 回调载荷(标量或 { value })→ 可交给 formatValue 的标量 */
export function formatterValue(value: unknown): string | number | null | undefined {
  if (typeof value === 'string' || typeof value === 'number' || value == null) {
    return value;
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  const candidate = (value as { value?: unknown }).value;
  return typeof candidate === 'string' || typeof candidate === 'number' || candidate == null
    ? candidate
    : undefined;
}

type WindowAxis =
  | { yAxisIndex: number; xAxisIndex?: undefined }
  | { xAxisIndex: number; yAxisIndex?: undefined };
type WindowSlider = { type: 'slider' } & (
  | { right: number; width: number }
  | { bottom: number; height: number }
);
type WindowControl = WindowAxis &
  (WindowSlider | { type: 'inside' }) & {
    startValue: number;
    endValue: number;
    filterMode: 'none';
  };

type CategoryWindow = { dataZoom?: undefined } | { dataZoom: WindowControl[] };

/** Window categories without discarding any result rows. */
export function categoryWindow(count: number, horizontal = false): CategoryWindow {
  if (count <= 20) {
    return {};
  }
  const axis = horizontal ? { yAxisIndex: 0 } : { xAxisIndex: 0 };
  return {
    dataZoom: [
      {
        type: 'slider' as const,
        ...axis,
        startValue: 0,
        endValue: 19,
        filterMode: 'none' as const,
        ...(horizontal ? { right: 0, width: 16 } : { bottom: 0, height: 18 }),
      },
      {
        type: 'inside' as const,
        ...axis,
        startValue: 0,
        endValue: 19,
        filterMode: 'none' as const,
      },
    ],
  };
}
