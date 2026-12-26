/**
 * Automated quality & efficiency scorer and comparison report renderer for `mc-relay` evals.
 */
import { existsSync, readFileSync } from 'node:fs';
import { evaluateIocHeaderFilterOrder } from '../../../packages/page/src/ioc/ioc-header-order';
import { type EvalCaseTier, type RelayEvalCase, resolveCaseTier } from './cases';
import { type Attempt, type Evaluation, evaluate, type Observation, type Plan, relayRun } from './evidence';
import { iocChecks } from './ioc-static.mjs';
import { requireValue } from './require-value';

export interface TraceEvent {
  timestamp: string;
  op: string;
  durationMs: number;
  inputBytes: number;
  outputBytes: number;
  status: string;
  exitCode: number;
  key?: string;
  topic?: string;
  errorCount?: number;
  warningCount?: number;
  diagnosticCodes?: string[];
}

export interface EfficiencyMetrics {
  wallClockSec: number;
  totalToolCalls: number;
  contentReadCalls: number;
  contentReadErrors: number;
  validateCalls: number;
  validateFailures: number;
  firstPassValidate: boolean;
  usedDataSourceBuild: boolean;
  usedPagePatch: boolean;
  totalToolPayloadBytes: number;
  cliDurationMs: number;
  opCounts: Record<string, number>;
  readKeys: string[];
  boundaryViolations: string[];
}

export interface ValidationSummary {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  errorCodes: string[];
  warningCodes: string[];
}

export interface QualityMetrics {
  outputPresent: boolean;
  schemaValid: boolean;
  errorCount: number;
  warningCount: number;
  errorCodes: string[];
  warningCodes: string[];
  noInitial: boolean;
  noInline: boolean;
  dataSourceCount: number;
  headerFilterCount: number;
  headerLinkedCount: number;
  headerLinkageRate: number;
  dynamicCandidateFilterCount: number;
  searchableFilterCount: number;
  multiSelectFilterCount: number;
  hasFilterRows: boolean;
  querySourceFilterBindingAvg: number;
  caseChecks: Record<string, boolean>;
  qualityScore: number;
}

export interface CaseEvalResult {
  runtime?: Observation;
  ratings?: import('./evidence').Rating[];
  trial?: number;
  tier?: EvalCaseTier;
  caseId: string;
  caseTitle: string;
  packLabel: string;
  conversationId?: string;
  quality: QualityMetrics;
  efficiency: EfficiencyMetrics;
}

export interface CaseRepeatStat {
  passedTrials: number;
  totalTrials: number;
  passAt1: number;
  passPowK: number;
  passAllK: boolean;
}

export interface RepeatReliabilityStats {
  repeats: number;
  caseCount: number;
  passAt1: number;
  passPowK: number;
  perCase: Record<string, CaseRepeatStat>;
}

export interface TierEvalSummary {
  tier: EvalCaseTier;
  caseCount: number;
  trialCount: number;
  avgQualityScore: number;
  passRate: number;
  passAt1: number;
  passPowK: number;
}

export interface PackEvalSummary {
  evaluation?: Evaluation;
  packLabel: string;
  packPath: string;
  releaseId?: string;
  cases: CaseEvalResult[];
  avgQualityScore: number;
  passRate: number;
  avgHeaderLinkageRate: number;
  totalDynamicCandidates: number;
  totalToolCalls: number;
  totalValidateFailures: number;
  totalContentReads: number;
  avgWallClockSec: number;
  reliability?: RepeatReliabilityStats;
  tierSummary?: TierEvalSummary[];
}

type JsonObj = Record<string, unknown>;

function isObj(v: unknown): v is JsonObj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asArray(v: unknown): readonly unknown[] {
  return Array.isArray(v) ? v : [];
}

export function parseTraceFile(tracePath: string): TraceEvent[] {
  if (!existsSync(tracePath)) {
    return [];
  }
  const raw = readFileSync(tracePath, 'utf8').trim();
  if (!raw) {
    return [];
  }
  const out: TraceEvent[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) {
      continue;
    }
    try {
      out.push(JSON.parse(line) as TraceEvent);
    } catch {
      // Ignore malformed trailing lines
    }
  }
  return out;
}

interface TraceAcc {
  opCounts: Record<string, number>;
  readKeys: string[];
  contentReadCalls: number;
  contentReadErrors: number;
  validateCalls: number;
  validateFailures: number;
  firstValidatePassed: boolean | null;
  totalToolPayloadBytes: number;
  cliDurationMs: number;
}

