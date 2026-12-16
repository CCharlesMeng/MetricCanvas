import type { CategoryLabels, ValueFormat } from '@metriccanvas/page/internal';
import type {
  EChartsOption,
  GridComponentOption,
  LegendComponentOption,
  LabelLayoutOptionCallbackParams,
} from 'echarts';
import { currentWidgetLocale } from '../contexts/locale-context';
import { finiteNumber } from '../formatting/value-format';
import { CHART_FONT_FAMILY, formatChartNumber, formatterValue } from './chart-option';
import { format } from './echarts-runtime';

type CategoryAxisLabel = {
  margin?: number;
  rotate?: number;
  interval?: number;
  hideOverlap?: boolean;
  showMinLabel?: boolean;
  showMaxLabel?: boolean;
};

type PointValueLabel = {
  show: boolean;
  position: 'top';
  distance: number;
  color: string;
  fontSize: number;
  formatter: (params: unknown) => string;
};

type ValueLabelPosition = {
  hideOverlap: boolean;
  verticalAlign: 'middle';
  align: 'center';
  x: number;
  y: number;
};

export function categoryLabelOption(
  labels?: CategoryLabels,
  showValues = false,
): { axisLabel?: undefined } | { axisLabel: CategoryAxisLabel } {
  if (!labels && !showValues) {
    return {};
  }
  return {
    axisLabel: {
      ...(labels?.mode === 'all'
        ? { interval: 0, hideOverlap: false, showMinLabel: true, showMaxLabel: true }
        : {}),
      ...(labels?.rotate !== undefined ? { rotate: labels.rotate } : {}),
      ...(showValues ? { margin: 26 } : {}),
    },
  };
}

export function pointValueLabel(
  valueFormat?: ValueFormat,
  missingText?: string,
  unit?: string,
  displayUnit?: string,
  locale?: string,
): PointValueLabel {
  const activeLocale = currentWidgetLocale(locale);
  return {
    show: true,
    position: 'top' as const,
    distance: 5,
    color: '#191919',
    fontSize: 12,
    formatter: (params: unknown): string => {
      const value = finiteNumber(formatterValue(params));
      return value === undefined
        ? ''
        : formatChartNumber(value, {
            format: valueFormat,
            missingText,
            unit,
            displayUnit,
            locale: activeLocale,
          });
    },
  };
}

export const VALUE_LABEL_LAYOUT = { hideOverlap: false };

/** Keep dense labels at their own bar end/node; never move them into distant lanes. */
export function valueLabelLayout(
  values: Array<number | null | undefined>,
  line = false,
  horizontal = false,
): typeof VALUE_LABEL_LAYOUT | ((params: LabelLayoutOptionCallbackParams) => ValueLabelPosition) {
  if (values.length <= 20 || horizontal) {
    return VALUE_LABEL_LAYOUT;
  }
  return (params: LabelLayoutOptionCallbackParams): ValueLabelPosition => {
    const below = !line && (values[params.dataIndex ?? 0] ?? 0) < 0;
    return {
      hideOverlap: false,
      verticalAlign: 'middle' as const,
      align: 'center' as const,
      x: params.rect.x + (params.rect.width / 2),
      y: below ? params.rect.y + params.rect.height + 10 : params.rect.y - 10,
    };
  };
}

/** Geometry only. Uses ECharts text metrics and the current drawing box, never business metadata. */
export function cartesianFrame(
  option: EChartsOption,
  width: number,
  expand: boolean,
  height = 0,
): { option: EChartsOption; minHeight: number | undefined } {
  const grid = first(option.grid) ?? {};
  const { legend, legendHeight } = resolveLegendFrame(option, width);
  const numericAxes = [...array(option.xAxis), ...array(option.yAxis)].filter(
    (axis): boolean => axis.type !== 'category',
  );
  const axisNameSpace = numericAxes.some((axis): string | undefined => axis.name) ? 20 : 0;
  let topGap = 8;
  if (expand) {
    topGap = 24;
  } else if (legendHeight > 0) {
    topGap = 12;
  }
  const top = Math.max(number(grid.top, height), legendHeight + axisNameSpace + topGap);
  const labelSpace = categoryLabelSpace(option);
  const fittedGrid: GridComponentOption = {
    ...grid,
    top,
    ...numericXAxisSpace(option, grid, width),
    ...(expand
      ? {
          left: Math.max(number(grid.left, width), 24),
          right: Math.max(
            number(grid.right, width),
            36,
            ...array(option.xAxis).map((axis): number =>
              axis.name ? textWidth(String(axis.name)) + 20 : 0,
            ),
          ),
        }
      : {}),
  };
  return {
    option: { ...option, ...(legend !== undefined ? { legend } : {}), grid: fittedGrid },
    minHeight: expand
      ? top +
        Math.max(
          220,
          ...array(option.yAxis).map((axis): number =>
            axis.type === 'category' ? (axis.data?.length ?? 0) * 18 : 0,
          ),
        ) +
        labelSpace +
        number(grid.bottom, height)
      : undefined,
  };
}

