import type {
  Component,
  DataSource,
  DraftPage,
  PagedJoin,
  QuerySource,
  Section,
  Sources,
} from './model';
import {
  componentCatalog,
  type ComponentCatalogEntry,
} from '../../../packages/page/src/components/component-catalog';
import { ANALYSIS_INTENT_MAP } from './contracts';
import {
  clone,
  isPlainObject,
  ownValue,
  walkAllPageComponents,
  walkSectionComponents,
  type JsonRecord,
} from './shared';

export interface AuthoringCapability {
  readonly assembled: boolean;
  readonly dataEditable: boolean;
}

export const AUTHORING_CAPABILITIES: Readonly<Record<string, AuthoringCapability>> = {
  iocHeader: { assembled: false, dataEditable: false },
  button: { assembled: false, dataEditable: false },
  filterGroup: { assembled: false, dataEditable: false },
  reportHeader: { assembled: false, dataEditable: false },
  metricCard: { assembled: true, dataEditable: true },
  barChart: { assembled: true, dataEditable: true },
  lineChart: { assembled: true, dataEditable: true },
  pieChart: { assembled: true, dataEditable: true },
  table: { assembled: true, dataEditable: true },
  mapChart: { assembled: false, dataEditable: false },
  gauge: { assembled: true, dataEditable: true },
  tabContainer: { assembled: false, dataEditable: false },
  compositeCard: { assembled: false, dataEditable: false },
  rankingCard: { assembled: true, dataEditable: true },
  rankingDetailCard: { assembled: true, dataEditable: true },
  keyValuePanel: { assembled: true, dataEditable: true },
  categoryBreakdown: { assembled: true, dataEditable: true },
  fieldText: { assembled: false, dataEditable: false },
  text: { assembled: false, dataEditable: false },
  aiSummary: { assembled: false, dataEditable: false },
};

function checkCapabilityCoverage(): void {
  const renderable = new Set<string>(
    componentCatalog.map((entry): typeof entry.type => entry.type),
  );
  const declared = new Set<string>(Object.keys(AUTHORING_CAPABILITIES));
  const undeclared = [...renderable].filter((name): boolean => !declared.has(name)).sort();
  if (undeclared.length > 0) {
    throw new Error(
      `产品目录新增组件但创作能力未表态，请在 AUTHORING_CAPABILITIES 补充：${undeclared.join('、')}`,
    );
  }
  const unknown = [...declared].filter((name): boolean => !renderable.has(name)).sort();
  if (unknown.length > 0) {
    throw new Error(`创作能力声明了产品不可渲染的组件：${unknown.join('、')}`);
  }
}

checkCapabilityCoverage();

export const ASSEMBLED_COMPONENT_TYPES: ReadonlySet<string> = new Set(
  Object.entries(AUTHORING_CAPABILITIES)
    .filter(([, cap]): boolean => cap.assembled)
    .map(([name]): string => name),
);

export const DATA_COMPONENTS: ReadonlySet<string> = new Set(
  Object.entries(AUTHORING_CAPABILITIES)
    .filter(([, cap]): boolean => cap.dataEditable)
    .map(([name]): string => name),
);

const INTENT_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  trend: ['趋势'],
  comparison: ['对比'],
  proportion: ['占比'],
  ranking: ['排行'],
  detail: ['明细'],
  summary: ['核心指标', 'KPI'],
  profile: ['基本信息', '键值面板'],
};

