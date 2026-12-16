/**
 * 页面校验 conformance 向量的定义（ADR-0062）。
 *
 * 每条不变式登记：它在哪些合法样例里被实际行使（正例），以及若干从合法样例出发的
 * 单点破坏（反例）。反例的 `expected` 由 TypeScript 校验器产出，Java 校验器必须在同一
 * 输入上给出逐条相同的 `type/path/message`。`expect` 是每个反例的自检：破坏后至少有
 * 一条错误命中它，防止反例因为别的原因失败而被误记为覆盖。
 *
 * 结构错误由 ajv 产出，这里也登记少量结构反例，用来钉住 Java 侧对 ajv 文案与顺序的复现。
 */
import { barAverageInvariant } from './conformance-vectors/bar-average-conformance';
import { cardAndContainerInvariants } from './conformance-vectors/cards-and-containers.ts';
import { chartAndMapInvariants } from './conformance-vectors/charts-and-maps.ts';
import { filterAndHeaderInvariants } from './conformance-vectors/filters-and-headers.ts';
import { paramAndFormatInvariants } from './conformance-vectors/params-and-formats.ts';
import { queryAndBindingInvariants } from './conformance-vectors/queries-and-bindings.ts';
import { rowAndComputeInvariants } from './conformance-vectors/rows-and-compute.ts';
import type { ConformanceCase, InvariantDefinition } from './conformance-vectors/shared.ts';
import { structureAndActionInvariants } from './conformance-vectors/structure-and-actions.ts';
import { tableAndPaginationInvariants } from './conformance-vectors/tables-and-pagination.ts';
import { periodAggregationInvariant } from './conformance-vectors/period-aggregation-conformance';
import { columnInvariants } from './conformance-vectors/column-conformance';

export type { ConformanceCase, InvariantDefinition };

const allInvariants: InvariantDefinition[] = [
  ...chartAndMapInvariants,
  ...tableAndPaginationInvariants,
  ...cardAndContainerInvariants,
  ...filterAndHeaderInvariants,
  ...paramAndFormatInvariants,
  ...queryAndBindingInvariants,
  ...rowAndComputeInvariants,
  ...structureAndActionInvariants,
  periodAggregationInvariant,
  barAverageInvariant,
  ...columnInvariants,
];

const COLUMN_INVARIANT_SLOT = '__column_invariants__';

