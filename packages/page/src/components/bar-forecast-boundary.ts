import { fieldName } from '../fields/field';
import type { BarChartProps } from '../page';
import type { Row } from '../query/snapshot';

export interface BarForecastBoundaryIssue {
  rowIndex: number;
  field: string;
  /** Constants belong to the series declaration, not to an input row's fields. */
  seriesIndex?: number;
  message: string;
}

/**
 * 以报告采集时间所在月为边界，保证实际与预测柱不跨越时间语义。
 * 仅对“N月”类别和显式 actual/forecast role 生效；其他柱图不受影响。
 */
export function barForecastBoundaryIssues(
  props: BarChartProps,
  rows: ReadonlyArray<Row>,
  capturedAt: string,
): BarForecastBoundaryIssue[] {
  const capturedMonth = reportMonth(capturedAt);
  if (capturedMonth === undefined) {
    return [];
  }

  const categoryField = fieldName(props.categoryField);
  const issues: BarForecastBoundaryIssue[] = [];
  rows.forEach((row, rowIndex): void => {
    const month = categoryMonth(row[categoryField]);
    if (month === undefined) {
      return;
    }
    props.series.forEach((series, seriesIndex): void => {
      if (!series.role) {
        return;
      }
      const field = series.field === undefined ? 'value' : fieldName(series.field);
      const value = series.field === undefined ? series.value : row[field];
      if (value === null) {
        return;
      }
      if (series.role === 'forecast' && month <= capturedMonth) {
        issues.push({
          ...(series.field === undefined ? { seriesIndex } : {}),
          rowIndex,
          field,
          message: `${month}月为统计月及之前不得提供预测系列 ${field}`,
        });
      }
      if (series.role === 'actual' && month > capturedMonth) {
        issues.push({
          ...(series.field === undefined ? { seriesIndex } : {}),
          rowIndex,
          field,
          message: `${month}月为统计月之后不得提供实际系列 ${field}`,
        });
      }
    });
  });
  return issues;
}

function reportMonth(capturedAt: string): number | undefined {
  const match = /^\d{4}-(?<month>\d{2})-/u.exec(capturedAt);
  if (!match?.groups) {
    return undefined;
  }
  const month = Number(match.groups.month);
  return month >= 1 && month <= 12 ? month : undefined;
}

function categoryMonth(value: Row[string]): number | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = /^(?<month>\d{1,2})月$/u.exec(value.trim());
  if (!match?.groups) {
    return undefined;
  }
  const month = Number(match.groups.month);
  return month >= 1 && month <= 12 ? month : undefined;
}
