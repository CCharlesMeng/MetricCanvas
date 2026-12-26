import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { escapePointer, unescapePointer } from '../src/json-pointer';
import filterBindingPage from '../fixtures/contract-valid/filter-binding-when.json';
import groupedFieldsPage from '../fixtures/contract-valid/grouped-fields-page.json';
import groupedParamsPage from '../fixtures/contract-valid/grouped-params-page.json';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import reportSummary from '../fixtures/contract-valid/report-ai-summary.json';
import childTablePage from '../fixtures/contract-valid/table-child-keyless.json';
import { parsePage } from '../src/validate';
import { runValidateCli, type ValidateJsonOutput } from '../src/validate-cli';
import { validate } from '../src';
import { localizeEngineErrorMessage } from '../src/internal';
import { ERROR_TYPES } from '../src/errors';
import {
  lintPageTables,
  type TableLintFinding,
  type TableLintReport,
} from '../src/lint/table-linter';
import { CHINA_MAP_REGIONS, WORLD_MAP_REGIONS } from '../src/lint/map-region-names';
import {
  enrichSemanticDiagnostic,
  enrichSemanticDiagnostics,
  SEMANTIC_DIAGNOSTIC_CODES,
} from '../src/validate/semantic-diagnostic-enrichment';
import { chartOptionErrors, chartOptionErrorsFor } from '../src/components/chart-option';
import { versionPolicy } from '../src/version';

interface WithComponents<T> {
  sections: Array<{ components: T[] }>;
}
interface MetricFixture {
  props: { rows: Array<{ valueField: unknown }> };
}
type ContainerFixture<T> = WithComponents<{ props: T; data?: { main: string } }>;

describe('structured-diagnostics', (): void => {
  function cloneDoc<T>(doc: T): T {
    return structuredClone(doc);
  }

  function assertNoUnionNoise(errors: Array<{ code?: string; message: string }>): void {
    expect(errors.some((error): boolean => error.code === 'UNION_MISMATCH')).toBe(false);
    expect(errors.some((error): boolean => /oneOf|anyOf/.test(error.message))).toBe(false);
  }

  describe('机器可读结构化诊断字段 (TypedError)', (): void => {
    it.each(['__proto__', 'constructor', 'toString'])(
      'reports inherited names as unknown fields without losing diagnostics: %s',
      (key): void => {
        const document = { ...cloneDoc(queryDashboard), [key]: 1 };
        expect(parsePage(document).errors).toMatchObject([
          { code: 'UNKNOWN_FIELD', path: `/${key}` },
        ]);
      },
    );

    it.each(['__proto__', 'constructor', 'toString'])(
      'reports inherited names as unsupported condition operators: %s',
      (op): void => {
        const document = cloneDoc(queryDashboard);
        Object.assign(document.sections[0].components[0], {
          visibleWhen: { filter: 'x', op, value: 'x' },
        });
        expect(parsePage(document).errors).toMatchObject([
          { code: 'INVALID_DISCRIMINATOR', path: '/sections/0/components/0/visibleWhen/op' },
        ]);
      },
    );

    it('覆盖 required / additionalProperties / enum / type / minItems / minimum / pattern 诊断字段', (): void => {
      const missingDoc = cloneDoc(inlineReport) as Record<string, unknown>;
      delete missingDoc.id;
      expect(parsePage(missingDoc).errors).toEqual([
        {
          type: 'SCHEMA_ERROR',
          path: '/id',
          message: '缺少必填字段 id',
          code: 'MISSING_REQUIRED_FIELD',
          expected: 'string matching /^[a-z0-9][a-z0-9-]*$/',
          hint: '请补充必填字段 "id"，期望 string matching /^[a-z0-9][a-z0-9-]*$/',
        },
      ]);

      const extraDoc = { ...cloneDoc(inlineReport), unknownRootKey: 1 };
      const [extraError] = parsePage(extraDoc).errors;
      expect(extraError).toEqual({
        type: 'SCHEMA_ERROR',
        path: '/unknownRootKey',
        message: '存在未定义字段 unknownRootKey(拼写错误?)',
        code: 'UNKNOWN_FIELD',
        expected: 'only schema-defined properties',
        allowedValues: expect.arrayContaining([
          'dataSources',
          'filters',
          'id',
          'layout',
          'schemaVersion',
          'sections',
        ]),
        hint: expect.stringContaining('当前对象允许的字段：'),
      });
      expect(extraError?.hint).toContain('unknownRootKey');
      expect(extraError?.hint).toContain('schemaVersion');

      const badEnumDoc = { ...cloneDoc(inlineReport), layout: 'kiosk' };
      expect(parsePage(badEnumDoc).errors).toEqual([
        {
          type: 'SCHEMA_ERROR',
          path: '/layout',
          message: '取值不在允许范围:["report","dashboard"]',
          code: 'INVALID_ENUM',
          expected: 'report | dashboard',
          allowedValues: ['report', 'dashboard'],
          hint: '请将取值改为允许枚举值之一：report, dashboard',
        },
      ]);

      const badPatternDoc = { ...cloneDoc(inlineReport), id: 'Bad ID!' };
      expect(parsePage(badPatternDoc).errors).toEqual([
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/id',
          code: 'PATTERN_MISMATCH',
          expected: expect.stringContaining('string matching /'),
          hint: expect.stringContaining('正则要求'),
        }),
      ]);

      const emptySectionsDoc = { ...cloneDoc(inlineReport), sections: [] };
      expect(parsePage(emptySectionsDoc).errors).toEqual([
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections',
          code: 'INVALID_ARRAY_LENGTH',
          expected: 'array with at least 1 item(s)',
          hint: '数组至少需要 1 项',
        }),
      ]);

      const badSpanDoc = cloneDoc(inlineReport);
      badSpanDoc.sections[0].components[1].layout.span = 99;
      expect(parsePage(badSpanDoc).errors).toEqual([
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/1/layout/span',
          code: 'OUT_OF_RANGE',
          expected: 'number <= 12',
          hint: '数值必须满足 <= 12',
        }),
      ]);

      const badTypeDoc = cloneDoc(inlineReport) as WithComponents<{ layout: { span: unknown } }>;
      badTypeDoc.sections[0].components[1].layout.span = 'twelve';
      expect(parsePage(badTypeDoc).errors).toEqual([
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/1/layout/span',
          code: 'TYPE_MISMATCH',
          expected: 'integer',
          hint: '请将该字段值修正为 integer 类型',
        }),
      ]);
    });

    it('序列化 JSON 不包含 undefined 可选键', (): void => {
      const typeDoc = cloneDoc(inlineReport);
      (typeDoc.sections[0].components[1].layout as { span: unknown }).span = 'twelve';
      const [typeError] = parsePage(typeDoc).errors;
      expect(Object.keys(typeError)).not.toContain('allowedValues');
      expect(Object.keys(typeError)).not.toContain('fixOptions');
      expect(Object.keys(typeError)).not.toContain('relatedPaths');
      expect(JSON.parse(JSON.stringify(typeError))).toEqual(typeError);

      const unknownDoc = { ...cloneDoc(inlineReport), unknownRootKey: 1 };
      const [unknownError] = parsePage(unknownDoc).errors;
      expect(Object.keys(unknownError)).not.toContain('fixOptions');
      expect(Object.keys(unknownError)).not.toContain('relatedPaths');
      expect(JSON.parse(JSON.stringify(unknownError))).toEqual(unknownError);
    });
  });

  describe('判别联合与形状联合收敛 (component / filterDeclaration / pageParam / fieldBinding)', (): void => {
    it('component 未知判别值输出单条 INVALID_DISCRIMINATOR 且无 sibling 噪声', (): void => {
      const doc = cloneDoc(inlineReport);
      doc.sections[0].components[1].type = 'metricCardTypo';
      const before = JSON.stringify(doc);

      const errors = parsePage(doc).errors;
      expect(errors).toHaveLength(1);
      expect(errors[0]).toEqual(
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/1/type',
          code: 'INVALID_DISCRIMINATOR',
          allowedValues: expect.arrayContaining([
            'metricCard',
            'barChart',
            'table',
            'tabContainer',
          ]),
          hint: expect.stringContaining('metricCard'),
        }),
      );
      assertNoUnionNoise(errors);
      expect(JSON.stringify(doc)).toBe(before);
    });

    it('component 已知类型内字段拼写错误或缺失必填项仅报该分支错误（含 detailViews）', (): void => {
      const doc = cloneDoc(inlineReport) as WithComponents<{ props: Record<string, unknown> }>;
      doc.sections[0].components[1].props.unknownMetricProp = true;
      const errors = parsePage(doc).errors;
      expect(errors).toEqual([
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/1/props/unknownMetricProp',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(errors);

      const detailDoc = cloneDoc(inlineReport) as typeof inlineReport & { detailViews?: unknown[] };
      detailDoc.detailViews = [
        {
          id: 'detail-view',
          mode: 'snapshot',
          components: [
            {
              id: 'detail-metric',
              type: 'metricCard',
              layout: { span: 12 },
              data: { main: 'overview' },
              props: {},
            },
          ],
        },
      ];
      const detailErrors = parsePage(detailDoc).errors;
      expect(detailErrors).toEqual([
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/detailViews/0/components/0/props/rows',
          code: 'MISSING_REQUIRED_FIELD',
        }),
      ]);
      assertNoUnionNoise(detailErrors);
    });

    it('filterDeclaration 未知类型与已知类型内字段错误均无 sibling 噪声', (): void => {
      const unknownFilterDoc = cloneDoc(queryDashboard);
      unknownFilterDoc.filters[0].type = 'dropdown';
      const unknownErrors = parsePage(unknownFilterDoc).errors;
      expect(unknownErrors).toHaveLength(1);
      expect(unknownErrors[0]).toEqual(
        expect.objectContaining({
          path: '/filters/0/type',
          code: 'INVALID_DISCRIMINATOR',
          allowedValues: [
            'dimension',
            'timeRange',
            'timePoint',
            'boolean',
            'numberRange',
            'search',
          ],
        }),
      );
      assertNoUnionNoise(unknownErrors);

      const badPropDoc = cloneDoc(queryDashboard) as { filters: Record<string, unknown>[] };
      badPropDoc.filters[0].typoOption = true;
      const badPropErrors = parsePage(badPropDoc).errors;
      expect(badPropErrors).toEqual([
        expect.objectContaining({
          path: '/filters/0/typoOption',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(badPropErrors);
    });

    it('pageParam 旧数组形态按容器形状与 type 收敛', (): void => {
      const unknownParamDoc = {
        ...cloneDoc(inlineReport),
        params: [{ id: 'p1', type: 'dateRange' }],
      };
      const unknownErrors = parsePage(unknownParamDoc).errors;
      expect(unknownErrors).toHaveLength(1);
      expect(unknownErrors[0]).toEqual(
        expect.objectContaining({
          path: '/params/0/type',
          code: 'INVALID_DISCRIMINATOR',
          allowedValues: ['string', 'number', 'boolean', 'dimension', 'time', 'timeRange'],
        }),
      );
      assertNoUnionNoise(unknownErrors);

      const missingGranularityDoc = {
        ...cloneDoc(inlineReport),
        params: [{ id: 'report-month', type: 'time' }],
      };
      const missingErrors = parsePage(missingGranularityDoc).errors;
      expect(missingErrors).toEqual([
        expect.objectContaining({
          path: '/params/0/granularity',
          code: 'MISSING_REQUIRED_FIELD',
        }),
      ]);
      assertNoUnionNoise(missingErrors);

      const emptyParamsDoc = { ...cloneDoc(inlineReport), params: [] };
      const emptyErrors = parsePage(emptyParamsDoc).errors;
      expect(emptyErrors).toEqual([
        expect.objectContaining({
          path: '/params',
          code: 'INVALID_ARRAY_LENGTH',
        }),
      ]);
      assertNoUnionNoise(emptyErrors);
    });

    it('pageParam 分组形态（query.dimensions / query.times / display）错误无 params anyOf 噪声', (): void => {
      const dimTypoDoc = cloneDoc(groupedParamsPage) as {
        params: { query: { dimensions: Record<string, unknown>[] } };
      };
      dimTypoDoc.params.query.dimensions[0].dimName = '区域';
      const dimErrors = parsePage(dimTypoDoc).errors;
      expect(dimErrors).toEqual([
        expect.objectContaining({
          path: '/params/query/dimensions/0/dimName',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(dimErrors);

      const timeMissingDoc = cloneDoc(groupedParamsPage) as {
        params: { query: { times: Array<{ granularity?: string }> } };
      };
      delete timeMissingDoc.params.query.times[0].granularity;
      const timeErrors = parsePage(timeMissingDoc).errors;
      expect(timeErrors).toEqual([
        expect.objectContaining({
          path: '/params/query/times/0/granularity',
          code: 'MISSING_REQUIRED_FIELD',
        }),
      ]);
      assertNoUnionNoise(timeErrors);

      const displayBadTypeDoc = cloneDoc(groupedParamsPage) as {
        params: { display?: Array<{ id: string; type: string }> };
      };
      displayBadTypeDoc.params.display = [{ id: 'note', type: 'date' }];
      const displayErrors = parsePage(displayBadTypeDoc).errors;
      expect(displayErrors).toEqual([
        expect.objectContaining({
          path: '/params/display/0/type',
          code: 'INVALID_ENUM',
          allowedValues: ['string', 'number', 'boolean'],
        }),
      ]);
      assertNoUnionNoise(displayErrors);
    });

    it('fieldBinding 按运行时形态收敛（string / static object / byFilter / 非法类型）', (): void => {
      const badStringDoc = cloneDoc(inlineReport) as WithComponents<MetricFixture>;
      badStringDoc.sections[0].components[1].props.rows[0].valueField = '123bad';
      const stringErrors = parsePage(badStringDoc).errors;
      expect(stringErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField',
          code: 'PATTERN_MISMATCH',
        }),
      ]);
      assertNoUnionNoise(stringErrors);

      const badStaticDoc = cloneDoc(inlineReport) as WithComponents<MetricFixture>;
      badStaticDoc.sections[0].components[1].props.rows[0].valueField = {
        field: 'gmv',
        badBindingProp: true,
      };
      const staticErrors = parsePage(badStaticDoc).errors;
      expect(staticErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField/badBindingProp',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(staticErrors);

      const badFormatDoc = cloneDoc(inlineReport) as WithComponents<MetricFixture>;
      badFormatDoc.sections[0].components[1].props.rows[0].valueField = {
        field: 'gmv',
        format: 'number-99',
      };
      const formatErrors = parsePage(badFormatDoc).errors;
      expect(formatErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField/format',
          code: 'INVALID_ENUM',
        }),
      ]);
      assertNoUnionNoise(formatErrors);

      const badByFilterDoc = cloneDoc(inlineReport) as WithComponents<MetricFixture>;
      badByFilterDoc.sections[0].components[1].props.rows[0].valueField = {
        byFilter: {
          filterId: 'INVALID!',
          cases: {
            a: { field: 'gmv', typoKey: 1 },
          },
        },
      };
      const byFilterErrors = parsePage(badByFilterDoc).errors;
      expect(byFilterErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField/byFilter/filterId',
          code: 'PATTERN_MISMATCH',
        }),
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField/byFilter/cases/a/typoKey',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(byFilterErrors);

      const badTypeDoc = cloneDoc(inlineReport) as WithComponents<MetricFixture>;
      badTypeDoc.sections[0].components[1].props.rows[0].valueField = 123;
      const typeErrors = parsePage(badTypeDoc).errors;
      expect(typeErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField',
          code: 'TYPE_MISMATCH',
          expected: 'string | object',
        }),
      ]);
      assertNoUnionNoise(typeErrors);
    });
  });

  describe('嵌套容器子组件收敛与既有引导错误保持', (): void => {
    it('tabContainer（components[] 与旧 component）子组件错误无 tabItem/tabContent 噪声且保留引导错误', (): void => {
      const multiDoc = cloneDoc(inlineReport) as WithComponents<Record<string, unknown>>;
      multiDoc.sections[0].components[1] = {
        id: 'tabs-main',
        type: 'tabContainer',
        layout: { span: 12 },
        props: {
          tabs: [
            {
              id: 'tab-1',
              label: '概览',
              components: [
                {
                  id: 'nested-metric',
                  type: 'metricCard',
                  layout: { span: 12 },
                  data: { main: 'overview' },
                  props: { rows: [{ label: 'GMV', valueField: 'gmv' }], unknownTabChildProp: 1 },
                },
              ],
            },
          ],
        },
      };
      const multiErrors = parsePage(multiDoc).errors;
      expect(multiErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/tabs/0/components/0/props/unknownTabChildProp',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(multiErrors);

      const legacySingleDoc = cloneDoc(inlineReport) as WithComponents<Record<string, unknown>>;
      legacySingleDoc.sections[0].components[1] = {
        id: 'tabs-legacy',
        type: 'tabContainer',
        layout: { span: 12 },
        props: {
          tabs: [
            {
              id: 'tab-1',
              label: '概览',
              component: {
                id: 'nested-metric',
                type: 'bogusWidget',
                layout: { span: 12 },
                props: {},
              },
            },
          ],
        },
      };
      const legacyErrors = parsePage(legacySingleDoc).errors;
      expect(legacyErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/tabs/0/component/type',
          code: 'INVALID_DISCRIMINATOR',
          allowedValues: expect.arrayContaining(['metricCard', 'compositeCard']),
        }),
      ]);
      assertNoUnionNoise(legacyErrors);

      const guidedTabDoc = cloneDoc(multiDoc) as ContainerFixture<{
        tabs: Array<{ components: unknown[] }>;
      }>;
      guidedTabDoc.sections[0].components[1].props.tabs[0].components[0] = {
        id: 'bad-header',
        type: 'reportHeader',
        layout: { span: 12 },
        props: { title: '非法页头' },
      };
      expect(parsePage(guidedTabDoc).errors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/tabs/0/components/0',
          message: expect.stringContaining('Tab 内容不得包含 reportHeader'),
        }),
      ]);
    });

    it('compositeCard 子组件错误无 compositeCardChild 噪声且保留白名单/纯容器引导错误', (): void => {
      const validTypeBadProp = cloneDoc(inlineReport) as WithComponents<Record<string, unknown>>;
      validTypeBadProp.sections[0].components[1] = {
        id: 'card-group',
        type: 'compositeCard',
        layout: { span: 12 },
        props: {
          components: [
            {
              id: 'inner-metric',
              type: 'metricCard',
              layout: { span: 12 },
              data: { main: 'overview' },
              props: { rows: [{ label: 'GMV', valueField: 'gmv' }], extraChildProp: true },
            },
          ],
        },
      };
      const childErrors = parsePage(validTypeBadProp).errors;
      expect(childErrors).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/1/props/components/0/props/extraChildProp',
          code: 'UNKNOWN_FIELD',
        }),
      ]);
      assertNoUnionNoise(childErrors);

      const disallowedChild = cloneDoc(validTypeBadProp) as ContainerFixture<{
        components: unknown[];
      }>;
      disallowedChild.sections[0].components[1].data = { main: 'overview' };
      disallowedChild.sections[0].components[1].props.components[0] = {
        id: 'inner-table',
        type: 'table',
        layout: { span: 12 },
        data: { main: 'overview' },
        props: { columns: [] },
      };
      const guidedErrors = parsePage(disallowedChild).errors;
      expect(guidedErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/1/data',
            message: expect.stringContaining('组合卡是纯容器'),
          }),
          expect.objectContaining({
            path: '/sections/0/components/1/props/components/0',
            message: expect.stringContaining('组合卡子组件不在白名单内:table'),
          }),
        ]),
      );
    });
  });

  describe('validate-cli --json 透传结构化诊断字段', (): void => {
    it('在 JSON 输出中保留 code / expected / allowedValues / hint 且省略未定义键', (): void => {
      const dir = mkdtempSync(join(tmpdir(), 'structured-diag-cli-'));
      try {
        const badDoc = { ...cloneDoc(inlineReport), layout: 'kiosk' };
        writeFileSync(join(dir, 'bad.json'), JSON.stringify(badDoc), 'utf8');
        const out: string[] = [];
        const err: string[] = [];
        const code = runValidateCli(['--json', 'bad.json'], {
          cwd: dir,
          stdout: (line): number => out.push(line),
          stderr: (line): number => err.push(line),
        });
        expect(code).toBe(1);
        expect(err).toEqual([]);
        const payload = JSON.parse(out.join('\n')) as ValidateJsonOutput;
        expect(payload.results[0]?.errors).toEqual([
          {
            type: 'SCHEMA_ERROR',
            path: '/layout',
            message: '取值不在允许范围:["report","dashboard"]',
            code: 'INVALID_ENUM',
            expected: 'report | dashboard',
            allowedValues: ['report', 'dashboard'],
            hint: '请将取值改为允许枚举值之一：report, dashboard',
          },
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});

describe('error-types', (): void => {
  it.each(['constructor', '__proto__', 'toString', ' constructor '])(
    'returns the original error message for an inherited key %s',
    (message): void => {
      expect(localizeEngineErrorMessage(message, 'en-US')).toBe(message);
    },
  );

  describe('ERROR_TYPES 闭集与字段契约错误分类', (): void => {
    it('ERROR_TYPES 闭集完整且与跨语言契约快照一致', (): void => {
      const contractPath = resolve(
        import.meta.dirname,
        '../../../contracts/metriccanvas/page/error-types.json',
      );
      const contract = JSON.parse(readFileSync(contractPath, 'utf-8')) as {
        types: string[];
      };
      expect([...ERROR_TYPES]).toEqual([
        'SCHEMA_ERROR',
        'CHART_OPTION_ERROR',
        'FIELD_CONTRACT_ERROR',
        'QUERY_MAPPING_ERROR',
        'FILTER_BINDING_ERROR',
        'DQE_PROTOCOL_ERROR',
        'DQE_EXECUTION_ERROR',
        'DATA_CONTEXT_ERROR',
      ]);
      expect(contract.types).toEqual([...ERROR_TYPES]);
    });

    it('inline 数据行违背结果字段契约时发射 FIELD_CONTRACT_ERROR', (): void => {
      const document = structuredClone(inlineReport) as {
        dataSources: { overview: { source: { rows: unknown[] } } };
      };
      document.dataSources.overview.source.rows = [
        { gmv: 'not-number', unexpected: 1 },
        {},
        { gmv: null },
      ];

      const errors = validate(document);
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'FIELD_CONTRACT_ERROR',
            path: '/dataSources/overview/source/rows/0/unexpected',
          }),
          expect.objectContaining({
            type: 'FIELD_CONTRACT_ERROR',
            path: '/dataSources/overview/source/rows/0/gmv',
          }),
          expect.objectContaining({
            type: 'FIELD_CONTRACT_ERROR',
            path: '/dataSources/overview/source/rows/1/gmv',
          }),
          expect.objectContaining({
            type: 'FIELD_CONTRACT_ERROR',
            path: '/dataSources/overview/source/rows/2/gmv',
          }),
        ]),
      );
    });

    it('query 内嵌初始行缺少映射字段时发射 FIELD_CONTRACT_ERROR', (): void => {
      const document = structuredClone(queryDashboard) as {
        dataSources: { sales: { source: { initial?: unknown } } };
      };
      document.dataSources.sales.source.initial = {
        capturedAt: '2026-08-05T00:00:00+08:00',
        rows: [{ gmv: 100 }],
        totalCount: 1,
      };

      const errors = validate(document);
      expect(errors).toContainEqual(
        expect.objectContaining({
          type: 'FIELD_CONTRACT_ERROR',
          path: '/dataSources/sales/source/initial/rows/0/region',
        }),
      );
    });

    it('静态结构、图表配置、查询映射与筛选绑定分别发射对应错误类型', (): void => {
      // SCHEMA_ERROR
      expect(validate({ ...structuredClone(inlineReport), id: 'Invalid ID!' })).toContainEqual(
        expect.objectContaining({ type: 'SCHEMA_ERROR', path: '/id' }),
      );

      // QUERY_MAPPING_ERROR
      const badMapping = structuredClone(queryDashboard);
      badMapping.dataSources.sales.fields.region.queryField = 'nonexistent_output';
      expect(validate(badMapping)).toContainEqual(
        expect.objectContaining({
          type: 'QUERY_MAPPING_ERROR',
          path: '/dataSources/sales/fields/region/queryField',
        }),
      );

      // FILTER_BINDING_ERROR
      const badFilter = structuredClone(queryDashboard) as {
        dataSources: { sales: { source: { query: { filterBindings: Record<string, unknown> } } } };
      };
      badFilter.dataSources.sales.source.query.filterBindings = {
        'unknown-filter': { target: 'dimension', queryField: 'region' },
      };
      expect(validate(badFilter)).toContainEqual(
        expect.objectContaining({
          type: 'FILTER_BINDING_ERROR',
          path: '/dataSources/sales/source/query/filterBindings/unknown-filter',
        }),
      );

      // CHART_OPTION_ERROR
      const badChart = structuredClone(inlineReport) as WithComponents<Record<string, unknown>> & {
        schemaVersion: string;
      };
      badChart.schemaVersion = '6.32';
      badChart.sections[0].components.push({
        id: 'trend',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'overview' },
        props: {
          xField: 'gmv',
          series: [{ field: 'gmv', label: 'GMV' }],
          echartsOption: { series: [{ data: [1, 2, 3] }] },
        },
      });
      expect(validate(badChart)).toContainEqual(
        expect.objectContaining({
          type: 'CHART_OPTION_ERROR',
          path: '/sections/0/components/2/props/echartsOption/series/0/data',
        }),
      );
    });
  });
});