function accumulateTraceEvent(acc: TraceAcc, ev: TraceEvent): void {
  acc.opCounts[ev.op] = (acc.opCounts[ev.op] ?? 0) + 1;
  acc.totalToolPayloadBytes += ev.outputBytes || 0;
  acc.cliDurationMs += ev.durationMs || 0;
  if (ev.op === 'content.read') {
    acc.contentReadCalls += 1;
    if (ev.topic && ev.key) {
      acc.readKeys.push(`${ev.topic}/${ev.key}`);
    }
    if (ev.status !== 'ok') {
      acc.contentReadErrors += 1;
    }
    return;
  }
  if (ev.op === 'page.validate') {
    acc.validateCalls += 1;
    const failed = ev.status !== 'ok' || (ev.errorCount ?? 0) > 0;
    if (failed) {
      acc.validateFailures += 1;
    }
    if (acc.firstValidatePassed === null) {
      acc.firstValidatePassed = !failed;
    }
  }
}

export function computeEfficiencyMetrics(
  events: readonly TraceEvent[],
  wallClockSec: number,
  boundaryViolations: string[] = [],
): EfficiencyMetrics {
  const acc: TraceAcc = {
    opCounts: {},
    readKeys: [],
    contentReadCalls: 0,
    contentReadErrors: 0,
    validateCalls: 0,
    validateFailures: 0,
    firstValidatePassed: null,
    totalToolPayloadBytes: 0,
    cliDurationMs: 0,
  };
  for (const ev of events) {
    accumulateTraceEvent(acc, ev);
  }

  return {
    wallClockSec: Math.round(wallClockSec * 10) / 10,
    totalToolCalls: events.length,
    contentReadCalls: acc.contentReadCalls,
    contentReadErrors: acc.contentReadErrors,
    validateCalls: acc.validateCalls,
    validateFailures: acc.validateFailures,
    firstPassValidate: acc.firstValidatePassed === true,
    usedDataSourceBuild: (acc.opCounts['dataSource.build'] ?? 0) > 0,
    usedPagePatch: (acc.opCounts['page.patch'] ?? 0) > 0,
    totalToolPayloadBytes: acc.totalToolPayloadBytes,
    cliDurationMs: acc.cliDurationMs,
    opCounts: acc.opCounts,
    readKeys: acc.readKeys,
    boundaryViolations,
  };
}

const COMPONENT_CHILD_KEYS = ['component', 'components', 'sections', 'tabs'] as const;
const PROPS_CHILD_KEYS = ['components', 'tabs', 'body'] as const;

function walkComponents(node: unknown, out: JsonObj[]): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of asArray(node)) {
      walkComponents(item, out);
    }
    return;
  }
  const obj = node as JsonObj;
  if (typeof obj.type === 'string' && typeof obj.id === 'string') {
    out.push(obj);
  }
  for (const key of COMPONENT_CHILD_KEYS) {
    if (obj[key] && typeof obj[key] === 'object') {
      walkComponents(obj[key], out);
    }
  }
  if (isObj(obj.props)) {
    for (const key of PROPS_CHILD_KEYS) {
      if (obj.props[key] && typeof obj.props[key] === 'object') {
        walkComponents(obj.props[key], out);
      }
    }
  }
}

function collectStringIds(items: readonly unknown[], seen: Set<string>): void {
  for (const id of items) {
    if (typeof id === 'string') {
      seen.add(id);
    }
  }
}

function collectFilterRowIds(rows: readonly unknown[], seen: Set<string>): void {
  for (const row of rows) {
    if (isObj(row) && Array.isArray(row.filterIds)) {
      collectStringIds(asArray(row.filterIds), seen);
    }
  }
}

function collectHeaderFilterInfo(components: readonly JsonObj[]): {
  headerFilterIds: string[];
  hasFilterRows: boolean;
} {
  const seen = new Set<string>();
  let hasFilterRows = false;
  for (const comp of components) {
    if (comp.type !== 'iocHeader' || !isObj(comp.props)) {
      continue;
    }
    const props = comp.props;
    if (Array.isArray(props.filterIds)) {
      collectStringIds(asArray(props.filterIds), seen);
    }
    const filterRows = asArray(props.filterRows);
    if (filterRows.length > 0) {
      hasFilterRows = true;
      collectFilterRowIds(filterRows, seen);
    }
  }
  return { headerFilterIds: [...seen], hasFilterRows };
}

function collectCandidateDsIds(doc: JsonObj): Set<string> {
  const ids = new Set<string>();
  for (const f of asArray(doc.filters)) {
    if (isObj(f) && isObj(f.candidates) && typeof f.candidates.dataSource === 'string') {
      ids.add(f.candidates.dataSource);
    }
  }
  return ids;
}

function hasQueryPagination(obj?: JsonObj): boolean {
  return Boolean(obj && isObj(obj.pagination) && obj.pagination.mode === 'query');
}

function firstDslEntry(query?: JsonObj): JsonObj | undefined {
  const body = query && isObj(query.body) ? query.body : undefined;
  const dslList = body ? asArray(body.dsl_list) : [];
  return isObj(dslList[0]) ? dslList[0] : undefined;
}