const INTENT_PHRASE_PRIORITY: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    'trend',
    ['趋势', '走势', '波动', '演变', '曲线', '逐日', '逐月', '逐季', '周期', '拐点', 'trend'],
  ],
  [
    'proportion',
    ['占比', '构成', '结构', '份额', '比例', '贡献度', 'proportion', 'composition', 'share'],
  ],
  [
    'ranking',
    [
      '排行',
      '排名',
      '榜单',
      'top',
      '头部',
      '尾部',
      '领先',
      '落后',
      '增长榜',
      '下降榜',
      '异动榜',
      '归因榜',
      'ranking',
    ],
  ],
  [
    'comparison',
    ['对比', '比较', '差异', '横向对比', '分区域', '分渠道', '分产品', '分品类', 'comparison'],
  ],
  [
    'summary',
    [
      '核心指标',
      'kpi',
      '总览',
      '概览',
      '汇总',
      '合计',
      '总流水',
      '总额',
      '达成',
      '完成率',
      '进度',
      '达标',
      'summary',
      'single_value',
    ],
  ],
  ['profile', ['基本信息', '档案', '画像', '详情属性', '属性清单', 'profile']],
  [
    'detail',
    [
      '明细',
      '清单',
      '台账',
      '列表',
      '逐笔',
      '核对',
      '账单',
      '记录表',
      '预测矩阵',
      '导出',
      '交易流水',
      '订单流水',
      '审批流水',
      '资金流水',
      'detail',
      'ledger',
    ],
  ],
];

const PIE_MAX_CATEGORIES = 8;
const LINE_MAX_SERIES = 6;
const BAR_HORIZONTAL_MAX_CATEGORIES = 10;
const BAR_HORIZONTAL_MAX_LABEL_WEIGHT = 6;
const SCALE_RATIO_SPLIT_LIMIT = 10;
const TABLE_LOW_ROW_LIMIT = 3;
const TABLE_NARROW_FIELD_LIMIT = 4;
const LINE_MIN_TIME_POINTS = 4;
const TIME_DIMENSION_HINT =
  /date|time|month|week|day|quarter|year|period|日期|时间|月份|周期|季度|年份|账期/i;

interface ResultShape {
  dimensionCount: number;
  measureCount: number;
  rowCount: number | null;
  hasTimeDimension: boolean;
  hasNegativeMeasure: boolean;
  categoryCount: number | null;
  seriesCount: number | null;
  maxScaleRatio: number | null;
}

export interface ComponentCandidate {
  componentType: string;
  defaultSpan: number;
  ok: boolean;
  pinned: boolean;
  recommended: boolean;
  reasons: readonly string[];
}

export function isTimeDimension(fieldId: string, field: JsonRecord): boolean {
  if (field.type === 'date' || field.type === 'datetime') {
    return true;
  }
  return TIME_DIMENSION_HINT.test(
    `${fieldId} ${String(field.label ?? '')} ${String(field.queryField ?? '')}`,
  );
}

function rowFieldValue(row: JsonRecord, fieldId: string, field: JsonRecord): unknown {
  const qf = typeof field.queryField === 'string' ? field.queryField : undefined;
  return qf !== undefined && qf.length > 0 && Object.hasOwn(row, qf)
    ? row[qf]
    : ownValue(row, fieldId);
}

function labelVisualWeight(text: string): number {
  let weight = 0;
  for (let i = 0; i < text.length; i++) {
    weight += text.charCodeAt(i) < 128 ? 0.5 : 1;
  }
  return weight;
}

export function orderedPairDimensions(
  dimensions: Array<readonly [string, JsonRecord]>,
): [readonly [string, JsonRecord], readonly [string, JsonRecord]] {
  const axis =
    dimensions.find(([id, field]): boolean => isTimeDimension(id, field)) ?? dimensions[0];
  const series = dimensions.find(([id]): boolean => id !== axis[0]) ?? dimensions[1];
  return [axis, series];
}

export function shouldUseHorizontalBar(
  dimensions: Array<readonly [string, JsonRecord]>,
  rows?: readonly JsonRecord[],
): boolean {
  if (dimensions.length !== 1 || !rows || rows.length === 0) {
    return false;
  }
  const [fieldId, field] = dimensions[0];
  const labels = rows
    .map((row): unknown => rowFieldValue(row, fieldId, field))
    .filter((v): boolean => v !== null && v !== undefined)
    .map((v): string => String(v));
  if (new Set(labels).size > BAR_HORIZONTAL_MAX_CATEGORIES) {
    return true;
  }
  return labels.some((text): boolean => labelVisualWeight(text) > BAR_HORIZONTAL_MAX_LABEL_WEIGHT);
}

function distinctFieldCount(
  fieldId: string,
  field: JsonRecord,
  rows: readonly JsonRecord[],
): number {
  const seen = new Set<unknown>();
  for (const row of rows) {
    const val = rowFieldValue(row, fieldId, field);
    if (val !== null && val !== undefined) {
      seen.add(val);
    }
  }
  return seen.size;
}

