import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import Ajv from 'ajv';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import {
  pageSchema as internalPageSchema,
  pageAuthoringSchema,
  versionPolicy as __m_versionPolicy_2,
} from '../src/internal';
import { pageSchema as __m_pageSchema_2 } from '../src/schema';
import { deriveAuthoringSchema } from '../src/schema-canonical';
import { deriveProfileAuthoringSchema } from '../src/schema-profile';
import { versionPolicy as pageVersionPolicy } from '../src/version';
import { type InlineDataSource, type QueryDataSource } from '../src/query/data-source';
import {
  type BooleanFilterDeclaration,
  type DimensionFilterDeclaration,
  type NumberRangeFilterDeclaration,
  type SearchFilterDeclaration,
  type TimePointFilterDeclaration,
  type TimeRangeFilterDeclaration,
} from '../src/filters/filter';
import { dataSourceDocumentZ } from '../src/schema/data-source';
import { filterDeclarationZ } from '../src/schema/filter';
import {
  type _DataSourceUnionParity,
  type _DqeRequestBodyDomainToSchema,
  type _EmbeddedInitialRowsParity,
  type _FilterBooleanParity,
  type _FilterDimensionParity,
  type _FilterNonTimeRangeSchemaAssignableToDomain,
  type _FilterNumberRangeParity,
  type _FilterNumberRangeValueParity,
  type _FilterRelativeTimeParity,
  type _FilterSearchParity,
  type _FilterTimePointParity,
  type _FilterTimeRangeParity,
  type _FilterUnionParity,
  type _InlineDataSourceParity,
  type _InlineSourceParity,
  type _QueryDataSourceParity,
  type _QuerySourceParity,
} from '../src/schema/type-parity';
import legacyLayoutDashboard from '../fixtures/contract-valid/legacy-layout-dashboard.json';
import tabContentTable from '../fixtures/contract-valid/tab-content-table.json';
import { rowExpansionErrors } from '../src/table/validate-expansion';
import { presentationPolicyErrors } from '../src/edit/presentation-policy';
import { parsePage, validate as validatePageInput } from '../src/validate';
import type { TypedError } from '../src/errors';
import type { Page } from '../src/page';
import type { RawPageFixture } from './fixtures/raw-page';
import { hotspotCases } from './fixtures/complexity-hotspot-cases';
import hotspotErrors from './fixtures/complexity-hotspot-errors.json';
import dateFixture from '../fixtures/contract-valid/report-date-filters-page.json';
import joinFixture from '../fixtures/contract-valid/paged-join-page.json';
import __m_expected_2 from './fixtures/complexity-validation-errors.json';
import { reportDateFilterErrors } from '../src/filters/report-date-filters';
import { pagedJoinErrors } from '../src/validate/validate-paged-join';
import { requiredFixture } from './fixtures/required-fixture';