function isQueryPagedSource(source: JsonObj, query?: JsonObj): boolean {
  if (source.type === 'pagedUnion' || source.type === 'pagedJoin') {
    return true;
  }
  if (hasQueryPagination(source) || hasQueryPagination(query)) {
    return true;
  }
  const firstDsl = firstDslEntry(query);
  if (!firstDsl) {
    return false;
  }
  return (
    (isObj(firstDsl.order) && typeof firstDsl.order.limit === 'number') || isObj(firstDsl.page_info)
  );
}

function inspectDataSources(doc: JsonObj): {
  noInitial: boolean;
  noInline: boolean;
  dataSourceCount: number;
  consumedInBindings: Set<string>;
  avgBindingsPerBizQuery: number;
  candidateDsIds: Set<string>;
  hasServerQueryPagination: boolean;
} {
  const dsMap = isObj(doc.dataSources) ? doc.dataSources : {};
  const candidateDsIds = collectCandidateDsIds(doc);
  let noInitial = true;
  let noInline = true;
  let bizQueryCount = 0;
  let bizBindingTotal = 0;
  let hasServerQueryPagination = false;
  const consumedInBindings = new Set<string>();

  for (const [id, ds] of Object.entries(dsMap)) {
    if (!isObj(ds) || !isObj(ds.source)) {
      continue;
    }
    if (ds.source.type === 'inline') {
      noInline = false;
    }
    if (ds.source.initial !== undefined) {
      noInitial = false;
    }
    const query = isObj(ds.source.query) ? ds.source.query : undefined;
    if (isQueryPagedSource(ds.source, query)) {
      hasServerQueryPagination = true;
    }
    if (!query) {
      continue;
    }
    const bindings = isObj(query.filterBindings) ? Object.keys(query.filterBindings) : [];
    for (const fid of bindings) {
      consumedInBindings.add(fid);
    }
    if (!candidateDsIds.has(id)) {
      bizQueryCount += 1;
      bizBindingTotal += bindings.length;
    }
  }

  return {
    noInitial,
    noInline,
    dataSourceCount: Object.keys(dsMap).length,
    consumedInBindings,
    avgBindingsPerBizQuery:
      bizQueryCount > 0 ? Math.round((bizBindingTotal / bizQueryCount) * 100) / 100 : 0,
    candidateDsIds,
    hasServerQueryPagination,
  };
}

function hasObjectKeyDeep(node: unknown, targetKey: string): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }
  if (Array.isArray(node)) {
    return asArray(node).some((item): boolean => hasObjectKeyDeep(item, targetKey));
  }
  const obj = node as JsonObj;
  if (targetKey in obj && obj[targetKey] !== undefined) {
    return true;
  }
  return Object.values(obj).some((val): boolean => hasObjectKeyDeep(val, targetKey));
}

function collectFilterFeatures(doc: JsonObj): {
  dynamicCount: number;
  searchableCount: number;
  multiSelectCount: number;
  unitFilterIds: Set<string>;
} {
  let dynamicCount = 0;
  let searchableCount = 0;
  let multiSelectCount = 0;
  const unitFilterIds = new Set<string>();
  for (const f of asArray(doc.filters)) {
    if (!isObj(f)) {
      continue;
    }
    if (isObj(f.candidates) && typeof f.candidates.dataSource === 'string') {
      dynamicCount += 1;
    }
    if (f.searchable === true) {
      searchableCount += 1;
    }
    if (isObj(f.selection) && f.selection.mode === 'multiple') {
      multiSelectCount += 1;
    }
    if (f.type === 'unit' && typeof f.id === 'string') {
      unitFilterIds.add(f.id);
    }
  }
  return { dynamicCount, searchableCount, multiSelectCount, unitFilterIds };
}

function evaluateStructureCaseChecks(
  req: RelayEvalCase['requirements'],
  doc: JsonObj,
  components: readonly JsonObj[],
  dsInfo: ReturnType<typeof inspectDataSources>,
  checks: Record<string, boolean>,
): void {
  if (req.requireQueryPagination) {
    const tableQueryPaged = components.some(
      (c): boolean =>
        c.type === 'table' &&
        isObj(c.props) &&
        isObj(c.props.pagination) &&
        c.props.pagination.mode === 'query',
    );
    checks.queryPagination = tableQueryPaged && dsInfo.hasServerQueryPagination;
  }
  if (req.requireNavigate) {
    checks.navigate = hasObjectKeyDeep(doc.sections, 'navigate');
  }
  if (req.minMetricCards) {
    checks.minMetricCards =
      components.filter((c): boolean => c.type === 'metricCard').length >= req.minMetricCards;
  }
  if (req.minCharts) {
    const charts = components.filter(
      (c): boolean => typeof c.type === 'string' && c.type.endsWith('Chart'),
    );
    checks.minCharts = charts.length >= req.minCharts;
  }
  if (req.minTables) {
    checks.minTables = components.filter((c): boolean => c.type === 'table').length >= req.minTables;
  }
  if (req.preservedDataSources) {
    const dsMap = isObj(doc.dataSources) ? doc.dataSources : {};
    checks.preservedDataSources = req.preservedDataSources.every((id): boolean => id in dsMap);
  }
  if (req.preservedSectionIds) {
    const secIds = new Set(
      asArray(doc.sections)
        .filter(isObj)
        .map((s): unknown => s.id)
        .filter((id): id is string => typeof id === 'string'),
    );
    checks.preservedSectionIds = req.preservedSectionIds.every((id): boolean => secIds.has(id));
  }
}

