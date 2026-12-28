/**
 * Deterministic component and DQE data-source compilers for `page.scaffold`.
 * Emits strictly schema-valid, linter-clean Dashboard components for all 12 active
 * body component types (plus `iocHeader` handled in `page-scaffold.ts`).
 *
 * - When a slot supplies flat business fields (`dim`/`dims`/`metric`/`metrics`/`progressMetric`/`extraMetrics`),
 *   it compiles directly into a real DQE `dataSource` with zero `__PENDING_` placeholders.
 * - When a slot omits business fields, it gracefully degrades to a `__PENDING_*` placeholder slot
 *   recorded in `pendingSlots` for downstream `dataSource.build` + `page.bind`.
 * - Multi-card `kpiStrip` rows automatically merge into a single shared KPI DQE source (`ds-kpi-strip`).
 */

import {
  currencyBaseUnit,
  inferFallbackMeasureUnit,
  inferMeasureRateFormat,
  normalizePageCurrency,
  resolveMeasureMoneyCurrency,
  type PageCurrency,
} from './measure-semantics';

export type ScaffoldBodyComponentType =
  | 'metricCard'
  | 'barChart'
  | 'lineChart'
  | 'pieChart'
  | 'mapChart'
  | 'table'
  | 'tabContainer'
  | 'compositeCard'
  | 'filterGroup'
  | 'button'
  | 'text'
  | 'fieldText';

export const ALLOWED_BODY_COMPONENT_TYPES: ReadonlySet<string> = new Set<ScaffoldBodyComponentType>(
  [
    'metricCard',
    'barChart',
    'lineChart',
    'pieChart',
    'mapChart',
    'table',
    'tabContainer',
    'compositeCard',
    'filterGroup',
    'button',
    'text',
    'fieldText',
  ],
);

export const FORBIDDEN_DASHBOARD_COMPONENT_TYPES: ReadonlySet<string> = new Set([
  'rankingCard',
  'rankingDetailCard',
  'aiSummary',
  'reportHeader',
]);

export interface ExtraMetricSpec {
  label: string;
  metric: string;
  type?: 'number' | 'money';
  currency?: PageCurrency;
  unit?: string;
  format?: string;
}

export interface ChartMetricSpec {
  label?: string;
  metric: string;
  type?: 'number' | 'money';
  currency?: PageCurrency;
  kind?: 'bar' | 'line';
  axis?: 'primary' | 'secondary';
  unit?: string;
  format?: string;
}

export interface ComponentSlotSpec {
  id?: string;
  type: ScaffoldBodyComponentType;
  title?: string;
  span?: number;
  variant?: string;
  withProgress?: boolean;
  definitionTip?: boolean;
  yoyMetric?: string;
  momMetric?: string;
  changes?: Array<{ label: string; metric: string }>;
  selectTab?: { componentId: string; tabId: string };
  colorRule?: 'inverse';
  donut?: boolean;
  legendTable?: boolean;
  map?: 'china' | 'world';
  horizontal?: boolean;
  dualAxis?: boolean;
  referenceLine?: { value: number; label?: string; axis?: 'primary' | 'secondary' };
  pagination?: 'local' | 'query';
  expand?: boolean;
  export?: boolean;
  search?: boolean;
  dynamicCurrencyTitle?: boolean;
  drillHref?: string;
  href?: string;
  body?: string;
  dim?: string;
  dims?: string[];
  metric?: string;
  metrics?: Array<string | ChartMetricSpec>;
  progressMetric?: string;
  extraMetrics?: ExtraMetricSpec[];
  measureType?: 'number' | 'money';
  currency?: PageCurrency;
  unit?: string;
  format?: string;
  tabs?: Array<{ id?: string; label: string; components: ComponentSlotSpec[] }>;
  components?: ComponentSlotSpec[];
  options?: Array<{ value: string; label: string }>;
}

export interface PendingSlotDescriptor {
  slotId: string;
  componentId: string;
  componentType: ScaffoldBodyComponentType;
  requiredFields: string[];
}

export interface ScaffoldBuildContext {
  pageCurrency: PageCurrency;
  dataSources: Record<string, Record<string, unknown>>;
  filters: Array<Record<string, unknown>>;
  filterIds: Set<string>;
  defaultFilterBindings: Record<string, Record<string, unknown>>;
  defaultParamBindings: Record<string, Record<string, unknown>>;
  timeDslPeriod?: 'month' | 'day';
  hasNumberRange?: boolean;
  pendingSlots: PendingSlotDescriptor[];
  usedComponentIds: Set<string>;
  seq: number;
}

interface CompiledDimField {
  id: string;
  label: string;
  queryField?: string;
  type?: 'string' | 'date';
}

interface CompiledMeasureField {
  id: string;
  label: string;
  queryField?: string;
  type?: 'number' | 'money';
  currency?: PageCurrency;
  format?: string;
  unit?: string;
  metricCode?: string;
}

interface CompiledSourceConfig {
  sourceId?: string;
  componentId: string;
  componentType: ScaffoldBodyComponentType;
  dims: CompiledDimField[];
  measures: CompiledMeasureField[];
  resultScope?: 'complete';
  queryPaged?: boolean;
  aggregateTime?: boolean;
}