describe('data-source-diagnostics', (): void => {
  function multipleQueries(): typeof queryDashboard {
    const document = structuredClone(queryDashboard);
    const queries = document.dataSources.sales.source.query.body.dsl_list;
    queries.push(
      ...structuredClone(queries),
      ...structuredClone(queries),
      ...structuredClone(queries),
    );
    return document;
  }

  describe('页面数据源结构诊断', (): void => {
    it('只报告已声明 query 分支的真实错误，不混入其他数据源的字段要求', (): void => {
      const document = multipleQueries();
      const before = JSON.stringify(document);
      expect(parsePage(document).errors).toEqual([
        {
          type: 'SCHEMA_ERROR',
          path: '/dataSources/sales/source/query/body/dsl_list',
          message:
            '每个查询定义必须且只能包含 1 条查询，当前为 4 条。请将多条查询拆为独立页面数据源，再按需关联展示。',
          code: 'INVALID_ARRAY_LENGTH',
          expected: 'array with exactly 1 item',
          hint: '请将多条查询拆为独立页面数据源，保证每个 dsl_list 仅包含 1 条查询',
        },
      ]);
      expect(JSON.stringify(document)).toBe(before);
    });

    it('保留独立数据源中的其他真实错误', (): void => {
      const document = multipleQueries();
      const other = structuredClone(document.dataSources.sales);
      other.source.query.body.dsl_list = [];
      const input = { ...document, dataSources: { ...document.dataSources, other } };
      expect(parsePage(input).errors.map((error): string => error.path)).toEqual([
        '/dataSources/sales/source/query/body/dsl_list',
        '/dataSources/other/source/query/body/dsl_list',
      ]);
    });

    it('未知类型定位到 source.type，允许值由产品 Schema 提供', (): void => {
      const document = structuredClone(queryDashboard);
      const source = { ...document.dataSources.sales.source, type: 'qurey' };
      const input = {
        ...document,
        dataSources: { sales: { ...document.dataSources.sales, source } },
      };
      expect(parsePage(input).errors).toEqual([
        expect.objectContaining({
          path: '/dataSources/sales/source/type',
          message: expect.stringContaining('query'),
        }),
      ]);
    });

    it('合法查询仍通过原有完整校验', (): void => {
      expect(parsePage(queryDashboard).ok).toBe(true);
    });

    it('数据源以外的结构错误保留原位置，不为合法数据源制造诊断', (): void => {
      const input = { ...structuredClone(queryDashboard), unexpected: true };
      const before = JSON.stringify(input);
      expect(parsePage(input).errors).toEqual([expect.objectContaining({ path: '/unexpected' })]);
      expect(JSON.stringify(input)).toBe(before);
    });

    it('不隐藏同一查询中的独立字段错误', (): void => {
      const document = multipleQueries();
      const input = {
        ...document,
        dataSources: {
          sales: {
            ...document.dataSources.sales,
            unexpected: true,
          },
        },
      };
      expect(parsePage(input).errors.map((error): string => error.path)).toEqual([
        '/dataSources/sales/unexpected',
        '/dataSources/sales/source/query/body/dsl_list',
      ]);
    });

    it('未声明 source.type 时保留原始结构失败，不猜测数据源类型', (): void => {
      const document = structuredClone(queryDashboard);
      const input = {
        ...document,
        dataSources: {
          sales: {
            ...document.dataSources.sales,
            source: { query: document.dataSources.sales.source.query },
          },
        },
      };
      expect(parsePage(input).ok).toBe(false);
      expect(parsePage(input).errors).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/sales/source/type',
        }),
      );
    });
  });
});

