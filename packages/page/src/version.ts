import type { TypedError } from './errors';
import { chartCapabilities } from './version/chart-capabilities';
import { componentCapabilities } from './version/component-capabilities';
import { filterAndFormatCapabilities } from './version/filter-and-format-capabilities';
import { headerAndLayoutCapabilities } from './version/header-and-layout-capabilities';
import type { PageCapabilityDefinition } from './version/helpers';
import { queryAndComputeCapabilities } from './version/query-and-compute-capabilities';
import { tableCapabilities } from './version/table-capabilities';
import {
  CURRENT_MINOR,
  INDEPENDENT_EXCLUSION_CANDIDATES_MINOR,
  LEGACY_READABLE_PAGE_SCHEMA_VERSIONS,
  PAGE_SCHEMA_MAJOR,
  UNRESTRICTED_FILTER_CLEAR_MINOR,
  supportedVersionsFor,
} from './version-bounds';

export {
  INDEPENDENT_EXCLUSION_CANDIDATES_MINOR,
  LEGACY_READABLE_PAGE_SCHEMA_VERSIONS,
  PAGE_SCHEMA_MAJOR,
  UNRESTRICTED_FILTER_CLEAR_MINOR,
};
export type { PageCapabilityDefinition };

const allCapabilities = {
  ...tableCapabilities,
  ...chartCapabilities,
  ...componentCapabilities,
  ...headerAndLayoutCapabilities,
  ...filterAndFormatCapabilities,
  ...queryAndComputeCapabilities,
} satisfies Record<string, PageCapabilityDefinition>;

type AllCapabilities = typeof allCapabilities;

/**
 * 保持能力声明的稳定输出顺序，避免知识投影与能力下限错误顺序漂移。
 * 新增能力若未登记在此处，会按分组声明顺序追加到末尾。
 */