function cleanStr(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inferMeasureFormat(queryField: string, explicitFormat?: string): string | undefined {
  return inferMeasureRateFormat(queryField, explicitFormat);
}

function cleanMeasureType(value: unknown): 'number' | 'money' | undefined {
  return value === 'number' || value === 'money' ? value : undefined;
}

function resolveSpan(span: unknown, defaultSpan: number): number {
  return typeof span === 'number' && span >= 1 && span <= 12 ? span : defaultSpan;
}

function reserveUniqueSourceId(ctx: ScaffoldBuildContext, base: string): string {
  let candidate = base;
  let suffix = 2;
  while (Object.hasOwn(ctx.dataSources, candidate)) {
    candidate = `${base}-${suffix++}`;
  }
  return candidate;
}

export function nextUniqueId(
  ctx: ScaffoldBuildContext,
  prefix: string,
  preferred?: string,
): string {
  const trimmedPreferred = preferred?.trim() ?? '';
  const seed = trimmedPreferred.length > 0 ? trimmedPreferred : `${prefix}-${++ctx.seq}`;
  const cleaned = seed
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = cleaned.length > 0 ? cleaned : `${prefix}-${++ctx.seq}`;
  let candidate = base;
  let suffix = 2;
  while (ctx.usedComponentIds.has(candidate)) {
    candidate = `${base}-${suffix++}`;
  }
  ctx.usedComponentIds.add(candidate);
  return candidate;
}

function appendUniqueString(target: string[], value: string): void {
  if (!target.includes(value)) {
    target.push(value);
  }
}

function buildMeasureContract(
  m: CompiledMeasureField,
  qf: string,
  pageCurrency: PageCurrency,
): Record<string, unknown> {
  const moneyCurrency =
    m.queryField || m.type === 'money' || m.currency !== undefined
      ? resolveMeasureMoneyCurrency(m.queryField ?? m.label, pageCurrency, {
          type: m.type,
          currency: m.currency,
          unit: m.unit,
          format: m.format,
        })
      : undefined;
  return {
    type: moneyCurrency ? 'money' : 'number',
    role: 'measure',
    ...(moneyCurrency ? { currency: moneyCurrency } : {}),
    label: m.label,
    queryField: qf,
    ...(m.format ? { defaultFormat: m.format } : {}),
    ...(m.unit ? { unit: m.unit } : {}),
    ...(m.metricCode ? { metricCode: m.metricCode } : {}),
  };
}

function populateSourceFields(
  sourceId: string,
  dims: readonly CompiledDimField[],
  measures: readonly CompiledMeasureField[],
  pageCurrency: PageCurrency,
): {
  fields: Record<string, Record<string, unknown>>;
  outputDims: string[];
  outputMetrics: string[];
  pendingFieldIds: string[];
} {
  const fields: Record<string, Record<string, unknown>> = {};
  const outputDims: string[] = [];
  const outputMetrics: string[] = [];
  const pendingFieldIds: string[] = [];
  for (const dim of dims) {
    const qf = dim.queryField ?? `__PENDING_${sourceId}_${dim.id}__`;
    if (!dim.queryField) {
      pendingFieldIds.push(dim.id);
    }
    appendUniqueString(outputDims, qf);
    fields[dim.id] = {
      type: dim.type ?? 'string',
      role: 'dimension',
      label: dim.label,
      queryField: qf,
      nullable: false,
    };
  }
  for (const m of measures) {
    const qf = m.queryField ?? `__PENDING_${sourceId}_${m.id}__`;
    if (!m.queryField) {
      pendingFieldIds.push(m.id);
    }
    appendUniqueString(outputMetrics, qf);
    fields[m.id] = buildMeasureContract(m, qf, pageCurrency);
  }
  return { fields, outputDims, outputMetrics, pendingFieldIds };
}

function buildQueryObject(
  ctx: ScaffoldBuildContext,
  dsl: Record<string, unknown>,
  filterBindings: Record<string, Record<string, unknown>>,
  aggregateTime?: boolean,
): Record<string, unknown> {
  const paramBindings =
    Object.keys(ctx.defaultParamBindings).length > 0
      ? structuredClone(ctx.defaultParamBindings)
      : undefined;
  if (ctx.filterIds.has('time-modes')) {
    const agg = aggregateTime ? 1 : 0;
    const makeCase = (period: 'day' | 'week' | 'month'): Record<string, unknown> => ({
      ...(Object.keys(filterBindings).length > 0
        ? { filterBindings: structuredClone(filterBindings) }
        : {}),
      body: {
        dsl_list: [
          {
            ...structuredClone(dsl),
            filter: { dims: [], metrics: [], time: { is_aggregate: agg, period } },
          },
        ],
      },
    });
    return {
      language: 'dqe',
      timeModes: {
        filterId: 'time-modes',
        cases: { day: makeCase('day'), isoWeek: makeCase('week'), month: makeCase('month') },
      },
    };
  }
  return {
    language: 'dqe',
    ...(Object.keys(filterBindings).length > 0 ? { filterBindings } : {}),
    ...(paramBindings ? { paramBindings } : {}),
    body: { dsl_list: [dsl] },
  };
}

function registerCompiledDataSource(ctx: ScaffoldBuildContext, cfg: CompiledSourceConfig): string {
  const hasPending =
    cfg.dims.some((d): boolean => !d.queryField) ||
    cfg.measures.some((m): boolean => !m.queryField);
  const rawId = cfg.sourceId ?? (hasPending ? `slot-${cfg.componentId}` : `ds-${cfg.componentId}`);
  const sourceId = reserveUniqueSourceId(ctx, rawId);
  const { fields, outputDims, outputMetrics, pendingFieldIds } = populateSourceFields(
    sourceId,
    cfg.dims,
    cfg.measures,
    ctx.pageCurrency,
  );
  const hasTimeBinding = Object.values(ctx.defaultFilterBindings).some(
    (b): boolean => b.target === 'time',
  );
  const timeFilterObj = hasTimeBinding
    ? {
        is_aggregate: cfg.aggregateTime ? 1 : 0,
        ...(ctx.timeDslPeriod ? { period: ctx.timeDslPeriod } : {}),
      }
    : undefined;
  const dsl: Record<string, unknown> = {
    output_dims: outputDims,
    output_metrics: outputMetrics,
    filter: {
      dims: [],
      metrics: [],
      ...(timeFilterObj ? { time: timeFilterObj } : {}),
    },
    order: cfg.queryPaged ? { offset: 0, limit: 20 } : {},
  };
  const filterBindings = structuredClone(ctx.defaultFilterBindings);
  if (ctx.hasNumberRange && outputMetrics.length > 0) {
    const m0 = outputMetrics[0];
    if (ctx.filterIds.has('currency')) {
      const cnyQf = `${m0}RMB`;
      const usdQf = `${m0}USD`;
      appendUniqueString(outputMetrics, cnyQf);
      appendUniqueString(outputMetrics, usdQf);
      fields['amt-cny'] = {
        type: 'money',
        role: 'measure',
        currency: 'CNY',
        label: `${m0}(RMB)`,
        queryField: cnyQf,
      };
      fields['amt-usd'] = {
        type: 'money',
        role: 'measure',
        currency: 'USD',
        label: `${m0}(USD)`,
        queryField: usdQf,
      };
      filterBindings['amount-range'] = {
        target: 'numberRange',
        metricByFilter: { filterId: 'currency', cases: { CNY: cnyQf, USD: usdQf } },
      };
    } else {
      filterBindings['amount-range'] = { target: 'numberRange', metric: m0 };
    }
  }
  const source: Record<string, unknown> = {
    type: 'query',
    ...(cfg.resultScope ? { resultScope: cfg.resultScope } : {}),
    query: buildQueryObject(ctx, dsl, filterBindings, cfg.aggregateTime),
  };
  ctx.dataSources[sourceId] = { fields, source };
  if (pendingFieldIds.length > 0) {
    ctx.pendingSlots.push({
      slotId: sourceId,
      componentId: cfg.componentId,
      componentType: cfg.componentType,
      requiredFields: pendingFieldIds,
    });
  }
  return sourceId;
}

interface MetricCardPlan {
  measures: CompiledMeasureField[];
  props: Record<string, unknown>;
}

function resolveMetricCardVariant(
  spec: ComponentSlotSpec,
): 'primaryDetail' | 'compactStrip' | 'compactStack' {
  if (spec.variant === 'compactStrip' || spec.variant === 'compactStack') {
    return spec.variant;
  }
  if (spec.variant === 'primaryDetail') {
    return 'primaryDetail';
  }
  return Array.isArray(spec.extraMetrics) && spec.extraMetrics.length > 0
    ? 'compactStrip'
    : 'primaryDetail';
}

function registerMeasure(
  measures: CompiledMeasureField[],
  fieldByQf: Map<string, string>,
  field: CompiledMeasureField,
): string {
  if (field.queryField) {
    const existing = fieldByQf.get(field.queryField);
    if (existing) {
      return existing;
    }
    fieldByQf.set(field.queryField, field.id);
  }
  measures.push(field);
  return field.id;
}

function buildMetricCardExtras(
  spec: ComponentSlotSpec,
  variant: 'primaryDetail' | 'compactStrip' | 'compactStack',
  title: string,
  fieldId: (suffix: string) => string,
  measures: CompiledMeasureField[],
  fieldByQf: Map<string, string>,
): { extraRows: Array<Record<string, unknown>>; secondaryRows: Array<Record<string, unknown>> } {
  const extraRows: Array<Record<string, unknown>> = [];
  const secondaryRows: Array<Record<string, unknown>> = [];
  const rawExtras = Array.isArray(spec.extraMetrics) ? spec.extraMetrics : [];
  if (rawExtras.length > 0) {
    rawExtras.forEach((em, idx): void => {
      const emQf = cleanStr(em.metric);
      const emLabel = cleanStr(em.label) ?? emQf ?? `${title}明细${idx + 1}`;
      const emId = registerMeasure(measures, fieldByQf, {
        id: fieldId(`extra-${idx + 1}`),
        label: emLabel,
        queryField: emQf,
        type: cleanMeasureType(em.type),
        currency: normalizePageCurrency(em.currency),
        format: inferMeasureFormat(emQf ?? emLabel, cleanStr(em.format)),
        unit: cleanStr(em.unit),
      });
      const row = { label: emLabel, valueField: emId };
      if (variant === 'primaryDetail') {
        secondaryRows.push(row);
      } else {
        extraRows.push(row);
      }
    });
    return { extraRows, secondaryRows };
  }
  if (variant !== 'primaryDetail' && !cleanStr(spec.metric)) {
    const secondId = fieldId('val-2');
    measures.push({ id: secondId, label: `${title}明细` });
    extraRows.push({ label: `${title}明细`, valueField: secondId });
  }
  return { extraRows, secondaryRows };
}

function collectMetricChanges(
  spec: ComponentSlotSpec,
  fieldId: (suffix: string) => string,
  measures: CompiledMeasureField[],
  fieldByQf: Map<string, string>,
): Array<Record<string, unknown>> {
  const changeDefs: Array<{ label: string; metric: string }> = [];
  if (Array.isArray(spec.changes)) {
    for (const ch of spec.changes) {
      const m = cleanStr(ch?.metric);
      if (m) {
        changeDefs.push({ label: cleanStr(ch.label) ?? m, metric: m });
      }
    }
  }
  const yoy = cleanStr(spec.yoyMetric);
  if (yoy) {
    changeDefs.push({ label: '同比', metric: yoy });
  }
  const mom = cleanStr(spec.momMetric);
  if (mom) {
    changeDefs.push({ label: '环比', metric: mom });
  }
  return changeDefs.map((ch, idx): Record<string, unknown> => {
    const cid = registerMeasure(measures, fieldByQf, {
      id: fieldId(`chg-${idx + 1}`),
      label: ch.label,
      queryField: ch.metric,
      format: inferMeasureFormat(ch.metric, 'percent-adaptive-signed'),
    });
    return {
      label: ch.label,
      field: cid,
      ...(spec.colorRule === 'inverse'
        ? { colorRule: { mode: 'sign', positive: 'red', negative: 'green' } }
        : {}),
    };
  });
}

function buildMetricSelectTabAction(spec: ComponentSlotSpec): Record<string, unknown> | undefined {
  if (!isObjectRecord(spec.selectTab)) {
    return undefined;
  }
  const componentId = cleanStr(spec.selectTab.componentId);
  const tabId = cleanStr(spec.selectTab.tabId);
  if (!componentId || !tabId) {
    return undefined;
  }
  return { on: 'click', selectTab: { componentId, tabId } };
}

function buildPrimaryMetricRow(
  spec: ComponentSlotSpec,
  title: string,
  mainId: string,
  changes: Array<Record<string, unknown>>,
): Record<string, unknown> {
  const action = buildMetricSelectTabAction(spec);
  return {
    label: title,
    valueField: mainId,
    ...(spec.definitionTip ? { showDefinition: true } : {}),
    ...(changes.length > 0 ? { changes } : {}),
    ...(spec.colorRule === 'inverse'
      ? { colorRule: { mode: 'sign', positive: 'red', negative: 'green' } }
      : {}),
    ...(action ? { action } : {}),
  };
}

function planMetricCard(
  spec: ComponentSlotSpec,
  prefix?: string,
  sharedFieldByQf?: Map<string, string>,
): MetricCardPlan {
  const fieldId = (suffix: string): string => (prefix ? `${prefix}-${suffix}` : suffix);
  const fieldByQf = sharedFieldByQf ?? new Map<string, string>();
  const variant = resolveMetricCardVariant(spec);
  const mainQf = cleanStr(spec.metric);
  const title = cleanStr(spec.title) ?? mainQf ?? '核心指标';
  const measures: CompiledMeasureField[] = [];
  const mainId = registerMeasure(measures, fieldByQf, {
    id: prefix ? `${prefix}-val` : 'value',
    label: title,
    queryField: mainQf,
    type: cleanMeasureType(spec.measureType),
    currency: normalizePageCurrency(spec.currency),
    format: inferMeasureFormat(mainQf ?? title, cleanStr(spec.format)),
    unit: cleanStr(spec.unit),
    ...(spec.definitionTip ? { metricCode: mainIdCode(title, prefix) } : {}),
  });
  const changes = collectMetricChanges(spec, fieldId, measures, fieldByQf);
  const rows: Array<Record<string, unknown>> = [
    buildPrimaryMetricRow(spec, title, mainId, changes),
  ];
  const { extraRows, secondaryRows } = buildMetricCardExtras(
    spec,
    variant,
    title,
    fieldId,
    measures,
    fieldByQf,
  );
  rows.push(...extraRows);
  const progressQf = cleanStr(spec.progressMetric);
  let progress: Record<string, unknown> | undefined;
  if (spec.withProgress || progressQf) {
    const progressLabel = progressQf ?? '达成率';
    const rateId = registerMeasure(measures, fieldByQf, {
      id: fieldId('rate'),
      label: progressLabel,
      queryField: progressQf,
      format: 'percent-1',
    });
    progress = { valueField: rateId, label: progressLabel };
  }
  return {
    measures,
    props: {
      variant,
      rows,
      ...(secondaryRows.length > 0 ? { secondaryRows } : {}),
      ...(progress ? { progress } : {}),
    },
  };
}

function nonEmpty(value?: string): string | undefined {
  return value !== undefined && value.length > 0 ? value : undefined;
}

function mainIdCode(title: string, prefix?: string): string {
  const slug = title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const code = nonEmpty(prefix) ?? nonEmpty(slug) ?? 'KPI';
  return `MC_${code.toUpperCase()}`;
}

function buildMetricCard(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const plan = planMetricCard(spec);
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'metricCard',
    dims: [],
    measures: plan.measures,
    resultScope: 'complete',
    aggregateTime: true,
  });
  return { id, type: 'metricCard', layout: { span }, data: { main: sourceId }, props: plan.props };
}