function measureScaleRatio(
  measures: Array<readonly [string, JsonRecord]>,
  rows?: readonly JsonRecord[],
): number | null {
  if (measures.length < 2 || !rows || rows.length === 0) {
    return null;
  }
  const peaks: number[] = [];
  for (const [fieldId, field] of measures) {
    let peak = 0;
    for (const row of rows) {
      const val = rowFieldValue(row, fieldId, field);
      if (typeof val === 'number' && Number.isFinite(val)) {
        const abs = Math.abs(val);
        if (abs > peak) {
          peak = abs;
        }
      }
    }
    if (peak > 0) {
      peaks.push(peak);
    }
  }
  if (peaks.length < 2) {
    return null;
  }
  return Math.max(...peaks) / Math.min(...peaks);
}

function hasNegativeMeasure(
  measures: Array<readonly [string, JsonRecord]>,
  rows?: readonly JsonRecord[],
): boolean {
  if (!rows || rows.length === 0) {
    return false;
  }
  for (const row of rows) {
    for (const [fieldId, field] of measures) {
      const val = rowFieldValue(row, fieldId, field);
      if (typeof val === 'number' && val < 0) {
        return true;
      }
    }
  }
  return false;
}

function dimensionCardinality(
  dimensions: Array<[string, JsonRecord]>,
  rows?: readonly JsonRecord[],
): { categoryCount: number | null; seriesCount: number | null } {
  if (rows === undefined || rows.length === 0) {
    return { categoryCount: null, seriesCount: null };
  }
  if (dimensions.length === 1) {
    return {
      categoryCount: distinctFieldCount(dimensions[0][0], dimensions[0][1], rows),
      seriesCount: null,
    };
  }
  if (dimensions.length === 2) {
    const [axis, series] = orderedPairDimensions(dimensions);
    return {
      categoryCount: distinctFieldCount(axis[0], axis[1], rows),
      seriesCount: distinctFieldCount(series[0], series[1], rows),
    };
  }
  return { categoryCount: null, seriesCount: null };
}

function resultShape(
  fields: Record<string, JsonRecord>,
  rowCount: number | null,
  rows?: readonly JsonRecord[],
): ResultShape {
  const scalarEntries = Object.entries(fields).filter(
    ([, field]): boolean => field.role !== 'detail',
  );
  const dimensions = scalarEntries.filter(([, field]): boolean => field.role === 'dimension');
  const measures = scalarEntries.filter(([, field]): boolean => field.role === 'measure');
  const { categoryCount, seriesCount } = dimensionCardinality(dimensions, rows);
  return {
    dimensionCount: dimensions.length,
    measureCount: measures.length,
    rowCount,
    hasTimeDimension: dimensions.some(([id, field]): boolean => isTimeDimension(id, field)),
    hasNegativeMeasure: hasNegativeMeasure(measures, rows),
    categoryCount,
    seriesCount,
    maxScaleRatio: measureScaleRatio(measures, rows),
  };
}

function checkCountConstraint(
  reasons: string[],
  dataShape: string,
  label: string,
  actual: number,
  constraint?: { min: number; max?: number },
): void {
  if (!constraint) {
    return;
  }
  if (actual < constraint.min || (typeof constraint.max === 'number' && actual > constraint.max)) {
    reasons.push(`数据形状「${dataShape}」不满足：结果形状含 ${actual} 个${label}字段`);
  }
}

function checkMaxRowsConstraint(
  reasons: string[],
  entry: ComponentCatalogEntry,
  rowCount: number | null,
): void {
  const maxRows = entry.authoringShape.maxRows;
  if (typeof maxRows !== 'number') {
    return;
  }
  if (rowCount === null) {
    reasons.push(`行数未经真实执行证明，无法满足数据形状「${entry.dataShape}」的行数约束`);
    return;
  }
  if (rowCount > maxRows) {
    reasons.push(
      `数据形状「${entry.dataShape}」不满足：结果有 ${rowCount} 行，机器判读上限为 ${maxRows} 行`,
    );
  }
}

