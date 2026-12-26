/**
 * 纯 TS 确定性图表调优糖衣算子（`chart.patch`）：
 * 将高频声明式调图意图安全编译为符合页面协议的 `props.*` 与下标对齐的 `echartsOption`，
 * 绝不修改入参对象，不改动无关组件/数据源/筛选器，并自动联动清洗、Schema 校验与 Lint。
 */
import { isRecord } from './analysis-types';
import {
  normalizeAuthoringPage,
  walkDocumentComponents,
  type PageAdjustment,
} from './authoring-tolerance';

type ExtensibleChartType = 'barChart' | 'lineChart' | 'pieChart';

function isExtensibleChart(type: unknown): type is ExtensibleChartType {
  return type === 'barChart' || type === 'lineChart' || type === 'pieChart';
}

export interface ChartLegendPatch {
  show?: boolean;
  position?: 'top' | 'bottom' | 'left' | 'right';
}

export interface ChartGridPatch {
  top?: number | string;
  bottom?: number | string;
  left?: number | string;
  right?: number | string;
  containLabel?: boolean;
}

export interface ChartXAxisPatch {
  hide?: boolean;
  min?: number | string;
  max?: number | string;
  splitNumber?: number;
  labelRotate?: number;
  labelMode?: 'auto' | 'rotate' | 'stagger';
  name?: string;
}

export interface ChartYAxisPatch {
  hide?: boolean;
  min?: number | string;
  max?: number | string;
  splitNumber?: number;
  name?: string;
  index?: 0 | 1;
}

export interface ChartSeriesStylePatch {
  match: string | number;
  color?: string;
  lineType?: 'solid' | 'dashed' | 'dotted';
  lineWidth?: number;
  barWidth?: number | string;
  barMaxWidth?: number | string;
  labelShow?: boolean;
  labelPosition?: string;
  axis?: 'primary' | 'secondary';
  kind?: 'bar' | 'line';
  format?: string;
  unit?: string;
}

export interface ChartReferenceLinePatch {
  value: number;
  label?: string;
  color?: string;
  lineType?: 'solid' | 'dashed' | 'dotted';
}

export interface ChartPiePatch {
  radius?: string | [string, string];
  center?: [string, string];
  roseType?: boolean | 'radius' | 'area';
}

export interface ChartPatchIntent {
  title?: string;
  stacked?: boolean;
  horizontal?: boolean;
  dualAxis?: boolean;
  smooth?: boolean;
  areaGradient?: boolean;
  rounded?: boolean;
  showValueLabels?: boolean;
  showPointLabels?: boolean;
  legend?: ChartLegendPatch;
  palette?: string[];
  grid?: ChartGridPatch;
  xAxis?: ChartXAxisPatch;
  yAxis?: ChartYAxisPatch;
  seriesStyles?: ChartSeriesStylePatch[];
  referenceLines?: ChartReferenceLinePatch[];
  pie?: ChartPiePatch;
  rawEchartsOption?: Record<string, unknown>;
}

export interface ChartPatchInput {
  document: Record<string, unknown>;
  componentId: string;
  patch: ChartPatchIntent;
  stripInitial?: boolean;
}

export interface ChartPatchReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

const UNSAFE_MERGE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const BOOLEAN_PROPS_BY_TYPE: Readonly<Record<ExtensibleChartType, readonly string[]>> = {
  barChart: ['stacked', 'horizontal', 'dualAxis', 'rounded', 'showValueLabels'],
  lineChart: [
    'stacked',
    'dualAxis',
    'smooth',
    'areaGradient',
    'showValueLabels',
    'showPointLabels',
  ],
  pieChart: [],
};

function errorReceipt(code: string, path: string, message: string): ChartPatchReceipt {
  return {
    status: 'error',
    data: {},
    diagnostics: [{ code, path, message }],
  };
}

function findComponentById(
  doc: Record<string, unknown>,
  componentId: string,
): { component: Record<string, unknown>; path: string } | null {
  let found: { component: Record<string, unknown>; path: string } | null = null;
  walkDocumentComponents(doc, (component, path): void => {
    if (!found && component.id === componentId) {
      found = { component, path };
    }
  });
  return found;
}

