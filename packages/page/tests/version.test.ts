import type { RawPageFixture } from './fixtures/raw-page';
import { describe, expect, it, vi } from 'vitest';
import {
  PAGE_SCHEMA_MAJOR,
  pageCapabilities,
  requiredMinorVersion,
  supportedVersions,
  versionErrors,
  versionPolicy as pageVersionPolicy,
} from '../src/version';
import { type DataSource } from '../src/query/data-source';
import { type Component, type Page } from '../src/page';
import { componentErrors, componentValidatorRegistry } from '../src/validate/components/registry';
import { computeErrors } from '../src/validate/compute';
import { chartCapabilities } from '../src/version/chart-capabilities';
import { componentCapabilities } from '../src/version/component-capabilities';
import { filterAndFormatCapabilities } from '../src/version/filter-and-format-capabilities';
import { headerAndLayoutCapabilities } from '../src/version/header-and-layout-capabilities';
import { queryAndComputeCapabilities } from '../src/version/query-and-compute-capabilities';
import { tableCapabilities } from '../src/version/table-capabilities';
import autoJoinPage from '../fixtures/contract-valid/record-join-auto-page.json';
import { parsePage as parsePageInput } from '../src/validate';
import __m_document_2 from '../fixtures/contract-valid/record-join-page.json';
import queryDocument from '../fixtures/contract-valid/record-join-query-page.json';
import example from '../fixtures/contract-valid/bar-category-order.json';
import {
  normalizePageDocument,
  parsePage as __m_parsePage_2,
  versionPolicy as __m_versionPolicy_2,
} from '../src';
import { parseRuntimePage } from '../src/internal';