describe('page lint behavior freeze', (): void => {
  it('returns ok:true with empty findings for non-object inputs and keeps ok:true when only runtimePreconditions exist', (): void => {
    expect(lintPageTables(null)).toEqual({ ok: true, warnings: [], runtimePreconditions: [] });
    expect(lintPageTables('invalid')).toEqual({ ok: true, warnings: [], runtimePreconditions: [] });

    const preconditionsOnlyDoc = {
      layout: 'dashboard',
      dataSources: {
        base: {
          fields: {
            id: { type: 'string', role: 'dimension', queryField: 'id' },
            name: { type: 'string', role: 'dimension', queryField: 'name' },
          },
          source: { type: 'query', query: { language: 'dqe', body: {} } },
        },
        joined: {
          fields: {
            id: { type: 'string', role: 'dimension' },
            name: { type: 'string', role: 'dimension' },
          },
          source: {
            type: 'pagedJoin',
            rowKey: 'id',
            records: { baseMember: 'base' },
            members: { base: { source: 'base', canSelectPage: true } },
            projection: {
              id: { member: 'base', field: 'id' },
              name: { member: 'base', field: 'name' },
            },
          },
        },
      },
      sections: [
        {
          id: 's0',
          components: [
            {
              id: 't1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'joined' },
              props: {
                columns: [{ field: 'id' }, { field: 'name' }],
                toolbar: { search: { fields: ['id', 'name'] } },
              },
            },
          ],
        },
      ],
    };

    const report = lintPageTables(preconditionsOnlyDoc);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(
      report.runtimePreconditions.map((item): { code: string; path: string } => ({ code: item.code, path: item.path })),
    ).toEqual([
      {
        code: 'GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED',
        path: '/sections/0/components/0/props/toolbar/search/fields',
      },
      {
        code: 'RECORD_JOIN_UNIQUE_KEY_VERIFICATION_REQUIRED',
        path: '/dataSources/joined/source/rowKey',
      },
      {
        code: 'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED',
        path: '/sections/0/components/0/props/pagination',
      },
    ]);
  });

  const compositeLintDataSources = (): Record<string, unknown> => ({
    q1: {
      fields: {
        month: { type: 'date', role: 'dimension', queryField: 'month' },
        val: { type: 'number', role: 'measure', queryField: 'val' },
        computed: { type: 'number', role: 'measure' },
      },
      rowFilter: [{ field: 'month', in: 'regin-dept' }],
      source: {
        type: 'query',
        query: {
          language: 'dqe',
          body: {},
          filterBindings: {
            region: { target: 'dimension', queryField: 'region_name' },
          },
        },
        initial: {
          capturedAt: '2026-04-30T00:00:00Z',
          rows: [
            { month: '2026-03', val: 10 },
            { month: '2026-03', val: 20 },
          ],
        },
      },
    },
    q2: {
      fields: {
        cat: { type: 'string', role: 'dimension', queryField: 'cat' },
        val: { type: 'number', role: 'measure', queryField: 'val' },
      },
      source: {
        type: 'query',
        query: { language: 'dqe', body: {} },
      },
    },
  });

  const compositeLintSections = (): Array<Record<string, unknown>> => [
    {
      id: 's0',
      container: 'plain',
      components: [
        {
          id: 'pie1',
          type: 'pieChart',
          layout: { span: 6 },
          visibleWhen: { filter: 'ghost-vis' },
          data: { main: 'q2' },
          props: {
            categoryField: 'cat',
            valueField: 'val',
            legend: { type: 'table', columns: [{ field: 'missing-col' }] },
          },
        },
        {
          id: 'hdr',
          type: 'iocHeader',
          layout: { span: 12 },
          props: {
            filterIds: ['biz', 'cloud', 'period', 'key-rep-only', 'undeclared-hdr'],
            filterRows: [
              { filterIds: ['biz', 'cloud', 'period', 'key-rep-only', 'undeclared-hdr'] },
            ],
          },
        },
        {
          id: 'fg',
          type: 'filterGroup',
          layout: { span: 6 },
          props: { filterId: 'undeclared-fg' },
        },
        {
          id: 'tbl',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'q1' },
          props: {
            pagination: { mode: 'query' },
            defaultSort: [{ field: 'month', order: 'regin-dept' }],
            toolbar: { search: { fields: ['computed'] } },
            columns: [{ field: 'month' }, { field: 'val' }],
          },
        },
      ],
    },
  ];

  const expectedCompositeLintWarnings = [
    {
      code: 'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION',
      path: '/sections/0/components/3/props/defaultSort',
    },
    {
      code: 'TABLE_SEARCH_FIELD_MISSING_QUERY_FIELD',
      path: '/sections/0/components/3/props/toolbar/search/fields',
    },
    {
      code: 'INITIAL_ROW_SCALAR_TYPE_MISMATCH',
      path: '/dataSources/q1/source/initial/rows',
    },
    {
      code: 'DATASOURCE_ROW_FILTER_TYPO_SET_ID',
      path: '/dataSources/q1/rowFilter/0/in',
    },
    {
      code: 'HIERARCHY_FILTER_MISSING_LEVEL_BINDING',
      path: '/dataSources/q1/source/query/filterBindings/region',
    },
    {
      code: 'PLAIN_SECTION_BARE_CHART',
      path: '/sections/0/container',
    },
    {
      code: 'CONDITION_MISSING_FILTER_REF',
      path: '/sections/0/components/0/visibleWhen/filter',
    },
    {
      code: 'PIE_LEGEND_TABLE_MISSING_FIELD',
      path: '/sections/0/components/0/props/legend/columns/0/field',
    },
    {
      code: 'IOC_HEADER_POSITION_NOT_FIRST',
      path: '/sections/0/components/1',
    },
    {
      code: 'IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY',
      path: '/sections/0/components/1/props/filterRows',
    },
    {
      code: 'IOC_HEADER_AMBIGUOUS_SELECT_LABELS',
      path: '/sections/0/components/1/props/filterIds',
    },
    {
      code: 'IOC_HEADER_FILTER_NO_CONSUMER',
      path: '/sections/0/components/1/props/filterIds',
    },
    {
      code: 'IOC_HEADER_DIMENSION_NO_CANDIDATES',
      path: '/filters',
    },
    {
      code: 'IOC_HEADER_FILTER_NO_CONSUMER',
      path: '/sections/0/components/1/props/filterIds',
    },
    {
      code: 'IOC_HEADER_DIMENSION_NO_CANDIDATES',
      path: '/filters',
    },
    {
      code: 'IOC_HEADER_FILTER_NO_CONSUMER',
      path: '/sections/0/components/1/props/filterIds',
    },
    {
      code: 'IOC_HEADER_FILTER_NOT_DECLARED',
      path: '/sections/0/components/1/props/filterIds',
    },
    {
      code: 'FILTER_GROUP_UNDECLARED_FILTER',
      path: '/sections/0/components/2/props/filterId',
    },
    {
      code: 'TABLE_DEFAULT_SORT_TYPO_SET_ID',
      path: '/sections/0/components/3/props/defaultSort/0/order',
    },
  ];

  it('freezes exact diagnostic order, codes, paths, relatedPaths, and fixOptions across all lint domains', (): void => {
    const compositeDoc = {
      layout: 'dashboard',
      filters: [
        { id: 'region', type: 'dimension', hierarchy: [{ id: 'l1' }, { id: 'l2' }] },
        { id: 'biz', type: 'dimension' },
        { id: 'cloud', type: 'dimension' },
        { id: 'period', type: 'timeRange' },
        { id: 'key-rep-only', type: 'boolean', label: '仅看重点国代' },
      ],
      dataSources: compositeLintDataSources(),
      sections: compositeLintSections(),
    };

    const report = lintPageTables(compositeDoc);
    expect(report.ok).toBe(false);
    expect(
      report.warnings.map((item): { code: string; path: string } => ({
        code: item.code,
        path: item.path,
      })),
    ).toEqual(expectedCompositeLintWarnings);

    for (const warning of report.warnings) {
      expect(warning.severity).toBe('warning');
      expect(warning.fixOptions?.length).toBeGreaterThan(0);
    }
    expect(report.warnings[1]?.relatedPaths).toEqual(['/dataSources/q1/fields/computed']);
    expect(report.warnings[4]?.relatedPaths).toEqual(['/filters']);
    expect(report.warnings[7]?.relatedPaths).toEqual(['/dataSources/q2/fields']);
  });

  it('flags IOC_HEADER_FILTER_ORDER_MISMATCH when primary header filters violate scope-boolean -> time -> dimension order', (): void => {
    const doc = {
      layout: 'dashboard',
      filters: [
        {
          id: 'biz',
          type: 'dimension',
          emptyLabel: '全部业务',
          options: [{ label: 'A', value: 'a' }],
        },
        { id: 'period', type: 'timeRange' },
      ],
      dataSources: {
        q1: {
          fields: { val: { type: 'number', role: 'measure', queryField: 'val' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {},
              filterBindings: { biz: { target: 'dimension' }, period: { target: 'time' } },
            },
          },
        },
      },
      sections: [
        {
          id: 's0',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: { filterIds: ['biz', 'period'] },
            },
          ],
        },
      ],
    };

    const report = lintPageTables(doc);
    expect(report.warnings.map((item): { code: string; path: string } => ({ code: item.code, path: item.path }))).toEqual([
      {
        code: 'IOC_HEADER_FILTER_ORDER_MISMATCH',
        path: '/sections/0/components/0/props/filterIds',
      },
    ]);
  });

  it('enforces 1B tiered IOC header order across both components and filterIds: currency before time is valid, time before currency blocks, trailing sub-order emits non-blocking advisory', (): void => {
    const baseDataSources = {
      q1: {
        fields: {
          valCny: { type: 'money', currency: 'CNY', role: 'measure', queryField: 'val_cny' },
          valUsd: { type: 'money', currency: 'USD', role: 'measure', queryField: 'val_usd' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {},
            filterBindings: {
              'key-national-only': { target: 'boolean', queryField: '是否重点国代' },
              mtime: { target: 'time' },
              region: { target: 'dimension', levelQueryFields: { geo: 'geo_pc_code', 'region-dept': '地区部', office: '代表处' } },
              'biz-type': { target: 'dimension', queryField: '业务类型' },
              amount: { target: 'numberRange', metric: '金额' },
              breakthrough: { target: 'boolean', queryField: '是否突破' },
            },
          },
        },
      },
    };
    const metricCard = {
      id: 'mc',
      type: 'metricCard',
      layout: { span: 12 },
      data: { main: 'q1' },
      props: {
        rows: [
          {
            label: '签约额',
            valueField: { byFilter: { filterId: 'currency', cases: { CNY: 'valCny', USD: 'valUsd' } } },
          },
        ],
      },
    };
    const commonFilters = [
      { id: 'biz-type', type: 'dimension', dimension: 'biz_type', label: '业务类型', emptyLabel: '全部业务类型', options: [{ label: '云', value: 'cloud' }] },
      { id: 'amount', type: 'numberRange', label: '预签金额' },
      { id: 'breakthrough', type: 'boolean', label: '是否突破', default: false },
    ];

    const makeOrderDoc = (
      components: unknown[],
      filterRows?: Array<{ title: string; filterIds: string[] }>,
    ): Record<string, unknown> => ({
      schemaVersion: '6.153',
      layout: 'dashboard',
      filters: commonFilters,
      dataSources: baseDataSources,
      sections: [
        {
          id: 's0',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                components,
                ...(filterRows ? { filterRows } : {}),
              },
            },
            metricCard,
          ],
        },
      ],
    });

    // 1. Valid order using built-in components: keyOfficeFilter -> currencyFilter -> periodFilter -> regionFilter -> biz-type -> amount -> breakthrough
    const validComponentsDoc = makeOrderDoc([
      { id: 'c-key', type: 'keyOfficeFilter' },
      { id: 'c-cur', type: 'currencyFilter' },
      { id: 'c-per', type: 'periodFilter' },
      { id: 'c-reg', type: 'regionFilter' },
      { id: 'c-biz', type: 'filterControl', props: { filterId: 'biz-type' } },
      { id: 'c-amt', type: 'filterControl', props: { filterId: 'amount' } },
      { id: 'c-brk', type: 'filterControl', props: { filterId: 'breakthrough' } },
    ]);
    const validReport = lintPageTables(validComponentsDoc);
    expect(validReport.ok).toBe(true);
    expect(validReport.warnings).toEqual([]);
    expect(validReport.advisories).toBeUndefined();

    // 2. Hard violation in props.components: periodFilter before currencyFilter blocks ok:false
    const timeBeforeCurrencyDoc = makeOrderDoc([
      { id: 'c-key', type: 'keyOfficeFilter' },
      { id: 'c-per', type: 'periodFilter' },
      { id: 'c-cur', type: 'currencyFilter' },
      { id: 'c-reg', type: 'regionFilter' },
    ]);
    const hardReport = lintPageTables(timeBeforeCurrencyDoc);
    expect(hardReport.ok).toBe(false);
    expect(hardReport.warnings).toContainEqual(
      expect.objectContaining({
        code: 'IOC_HEADER_FILTER_ORDER_MISMATCH',
        path: '/sections/0/components/0/props/components',
      }),
    );

    // 3. Soft advisory: amount (numberRange) before biz-type (business attribute) keeps ok:true and emits advisory
    const advisoryDoc = makeOrderDoc([
      { id: 'c-key', type: 'keyOfficeFilter' },
      { id: 'c-cur', type: 'currencyFilter' },
      { id: 'c-per', type: 'periodFilter' },
      { id: 'c-reg', type: 'regionFilter' },
      { id: 'c-amt', type: 'filterControl', props: { filterId: 'amount' } },
      { id: 'c-biz', type: 'filterControl', props: { filterId: 'biz-type' } },
    ]);
    const advisoryReport = lintPageTables(advisoryDoc);
    expect(advisoryReport.ok).toBe(true);
    expect(advisoryReport.warnings).toEqual([]);
    expect(advisoryReport.advisories).toEqual([
      expect.objectContaining({
        severity: 'advisory',
        code: 'IOC_HEADER_FILTER_ORDER_ADVISORY',
        path: '/sections/0/components/0/props/components',
      }),
    ]);

    // 4. filterRows moving all props.components out of primary triggers IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY
    const movedAllDoc = makeOrderDoc(
      [
        { id: 'c-per', type: 'periodFilter' },
        { id: 'c-reg', type: 'regionFilter' },
      ],
      [{ title: '全部移走', filterIds: ['mtime', 'region'] }],
    );
    const movedAllReport = lintPageTables(movedAllDoc);
    expect(movedAllReport.warnings).toContainEqual(
      expect.objectContaining({
        code: 'IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY',
        path: '/sections/0/components/0/props/filterRows',
      }),
    );
  });
});