function checkRowAndPropConstraints(
  reasons: string[],
  entry: ComponentCatalogEntry,
  shape: ResultShape,
): void {
  checkMaxRowsConstraint(reasons, entry, shape.rowCount);
  for (const prop of entry.requiredProps) {
    const leaf = prop.slice(prop.lastIndexOf('.') + 1);
    if (!leaf.toLowerCase().endsWith('field') && leaf !== 'label' && leaf !== 'title') {
      reasons.push(`必填 props「${prop}」无法由结果字段契约自动补齐`);
    }
  }
}

function checkCartesianFeatures(
  componentType: string,
  shape: ResultShape,
  reasons: string[],
): void {
  if (shape.dimensionCount === 2) {
    if (shape.measureCount !== 1) {
      reasons.push('长表分组（seriesField）模式仅支持 1 个度量字段');
    }
    if (
      componentType === 'lineChart' &&
      shape.seriesCount !== null &&
      shape.seriesCount > LINE_MAX_SERIES
    ) {
      reasons.push(
        `多线折线图系列数 ${shape.seriesCount} 超过上限 ${LINE_MAX_SERIES}，请改用 Top 5 + 明细表或拆图`,
      );
    }
  }
  if (
    shape.measureCount >= 2 &&
    shape.maxScaleRatio !== null &&
    shape.maxScaleRatio >= SCALE_RATIO_SPLIT_LIMIT
  ) {
    reasons.push(
      `同轴多系列量级差 ${shape.maxScaleRatio.toFixed(1)} 倍达到红线（≥ ${SCALE_RATIO_SPLIT_LIMIT} 倍），请拆分为独立图表或主图加明细表`,
    );
  }
}

function checkChartDataFeatures(
  componentType: string,
  shape: ResultShape,
  reasons: string[],
): void {
  if (componentType === 'lineChart' || componentType === 'barChart') {
    checkCartesianFeatures(componentType, shape, reasons);
  }
  if (componentType === 'pieChart') {
    if (shape.hasNegativeMeasure) {
      reasons.push('度量包含负值，禁止使用饼图（请改用条形图或表格）');
    }
    if (shape.categoryCount !== null && shape.categoryCount > PIE_MAX_CATEGORIES) {
      reasons.push(
        `类别数 ${shape.categoryCount} 超过饼图上限 ${PIE_MAX_CATEGORIES}，请改用横向条形图或表格`,
      );
    }
  }
}

function hardGateReasons(entry: ComponentCatalogEntry, shape: ResultShape): string[] {
  const { authoringShape: reading, dataShape } = entry;
  if (!reading.bindsData) {
    return [`数据形状「${dataShape}」不消费页面数据源，不能承载取数单元结果`];
  }
  const reasons: string[] = [];
  for (const semantic of reading.requiresFieldSemantics ?? []) {
    reasons.push(
      `数据形状「${dataShape}」要求「${semantic}」语义，结果形状不携带字段语义，且不得从样例值推断`,
    );
  }
  checkCountConstraint(reasons, dataShape, '维度', shape.dimensionCount, reading.dimensions);
  checkCountConstraint(reasons, dataShape, '度量', shape.measureCount, reading.measures);
  checkChartDataFeatures(entry.type, shape, reasons);
  if (
    typeof reading.minScalarFields === 'number' &&
    shape.dimensionCount + shape.measureCount < reading.minScalarFields
  ) {
    reasons.push(`数据形状「${dataShape}」不满足：结果形状不含任何 dimension/measure 标量字段`);
  }
  checkRowAndPropConstraints(reasons, entry, shape);
  return reasons;
}

export function resolveVisualizationIntent(intent: string | null): string | null {
  if (!intent) {
    return null;
  }
  const normalized = intent.trim();
  if (!normalized) {
    return null;
  }
  const mapped = ownValue(ANALYSIS_INTENT_MAP, normalized);
  if (mapped !== undefined && mapped.length > 0) {
    return mapped;
  }
  const lowered = normalized.toLowerCase();
  if (Object.hasOwn(INTENT_KEYWORDS, lowered)) {
    return lowered;
  }
  for (const [target, tokens] of INTENT_PHRASE_PRIORITY) {
    if (tokens.some((token): boolean => lowered.includes(token))) {
      return target;
    }
  }
  return normalized;
}

