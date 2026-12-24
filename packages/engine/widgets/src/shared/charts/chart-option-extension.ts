import { chartOptionErrorsFor, type ExtensibleChartType } from '@metriccanvas/page/internal';
import type { EChartsOption } from 'echarts';
import { debugWarn } from '../contexts/debug-warnings';

export const CHART_OPTION_PATHS = Symbol('metriccanvas.chartOptionPaths');
export interface ChartDiagnostic {
  componentId: string;
  componentType: ExtensibleChartType;
  path: string;
}
export type ChartStage = 'build' | 'validate' | 'merge' | 'layout' | 'init' | 'apply' | 'resize';
export interface ChartSource {
  base?: EChartsOption;
  extended?: EChartsOption;
  diagnostic?: ChartDiagnostic;
  failure?: { stage: ChartStage; cause: unknown; path?: string };
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Copies ordinary option trees while retaining the engine's internal formatter functions. */
export function copyChartOption<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(copyChartOption) as T;
  }
  if (!record(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]): [string, unknown] => [key, copyChartOption(child)]),
  ) as T;
}

function mergeObject(base: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const next = record(base) ? copyChartOption(base) : {};
  for (const [key, value] of Object.entries(patch)) {
    next[key] = record(value) ? mergeObject(next[key], value) : copyChartOption(value);
  }
  return next;
}

const LEGEND_ANCHOR_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['right', 'left'],
  ['left', 'right'],
  ['bottom', 'top'],
  ['top', 'bottom'],
];

function hasExplicitAnchor(patch: Record<string, unknown>, key: string): boolean {
  return (
    Object.hasOwn(patch, key) &&
    patch[key] !== undefined &&
    patch[key] !== null &&
    patch[key] !== 'auto'
  );
}

/** 仅覆盖对侧锚点时清掉引擎默认图例遗留的同轴锚点，避免 ECharts 因 left/top 优先而忽略 right/bottom。 */
function mergeLegendOption(
  baseLegend: unknown,
  patchLegend: Record<string, unknown>,
): Record<string, unknown> {
  const merged = mergeObject(baseLegend, patchLegend);
  for (const [declared, opposite] of LEGEND_ANCHOR_PAIRS) {
    if (hasExplicitAnchor(patchLegend, declared) && !Object.hasOwn(patchLegend, opposite)) {
      delete merged[opposite];
    }
  }
  return merged;
}

/** Collection patches preserve the engine's identities and data; all other arrays replace. */
export function mergeChartOption(
  base: EChartsOption,
  patch: Record<string, unknown>,
  seriesOrder?: readonly number[],
): EChartsOption {
  const next = mergeObject(
    base,
    Object.fromEntries(
      Object.entries(patch).filter(
        ([key]): boolean => !['series', 'xAxis', 'yAxis', 'legend'].includes(key),
      ),
    ),
  );
  if (Object.hasOwn(patch, 'legend')) {
    next.legend = record(patch.legend)
      ? mergeLegendOption(base.legend, patch.legend)
      : copyChartOption(patch.legend);
  }
  for (const key of ['series', 'xAxis', 'yAxis'] as const) {
    if (!Object.hasOwn(patch, key)) {
      continue;
    }
    const value = base[key];
    let entries: unknown[];
    if (value === undefined) {
      entries = [];
    } else {
      entries = Array.isArray(value) ? value : [value];
    }
    const patches: readonly unknown[] = Array.isArray(patch[key]) ? patch[key] : [patch[key]];
    const merged = entries.map((entry, index): unknown => {
      const candidate = patches[key === 'series' ? (seriesOrder?.[index] ?? index) : index];
      return record(candidate) ? mergeObject(entry, candidate) : copyChartOption(entry);
    });
    next[key] = Array.isArray(value) ? merged : merged[0];
  }
  return next as EChartsOption;
}

/** Called inside a reactive derivation: failures become values, never escape before the host can recover. */
export function chartSource(
  build: () => EChartsOption,
  props: Record<string, unknown>,
  diagnostic: ChartDiagnostic,
  seriesOrder?: readonly number[],
): ChartSource {
  let base: EChartsOption;
  try {
    base = build();
  } catch (cause) {
    return { diagnostic, failure: { stage: 'build', cause } };
  }
  if (!Object.hasOwn(props, 'echartsOption') || props.echartsOption === undefined) {
    return { base, diagnostic };
  }
  const errors = chartOptionErrorsFor(diagnostic.componentType, props, diagnostic.path);
  if (errors.length > 0) {
    return { diagnostic, failure: { stage: 'validate', path: errors[0].path, cause: errors } };
  }
  try {
    return {
      base,
      extended: mergeChartOption(base, props.echartsOption as Record<string, unknown>, seriesOrder),
      diagnostic,
    };
  } catch (cause) {
    return { base, diagnostic, failure: { stage: 'merge', cause } };
  }
}

export function logChartFailure(
  source: ChartSource,
  stage: ChartStage,
  cause: unknown,
  degraded: boolean,
  path?: string,
): void {
  let code: 'CHART_OPTION_DEGRADED' | 'CHART_OPTION_INVALID' | 'CHART_RENDER_FAILED';
  if (degraded) {
    code = 'CHART_OPTION_DEGRADED';
  } else {
    code = stage === 'validate' ? 'CHART_OPTION_INVALID' : 'CHART_RENDER_FAILED';
  }
  const details = {
    code,
    ...source.diagnostic,
    stage,
    path: path ?? source.diagnostic?.path ?? '/props/echartsOption',
    cause,
  };
  if (degraded) {
    debugWarn(`[MetricCanvas][${code}] 自定义图表配置失败，回退基础配置`, details);
  } else {
    debugWarn(`[MetricCanvas][${code}] 图表绘制失败`, details);
  }
}