describe('unvalidated page diagnostics', (): void => {
  const sibling = {
    type: 'tabContainer',
    props: { defaultTab: 'missing', tabs: [{ id: 'main' }] },
  };
  const siblingWarning = {
    code: 'TAB_DEFAULT_NOT_FOUND',
    path: '/sections/0/components/1/props/defaultTab',
    relatedPaths: ['/sections/0/components/1/props/tabs'],
    fixOptions: [expect.stringContaining('main')],
  };

  it('stops tracing a self-referencing pagedJoin without losing pagination or sibling diagnostics', (): void => {
    const table = {
      type: 'table',
      data: { main: 'joined' },
      props: { toolbar: { search: { fields: ['name'] } } },
    };
    const source = {
      type: 'pagedJoin',
      members: { base: { source: 'joined' } },
      projection: { name: { member: 'base', field: 'name' } },
    };
    const report = lintPageTables({
      dataSources: { joined: { source } },
      sections: [{ components: [table, sibling] }],
    });
    expect(
      report.warnings.filter((item): boolean => item.code === siblingWarning.code),
    ).toMatchObject([siblingWarning]);
    expect(report.runtimePreconditions).toMatchObject([
      {
        code: 'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED',
        path: '/sections/0/components/0/props/pagination',
      },
    ]);
  });

  it('isolates a recordList missing items from scalar and sibling diagnostics', (): void => {
    const fields = {
      details: { type: 'recordList', role: 'detail', queryField: 'items' },
      month: { type: 'date', role: 'dimension', queryField: 'month' },
    };
    const source = { type: 'query', initial: { rows: [{ items: [], month: '2026-04' }] } };
    const report = lintPageTables({
      dataSources: { sales: { fields, source } },
      sections: [{ components: [{ type: 'text', props: { body: '正文' } }, sibling] }],
    });
    expect(report.warnings).toMatchObject([
      { code: 'INITIAL_ROW_SCALAR_TYPE_MISMATCH', path: '/dataSources/sales/source/initial/rows' },
      siblingWarning,
    ]);
  });

  it('ignores non-scalar axis values while retaining repeated scalar and sibling diagnostics', (): void => {
    const chart = { type: 'lineChart', data: { main: 'sales' }, props: { xField: 'region' } };
    const rows = [{ region: { toString: 1 } }, { region: 'east' }, { region: 'east' }];
    const report = lintPageTables({
      dataSources: { sales: { source: { type: 'inline', rows } } },
      sections: [{ components: [chart, sibling] }],
    });
    expect(report.warnings).toMatchObject([
      {
        code: 'CHART_DUPLICATE_CATEGORY_WITHOUT_SERIES_FIELD',
        path: '/sections/0/components/0/props/xField',
        message: expect.stringContaining('east'),
      },
      siblingWarning,
    ]);
  });

  it('requires own data source IDs for AI summaries and preserves sibling diagnostics', (): void => {
    const relatedDataSources = ['sales', 'constructor', 'toString', '__proto__'];
    const summary = { type: 'aiSummary', props: { relatedDataSources } };
    const report = lintPageTables({
      dataSources: { sales: {} },
      sections: [{ components: [summary, sibling] }],
    });
    expect(report.warnings).toMatchObject([
      ...[1, 2, 3].map((index): { code: string; path: string } => ({
        code: 'AI_SUMMARY_RELATED_SOURCE_MISSING',
        path: `/sections/0/components/0/props/relatedDataSources/${index}`,
      })),
      siblingWarning,
    ]);
  });

  it('resolves grouped query fields in pie legends and reports only absent fields', (): void => {
    const columns = [
      { label: '收入', field: 'revenue' },
      { label: '增长', field: { data: 'main', field: 'growth' } },
    ];
    const pie = {
      id: 'pie',
      type: 'pieChart',
      layout: { span: 12 },
      data: { main: 'grouped' },
      props: {
        categoryField: 'customer',
        valueField: 'revenue',
        legend: { type: 'table', columns },
      },
    };
    const document = {
      ...groupedFieldsPage,
      schemaVersion: '6.81',
      sections: [{ id: 'main', components: [pie] }],
    };
    expect(parsePage(document).errors).toEqual([]);
    expect(lintPageTables(document)).toEqual({ ok: true, warnings: [], runtimePreconditions: [] });

    columns.push({ label: '未声明', field: 'missing' });
    const report = lintPageTables({ ...document, sections: [{ components: [pie, sibling] }] });
    expect(report.warnings).toMatchObject([
      {
        code: 'PIE_LEGEND_TABLE_MISSING_FIELD',
        path: '/sections/0/components/0/props/legend/columns/2/field',
      },
      siblingWarning,
    ]);
  });

  it('keeps the explicit complete parent and child export separate from unsupported parent exports', (): void => {
    const document = structuredClone(childTablePage);
    const props = document.sections[0]?.components[1]?.props;
    const exportOptions = props && 'toolbar' in props ? props.toolbar?.export : undefined;
    if (!exportOptions?.rowExpansion) {
      throw new Error('Expected the complete parent and child export fixture');
    }
    const headerWarning = {
      code: 'IOC_HEADER_AMBIGUOUS_SELECT_LABELS',
      path: '/sections/0/components/0/props/filterIds',
    };
    expect(parsePage(document).errors).toEqual([]);
    expect(lintPageTables(document).warnings).toMatchObject([headerWarning]);

    Reflect.deleteProperty(exportOptions, 'rowExpansion');
    expect(lintPageTables(document).warnings).toMatchObject([
      headerWarning,
      {
        code: 'TABLE_ROW_EXPANSION_EXPORT_CONFLICT',
        path: '/sections/0/components/1/props/rowExpansion',
        message: expect.stringContaining('完整父子 Excel 导出'),
        fixOptions: [
          expect.stringMatching(/rowExpansion\.selection.*scope.*all.*parentFields/),
          expect.stringContaining('移除'),
        ],
      },
    ]);
  });

  it.each([
    { reason: 'missing selection' },
    { reason: 'empty parentFields', parentFields: [] },
    { reason: 'duplicate parentFields', parentFields: ['region-name', 'region-name'] },
    { reason: 'unknown parent field', parentFields: ['absent'] },
  ])('keeps the export conflict for $reason', ({ parentFields }): void => {
    const document = structuredClone(childTablePage);
    const props = document.sections[0]?.components[1]?.props;
    const scope = props && 'toolbar' in props ? props.toolbar?.export?.rowExpansion : undefined;
    if (!scope || !props?.rowExpansion) {
      throw new Error('Expected the complete parent and child export fixture');
    }
    if (parentFields) {
      scope.parentFields = parentFields;
    } else {
      Reflect.deleteProperty(props.rowExpansion, 'selection');
    }
    expect(lintPageTables(document).warnings.map((item): string => item.code)).toContain(
      'TABLE_ROW_EXPANSION_EXPORT_CONFLICT',
    );
  });

  it('counts filterGroup consumption through a binding condition even without a direct binding', (): void => {
    const document = structuredClone(filterBindingPage);
    const bindings = document.dataSources.offices.source.query.filterBindings;
    Reflect.deleteProperty(bindings, 'site');
    Object.assign(bindings.region, {
      when: { filter: 'site', part: 'values', op: 'containsAny', values: ['国内'] },
    });
    expect(parsePage(document).errors).toEqual([]);
    expect(lintPageTables(document).warnings).toEqual([]);

    Reflect.deleteProperty(bindings.region, 'when');
    expect(lintPageTables(document).warnings).toMatchObject([
      { code: 'FILTER_GROUP_NO_QUERY_CONSUMER', path: '/sections/0/components/0/props/filterId' },
    ]);
  });

  it('keeps conditional consumers separate from direct boolean bindings in IOC header order', (): void => {
    const filters = [
      { id: 'period', type: 'timeRange' },
      { id: 'gate', type: 'boolean' },
    ];
    const header = { type: 'iocHeader', props: { filterIds: ['period', 'gate'] } };
    const filterBindings = {
      period: { target: 'time' },
      site: {
        target: 'dimension',
        when: { not: { filter: 'gate', part: 'value', op: 'eq', value: false } },
      },
    };
    const document = {
      filters,
      dataSources: { sales: { source: { type: 'query', query: { filterBindings } } } },
      sections: [{ components: [header] }],
    };
    expect(lintPageTables(document).warnings).toEqual([]);

    Object.assign(filterBindings, { gate: { target: 'boolean' } });
    expect(lintPageTables(document).warnings).toMatchObject([
      {
        code: 'IOC_HEADER_FILTER_ORDER_MISMATCH',
        path: '/sections/0/components/0/props/filterIds',
      },
    ]);
  });

  it('runs common checks and continues registered rules in order after unknown and inherited names', (): void => {
    const components = [
      { type: 'unknown', props: {}, visibleWhen: { filter: 'missing' } },
      { type: '__proto__', props: {} },
      { type: 'constructor', props: {} },
      { type: 'hasOwnProperty', props: {} },
      { type: 'filterGroup', props: { filterId: 'absent' } },
      { type: 'tabContainer', props: { defaultTab: 'missing', tabs: [] } },
    ];
    const document = { sections: [{ components }] };
    expect(parsePage(document).ok).toBe(false);
    const report = lintPageTables(document);
    expect(report.warnings.map(({ code, path }): string[] => [code, path])).toEqual([
      ['CONDITION_MISSING_FILTER_REF', '/sections/0/components/0/visibleWhen/filter'],
      ['FILTER_GROUP_UNDECLARED_FILTER', '/sections/0/components/4/props/filterId'],
      ['TAB_DEFAULT_NOT_FOUND', '/sections/0/components/5/props/defaultTab'],
    ]);
    expect(report.ok).toBe(false);
  });

  it('keeps main and detail companion visuals independent', (): void => {
    const binding = { data: { main: 'rows' }, props: { swatches: true, categoryField: 'city' } };
    const breakdown = { ...binding, type: 'categoryBreakdown' };
    const pie = { ...binding, type: 'pieChart' };
    const report = lintPageTables({
      sections: [{ components: [breakdown] }],
      detailViews: [{ components: [pie] }, { components: [breakdown] }],
    });
    expect(
      report.warnings
        .filter((item): boolean => item.code === 'CATEGORY_BREAKDOWN_SWATCHES_WITHOUT_PIE')
        .map((item): string => item.path),
    ).toEqual([
      '/sections/0/components/0/props/swatches',
      '/detailViews/1/components/0/props/swatches',
    ]);
  });
});

describe('page lint rule applicability', (): void => {
  const data = { main: 'joined' };
  const joined = {
    source: {
      type: 'pagedJoin',
      ordering: { sortableFields: ['id'] },
      members: { base: { source: 'orders', canSelectPage: false } },
      projection: { name: { member: 'base', field: 'name' } },
    },
  };
  const leaf = { filter: 'absent', part: 'value', op: 'eq', value: true };
  const nested = { all: [{ permission: 'read' }, { any: [{ not: leaf }] }] };
  const group = (children: unknown[]): object => ({
    kind: 'group',
    id: 'g',
    title: '分组',
    children,
  });
  const root = '/sections/0/components/0';

  it('checks authored summary references even when nonblank body bypasses generation at parse time', (): void => {
    const document = structuredClone(reportSummary);
    const summary = document.sections[1]?.components[0];
    if (summary?.type !== 'aiSummary') {
      throw new Error('Expected the provided summary fixture');
    }
    Object.assign(summary.props, {
      body: '已有正文',
      promptTemplate: '总结',
      relatedDataSources: ['missing'],
      relatedSections: ['unknown'],
    });
    const props = '/sections/1/components/0/props';
    const warnings = [
      { code: 'AI_SUMMARY_RELATED_SOURCE_MISSING', path: `${props}/relatedDataSources/0` },
      { code: 'AI_SUMMARY_RELATED_SECTION_MISSING', path: `${props}/relatedSections/0` },
    ];
    expect(parsePage(document).errors).toEqual([]);
    expect(lintPageTables(document).warnings).toMatchObject(warnings);

    Object.assign(summary.props, { body: '  \n ' });
    expect(parsePage(document).errors.map((item): string => item.path)).toEqual(
      warnings.map((item): string => item.path),
    );
    expect(lintPageTables(document).warnings).toMatchObject(warnings);
  });

  it('uses the same nested leaf path in ordering, member and repair diagnostics', (): void => {
    const columns = [group([null, group([{ field: { field: 'name' }, sortable: true }])])];
    const table = { type: 'table', data, props: { columns } };
    const doc = { dataSources: { joined }, sections: [{ components: [table] }] };
    const path = `${root}/props/columns/0/children/1/children/0/sortable`;
    const report = lintPageTables(doc);
    expect(report.warnings).toMatchObject([
      {
        code: 'TABLE_SORTABLE_NOT_IN_ORDERING',
        path,
        fixOptions: [expect.stringContaining('sortableFields'), expect.stringContaining(path)],
      },
      {
        code: 'TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER',
        path,
        relatedPaths: ['/dataSources/joined/source/members/base/canSelectPage'],
      },
    ]);
    expect(report.runtimePreconditions).toMatchObject([
      { code: 'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED', path: `${root}/props/pagination` },
    ]);
  });

  it('checks grouped conditions without applying parent ordering to expanded child columns', (): void => {
    const child = group([{ field: 'name', sortable: true, visibleWhen: leaf }]);
    const rowExpansion = { table: { columns: [child] } };
    const columns = [{ ...group([{ field: 'id', visibleWhen: nested }]), visibleWhen: leaf }];
    const table = { type: 'table', data, props: { columns, rowExpansion } };
    const report = lintPageTables({ dataSources: { joined }, sections: [{ components: [table] }] });
    expect(report.warnings).toMatchObject(
      [
        'columns/0/visibleWhen/filter',
        'columns/0/children/0/visibleWhen/all/1/any/0/not/filter',
        'rowExpansion/table/columns/0/children/0/visibleWhen/filter',
      ].map(
        (path): Partial<TableLintFinding> => ({
          code: 'TABLE_COLUMN_CONDITIONAL_MISSING_FILTER',
          path: `${root}/props/${path}`,
          relatedPaths: ['/filters'],
          fixOptions: [
            expect.stringContaining(
              path.endsWith('visibleWhen/filter') ? 'visibleWhen.filter' : path,
            ),
          ],
        }),
      ),
    );
  });

  it('only resolves visibility references supplied by a bound IOC header or explicit filters', (): void => {
    const components = ['keyOfficeFilter', 'currencyFilter', 'periodFilter', 'regionFilter'].map(
      (type): object => ({
        type,
        props: {},
      }),
    );
    const header = { type: 'iocHeader', props: { components } };
    const keys = ['region', 'mtime', 'key-national-only', 'currency', 'missing'];
    const visibleWhen = { any: keys.map((filter): typeof leaf => ({ ...leaf, filter })) };
    const text = { type: 'text', props: {}, visibleWhen };
    const columns = [group([{ field: 'id', visibleWhen: { filter: 'region' } }])];
    const table = { type: 'table', props: { columns } };
    const changes = [{ visibleWhen: { filter: 'mtime' } }];
    const card = { type: 'metricCard', props: { rows: [{ changes }] } };
    const doc = { sections: [{ components: [header, text, table, card] }] };
    const snapshot = structuredClone(doc);
    expect(lintPageTables(doc).warnings).toMatchObject([
      {
        code: 'CONDITION_MISSING_FILTER_REF',
        path: '/sections/0/components/1/visibleWhen/any/4/filter',
      },
    ]);
    expect(doc).toEqual(snapshot);
    const misplaced = { sections: [{ components: [text, header] }] };
    expect(lintPageTables(misplaced).warnings).toMatchObject([
      ...keys.map(
        (_, i): Partial<TableLintFinding> => ({
          code: 'CONDITION_MISSING_FILTER_REF',
          path: `${root}/visibleWhen/any/${i}/filter`,
        }),
      ),
      { code: 'IOC_HEADER_POSITION_NOT_FIRST', path: '/sections/0/components/1' },
    ]);
  });

  it('checks map hierarchy against the projected header without replacing explicit filters', (): void => {
    const header = {
      type: 'iocHeader',
      props: { components: [{ type: 'regionFilter', props: {} }] },
    };
    const map = { type: 'mapChart', props: { hierarchyFilter: 'region' } };
    const missing = { type: 'mapChart', props: { hierarchyFilter: 'city' } };
    const document = { sections: [{ components: [header, map, missing] }] };
    const warning = (index: number): Partial<TableLintFinding> => ({
      code: 'MAP_HIERARCHY_FILTER_MISMATCH',
      path: `/sections/0/components/${index}/props/hierarchyFilter`,
      relatedPaths: ['/filters'],
    });
    expect(lintPageTables(document).warnings).toMatchObject([warning(2)]);
    expect(lintPageTables({ sections: [{ components: [map] }] }).warnings).toMatchObject([
      warning(0),
    ]);

    const filters = [{ id: 'region', type: 'dimension', hierarchy: [{ id: 'only' }] }];
    expect(lintPageTables({ ...document, filters }).warnings).toMatchObject([
      warning(1),
      warning(2),
    ]);
    const other = [{ id: 'region', type: 'boolean', hierarchy: [{ id: 'a' }, { id: 'b' }] }];
    expect(lintPageTables({ ...document, filters: other }).warnings).toMatchObject([
      warning(1),
      warning(2),
    ]);
  });

  it('keeps distinct missing condition paths in source order across tabs and detail views', (): void => {
    const visibleWhen = { any: [nested, null, { filter: 'known' }, leaf] };
    const text = { type: 'text', props: { body: '内容' }, visibleWhen };
    const tabs = { type: 'tabContainer', props: { tabs: [{ components: [text] }] } };
    const report = lintPageTables({
      filters: [{ id: 'known' }],
      sections: [{ components: [tabs] }],
      detailViews: [{ components: [text] }],
    });
    const paths = [`${root}/props/tabs/0/components/0`, '/detailViews/0/components/0'];
    expect(report.warnings).toMatchObject(
      paths.flatMap((prefix): Partial<TableLintFinding>[] =>
        ['0/all/1/any/0/not', '3'].map(
          (suffix): Partial<TableLintFinding> => ({
            code: 'CONDITION_MISSING_FILTER_REF',
            path: `${prefix}/visibleWhen/any/${suffix}/filter`,
            relatedPaths: ['/filters'],
            fixOptions: [expect.stringContaining(`${prefix}/visibleWhen/any/${suffix}/filter`)],
          }),
        ),
      ),
    );
  });
});