export function buildKpiStripComponents(
  ctx: ScaffoldBuildContext,
  specs: readonly ComponentSlotSpec[],
  perSpan: number,
): Array<Record<string, unknown>> {
  const metricCards = specs.filter((s): boolean => s.type === 'metricCard');
  if (metricCards.length < 2) {
    return specs.map((c): Record<string, unknown> => buildBodyComponent(ctx, c, perSpan));
  }
  const sourceId = reserveUniqueSourceId(ctx, 'ds-kpi-strip');
  const allMeasures: CompiledMeasureField[] = [];
  const sharedFieldByQf = new Map<string, string>();
  let firstCardId = 'kpi-strip';
  let cardSeq = 0;
  const built = specs.map((c): Record<string, unknown> => {
    if (c.type !== 'metricCard') {
      return buildBodyComponent(ctx, c, perSpan);
    }
    cardSeq += 1;
    const id = nextUniqueId(ctx, 'metricCard', c.id);
    if (cardSeq === 1) {
      firstCardId = id;
    }
    const plan = planMetricCard(c, `k${cardSeq}`, sharedFieldByQf);
    allMeasures.push(...plan.measures);
    return {
      id,
      type: 'metricCard',
      layout: { span: resolveSpan(c.span, perSpan) },
      data: { main: sourceId },
      props: plan.props,
    };
  });
  registerCompiledDataSource(ctx, {
    sourceId,
    componentId: firstCardId,
    componentType: 'metricCard',
    dims: [],
    measures: allMeasures,
    resultScope: 'complete',
    aggregateTime: true,
  });
  return built;
}