/** 保持 conformance 向量覆盖表的稳定顺序，保证生成产物字节级一致。 */
const CANONICAL_INVARIANT_ORDER: readonly string[] = [
  'ioc-header-standard-filters',
  'metric-card-scroll-to',
  'metric-card-change-action',
  'metric-card-filter-table',
  'table-pinned-top-linked',
  'chart-tooltip-color-rule',
  'pie-legend-color-rule',
  'paged-join-auto-pagination',
  'dimension-binding-operator',
  'ioc-header-back-hidden',
  'ioc-header-auto-back',
  'finalization-name-list',
  'map-tooltip-rows',
  'map-point-label-value',
  'map-geography-overrides',
  periodAggregationInvariant.id,
  barAverageInvariant.id,
  'metric-card-value-color-rule',
  'table-height',
  'table-expand',
  'metric-card-change-visibility',
  'ioc-header-filter-rows',
  'bar-category-order',
  'bar-line-marker-color',
  'ioc-header-controls',
  'ioc-region-office-navigation',
  'chart-series-visibility',
  'compute-scalar-join',
  'ioc-header-component',
  'boolean-filter-overrides',
  'ioc-region-default-url',
  'ioc-region-single-tree',
  'metric-card-primary-detail',
  'pie-table-legend',
  COLUMN_INVARIANT_SLOT,
  'query-cell-display-evidence',
  'table-pinned-top',
  'query-dimension-measures',
  'dqe-object-query',
  'chart-constant-values',
  'currency-range-presets',
  'independent-filter-candidates',
  'required-multiple-selection',
  'unified-page-header',
  'conditional-presentation',
  'metric-card-before',
  'tab-url-initialization',
  'chart-echarts-option',
  'navigation-target-inputs',
  'query-modes',
  'time-extensions',
  'adaptive-money-trimmed',
  'currency-selection',
  'business-filters',
  'ioc-header',
  'table-row-number',
  'table-hierarchy-selection',
  'table-row-expansion',
  'report-header-export-buttons',
  'report-header-png-export',
  'period-filter',
  'filter-source-candidates',
  'independent-exclusion-candidates',
  'conditional-dimension-default',
  'dimension-filter-url-opt-out',
  'unrestricted-filter-clear',
  'filter-source-candidate-levels',
  'filter-group-presentation',
  'filter-group',
  'report-header-pdf-export',
  'time-point-disable-future',
  'time-point-min',
  'text-value-composition',
  'paged-union-composite-key',
  'paged-union',
  'record-join-timeout-180',
  'paged-join',
  'table-toolbar-search',
  'table-search-options',
  'number-ungrouped',
  'number-precision-five',
  'signed-number-family-capability',
  'signed-number-format-capability',
  'explicit-color-local',
  'chart-value-label-exclusive',
  'presentation-capability',
  'filter-text-declared',
  'filter-text-format-compatible',
  'filter-text-capability',
  'page-layout-compatibility',
  'url-navigation-source-contract',
  'schema-structure',
  'schema-version-supported',
  'composite-card-pure-container',
  'page-param-id-unique',
  'page-param-not-filter-name',
  'page-param-default-type',
  'text-value-param-declared',
  'text-value-format-compatible',
  'page-param-consumed',
  'optional-param-not-in-required-text',
  'grouped-query-fields-unique',
  'grouped-query-field-label-not-id',
  'query-initial-rows-normalize',
  'filter-id-unique',
  'time-range-default-calendar',
  'relative-time-anchor',
  'time-point-default',
  'number-range-default',
  'hierarchy-level-id-unique',
  'default-level-declared',
  'hierarchy-picker-requires-hierarchy',
  'filter-depends-on',
  'hidden-hierarchy-picker-needs-map',
  'section-id-unique',
  'component-id-unique',
  'layer-top-level-only',
  'single-backdrop-per-section',
  'backdrop-needs-siblings',
  'backdrop-container-plain',
  'column-track-span',
  'inline-rows-contract',
  'detail-item-object',
  'detail-list-max-items',
  'captured-at-valid',
  'query-field-mapping',
  'filter-binding',
  'compute-operator-inputs',
  'compute-operator-outputs',
  'compute-folding-collapsible',
  'compute-row-kind-field',
  'compute-pivot-categories-unique',
  'compute-output-not-in-rows',
  'data-slot-known-source',
  'field-binding-resolves',
  'field-binding-role',
  'detail-field-consumption',
  'field-binding-match',
  'ai-summary-source-references',
  'ai-summary-regions',
  'report-ai-summary',
  'ai-summary-related-data',
  'metric-row-link-needs-navigate',
  'metric-card-definition-tip',
  'metric-card-row-definition-tip',
  'metric-card-select-tab',
  'bar-forecast-boundary',
  'table-row-key',
  'table-row-kind-field',
  'table-merge-by-column',
  'table-selection-writes',
  'table-column-binding-unique',
  'table-filterable-dimension',
  'category-swatches-need-pie',
  'map-legend-bands-increasing',
  'map-pinned-summary',
  'map-hierarchy',
  'tab-content-boundary',
  'tab-container',
  'ranking-detail-semantic-description',
  'ranking-detail-records',
  'actions-live-only',
  'write-filter-target',
  'navigation-filter-source',
  'pagination-local-inline',
  'pagination-query-source',
  'pagination-query-order',
  'pagination-initial-rows',
  'pagination-exclusive-source',
  'detail-view-component-types',
];

function assembleInvariants(): InvariantDefinition[] {
  const byId = new Map<string, InvariantDefinition>();
  for (const item of allInvariants) {
    byId.set(item.id, item);
  }
  const ordered: InvariantDefinition[] = [];
  const emitted = new Set<string>();
  for (const key of CANONICAL_INVARIANT_ORDER) {
    if (key === COLUMN_INVARIANT_SLOT) {
      for (const invariant of columnInvariants) {
        ordered.push(invariant);
        emitted.add(invariant.id);
      }
      continue;
    }
    const item = byId.get(key);
    if (!item) {
      throw new Error(`Missing conformance invariant: ${key}`);
    }
    ordered.push(item);
    emitted.add(item.id);
  }
  for (const item of allInvariants) {
    if (!emitted.has(item.id)) {
      ordered.push(item);
    }
  }
  return ordered;
}

export const invariants: InvariantDefinition[] = assembleInvariants();
