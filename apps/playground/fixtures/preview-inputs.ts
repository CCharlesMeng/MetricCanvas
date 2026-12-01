const zeroTotalPages = new Set(['query-zero-total-demo', 'query-zero-total-hierarchy']);
const unionPages = new Set(['multi-source-table', 'multi-source-composite-key', 'multi-source-generated-key']);
const goldenQueryPages = new Set([
  'golden-dashboard-map-and-ranking',
  'golden-multi-metric-paged-join',
  'golden-multi-metric-record-join',
  'golden-multi-object-paged-union',
  'golden-multi-slot-pinned-table'
]);
const businessPages = new Set(Object.keys(import.meta.glob('../../../packages/page/fixtures/compat/ioc-header-business/*.json')).map(path => path.split('/').pop()!.slice(0, -5)));
const exactInputs = new Map([
  ['metric-card-definition-tip','metric-definition-tip'],
  ['rep-office-execution-efficiency-tab-demo','execution-efficiency-tabs'],
  ['dqe-independent-requests','independent-requests'],
  ['ioc-async-preparation','async-preparation'],
  ['ioc-legacy-key-office','async-preparation'],
  ['finalization-default-time','finalization'], ['finalization-default-time-detail','finalization'],
  ['report-monthly-complete','report-monthly'],
  ['table-child-keyless','child-keyless'],
  ['object-period-query','object-period'],
  ['filter-binding-when','binding-when'],
  ['dimension-binding-operator','dimension-operator'],
  ['chart-include-exclude','dimension-operator'],
  ['chart-customer-series','customer-series'],
  ['sdt-period-aggregation','period-aggregation'],
  ['table-header-select-all-query','full-query-candidates'],
  ['ioc-header-controls','header-controls'],
  ['ioc-region-map-demo','region-map-viewport'], ['contract-business-overview','contract-region-map'],
  ['ioc-office-drill-overview','header-controls'], ['ioc-office-drill-detail','header-controls'],
  ['filter-source-candidates','source-candidates'],
  ['filter-source-candidate-levels','source-candidates'],
  ['filter-source-query-pagination','source-candidates'],
  ['filter-exclusion-candidates','source-candidates'],
  ['filter-conditional-exclusion-default','source-candidates'],
  ['chart-global-benchmark','global-benchmark'],
  ['table-row-expansion-cache','row-cache'],
  ['ioc-region-url-demo','region-url'],

  ['period-comparison-query-page','query-comparison'],
  ['period-comparison-demo','period-comparison'],
  ['key-office-filter-demo','key-office'], ['key-office-filter-target','key-office'],
  ['key-office-priority-demo','key-office-priority'], ['key-office-priority-target','key-office-priority'], ['ioc-customer-query-field','key-office-priority'],
  ['business-decision-all-details','ioc-region'],
  ['region-authorization-norms','ioc-region'],
  ['ioc-project-overview','ioc-region'], ['ioc-opportunity-list','ioc-region'], ['ioc-opportunity-analysis','ioc-region-dept'],
  ['table-column-candidates-query', 'full-query-candidates'],
  ['paged-join-on-demand','query-join'],
  ['paged-join-progressive','query-join'],
  ['paged-join-search','contract-search'],
  ['record-join-on-demand','record-join'],
  ['partner-health-union-null-probe', 'organization-union'],
  ['table-data-recovery', 'table-recovery'],
  ['table-hierarchy-selection', 'hierarchy'],
  ['table-hierarchy-standard-region', 'hierarchy'],
  ['record-join-demo', 'record-join'],
  ['record-join-no-row-limit', 'record-join'],
  ['record-join-batch-timeout', 'record-join'],
  ['decision-opinion-details', 'decision-opinion'],
  ['page-visibility-inputs', 'visibility'],
  ['ioc-header-selection', 'selection'],
  ['charts-presentation-and-series', 'l2-charts'],
  ['data-formats-and-compute', 'l2-data'],
  ['filters-controls-exclusions-and-visibility', 'l2-filters-controls'],
  ['filters-ioc-async-preparation', 'async-preparation'],
  ['filters-key-office', 'l2-key-office'],
  ['filters-period-and-finalization', 'l2-period-finalization'],
  ['filters-region-url-and-back-hidden', 'l2-region-url'],
  ['ioc-header-controls-and-map', 'l2-header-map'],
  ['ioc-header-layout-and-selection', 'selection'],
  ['ioc-header-office-drill-and-title-link', 'header-controls'],
  ['layout-cards-tabs-and-i18n', 'l2-layout'],
  ['navigation-target-capabilities', 'l2-navigation-target'],
  ['query-execution-and-objects', 'l2-query'],
  ['report-filters-and-queries', 'l2-report'],
  ['table-hierarchy-and-expansion', 'l2-table-hierarchy'],
  ['table-joins-union-and-recovery', 'l2-table-joins'],
  ['table-search-and-filters', 'l2-table-search']
]);

/** Fixture routing belongs to preview adapters; directory discovery has no registrations. */
export function pageExternalInputs(id: string | undefined) {
  if (!id) return undefined;
  const exact = exactInputs.get(id);
  if (exact) return exact;
  if (zeroTotalPages.has(id)) return 'zero-total';
  if (unionPages.has(id)) return 'paged-union';
  if (goldenQueryPages.has(id)) return 'golden-l1';
  if (businessPages.has(id)) return 'ioc-business';
  if (id.startsWith('ioc-header-') && id.endsWith('-demo')) return 'ioc-header';
  return undefined;
}


/** Synthetic record volume is owned by the preview fixture, not the page route. */
export function rejectionPreviewRowCount(id:string|undefined,mode:'page'|'catalog'='page'):number|undefined {
  if(id==='record-join-batch-timeout')return 12;
  if(mode==='catalog')return undefined;
  return id==='record-join-no-row-limit'?100001:undefined;
}

/** Slow synthetic batches demonstrate timeout renewal without calling a real service. */
export function rejectionPreviewDelay(id:string|undefined,params=new URLSearchParams()):number|undefined {
  if(id!=='record-join-batch-timeout')return undefined;
  return params.get('sourceTimeout')==='true'?180_001:60_000;
}