function collectQueryFieldsFromSource(ds: JsonObj, out: Set<string>): void {
  if (isObj(ds.fields)) {
    for (const fieldDef of Object.values(ds.fields)) {
      if (isObj(fieldDef) && typeof fieldDef.queryField === 'string') {
        out.add(fieldDef.queryField);
      }
    }
  }
  const body = isObj(ds.source) && isObj(ds.source.query) ? ds.source.query.body : undefined;
  const dslList = isObj(body) ? asArray(body.dsl_list) : [];
  for (const item of dslList) {
    if (!isObj(item)) {
      continue;
    }
    for (const key of ['output_metrics', 'output_dims'] as const) {
      if (!Array.isArray(item[key])) {
        continue;
      }
      for (const name of asArray(item[key])) {
        if (typeof name === 'string') {
          out.add(name);
        }
      }
    }
  }
}

function collectDocumentQueryFields(doc: JsonObj): Set<string> {
  const out = new Set<string>();
  const dsMap = isObj(doc.dataSources) ? doc.dataSources : {};
  for (const ds of Object.values(dsMap)) {
    if (isObj(ds)) {
      collectQueryFieldsFromSource(ds, out);
    }
  }
  return out;
}

function collectTextNoticeContent(components: readonly JsonObj[]): string {
  const parts: string[] = [];
  for (const c of components) {
    if (c.type !== 'text' || !isObj(c.props)) {
      continue;
    }
    for (const key of ['body', 'content', 'text'] as const) {
      if (typeof c.props[key] === 'string') {
        parts.push(c.props[key]);
      }
    }
  }
  return parts.join('\n');
}

function hasFilterType(doc: JsonObj, filterType: string): boolean {
  return asArray(doc.filters).some((f): boolean => isObj(f) && f.type === filterType);
}

function hasDataSourceType(doc: JsonObj, sourceType: string): boolean {
  const dsMap = isObj(doc.dataSources) ? doc.dataSources : {};
  return Object.values(dsMap).some(
    (ds): boolean => isObj(ds) && isObj(ds.source) && ds.source.type === sourceType,
  );
}

function evaluateMetricFidelityChecks(
  req: RelayEvalCase['requirements'],
  doc: JsonObj,
  components: readonly JsonObj[],
  checks: Record<string, boolean>,
): void {
  if (req.requirePagedUnion) {
    checks.pagedUnion = hasDataSourceType(doc, 'pagedUnion');
  }
  if (req.requireNumberRange) {
    checks.numberRange = hasFilterType(doc, 'numberRange');
  }
  if (req.requireTimePoint) {
    checks.timePoint = hasFilterType(doc, 'timePoint');
  }
  if (req.requiredNoticeKeywords && req.requiredNoticeKeywords.length > 0) {
    const noticeText = collectTextNoticeContent(components);
    checks.noticeKeywords = req.requiredNoticeKeywords.every((kw): boolean =>
      noticeText.includes(kw),
    );
  }
  if (req.requiredQueryFields && req.requiredQueryFields.length > 0) {
    const present = collectDocumentQueryFields(doc);
    checks.requiredQueryFields = req.requiredQueryFields.every((f): boolean => present.has(f));
  }
}

const CRITICAL_WARNING_CODES = new Set([
  'IOC_HEADER_FILTER_NO_CONSUMER',
  'IOC_HEADER_DIMENSION_NO_CANDIDATES',
  'HIERARCHY_FILTER_MISSING_LEVEL_BINDING',
  'IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY',
  'IOC_HEADER_AMBIGUOUS_SELECT_LABELS',
  'IOC_HEADER_FILTER_ORDER_MISMATCH',
  'CURRENCY_FILTER_DROPDOWN_FORBIDDEN',
  'PLAIN_SECTION_BARE_CHART',
]);

function collectNumberRangeUnitFilters(fMap: ReadonlyMap<string, JsonObj>): Set<string> {
  const out = new Set<string>();
  for (const def of fMap.values()) {
    if (def.type !== 'numberRange' || !isObj(def.units)) {
      continue;
    }
    if (typeof def.units.filterId === 'string') {
      out.add(def.units.filterId);
    }
  }
  return out;
}