describe('schema-boundaries', (): void => {
  /**
   * 当前页面 JSON Schema 的边界行为回归(继承自已删除的等价性安全网):
   * 原「阶段三A 安全网」以 912 行手写 legacy snapshot 为对照,其迁移使命
   * 已完成且副本已实证漂移(见 docs/evidence/2026-08-packages-architecture-review.md
   * 与 issue #73)。这里保留其中对当前 Schema 仍有价值的边界用例,改为
   * 直接断言有效/无效,不再维护第二份 Schema 真源。
   */

  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(internalPageSchema as Record<string, unknown>);

  function expectValid(description: string, document: unknown): void {
    const valid = validate(document) as boolean;
    expect(valid, `${description} 应有效:${JSON.stringify(validate.errors)}`).toBe(true);
  }

  function expectInvalid(description: string, document: unknown): void {
    const valid = validate(document) as boolean;
    expect(valid, `${description} 应无效`).toBe(false);
  }

  interface GroupedPageTestDocument {
    dataSources: {
      current: {
        fields: {
          dimensions: Record<string, Record<string, unknown>>;
          measures: Record<string, Record<string, unknown>>;
        };
      };
    };
  }

  function groupedPage(): GroupedPageTestDocument {
    return structuredClone({
      schemaVersion: '6.5',
      id: 'grouped',
      dataSources: {
        current: {
          fields: {
            dimensions: { region: { queryField: '区域', type: 'string' } },
            measures: { revenue: { queryField: '销售额', type: 'number' } },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: { dsl_list: [{ output_dims: ['区域'], output_metrics: ['销售额'] }] },
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'current' },
              props: { columns: [{ field: 'region' }, { field: 'revenue' }] },
            },
          ],
        },
      ],
    });
  }

  describe('当前 page schema 边界行为', (): void => {
    it('groupedQueryFields:双分组有效,空对象无效', (): void => {
      expectValid('grouped fields 双分组', groupedPage());
      const populated = groupedPage();
      const empty = {
        ...populated,
        dataSources: {
          ...populated.dataSources,
          current: { ...populated.dataSources.current, fields: {} },
        },
      };
      expectInvalid('grouped fields 空对象', empty);
    });

    it('money 字段只接受 measure/CNY，并支持查询字段映射与展示建议', (): void => {
      const money = groupedPage();
      money.dataSources.current.fields.measures.revenue = {
        queryField: '销售额',
        type: 'money',
        currency: 'CNY',
        defaultFormat: 'cny-adaptive',
      };
      expectValid('grouped money/CNY measure', money);

      const wrongCurrency = structuredClone(money);
      wrongCurrency.dataSources.current.fields.measures.revenue.currency = 'EUR';
      expectInvalid('money 未支持币种', wrongCurrency);

      const missingCurrency = structuredClone(money);
      delete missingCurrency.dataSources.current.fields.measures.revenue.currency;
      expectInvalid('money 缺 currency', missingCurrency);

      const dimensionMoney = structuredClone(money);
      dimensionMoney.dataSources.current.fields.dimensions.amount =
        dimensionMoney.dataSources.current.fields.measures.revenue;
      delete dimensionMoney.dataSources.current.fields.measures.revenue;
      expectInvalid('money 位于 dimensions', dimensionMoney);
    });

    it('fieldReference/fieldBinding 非判别式联合:字符串与对象有效,数字无效', (): void => {
      interface ValueFieldInput {
        sections: Array<{
          components: Array<{ props: { rows?: Array<{ valueField: unknown }> } }>;
        }>;
      }
      const withValueField = (value: unknown): ValueFieldInput => {
        const clone = structuredClone(inlineReport) as ValueFieldInput;
        requiredFixture(clone.sections[0].components[1].props.rows, 'rows')[0].valueField = value;
        return clone;
      };
      const original = (
        structuredClone(inlineReport) as {
          sections: Array<{
            components: Array<{ props: { rows: Array<{ valueField: unknown }> } }>;
          }>;
        }
      ).sections[0].components[1].props.rows[0].valueField;
      expectValid('字符串简写', withValueField(original));
      expectValid('对象形式', withValueField({ data: 'main', field: 'gmv' }));
      expectInvalid('数字(两个分支都不匹配)', withValueField(42));
    });

    it('componentAction 共享 on:"click" 判别值:两分支各自有效,混合无效', (): void => {
      const base = structuredClone(queryDashboard) as {
        sections: Array<{
          components: Array<{ props: { actions: Array<{ writeFilter?: unknown }> } }>;
        }>;
      };
      const writeFilterAction = base.sections[0].components[0].props.actions[0];
      const navigateAction = { on: 'click', navigate: { href: '/pages/other-page' } };
      const withAction = (
        action: unknown,
      ): { sections: Array<{ components: Array<{ props: { actions: unknown[] } }> }> } => {
        const clone = structuredClone(base) as {
          sections: Array<{ components: Array<{ props: { actions: unknown[] } }> }>;
        };
        clone.sections[0].components[0].props.actions = [action];
        return clone;
      };
      expectValid('writeFilter 分支', withAction(writeFilterAction));
      expectValid('navigate 分支', withAction(navigateAction));
      expectInvalid(
        '混合两个分支',
        withAction({
          on: 'click',
          writeFilter: writeFilterAction.writeFilter,
          navigate: navigateAction.navigate,
        }),
      );
    });

    it('tableColumnNode 递归联合:嵌套分组列有效,分组与字段列混用无效', (): void => {
      const base = structuredClone(queryDashboard) as {
        sections: Array<{ components: Array<{ props: { columns: unknown } }> }>;
      };
      const withColumns = (
        columns: unknown,
      ): { sections: Array<{ components: Array<{ props: { columns: unknown } }> }> } => {
        const clone = structuredClone(base);
        clone.sections[0].components[0].props.columns = columns;
        return clone;
      };
      expectValid(
        '嵌套分组列',
        withColumns([
          {
            kind: 'group',
            id: 'g1',
            title: '分组',
            children: [
              { kind: 'group', id: 'g2', title: '嵌套分组', children: [{ field: 'region' }] },
            ],
          },
        ]),
      );
      expectInvalid('分组与字段列字段混用', withColumns([{ kind: 'group', field: 'region' }]));
    });

    it('dqeQuery.body.dsl_list 长度封闭为 1', (): void => {
      const withDslList = (
        dslList: unknown[],
      ): { dataSources: { sales: { source: { query: { body: { dsl_list: unknown[] } } } } } } => {
        const clone = structuredClone(queryDashboard) as {
          dataSources: { sales: { source: { query: { body: { dsl_list: unknown[] } } } } };
        };
        clone.dataSources.sales.source.query.body.dsl_list = dslList;
        return clone;
      };
      const item = queryDashboard.dataSources.sales.source.query.body.dsl_list[0];
      expectInvalid('0 项', withDslList([]));
      expectValid('1 项', withDslList([item]));
      expectInvalid('2 项', withDslList([item, item]));
    });

    it('timeRangeFilter.default:预设、绝对区间与结构化相对时间有效,数字无效', (): void => {
      const base = structuredClone(queryDashboard) as unknown as Omit<
        typeof queryDashboard,
        'filters'
      > & { filters: Array<{ id: string; type: string; default?: unknown }> };
      base.filters = [{ id: 'range', type: 'timeRange' }];
      const withDefault = (value: unknown): typeof base => {
        const clone = structuredClone(base);
        clone.filters[0].default = value;
        return clone;
      };
      expectValid('预设字符串', withDefault('last7d'));
      expectValid('绝对区间', withDefault({ from: '2026-01-01', to: '2026-01-31' }));
      expectValid(
        '结构化相对时间',
        withDefault({
          unit: 'month',
          range: { kind: 'lastN', n: 6 },
          includeCurrent: false,
        }),
      );
      expectInvalid('数字', withDefault(42));
    });

    it('筛选器闭集六类与层级、级联有效', (): void => {
      const base = structuredClone(queryDashboard) as unknown as Omit<
        typeof queryDashboard,
        'filters'
      > & { filters: unknown[] };
      base.schemaVersion = '6.5';
      base.filters = [
        { id: 'flag', type: 'boolean', label: '仅看重点国代' },
        { id: 'month', type: 'timePoint', granularity: 'month', default: '2026-04' },
        { id: 'amount', type: 'numberRange', default: { from: 1, to: 9 } },
        { id: 'keyword', type: 'search' },
        {
          id: 'region',
          type: 'dimension',
          dimension: 'geo',
          hierarchy: [
            { id: 'geo', dimension: 'geo' },
            { id: 'office', dimension: 'office' },
          ],
        },
        { id: 'child', type: 'dimension', dimension: 'city', dependsOn: 'region' },
      ];
      expectValid('六类筛选器', base);
    });

    it('table.pagination 判别式联合:三态有效,缺 pageSize 与未知 mode 无效', (): void => {
      const base = structuredClone(queryDashboard) as {
        sections: Array<{ components: Array<{ type: string; props: { pagination?: unknown } }> }>;
      };
      const withPagination = (pagination: unknown): typeof base => {
        const clone = structuredClone(base);
        const table = requiredFixture(
          clone.sections[0].components.find((c): boolean => c.type === 'table'),
          'table',
        );
        table.props.pagination = pagination;
        return clone;
      };
      expectValid('mode:none', withPagination({ mode: 'none' }));
      expectValid('mode:local', withPagination({ mode: 'local', pageSize: 10 }));
      expectValid('mode:query', withPagination({ mode: 'query' }));
      expectInvalid('mode:local 缺 pageSize', withPagination({ mode: 'local' }));
      expectInvalid('未知 mode', withPagination({ mode: 'unknown' }));
    });

    it('reportHeader/text/aiSummary 不接受 data 键', (): void => {
      const withData = structuredClone(inlineReport) as {
        sections: Array<{ components: Array<{ type: string; data?: unknown }> }>;
      };
      const header = withData.sections[0].components.find(
        (c): boolean => c.type === 'reportHeader',
      );
      if (!header) {
        throw new Error('inlineReport fixture 需要一个 reportHeader 组件');
      }
      header.data = { main: 'overview' };
      expectInvalid('reportHeader 携带非法 data', withData);
    });

    it('dataSource 联合:inline 有效,inline 混入 query 字段无效', (): void => {
      expectValid('inline 数据源', structuredClone(inlineReport));
      const mixedSource = structuredClone(inlineReport) as {
        dataSources: { overview: { source: { query?: unknown } } };
      };
      mixedSource.dataSources.overview.source.query = {
        language: 'dqe',
        body: { dsl_list: [{}] },
      };
      expectInvalid('inline 数据源混入 query 字段', mixedSource);
    });
  });
});

