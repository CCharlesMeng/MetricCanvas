import { ownEntry, type FieldBinding, type Row } from '@metriccanvas/page/internal';
import type { MainDataSlots } from '../component-data';
import { resolveField, type ResolvedField } from '../component-data';
import { debugWarn } from '../contexts/debug-warnings';
import { formatRowFieldValue } from '../formatting/field-presentation';
import type { ChartDiagnostic } from './chart-option-extension';

export interface GroupedChartSeriesItem {
  name: string;
  rows: Array<Row | undefined>;
}

export interface GroupedChartRows {
  categories: string[];
  series: GroupedChartSeriesItem[];
  duplicateCount: number;
}

function groupingKey(row: Row, field: ResolvedField, formatted: string): string {
  const raw = ownEntry(row, field.field);
  if (raw === null || raw === undefined) {
    return `fallback:${formatted}`;
  }
  return JSON.stringify(raw);
}

function indexKey(map: Map<string, number>, labels: string[], key: string, label: string): number {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const next = labels.length;
  map.set(key, next);
  labels.push(label);
  return next;
}

/**
 * 将单源长表按 (axisField, seriesField) 首次出现顺序分组投影为矩阵：
 * - X 轴/类目去重，保留首次出现顺序；
 * - 系列按 seriesField 取值动态拆分；
 * - 同一 (axis, series) 重复行保留首次出现值，并输出脱值诊断告警。
 */
export function groupChartRows(
  rows: readonly Row[],
  data: MainDataSlots,
  axisBinding: FieldBinding,
  seriesBinding: FieldBinding,
  diagnostic?: Pick<ChartDiagnostic, 'componentId' | 'componentType'>,
): GroupedChartRows {
  const axis = resolveField(axisBinding, data);
  const group = resolveField(seriesBinding, data);
  const fmtOptions = { displayDictionaries: data.main.displayDictionaries };
  const categories: string[] = [];
  const categoryIndex = new Map<string, number>();
  const seriesNames: string[] = [];
  const seriesIndex = new Map<string, number>();
  const cells = new Map<string, Row>();
  let duplicateCount = 0;

  for (const row of rows) {
    const xLabel = formatRowFieldValue(row, axis, fmtOptions);
    const xIdx = indexKey(categoryIndex, categories, groupingKey(row, axis, xLabel), xLabel);
    const sLabel = formatRowFieldValue(row, group, fmtOptions);
    const sIdx = indexKey(seriesIndex, seriesNames, groupingKey(row, group, sLabel), sLabel);
    const cellKey = `${sIdx}:${xIdx}`;
    if (cells.has(cellKey)) {
      duplicateCount += 1;
      continue;
    }
    cells.set(cellKey, row);
  }

  if (duplicateCount > 0) {
    debugWarn('[MetricCanvas] Duplicate chart seriesField grouping key; keeping first row value', {
      componentId: diagnostic?.componentId ?? 'direct-chart',
      componentType: diagnostic?.componentType ?? 'chart',
      duplicateCount,
    });
  }

  const series: GroupedChartSeriesItem[] = seriesNames.map((name, sIdx): GroupedChartSeriesItem => ({
    name,
    rows: categories.map((_, xIdx): Row | undefined => cells.get(`${sIdx}:${xIdx}`)),
  }));
  return { categories, series, duplicateCount };
}