function parseChartMetricEntry(raw: unknown): ChartMetricSpec | undefined {
  if (typeof raw === 'string') {
    const m = cleanStr(raw);
    return m ? { metric: m } : undefined;
  }
  if (!isObjectRecord(raw)) {
    return undefined;
  }
  const m = cleanStr(raw.metric);
  if (!m) {
    return undefined;
  }
  return {
    metric: m,
    label: cleanStr(raw.label),
    type: cleanMeasureType(raw.type),
    currency: normalizePageCurrency(raw.currency),
    kind: raw.kind === 'bar' || raw.kind === 'line' ? raw.kind : undefined,
    axis: raw.axis === 'primary' || raw.axis === 'secondary' ? raw.axis : undefined,
    unit: cleanStr(raw.unit),
    format: cleanStr(raw.format),
  };
}

function normalizeChartMetrics(spec: ComponentSlotSpec): ChartMetricSpec[] | null {
  if (Array.isArray(spec.metrics) && spec.metrics.length > 0) {
    const items: ChartMetricSpec[] = [];
    for (const raw of spec.metrics) {
      const entry = parseChartMetricEntry(raw);
      if (entry) {
        items.push(entry);
      }
    }
    if (items.length > 0) {
      return items;
    }
  }
  const single = cleanStr(spec.metric);
  if (single) {
    return [
      {
        metric: single,
        type: cleanMeasureType(spec.measureType),
        currency: normalizePageCurrency(spec.currency),
        unit: cleanStr(spec.unit),
        format: cleanStr(spec.format),
      },
    ];
  }
  return null;
}