function ensureEchartsOption(props: Record<string, unknown>): Record<string, unknown> {
  if (isRecord(props.echartsOption)) {
    return props.echartsOption;
  }
  const created: Record<string, unknown> = {};
  props.echartsOption = created;
  return created;
}

function ensureOptionSeriesAt(
  option: Record<string, unknown>,
  index: number,
): Record<string, unknown> {
  if (!Array.isArray(option.series)) {
    option.series = [];
  }
  const list = option.series as unknown[];
  while (list.length <= index) {
    list.push({});
  }
  if (!isRecord(list[index])) {
    list[index] = {};
  }
  return list[index] as Record<string, unknown>;
}

function applyBooleanProps(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  patch: ChartPatchIntent,
): void {
  if (patch.title !== undefined) {
    props.title = patch.title;
  }
  const allowedKeys = BOOLEAN_PROPS_BY_TYPE[type];
  const patchRecord = patch as Record<string, unknown>;
  for (const key of allowedKeys) {
    if (typeof patchRecord[key] === 'boolean') {
      props[key] = patchRecord[key];
    }
  }
  if (
    type === 'lineChart' &&
    patch.showValueLabels === true &&
    patch.showPointLabels === undefined
  ) {
    delete props.showPointLabels;
  }
  if (
    type === 'lineChart' &&
    patch.showPointLabels === true &&
    patch.showValueLabels === undefined
  ) {
    delete props.showValueLabels;
  }
  if (type === 'barChart' && patch.showValueLabels === true) {
    delete props.showSegmentLabels;
    delete props.showStackTotalLabels;
  }
}

function applyLegendPosition(
  legendObj: Record<string, unknown>,
  position: NonNullable<ChartLegendPatch['position']>,
): void {
  delete legendObj.top;
  delete legendObj.bottom;
  delete legendObj.left;
  delete legendObj.right;
  if (position === 'top') {
    legendObj.top = 0;
    legendObj.left = 'center';
    legendObj.orient = 'horizontal';
    return;
  }
  if (position === 'bottom') {
    legendObj.bottom = 0;
    legendObj.left = 'center';
    legendObj.orient = 'horizontal';
    return;
  }
  if (position === 'left') {
    legendObj.left = 0;
    legendObj.top = 'middle';
    legendObj.orient = 'vertical';
    return;
  }
  legendObj.right = 0;
  legendObj.top = 'middle';
  legendObj.orient = 'vertical';
}

function applyLegendGridMargin(
  option: Record<string, unknown>,
  position: NonNullable<ChartLegendPatch['position']>,
): void {
  const grid: Record<string, unknown> = isRecord(option.grid) ? option.grid : {};
  const defaults: Record<NonNullable<ChartLegendPatch['position']>, [string, number]> = {
    top: ['top', 44],
    bottom: ['bottom', 44],
    left: ['left', 120],
    right: ['right', 120],
  };
  const [edge, margin] = defaults[position];
  if (grid[edge] === undefined) {
    grid[edge] = margin;
  }
  if (grid.containLabel === undefined) {
    grid.containLabel = true;
  }
  option.grid = grid;
}

function applyLegendPatch(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  legend: ChartLegendPatch,
): void {
  if (type === 'pieChart' && isRecord(props.legend)) {
    if (legend.position === 'left' || legend.position === 'right') {
      props.legend.position = legend.position;
    }
    return;
  }
  const option = ensureEchartsOption(props);
  const legendObj: Record<string, unknown> = isRecord(option.legend) ? option.legend : {};
  if (legend.show !== undefined) {
    legendObj.show = legend.show;
  }
  if (legend.position !== undefined) {
    applyLegendPosition(legendObj, legend.position);
  }
  option.legend = legendObj;
  if (type !== 'pieChart' && legend.show !== false && legend.position !== undefined) {
    applyLegendGridMargin(option, legend.position);
  }
}

function applyGridPatch(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  gridPatch: ChartGridPatch,
): void {
  if (type === 'pieChart') {
    return;
  }
  const option = ensureEchartsOption(props);
  const grid: Record<string, unknown> = isRecord(option.grid) ? option.grid : {};
  for (const key of ['top', 'bottom', 'left', 'right', 'containLabel'] as const) {
    if (gridPatch[key] !== undefined) {
      grid[key] = gridPatch[key];
    }
  }
  option.grid = grid;
}