function isShortSingleDimTimeSeries(shape: ResultShape): boolean {
  if (shape.dimensionCount !== 1 || !shape.hasTimeDimension) {
    return false;
  }
  const points = shape.categoryCount ?? shape.rowCount;
  return points !== null && points >= 2 && points < LINE_MIN_TIME_POINTS;
}

function isNarrowLowRowNonDetailTable(
  componentType: string,
  shape: ResultShape,
  vizIntent: string | null,
): boolean {
  if (componentType !== 'table' || vizIntent === 'detail') {
    return false;
  }
  const totalFields = shape.dimensionCount + shape.measureCount;
  if (totalFields > TABLE_NARROW_FIELD_LIMIT) {
    return false;
  }
  return shape.rowCount !== null && shape.rowCount >= 2 && shape.rowCount <= TABLE_LOW_ROW_LIMIT;
}

function tableRestraintAdjustment(
  componentType: string,
  shape: ResultShape,
  vizIntent: string | null,
): number {
  if (shape.rowCount === 1) {
    if (componentType === 'table') {
      return -12;
    }
    if (componentType === 'keyValuePanel' && shape.dimensionCount >= 1) {
      return 8;
    }
    return 0;
  }
  if (isNarrowLowRowNonDetailTable(componentType, shape, vizIntent)) {
    return -6;
  }
  return 0;
}

function shortTrendScoreAdjustment(
  componentType: string,
  shape: ResultShape,
  vizIntent: string | null,
): number {
  if (vizIntent !== 'trend' || !isShortSingleDimTimeSeries(shape)) {
    return 0;
  }
  if (componentType === 'barChart') {
    return 14;
  }
  if (componentType === 'lineChart') {
    return -2;
  }
  return 0;
}

function candidateScore(
  entry: ComponentCatalogEntry,
  pinned: boolean,
  shape: ResultShape,
  intent: string | null,
): number {
  let score = pinned ? 100 : 0;
  const vizIntent = resolveVisualizationIntent(intent);
  if (vizIntent !== null) {
    const catalogText = [entry.purpose, ...entry.chooseWhen].join('；');
    if (
      (ownValue(INTENT_KEYWORDS, vizIntent) ?? []).some((keyword): boolean =>
        catalogText.includes(keyword),
      )
    ) {
      score += 10;
    }
  }
  if (shape.hasTimeDimension && entry.dataShape.toLowerCase().includes('date')) {
    score += 1;
  }
  score += shortTrendScoreAdjustment(entry.type, shape, vizIntent);
  score += tableRestraintAdjustment(entry.type, shape, vizIntent);
  return score;
}

export function recommendComponents(
  fields: Record<string, JsonRecord>,
  options: {
    rowCount: number | null;
    intent: string | null;
    pinned: string | null;
    rows?: readonly JsonRecord[];
  },
): ComponentCandidate[] {
  const shape = resultShape(fields, options.rowCount, options.rows);
  const evaluated = componentCatalog.map(
    (entry, index): ComponentCandidate & { entry: ComponentCatalogEntry; index: number } => {
      const reasons = hardGateReasons(entry, shape);
      return {
        entry,
        index,
        componentType: entry.type,
        defaultSpan: entry.defaultSpan,
        ok: reasons.length === 0,
        pinned: entry.type === options.pinned,
        recommended: false,
        reasons,
      };
    },
  );
  const allowed = evaluated.filter((item): boolean => item.ok);
  const rejected = evaluated.filter((item): boolean => !item.ok);
  allowed.sort((a, b): number => {
    const scoreDiff =
      candidateScore(b.entry, b.pinned, shape, options.intent) -
      candidateScore(a.entry, a.pinned, shape, options.intent);
    return scoreDiff !== 0 ? scoreDiff : a.index - b.index;
  });
  const pinnedBlocked = options.pinned !== null && !allowed.some((item): boolean => item.pinned);
  const recommendedType = pinnedBlocked || allowed.length === 0 ? null : allowed[0].componentType;
  return [...allowed, ...rejected].map(
    ({ entry: _entry, index: _index, ...item }): ComponentCandidate => ({
      ...item,
      recommended: item.componentType === recommendedType,
    }),
  );
}