function checkStrictHeaderOrder(
  doc: JsonObj,
  components: readonly JsonObj[],
  consumedInBindings: ReadonlySet<string>,
): boolean {
  const hdr = components.find((c): boolean => c.type === 'iocHeader');
  if (!hdr || !isObj(hdr.props)) {
    return false;
  }
  const fMap = new Map<string, JsonObj>();
  for (const f of asArray(doc.filters)) {
    if (isObj(f) && typeof f.id === 'string') {
      fMap.set(f.id, f);
    }
  }
  const evaluation = evaluateIocHeaderFilterOrder(hdr.props, fMap, {
    queryBoundFilters: consumedInBindings,
    numberRangeUnitFilters: collectNumberRangeUnitFilters(fMap),
  });
  return evaluation.primaryIds.length > 0 && !evaluation.hardOutOfOrder;
}

function evaluateCaseChecks(params: {
  caseDef: RelayEvalCase;
  doc: JsonObj;
  components: readonly JsonObj[];
  dsInfo: ReturnType<typeof inspectDataSources>;
  filterFeat: ReturnType<typeof collectFilterFeatures>;
  efficiency: EfficiencyMetrics;
}): Record<string, boolean> {
  const { caseDef, doc, components, dsInfo, filterFeat, efficiency } = params;
  const req = caseDef.requirements;
  const checks: Record<string, boolean> = iocChecks(caseDef.id, doc, components);
  checks.minDynamicCandidates = filterFeat.dynamicCount >= req.minDynamicCandidateFilters;
  if (req.requireInlineHeaderDimTime || req.requireStrictHeaderOrder) {
    checks.strictHeaderOrder = checkStrictHeaderOrder(doc, components, dsInfo.consumedInBindings);
  }
  if (req.requireSearchable) {
    checks.searchable = filterFeat.searchableCount >= 1;
  }
  if (req.requireMultiSelect) {
    checks.multiSelect = filterFeat.multiSelectCount >= 1;
  }
  if (req.requireFilterGroup) {
    checks.filterGroup = components.some((c): boolean => c.type === 'filterGroup');
  }
  if (req.requireVisibleWhen) {
    checks.visibleWhen = hasObjectKeyDeep(doc.sections, 'visibleWhen');
  }
  if (req.requirePagePatch) {
    checks.usedPagePatch = efficiency.usedPagePatch;
  }
  if (req.requiredComponents && req.requiredComponents.length > 0) {
    const present = new Set(components.map((c): string => String(c.type)));
    checks.requiredComponents = req.requiredComponents.every((t): boolean => present.has(t));
  }
  evaluateStructureCaseChecks(req, doc, components, dsInfo, checks);
  evaluateMetricFidelityChecks(req, doc, components, checks);
  if (caseDef.check) {
    Object.assign(checks, caseDef.check(doc, caseDef.seedPage));
  }
  return checks;
}

function computeQualityScore(params: {
  validation: ValidationSummary;
  withoutInitial: boolean;
  withoutInline: boolean;
  headerLinkageRate: number;
  dynamicCount: number;
  minDynamic: number;
  caseChecks: Record<string, boolean>;
}): number {
  const {
    validation,
    withoutInitial,
    withoutInline,
    headerLinkageRate,
    dynamicCount,
    minDynamic,
    caseChecks,
  } = params;
  let score = 0;
  if (validation.valid && validation.errorCount === 0) {
    score += 25;
  }
  if (withoutInitial) {
    score += 10;
  }
  if (withoutInline) {
    score += 5;
  }
  score += Math.round(headerLinkageRate * 25);
  const dynRatio = minDynamic > 0 ? Math.min(1, dynamicCount / minDynamic) : 1;
  score += Math.round(dynRatio * 20);
  const checkVals = Object.values(caseChecks);
  const checkRate = checkVals.length > 0 ? checkVals.filter(Boolean).length / checkVals.length : 1;
  score += Math.round(checkRate * 15);
  const criticalWarnings = validation.warningCodes.filter((c): boolean =>
    CRITICAL_WARNING_CODES.has(c),
  ).length;
  score -= criticalWarnings * 8;
  return Math.max(0, Math.min(100, score));
}

function emptyScoreResult(params: {
  caseDef: RelayEvalCase;
  packLabel: string;
  validation: ValidationSummary;
  efficiency: EfficiencyMetrics;
  conversationId?: string;
}): CaseEvalResult {
  const { caseDef, packLabel, validation, efficiency, conversationId } = params;
  return {
    tier: resolveCaseTier(caseDef),
    caseId: caseDef.id,
    caseTitle: caseDef.title,
    packLabel,
    conversationId,
    quality: {
      outputPresent: false,
      schemaValid: false,
      errorCount: Math.max(1, validation.errorCount),
      warningCount: validation.warningCount,
      errorCodes: validation.errorCodes.length > 0 ? validation.errorCodes : ['OUTPUT_MISSING'],
      warningCodes: validation.warningCodes,
      noInitial: false,
      noInline: false,
      dataSourceCount: 0,
      headerFilterCount: 0,
      headerLinkedCount: 0,
      headerLinkageRate: 0,
      dynamicCandidateFilterCount: 0,
      searchableFilterCount: 0,
      multiSelectFilterCount: 0,
      hasFilterRows: false,
      querySourceFilterBindingAvg: 0,
      caseChecks: {},
      qualityScore: 0,
    },
    efficiency,
  };
}