function clampRotate(value: number): number {
  return Math.max(-90, Math.min(90, value));
}

function resolveCategoryLabelRotate(
  xAxis: ChartXAxisPatch,
  existingRotate: unknown,
): number | undefined {
  if (xAxis.labelRotate !== undefined) {
    return clampRotate(xAxis.labelRotate);
  }
  if (xAxis.labelMode === 'rotate') {
    return typeof existingRotate === 'number' ? clampRotate(existingRotate) : 30;
  }
  return typeof existingRotate === 'number' ? clampRotate(existingRotate) : undefined;
}

function applyCategoryLabelPatch(props: Record<string, unknown>, xAxis: ChartXAxisPatch): void {
  if (xAxis.labelMode === undefined && xAxis.labelRotate === undefined) {
    return;
  }
  const existing = isRecord(props.categoryLabels) ? props.categoryLabels : {};
  const existingMode = existing.mode === 'auto' || existing.mode === 'all' ? existing.mode : 'all';
  let mode: 'auto' | 'all';
  if (xAxis.labelMode === 'auto') {
    mode = 'auto';
  } else if (xAxis.labelMode !== undefined) {
    mode = 'all';
  } else {
    mode = existingMode;
  }
  const next: Record<string, unknown> = { mode };
  const rotate = resolveCategoryLabelRotate(xAxis, existing.rotate);
  if (rotate !== undefined) {
    next.rotate = rotate;
  }
  props.categoryLabels = next;
}

function applyXAxisPatch(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  xAxis: ChartXAxisPatch,
): void {
  if (type === 'pieChart') {
    return;
  }
  applyCategoryLabelPatch(props, xAxis);
  const updates: Record<string, unknown> = {};
  if (xAxis.hide !== undefined) {
    updates.show = !xAxis.hide;
  }
  for (const key of ['min', 'max', 'splitNumber', 'name'] as const) {
    if (xAxis[key] !== undefined) {
      updates[key] = xAxis[key];
    }
  }
  if (Object.keys(updates).length === 0) {
    return;
  }
  const option = ensureEchartsOption(props);
  const existing = isRecord(option.xAxis) ? option.xAxis : {};
  option.xAxis = { ...existing, ...updates };
}

function toYAxisArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  return isRecord(raw) ? [raw] : [];
}

function assignYAxisEntry(
  option: Record<string, unknown>,
  updates: Record<string, unknown>,
  index?: 0 | 1,
): void {
  if (index === 1 || Array.isArray(option.yAxis)) {
    const arr = toYAxisArray(option.yAxis);
    const targetIdx = index ?? 0;
    while (arr.length <= targetIdx) {
      arr.push({});
    }
    const base = isRecord(arr[targetIdx]) ? arr[targetIdx] : {};
    arr[targetIdx] = { ...base, ...updates };
    option.yAxis = arr;
    return;
  }
  const existing = isRecord(option.yAxis) ? option.yAxis : {};
  option.yAxis = { ...existing, ...updates };
}

function applyYAxisPatch(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  yAxis: ChartYAxisPatch,
): void {
  if (type === 'pieChart') {
    return;
  }
  const updates: Record<string, unknown> = {};
  if (yAxis.hide !== undefined) {
    if (type === 'lineChart' && yAxis.index === undefined) {
      props.hideYAxis = yAxis.hide;
    } else {
      updates.show = !yAxis.hide;
    }
  }
  for (const key of ['min', 'max', 'splitNumber', 'name'] as const) {
    if (yAxis[key] !== undefined) {
      updates[key] = yAxis[key];
    }
  }
  if (Object.keys(updates).length === 0) {
    return;
  }
  assignYAxisEntry(ensureEchartsOption(props), updates, yAxis.index);
}

function seriesFieldName(seriesItem: Record<string, unknown>): string | undefined {
  if (typeof seriesItem.field === 'string') {
    return seriesItem.field;
  }
  if (isRecord(seriesItem.field) && typeof seriesItem.field.field === 'string') {
    return seriesItem.field.field;
  }
  return undefined;
}

function resolveSeriesIndex(seriesList: readonly unknown[], match: string | number): number {
  if (typeof match === 'number') {
    return Number.isInteger(match) && match >= 0 && match < seriesList.length ? match : -1;
  }
  return seriesList.findIndex((entry): boolean => {
    if (!isRecord(entry)) {
      return false;
    }
    return seriesFieldName(entry) === match || entry.label === match;
  });
}