describe('page diagnostics on partial input', (): void => {
  const data = { main: 'sales' };
  const root = '/sections/0/components/0';
  const query = { type: 'query' };
  const dashboard = (sales: object, ...components: object[]): object => ({
    layout: 'dashboard',
    dataSources: { sales },
    sections: [{ components }],
  });

  it('keeps inherited object keys out of named set suggestions without hiding recognized aliases', (): void => {
    const ids = ['constructor', 'toString', '__proto__'];
    const rowFilter = [...ids, 'region-dep'].map((id): { in: string } => ({ in: id }));
    const defaultSort = [{ order: 'constructor' }, { order: 'region-dep' }];
    const table = { type: 'table', data, props: { defaultSort } };
    const { warnings } = lintPageTables(dashboard({ rowFilter }, table));
    expect(warnings).toMatchObject([
      ...ids.map(
        (id, i): Partial<TableLintFinding> => ({
          code: 'DATASOURCE_ROW_FILTER_CUSTOM_NAMED_SET',
          path: `/dataSources/sales/rowFilter/${i}/in`,
          fixOptions: [expect.any(String), expect.stringContaining(`valueSets["${id}"]`)],
        }),
      ),
      {
        code: 'DATASOURCE_ROW_FILTER_TYPO_SET_ID',
        path: '/dataSources/sales/rowFilter/3/in',
        fixOptions: [expect.stringContaining('region-dept')],
      },
      {
        code: 'TABLE_DEFAULT_SORT_TYPO_SET_ID',
        path: `${root}/props/defaultSort/1/order`,
        fixOptions: [expect.stringContaining('region-dept')],
      },
    ]);
    expect(JSON.stringify(warnings)).not.toMatch(/\[native code\]|\[object Object\]/);
  });

  it.each([
    { reason: 'missing projection', members: {}, projection: null },
    { reason: 'missing member map', members: null, projection: {} },
    { reason: 'absent field', members: {}, projection: {} },
    {
      reason: 'absent member',
      members: { base: null },
      projection: { name: { member: 'base', field: 'name' } },
    },
    {
      reason: 'incomplete member',
      members: { base: {} },
      projection: { name: { member: 'base', field: 'name' } },
    },
    {
      reason: 'incomplete mapping',
      members: { base: { source: 'q' } },
      projection: { name: { member: 'base' } },
    },
  ])(
    'keeps search and pagination findings distinct for a pagedJoin with $reason',
    ({ members, projection }): void => {
      const sales = { source: { type: 'pagedJoin', members, projection } };
      const props = { toolbar: { search: { fields: ['name'] } } };
      const report = lintPageTables(dashboard(sales, { type: 'table', data, props }));
      expect(report.warnings).toMatchObject([
        {
          code: 'TABLE_SEARCH_FIELD_MISSING_QUERY_FIELD',
          path: `${root}/props/toolbar/search/fields`,
          relatedPaths: ['/dataSources/sales/fields/name'],
        },
      ]);
      expect(report.runtimePreconditions).toMatchObject([
        {
          code: 'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED',
          path: `${root}/props/pagination`,
        },
      ]);
    },
  );

  it('checks only named sortable columns and does not infer the page-selecting member', (): void => {
    const sales = { source: { type: 'pagedJoin', members: { other: {} } } };
    const columns = [
      { sortable: true },
      { field: {}, sortable: true },
      { field: 'name', sortable: true },
    ];
    const document = dashboard(sales, { type: 'table', data, props: { columns } });
    expect(lintPageTables(document).warnings).toMatchObject([
      {
        code: 'TABLE_SORTABLE_NOT_IN_ORDERING',
        path: `${root}/props/columns/2/sortable`,
      },
    ]);
  });

  it.each([
    { dimension: { type: 'date' }, trend: true },
    { dimension: { type: 'string', queryField: '账务(month)' }, trend: true },
    { dimension: { type: 'string', label: '统计周期' }, trend: true },
    { dimension: { type: 'string' }, trend: false },
  ])(
    'distinguishes time and ordinary dimensions in report tables ($dimension)',
    ({ dimension, trend }): void => {
      const fields = {
        key: { role: 'dimension', ...dimension },
        value: { type: 'number', role: 'measure' },
      };
      const source = {
        type: 'inline',
        rows: [1, 2, 3, 4].map((value): { key: string; value: number } => ({
          key: `2026-01-0${value}`,
          value,
        })),
      };
      const columns = [{ kind: 'group', children: [{ field: 'key' }, { field: 'value' }] }];
      const table = { type: 'table', data, props: { columns } };
      const chart = { type: 'lineChart', data, props: { xField: 'key' } };
      const sales = { source, fields };
      const report = (components: object[]): TableLintReport =>
        lintPageTables({ ...dashboard(sales, ...components), layout: 'report' });
      expect(report([table]).warnings.map((item): string => item.code)).toEqual(
        trend ? ['TABLE_TIME_SERIES_WITHOUT_CHART'] : [],
      );
      expect(report([table, chart]).warnings).toEqual([]);
      expect(
        report([{ ...table, props: { columns, variant: 'forecastMatrix' } }]).warnings,
      ).toEqual([]);
    },
  );

  it('preserves the exact positions of later records and legend fields after incomplete chart inputs', (): void => {
    const fields = { dimensions: { key: { type: 'string', queryField: 'city' }, unused: null } };
    const sales = {
      fields,
      source: { ...query, initial: { rows: [null, { city: 'A' }, { city: 'A' }] } },
    };
    const series = [null, { field: {} }, { field: 'unknown' }, { field: 'key' }];
    const bar = { type: 'barChart', data, props: { categoryField: 'key', dualAxis: true, series } };
    const pie = {
      type: 'pieChart',
      data,
      props: { legend: { type: 'table', columns: [null, { field: 'missing' }] } },
    };
    const report = lintPageTables(dashboard(sales, bar, pie));
    expect(report.warnings).toMatchObject([
      { code: 'CHART_DUAL_AXIS_MISSING_UNIT', path: `${root}/props/series/3` },
      {
        code: 'CHART_DUPLICATE_CATEGORY_WITHOUT_SERIES_FIELD',
        path: `${root}/props/categoryField`,
      },
      {
        code: 'PIE_LEGEND_TABLE_MISSING_FIELD',
        path: '/sections/0/components/1/props/legend/columns/1/field',
      },
    ]);
  });

  it('pairs swatches only on matching source and field, without requiring chart data', (): void => {
    const breakdown = {
      type: 'categoryBreakdown',
      data,
      props: { swatches: true, categoryField: 'city' },
    };
    const pie = { type: 'pieChart', data, props: { categoryField: { field: 'city' } } };
    const other = { ...pie, data: { main: 'other' } };
    const missing = { ...pie, props: {} };
    const doc = dashboard({}, breakdown, other, missing);
    expect(lintPageTables(doc).warnings).toMatchObject([
      { code: 'CATEGORY_BREAKDOWN_SWATCHES_WITHOUT_PIE' },
    ]);
    expect(lintPageTables(dashboard({}, breakdown, other, missing, pie)).warnings).toEqual([]);
  });

  it('preserves change format diagnostics without classifying a card containing its own changes twice', (): void => {
    const sales = { fields: { growth: { defaultFormat: 'yoy-p-signed' } } };
    const change = { valueField: 'growth' };
    const primary = { ...change, changes: [null, change] };
    const card = (props: object): object => ({ type: 'metricCard', data, props });
    const detail = card({ variant: 'primaryDetail', secondaryRows: [null, primary, change] });
    const report = lintPageTables(
      dashboard(sales, detail, card({ rows: [change] }), card({ rows: [primary] })),
    );
    expect(report.warnings).toMatchObject([
      { code: 'METRIC_SECONDARY_ROW_CHANGE_FIELD', path: `${root}/props/secondaryRows/2` },
      { code: 'METRIC_BARE_CHANGE_CARD', path: '/sections/0/components/1/props/rows/0' },
    ]);
  });

  it('reports only the scalar mismatch when a numeric mapping is absent and sibling sources are incomplete', (): void => {
    const source = { ...query, initial: { rows: [{ state: 'unknown' }] } };
    const fields = {
      status: { type: 'boolean', role: 'dimension', queryField: 'state' },
      amount: { type: 'number', role: 'measure', queryField: 'revenue' },
    };
    const dataSources = { empty: { source }, sales: { fields, source } };
    const report = lintPageTables({ layout: 'dashboard', dataSources });
    expect(report.warnings).toMatchObject([
      {
        code: 'INITIAL_ROW_SCALAR_TYPE_MISMATCH',
        path: '/dataSources/sales/source/initial/rows',
        relatedPaths: ['/dataSources/sales/fields/status'],
        fixOptions: [expect.stringContaining('status/type'), expect.stringContaining('state')],
      },
    ]);
  });

  it('keeps a partial second filter row separate from the stacked header label rule', (): void => {
    const ids = ['city', 'status'];
    const filters = ids.map((id): object => ({
      id,
      type: 'dimension',
      options: [{ value: 'A', label: '甲' }],
    }));
    const props = {
      filterIds: ids,
      filterRows: [null, { filterIds: [null, 'status'] }],
      presentation: { layout: 'stacked' },
    };
    const sales = { source: { ...query, query: { filterBindings: { city: {}, status: {} } } } };
    const document = {
      ...dashboard(sales, { type: 'iocHeader', props }),
      filters: [null, ...filters],
    };
    expect(lintPageTables(document).warnings).toEqual([]);
    props.presentation.layout = 'inline';
    expect(lintPageTables(document).warnings).toMatchObject([
      {
        code: 'IOC_HEADER_AMBIGUOUS_SELECT_LABELS',
        path: `${root}/props/filterIds`,
      },
    ]);
  });

  it('does not invent chart bindings while flagging a bare chart in an incomplete section', (): void => {
    const components = [
      {},
      { type: 'categoryBreakdown', props: { swatches: true } },
      { type: 'lineChart', props: { dualAxis: true } },
      { type: 'barChart', data, props: {} },
    ];
    const dataSources = { sales: { source: { type: 'inline', rows: [{}, {}] } } };
    const sections = [{ container: 'plain' }, { container: 'plain', components }];
    expect(lintPageTables({ layout: 'dashboard', dataSources, sections }).warnings).toMatchObject([
      {
        code: 'PLAIN_SECTION_BARE_CHART',
        path: '/sections/1/container',
        message: expect.stringContaining('lineChart, barChart'),
      },
    ]);
  });

  it('keeps table findings on their original component when a report has incomplete data slots', (): void => {
    const table = { type: 'table', props: { columns: [{ field: 'name' }] } };
    const components = [table, { ...table, data: { main: 'missing' } }, { ...table, data }];
    const sales = { source: { type: 'inline', rows: [{ name: 'first' }] } };
    const document = { ...dashboard(sales, ...components), layout: 'report' };
    expect(lintPageTables(document).warnings).toMatchObject([
      {
        code: 'TABLE_SINGLE_ROW_SNAPSHOT',
        path: '/sections/0/components/2',
      },
    ]);
    sales.source.rows.push({ name: 'next' });
    expect(lintPageTables(document).warnings).toMatchObject([
      {
        code: 'TABLE_TINY_NARROW_SNAPSHOT',
        path: '/sections/0/components/2',
      },
    ]);
  });

  it('isolates query mode bindings from incomplete sibling cases and retains each case path', (): void => {
    const region = { target: 'dimension', queryField: 'area' };
    const cases = { partial: null, empty: {}, active: { filterBindings: { region } } };
    const sales = { source: { ...query, query: { queryModes: { filterId: 'mode', cases } } } };
    const map = { type: 'mapChart', props: { hierarchyFilter: 'region' } };
    const mode = { type: 'filterGroup', props: { filterId: 'mode' } };
    const filters = [
      { id: 'mode' },
      { id: 'region', type: 'dimension', hierarchy: [{ id: 'a' }, { id: 'b' }] },
    ];
    expect(lintPageTables({ ...dashboard(sales, map, mode), filters }).warnings).toMatchObject([
      {
        code: 'HIERARCHY_FILTER_MISSING_LEVEL_BINDING',
        path: '/dataSources/sales/source/query/queryModes/cases/active/filterBindings/region',
      },
    ]);
  });

  function createCurrencySwitcherFixtures(): {
    card: Record<string, unknown>;
    sales: Record<string, unknown>;
    baseCurrencyFilter: {
      id: string;
      type: string;
      dimension: string;
      label: string;
      selection: { mode: string; required: boolean };
      options: Array<{ value: string; label: string }>;
      default: string[];
    };
  } {
    const currencyBinding = {
      byFilter: { filterId: 'currency', cases: { CNY: 'amt_cny', USD: 'amt_usd' } },
    };
    return {
      card: {
        type: 'metricCard',
        data: { main: 'sales' },
        props: { rows: [{ label: '签约额', valueField: currencyBinding }] },
      },
      sales: {
        fields: {
          amt_cny: { type: 'money', currency: 'CNY', role: 'measure' },
          amt_usd: { type: 'money', currency: 'USD', role: 'measure' },
        },
        source: { type: 'inline', rows: [] },
      },
      baseCurrencyFilter: {
        id: 'currency',
        type: 'dimension',
        dimension: 'currency_code',
        label: '币种',
        selection: { mode: 'single', required: true },
        options: [
          { value: 'CNY', label: '人民币' },
          { value: 'USD', label: '美元' },
        ],
        default: ['CNY'],
      },
    };
  }

  it('enforces segmented buttons for currency switchers in iocHeader without false unconsumed warnings', (): void => {
    const { card, sales, baseCurrencyFilter } = createCurrencySwitcherFixtures();
    const headerDropdownDoc = {
      ...dashboard(sales, { type: 'iocHeader', props: { filterIds: ['currency'] } }, card),
      filters: [baseCurrencyFilter],
    };
    expect(lintPageTables(headerDropdownDoc).warnings).toMatchObject([
      {
        code: 'CURRENCY_FILTER_DROPDOWN_FORBIDDEN',
        path: '/sections/0/components/0/props/filterIds',
      },
    ]);

    const headerTabsDoc = {
      ...dashboard(sales, { type: 'iocHeader', props: { filterIds: ['currency'] } }, card),
      filters: [{ ...baseCurrencyFilter, display: 'tabs' }],
    };
    expect(lintPageTables(headerTabsDoc).warnings).toEqual([]);

    const nonCurrencySelectDoc = {
      ...dashboard(
        sales,
        { type: 'iocHeader', props: { filterIds: ['site'] } },
        {
          type: 'text',
          visibleWhen: { filter: 'site', part: 'values', op: 'containsAny', values: ['国内'] },
          props: { body: 'ok' },
        },
      ),
      filters: [
        {
          id: 'site',
          type: 'dimension',
          dimension: 'site_scope',
          display: 'select',
          options: [
            { value: '国内', label: '国内' },
            { value: '海外', label: '海外' },
          ],
          default: ['国内'],
        },
      ],
    };
    expect(lintPageTables(nonCurrencySelectDoc).warnings).toEqual([]);
  });

  it('enforces segmented buttons for currency switchers in filterGroup', (): void => {
    const { card, sales, baseCurrencyFilter } = createCurrencySwitcherFixtures();
    const groupSelectDoc = {
      ...dashboard(
        sales,
        {
          type: 'filterGroup',
          props: {
            filterId: 'currency',
            display: 'select',
            options: baseCurrencyFilter.options,
          },
        },
        card,
      ),
      filters: [{ id: 'currency', type: 'dimension', dimension: 'currency_code', default: ['CNY'] }],
    };
    expect(lintPageTables(groupSelectDoc).warnings).toMatchObject([
      {
        code: 'CURRENCY_FILTER_DROPDOWN_FORBIDDEN',
        path: '/sections/0/components/0/props/display',
      },
    ]);

    const groupButtonsDoc = {
      ...dashboard(
        sales,
        {
          type: 'filterGroup',
          props: {
            filterId: 'currency',
            display: 'buttons',
            options: baseCurrencyFilter.options,
          },
        },
        card,
      ),
      filters: [{ id: 'currency', type: 'dimension', dimension: 'currency_code', default: ['CNY'] }],
    };
    expect(lintPageTables(groupButtonsDoc).warnings).toEqual([]);
  });
});