// 固定能力引入版本表，避免用高分支三元表达式维护同一份期望。
const VERSION_INTRODUCED_AT: Record<string, number> = {
    'metric-card-static-definition': 154,
    'ioc-header-currency-filter': 153,
    'data-source-row-filter': 151,
    'table-default-sort-order': 150,
    'chart-series-field': 149,
    'ioc-header-standard-filters': 148,
    'metric-card-scroll-to': 147,
    'metric-card-change-action': 146,
    'dictionary-value-format': 145,
    'number-ungrouped': 123,
    'ioc-region-office-navigation': 121,
    'unrestricted-filter-clear': 124,
    'independent-exclusion-candidates': 125,
    'metric-card-select-tab': 126,
    'metric-card-definition-tip': 127,
    'bar-line-marker-color': 128,
    'metric-card-row-definition-tip': 129,
    'conditional-dimension-default': 130,
    'dimension-filter-url-opt-out': 131,
    'bar-category-order': 132,
    'pie-legend-color-rule': 133,
    'chart-tooltip-color-rule': 134,
    'ioc-header-filter-rows': 135,
    'metric-card-change-visibility': 136,
    'table-expand': 137,
    'metric-card-value-color-rule': 138,
    'map-geography-overrides': 139,
    'finalization-name-list': 140,
    'table-height': 142,
    'map-tooltip-rows': 141,
    'map-point-label-value': 141,
    'filter-source-candidate-levels': 122,
    'native-ioc-filter-preparation': 120,
    'table-absolute-display-limit': 119,
    'paged-join-auto-pagination': 118,
    'paged-join-record-timeout-180': 117,
    'ioc-header-title-navigation': 115,
    'dimension-binding-operator': 114,

    'field-binding-default-main': 116,
    'number-integer': 113,
    'table-filter-search': 112,
    'ioc-header-back-hidden': 111,
    'table-slot-search': 109,
    'table-default-sort': 108,
    'number-precision-five': 107,
    'detail-title': 106,
    'finalization-default': 104,
    'table-child-optional-key': 105,
    'bar-series-average': 103,
    'object-period-binding': 101,
    'query-binding-when': 100,
    'table-trend-arrows': 99,

    'time-value-format': 102,
    'table-show-select-all': 98,
    'period-aggregation': 97,
    'ioc-header-auto-back': 96,
    'table-selection-level': 95,
    'chart-table-display-unit': 94,
    'selection-period-comparison': 92,
    'ioc-header-controls': 91,
    'chart-series-visibility': 89,

    'adaptive-money-trimmed': 88,

    'quarter-query-period': 86,
    'yoy-p-format': 87,
    'filter-source-candidates': 90,
    'semantic-numeric-formats': 93,
    'table-select-param-initialization': 85,
    'compute-scalar-join': 83,
    'table-select-default-values': 82,
    'ioc-header-component': 81,
    'boolean-filter-overrides': 84,
    'boolean-empty-membership': 84,
    'table-multiple-pinned-sources': 79,
    'paged-join-row-compute': 78,
    'paged-period-comparison': 78,
    'table-column-enum-values': 80,
    'paged-join-query-pagination': 76,
    'table-null-predicate': 76,
    'period-comparison': 77,
    'percentage-point-format': 77,
    'boolean-filter-enabled': 75,
    'boolean-candidate-context': 75,
    'compute-union-keys': 74,
    'paged-union-generated-key': 73,
    'paged-union-composite-key': 72,
    'table-row-hierarchy-selection': 70,
    'table-private-selection-input': 70,
    'table-complete-hierarchy-export': 70,
    'sum-fields-zero': 71,
    'paged-join-unbounded-rows': 69,
    'period-query-policy': 67,
    'metric-field-time-binding': 68,
    'paged-join-records': 66,
    'metric-primary-details': 65,
    'pie-legend-table': 64,
    'composite-filter-toolbar': 63,
    'table-pinned-top': 60,
    'query-cell-display-evidence': 60,
    'paged-union': 61,
    'table-source-navigation': 61,
    'query-dimension-measures': 56,
    'query-mode-field-mappings': 57,
    'ai-summary-container-scope': 58,
    'ai-summary-body-routing': 54,
    'ai-summary-plural-source-references': 53,
    'ai-summary-source-references': 52,
    'dqe-object-query': 55,
    'chart-constant-values': 59,
    'ai-summary-report-modes': 51,
    'query-modes': 50,
    'tab-content-layout': 49,
    'table-row-ordinal-column': 48,
    'filter-group-presentation': 47,
    'currency-range-presets': 46,
    'independent-filter-candidates': 46,
    'required-multiple-selection': 46,
    'filter-group': 45,
    'table-row-expansion': 44,
    'dimension-search-tree-policy': 43,
    'table-search-options': 42,
    'period-filter-modes': 41,
    'unified-page-header': 41,
    'metric-card-before': 34,
    'tab-url-initial-state': 33,
    'chart-echarts-option': 32,
    'navigation-inputs': 40,
    'time-modes': 39,
    'time-availability': 39,
    'time-presets': 39,
    'business-filter-selection': 37,
    'business-filter-context': 37,
    'money-usd': 38,
    'amount-range': 38,
    'field-selection': 38,
    'filter-hint': 37,
    'ioc-header': 36,
    'period-filter': 27,
    'chart-local-filter': 29,
    'report-header-export-buttons': 31,
    'report-header-png-export': 30,
    'report-header-pdf-export': 28,
    'time-point-disable-future': 25,
    'time-point-min': 24,
    'text-value-composition': 23,
    'paged-join': 22,
    'table-toolbar': 21,
    'query-result-page-window': 20,
    'query-result-row-filter': 19,
    'signed-number-format-family': 18,
    'signed-number-formats': 17,
    'explicit-value-colors': 16,
    'chart-label-presentation': 16,
    'filter-text-values': 15,
    'query-result-bindings': 14,
    'multi-value-pivot': 14,
    'report-header-date-filters': 13,
    'folding-all-missing': 12,
    'table-column-actions': 12,
    'binding-missing-text': 12,
    'detail-views': 12,
    'section-navigation': 12,
    'mixed-chart-series': 12,
    'cross-source-computation': 12,
    'initial-param-beyond-flat-dimensions': 11,
    'open-detail-action': 10,
    'filter-binding-non-dimension-targets': 9,
    'filter-binding-level-query-fields': 7,
    'grouped-params': 6,
    'million-formats': 5,
    'inline-page-params': 5,
    'named-to-date-windows': 4,
    'time-params': 3,
    'dimension-params': 2,
    'page-layout': 1,
    'page-params': 0,
    'page-layout-form': 0,
    'dashboard-toolbar-visibility': 0,
    'project-detail-restoration-variants': 0,
    'key-value-panel-six-columns': 0,
    'component-backdrop-layer': 0,
    'text-value-reference': 0,
    'data-source-computation': 0,
    'collapsible-measure': 0,
    'table-row-kind-field': 0,
    'table-merge-by': 0,
    'key-value-panel-component': 0,
    'field-text-component': 0,
    'filter-boolean': 0,
    'filter-time-point': 0,
    'filter-number-range': 0,
    'filter-search': 0,
    'filter-hierarchy': 0,
    'filter-depends-on': 0,
    'filter-relative-time': 0,
    'table-column-link': 0,
    'tab-container-component': 0,
    'gauge-component': 0,
    'map-hierarchy-filter': 0,
    'composite-card-component': 0,
    'category-breakdown-component': 0,
    'map-legend-bands': 0,
    'map-tooltip-fields': 0,
    'key-value-panel-single-column': 0,
    'ratio-scale': 0,
    'section-column-tracks': 0,
    'filter-empty-label': 0,
    'filter-hierarchy-picker': 0,
    'metric-row-context': 0,
    'composite-card-compact': 0,
    'tab-container-compact': 0,
    'table-embedded': 0,
    'key-value-item-unit': 0,
    'widget-symbol-icons': 0,
    'map-regional-overview': 0,
    'metric-row-link': 0,
    'tab-container-multi-table': 0,
    'tab-container-analysis-stack': 0,
    'dashboard-toolbar-compact-read-only': 0,
    'composite-card-metric-grid': 0,
    'conditional-table-columns': 62,
    'conditional-presentation': 35,
    'page-i18n': 143,
    'metric-card-filter-table': 144,
    'table-pinned-top-linked': 144,
  'data-source-distinct': 152,
  'object-period-range-binding': 152,
  'filter-group-optional-select': 155,
};