export function scoreCaseOutput(params: {
  caseDef: RelayEvalCase;
  packLabel: string;
  pageDoc: JsonObj | null;
  validation: ValidationSummary;
  efficiency: EfficiencyMetrics;
  conversationId?: string;
}): CaseEvalResult {
  const { caseDef, packLabel, pageDoc, validation, efficiency, conversationId } = params;
  if (!pageDoc) {
    return emptyScoreResult({
      caseDef,
      packLabel,
      validation,
      efficiency,
      conversationId,
    });
  }

  const components: JsonObj[] = [];
  walkComponents(pageDoc.sections, components);
  const { headerFilterIds, hasFilterRows } = collectHeaderFilterInfo(components);
  const dsInfo = inspectDataSources(pageDoc);
  const filterFeat = collectFilterFeatures(pageDoc);
  const hasMissingConsumerWarning = new Set(validation.warningCodes).has(
    'IOC_HEADER_FILTER_NO_CONSUMER',
  );
  const headerLinkedCount = headerFilterIds.filter(
    (id): boolean => dsInfo.consumedInBindings.has(id) || filterFeat.unitFilterIds.has(id),
  ).length;
  const rawRate = headerFilterIds.length > 0 ? headerLinkedCount / headerFilterIds.length : 0;
  const headerLinkageRate = hasMissingConsumerWarning
    ? Math.min(rawRate, 0.75)
    : Math.round(rawRate * 100) / 100;

  const caseChecks = evaluateCaseChecks({
    caseDef,
    doc: pageDoc,
    components,
    dsInfo,
    filterFeat,
    efficiency,
  });
  const qualityScore = computeQualityScore({
    validation,
    withoutInitial: dsInfo.noInitial,
    withoutInline: dsInfo.noInline,
    headerLinkageRate,
    dynamicCount: filterFeat.dynamicCount,
    minDynamic: caseDef.requirements.minDynamicCandidateFilters,
    caseChecks,
  });

  return {
    tier: resolveCaseTier(caseDef),
    caseId: caseDef.id,
    caseTitle: caseDef.title,
    packLabel,
    conversationId,
    quality: {
      outputPresent: true,
      schemaValid: validation.valid && validation.errorCount === 0,
      errorCount: validation.errorCount,
      warningCount: validation.warningCount,
      errorCodes: validation.errorCodes,
      warningCodes: validation.warningCodes,
      noInitial: dsInfo.noInitial,
      noInline: dsInfo.noInline,
      dataSourceCount: dsInfo.dataSourceCount,
      headerFilterCount: headerFilterIds.length,
      headerLinkedCount,
      headerLinkageRate,
      dynamicCandidateFilterCount: filterFeat.dynamicCount,
      searchableFilterCount: filterFeat.searchableCount,
      multiSelectFilterCount: filterFeat.multiSelectCount,
      hasFilterRows,
      querySourceFilterBindingAvg: dsInfo.avgBindingsPerBizQuery,
      caseChecks,
      qualityScore,
    },
    efficiency,
  };
}

const TIER_ORDER: readonly EvalCaseTier[] = ['regression', 'capability', 'holdout'];

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function combination(n: number, r: number): number {
  if (r < 0 || r > n) {
    return 0;
  }
  if (r === 0 || r === n) {
    return 1;
  }
  const k = Math.min(r, n - r);
  let result = 1;
  for (let i = 1; i <= k; i++) {
    result = (result * (n - k + i)) / i;
  }
  return result;
}

function isTrialPassing(sample: CaseEvalResult): boolean {
  if (!sample.quality.outputPresent || !sample.quality.schemaValid) {
    return false;
  }
  return Object.values(sample.quality.caseChecks).every(Boolean);
}

export function computeRepeatReliability(
  cases: readonly CaseEvalResult[],
  repeats?: number,
): RepeatReliabilityStats {
  const grouped = new Map<string, CaseEvalResult[]>();
  for (const sample of cases) {
    const bucket = grouped.get(sample.caseId) ?? [];
    bucket.push(sample);
    grouped.set(sample.caseId, bucket);
  }
  let inferredMax = 1;
  for (const bucket of grouped.values()) {
    if (bucket.length > inferredMax) {
      inferredMax = bucket.length;
    }
  }
  const k = Math.max(1, repeats ?? inferredMax);
  const perCase: Record<string, CaseRepeatStat> = {};
  let sumPassAt1 = 0;
  let sumPassPowK = 0;

  for (const [caseId, trials] of grouped.entries()) {
    const totalTrials = trials.length;
    const passedTrials = trials.filter(isTrialPassing).length;
    const passAt1 = totalTrials > 0 ? passedTrials / totalTrials : 0;
    const passPowK =
      totalTrials >= k ? combination(passedTrials, k) / combination(totalTrials, k) : 0;
    const passAllK = totalTrials >= k && passedTrials === totalTrials;
    perCase[caseId] = {
      passedTrials,
      totalTrials,
      passAt1: round4(passAt1),
      passPowK: round4(passPowK),
      passAllK,
    };
    sumPassAt1 += passAt1;
    sumPassPowK += passPowK;
  }

  const caseCount = grouped.size;
  return {
    repeats: k,
    caseCount,
    passAt1: caseCount > 0 ? round4(sumPassAt1 / caseCount) : 0,
    passPowK: caseCount > 0 ? round4(sumPassPowK / caseCount) : 0,
    perCase,
  };
}

