import type {
  DataGatewayResult,
  DataGateway,
  FilterCandidate,
  FilterCandidatesRequest,
  FilterCandidatesResult,
  RuntimeDataGateway,
} from '@metriccanvas/engine';
import type { ColumnCandidatesResponse } from './gateway-types';
import type { DqeQueryDefinition, EffectiveQuery, PageDocument } from '@metriccanvas/page/internal';
import { createKeylessChildPreview } from './child-keyless';
import { createContractPreviewGateway } from './contract-closure-search';
import { createCustomerSeriesPreview } from './customer-series';
import { createDecisionOpinionPreview } from './decision-opinion/preview';
import { createUnionPreview } from './decision-opinion/union-gateway';
import { createDimensionOperatorPreview } from './dimension-binding-operator';
import { createExecutionEfficiencyTabPreview } from './execution-efficiency-tab-demo';
import { createFilterBindingWhenPreview } from './filter-binding-when';
import { createFinalizationPreview } from './finalization';
import { createFullQueryCandidatesPreview } from './full-query-candidates';
import { createGlobalBenchmarkPreview } from './global-benchmark';
import { createHierarchyGateway } from './hierarchy-gateway';
import { createIndependentRequestsPreview } from './independent-query-preview';
import { createIocHeaderControlsPreview } from './ioc-header-controls';
import {
  createKeyOfficeGateway,
  createKeyOfficePriorityGateway,
  prepareIocHeaderFilters,
} from './key-office-filter/gateway';
import { createMetricDefinitionPreview } from './metric-definition-tip';
import { createObjectPeriodPreview } from './object-period-query';
import { createPeriodAggregationPreview } from './period-aggregation';
import { createPeriodComparisonPreview } from './period-comparison';
import { createQueryComparisonPreview } from './query-comparison-gateway';
import { createPagedJoinPreview } from './query-join-gateway';
import { createRegionURLGateway } from './region-url';
import { createRejectionPreview } from './rejection-details/gateway';
import { createMonthlyReportPreview } from './report-monthly';
import { createRowCachePreview } from './row-expansion-cache';
import { createSourceCandidatesPreview } from './source-candidates';
import { createTableRecoveryPreview } from './table-recovery';
import { createZeroTotalPreview } from './zero-total-gateway';

type QueryDiag = Parameters<NonNullable<DataGateway['fetchColumnCandidates']>>[1];
type ColumnRequest = Parameters<NonNullable<DataGateway['fetchColumnCandidates']>>[0];
type ColumnProgress = Parameters<NonNullable<DataGateway['fetchColumnCandidates']>>[3];

export interface L2PreviewOptions {
  baseGateway: RuntimeDataGateway;
  state: string;
  origin: string;
  tipsOff?: boolean;
  recoveryState?: string;
  supplementKey?: string;
  nulls?: string;
  sourceFailure?: string | null;
  rowFailure?: string | null;
  sourceTimeout?: boolean;
  catalogMode?: boolean;
  regionMapGateway?: RuntimeDataGateway;
  fullQueryCandidatesGateway?: RuntimeDataGateway;
  comparisonGateway?: RuntimeDataGateway;
  queryComparisonGateway?: RuntimeDataGateway;
}

interface DataRoute {
  match: (ids: readonly string[], query: EffectiveQuery) => boolean;
  gateway: RuntimeDataGateway;
}

interface CandidateRoute {
  match: (request: FilterCandidatesRequest) => boolean;
  handle: (
    request: FilterCandidatesRequest,
    options: { signal: AbortSignal },
  ) => Promise<FilterCandidatesResult>;
}

interface ColumnRoute {
  match: (ids: readonly string[], request: ColumnRequest) => boolean;
  gateway: RuntimeDataGateway;
}

function idsFrom(
  context: { readonly dataSourceIds?: readonly string[] } | undefined,
): readonly string[] {
  return context?.dataSourceIds ?? [];
}

function anyId(ids: readonly string[], targets: ReadonlySet<string>): boolean {
  return ids.some((id): boolean => targets.has(id));
}

function anyPrefix(ids: readonly string[], prefixes: readonly string[]): boolean {
  return ids.some((id): boolean => prefixes.some((prefix): boolean => id.startsWith(prefix)));
}