describe('schema-profile', (): void => {
  const pageSchema = __m_pageSchema_2;
  const repoRoot = resolve(import.meta.dirname, '../../..');

  describe('profile-scoped authoring schemas (Phase 3)', (): void => {
    const fullAuthoring = deriveAuthoringSchema(pageSchema, pageVersionPolicy.current);
    const reportSchema = deriveProfileAuthoringSchema(
      pageSchema,
      pageVersionPolicy.current,
      'report',
    );
    const dashboardSchema = deriveProfileAuthoringSchema(
      pageSchema,
      pageVersionPolicy.current,
      'dashboard',
    );

    it('shrinks definitions and isolates report vs dashboard constructs', (): void => {
      const fullBytes = JSON.stringify(fullAuthoring).length;
      const reportBytes = JSON.stringify(reportSchema).length;
      const dashboardBytes = JSON.stringify(dashboardSchema).length;

      expect(reportBytes).toBeLessThan(fullBytes);
      expect(dashboardBytes).toBeLessThan(fullBytes);

      const reportDefs = Object.keys((reportSchema.definitions as Record<string, unknown>) ?? {});
      const dashboardDefs = Object.keys(
        (dashboardSchema.definitions as Record<string, unknown>) ?? {},
      );

      expect(reportDefs).not.toContain('iocHeaderComponent');
      expect(reportDefs).not.toContain('pagedJoinDataSource');
      expect(reportDefs).not.toContain('pagedUnionDataSource');
      expect(reportDefs).toContain('reportHeaderComponent');
      expect(reportDefs).toContain('aiSummaryComponent');
      expect(reportDefs).toContain('rankingCardComponent');
      expect(reportDefs).toContain('rankingDetailCardComponent');

      expect(dashboardDefs).not.toContain('reportHeaderComponent');
      expect(dashboardDefs).not.toContain('aiSummaryComponent');
      expect(dashboardDefs).not.toContain('rankingCardComponent');
      expect(dashboardDefs).not.toContain('rankingDetailCardComponent');
      expect(dashboardDefs).toContain('iocHeaderComponent');
      expect(dashboardDefs).toContain('pagedJoinDataSource');
      expect(dashboardDefs).toContain('pagedUnionDataSource');

      const dashboardComponentDefs = dashboardDefs
        .filter((name): boolean => name.endsWith('Component'))
        .sort();
      expect(dashboardComponentDefs).toEqual([
        'barChartComponent',
        'buttonComponent',
        'compositeCardComponent',
        'fieldTextComponent',
        'filterGroupComponent',
        'iocHeaderComponent',
        'lineChartComponent',
        'mapChartComponent',
        'metricCardComponent',
        'pieChartComponent',
        'tabContainerComponent',
        'tableComponent',
        'textComponent',
      ]);

      for (const removed of [
        'gaugeComponent',
        'keyValuePanelComponent',
        'categoryBreakdownComponent',
      ]) {
        expect(reportDefs).not.toContain(removed);
        expect(dashboardDefs).not.toContain(removed);
      }

      interface VariantDef {
        properties?: { props?: { properties?: { variant?: { enum?: string[] } } } };
      }
      const dashDefMap = (dashboardSchema.definitions as Record<string, VariantDef>) ?? {};
      const repDefMap = (reportSchema.definitions as Record<string, VariantDef>) ?? {};
      expect(dashDefMap.metricCardComponent?.properties?.props?.properties?.variant?.enum).toEqual([
        'primaryDetail',
        'compactStrip',
        'compactStack',
      ]);
      expect(repDefMap.metricCardComponent?.properties?.props?.properties?.variant?.enum).toEqual([
        'primaryDetail',
        'compactStack',
      ]);
      expect(
        dashDefMap.compositeCardComponent?.properties?.props?.properties?.variant?.enum,
      ).toEqual(['metricGrid']);
    });

    it('validates all report L1 examples against reportSchema and rejects dashboard examples', (): void => {
      const ajv = new Ajv({ allErrors: true, strict: false });
      const validateReport = ajv.compile(reportSchema);
      const reportDir = resolve(repoRoot, 'tools/authoring-governance/report/examples');
      for (const file of readdirSync(reportDir).sort()) {
        const doc: unknown = JSON.parse(readFileSync(join(reportDir, file), 'utf8'));
        expect(validateReport(doc), file).toBe(true);
      }
      const dashDoc: unknown = JSON.parse(
        readFileSync(
          resolve(
            repoRoot,
            'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
          ),
          'utf8',
        ),
      );
      expect(validateReport(dashDoc)).toBe(false);
    });

    it('validates all dashboard L1 examples against dashboardSchema and rejects report examples', (): void => {
      const ajv = new Ajv({ allErrors: true, strict: false });
      const validateDashboard = ajv.compile(dashboardSchema);
      const dashDir = resolve(repoRoot, 'tools/authoring-governance/dashboard/examples');
      for (const file of readdirSync(dashDir).sort()) {
        const doc: unknown = JSON.parse(readFileSync(join(dashDir, file), 'utf8'));
        expect(validateDashboard(doc), file).toBe(true);
      }
      const reportDoc: unknown = JSON.parse(
        readFileSync(
          resolve(
            repoRoot,
            'tools/authoring-governance/report/examples/golden-report-business-overview.json',
          ),
          'utf8',
        ),
      );
      expect(validateDashboard(reportDoc)).toBe(false);
    });
  });
});