function applySeriesPropPatch(
  type: 'barChart' | 'lineChart',
  seriesItem: Record<string, unknown>,
  style: ChartSeriesStylePatch,
): void {
  if (type === 'barChart') {
    if (style.kind !== undefined) {
      seriesItem.kind = style.kind;
    }
    if (style.axis !== undefined) {
      seriesItem.axis = style.axis;
    }
  }
  if (style.unit !== undefined) {
    seriesItem.unit = style.unit;
  }
  if (style.format === undefined) {
    return;
  }
  if (typeof seriesItem.field === 'string') {
    seriesItem.field = { field: seriesItem.field, format: style.format };
    return;
  }
  if (isRecord(seriesItem.field) && typeof seriesItem.field.field === 'string') {
    seriesItem.field.format = style.format;
    return;
  }
  if ('value' in seriesItem) {
    seriesItem.format = style.format;
  }
}

function hasVisualSeriesStyle(style: ChartSeriesStylePatch): boolean {
  return (
    style.color !== undefined ||
    style.lineType !== undefined ||
    style.lineWidth !== undefined ||
    style.barWidth !== undefined ||
    style.barMaxWidth !== undefined ||
    style.labelShow !== undefined ||
    style.labelPosition !== undefined
  );
}

function mergeRecordKey(
  target: Record<string, unknown>,
  key: string,
  patch: Record<string, unknown>,
): void {
  const existing = isRecord(target[key]) ? target[key] : {};
  target[key] = { ...existing, ...patch };
}

function applySeriesLineVisualStyle(
  optionSeries: Record<string, unknown>,
  isLine: boolean,
  style: ChartSeriesStylePatch,
): void {
  const lineUpdates: Record<string, unknown> = {};
  if (isLine && style.color !== undefined) {
    lineUpdates.color = style.color;
  }
  if (style.lineType !== undefined) {
    lineUpdates.type = style.lineType;
  }
  if (style.lineWidth !== undefined) {
    lineUpdates.width = style.lineWidth;
  }
  if (Object.keys(lineUpdates).length > 0) {
    mergeRecordKey(optionSeries, 'lineStyle', lineUpdates);
  }
}

function applySeriesLabelVisualStyle(
  optionSeries: Record<string, unknown>,
  style: ChartSeriesStylePatch,
): void {
  const labelUpdates: Record<string, unknown> = {};
  if (style.labelShow !== undefined) {
    labelUpdates.show = style.labelShow;
  }
  if (style.labelPosition !== undefined) {
    labelUpdates.position = style.labelPosition;
  }
  if (Object.keys(labelUpdates).length > 0) {
    mergeRecordKey(optionSeries, 'label', labelUpdates);
  }
}

function applySeriesVisualStyle(
  type: 'barChart' | 'lineChart',
  seriesItem: Record<string, unknown>,
  optionSeries: Record<string, unknown>,
  style: ChartSeriesStylePatch,
): void {
  if (style.color !== undefined) {
    mergeRecordKey(optionSeries, 'itemStyle', { color: style.color });
  }
  applySeriesLineVisualStyle(
    optionSeries,
    type === 'lineChart' || seriesItem.kind === 'line',
    style,
  );
  if (style.barWidth !== undefined) {
    optionSeries.barWidth = style.barWidth;
  }
  if (style.barMaxWidth !== undefined) {
    optionSeries.barMaxWidth = style.barMaxWidth;
  }
  applySeriesLabelVisualStyle(optionSeries, style);
}

function applySeriesStylesPatch(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  styles: readonly ChartSeriesStylePatch[],
  path: string,
  adjustments: PageAdjustment[],
): void {
  if (type === 'pieChart' || !Array.isArray(props.series)) {
    return;
  }
  for (const style of styles) {
    const idx = resolveSeriesIndex(props.series, style.match);
    if (idx < 0) {
      adjustments.push({
        code: 'CHART_PATCH_SERIES_NOT_FOUND',
        path: `${path}/props/series`,
        detail: `未匹配到系列 "${String(style.match)}"，已跳过对应 seriesStyles`,
      });
      continue;
    }
    const seriesItem = props.series[idx];
    if (!isRecord(seriesItem)) {
      continue;
    }
    applySeriesPropPatch(type, seriesItem, style);
    if (hasVisualSeriesStyle(style)) {
      const targetOpt = ensureOptionSeriesAt(ensureEchartsOption(props), idx);
      applySeriesVisualStyle(type, seriesItem, targetOpt, style);
    }
  }
}