function resolveAxisMoneySignature(
  items: readonly ChartMetricSpec[],
  axes: readonly ('primary' | 'secondary')[],
  target: 'primary' | 'secondary',
  pageCurrency: PageCurrency,
): { unit: string; currency?: PageCurrency } {
  const targetItems = items.filter((_item, i): boolean => axes[i] === target);
  if (targetItems.length === 0) {
    return { unit: '数值' };
  }
  const currencies = targetItems.map((item): PageCurrency | undefined =>
    resolveMeasureMoneyCurrency(item.metric, pageCurrency, item),
  );
  const firstCurrency = currencies[0];
  const uniformMoney =
    firstCurrency !== undefined && currencies.every((c): boolean => c === firstCurrency)
      ? firstCurrency
      : undefined;
  const explicitUnit = targetItems.find((item): boolean => Boolean(item.unit))?.unit;
  return {
    unit: explicitUnit ?? inferFallbackMeasureUnit(targetItems[0].metric, uniformMoney),
    currency: uniformMoney,
  };
}

function resolveAxisCanonicalUnits(
  items: readonly ChartMetricSpec[],
  axes: readonly ('primary' | 'secondary')[],
  pageCurrency: PageCurrency,
): {
  primary: { unit: string; currency?: PageCurrency };
  secondary: { unit: string; currency?: PageCurrency };
} {
  return {
    primary: resolveAxisMoneySignature(items, axes, 'primary', pageCurrency),
    secondary: resolveAxisMoneySignature(items, axes, 'secondary', pageCurrency),
  };
}

function resolveBarAxes(
  items: readonly ChartMetricSpec[],
  dualAxis: boolean,
): Array<'primary' | 'secondary'> {
  const hasExplicitAxis = items.some((m): boolean => m.axis !== undefined);
  const axes = items.map((m, idx): 'primary' | 'secondary' => {
    if (m.axis) {
      return m.axis;
    }
    return !hasExplicitAxis && dualAxis && idx > 0 ? 'secondary' : 'primary';
  });
  if (!axes.includes('primary') && axes.length > 0) {
    axes[0] = 'primary';
  }
  return axes;
}

function buildPlaceholderChartPlan(
  chartKind: 'barChart' | 'lineChart',
  dualAxis: boolean,
): { measures: CompiledMeasureField[]; series: Array<Record<string, unknown>>; dualAxis: boolean } {
  const measures: CompiledMeasureField[] = [
    { id: 'value', label: '主指标', ...(dualAxis ? { unit: '万元' } : {}) },
  ];
  if (dualAxis) {
    measures.push({ id: 'rate', label: '比率', format: 'percent-1', unit: '%' });
  }
  if (!dualAxis) {
    return { measures, series: [{ field: 'value', label: '主指标' }], dualAxis: false };
  }
  const series =
    chartKind === 'barChart'
      ? [
          { field: 'value', label: '主指标', kind: 'bar', axis: 'primary' },
          { field: 'rate', label: '比率', kind: 'line', axis: 'secondary' },
        ]
      : [
          { field: 'value', label: '主指标' },
          { field: 'rate', label: '比率' },
        ];
  return { measures, series, dualAxis: true };
}