const CANONICAL_CAPABILITY_ORDER: readonly (keyof AllCapabilities)[] = [
  'metric-card-static-definition',
  'ioc-header-currency-filter',
  'object-period-range-binding',
  'data-source-distinct',
  'data-source-row-filter',
  'table-default-sort-order',
  'chart-series-field',
  'ioc-header-standard-filters',
  'metric-card-scroll-to',
  'metric-card-change-action',
  'dictionary-value-format',
  'metric-card-filter-table',
  'table-pinned-top-linked',
  'page-i18n',
  'table-height',
  'map-tooltip-rows',
  'map-point-label-value',
  'finalization-name-list',
  'map-geography-overrides',
  'metric-card-value-color-rule',
  'table-expand',
  'metric-card-change-visibility',
  'metric-card-row-definition-tip',
  'bar-line-marker-color',
  'metric-card-definition-tip',
  'metric-card-select-tab',
  'number-ungrouped',
  'native-ioc-filter-preparation',
  'paged-join-auto-pagination',
  'paged-join-record-timeout-180',
  'dimension-binding-operator',
  'field-binding-default-main',
  'number-integer',
  'table-slot-search',
  'ioc-header-title-navigation',
  'ioc-region-office-navigation',
  'table-default-sort',
  'number-precision-five',
  'detail-title',
  'table-child-optional-key',
  'bar-series-average',
  'object-period-binding',
  'query-binding-when',
  'table-absolute-display-limit',
  'table-trend-arrows',
  'time-value-format',
  'ioc-header-back-hidden',
  'ioc-header-auto-back',
  'period-aggregation',
  'table-filter-search',
  'table-show-select-all',
  'table-selection-level',
  'semantic-numeric-formats',
  'selection-period-comparison',
  'ioc-header-controls',
  'chart-series-visibility',
  'adaptive-money-trimmed',
  'yoy-p-format',
  'quarter-query-period',
  'filter-source-candidates',
  'independent-exclusion-candidates',
  'ioc-header-filter-rows',
  'bar-category-order',
  'pie-legend-color-rule',
  'chart-tooltip-color-rule',
  'dimension-filter-url-opt-out',
  'conditional-dimension-default',
  'unrestricted-filter-clear',
  'filter-source-candidate-levels',
  'chart-table-display-unit',
  'table-select-param-initialization',
  'compute-scalar-join',
  'table-select-default-values',
  'ioc-header-component',
  'boolean-filter-overrides',
  'boolean-empty-membership',
  'paged-join-row-compute',
  'paged-period-comparison',
  'table-multiple-pinned-sources',
  'table-column-enum-values',
  'table-null-predicate',
  'paged-join-query-pagination',
  'percentage-point-format',
  'period-comparison',
  'boolean-filter-enabled',
  'boolean-candidate-context',
  'compute-union-keys',
  'paged-union-generated-key',
  'paged-union-composite-key',
  'table-row-hierarchy-selection',
  'table-private-selection-input',
  'table-complete-hierarchy-export',
  'sum-fields-zero',
  'paged-join-unbounded-rows',
  'period-query-policy',
  'metric-field-time-binding',
  'paged-join-records',
  'metric-primary-details',
  'pie-legend-table',
  'composite-filter-toolbar',
  'query-cell-display-evidence',
  'table-pinned-top',
  'table-source-navigation',
  'paged-union',
  'conditional-table-columns',
  'query-dimension-measures',
  'query-mode-field-mappings',
  'ai-summary-container-scope',
  'ai-summary-body-routing',
  'ai-summary-plural-source-references',
  'ai-summary-source-references',
  'dqe-object-query',
  'chart-constant-values',
  'ai-summary-report-modes',
  'tab-content-layout',
  'table-row-ordinal-column',
  'filter-group-presentation',
  'currency-range-presets',
  'independent-filter-candidates',
  'required-multiple-selection',
  'filter-group',
  'table-row-expansion',
  'dimension-search-tree-policy',
  'table-search-options',
  'period-filter-modes',
  'unified-page-header',
  'metric-card-before',
  'tab-url-initial-state',
  'chart-echarts-option',
  'navigation-inputs',
  'query-modes',
  'time-modes',
  'time-availability',
  'time-presets',
  'business-filter-selection',
  'business-filter-context',
  'money-usd',
  'amount-range',
  'field-selection',
  'filter-hint',
  'ioc-header',
  'finalization-default',
  'period-filter',
  'chart-local-filter',
  'report-header-export-buttons',
  'report-header-png-export',
  'report-header-pdf-export',
  'time-point-disable-future',
  'time-point-min',
  'text-value-composition',
  'paged-join',
  'table-toolbar',
  'query-result-page-window',
  'query-result-row-filter',
  'signed-number-format-family',
  'signed-number-formats',
  'explicit-value-colors',
  'chart-label-presentation',
  'filter-text-values',
  'query-result-bindings',
  'multi-value-pivot',
  'report-header-date-filters',
  'folding-all-missing',
  'table-column-actions',
  'binding-missing-text',
  'detail-views',
  'section-navigation',
  'mixed-chart-series',
  'cross-source-computation',
  'initial-param-beyond-flat-dimensions',
  'open-detail-action',
  'filter-binding-non-dimension-targets',
  'filter-binding-level-query-fields',
  'grouped-params',
  'million-formats',
  'inline-page-params',
  'named-to-date-windows',
  'time-params',
  'dimension-params',
  'page-layout',
  'page-params',
  'page-layout-form',
  'dashboard-toolbar-visibility',
  'project-detail-restoration-variants',
  'key-value-panel-six-columns',
  'component-backdrop-layer',
  'text-value-reference',
  'data-source-computation',
  'collapsible-measure',
  'table-row-kind-field',
  'table-merge-by',
  'key-value-panel-component',
  'field-text-component',
  'filter-boolean',
  'filter-time-point',
  'filter-number-range',
  'filter-search',
  'filter-hierarchy',
  'filter-depends-on',
  'filter-relative-time',
  'table-column-link',
  'tab-container-component',
  'gauge-component',
  'map-hierarchy-filter',
  'composite-card-component',
  'category-breakdown-component',
  'map-legend-bands',
  'map-tooltip-fields',
  'key-value-panel-single-column',
  'ratio-scale',
  'section-column-tracks',
  'filter-empty-label',
  'filter-hierarchy-picker',
  'metric-row-context',
  'composite-card-compact',
  'tab-container-compact',
  'table-embedded',
  'key-value-item-unit',
  'widget-symbol-icons',
  'map-regional-overview',
  'metric-row-link',
  'tab-container-multi-table',
  'tab-container-analysis-stack',
  'dashboard-toolbar-compact-read-only',
  'composite-card-metric-grid',
  'conditional-presentation',
];

function orderCapabilities<T extends Record<string, PageCapabilityDefinition>>(
  source: T,
  order: readonly (keyof T)[],
): T {
  const ordered: Partial<T> = {};
  for (const key of order) {
    ordered[key] = source[key];
  }
  for (const key of Object.keys(source) as (keyof T)[]) {
    if (!(key in ordered)) {
      ordered[key] = source[key];
    }
  }
  return ordered as T;
}

export const pageCapabilities: AllCapabilities = orderCapabilities(
  allCapabilities,
  CANONICAL_CAPABILITY_ORDER,
);

export type PageCapability = keyof typeof pageCapabilities;

export interface VersionPolicy {
  major: number;
  /** 该主版本内已发布的最新次版本。 */
  minor: number;
  /** `MAJOR.MINOR` 形式的当前版本;新文档应当声明这个值。 */
  current: string;
  /** 能力 → 引入它的次版本。 */
  capabilities: Readonly<Record<PageCapability, number>>;
}

export const versionPolicy: VersionPolicy = {
  major: PAGE_SCHEMA_MAJOR,
  minor: CURRENT_MINOR,
  current: `${PAGE_SCHEMA_MAJOR}.${CURRENT_MINOR}`,
  capabilities: Object.fromEntries(
    Object.entries(pageCapabilities).map(([id, definition]): [string, number] => [id, definition.minor]),
  ) as Record<PageCapability, number>,
};