describe('version', (): void => {
  const introducedAt = VERSION_INTRODUCED_AT;
  describe('5.x 的兼容读取与 6.x 版本边界', (): void => {
    it('当前主版本全部原有能力从 0 起算', (): void => {
      expect(PAGE_SCHEMA_MAJOR).toBe(6);
      expect(supportedVersions()).toEqual([
        '5.0',
        '5.1',
        '5.2',
        '5.3',
        '5.4',
        '6.5',
        ...Array.from(
          { length: Math.max(...Object.values(introducedAt)) - 10 },
          (_, i): string => `6.${i + 11}`,
        ),
      ]);
      expect(pageVersionPolicy.current).toBe(`6.${Math.max(...Object.values(introducedAt))}`);
      for (const [id, definition] of Object.entries(pageCapabilities)) {
        expect(definition.minor).toBe(introducedAt[id]);
      }
      expect(requiredMinorVersion({ params: [{ id: 'x' }], layoutForm: 'dashboard' })).toBe(0);
    });
    it('兼容读取全部 5.x，拒绝其他旧主版本与未来版本', (): void => {
      expect(versionErrors({ schemaVersion: '6.0' })).toHaveLength(1);
      for (const schemaVersion of ['5.0', '5.1', '5.2', '5.3', '5.4']) {
        expect(versionErrors({ schemaVersion })).toEqual([]);
      }
      for (const schemaVersion of [
        '4.0',
        '6.2',
        '6.3',
        '6.4',
        '6.6',
        '6.7',
        '6.8',
        '6.9',
        '6.10',
        '7.0',
        `6.${pageVersionPolicy.minor + 1}`,
        '6',
        '6.0.1',
      ]) {
        expect(versionErrors({ schemaVersion })).toHaveLength(1);
      }
      expect(versionErrors({ schemaVersion: '4.0' })[0]?.message).toContain('跨主版本');
    });
    it('次版本策略仍能表达未来增量支持范围', (): void => {
      expect(supportedVersions({ ...pageVersionPolicy, minor: 2, current: '6.2' })).toEqual([
        '5.0',
        '5.1',
        '5.2',
        '5.3',
        '5.4',
        '6.2',
      ]);
      expect(
        versionErrors({ schemaVersion: '6.1' }, { ...pageVersionPolicy, minor: 2, current: '6.2' }),
      ).toHaveLength(1);
    });
  });
  it('strict URL inputs are an explicit capability and never inferred from a normalized version', (): void => {
    expect(requiredMinorVersion({ schemaVersion: '6.39', strictURLInputs: true })).toBe(40);
    expect(requiredMinorVersion({ schemaVersion: '6.36' })).toBe(0);
  });
});