function buildChartSeriesPlan(
  pageCurrency: PageCurrency,
  chartKind: 'barChart' | 'lineChart',
  spec: ComponentSlotSpec,
): { measures: CompiledMeasureField[]; series: Array<Record<string, unknown>>; dualAxis: boolean } {
  const isBar = chartKind === 'barChart';
  const allowDual = !(isBar && spec.horizontal);
  const items = normalizeChartMetrics(spec);
  if (!items) {
    return buildPlaceholderChartPlan(chartKind, allowDual && Boolean(spec.dualAxis));
  }
  const hasSecondary = items.some((m): boolean => m.axis === 'secondary');
  const hasMixedAttr = items.some((m): boolean => m.axis !== undefined || m.kind !== undefined);
  const dualAxis = allowDual && (Boolean(spec.dualAxis) || hasSecondary);
  const explicitBarMixed = isBar && allowDual && (dualAxis || hasMixedAttr);
  const axes = explicitBarMixed ? resolveBarAxes(items, dualAxis) : [];
  const axisUnits = explicitBarMixed
    ? resolveAxisCanonicalUnits(items, axes, pageCurrency)
    : undefined;
  const measures: CompiledMeasureField[] = [];
  const series: Array<Record<string, unknown>> = [];
  const fieldByQf = new Map<string, string>();
  items.forEach((item, idx): void => {
    const label = item.label ?? item.metric;
    const format = inferMeasureFormat(item.metric, item.format);
    const axisSig = explicitBarMixed && axisUnits ? axisUnits[axes[idx]] : undefined;
    const itemMoney = resolveMeasureMoneyCurrency(item.metric, pageCurrency, item);
    let unit = item.unit;
    if (!unit) {
      if (axisSig) {
        unit = axisSig.unit;
      } else {
        unit = dualAxis ? inferFallbackMeasureUnit(item.metric, itemMoney) : undefined;
      }
    }
    let measureType: 'number' | 'money' | undefined = item.type;
    if (axisSig) {
      measureType = axisSig.currency ? 'money' : 'number';
    }
    const fieldId = registerMeasure(measures, fieldByQf, {
      id: items.length === 1 ? 'value' : `m${idx + 1}`,
      label,
      queryField: item.metric,
      type: measureType,
      currency: axisSig ? axisSig.currency : item.currency,
      format,
      unit,
    });
    if (explicitBarMixed) {
      const axis = axes[idx];
      series.push({
        field: fieldId,
        label,
        kind: item.kind ?? (axis === 'secondary' ? 'line' : 'bar'),
        axis,
      });
    } else {
      series.push({ field: fieldId, label });
    }
  });
  return { measures, series, dualAxis };
}

function buildBarReferenceLineSeries(
  ctx: ScaffoldBuildContext,
  referenceLine: ComponentSlotSpec['referenceLine'],
  plan: {
    measures: CompiledMeasureField[];
    series: Array<Record<string, unknown>>;
    dualAxis: boolean;
  },
): Record<string, unknown> | undefined {
  if (
    !isObjectRecord(referenceLine) ||
    typeof referenceLine.value !== 'number' ||
    !Number.isFinite(referenceLine.value)
  ) {
    return undefined;
  }
  const refAxis = referenceLine.axis ?? (plan.dualAxis ? 'secondary' : undefined);
  const matchingSeries = plan.series.find((s): boolean => (refAxis ? s.axis === refAxis : true));
  const matchingMeasure = matchingSeries
    ? plan.measures.find((m): boolean => m.id === matchingSeries.field)
    : plan.measures[0];
  const matchingCurrency = matchingMeasure
    ? resolveMeasureMoneyCurrency(
        matchingMeasure.queryField ?? matchingMeasure.label,
        ctx.pageCurrency,
        matchingMeasure,
      )
    : undefined;
  const fallbackRefUnit = refAxis === 'secondary' ? '%' : '数值';
  const refUnit =
    matchingMeasure?.unit ??
    (matchingCurrency ? currencyBaseUnit(matchingCurrency) : fallbackRefUnit);
  return {
    value: referenceLine.value,
    label: cleanStr(referenceLine.label) ?? '达标红线',
    kind: 'line',
    unit: refUnit,
    ...(matchingCurrency ? { currency: matchingCurrency } : {}),
    ...(refAxis ? { axis: refAxis } : {}),
  };
}

function buildBarChart(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const dimQf = cleanStr(spec.dim);
  const plan = buildChartSeriesPlan(ctx.pageCurrency, 'barChart', spec);
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'barChart',
    dims: [{ id: 'category', label: dimQf ?? '分类', queryField: dimQf }],
    measures: plan.measures,
    resultScope: 'complete',
  });
  const series = [...plan.series];
  const refEntry = buildBarReferenceLineSeries(ctx, spec.referenceLine, plan);
  if (refEntry) {
    series.push(refEntry);
  }
  const props: Record<string, unknown> = {
    ...(spec.title ? { title: spec.title } : {}),
    categoryField: 'category',
    ...(spec.horizontal ? { horizontal: true } : {}),
    ...(plan.dualAxis ? { dualAxis: true } : {}),
    series,
  };
  return { id, type: 'barChart', layout: { span }, data: { main: sourceId }, props };
}

function buildLineChart(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const dimQf = cleanStr(spec.dim);
  const plan = buildChartSeriesPlan(ctx.pageCurrency, 'lineChart', spec);
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'lineChart',
    dims: [
      { id: 'period', label: dimQf ?? '时间', type: dimQf ? 'string' : 'date', queryField: dimQf },
    ],
    measures: plan.measures,
    resultScope: 'complete',
  });
  const props: Record<string, unknown> = {
    ...(spec.title ? { title: spec.title } : {}),
    xField: 'period',
    ...(plan.dualAxis ? { dualAxis: true } : {}),
    series: plan.series,
  };
  return { id, type: 'lineChart', layout: { span }, data: { main: sourceId }, props };
}

