import type { BarChartProps } from '../page';
import type { TypedError } from '../errors';

function isUnsupportedAverageTarget(
  props: BarChartProps,
  series: BarChartProps['series'][number],
): boolean {
  if (props.stacked || props.variant) {
    return true;
  }
  return series.role !== undefined || series.kind === 'line';
}

/** Averaging is a declared field-series operation, never a category or source row. */
export function checkBarAverage(props: BarChartProps, path: string, errors: TypedError[]): void {
  props.series.forEach((series, index): void => {
    if (!('aggregate' in series) || series.aggregate === undefined) {
      return;
    }
    if (isUnsupportedAverageTarget(props, series)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/series/${index}/aggregate`,
        message: '前端均值仅支持普通柱系列，不支持折线、堆叠或预测',
      });
    }
  });
}