/**
 * 6.x 接受 6.5 兼容版本及当前版本；5.0–5.4 保留为只读输入例外。
 * 能力引入历史仍可查询，但不代表旧 6.x 文档可读。
 */
export function supportedVersions(policy: VersionPolicy = versionPolicy): string[] {
  return supportedVersionsFor(policy);
}

export function supportsIndependentExclusionCandidates(version?: string): boolean {
  if (!version) {
    return false;
  }
  const parsed = parseVersion(version);
  return (
    parsed?.major === PAGE_SCHEMA_MAJOR && parsed.minor >= INDEPENDENT_EXCLUSION_CANDIDATES_MINOR
  );
}

export function supportsUnrestrictedFilterClear(version?: string): boolean {
  if (!version) {
    return false;
  }
  const parsed = parseVersion(version);
  return parsed?.major === PAGE_SCHEMA_MAJOR && parsed.minor >= UNRESTRICTED_FILTER_CLEAR_MINOR;
}

export function versionErrors(
  document: unknown,
  policy: VersionPolicy = versionPolicy,
): TypedError[] {
  const version = schemaVersionOf(document);
  if (version === undefined) {
    return [];
  }
  const parsed = parseVersion(version);
  if (parsed !== undefined && supportedVersions(policy).includes(version)) {
    return [];
  }
  return [
    {
      type: 'SCHEMA_ERROR',
      path: '/schemaVersion',
      message:
        parsed?.major === policy.major && parsed.minor > policy.minor
          ? `文档格式版本 ${version} 高于运行时当前次版本 ${policy.current}`
          : `不支持的文档格式版本 ${version}:` +
            `运行时只接受 ${supportedVersions(policy).join(' / ')}，` +
            '兼容读取 5.0–5.4，其他跨主版本文档不提供自动迁移',
    },
  ];
}

/**
 * 判断文档是否声明了规范 `MAJOR.MINOR` 形式但不在当前运行时支持列表内的版本。
 * 供运行时读取路径先按当前引擎能力预检文档；若无不支持属性则继续渲染。
 */
export function isRuntimePrecheckVersion(
  document: unknown,
  policy: VersionPolicy = versionPolicy,
): boolean {
  const version = schemaVersionOf(document);
  if (version === undefined || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)) {
    return false;
  }
  return !supportedVersions(policy).includes(version);
}

/**
 * 判断文档是否声明了与当前主版本相同但次版本更高的规范 `MAJOR.MINOR` 版本。
 * 按 ADR-0051，同主版本次版本均为纯增量：校验路径先按当前协议执行完整结构与语义实检，
 * 仅当文档实际包含当前包不认识的新属性或语义不合法时才拦截。
 */
export function isForwardCompatibleMinorVersion(
  document: unknown,
  policy: VersionPolicy = versionPolicy,
): boolean {
  const version = schemaVersionOf(document);
  if (version === undefined || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)) {
    return false;
  }
  const parsed = parseVersion(version);
  return parsed !== undefined && parsed.major === policy.major && parsed.minor > policy.minor;
}

/** 文档实际结构所需的最低次版本;0 表示只用到该主版本首个次版本的能力。 */
export function requiredMinorVersion(document: unknown): number {
  let required = 0;
  for (const definition of Object.values(pageCapabilities)) {
    if (definition.usedAt(document).length > 0) {
      required = Math.max(required, definition.minor);
    }
  }
  return required;
}

/**
 * 能力下限判定:文档使用了高于其声明次版本的能力即报错。
 * 声明版本本身的合法性由 `versionErrors` 负责,这里只在版本可解析且
 * 主版本一致或新能力显式拒绝旧版兼容读取时给出具体使用点的错误。
 */
export function capabilityFloorErrors(
  document: unknown,
  policy: VersionPolicy = versionPolicy,
): TypedError[] {
  const version = schemaVersionOf(document);
  const declared = version === undefined ? undefined : parseVersion(version);
  if (declared === undefined) {
    return [];
  }
  const legacy = LEGACY_READABLE_PAGE_SCHEMA_VERSIONS.some((value): boolean => value === version);
  if (declared.major !== policy.major && !legacy) {
    return [];
  }
  const errors: TypedError[] = [];
  const definitions: PageCapabilityDefinition[] = Object.values(pageCapabilities);
  for (const definition of definitions) {
    if (legacy ? definition.legacyReadable !== false : definition.minor <= declared.minor) {
      continue;
    }
    for (const path of definition.usedAt(document)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path,
        message:
          `${definition.description} 由 ${policy.major}.${definition.minor} 引入，` +
          `文档声明的是 ${version}`,
      });
    }
  }
  return errors;
}

function schemaVersionOf(document: unknown): string | undefined {
  const version = (document as { schemaVersion?: unknown } | null)?.schemaVersion;
  return typeof version === 'string' ? version : undefined;
}

function parseVersion(value: string): { major: number; minor: number } | undefined {
  const match = /^(?<major>\d+)\.(?<minor>\d+)$/.exec(value);
  if (!match?.groups) {
    return undefined;
  }
  return { major: Number(match.groups.major), minor: Number(match.groups.minor) };
}