export function componentDefaultSpan(componentType: string): number {
  const entry = componentCatalog.find((item): boolean => item.type === componentType);
  if (!entry) {
    throw new Error(`unknown component type: ${componentType}`);
  }
  return entry.defaultSpan;
}

const SECTION_COLUMN_COUNT = 12;

function rowsOfRatios(ratios: readonly number[]): number[][] {
  const rows: number[][] = [];
  let row: number[] = [];
  let filled = 0;
  for (const ratio of ratios) {
    if (row.length > 0 && filled + ratio > SECTION_COLUMN_COUNT) {
      rows.push(row);
      row = [];
      filled = 0;
    }
    row.push(ratio);
    filled += ratio;
  }
  if (row.length > 0) {
    rows.push(row);
  }
  return rows;
}

function fillRowSpans(row: readonly number[], columnCount: number): number[] {
  const total = row.reduce((sum, value): number => sum + value, 0);
  const exact = row.map((ratio): number => (ratio * columnCount) / total);
  const spans = exact.map((value): number => Math.max(1, Math.trunc(value)));
  const leftover = columnCount - spans.reduce((sum, value): number => sum + value, 0);
  const byRemainder = exact
    .map((value, index): { index: number; remainder: number } => ({
      index,
      remainder: value - Math.trunc(value),
    }))
    .sort((a, b): number =>
      b.remainder !== a.remainder ? b.remainder - a.remainder : a.index - b.index,
    )
    .map((item): number => item.index);
  for (let given = 0; given < leftover; given++) {
    const idx = byRemainder[given % byRemainder.length];
    spans[idx] = spans[idx] + 1;
  }
  return spans;
}

export function packSectionSpans(
  ratios: readonly number[],
  columnCount = SECTION_COLUMN_COUNT,
): number[] {
  const spans: number[] = [];
  for (const row of rowsOfRatios(ratios)) {
    spans.push(...fillRowSpans(row, columnCount));
  }
  return spans;
}

export function packMetricCardRowSpans(count: number): number[] {
  if (count <= 0) {
    return [];
  }
  if (count <= 3) {
    return Array(count).fill(4);
  }
  if (count === 4) {
    return [3, 3, 3, 3];
  }
  const rowCount = Math.ceil(count / 4);
  const base = Math.floor(count / rowCount);
  const remainder = count % rowCount;
  const spans: number[] = [];
  for (let i = 0; i < rowCount; i++) {
    const rowLen = base + (i < remainder ? 1 : 0);
    const span = rowLen >= 4 ? 3 : 4;
    for (let j = 0; j < rowLen; j++) {
      spans.push(span);
    }
  }
  return spans;
}

function flushDefaultWidthRow(
  row: readonly Component[],
  pinned: ReadonlySet<string>,
  packIncompleteReportRow: boolean,
  adjustments?: JsonRecord[],
  sectionIndex?: number,
): void {
  if (row.length === 0) {
    return;
  }
  const currentSpans = row.map((component): number => component.layout.span);
  const used = currentSpans.reduce((sum, v): number => sum + v, 0);
  if (row.some((component): boolean => pinned.has(component.id))) {
    if (!packIncompleteReportRow || used >= SECTION_COLUMN_COUNT) {
      return;
    }
    if (row.every((component): boolean => component.type === 'metricCard')) {
      return;
    }
    const packedSpans = packSectionSpans(currentSpans);
    for (let i = 0; i < row.length; i++) {
      row[i].layout.span = packedSpans[i];
    }
    adjustments?.push({
      code: 'INCOMPLETE_ROW_PACKED',
      path: sectionIndex !== undefined ? `/sections/${sectionIndex}` : '/sections',
      from: currentSpans,
      to: packedSpans,
    });
    return;
  }
  const spans = packSectionSpans(currentSpans);
  for (let i = 0; i < row.length; i++) {
    row[i].layout.span = spans[i];
  }
}

