import {upgradePageDocument} from '../../packages/page/src/upgrade/upgrade-document';

export const featureConformancePages=['ioc-region-map-demo','number-default-grouping','ioc-async-preparation','ioc-legacy-key-office','table-absolute-display-limit','missing-url-inputs','ioc-header-title-link','ioc-header-title-link-target','conditional-query-demand','conditional-compute-demand','dimension-binding-operator','table-header-filter-search','ioc-back-hidden','rep-business-result','table-default-sort','number-precision-five','partner-health-interactions','table-child-keyless','finalization-default-time','finalization-default-time-detail','table-time-format','object-period-query','filter-binding-when','table-trend-arrows','table-header-select-all','table-header-select-all-query','sdt-period-aggregation','period-query-defaults-legacy','semantic-numeric-display','ioc-header-controls','ioc-office-drill-overview','ioc-office-drill-detail','chart-series-visibility','operation-money-formats','yoy-p-format-demo','table-header-filter-param-source','authoring-analysis-rebind','relay-multislot-presentation','authoring-percent-coverage','authoring-evaluation-context','table-header-filter-defaults','table-header-filter-defaults-query','ioc-header-section-placement','ioc-header-section-groups','ioc-header-section-sticky','table-column-enums','record-join-query-params','ioc-region-url-demo','ioc-region-map-demo','key-office-filter-demo','key-office-filter-target','key-office-priority-demo','key-office-priority-target','chart-constant-values-page','page-visibility-region-linkage','page-visibility-inputs','page-visibility-report','report-ai-summary','report-ai-summary-regions','dashboard-title-styles','report-title-styles','query-missing-measures','chart-global-benchmark','chart-customer-series','filter-source-query-pagination','filter-exclusion-candidates','filter-conditional-exclusion-default','business-result-metrics','filter-source-candidate-levels','metric-card-select-tab','metric-card-definition-tip','bar-line-marker-color','bar-category-order','pie-legend-color-rule','chart-tooltip-color-rule','ioc-header-filter-rows','metric-card-change-visibility','table-expand','table-fixed-height','metric-card-value-color'] as const;

// Published resource IDs survive migration of the source page to the component envelope.
const retainedIocComponentFixtures=new Set(['key-office-filter-demo','key-office-filter-target','key-office-priority-demo','key-office-priority-target']);

export function appendIocComponentFixtures(fixtures:Map<string,unknown>,outputs:Map<string,string>):void {
  // Exercise every existing IOC property through the new envelope as well as legacy input.
  for(const [name,document] of [...fixtures]) {
    if(!(document as {iocHeader?:unknown}).iocHeader&&!retainedIocComponentFixtures.has(name))continue;
    const upgraded=upgradePageDocument(document);
    if(!upgraded.ok)throw Error(JSON.stringify(upgraded.errors));
    const key=`ioc-component-${name}`;
    fixtures.set(key,upgraded.document);
    outputs.set(`page/conformance/valid/${key}.json`,JSON.stringify(upgraded.document,null,2)+'\n');
  }
 }