function findPrimaryAxisUnit(
  doc: Record<string, unknown>,
  component: Record<string, unknown>,
  seriesList: readonly unknown[],
): string | undefined {
  const primary = seriesList.find((item): boolean => isRecord(item) && item.axis === 'primary');
  if (!isRecord(primary)) {
    return undefined;
  }
  if (typeof primary.unit === 'string' && primary.unit.length > 0) {
    return primary.unit;
  }
  const fieldName = seriesFieldName(primary);
  const mainId =
    isRecord(component.data) && typeof component.data.main === 'string'
      ? component.data.main
      : undefined;
  if (!fieldName || !mainId || !isRecord(doc.dataSources)) {
    return undefined;
  }
  const ds = doc.dataSources[mainId];
  const fields = isRecord(ds) && isRecord(ds.fields) ? ds.fields : undefined;
  const fieldDef = fields && isRecord(fields[fieldName]) ? fields[fieldName] : undefined;
  return fieldDef && typeof fieldDef.unit === 'string' ? fieldDef.unit : undefined;
}

function buildReferenceLineSeriesEntry(
  refLine: ChartReferenceLinePatch,
  isMixedBar: boolean,
  primaryUnit?: string,
): Record<string, unknown> {
  const entry: Record<string, unknown> = { value: refLine.value };
  if (refLine.label !== undefined) {
    entry.label = refLine.label;
  }
  if (isMixedBar) {
    entry.kind = 'line';
    entry.axis = 'primary';
    if (primaryUnit) {
      entry.unit = primaryUnit;
    }
  }
  return entry;
}

function applyReferenceLineStyle(
  props: Record<string, unknown>,
  idx: number,
  refLine: ChartReferenceLinePatch,
): void {
  if (refLine.color === undefined && refLine.lineType === undefined) {
    return;
  }
  const optSeries = ensureOptionSeriesAt(ensureEchartsOption(props), idx);
  const lineUpdates: Record<string, unknown> = {};
  if (refLine.color !== undefined) {
    lineUpdates.color = refLine.color;
    mergeRecordKey(optSeries, 'itemStyle', { color: refLine.color });
  }
  if (refLine.lineType !== undefined) {
    lineUpdates.type = refLine.lineType;
  }
  mergeRecordKey(optSeries, 'lineStyle', lineUpdates);
}

function applyReferenceLinesPatch(
  doc: Record<string, unknown>,
  component: Record<string, unknown>,
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  referenceLines: readonly ChartReferenceLinePatch[],
): void {
  if (type === 'pieChart' || !Array.isArray(props.series)) {
    return;
  }
  const seriesList = props.series as unknown[];
  const isMixedBar =
    type === 'barChart' &&
    seriesList.some(
      (item): boolean => isRecord(item) && (item.kind !== undefined || item.axis !== undefined),
    );
  const primaryUnit = isMixedBar ? findPrimaryAxisUnit(doc, component, seriesList) : undefined;

  for (const refLine of referenceLines) {
    seriesList.push(buildReferenceLineSeriesEntry(refLine, isMixedBar, primaryUnit));
    applyReferenceLineStyle(props, seriesList.length - 1, refLine);
  }
}

function applyPiePatch(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  pie: ChartPiePatch,
): void {
  if (type !== 'pieChart') {
    return;
  }
  const series0 = ensureOptionSeriesAt(ensureEchartsOption(props), 0);
  if (pie.radius !== undefined) {
    series0.radius = Array.isArray(pie.radius) ? [...pie.radius] : pie.radius;
  }
  if (pie.center !== undefined) {
    series0.center = [...pie.center];
  }
  if (pie.roseType !== undefined) {
    series0.roseType = pie.roseType;
  }
}