function packComponentRows(
  items: readonly Component[],
  pinned: ReadonlySet<string>,
  isReport: boolean,
  adjustments?: JsonRecord[],
  sectionIndex?: number,
): void {
  let row: Component[] = [];
  let used = 0;
  for (const component of items) {
    const span = component.layout.span;
    if (used + span > SECTION_COLUMN_COUNT) {
      flushDefaultWidthRow(row, pinned, isReport, adjustments, sectionIndex);
      row = [];
      used = 0;
    }
    row.push(component);
    used += span;
  }
  flushDefaultWidthRow(row, pinned, isReport, adjustments, sectionIndex);
}

export function packDefaultWidths(
  components: Component[],
  blocks: Array<{ id: string }>,
  options: { layout?: string; adjustments?: JsonRecord[]; sectionIndex?: number } = {},
): void {
  const pinned = new Set(
    blocks.filter((block): boolean => 'width' in block).map((block): string => block.id),
  );
  if (options.layout !== 'report') {
    packComponentRows(components, pinned, false);
    return;
  }
  const isFreeCard = (c: Component): boolean => c.type === 'metricCard' && !pinned.has(c.id);
  let idx = 0;
  while (idx < components.length) {
    if (isFreeCard(components[idx])) {
      const run: Component[] = [];
      while (idx < components.length && isFreeCard(components[idx])) {
        run.push(components[idx++]);
      }
      const spans = packMetricCardRowSpans(run.length);
      for (let i = 0; i < run.length; i++) {
        run[i].layout.span = spans[i];
      }
      continue;
    }
    const nonCardRun: Component[] = [];
    while (idx < components.length && !isFreeCard(components[idx])) {
      nonCardRun.push(components[idx++]);
    }
    packComponentRows(nonCardRun, pinned, true, options.adjustments, options.sectionIndex);
  }
}

function appendSectionTransitionImpacts(sections: Section[], impacts: string[]): void {
  for (let index = 0; index < sections.length; index++) {
    const section = sections[index];
    const prefix = `/sections/${index}`;
    if (section.title !== undefined && section.title !== '') {
      impacts.push(`${prefix}: 分区标题仍由分区呈现，不转抄为组件标题。`);
    }
    if (section.columnTracks) {
      impacts.push(`${prefix}: 自定义轨道比例和组件 span 保留，实际像素宽度随可用宽度改变。`);
    }
    if (section.components.some((comp): boolean => comp.layout?.layer === 'backdrop')) {
      impacts.push(`${prefix}: 铺底与安全区沿用统一运行时，窄屏铺底回到内容流；不删除或改序组件。`);
    }
  }
}

function appendHeaderTransitionImpact(page: DraftPage, target: string, impacts: string[]): void {
  if (page.iocHeader) {
    impacts.push('统一页头及其筛选归属跨布局保留，不另生成看板工具栏。');
    return;
  }
  if (page.dashboardToolbar !== 'hidden') {
    impacts.push(
      target === 'dashboard'
        ? '看板工具栏随形态显示，已声明筛选保持。'
        : '看板工具栏在报告形态不呈现，原工具栏配置保留。',
    );
  }
}

export function layoutTransitionImpacts(page: DraftPage, target: string): string[] {
  if (page.layout === target) {
    return [];
  }
  const impacts = [
    'page.layout',
    target === 'dashboard'
      ? '页面宽度采用集成应用全部可用宽度。'
      : '页面宽度采用报告定宽居中，在较窄集成应用内收缩。',
    '标题归属、分区容器、组件占位及业务设置保持；视觉间距与主题由目标形态呈现。',
    '响应式仍由集成应用容器宽度驱动：窄于既有断点时组件转为单列，声明的 span 不变。',
  ];
  appendHeaderTransitionImpact(page, target, impacts);
  appendSectionTransitionImpacts(page.sections ?? [], impacts);
  return impacts;
}