function composeGateway(
  fallback: RuntimeDataGateway,
  routes: readonly DataRoute[],
  candidates?: readonly CandidateRoute[],
  columns?: readonly ColumnRoute[],
  extra?: Partial<RuntimeDataGateway>,
): RuntimeDataGateway {
  // Strip enumerable cache symbols from fallback when overriding finalizationSource with a synthetic fixture.
  const base =
    extra && 'finalizationSource' in extra
      ? Object.fromEntries(Object.entries(fallback))
      : fallback;
  return {
    ...base,
    ...extra,
    async fetchData(query, context, signal): Promise<DataGatewayResult> {
      const ids = idsFrom(context);
      const target = routes.find((route): boolean => route.match(ids, query))?.gateway ?? fallback;
      return target.fetchData(query, context, signal);
    },
    async fetchFilterCandidates(request, options): Promise<FilterCandidatesResult> {
      const matched = candidates?.find((route): boolean => route.match(request));
      if (matched) {
        return matched.handle(request, options);
      }
      return fallback.fetchFilterCandidates?.(request, options) ?? { kind: 'unavailable' };
    },
    async fetchColumnCandidates(
      request,
      diagnostics: QueryDiag,
      signal,
      onProgress?: ColumnProgress,
    ): ColumnCandidatesResponse {
      const ids = idsFrom(diagnostics);
      const target =
        columns?.find((route): boolean => route.match(ids, request))?.gateway ?? fallback;
      return (
        target.fetchColumnCandidates?.(request, diagnostics, signal, onProgress) ?? {
          kind: 'unavailable',
        }
      );
    },
  };
}