describe('validate-and-version-registry', (): void => {
  describe('validate component registry & version capability aggregation', (): void => {
    it('mounts every semantic component validator in componentValidatorRegistry', (): void => {
      expect(Object.keys(componentValidatorRegistry).sort()).toEqual([
        'aiSummary',
        'barChart',
        'categoryBreakdown',
        'fieldText',
        'gauge',
        'keyValuePanel',
        'lineChart',
        'mapChart',
        'metricCard',
        'pieChart',
        'rankingCard',
        'rankingDetailCard',
        'tabContainer',
        'table',
      ]);
    });

    it('reports unknown data slots and delegates category validation through componentErrors', (): void => {
      const component = {
        id: 'tabs-1',
        type: 'tabContainer',
        layout: { span: 12 },
        data: { extra: 'missingSource' },
        props: {
          defaultTab: 'unknown',
          tabs: [
            { id: 't1', label: 'One', components: [] },
            { id: 't1', label: 'Dup', components: [] },
          ],
        },
      } as unknown as Component;
      const page = {
        schemaVersion: pageVersionPolicy.current,
        id: 'p1',
        layout: 'dashboard',
        dataSources: {},
        sections: [],
      } as unknown as Page;

      const errors = componentErrors(page, component, '/sections/0/components/0', new Set());
      expect(errors.map((e): string => e.path)).toEqual([
        '/sections/0/components/0/data/extra',
        '/sections/0/components/0/props/tabs/1/id',
        '/sections/0/components/0/props/defaultTab',
      ]);
    });

    it('aggregates all domain capability modules without duplicates or omissions', (): void => {
      const modules = [
        tableCapabilities,
        chartCapabilities,
        componentCapabilities,
        headerAndLayoutCapabilities,
        filterAndFormatCapabilities,
        queryAndComputeCapabilities,
      ];
      const seen = new Set<string>();
      for (const group of modules) {
        for (const id of Object.keys(group)) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
      }
      expect(seen.size).toBe(Object.keys(pageCapabilities).length);
      expect(Object.keys(pageVersionPolicy.capabilities)).toEqual(Object.keys(pageCapabilities));
      for (const [id, definition] of Object.entries(pageCapabilities)) {
        expect(definition).toBeDefined();
        expect(pageVersionPolicy.capabilities[id as keyof typeof pageCapabilities]).toBe(
          definition.minor,
        );
      }
    });

    it('validates compute operators via the modular compute validator', (): void => {
      const dataSource = {
        fields: {
          region: { type: 'string', role: 'dimension', nullable: false },
          a: { type: 'number', role: 'measure', nullable: true },
          out: { type: 'number', role: 'measure', nullable: true },
        },
        compute: [
          { op: 'ratio', numerator: 'a', denominator: 'missing', output: 'out' },
          { op: 'delta', minuend: 'a', subtrahend: 'a', output: 'out' },
        ],
        source: {
          type: 'inline',
          rows: [{ region: 'east', a: 10, out: 1 }],
        },
      } as unknown as DataSource;

      const errors = computeErrors(dataSource, '/dataSources/s1');
      expect(errors.map((e): string => `${e.type}:${e.path}`)).toEqual([
        'SCHEMA_ERROR:/dataSources/s1/compute/0/denominator',
        'SCHEMA_ERROR:/dataSources/s1/compute/1/output',
        'FIELD_CONTRACT_ERROR:/dataSources/s1/source/rows/0/out',
      ]);
    });
  });
});