function buildPieChart(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const dimQf = cleanStr(spec.dim);
  const metricQf = cleanStr(spec.metric);
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'pieChart',
    dims: [{ id: 'category', label: dimQf ?? '分类', queryField: dimQf }],
    measures: [
      {
        id: 'value',
        label: metricQf ?? '金额',
        queryField: metricQf,
        format: metricQf ? inferMeasureFormat(metricQf, cleanStr(spec.format)) : undefined,
        unit: cleanStr(spec.unit),
      },
    ],
    resultScope: 'complete',
  });
  const metricLabel = metricQf ?? '金额';
  return {
    id,
    type: 'pieChart',
    layout: { span },
    data: { main: sourceId },
    props: {
      ...(spec.title ? { title: spec.title } : {}),
      categoryField: 'category',
      valueField: 'value',
      ...(spec.donut !== false ? { ring: '55%' } : {}),
      ...(spec.legendTable
        ? {
            legend: {
              type: 'table',
              position: 'right',
              columns: [
                { label: metricLabel, field: 'value' },
                { label: '占比', value: 'percentage', format: 'percent-1' },
              ],
            },
          }
        : {}),
    },
  };
}

function buildMapChart(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const mapKind = spec.map === 'world' ? 'world' : 'china';
  const dimQf = cleanStr(spec.dim);
  const metricQf = cleanStr(spec.metric);
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'mapChart',
    dims: [
      {
        id: 'region',
        label: dimQf ?? (mapKind === 'world' ? '国家/地区' : '省份'),
        queryField: dimQf,
      },
    ],
    measures: [
      {
        id: 'value',
        label: metricQf ?? '核心数值',
        queryField: metricQf,
        format: metricQf ? inferMeasureFormat(metricQf, cleanStr(spec.format)) : undefined,
        unit: cleanStr(spec.unit),
      },
    ],
    resultScope: 'complete',
  });
  return {
    id,
    type: 'mapChart',
    layout: { span },
    data: { main: sourceId },
    props: {
      ...(spec.title ? { title: spec.title } : {}),
      map: mapKind,
      nameField: 'region',
      valueField: 'value',
    },
  };
}

function collectTableDims(spec: ComponentSlotSpec): string[] {
  const out: string[] = [];
  if (Array.isArray(spec.dims)) {
    for (const item of spec.dims) {
      const s = cleanStr(item);
      if (s) {
        appendUniqueString(out, s);
      }
    }
  }
  const single = cleanStr(spec.dim);
  if (single) {
    appendUniqueString(out, single);
  }
  return out;
}

function buildTable(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const queryPaged = spec.pagination === 'query';
  const rawDims = collectTableDims(spec);
  const dimSet = new Set(rawDims);
  const seenMetricQfs = new Set<string>();
  const rawMetrics = (normalizeChartMetrics(spec) ?? []).filter((m): boolean => {
    if (dimSet.has(m.metric) || seenMetricQfs.has(m.metric)) {
      return false;
    }
    seenMetricQfs.add(m.metric);
    return true;
  });
  const hasReal = rawDims.length > 0 || rawMetrics.length > 0;
  const dims: CompiledDimField[] = hasReal
    ? rawDims.map((d, i): CompiledDimField => ({ id: `d${i + 1}`, label: d, queryField: d }))
    : [{ id: 'name', label: '名称' }];
  const measures: CompiledMeasureField[] = hasReal
    ? rawMetrics.map((m, i): CompiledMeasureField => ({
        id: `m${i + 1}`,
        label: m.label ?? m.metric,
        queryField: m.metric,
        type: m.type,
        currency: m.currency,
        format: inferMeasureFormat(m.metric, m.format),
        unit: m.unit,
      }))
    : [{ id: 'value', label: '数值' }];
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'table',
    dims,
    measures,
    ...(queryPaged ? { queryPaged: true } : { resultScope: 'complete' }),
  });
  const useCurrencyTitle = Boolean(spec.dynamicCurrencyTitle && ctx.filterIds.has('currency'));
  const drillHref = cleanStr(spec.drillHref);
  const columns = [
    ...dims.map((d, idx): Record<string, unknown> => ({
      field: d.id,
      title: d.label,
      ...(idx === 0 && drillHref
        ? {
            link: true,
            navigate: { href: drillHref, query: { [d.id]: { source: 'row', field: d.id } } },
          }
        : {}),
    })),
    ...measures.map((m): Record<string, unknown> => ({
      field: m.id,
      title: useCurrencyTitle ? { parts: [`${m.label}（`, { filter: 'currency' }, '）'] } : m.label,
      sortable: !queryPaged,
    })),
  ];
  const toolbar: Record<string, unknown> = {};
  if (spec.search && dims.length > 0) {
    toolbar.search = { fields: [dims[0].id], placeholder: `按${dims[0].label}搜索` };
  }
  if (spec.export) {
    toolbar.export = { format: 'xlsx' };
  }
  return {
    id,
    type: 'table',
    layout: { span },
    data: { main: sourceId },
    props: {
      ...(spec.title ? { title: spec.title } : {}),
      ...(spec.expand ? { expand: true } : {}),
      columns,
      pagination: queryPaged ? { mode: 'query' } : { mode: 'local', pageSize: 10 },
      ...(Object.keys(toolbar).length > 0 ? { toolbar } : {}),
    },
  };
}