function countSourceReferences(page: DraftPage): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (sourceId: string): Map<string, number> =>
    counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1);
  for (const component of walkAllPageComponents(page)) {
    for (const sourceId of Object.values(component.data ?? {})) {
      bump(sourceId);
    }
    if (component.type === 'aiSummary') {
      for (const value of Object.values(component.props?.relatedData ?? {})) {
        bump(value.source);
      }
    }
  }
  for (const source of Object.values(page.dataSources)) {
    for (const op of source.compute ?? []) {
      if (op.op === 'joinAggregate' && op.source !== undefined) {
        bump(op.source);
      }
    }
    if (source.source.type !== 'query') {
      continue;
    }
    for (const binding of source.source.query.resultBindings ?? []) {
      bump(binding.source);
    }
  }
  return counts;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function firstWindowPageSize(source: QuerySource): { order: JsonRecord; limit: number } | null {
  const initial = source.initial;
  const rows: unknown[] = initial?.rows ?? [];
  const total = initial?.totalCount;
  if (rows.length === 0 || !isPositiveInteger(total) || total <= rows.length) {
    return null;
  }
  const order = source.query?.body?.dsl_list?.[0]?.order ?? {};
  if (!isPlainObject(order) || (order.offset ?? 0) !== 0) {
    return null;
  }
  const limit = order.limit ?? rows.length;
  if (!isPositiveInteger(limit) || limit !== rows.length) {
    return null;
  }
  return { order, limit };
}

function tryMaterializeQueryPagination(
  component: Component,
  dataSource: DataSource,
  refCount: number,
): void {
  const source = dataSource.source;
  if (refCount !== 1 || dataSource.compute !== undefined) {
    return;
  }
  if (source.type !== 'query' || source.resultScope === 'complete') {
    return;
  }
  const window = firstWindowPageSize(source);
  if (!window) {
    return;
  }
  source.query = clone(source.query);
  const item = source.query.body?.dsl_list?.[0];
  if (item === undefined) {
    return;
  }
  item.order = { ...window.order, offset: 0, limit: window.limit };
  component.props.pagination = { mode: 'query' };
}

export function addQueryTablePagination(
  page: DraftPage,
  componentIds?: ReadonlySet<string>,
): DraftPage {
  const references = countSourceReferences(page);
  for (const component of walkSectionComponents(page)) {
    if (component.type !== 'table' || 'pagination' in (component.props ?? {})) {
      continue;
    }
    if (componentIds !== undefined && !componentIds.has(component.id)) {
      continue;
    }
    const sourceId = component.data?.main;
    if (sourceId === undefined) {
      continue;
    }
    const dataSource = ownValue(page.dataSources, sourceId);
    if (dataSource === undefined) {
      continue;
    }
    const source = dataSource.source;
    if (source.type === 'pagedJoin') {
      component.props.pagination = { mode: 'query' };
      component.props.rowKey = source.rowKey;
      continue;
    }
    tryMaterializeQueryPagination(component, dataSource, references.get(sourceId) ?? 0);
  }
  return page;
}

export function buildPagedJoin(sources: Sources, specification: PagedJoin): DataSource {
  const source = clone(specification);
  const fields = new Map<string, JsonRecord>();
  for (const [field, projection] of Object.entries(source.projection)) {
    const member = ownValue(source.members, projection.member);
    const input = member && ownValue(sources, member.source);
    const fieldDefinition = input && ownValue(input.fields, projection.field);
    if (fieldDefinition === undefined) {
      throw new Error('Invalid paged join projection');
    }
    const definition = clone(fieldDefinition);
    delete definition.queryField;
    if (projection.member !== source.domainMember) {
      definition.nullable = true;
    }
    fields.set(field, definition);
  }
  if (source.ordinalField !== undefined && source.ordinalField.length > 0) {
    fields.set(source.ordinalField, {
      type: 'number',
      role: 'measure',
      nullable: false,
      label: '序号',
    });
  }
  return { fields: Object.fromEntries(fields), source };
}

export function referencedDefinitions(sources: Sources, root: string): Sources {
  const ids = new Set<string>([root]);
  const raw = ownValue(sources, root)?.source;
  for (const member of Object.values(
    raw?.type === 'pagedJoin' || raw?.type === 'pagedUnion' ? raw.members : {},
  )) {
    ids.add(member.source);
  }
  return Object.fromEntries(
    Array.from(ids, (key): [string, DataSource] => [key, clone(sources[key])]),
  );
}