it('round-trips diagnostic keys without decoding a literal ~1 twice', (): void => {
  for (const [key, encoded] of [
    ['', ''],
    ['/~', '~1~0'],
    ['~1/~0', '~01~1~00'],
    ['中文//~2', '中文~1~1~02'],
  ] as const) {
    expect(escapePointer(key)).toBe(encoded);
    expect(unescapePointer(encoded)).toBe(key);
  }
});

describe('structured cross-node validation diagnostics and map nameMap lint', (): void => {
  it('keeps builtin map region name sets in lockstep with contracts/metriccanvas/page/map-regions.json', (): void => {
    const contract = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../../contracts/metriccanvas/page/map-regions.json'), 'utf8'),
    ) as { maps: { china: { regions: string[] }; world: { regions: string[] } } };
    expect(CHINA_MAP_REGIONS).toEqual(contract.maps.china.regions);
    expect(WORLD_MAP_REGIONS).toEqual(contract.maps.world.regions);
  });

  it('flags unknown mapChart nameMap target values while passing valid targets', (): void => {
    const invalidDoc = {
      sections: [
        {
          components: [
            {
              type: 'mapChart',
              props: {
                map: 'world',
                nameField: 'region',
                valueField: 'amount',
                nameMap: { 亚太区: 'Asia-Pacific', 中国: 'China' },
              },
            },
          ],
        },
      ],
    };
    expect(lintPageTables(invalidDoc).warnings).toMatchObject([
      {
        code: 'MAP_NAME_MAP_UNKNOWN_TARGET',
        path: '/sections/0/components/0/props/nameMap/亚太区',
        relatedPaths: ['/sections/0/components/0/props/map'],
      },
    ]);

    const validDoc = {
      sections: [
        {
          components: [
            {
              type: 'mapChart',
              props: {
                map: 'china',
                nameField: 'province',
                valueField: 'amount',
                nameMap: { 广东: '广东省', 北京: '北京市' },
              },
            },
          ],
        },
      ],
    };
    expect(lintPageTables(validDoc).warnings).toEqual([]);
  });

  it('emits structured code, relatedPaths and fixOptions for mtime conflict and metricCard rows errors', (): void => {
    const mtimeConflictDoc = {
      schemaVersion: versionPolicy.current,
      id: 'mtime-conflict-check',
      layout: 'dashboard',
      filters: [
        {
          id: 'mtime',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          label: '期间',
          required: true,
          default: { mode: 'month' },
        },
      ],
      dataSources: {
        ds1: {
          fields: {
            region: { type: 'string', role: 'dimension', label: '地区', queryField: '地区' },
            amt: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: { mtime: { target: 'time' } },
              body: {
                dsl_list: [
                  {
                    output_dims: ['地区'],
                    output_metrics: ['金额'],
                    filter: {
                      dims: [],
                      metrics: [],
                      time: { period: 'month', start: '2026-01', end: '2026-06', is_aggregate: 0 },
                    },
                    order: {},
                  },
                ],
              },
            },
          },
        },
      },
      sections: [
        {
          id: 's0',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: { identity: { title: 'Test' }, filterIds: ['mtime'] },
            },
          ],
        },
        {
          id: 's1',
          components: [
            {
              id: 'mc1',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'ds1' },
              props: {
                variant: 'primaryDetail',
                rows: [
                  { label: '主指标1', valueField: 'amt' },
                  { label: '主指标2', valueField: 'amt' },
                ],
              },
            },
          ],
        },
      ],
    };
    const raw = validate(mtimeConflictDoc);
    const errors = enrichSemanticDiagnostics(raw);
    const binding = raw.find(
      (e) => e.path === '/dataSources/ds1/source/query/filterBindings/mtime',
    );
    if (!binding) {
      throw new Error('missing period diagnostic');
    }
    expect(JSON.parse(JSON.stringify(binding))).not.toHaveProperty('code');
    binding.message = '同一时间只能有一个来源';
    expect(enrichSemanticDiagnostics([binding])[0]).toEqual(
      expect.objectContaining({
        code: 'PERIOD_POLICY_TIME_CONFLICT',
        invariantId: 'mtime-binding-vs-dsl-time',
        relatedPaths: ['/dataSources/ds1/source/query/body/dsl_list/0/filter/time'],
      }),
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PERIOD_POLICY_TIME_CONFLICT',
          invariantId: 'mtime-binding-vs-dsl-time',
          path: '/dataSources/ds1/source/query/filterBindings/mtime',
          relatedPaths: ['/dataSources/ds1/source/query/body/dsl_list/0/filter/time'],
        }),
        expect.objectContaining({
          code: 'METRIC_CARD_PRIMARY_DETAIL_ROWS_COUNT',
          invariantId: 'metric-card-variant-rows',
          path: '/sections/1/components/0/props/rows',
        }),
      ]),
    );
  });

  it('selects diagnostic metadata by explicit code even when another rule matches the text', (): void => {
    const unknown = {
      type: 'SCHEMA_ERROR' as const,
      path: '/other',
      code: 'OTHER_RULE',
      message: '期间策略独占 period/start/end',
    };
    const [other, table, range] = enrichSemanticDiagnostics([
      unknown,
      { ...unknown, code: 'TABLE_MULTI_SLOT_MISSING_ROW_KEY' },
      { ...unknown, code: 'NUMBER_RANGE_METRIC_BINDING_CONFLICT', fixOptions: ['keep'] },
    ]);
    expect(other).toEqual(unknown);
    expect(table?.invariantId).toBe('table-multi-slot-row-key');
    expect(range?.invariantId).toBe('number-range-metric-binding');
    expect(range?.fixOptions).toEqual(['keep']);
  });

  it('emits structured code and relatedPaths for iocHeader components and filterIds conflict', (): void => {
    const headerConflictDoc = {
      schemaVersion: versionPolicy.current,
      id: 'header-conflict-check',
      layout: 'dashboard',
      filters: [
        {
          id: 'mtime',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          label: '期间',
          required: true,
          default: { mode: 'month' },
        },
      ],
      dataSources: {},
      sections: [
        {
          id: 's0',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: 'Test' },
                filterIds: ['mtime'],
                components: [{ id: 'p', type: 'periodFilter' }],
              },
            },
          ],
        },
      ],
    };
    const headerErrors = enrichSemanticDiagnostics(validate(headerConflictDoc));
    expect(headerErrors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'IOC_HEADER_COMPONENTS_FILTER_IDS_CONFLICT',
          invariantId: 'ioc-header-components-vs-filter-ids',
          relatedPaths: ['/sections/0/components/0/props/filterIds'],
        }),
        expect.objectContaining({
          code: 'IOC_HEADER_BUILTIN_FILTER_DUPLICATE',
          invariantId: 'ioc-header-builtin-no-duplicate',
          path: '/filters',
        }),
      ]),
    );
  });

  it('flags duplicate titles on single-component sections and single-data-child compositeCards', (): void => {
    const duplicateDoc = {
      layout: 'dashboard',
      sections: [
        {
          id: 'single-sec',
          title: '签约概览',
          components: [{ id: 'c1', type: 'table', props: { title: '签约明细', columns: [] } }],
        },
        {
          id: 'composite-sec',
          components: [
            {
              id: 'cc1',
              type: 'compositeCard',
              props: {
                title: { param: 'card-title' },
                components: [
                  { id: 'fg1', type: 'filterGroup', props: { filterId: 'region' } },
                  { id: 'btn1', type: 'button', props: { label: '重置' } },
                  { id: 'txt1', type: 'text', props: { body: '说明' } },
                  { id: 'bar1', type: 'barChart', props: { title: '区域对比' } },
                ],
              },
            },
          ],
        },
      ],
    };
    const duplicateWarnings = lintPageTables(duplicateDoc).warnings.filter(
      (w): boolean => w.code === 'SECTION_COMPONENT_DUPLICATE_TITLE',
    );
    expect(duplicateWarnings).toMatchObject([
      {
        code: 'SECTION_COMPONENT_DUPLICATE_TITLE',
        path: '/sections/0/components/0/props/title',
        relatedPaths: ['/sections/0/title'],
      },
      {
        code: 'SECTION_COMPONENT_DUPLICATE_TITLE',
        path: '/sections/1/components/0/props/components/3/props/title',
        relatedPaths: ['/sections/1/components/0/props/title'],
      },
    ]);

    const cleanDoc = {
      layout: 'dashboard',
      sections: [
        {
          id: 'multi-sec',
          title: '双图对比',
          components: [
            { id: 'c1', type: 'barChart', props: { title: '图1' } },
            { id: 'c2', type: 'lineChart', props: { title: '图2' } },
          ],
        },
        {
          id: 'blank-title-sec',
          title: '   ',
          components: [{ id: 'c3', type: 'table', props: { title: '仅组件标题', columns: [] } }],
        },
        {
          id: 'composite-multi-data',
          components: [
            {
              id: 'cc2',
              type: 'compositeCard',
              props: {
                title: '多指标卡组',
                components: [
                  { id: 'm1', type: 'metricCard', props: { title: 'A' } },
                  { id: 'm2', type: 'metricCard', props: { title: 'B' } },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(
      lintPageTables(cleanDoc).warnings.filter(
        (w): boolean => w.code === 'SECTION_COMPONENT_DUPLICATE_TITLE',
      ),
    ).toEqual([]);
  });

  it('flags tabContainer placed inside a card section while allowing plain or default sections', (): void => {
    const doc = {
      layout: 'dashboard',
      sections: [
        {
          id: 'bad-tabs',
          container: 'card',
          components: [{ id: 't1', type: 'tabContainer', props: { tabs: [] } }],
        },
        {
          id: 'plain-tabs',
          container: 'plain',
          components: [{ id: 't2', type: 'tabContainer', props: { tabs: [] } }],
        },
        {
          id: 'default-tabs',
          components: [{ id: 't3', type: 'tabContainer', props: { tabs: [] } }],
        },
      ],
    };
    expect(lintPageTables(doc).warnings).toMatchObject([
      {
        code: 'TAB_CONTAINER_IN_CARD_SECTION',
        path: '/sections/0/components/0',
        relatedPaths: ['/sections/0/container'],
      },
    ]);
  });

  it('flags metricCard mixed with charts or tables inside a dashboard card section', (): void => {
    const mixedDashboard = {
      layout: 'dashboard',
      sections: [
        {
          id: 'mixed-sec',
          container: 'card',
          components: [
            { id: 'kpi', type: 'metricCard', props: {} },
            { id: 'chart', type: 'barChart', props: {} },
          ],
        },
        {
          id: 'plain-sec',
          container: 'plain',
          components: [
            { id: 'kpi2', type: 'metricCard', props: {} },
            { id: 'tbl', type: 'table', props: {} },
          ],
        },
      ],
    };
    expect(
      lintPageTables(mixedDashboard).warnings.filter(
        (w): boolean => w.code === 'KPI_MIXED_WITH_TALL_COMPONENT_IN_CARD',
      ),
    ).toMatchObject([
      {
        code: 'KPI_MIXED_WITH_TALL_COMPONENT_IN_CARD',
        path: '/sections/0/components',
        relatedPaths: ['/sections/0/container'],
      },
    ]);

    const reportDoc = { ...mixedDashboard, layout: 'report' };
    expect(
      lintPageTables(reportDoc).warnings.filter(
        (w): boolean => w.code === 'KPI_MIXED_WITH_TALL_COMPONENT_IN_CARD',
      ),
    ).toEqual([]);
  });

  it('flags china mapChart bound to a main dataSource with rowFilter.in === region-dept', (): void => {
    const doc = {
      layout: 'dashboard',
      filters: [{ id: 'region', type: 'dimension', hierarchy: [{ id: 'a' }, { id: 'b' }] }],
      dataSources: {
        provDs: {
          rowFilter: [{ field: 'province', in: 'region-dept' }],
          source: { type: 'inline', rows: [] },
        },
        repDs: {
          rowFilter: [{ field: 'office', in: 'rep-office' }],
          source: { type: 'inline', rows: [] },
        },
      },
      sections: [
        {
          id: 'maps',
          components: [
            { id: 'cn-bad', type: 'mapChart', data: { main: 'provDs' }, props: { map: 'china' } },
            { id: 'world-ok', type: 'mapChart', data: { main: 'provDs' }, props: { map: 'world' } },
            { id: 'cn-ok', type: 'mapChart', data: { main: 'repDs' }, props: { map: 'china' } },
          ],
        },
      ],
    };
    const findings = lintPageTables(doc).warnings.filter(
      (w): boolean => w.code === 'CHINA_MAP_REGION_DEPT_ROW_FILTER',
    );
    expect(findings).toMatchObject([
      {
        code: 'CHINA_MAP_REGION_DEPT_ROW_FILTER',
        path: '/sections/0/components/0/data/main',
        relatedPaths: ['/dataSources/provDs/rowFilter/0/in', '/sections/0/components/0/props/map'],
      },
    ]);
  });

  it('flags local-paged tables with pageSize >= 10 and cramped explicit height < 620', (): void => {
    const doc = {
      layout: 'dashboard',
      sections: [
        {
          id: 'tables',
          components: [
            {
              id: 'cramped-explicit',
              type: 'table',
              props: { pagination: { mode: 'local', pageSize: 10 }, height: 619 },
            },
            {
              id: 'cramped-default-size',
              type: 'table',
              props: { pagination: { mode: 'local' }, height: 420 },
            },
            {
              id: 'tall-enough',
              type: 'table',
              props: { pagination: { mode: 'local', pageSize: 10 }, height: 620 },
            },
            {
              id: 'small-page',
              type: 'table',
              props: { pagination: { mode: 'local', pageSize: 8 }, height: 400 },
            },
            {
              id: 'query-paged',
              type: 'table',
              props: { pagination: { mode: 'query' }, height: 400 },
            },
            {
              id: 'auto-height',
              type: 'table',
              props: { pagination: { mode: 'local', pageSize: 20 } },
            },
          ],
        },
      ],
    };
    const findings = lintPageTables(doc).warnings.filter(
      (w): boolean => w.code === 'LOCAL_PAGED_TABLE_CRAMPED_HEIGHT',
    );
    expect(findings).toMatchObject([
      {
        code: 'LOCAL_PAGED_TABLE_CRAMPED_HEIGHT',
        path: '/sections/0/components/0/props/height',
        relatedPaths: ['/sections/0/components/0/props/pagination'],
      },
      {
        code: 'LOCAL_PAGED_TABLE_CRAMPED_HEIGHT',
        path: '/sections/0/components/1/props/height',
        relatedPaths: ['/sections/0/components/1/props/pagination'],
      },
    ]);
  });

  it('flags report-only rankingCard and rankingDetailCard in dashboard layout but allows them in report', (): void => {
    const sections = [
      {
        id: 'rank',
        components: [
          { id: 'r1', type: 'rankingCard', props: {} },
          {
            id: 'tabs',
            type: 'tabContainer',
            props: {
              tabs: [
                {
                  id: 't1',
                  components: [{ id: 'r2', type: 'rankingDetailCard', props: {} }],
                },
              ],
            },
          },
        ],
      },
    ];
    expect(
      lintPageTables({ layout: 'dashboard', sections }).warnings.filter(
        (w): boolean => w.code === 'DASHBOARD_REPORT_ONLY_RANKING_CARD',
      ),
    ).toMatchObject([
      {
        code: 'DASHBOARD_REPORT_ONLY_RANKING_CARD',
        path: '/sections/0/components/0/type',
        relatedPaths: ['/layout'],
      },
      {
        code: 'DASHBOARD_REPORT_ONLY_RANKING_CARD',
        path: '/sections/0/components/1/props/tabs/0/components/0/type',
        relatedPaths: ['/layout'],
      },
    ]);

    expect(
      lintPageTables({ layout: 'report', sections }).warnings.filter(
        (w): boolean => w.code === 'DASHBOARD_REPORT_ONLY_RANKING_CARD',
      ),
    ).toEqual([]);
  });

  it('flags mapChart bound to query with empty output_metrics while allowing metrics or constant value', (): void => {
    const emptyMetricsDoc = {
      layout: 'dashboard',
      dataSources: {
        'map-empty': {
          fields: { p: { type: 'string', role: 'dimension', label: '省份', queryField: '省份' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [{ output_dims: ['省份'], output_metrics: [], filter: { dims: [], metrics: [] } }],
              },
            },
          },
        },
        'map-ok': {
          fields: {
            p: { type: 'string', role: 'dimension', label: '省份', queryField: '省份' },
            amt: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  { output_dims: ['省份'], output_metrics: ['金额'], filter: { dims: [], metrics: [] } },
                ],
              },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'bad-map',
              type: 'mapChart',
              data: { main: 'map-empty' },
              props: { map: 'china', nameField: 'p', valueField: 'p' },
            },
            {
              id: 'good-map',
              type: 'mapChart',
              data: { main: 'map-ok' },
              props: { map: 'china', nameField: 'p', valueField: 'amt' },
            },
            {
              id: 'const-map',
              type: 'mapChart',
              data: { main: 'map-empty' },
              props: { map: 'china', nameField: 'p', value: 1 },
            },
          ],
        },
      ],
    };
    const warnings = lintPageTables(emptyMetricsDoc).warnings.filter(
      (w): boolean => w.code === 'MAP_QUERY_EMPTY_OUTPUT_METRICS',
    );
    expect(warnings).toMatchObject([
      {
        code: 'MAP_QUERY_EMPTY_OUTPUT_METRICS',
        path: '/sections/0/components/0/props/valueField',
        relatedPaths: ['/dataSources/map-empty/source/query/body/dsl_list/0/output_metrics'],
      },
    ]);
  });

  it('synthesizes generic union skeletons from schema, suggests common aliases, and stops mislabeling timeRange default as array', (): void => {
    const timeFilterDoc = {
      schemaVersion: versionPolicy.current,
      id: 'time-default-trap',
      layout: 'dashboard',
      filters: [
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          label: '时间',
          default: { point: '2026-08', unit: 'month' },
        },
      ],
      dataSources: {},
      sections: [
        {
          id: 's1',
          components: [{ id: 'n1', type: 'text', layout: { span: 12 }, props: { body: 'ok' } }],
        },
      ],
    };
    const timeEnriched = enrichSemanticDiagnostics(parsePage(timeFilterDoc).errors);
    expect(timeEnriched.some((e): boolean => e.code === 'FILTER_DEFAULT_MUST_BE_ARRAY')).toBe(false);
    expect(
      timeEnriched.some(
        (e): boolean =>
          e.code === 'UNION_MISMATCH' &&
          (e.fixOptions?.some((f): boolean => f.includes('{"mode":"year"}')) ?? false) &&
          (e.fixOptions?.some((f): boolean => f.includes('{"from":"<string>","to":"<string>"}')) ??
            false),
      ),
    ).toBe(true);

    const tabDoc = {
      schemaVersion: versionPolicy.current,
      id: 'tab-shape-trap',
      layout: 'dashboard',
      dataSources: {},
      sections: [
        {
          id: 's1',
          container: 'plain',
          components: [
            {
              id: 'tabs',
              type: 'tabContainer',
              layout: { span: 12 },
              props: { tabs: [{ id: 't1', label: '概览', table: {} }] },
            },
          ],
        },
      ],
    };
    const tabErrors = parsePage(tabDoc).errors;
    expect(
      tabErrors.some(
        (e): boolean =>
          e.code === 'UNKNOWN_FIELD' &&
          (e.fixOptions?.some((f): boolean => f.includes('"components"')) ?? false),
      ),
    ).toBe(true);
    expect(
      tabErrors.some(
        (e): boolean =>
          e.code === 'UNION_MISMATCH' &&
          (e.fixOptions?.some((f): boolean => f.includes('"components":[')) ?? false),
      ),
    ).toBe(true);

    const rowDoc = {
      schemaVersion: versionPolicy.current,
      id: 'row-title-trap',
      layout: 'dashboard',
      dataSources: {
        ds: {
          fields: { v: { type: 'number', role: 'measure', label: '值' } },
          source: { type: 'inline', rows: [{ v: 1 }] },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'm1',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'ds' },
              props: { variant: 'primaryDetail', rows: [{ title: '签约额', valueField: 'v' }] },
            },
          ],
        },
      ],
    };
    expect(
      parsePage(rowDoc).errors.some(
        (e): boolean =>
          e.code === 'UNKNOWN_FIELD' &&
          (e.fixOptions?.some((f): boolean => f.includes('"label"')) ?? false),
      ),
    ).toBe(true);

    const mappingEnriched = enrichSemanticDiagnostics([
      {
        type: 'QUERY_MAPPING_ERROR',
        path: '/dataSources/s1/fields/amt/queryField',
        message: 'queryField 金额 不在 DQE 输出字段中',
      },
    ]);
    expect(mappingEnriched[0]?.fixOptions?.[0]).toContain('fieldMappings');
  });

  it('distinguishes missing outputs from missing mappings without overwriting caller guidance', (): void => {
    const path = '/dataSources/s1/source/query/queryModes/cases/contracts/fieldMappings';
    const message = 'queryField 金额 不在 DQE 输出字段中';
    const errors = enrichSemanticDiagnostics([
      { type: 'QUERY_MAPPING_ERROR', path: path + '/amt', message },
      { type: 'QUERY_MAPPING_ERROR', path, message: 'DQE 输出字段 金额 缺少显式 queryField 映射' },
      { type: 'SCHEMA_ERROR', path, message: 'fieldMappings缺少页面字段:amt' },
      { type: 'QUERY_MAPPING_ERROR', path: path + '/amt', message, fixOptions: ['已有提示'] },
    ]);
    expect(errors[0]?.fixOptions?.[0]).toContain('原样追加');
    expect(errors[0]?.fixOptions?.[0]).toContain('输出固定');
    expect(errors[1]?.fixOptions?.[0]).toContain('保留该输出');
    expect(errors[2]?.fixOptions?.[0]).toContain('保留根字段');
    expect(errors[3]?.fixOptions).toEqual(['已有提示']);
  });

  describe('Wave 1: chartOption JIT diagnostics, two-tier enrichment, and chart/filter semantic lint', (): void => {
    it('emits structured code, hint, and two-tier fixOptions for all chartOption error categories', (): void => {
      const titleErrs = chartOptionErrorsFor(
        'barChart',
        { series: [{ field: 'amt', label: '金额' }], echartsOption: { title: { text: '标题' } } },
        '/sections/0/components/0/props/echartsOption',
      );
      expect(titleErrs).toEqual([
        expect.objectContaining({
          type: 'CHART_OPTION_ERROR',
          code: 'CHART_OPTION_UNSUPPORTED_ROOT',
          path: '/sections/0/components/0/props/echartsOption/title',
          hint: expect.stringContaining('props.title'),
          allowedValues: expect.arrayContaining(['color', 'grid', 'legend', 'series', 'stateAnimation']),
          fixOptions: [
            '删除 echartsOption.title，改在组件顶层 props.title 声明标题',
            '或移除标题由所属分区 title 承接',
          ],
        }),
      ]);
      expect(titleErrs[0]?.allowedValues).toHaveLength(17);

      const otherRootErrs = chartOptionErrorsFor(
        'lineChart',
        { series: [{ field: 'amt', label: '金额' }], echartsOption: { polar: {} } },
        '/props/echartsOption',
      );
      expect(otherRootErrs[0]).toEqual(
        expect.objectContaining({
          type: 'CHART_OPTION_ERROR',
          code: 'CHART_OPTION_UNSUPPORTED_ROOT',
          fixOptions: [expect.stringContaining('17 个呈现根入口'), expect.any(String)],
        }),
      );

      const forbiddenCases: Array<[Record<string, unknown>, string, string]> = [
        [{ series: [{ markLine: { data: [] } }] }, 'props.series[]', '常量参考线'],
        [{ series: [{ yAxisIndex: 1 }] }, 'props.dualAxis: true', 'axis'],
        [{ series: [{ stack: 'total' }] }, 'props.stacked: true', 'stackOrder'],
        [{ tooltip: { valueFormatter: 'x' } }, 'props.series[].format', 'defaultFormat'],
        [{ series: [{ data: [1, 2] }] }, 'data.main', 'props.series[]'],
        [{ series: [{ silent: true }] }, '直接删除', 'silent'],
        [{ tooltip: { extraCssText: 'color:red' } }, '删除禁用键', 'extraCssText'],
      ];
      for (const [option, primaryNeedle, secondaryNeedle] of forbiddenCases) {
        const errs = chartOptionErrorsFor(
          'barChart',
          { series: [{ field: 'amt', label: '金额' }], echartsOption: option },
          '/props/echartsOption',
        );
        const forbidden = errs.find((e): boolean => e.code === 'CHART_OPTION_FORBIDDEN_KEY');
        expect(forbidden).toBeDefined();
        expect(forbidden?.type).toBe('CHART_OPTION_ERROR');
        expect(forbidden?.hint).toBeTruthy();
        expect(forbidden?.fixOptions).toHaveLength(2);
        expect(forbidden?.fixOptions?.[0]).toContain(primaryNeedle);
        expect(`${forbidden?.fixOptions?.[0] ?? ''} ${forbidden?.hint ?? ''}`).toContain(secondaryNeedle);
      }

      const protectedErrs = chartOptionErrorsFor(
        'barChart',
        {
          series: [{ field: 'amt', label: '金额' }],
          echartsOption: { series: [{ type: 'line', name: 'x', id: 's0' }], xAxis: { type: 'value' } },
        },
        '/props/echartsOption',
      );
      expect(protectedErrs.filter((e): boolean => e.code === 'CHART_OPTION_PROTECTED_KEY')).toHaveLength(4);
      for (const err of protectedErrs) {
        expect(err.fixOptions).toHaveLength(2);
      }

      const overflowErrs = chartOptionErrorsFor(
        'barChart',
        {
          series: [{ field: 'amt', label: '金额' }],
          echartsOption: { series: [{}, {}], yAxis: [{}, {}] },
        },
        '/props/echartsOption',
      );
      expect(overflowErrs.map((e): string | undefined => e.code)).toEqual([
        'CHART_OPTION_COLLECTION_OVERFLOW',
        'CHART_OPTION_COLLECTION_OVERFLOW',
      ]);
      expect(overflowErrs[0]?.fixOptions).toHaveLength(2);

      const pieErrs = chartOptionErrorsFor(
        'pieChart',
        { echartsOption: { grid: { bottom: 20 }, xAxis: {}, yAxis: {} } },
        '/props/echartsOption',
      );
      expect(pieErrs.find((e): boolean => e.code === 'CHART_OPTION_PIE_NO_GRID')?.fixOptions?.[0]).toContain(
        'echartsOption.series[0].center / radius',
      );
      const pieAxisErrs = pieErrs.filter(
        (e): boolean => e.code === 'CHART_OPTION_NO_EXTENSIBLE_COLLECTION',
      );
      expect(pieAxisErrs).toHaveLength(2);
      expect(pieAxisErrs[0]?.fixOptions?.[0]).toContain('echartsOption.series[0].center / radius');

      const securityErrs = chartOptionErrorsFor(
        'lineChart',
        {
          series: [{ field: 'amt', label: '金额' }],
          echartsOption: {
            tooltip: { formatter: '<b>{b}</b>' },
            legend: { formatter: '{name}' },
            textStyle: { fontFamily: 'Arial;color:red' },
            series: [{ symbol: 'image://https://example.org/icon.png', labelLayout: 'bad' }],
            animationDuration: 'fast',
          },
        },
        '/props/echartsOption',
      );
      expect(securityErrs.map((e): string | undefined => e.code)).toEqual(
        expect.arrayContaining([
          'CHART_OPTION_HTML_TOOLTIP',
          'CHART_OPTION_INVALID_FORMATTER',
          'CHART_OPTION_UNSAFE_VALUE',
          'CHART_OPTION_INVALID_TYPE',
        ]),
      );
      for (const err of securityErrs) {
        expect(err.hint).toBeTruthy();
        expect(err.fixOptions).toHaveLength(2);
      }

      expect(
        chartOptionErrorsFor(
          'barChart',
          {
            series: [{ field: 'amt', label: '金额' }],
            echartsOption: { color: ['#2563EB'], grid: { bottom: 44 }, legend: { bottom: 0 } },
          },
          '/props/echartsOption',
        ),
      ).toEqual([]);
      expect(
        chartOptionErrors({
          schemaVersion: '5.4',
          sections: [{ components: [{ id: 'c', type: 'table', props: { echartsOption: {} } }] }],
        }).every((e): boolean => e.code === 'CHART_OPTION_INVALID_TYPE' && (e.fixOptions?.length ?? 0) === 2),
      ).toBe(true);
    });

    it('provides two-tier [primary, fallback] fixOptions across all semantic diagnostic codes and chart option fallback', (): void => {
      for (const code of SEMANTIC_DIAGNOSTIC_CODES) {
        const enriched = enrichSemanticDiagnostic({
          type: 'SCHEMA_ERROR',
          code,
          path: '/dataSources/ds1/source/query/filterBindings/mtime',
          message: '',
        });
        expect(enriched.fixOptions?.length, code).toBeGreaterThanOrEqual(2);
      }

      const defaultArray = enrichSemanticDiagnostic({
        type: 'SCHEMA_ERROR',
        path: '/filters/0/default',
        expected: 'array',
        message: 'expected array',
      });
      expect(defaultArray.code).toBe('FILTER_DEFAULT_MUST_BE_ARRAY');
      expect(defaultArray.fixOptions).toHaveLength(2);

      const branchMapping = enrichSemanticDiagnostics([
        {
          type: 'QUERY_MAPPING_ERROR',
          path: '/dataSources/s1/source/query/queryModes/cases/a/fieldMappings/amt',
          message: 'queryField 金额 不在 DQE 输出字段中',
        },
        {
          type: 'QUERY_MAPPING_ERROR',
          path: '/dataSources/s1/source/query/queryModes/cases/a/fieldMappings',
          message: 'DQE 输出字段 金额 缺少显式 queryField 映射',
        },
        {
          type: 'QUERY_MAPPING_ERROR',
          path: '/dataSources/s1/fields/amt/queryField',
          message: 'queryField 金额 不在 DQE 输出字段中',
        },
        {
          type: 'SCHEMA_ERROR',
          path: '/dataSources/s1/source/query/queryModes/cases/a/fieldMappings',
          message: 'fieldMappings缺少页面字段:amt',
        },
      ]);
      for (const item of branchMapping) {
        expect(item.fixOptions).toHaveLength(2);
      }

      const bareChartErr = enrichSemanticDiagnostic({
        type: 'CHART_OPTION_ERROR',
        path: '/sections/0/components/0/props/echartsOption/title',
        message: '不支持的 ECharts 根入口：title',
      });
      expect(bareChartErr.code).toBe('CHART_OPTION_ERROR');
      expect(bareChartErr.fixOptions).toHaveLength(2);

      const alreadyEnrichedChartErr = enrichSemanticDiagnostic({
        type: 'CHART_OPTION_ERROR',
        code: 'CHART_OPTION_UNSUPPORTED_ROOT',
        path: '/sections/0/components/0/props/echartsOption/title',
        message: '不支持的 ECharts 根入口：title',
        fixOptions: ['keep-1', 'keep-2'],
      });
      expect(alreadyEnrichedChartErr.fixOptions).toEqual(['keep-1', 'keep-2']);
    });

    it('lints lineChart series.axis, single-series dualAxis, legend/grid overlap, and >=10x scale disparity', (): void => {
      const badChartsDoc = {
        layout: 'dashboard',
        dataSources: {
          dsScale: {
            fields: {
              month: { type: 'string', role: 'dimension', label: '月份' },
              revenue: { type: 'number', role: 'measure', label: '签约额', unit: '元' },
              rate: { type: 'number', role: 'measure', label: '完成率', unit: '%' },
            },
            source: {
              type: 'inline',
              rows: [
                { month: '2026-01', revenue: 120000, rate: 0.85 },
                { month: '2026-02', revenue: 150000, rate: 0.92 },
              ],
            },
          },
        },
        sections: [
          {
            id: 's1',
            components: [
              {
                id: 'line-bad',
                type: 'lineChart',
                data: { main: 'dsScale' },
                props: {
                  xField: 'month',
                  dualAxis: true,
                  series: [{ field: 'revenue', label: '签约额', axis: 'secondary' }],
                  echartsOption: { legend: { bottom: 0 } },
                },
              },
              {
                id: 'bar-scale',
                type: 'barChart',
                data: { main: 'dsScale' },
                props: {
                  categoryField: 'month',
                  series: [
                    { field: 'revenue', label: '签约额' },
                    { field: 'rate', label: '完成率' },
                  ],
                  echartsOption: { legend: { right: 8, top: 'middle' } },
                },
              },
            ],
          },
        ],
      };
      const badReport = lintPageTables(badChartsDoc);
      expect(badReport.ok).toBe(false);
      expect(badReport.warnings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'CHART_LINE_SERIES_AXIS_IGNORED',
            path: '/sections/0/components/0/props/series/0/axis',
            fixOptions: [expect.any(String), expect.any(String)],
          }),
          expect.objectContaining({
            code: 'CHART_DUAL_AXIS_SINGLE_SERIES',
            path: '/sections/0/components/0/props/dualAxis',
            fixOptions: [expect.any(String), expect.any(String)],
          }),
          expect.objectContaining({
            code: 'CHART_ECHARTS_LEGEND_GRID_OVERLAP',
            path: '/sections/0/components/0/props/echartsOption/legend',
            fixOptions: [expect.stringContaining('page.normalize'), expect.any(String)],
          }),
          expect.objectContaining({
            code: 'CHART_ECHARTS_LEGEND_GRID_OVERLAP',
            path: '/sections/0/components/1/props/echartsOption/legend',
            fixOptions: [expect.stringContaining('"right"'), expect.any(String)],
          }),
          expect.objectContaining({
            code: 'CHART_SERIES_SCALE_DISPARITY',
            path: '/sections/0/components/1/props/series',
            relatedPaths: ['/dataSources/dsScale'],
            fixOptions: [expect.stringContaining('dualAxis: true'), expect.stringContaining('table')],
          }),
        ]),
      );

      const cleanChartsDoc = {
        layout: 'dashboard',
        dataSources: {
          dsClean: {
            fields: {
              month: { type: 'string', role: 'dimension', label: '月份' },
              a: { type: 'number', role: 'measure', label: '指标A', unit: '元' },
              b: { type: 'number', role: 'measure', label: '指标B', unit: '元' },
              rate: { type: 'number', role: 'measure', label: '完成率', unit: '%' },
            },
            source: {
              type: 'inline',
              rows: [
                { month: '2026-01', a: 100, b: 30, rate: 0.85 },
                { month: '2026-02', a: 120, b: 40, rate: 0.92 },
              ],
            },
          },
        },
        sections: [
          {
            id: 's1',
            components: [
              {
                id: 'bar-dual-ok',
                type: 'barChart',
                data: { main: 'dsClean' },
                props: {
                  categoryField: 'month',
                  dualAxis: true,
                  series: [
                    { field: 'a', label: '指标A', axis: 'primary' },
                    { field: 'rate', label: '完成率', axis: 'secondary' },
                  ],
                  echartsOption: {
                    legend: { top: null, bottom: 0, left: 'center' },
                    grid: { bottom: 44 },
                  },
                },
              },
              {
                id: 'line-ok',
                type: 'lineChart',
                data: { main: 'dsClean' },
                props: {
                  xField: 'month',
                  series: [
                    { field: 'a', label: '指标A' },
                    { field: 'b', label: '指标B' },
                  ],
                  echartsOption: { legend: { show: false, bottom: 0 } },
                },
              },
            ],
          },
        ],
      };
      expect(lintPageTables(cleanChartsDoc).warnings).toEqual([]);
    });

    it('lints hidden filterGroup missing binding.when (advisory) and fixed-month periodPolicy on non-trend queries (warning)', (): void => {
      const baseFilters = [
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          label: '期间',
          required: true,
          default: { mode: 'month' },
        },
        {
          id: 'region',
          type: 'dimension',
          dimension: 'region',
          label: '区域',
          options: [{ label: '华东', value: '华东' }],
        },
        {
          id: 'channel',
          type: 'dimension',
          dimension: 'channel',
          label: '渠道',
          options: [
            { label: '直销', value: '直销' },
            { label: '伙伴', value: '伙伴' },
          ],
        },
      ];
      const baseDataSources = {
        kpiNonTrend: {
          fields: {
            region: { type: 'string', role: 'dimension', label: '区域', queryField: '区域' },
            amt: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: {
                period: { target: 'time', periodPolicy: { kind: 'fixed', period: 'month' } },
                region: { target: 'dimension', queryField: '区域' },
                channel: { target: 'dimension', queryField: '渠道' },
              },
              body: {
                dsl_list: [
                  {
                    output_dims: ['区域'],
                    output_metrics: ['金额'],
                    filter: { dims: [], metrics: [], time: { is_aggregate: 0 } },
                    order: {},
                  },
                ],
              },
            },
          },
        },
        monthlyTrend: {
          fields: {
            month: { type: 'string', role: 'dimension', label: '月份', queryField: '月份' },
            amt: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: {
                period: { target: 'time', periodPolicy: { kind: 'fixed', period: 'month' } },
              },
              body: {
                dsl_list: [
                  {
                    output_dims: ['月份'],
                    output_metrics: ['金额'],
                    filter: { dims: [], metrics: [], time: { is_aggregate: 0 } },
                    order: {},
                  },
                ],
              },
            },
          },
        },
      };
      const flaggedDoc = {
        layout: 'dashboard',
        filters: baseFilters,
        dataSources: baseDataSources,
        sections: [
          {
            id: 's0',
            components: [
              {
                id: 'fg-channel',
                type: 'filterGroup',
                visibleWhen: { filter: 'region', part: 'values', op: 'isNotEmpty' },
                props: { filterId: 'channel' },
              },
            ],
          },
        ],
      };
      const flaggedReport = lintPageTables(flaggedDoc);
      expect(flaggedReport.warnings).toMatchObject([
        {
          code: 'PERIOD_FIXED_MONTH_UNDER_PERIOD_FILTER',
          path: '/dataSources/kpiNonTrend/source/query/filterBindings/period/periodPolicy',
          fixOptions: [expect.stringContaining('删除'), expect.stringContaining('保留')],
        },
      ]);
      expect(flaggedReport.advisories).toEqual([
        expect.objectContaining({
          severity: 'advisory',
          code: 'FILTER_HIDDEN_WITHOUT_BINDING_WHEN',
          path: '/sections/0/components/0/visibleWhen',
          relatedPaths: ['/dataSources/kpiNonTrend/source/query/filterBindings/channel'],
          fixOptions: [expect.stringContaining('隐藏即暂停查询'), expect.stringContaining('隐藏仍保留过滤')],
        }),
      ]);

      const syncedDoc = structuredClone(flaggedDoc);
      delete (
        syncedDoc.dataSources.kpiNonTrend.source.query.filterBindings.period as {
          periodPolicy?: unknown;
        }
      ).periodPolicy;
      Object.assign(syncedDoc.dataSources.kpiNonTrend.source.query.filterBindings.channel, {
        when: { filter: 'region', part: 'values', op: 'isNotEmpty' },
      });
      const syncedReport = lintPageTables(syncedDoc);
      expect(syncedReport.warnings).toEqual([]);
      expect(syncedReport.advisories).toBeUndefined();
    });
  });
});