describe('schema-type-parity', (): void => {
  type AllParityChecks = [
    _FilterRelativeTimeParity,
    _FilterNumberRangeValueParity,
    _FilterDimensionParity,
    _FilterTimeRangeParity,
    _FilterTimePointParity,
    _FilterBooleanParity,
    _FilterNumberRangeParity,
    _FilterSearchParity,
    _FilterUnionParity,
    _FilterNonTimeRangeSchemaAssignableToDomain,
    _DqeRequestBodyDomainToSchema,
    _InlineSourceParity,
    _InlineDataSourceParity,
    _EmbeddedInitialRowsParity,
    _QuerySourceParity,
    _QueryDataSourceParity,
    _DataSourceUnionParity,
  ];

  describe('schema/type-parity', (): void => {
    it('verifies all compile-time bidirectional parity assertions resolve to true', (): void => {
      const verified: AllParityChecks = [
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
      ];
      expect(verified.every(Boolean)).toBe(true);
    });

    it('accepts all six domain FilterDeclaration shapes through filterDeclarationZ', (): void => {
      const dimension: DimensionFilterDeclaration = {
        id: 'region',
        type: 'dimension',
        dimension: 'region_code',
        label: '区域',
        display: 'select',
        default: ['CN'],
      };
      const timeRange: TimeRangeFilterDeclaration = {
        id: 'period',
        type: 'timeRange',
        display: 'period',
        periodModes: ['year', 'quarter', 'month'],
        default: { mode: 'month', value: '2026-03' },
      };
      const timePoint: TimePointFilterDeclaration = {
        id: 'snapshot-month',
        type: 'timePoint',
        granularity: 'month',
        default: '2026-03',
      };
      const boolFilter: BooleanFilterDeclaration = {
        id: 'only-key',
        type: 'boolean',
        default: true,
      };
      const numberRange: NumberRangeFilterDeclaration = {
        id: 'amount',
        type: 'numberRange',
        default: { from: 100, to: 500 },
        constraints: { min: 0, bounds: 'inclusive' },
      };
      const search: SearchFilterDeclaration = {
        id: 'keyword',
        type: 'search',
        default: 'alpha',
      };

      for (const declaration of [
        dimension,
        timeRange,
        timePoint,
        boolFilter,
        numberRange,
        search,
      ]) {
        expect(filterDeclarationZ.safeParse(declaration).success).toBe(true);
      }
    });

    it('accepts inline and query DataSource shapes through dataSourceDocumentZ', (): void => {
      const inlineSource: InlineDataSource = {
        fields: {
          region: { role: 'dimension', type: 'string' },
          revenue: { role: 'measure', type: 'number' },
        },
        source: {
          type: 'inline',
          rows: [{ region: 'CN', revenue: 42 }],
        },
      };
      const querySource: QueryDataSource = {
        fields: {
          region: { role: 'dimension', type: 'string', queryField: 'region_code' },
          revenue: { role: 'measure', type: 'number', queryField: 'rev' },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          initial: {
            capturedAt: '2026-03-01T00:00:00Z',
            rows: [{ region_code: 'CN', rev: 42 }],
            totalCount: 1,
          },
          query: {
            language: 'dqe',
            body: { dsl_list: [{ metric_list: ['rev'] }] },
            filterBindings: {
              period: {
                target: 'time',
                periodPolicy: { kind: 'fixed', period: 'month' },
              },
            },
          },
        },
      };

      expect(dataSourceDocumentZ.safeParse(inlineSource).success).toBe(true);
      expect(dataSourceDocumentZ.safeParse(querySource).success).toBe(true);

      // timeModes cases forbid periodPolicy (preserved by timeModeFilterBindingsZ)
      const invalidTimeMode = {
        ...querySource,
        source: {
          ...querySource.source,
          query: {
            language: 'dqe',
            timeModes: {
              filterId: 'period',
              cases: {
                day: {
                  body: { dsl_list: [{ metric_list: ['rev'] }] },
                  filterBindings: {
                    period: {
                      target: 'time',
                      periodPolicy: { kind: 'fixed', period: 'day' },
                    },
                  },
                },
              },
            },
          },
        },
      };
      expect(dataSourceDocumentZ.safeParse(invalidTimeMode).success).toBe(false);
    });
  });
});