function mergeSeriesArrays(base: unknown[], incoming: unknown[]): unknown[] {
  const result = base.map((item): unknown => structuredClone(item));
  for (let i = 0; i < incoming.length; i++) {
    const nextItem = incoming[i];
    if (i < result.length && isRecord(result[i]) && isRecord(nextItem)) {
      result[i] = deepMergeOption(result[i] as Record<string, unknown>, nextItem);
    } else {
      result[i] = structuredClone(nextItem);
    }
  }
  return result;
}

function deepMergeOption(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (UNSAFE_MERGE_KEYS.has(key)) {
      continue;
    }
    if (key === 'series' && Array.isArray(out[key]) && Array.isArray(value)) {
      out[key] = mergeSeriesArrays(out[key] as unknown[], value);
      continue;
    }
    if (isRecord(out[key]) && isRecord(value)) {
      out[key] = deepMergeOption(out[key] as Record<string, unknown>, value);
      continue;
    }
    out[key] = structuredClone(value);
  }
  return out;
}

function applyChartPatchIntent(
  doc: Record<string, unknown>,
  component: Record<string, unknown>,
  type: ExtensibleChartType,
  path: string,
  patch: ChartPatchIntent,
  adjustments: PageAdjustment[],
): void {
  const props = component.props as Record<string, unknown>;
  applyBooleanProps(type, props, patch);
  if (Array.isArray(patch.palette) && patch.palette.length > 0) {
    ensureEchartsOption(props).color = [...patch.palette];
  }
  if (patch.legend) {
    applyLegendPatch(type, props, patch.legend);
  }
  if (patch.grid) {
    applyGridPatch(type, props, patch.grid);
  }
  if (patch.xAxis) {
    applyXAxisPatch(type, props, patch.xAxis);
  }
  if (patch.yAxis) {
    applyYAxisPatch(type, props, patch.yAxis);
  }
  if (Array.isArray(patch.seriesStyles) && patch.seriesStyles.length > 0) {
    applySeriesStylesPatch(type, props, patch.seriesStyles, path, adjustments);
  }
  if (Array.isArray(patch.referenceLines) && patch.referenceLines.length > 0) {
    applyReferenceLinesPatch(doc, component, type, props, patch.referenceLines);
  }
  if (patch.pie) {
    applyPiePatch(type, props, patch.pie);
  }
  if (isRecord(patch.rawEchartsOption)) {
    props.echartsOption = deepMergeOption(ensureEchartsOption(props), patch.rawEchartsOption);
  }
}

export function applyChartPatch(input: Record<string, unknown>): ChartPatchReceipt {
  if (!isRecord(input.document)) {
    return errorReceipt('INVALID_REQUEST', '/document', 'Expected a page document object');
  }
  if (typeof input.componentId !== 'string' || input.componentId.trim().length === 0) {
    return errorReceipt(
      'INVALID_REQUEST',
      '/componentId',
      'componentId must be a non-empty string',
    );
  }
  if (!isRecord(input.patch)) {
    return errorReceipt('INVALID_REQUEST', '/patch', 'Expected a patch object');
  }

  const doc = structuredClone(input.document);
  const target = findComponentById(doc, input.componentId);
  if (!target) {
    return errorReceipt('COMPONENT_NOT_FOUND', '/componentId', `未找到组件 "${input.componentId}"`);
  }
  if (!isExtensibleChart(target.component.type)) {
    return errorReceipt(
      'UNSUPPORTED_COMPONENT_TYPE',
      target.path,
      `chart.patch 仅支持 barChart/lineChart/pieChart，不支持 "${String(target.component.type)}"`,
    );
  }
  if (!isRecord(target.component.props)) {
    return errorReceipt(
      'INVALID_COMPONENT_PROPS',
      `${target.path}/props`,
      '目标图表组件缺少 props 对象',
    );
  }

  const patchAdjustments: PageAdjustment[] = [];
  applyChartPatchIntent(
    doc,
    target.component,
    target.component.type,
    target.path,
    input.patch as unknown as ChartPatchIntent,
    patchAdjustments,
  );

  const normalized = normalizeAuthoringPage(doc, {
    stripInitial: input.stripInitial === true,
  });
  return {
    status: normalized.status,
    data: {
      ...normalized.data,
      componentId: input.componentId,
      adjustments: [...patchAdjustments, ...normalized.data.adjustments],
    },
    diagnostics: normalized.diagnostics,
  };
}