function dedupeCandidates(lists: readonly (readonly FilterCandidate[])[]): FilterCandidate[] {
  const seen = new Set<string>();
  const result: FilterCandidate[] = [];
  for (const list of lists) {
    for (const item of list) {
      const key = `${item.level ?? ''}:${item.value}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(item);
    }
  }
  return result;
}

const FCEV_SOURCE_CANDIDATE_IDS = new Set([
  'channel-options',
  'fsc-chart-data',
  'layered-chart-data',
  'fscp-service-options',
  'fscp-chart-data',
  'fexc-service-options',
  'fexc-chart-data',
  'fced-service-options',
  'fced-chart-data',
]);
const FCEV_DIM_OPERATOR_IDS = new Set([
  'included',
  'explicit',
  'excluded',
  'hierarchy',
  'office-data',
]);
const EXEC_TAB_IDS = new Set([
  'kpi-summary',
  'approval-duration',
  'approval-basic',
  'zb1111',
  'biz-basic',
  'contract-closure-main',
  'contract-closure-basic',
  'contract-closure-joined',
  'approval-detail-joined',
  'decision-closure-joined',
]);
const ZERO_TOTAL_IDS = new Set(['qzth-zero', 'lookup', 'detail', 'qztd-zero', 'normal', 'empty']);
const OBJECT_PERIOD_IDS = new Set(['auto', 'fixed', 'custom', 'manual']);
const REPORT_MONTHLY_IDS = new Set(['report-summary', 'report-trend', 'report-regions']);

function buildChartsGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const benchmark = createGlobalBenchmarkPreview(opts.state).dataGateway;
  return composeGateway(opts.baseGateway, [
    { match: (ids): boolean => anyId(ids, new Set(['offices', 'benchmark'])), gateway: benchmark },
  ]);
}

function buildDataGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const pcmp = opts.comparisonGateway ?? createPeriodComparisonPreview(opts.state).dataGateway;
  const pcmpq = opts.queryComparisonGateway ?? createQueryComparisonPreview(opts.state).dataGateway;
  const periodAgg = createPeriodAggregationPreview(opts.state).dataGateway;
  const isPcmpqCol = (ids: readonly string[], request: ColumnRequest): boolean =>
    anyPrefix(ids, ['pcmpq-']) ||
    ('customer' in request.query.fieldMappings && 'sales' in request.query.fieldMappings);
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => anyPrefix(ids, ['pcmp-']), gateway: pcmp },
      { match: (ids): boolean => anyPrefix(ids, ['pcmpq-']), gateway: pcmpq },
      { match: (ids): boolean => ids.includes('rep-office-efficiency'), gateway: periodAgg },
    ],
    undefined,
    [{ match: isPcmpqCol, gateway: pcmpq }],
  );
}

function buildFiltersControlsGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const fbw = createFilterBindingWhenPreview(opts.state).dataGateway;
  const dimOp = createDimensionOperatorPreview(opts.state).dataGateway;
  const srcCand = createSourceCandidatesPreview(opts.state).dataGateway;
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => ids.includes('offices'), gateway: fbw },
      { match: (ids): boolean => anyId(ids, FCEV_DIM_OPERATOR_IDS), gateway: dimOp },
      { match: (ids): boolean => anyId(ids, FCEV_SOURCE_CANDIDATE_IDS), gateway: srcCand },
    ],
    [
      {
        match: (req): boolean => req.filterId === 'fbw-region' || req.filterId === 'site',
        handle: (req, o): Promise<FilterCandidatesResult> => fbw.fetchFilterCandidates(req, o),
      },
      {
        match: (req): boolean =>
          ['area', 'dimop-organization', 'include-office', 'exclude-office'].includes(req.filterId),
        handle: (req, o): Promise<FilterCandidatesResult> => dimOp.fetchFilterCandidates(req, o),
      },
    ],
  );
}

function buildKeyOfficeGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const kof = createKeyOfficeGateway();
  const priority = createKeyOfficePriorityGateway(undefined, opts.state);
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => ids.includes('kof-offices'), gateway: kof },
      {
        match: (ids): boolean => anyId(ids, new Set(['kop-offices', 'icqf-offices'])),
        gateway: priority,
      },
    ],
    [
      {
        match: (): true => true,
        handle: (req, o): Promise<FilterCandidatesResult> => priority.fetchFilterCandidates(req, o),
      },
    ],
  );
}

function buildNavigationTargetGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const kof = createKeyOfficeGateway();
  const priority = createKeyOfficePriorityGateway();
  const controls = createIocHeaderControlsPreview().dataGateway;
  const fin = createFinalizationPreview(opts.state).dataGateway;
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => ids.includes('koft-offices'), gateway: kof },
      { match: (ids): boolean => ids.includes('kopt-offices'), gateway: priority },
      {
        match: (ids, query): boolean => Boolean(query.fieldMappings.name) || ids.includes('sales'),
        gateway: fin,
      },
    ],
    [
      {
        match: (req): boolean => req.filterId === 'region',
        async handle(req, o): Promise<FilterCandidatesResult> {
          if (!controls.fetchFilterCandidates) {
            throw new Error('页头演示数据网关缺少筛选候选能力');
          }
          const [fromControls, fromPriority] = await Promise.all([
            controls.fetchFilterCandidates(req, o),
            priority.fetchFilterCandidates(req, o),
          ]);
          return {
            kind: 'values',
            candidates: dedupeCandidates([
              fromControls.kind === 'values' ? fromControls.candidates : [],
              fromPriority.kind === 'values' ? fromPriority.candidates : [],
            ]),
          };
        },
      },
      {
        match: (): true => true,
        handle: (req, o): Promise<FilterCandidatesResult> => priority.fetchFilterCandidates(req, o),
      },
    ],
    undefined,
    { finalizationSource: fin.finalizationSource },
  );
}

function buildPeriodFinalizationGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const fin = createFinalizationPreview(opts.state).dataGateway;
  return composeGateway(
    opts.baseGateway,
    [
      {
        match: (ids, query): boolean =>
          Boolean(query.fieldMappings.name) || ids.includes('fin-sales'),
        gateway: fin,
      },
    ],
    undefined,
    undefined,
    { finalizationSource: fin.finalizationSource },
  );
}

function buildRegionUrlGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const regionUrl = createRegionURLGateway();
  return composeGateway(
    opts.baseGateway,
    [{ match: (ids): boolean => ids.includes('offices'), gateway: regionUrl }],
    [
      {
        match: (req): boolean => req.filterId === 'region',
        handle: (req, o): Promise<FilterCandidatesResult> =>
          regionUrl.fetchFilterCandidates(req, o),
      },
    ],
  );
}

const ROW_FILTER_DEMO_ROWS = [
  { 'org-key': '历史已撤并地区部', discount: 51.0 },
  { 'org-key': '欧洲地区部', discount: 38.5 },
  { 'org-key': '总部虚拟汇总区', discount: 26.8 },
  { 'org-key': '中国地区部', discount: 31.2 },
  { 'org-key': '拉美地区部', discount: 44.1 },
];

function createRowFilterDemoGateway(): RuntimeDataGateway {
  return {
    async fetchData(query): Promise<DataGatewayResult> {
      const region = query.filterValues.find(
        (
          filter,
        ): filter is Extract<EffectiveQuery['filterValues'][number], { target: 'dimension' }> =>
          filter.target === 'dimension',
      );
      const rows = ROW_FILTER_DEMO_ROWS.filter(
        (row): boolean => !region || region.values.includes(row['org-key']),
      );
      return { rows, totalCount: rows.length };
    },
  };
}

function buildHeaderMapGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const regionMap = opts.regionMapGateway ?? opts.baseGateway;
  const controls = createIocHeaderControlsPreview().dataGateway;
  const customerSeries = createCustomerSeriesPreview(opts.state).dataGateway;
  const hierarchy = createHierarchyGateway();
  const rowFilterDemo = createRowFilterDemoGateway();
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => anyId(ids, new Set(['regions', 'offices'])), gateway: regionMap },
      {
        match: (ids): boolean =>
          anyId(ids, new Set(['row-filter-raw-regions', 'row-filter-aligned-regions'])),
        gateway: rowFilterDemo,
      },
      { match: (ids): boolean => ids.includes('scope'), gateway: controls },
      { match: (ids): boolean => ids.includes('customer-sales'), gateway: customerSeries },
      {
        match: (ids): boolean =>
          anyId(ids, new Set(['region-summary', 'office-region-lookup', 'office-detail'])),
        gateway: hierarchy,
      },
    ],
    [
      {
        match: (req): boolean => req.filterId === 'region',
        async handle(req, o): Promise<FilterCandidatesResult> {
          if (opts.state === 'region-candidates-error') {
            throw Object.assign(new Error('模拟页头组织候选接口不可用'), {
              code: 'DQE_QUERY_FAILED',
            });
          }
          const [first, second, third] = await Promise.all([
            regionMap.fetchFilterCandidates?.(req, o),
            controls.fetchFilterCandidates?.(req, o),
            hierarchy.fetchFilterCandidates?.(req, o).catch((): undefined => undefined),
          ]);
          const mapCandidates = (first?.kind === 'values' ? first.candidates : []).filter(
            (item): boolean => !(item.level === 'region-dept' && item.value === '全球'),
          );
          return {
            kind: 'values',
            candidates: dedupeCandidates([
              second?.kind === 'values' ? second.candidates : [],
              mapCandidates,
              third?.kind === 'values' ? third.candidates : [],
            ]),
          };
        },
      },
      {
        match: (req): boolean =>
          ['lookup-office', 'detail-region', 'detail-office'].includes(req.filterId),
        handle: (req, o): Promise<FilterCandidatesResult> =>
          hierarchy.fetchFilterCandidates(req, o),
      },
    ],
  );
}

function buildLayoutGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const execTab = createExecutionEfficiencyTabPreview();
  const metricDef = opts.tipsOff ? opts.baseGateway : createMetricDefinitionPreview(opts.origin);
  return composeGateway(
    opts.baseGateway,
    [{ match: (ids): boolean => anyId(ids, EXEC_TAB_IDS), gateway: execTab }],
    undefined,
    undefined,
    { fetchMetricDefinitions: metricDef.fetchMetricDefinitions },
  );
}

function buildQueryGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const zeroTotal = createZeroTotalPreview().dataGateway;
  const objectPeriod = createObjectPeriodPreview(opts.state).dataGateway;
  const independent = createIndependentRequestsPreview().dataGateway;
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => anyId(ids, ZERO_TOTAL_IDS), gateway: zeroTotal },
      { match: (ids): boolean => anyId(ids, OBJECT_PERIOD_IDS), gateway: objectPeriod },
      { match: (ids): boolean => anyPrefix(ids, ['query-']), gateway: independent },
    ],
    [
      {
        match: (req): boolean => req.filterId === 'qzth-region',
        handle: (req, o): Promise<FilterCandidatesResult> =>
          zeroTotal.fetchFilterCandidates(req, o),
      },
    ],
  );
}

function buildReportGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const monthly = createMonthlyReportPreview();
  return composeGateway(opts.baseGateway, [
    { match: (ids): boolean => anyId(ids, REPORT_MONTHLY_IDS), gateway: monthly },
  ]);
}

function buildTableHierarchyGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const hierarchy = createHierarchyGateway();
  const keyless = createKeylessChildPreview().dataGateway;
  const rowCache = createRowCachePreview().dataGateway;
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => anyPrefix(ids, ['ths-']), gateway: hierarchy },
      { match: (ids): boolean => anyPrefix(ids, ['tck-']), gateway: keyless },
      { match: (ids): boolean => ids.includes('trec-orders-default'), gateway: rowCache },
    ],
    [
      {
        match: (req): boolean => req.filterId.startsWith('ths-') || req.filterId === 'region',
        handle: (req, o): Promise<FilterCandidatesResult> =>
          hierarchy.fetchFilterCandidates(req, o),
      },
      {
        match: (req): boolean =>
          req.filterId.startsWith('tck-') || ['year', 'product'].includes(req.filterId),
        handle: (req, o): Promise<FilterCandidatesResult> => keyless.fetchFilterCandidates(req, o),
      },
    ],
  );
}

function buildTableJoinsGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const recovery = createTableRecoveryPreview(opts.recoveryState ?? 'mixed').dataGateway;
  const contract = createContractPreviewGateway();
  const opinion = createDecisionOpinionPreview({
    failMember: opts.sourceFailure ?? undefined,
  }).dataGateway;
  const union = createUnionPreview({
    failMember: opts.sourceFailure === 'commercial' ? 'commercial' : undefined,
    rowFailure: opts.rowFailure,
  }).dataGateway;
  const pagedJoin = createPagedJoinPreview(
    80,
    opts.supplementKey ?? 'ready',
    opts.nulls ?? 'none',
  ).dataGateway;
  const failure = opts.sourceFailure === 'true';
  const largeRowBudgetDemo =
    !opts.catalogMode &&
    (typeof location === 'undefined' ||
      location.hash === '#record-join-no-row-limit' ||
      location.search.includes('record-join-no-row-limit'));
  const rjnl = createRejectionPreview({
    rows: largeRowBudgetDemo ? 100001 : undefined,
    failure,
  }).dataGateway;
  const slowBatchDemo =
    opts.sourceTimeout ||
    (typeof location !== 'undefined' && location.hash === '#record-join-batch-timeout');
  const batchDelay = slowBatchDemo ? 60_000 : 0;
  const rjbt = createRejectionPreview({
    rows: 12,
    delayMs: opts.sourceTimeout ? 180_001 : batchDelay,
    failure,
  }).dataGateway;
  const rjd = createRejectionPreview({ failure }).dataGateway;
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => anyPrefix(ids, ['recov-']), gateway: recovery },
      { match: (ids): boolean => anyPrefix(ids, ['contract-closure-']), gateway: contract },
      { match: (ids): boolean => ids.includes('dod-opinions'), gateway: opinion },
      { match: (ids): boolean => anyPrefix(ids, ['mst-', 'msck-', 'msgk-']), gateway: union },
      { match: (ids): boolean => anyPrefix(ids, ['pjod-', 'pjp-']), gateway: pagedJoin },
      { match: (ids): boolean => anyPrefix(ids, ['rjnl-']), gateway: rjnl },
      { match: (ids): boolean => anyPrefix(ids, ['rjbt-']), gateway: rjbt },
      { match: (ids): boolean => anyPrefix(ids, ['rjd-', 'rjod-']), gateway: rjd },
    ],
    [
      {
        match: (req): boolean => req.filterId === 'recov-region',
        handle: (req, o): Promise<FilterCandidatesResult> => recovery.fetchFilterCandidates(req, o),
      },
    ],
    [
      {
        match: (ids, req): boolean =>
          ids.includes('dod-opinions') ||
          ('decisionCount' in req.query.fieldMappings &&
            !('localRowId' in req.query.fieldMappings) &&
            !('rowKey' in req.query.fieldMappings)),
        gateway: opinion,
      },
      {
        match: (ids, req): boolean =>
          anyPrefix(ids, ['mst-', 'msck-', 'msgk-']) ||
          'contract-approver' in req.query.fieldMappings ||
          'commercial-approver' in req.query.fieldMappings,
        gateway: union,
      },
      {
        match: (ids, req): boolean =>
          anyPrefix(ids, ['pjod-', 'pjp-']) || 'approval-count' in req.query.fieldMappings,
        gateway: pagedJoin,
      },
      {
        match: (ids, req): boolean =>
          anyPrefix(ids, ['contract-closure-']) || 'contract-id' in req.query.fieldMappings,
        gateway: contract,
      },
    ],
  );
}

function buildTableSearchGateway(opts: L2PreviewOptions): RuntimeDataGateway {
  const tccq =
    opts.fullQueryCandidatesGateway ??
    createFullQueryCandidatesPreview(opts.state, undefined, 'tccq').dataGateway;
  const other = createFullQueryCandidatesPreview('ready', undefined, 'thsaq').dataGateway;
  const isTccq = (ids: readonly string[]): boolean => ids.includes('tccq-records');
  const isCandidateSource = (ids: readonly string[], fields: Record<string, unknown>): boolean =>
    anyId(ids, new Set(['tccq-records', 'thsaq-records'])) || 'office' in fields;
  return composeGateway(
    opts.baseGateway,
    [
      { match: (ids): boolean => isTccq(ids), gateway: tccq },
      {
        match: (ids, query): boolean => isCandidateSource(ids, query.fieldMappings),
        gateway: other,
      },
    ],
    undefined,
    [
      { match: (ids): boolean => isTccq(ids), gateway: tccq },
      {
        match: (ids, req): boolean => isCandidateSource(ids, req.query.fieldMappings),
        gateway: other,
      },
    ],
  );
}

const L2_GATEWAY_BUILDERS = {
  'l2-charts': buildChartsGateway,
  'l2-data': buildDataGateway,
  'l2-filters-controls': buildFiltersControlsGateway,
  'l2-key-office': buildKeyOfficeGateway,
  'l2-navigation-target': buildNavigationTargetGateway,
  'l2-period-finalization': buildPeriodFinalizationGateway,
  'l2-region-url': buildRegionUrlGateway,
  'l2-header-map': buildHeaderMapGateway,
  'l2-layout': buildLayoutGateway,
  'l2-query': buildQueryGateway,
  'l2-report': buildReportGateway,
  'l2-table-hierarchy': buildTableHierarchyGateway,
  'l2-table-joins': buildTableJoinsGateway,
  'l2-table-search': buildTableSearchGateway,
} satisfies Record<string, (opts: L2PreviewOptions) => RuntimeDataGateway>;

type L2GatewayKind = keyof typeof L2_GATEWAY_BUILDERS;

function isL2GatewayKind(kind: string): kind is L2GatewayKind {
  return Object.hasOwn(L2_GATEWAY_BUILDERS, kind);
}

export function createL2DataGateway(
  kind: L2GatewayKind,
  opts: L2PreviewOptions,
): RuntimeDataGateway;
export function createL2DataGateway(
  kind: string | undefined,
  opts: L2PreviewOptions,
): RuntimeDataGateway | undefined;

export function createL2DataGateway(
  kind: string | undefined,
  opts: L2PreviewOptions,
): RuntimeDataGateway | undefined {
  if (!kind || !isL2GatewayKind(kind)) {
    return undefined;
  }
  return L2_GATEWAY_BUILDERS[kind](opts);
}

/** Preserve non-priority kof/koft demo_key_office bindings while preparing IOC key-office sources. */
export async function prepareCompositeKeyOfficePreview(
  document: unknown,
  kind: string | undefined,
  state: string,
  signal: AbortSignal,
): Promise<unknown> {
  if (!['key-office-priority', 'l2-key-office', 'l2-navigation-target'].includes(kind ?? '')) {
    return document;
  }
  const original = document as PageDocument;
  const savedBindings = new Map<string, DqeQueryDefinition['filterBindings']>();
  for (const id of ['kof-offices', 'koft-offices']) {
    const src = original?.dataSources?.[id];
    if (src?.source.type === 'query') {
      savedBindings.set(id, structuredClone(src.source.query.filterBindings));
    }
  }
  const prepared = await prepareIocHeaderFilters(
    document,
    createKeyOfficePriorityGateway(undefined, state),
    { signal },
  );
  for (const [id, bindings] of savedBindings) {
    const src = prepared.dataSources[id];
    if (src?.source.type === 'query') {
      src.source.query.filterBindings = bindings;
    }
  }
  return prepared;
}