function resolveLegendFrame(
  option: EChartsOption,
  width: number,
): { legend: EChartsOption['legend']; legendHeight: number } {
  const legend = first(option.legend);
  if (!legend || legend.show === false) {
    return { legend: option.legend, legendHeight: 0 };
  }
  const names = legendNames(option, legend);
  const rows = legendRows(legend, names, width);
  if (rows > 2 && legend.type === undefined) {
    const scrolled: LegendComponentOption = { ...legend, type: 'scroll' };
    return {
      legend: Array.isArray(option.legend) ? [scrolled, ...option.legend.slice(1)] : scrolled,
      legendHeight: 24,
    };
  }
  return { legend: option.legend, legendHeight: rows * 24 };
}

function legendItemName(item: unknown): string | undefined {
  if (typeof item === 'string') {
    return item;
  }
  if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') {
    return item.name;
  }
  return undefined;
}

function legendNames(option: EChartsOption, legend: LegendComponentOption): string[] {
  const series = array(option.series);
  return [
    ...new Set(
      (legend.data ?? series.map((item): string | number | undefined => item.name))
        .map(legendItemName)
        .filter((name): name is string => typeof name === 'string'),
    ),
  ];
}

function categoryLabelSpace(option: EChartsOption): number {
  const categories = [...array(option.xAxis), ...array(option.yAxis)].filter(
    (axis): boolean => axis.type === 'category',
  );
  let labelSpace = 28;
  for (const axis of categories) {
    const rotate = (Math.abs(axis.axisLabel?.rotate ?? 0) * Math.PI) / 180;
    const longest = Math.max(
      0,
      ...('data' in axis ? (axis.data ?? []) : []).map((item): number =>
        textWidth(
          typeof item === 'object' && item !== null && 'value' in item
            ? String(item.value)
            : String(item),
        ),
      ),
    );
    labelSpace = Math.max(
      labelSpace,
      Math.ceil(
        (longest * Math.sin(rotate)) + (12 * Math.cos(rotate)) + (axis.axisLabel?.margin ?? 8) + 12,
      ),
    );
  }
  return labelSpace;
}

function textWidth(text: string): number {
  return format.getTextRect(text, `12px ${CHART_FONT_FAMILY}`).width;
}

/** A horizontal value-axis name extends past the grid even in the normal category window. */
function numericXAxisSpace(
  option: EChartsOption,
  grid: GridComponentOption,
  width: number,
): { right?: undefined } | { right: number } {
  const names = array(option.xAxis).filter(
    (axis): string | false | undefined => axis.type !== 'category' && axis.name,
  );
  if (!names.length) {
    return {};
  }
  return {
    right: Math.max(
      number(grid.right, width),
      ...names.map((axis): number => textWidth(String(axis.name)) + 20),
    ),
  };
}
function number(value: unknown, size: number): number {
  if (typeof value === 'number') {
    return value;
  }
  return typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value)
    ? (parseFloat(value) * size) / 100
    : 0;
}
function array<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}
function first<T>(value: T | T[] | undefined): T | undefined {
  return array(value)[0];
}

function legendRows(legend: LegendComponentOption, names: string[], width: number): number {
  if (legend.type === 'scroll') {
    return 1;
  }
  const available = Math.max(80, width - 32);
  let rows = 1;
  let used = 0;
  for (const name of names) {
    const item = (legend.itemWidth ?? 25) + 5 + textWidth(name) + (legend.itemGap ?? 10);
    if (used > 0 && used + item > available) {
      rows += 1;
      used = 0;
    }
    used += item;
  }
  return rows;
}