export function summarizeByTier(
  cases: readonly CaseEvalResult[],
  repeats?: number,
): TierEvalSummary[] {
  const summaries: TierEvalSummary[] = [];
  for (const tier of TIER_ORDER) {
    const bucket = cases.filter((c): boolean => (c.tier ?? 'regression') === tier);
    if (bucket.length === 0) {
      continue;
    }
    const rel = computeRepeatReliability(bucket, repeats);
    const n = bucket.length;
    const avgQualityScore =
      Math.round((bucket.reduce((s, c): number => s + c.quality.qualityScore, 0) / n) * 10) / 10;
    const passRate =
      Math.round((bucket.filter((c): boolean => c.quality.schemaValid).length / n) * 1000) / 10;
    summaries.push({
      tier,
      caseCount: rel.caseCount,
      trialCount: n,
      avgQualityScore,
      passRate,
      passAt1: rel.passAt1,
      passPowK: rel.passPowK,
    });
  }
  return summaries;
}

export function summarizePackResults(
  packLabel: string,
  packPath: string,
  cases: CaseEvalResult[],
  releaseId?: string,
  plan?: Plan,
): PackEvalSummary {
  const uniqueCaseIds = [...new Set(cases.map((c): string => c.caseId))];
  const reliability = computeRepeatReliability(cases, plan?.repeats);
  const tierSummary = summarizeByTier(cases, plan?.repeats);
  const evaluation = evaluate(
    plan ?? {
      batchId: packLabel,
      source: 'relay',
      model: 'unspecified',
      releaseId,
      caseIds: uniqueCaseIds,
      repeats: reliability.repeats,
    },
    cases.map((c): Attempt => {
      const run = relayRun(c, c.trial ?? 1);
      if (plan && plan.repeats > 1 && !c.conversationId) {
        run.checks.push({
          checkId: 'independent-session',
          dimension: 'stability',
          status: 'blocked',
          evidence: '',
          required: true,
        });
      }
      return run;
    }),
  );
  const n = Math.max(1, cases.length);
  const avgQualityScore =
    Math.round((cases.reduce((s, c): number => s + c.quality.qualityScore, 0) / n) * 10) / 10;
  const passRate =
    Math.round((cases.filter((c): boolean => c.quality.schemaValid).length / n) * 1000) / 10;
  const avgHeaderLinkageRate =
    Math.round((cases.reduce((s, c): number => s + c.quality.headerLinkageRate, 0) / n) * 1000) /
    10;
  const totalDynamicCandidates = cases.reduce(
    (s, c): number => s + c.quality.dynamicCandidateFilterCount,
    0,
  );
  const totalToolCalls = cases.reduce((s, c): number => s + c.efficiency.totalToolCalls, 0);
  const totalValidateFailures = cases.reduce(
    (s, c): number => s + c.efficiency.validateFailures,
    0,
  );
  const totalContentReads = cases.reduce((s, c): number => s + c.efficiency.contentReadCalls, 0);
  const avgWallClockSec =
    Math.round((cases.reduce((s, c): number => s + c.efficiency.wallClockSec, 0) / n) * 10) / 10;

  return {
    packLabel,
    packPath,
    releaseId,
    cases,
    avgQualityScore,
    evaluation,
    passRate,
    avgHeaderLinkageRate,
    totalDynamicCandidates,
    totalToolCalls,
    totalValidateFailures,
    totalContentReads,
    avgWallClockSec,
    reliability,
    tierSummary,
  };
}