function buildFilterGroup(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const filterId = `fg-${id}`;
  const dimQf = cleanStr(spec.dim);
  const options =
    Array.isArray(spec.options) && spec.options.length > 0
      ? spec.options
      : [
          { value: 'opt-a', label: '口径A' },
          { value: 'opt-b', label: '口径B' },
        ];
  if (!ctx.filterIds.has(filterId)) {
    ctx.filterIds.add(filterId);
    ctx.filters.push({
      id: filterId,
      type: 'dimension',
      dimension: filterId.replaceAll('-', '_'),
      label: spec.title ?? '口径切换',
      default: [options[0].value],
    });
    ctx.defaultFilterBindings[filterId] = {
      target: 'dimension',
      queryField: dimQf ?? `__PENDING_FILTER_${filterId}__`,
    };
  }
  return {
    id,
    type: 'filterGroup',
    layout: { span },
    props: { filterId, display: 'buttons', options },
  };
}

function buildFieldText(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const dimQf = cleanStr(spec.dim);
  const sourceId = registerCompiledDataSource(ctx, {
    componentId: id,
    componentType: 'fieldText',
    dims: [
      { id: 'content', label: cleanStr(spec.title) ?? dimQf ?? '说明文本', queryField: dimQf },
    ],
    measures: [],
    resultScope: 'complete',
  });
  return {
    id,
    type: 'fieldText',
    layout: { span },
    data: { main: sourceId },
    props: {
      ...(spec.title ? { title: spec.title } : {}),
      field: 'content',
      ...(spec.variant === 'narrativeShort' ? { variant: 'narrativeShort' } : {}),
    },
  };
}

function buildTabContainer(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const rawTabs =
    Array.isArray(spec.tabs) && spec.tabs.length > 0
      ? spec.tabs
      : [{ id: 'tab-1', label: '明细', components: [{ type: 'table' as const }] }];
  const tabs = rawTabs.map((tab, idx): Record<string, unknown> => {
    const trimmedTabId = tab.id?.trim() ?? '';
    const tabId = trimmedTabId.length > 0 ? trimmedTabId : `${id}-tab-${idx + 1}`;
    const children =
      Array.isArray(tab.components) && tab.components.length > 0
        ? tab.components
        : [{ type: 'table' as const }];
    const perSpan = computeDefaultSpan(children.length);
    return {
      id: tabId,
      label: tab.label,
      components: children.map((child): Record<string, unknown> =>
        buildBodyComponent(ctx, child, child.span ?? perSpan),
      ),
    };
  });
  return {
    id,
    type: 'tabContainer',
    layout: { span },
    props: {
      ...(spec.title ? { title: spec.title } : {}),
      ...(spec.variant === 'compact' ? { variant: 'compact' } : {}),
      tabs,
    },
  };
}

function buildCompositeCard(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  id: string,
  span: number,
): Record<string, unknown> {
  const children =
    Array.isArray(spec.components) && spec.components.length > 0
      ? spec.components
      : [{ type: 'filterGroup' as const }, { type: 'barChart' as const }];
  const dataChildCount = children.filter((c): boolean => c.type !== 'filterGroup').length;
  const builtChildren = children.map((child): Record<string, unknown> => {
    const stripTitle = Boolean(spec.title && dataChildCount === 1 && child.type !== 'filterGroup');
    const adjusted = stripTitle ? { ...child, title: undefined } : child;
    return buildBodyComponent(ctx, adjusted, child.span ?? 12);
  });
  return {
    id,
    type: 'compositeCard',
    layout: { span },
    props: {
      ...(spec.title ? { title: spec.title } : {}),
      components: builtChildren,
    },
  };
}

export function computeDefaultSpan(count: number): number {
  if (count <= 1) {
    return 12;
  }
  if (count === 2) {
    return 6;
  }
  if (count === 3) {
    return 4;
  }
  if (count === 4) {
    return 3;
  }
  if (count === 6) {
    return 2;
  }
  return 4;
}

const SIMPLE_BUILDERS: Record<
  Exclude<ScaffoldBodyComponentType, 'button' | 'text'>,
  (
    ctx: ScaffoldBuildContext,
    spec: ComponentSlotSpec,
    id: string,
    span: number,
  ) => Record<string, unknown>
> = {
  metricCard: buildMetricCard,
  barChart: buildBarChart,
  lineChart: buildLineChart,
  pieChart: buildPieChart,
  mapChart: buildMapChart,
  table: buildTable,
  tabContainer: buildTabContainer,
  compositeCard: buildCompositeCard,
  filterGroup: buildFilterGroup,
  fieldText: buildFieldText,
};

export function buildBodyComponent(
  ctx: ScaffoldBuildContext,
  spec: ComponentSlotSpec,
  defaultSpan: number,
): Record<string, unknown> {
  const id = nextUniqueId(ctx, spec.type, spec.id);
  const span = resolveSpan(spec.span, defaultSpan);
  if (spec.type === 'text') {
    return {
      id,
      type: 'text',
      layout: { span },
      props: {
        body: spec.body ?? spec.title ?? '口径说明',
        ...(spec.variant === 'plain' ? { variant: 'plain' } : {}),
      },
    };
  }
  if (spec.type === 'button') {
    const href = cleanStr(spec.href) ?? '/pages/detail';
    return {
      id,
      type: 'button',
      layout: { span },
      props: {
        label: spec.title ?? '查看详情',
        action: { on: 'click', navigate: { href } },
      },
    };
  }
  return SIMPLE_BUILDERS[spec.type](ctx, spec, id, span);
}