describe('authoring-schema', (): void => {
  const versionPolicy = __m_versionPolicy_2;
  type SchemaNode = Record<string, unknown>;

  const ajv = new Ajv({ allErrors: true, strict: false });
  const validateCompat = ajv.compile(internalPageSchema as SchemaNode);
  const validateAuthoring = ajv.compile(pageAuthoringSchema as SchemaNode);

  function walkSchema(node: unknown, visit: (obj: SchemaNode) => void): void {
    if (Array.isArray(node)) {
      for (const item of node as readonly unknown[]) {
        walkSchema(item, visit);
      }
      return;
    }
    if (typeof node !== 'object' || node === null) {
      return;
    }
    const record = node as SchemaNode;
    visit(record);
    for (const value of Object.values(record)) {
      walkSchema(value, visit);
    }
  }

  function collectDefinitionRefs(node: unknown, skipTopDefinitions = false): Set<string> {
    const refs = new Set<string>();
    function scan(value: unknown, isRoot: boolean): void {
      if (Array.isArray(value)) {
        for (const item of value as readonly unknown[]) {
          scan(item, false);
        }
        return;
      }
      if (typeof value !== 'object' || value === null) {
        return;
      }
      const record = value as SchemaNode;
      if (typeof record.$ref === 'string' && record.$ref.startsWith('#/definitions/')) {
        refs.add(record.$ref.slice('#/definitions/'.length));
      }
      for (const [key, child] of Object.entries(record)) {
        if (isRoot && skipTopDefinitions && key === 'definitions') {
          continue;
        }
        scan(child, false);
      }
    }
    scan(node, true);
    return refs;
  }

  function canonicalPage(base: unknown): Record<string, unknown> {
    const clone = structuredClone(base) as Record<string, unknown>;
    clone.schemaVersion = versionPolicy.current;
    delete clone.layoutForm;
    delete clone.dashboardToolbar;
    delete clone.iocHeader;
    return clone;
  }

  describe('pageAuthoringSchema 双视图 Schema 派生', (): void => {
    it('可被 Ajv 编译且拥有独立的 authoring $id 与单一当前版本 const', (): void => {
      expect(pageAuthoringSchema.$id).toBe(
        `https://metriccanvas/page/authoring/v${versionPolicy.current}`,
      );
      const props = pageAuthoringSchema.properties as Record<string, SchemaNode>;
      expect(props.schemaVersion).toEqual({
        type: 'string',
        const: versionPolicy.current,
        description: expect.stringContaining(versionPolicy.current),
      });
      expect(props.schemaVersion.enum).toBeUndefined();
      expect(props.layoutForm).toBeUndefined();
      expect(props.dashboardToolbar).toBeUndefined();
      expect(props.iocHeader).toBeUndefined();
    });

    it('保留由根可达的循环引用并剔除孤立的自引用', (): void => {
      const schema = {
        properties: { item: { $ref: '#/definitions/first' } },
        definitions: {
          second: { properties: { back: { $ref: '#/definitions/first' } } },
          orphan: { $ref: '#/definitions/orphan' },
          first: { properties: { next: { $ref: '#/definitions/second' } } },
        },
      };
      const { first, second } = schema.definitions;
      const version = pageVersionPolicy.current;
      expect(deriveAuthoringSchema(schema, version).definitions).toEqual({ first, second });
      expect(deriveProfileAuthoringSchema(schema, version, 'dashboard').definitions).toEqual({
        first,
        second,
      });
    });

    it('不包含任何 deprecated: true 节点，且无悬空 $ref 或孤立 definitions', (): void => {
      const deprecatedHits: SchemaNode[] = [];
      walkSchema(pageAuthoringSchema, (obj): void => {
        if (obj.deprecated === true) {
          deprecatedHits.push(obj);
        }
      });
      expect(deprecatedHits).toEqual([]);

      const definitions = (pageAuthoringSchema.definitions ?? {}) as Record<string, SchemaNode>;
      expect(definitions.dashboardToolbar).toBeUndefined();
      expect(definitions.aiSummaryRelatedDataDefinition).toBeUndefined();
      expect(definitions.aiSummaryRelatedField).toBeUndefined();

      // Every $ref must resolve to an existing definition.
      const allRefs = collectDefinitionRefs(pageAuthoringSchema, false);
      for (const name of allRefs) {
        expect(Object.hasOwn(definitions, name), `dangling $ref #/definitions/${name}`).toBe(true);
      }

      // Every definition must be transitively reachable from root.
      const reachable = collectDefinitionRefs(pageAuthoringSchema, true);
      let level = [...reachable];
      while (level.length > 0) {
        const next: string[] = [];
        for (const current of level) {
          for (const name of collectDefinitionRefs(definitions[current], false)) {
            if (!reachable.has(name)) {
              reachable.add(name);
              next.push(name);
            }
          }
        }
        level = next;
      }
      const orphans = Object.keys(definitions).filter((name): boolean => !reachable.has(name));
      expect(orphans).toEqual([]);
    });

    it('规范态页面通过 pageAuthoringSchema，历史版本号与废弃字段被拒绝', (): void => {
      const validReport = canonicalPage(inlineReport);
      expect(validateAuthoring(validReport), JSON.stringify(validateAuthoring.errors)).toBe(true);

      const validDashboard = canonicalPage(queryDashboard);
      expect(validateAuthoring(validDashboard), JSON.stringify(validateAuthoring.errors)).toBe(
        true,
      );

      // Rejects legacy schemaVersion
      const legacyVersion = { ...validReport, schemaVersion: '6.5' };
      expect(validateAuthoring(legacyVersion)).toBe(false);
      expect(validateCompat(legacyVersion)).toBe(true);

      // Rejects deprecated root fields: layoutForm, dashboardToolbar, root iocHeader
      for (const legacyField of [
        { layoutForm: 'dashboard' },
        { dashboardToolbar: 'hidden' },
        { iocHeader: { back: true } },
      ]) {
        const withLegacy = { ...validReport, ...legacyField };
        expect(validateAuthoring(withLegacy)).toBe(false);
        expect(validateCompat(withLegacy)).toBe(true);
      }

      // Rejects deprecated tabItem.component while accepting tabItem.components
      const legacyTab = canonicalPage(tabContentTable);
      expect(validateAuthoring(legacyTab)).toBe(false);
      expect(validateCompat(legacyTab)).toBe(true);

      const canonicalTab = structuredClone(legacyTab) as {
        sections: Array<{
          components: Array<{
            props: { tabs: Array<{ components?: unknown[]; component?: unknown }> };
          }>;
        }>;
      };
      for (const tab of canonicalTab.sections[0].components[0].props.tabs) {
        tab.components = [tab.component];
        delete tab.component;
      }
      expect(validateAuthoring(canonicalTab), JSON.stringify(validateAuthoring.errors)).toBe(true);

      // Rejects deprecated table pagination.numbered
      const withNumbered = canonicalPage(queryDashboard) as {
        sections: Array<{ components: Array<{ type: string; props: { pagination?: unknown } }> }>;
      };
      const table = requiredFixture(
        withNumbered.sections[0].components.find((c): boolean => c.type === 'table'),
        'table',
      );
      table.props.pagination = { mode: 'local', pageSize: 10, numbered: true };
      expect(validateAuthoring(withNumbered)).toBe(false);
      expect(validateCompat(withNumbered)).toBe(true);

      // Rejects deprecated aiSummary legacy props (mode, initial, relatedDataSource, relatedData)
      const aiSummaryBase = {
        ...validReport,
        sections: [
          {
            id: 'summary-sec',
            components: [
              {
                id: 'summary',
                type: 'aiSummary',
                layout: { span: 12 },
                props: { body: '摘要内容' },
              },
            ],
          },
        ],
      };
      expect(validateAuthoring(aiSummaryBase), JSON.stringify(validateAuthoring.errors)).toBe(true);
      for (const deprecatedProp of [
        { mode: 'provided' },
        { initial: { body: 'cached', inputKey: 'k1' } },
        { relatedDataSource: ['overview'] },
        {
          relatedData: {
            overview: {
              source: 'overview',
              description: 'legacy',
              fields: [{ field: 'gmv', term: 'GMV' }],
            },
          },
        },
      ]) {
        const mutated = structuredClone(aiSummaryBase) as {
          sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
        };
        Object.assign(mutated.sections[0].components[0].props, deprecatedProp);
        expect(validateAuthoring(mutated)).toBe(false);
        expect(validateCompat(mutated)).toBe(true);
      }
      // Rejects deprecated timeWindow kind: 'toDate' while keeping yearToDate
      const timeWindowDefs = (pageAuthoringSchema.definitions as Record<string, SchemaNode>)
        .timeWindow;
      const timeWindowBranches = (timeWindowDefs.oneOf as SchemaNode[]).map(
        (branch): unknown => (branch.properties as Record<string, SchemaNode>).kind.const,
      );
      expect(timeWindowBranches).toEqual(['period', 'lastN', 'yearToDate', 'monthToDate']);
    });

    it('pageSchema 兼容视图语义保持不变，继续接受历史页面夹具', (): void => {
      expect(validateCompat(structuredClone(legacyLayoutDashboard))).toBe(true);
      expect(validateCompat(structuredClone(tabContentTable))).toBe(true);
      expect(validateCompat(structuredClone(inlineReport))).toBe(true);
    });
  });
});