describe('auto-pagination-version', (): void => {
  it('accepts auto in 6.118 without mutating the declaration and rejects it in 6.117', (): void => {
    const value = structuredClone(autoJoinPage);
    const before = structuredClone(value);
    expect(parsePageInput(value).errors).toEqual([]);
    expect(value).toEqual(before);
    value.schemaVersion = '6.117';
    expect(parsePageInput(value).errors).toContainEqual(
      expect.objectContaining({
        path: '/dataSources/rejection-overview/source/pagination/mode',
        message: expect.stringContaining('6.118'),
      }),
    );
  });

  it('requires record-preserving mode and the complete fallback budgets', (): void => {
    const value = structuredClone(autoJoinPage);
    const source = value.dataSources['rejection-overview'].source;
    const records = source.records;
    Reflect.deleteProperty(source, 'records');
    expect(parsePageInput(value).errors).toContainEqual(
      expect.objectContaining({ path: '/dataSources/rejection-overview/source/records' }),
    );
    source.records = records;
    Reflect.deleteProperty(source.records, 'batchSize');
    Reflect.deleteProperty(source, 'fallback');
    expect(parsePageInput(value).errors.map((error): string => error.path)).toEqual(
      expect.arrayContaining([
        '/dataSources/rejection-overview/source/fallback',
        '/dataSources/rejection-overview/source/records/batchSize',
      ]),
    );
  });
});

describe('record-timeout-version', (): void => {
  const document = __m_document_2;
  function configured(
    timeoutMs: number,
    schemaVersion = '6.117',
    queryPage = false,
  ): RawPageFixture {
    const value = structuredClone(queryPage ? queryDocument : document);
    value.schemaVersion = schemaVersion;
    value.dataSources['rejection-overview'].source.records.timeoutMs = timeoutMs;
    return value;
  }

  describe.each([false, true])(
    'record timeout version boundary, query page=%s',
    (queryPage): void => {
      it.each([120001, 180000])('accepts %s ms only in 6.117 or later', (timeoutMs): void => {
        const value = configured(timeoutMs, '6.117', queryPage);
        const before = structuredClone(value);
        expect(parsePageInput(value).errors).toEqual([]);
        expect(value).toEqual(before);
        expect(parsePageInput(configured(timeoutMs, '6.116', queryPage)).errors).toContainEqual(
          expect.objectContaining({
            path: '/dataSources/rejection-overview/source/records/timeoutMs',
            message: expect.stringContaining('6.117'),
          }),
        );
      });
      it.each([60000, 120000])(
        'preserves the previous %s ms declaration on 6.116',
        (timeoutMs): void => {
          expect(parsePageInput(configured(timeoutMs, '6.116', queryPage)).ok).toBe(true);
        },
      );
      it.each([0, -1, 1.5, 180001])('rejects invalid timeout %s', (timeoutMs): void => {
        expect(parsePageInput(configured(timeoutMs, '6.117', queryPage)).ok).toBe(false);
      });
    },
  );
});