export function renderComparisonReport(params: {
  runId: string;
  model: string;
  packs: PackEvalSummary[];
}): string {
  const lines: string[] = [
    `# mc-relay 本地质量与效率评测报告（${params.runId}）`,
    '',
    `- **评测模型**：\`${params.model}\``,
    `- **对比包数**：${params.packs.length}`,
    '',
    '## 1. 汇总对比（质量 + 效率）',
    '',
    '| Pack 版本 | 平均质量分 | Schema 通过率 | 页头筛选联动率 | 动态候选总数 | 总工具调用 | Validate 失败重试 | 读卡次数 | 平均耗时(s) |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const p of params.packs) {
    const summaryCells = [
      `\`${p.packLabel}\``,
      `**${p.avgQualityScore}**`,
      `${p.passRate}%`,
      `${p.avgHeaderLinkageRate}%`,
      String(p.totalDynamicCandidates),
      String(p.totalToolCalls),
      String(p.totalValidateFailures),
      String(p.totalContentReads),
      String(p.avgWallClockSec),
    ];
    lines.push(`| ${summaryCells.join(' | ')} |`);
  }

  appendTierAndReliabilitySummary(lines, params.packs);
  appendTaskResults(lines, params.packs);
  lines.push('', '## 2. 分场景明细', '');
  lines.push(
    '| 场景 | Pack | 质量分 | 合法/Err/Warn | 零Initial | 动态候选 | 页头联动 | 均值绑定数 | 工具调用(读卡/校验败) | 耗时(s) | 关键 Warn |',
    '|---|---|---:|---|---|---|---|---:|---|---:|---|',
  );

  for (const p of params.packs) {
    for (const c of p.cases) {
      const q = c.quality;
      const e = c.efficiency;
      const warnStr = q.warningCodes.length > 0 ? q.warningCodes.join(', ') : '-';
      const detailCells = [
        `\`${c.caseId}\``,
        `\`${p.packLabel}\``,
        String(q.qualityScore),
        `${q.schemaValid ? 'PASS' : 'FAIL'}/${q.errorCount}/${q.warningCount}`,
        q.noInitial && q.noInline ? 'YES' : 'NO',
        String(q.dynamicCandidateFilterCount),
        `${q.headerLinkedCount}/${q.headerFilterCount}`,
        String(q.querySourceFilterBindingAvg),
        `${e.totalToolCalls} (${e.contentReadCalls}/${e.validateFailures})`,
        String(e.wallClockSec),
        warnStr,
      ];
      lines.push(`| ${detailCells.join(' | ')} |`);
    }
  }

  lines.push('', '## 3. 会话轨迹链接', '');
  for (const p of params.packs) {
    for (const c of p.cases) {
      const link = c.conversationId
        ? `[${c.packLabel}/${c.caseId}](conversation://${c.conversationId})`
        : `${c.packLabel}/${c.caseId}`;
      const failedChecks = Object.entries(c.quality.caseChecks)
        .filter(([, ok]): boolean => !ok)
        .map(([k]): string => k);
      let detail: string;
      if (failedChecks.length > 0) {
        detail = `未满足项: \`${failedChecks.join(', ')}\``;
      } else if (c.quality.outputPresent) {
        detail = '静态检查无已知失败';
      } else {
        detail = '缺少产物';
      }
      lines.push(`- ${link} — 质量分 **${c.quality.qualityScore}**，${detail}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function formatRatePct(rate: number): string {
  return `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

function appendTierAndReliabilitySummary(lines: string[], packs: PackEvalSummary[]): void {
  const hasTierRows = packs.some((p): boolean => (p.tierSummary?.length ?? 0) > 0);
  if (!hasTierRows) {
    return;
  }
  lines.push(
    '',
    '## 1.5 分层与重复试次汇总（Tier & pass@1 / pass^k）',
    '',
    '| Pack | Tier | 用例数 | 试次数 | 平均质量分 | Schema 通过率 | pass@1 | pass^k |',
    '|---|---|---:|---:|---:|---:|---:|---:|',
  );
  for (const p of packs) {
    const tiers = p.tierSummary ?? summarizeByTier(p.cases, p.reliability?.repeats);
    const kLabel = p.reliability?.repeats ?? 1;
    for (const t of tiers) {
      const cells = [
        `\`${p.packLabel}\``,
        `\`${t.tier}\``,
        String(t.caseCount),
        String(t.trialCount),
        String(t.avgQualityScore),
        `${t.passRate}%`,
        formatRatePct(t.passAt1),
        `${formatRatePct(t.passPowK)} (k=${kLabel})`,
      ];
      lines.push(`| ${cells.join(' | ')} |`);
    }
  }
}

function appendTaskResults(lines: string[], packs: PackEvalSummary[]): void {
  for (const p of packs) {
    const result =
      p.evaluation ??
      requireValue(
        `pack evaluation for ${p.packLabel}`,
        summarizePackResults(p.packLabel, p.packPath, p.cases, p.releaseId).evaluation,
      );
    lines.push(
      '',
      `${p.packLabel} · 任务通过 ${result.passed}/${result.started} · 失败 ${result.failed} · ${result.recommendation}`,
      `实检 Schema ${result.schema.numerator}/${result.schema.denominator} · 待补 ${result.gaps.join(', ') || '无'}`,
    );
    for (const r of result.runs) {
      lines.push(`- ${r.caseId} ${r.status} ${[...r.failed, ...r.gaps].join(', ')}`);
    }
  }
}