describe('complexity-hotspot-parity', (): void => {
  describe('complexity hotspot refactor preserves complete ordered diagnostics and inputs', (): void => {
    it('retains the order and paths of projected table and page errors', (): void => {
      const parsed = parsePage(hotspotCases().inline);
      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors));
      }
      const errors = rowExpansionErrors(parsed.page, (): TypedError[] => [
        {
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/0/props/columns/1',
          message: 'column',
        },
        { type: 'FILTER_BINDING_ERROR', path: '/filters/0', message: 'filter' },
      ]);
      const first = '/sections/0/components/0/props/rowExpansion';
      const second = '/sections/1/components/0/props/rowExpansion';
      expect(errors).toEqual([
        { type: 'SCHEMA_ERROR', path: `${first}/table/columns/1`, message: 'column' },
        { type: 'FILTER_BINDING_ERROR', path: `${first}/filters/0`, message: 'filter' },
        { type: 'SCHEMA_ERROR', path: `${second}/table/columns/1`, message: 'column' },
        { type: 'FILTER_BINDING_ERROR', path: `${second}/filters/0`, message: 'filter' },
      ]);
    });

    it.each(Object.entries(hotspotCases()))('%s', (name, page): void => {
      const original = structuredClone(page);
      const result = {
        expansion: rowExpansionErrors(page as Page, validatePageInput),
        policy: presentationPolicyErrors(page as Page),
      };
      expect(JSON.parse(JSON.stringify(result))).toEqual(
        hotspotErrors[name as keyof typeof hotspotErrors],
      );
      expect(page).toEqual(original);
    });
  });
});