describe('runtime-capability-floor', (): void => {
  const parsePage = __m_parsePage_2;
  const versionPolicy = __m_versionPolicy_2;
  it('renders supported capabilities while keeping the declaration and its legacy behaviors', (): void => {
    const document = { ...structuredClone(example), schemaVersion: '6.123' };
    const original = structuredClone(document);
    const report = vi.fn();
    const strict = parsePage(document);
    expect(strict).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          path: '/sections/0/components/0/props/order',
          message: expect.stringContaining('6.132'),
        }),
      ]),
    });
    expect(normalizePageDocument(document)).toMatchObject(strict);
    expect(parseRuntimePage(document, {}, report)).toMatchObject({
      ok: true,
      page: { schemaVersion: '6.123' },
      errors: [],
    });
    expect(report).toHaveBeenCalledExactlyOnceWith(strict.errors);
    expect(document).toEqual(original);
  });

  it('still rejects an unusable result-field reference at its actual path', (): void => {
    const document = { ...structuredClone(example), schemaVersion: '6.131' };
    const chart = document.sections[0].components[0];
    Object.assign(chart.props, { order: { field: 'missing-field', direction: 'desc' } });
    const report = vi.fn();
    expect(parseRuntimePage(document, {}, report)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: '/sections/0/components/0/props/order/field' })],
    });
    expect(report).not.toHaveBeenCalled();
  });

  it.each(['4.0', '6.6', '7.0'])(
    'prechecks unsupported declared version %s and renders when all properties are supported',
    (schemaVersion): void => {
      const document = { ...structuredClone(example), schemaVersion };
      const original = structuredClone(document);
      const report = vi.fn();
      const strict = parsePage(document);
      expect(strict).toMatchObject({
        ok: false,
        errors: [expect.objectContaining({ path: '/schemaVersion' })],
      });
      expect(normalizePageDocument(document)).toMatchObject(strict);
      expect(parseRuntimePage(document, {}, report)).toMatchObject({
        ok: true,
        page: { schemaVersion: versionPolicy.current },
        errors: [],
      });
      expect(report).toHaveBeenCalledExactlyOnceWith(strict.errors);
      expect(document).toEqual(original);
    },
  );

  it('accepts same-major higher minor version in parsePage and normalizePageDocument when all properties are supported without downgrading schemaVersion', (): void => {
    const futureMinor = `${versionPolicy.major}.${versionPolicy.minor + 1}`;
    const document = { ...structuredClone(example), schemaVersion: futureMinor };
    const original = structuredClone(document);
    const report = vi.fn();

    expect(parsePage(document)).toMatchObject({
      ok: true,
      page: { schemaVersion: futureMinor },
      errors: [],
    });
    expect(normalizePageDocument(document)).toMatchObject({
      ok: true,
      document: { schemaVersion: futureMinor },
      errors: [],
    });
    expect(parseRuntimePage(document, {}, report)).toMatchObject({
      ok: true,
      page: { schemaVersion: versionPolicy.current },
      errors: [],
    });
    expect(report).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ path: '/schemaVersion', message: expect.stringContaining(futureMinor) }),
    ]);
    expect(document).toEqual(original);
  });

  it('rejects same-major higher minor version in parsePage when an unsupported future property or semantic error is present', (): void => {
    const futureMinor = `${versionPolicy.major}.${versionPolicy.minor + 1}`;
    const withUnknownProp = { ...structuredClone(example), schemaVersion: futureMinor };
    Object.assign(withUnknownProp.sections[0].components[0].props, { futureFeature: true });
    expect(parsePage(withUnknownProp)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ path: '/schemaVersion', message: expect.stringContaining('高于运行时当前次版本') }),
        expect.objectContaining({ path: '/sections/0/components/0/props/futureFeature' }),
      ]),
    });

    const withSemanticError = { ...structuredClone(example), schemaVersion: futureMinor };
    Object.assign(withSemanticError.sections[0].components[0].props, {
      order: { field: 'missing-field', direction: 'desc' },
    });
    expect(parsePage(withSemanticError)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ path: '/schemaVersion' }),
        expect.objectContaining({ path: '/sections/0/components/0/props/order/field' }),
      ]),
    });

    const malformed = { ...structuredClone(example), schemaVersion: `0${futureMinor}` };
    expect(parsePage(malformed)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: '/schemaVersion' })],
    });
  });

  it.each(['4.0', '6.6', `6.${versionPolicy.minor + 1}`, '7.0'])(
    'rejects unsupported declared version %s when precheck finds an unsupported property',
    (schemaVersion): void => {
      const document = { ...structuredClone(example), schemaVersion };
      Object.assign(document.sections[0].components[0].props, { futureFeature: true });
      const report = vi.fn();
      expect(parseRuntimePage(document, {}, report)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ path: '/schemaVersion' }),
          expect.objectContaining({ path: '/sections/0/components/0/props/futureFeature' }),
        ]),
      });
      expect(report).not.toHaveBeenCalled();
    },
  );

  it.each(['5.4', '06.00'])(
    'keeps the existing compatibility restrictions for %s',
    (schemaVersion): void => {
      const document = { ...example, schemaVersion };
      const report = vi.fn();
      expect(parseRuntimePage(document, {}, report)).toEqual(parsePage(document));
      expect(parseRuntimePage(document).ok).toBe(false);
      expect(report).not.toHaveBeenCalled();
    },
  );
});