describe('complexity-validation-parity', (): void => {
  const expected = __m_expected_2;
  // Freeze complete ordered diagnostics; unified period defaults own precision/source conflicts.
  function invalidDatePage(): RawPageFixture {
    const page: RawPageFixture<
      {
        sales: { source: { query: { body: { dsl_list: Array<{ filter: { time: unknown } }> } } } };
      },
      { components: Array<{ props: { filterIds: string[] } }> }
    > & { filters: Array<Record<string, unknown>> } = JSON.parse(JSON.stringify(dateFixture));
    page.layout = 'dashboard';
    page.sections[0].components[0].props.filterIds = [
      'missing',
      'missing',
      'period-filter',
      'period-filter',
    ];
    page.filters[0].visible = false;
    page.filters[0].display = 'period';
    page.filters[0].initialMode = 'year';
    page.dataSources.sales.source.query.body.dsl_list[0].filter.time = {
      period: 'day',
      start: '2026-01',
    };
    return page;
  }

  function invalidJoinPage(): RawPageFixture {
    const page: RawPageFixture<
      {
        'office-overview': {
          fields: Record<string, { nullable?: boolean }>;
          source: {
            members: { bidding: { key: { queryField: string } } };
            projection: Record<string, { field: string }>;
            ordering: { sortableFields: string[]; default: unknown[] };
          };
        };
      },
      { components: unknown[] }
    > = JSON.parse(JSON.stringify(joinFixture));
    const joined = page.dataSources['office-overview'];
    joined.fields['rep-office-code'].nullable = true;
    joined.source.members.bidding.key.queryField = '';
    joined.source.projection['bidding-amount'].field = 'missing';
    joined.fields['support-rate'].nullable = false;
    joined.source.ordering.sortableFields = ['rank', 'rank', 'missing'];
    joined.source.ordering.default = [
      { field: 'rank', direction: 'asc' },
      { field: 'rank', direction: 'desc' },
    ];
    page.sections[0].components.push(structuredClone(page.sections[0].components[1]));
    return page;
  }

  describe('validation refactor preserves diagnostic order and inputs', (): void => {
    it.each([
      ['date', invalidDatePage, reportDateFilterErrors],
      ['join', invalidJoinPage, pagedJoinErrors],
    ] as const)(
      'preserves the complete error list for simultaneous %s violations',
      (kind, createPage, validate): void => {
        const page = createPage();
        const original = structuredClone(page);
        // 直接向内部校验器传入故意破坏的原始输入，以核对完整诊断顺序。
        expect(validate(page as Page)).toEqual(expected[kind]);
        expect(page).toEqual(original);
      },
    );
  });
});
