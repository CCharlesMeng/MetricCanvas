import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import groupedParamsPage from '../fixtures/contract-valid/grouped-params-page.json';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import { parsePage } from '../src/validate';
import { runValidateCli, type ValidateJsonOutput } from '../src/validate-cli';
import { validate } from '../src';
import { ERROR_TYPES } from '../src/errors';

describe('structured-diagnostics', () => {
function cloneDoc<T>(doc: T): T {
  return structuredClone(doc);
}

function assertNoUnionNoise(errors: Array<{ code?: string; message: string }>): void {
  expect(errors.some((error) => error.code === 'UNION_MISMATCH')).toBe(false);
  expect(errors.some((error) => /oneOf|anyOf/.test(error.message))).toBe(false);
}

describe('机器可读结构化诊断字段 (TypedError)', () => {
  it('覆盖 required / additionalProperties / enum / type / minItems / minimum / pattern 诊断字段', () => {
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

    const badSpanDoc = cloneDoc(inlineReport) as Record<string, any>;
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

    const badTypeDoc = cloneDoc(inlineReport) as Record<string, any>;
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

  it('序列化 JSON 不包含 undefined 可选键', () => {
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

describe('判别联合与形状联合收敛 (component / filterDeclaration / pageParam / fieldBinding)', () => {
  it('component 未知判别值输出单条 INVALID_DISCRIMINATOR 且无 sibling 噪声', () => {
    const doc = cloneDoc(inlineReport) as Record<string, any>;
    doc.sections[0].components[1].type = 'metricCardTypo';
    const before = JSON.stringify(doc);

    const errors = parsePage(doc).errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toEqual(
      expect.objectContaining({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/1/type',
        code: 'INVALID_DISCRIMINATOR',
        allowedValues: expect.arrayContaining(['metricCard', 'barChart', 'table', 'tabContainer']),
        hint: expect.stringContaining('metricCard'),
      }),
    );
    assertNoUnionNoise(errors);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('component 已知类型内字段拼写错误或缺失必填项仅报该分支错误（含 detailViews）', () => {
    const doc = cloneDoc(inlineReport) as Record<string, any>;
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

    const detailDoc = cloneDoc(inlineReport) as Record<string, any>;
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

  it('filterDeclaration 未知类型与已知类型内字段错误均无 sibling 噪声', () => {
    const unknownFilterDoc = cloneDoc(queryDashboard) as Record<string, any>;
    unknownFilterDoc.filters[0].type = 'dropdown';
    const unknownErrors = parsePage(unknownFilterDoc).errors;
    expect(unknownErrors).toHaveLength(1);
    expect(unknownErrors[0]).toEqual(
      expect.objectContaining({
        path: '/filters/0/type',
        code: 'INVALID_DISCRIMINATOR',
        allowedValues: ['dimension', 'timeRange', 'timePoint', 'boolean', 'numberRange', 'search'],
      }),
    );
    assertNoUnionNoise(unknownErrors);

    const badPropDoc = cloneDoc(queryDashboard) as Record<string, any>;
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

  it('pageParam 旧数组形态按容器形状与 type 收敛', () => {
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

  it('pageParam 分组形态（query.dimensions / query.times / display）错误无 params anyOf 噪声', () => {
    const dimTypoDoc = cloneDoc(groupedParamsPage) as Record<string, any>;
    dimTypoDoc.params.query.dimensions[0].dimName = '区域';
    const dimErrors = parsePage(dimTypoDoc).errors;
    expect(dimErrors).toEqual([
      expect.objectContaining({
        path: '/params/query/dimensions/0/dimName',
        code: 'UNKNOWN_FIELD',
      }),
    ]);
    assertNoUnionNoise(dimErrors);

    const timeMissingDoc = cloneDoc(groupedParamsPage) as Record<string, any>;
    delete timeMissingDoc.params.query.times[0].granularity;
    const timeErrors = parsePage(timeMissingDoc).errors;
    expect(timeErrors).toEqual([
      expect.objectContaining({
        path: '/params/query/times/0/granularity',
        code: 'MISSING_REQUIRED_FIELD',
      }),
    ]);
    assertNoUnionNoise(timeErrors);

    const displayBadTypeDoc = cloneDoc(groupedParamsPage) as Record<string, any>;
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

  it('fieldBinding 按运行时形态收敛（string / static object / byFilter / 非法类型）', () => {
    const badStringDoc = cloneDoc(inlineReport) as Record<string, any>;
    badStringDoc.sections[0].components[1].props.rows[0].valueField = '123bad';
    const stringErrors = parsePage(badStringDoc).errors;
    expect(stringErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/1/props/rows/0/valueField',
        code: 'PATTERN_MISMATCH',
      }),
    ]);
    assertNoUnionNoise(stringErrors);

    const badStaticDoc = cloneDoc(inlineReport) as Record<string, any>;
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

    const badFormatDoc = cloneDoc(inlineReport) as Record<string, any>;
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

    const badByFilterDoc = cloneDoc(inlineReport) as Record<string, any>;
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

    const badTypeDoc = cloneDoc(inlineReport) as Record<string, any>;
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

describe('嵌套容器子组件收敛与既有引导错误保持', () => {
  it('tabContainer（components[] 与旧 component）子组件错误无 tabItem/tabContent 噪声且保留引导错误', () => {
    const multiDoc = cloneDoc(inlineReport) as Record<string, any>;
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

    const legacySingleDoc = cloneDoc(inlineReport) as Record<string, any>;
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

    const guidedTabDoc = cloneDoc(multiDoc);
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

  it('compositeCard 子组件错误无 compositeCardChild 噪声且保留白名单/纯容器引导错误', () => {
    const validTypeBadProp = cloneDoc(inlineReport) as Record<string, any>;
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

    const disallowedChild = cloneDoc(validTypeBadProp);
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

describe('validate-cli --json 透传结构化诊断字段', () => {
  it('在 JSON 输出中保留 code / expected / allowedValues / hint 且省略未定义键', () => {
    const dir = mkdtempSync(join(tmpdir(), 'structured-diag-cli-'));
    try {
      const badDoc = { ...cloneDoc(inlineReport), layout: 'kiosk' };
      writeFileSync(join(dir, 'bad.json'), JSON.stringify(badDoc), 'utf8');
      const out: string[] = [];
      const err: string[] = [];
      const code = runValidateCli(['--json', 'bad.json'], {
        cwd: dir,
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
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

describe('error-types', () => {
describe('ERROR_TYPES 闭集与字段契约错误分类', () => {
  it('ERROR_TYPES 闭集完整且与跨语言契约快照一致', () => {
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

  it('inline 数据行违背结果字段契约时发射 FIELD_CONTRACT_ERROR', () => {
    const document = structuredClone(inlineReport) as Record<string, any>;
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

  it('query 内嵌初始行缺少映射字段时发射 FIELD_CONTRACT_ERROR', () => {
    const document = structuredClone(queryDashboard) as Record<string, any>;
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

  it('静态结构、图表配置、查询映射与筛选绑定分别发射对应错误类型', () => {
    // SCHEMA_ERROR
    expect(validate({ ...structuredClone(inlineReport), id: 'Invalid ID!' })).toContainEqual(
      expect.objectContaining({ type: 'SCHEMA_ERROR', path: '/id' }),
    );

    // QUERY_MAPPING_ERROR
    const badMapping = structuredClone(queryDashboard) as Record<string, any>;
    badMapping.dataSources.sales.fields.region.queryField = 'nonexistent_output';
    expect(validate(badMapping)).toContainEqual(
      expect.objectContaining({
        type: 'QUERY_MAPPING_ERROR',
        path: '/dataSources/sales/fields/region/queryField',
      }),
    );

    // FILTER_BINDING_ERROR
    const badFilter = structuredClone(queryDashboard) as Record<string, any>;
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
    const badChart = structuredClone(inlineReport) as Record<string, any>;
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

describe('data-source-diagnostics', () => {
function multipleQueries() {
  const document = structuredClone(queryDashboard);
  const queries = document.dataSources.sales.source.query.body.dsl_list;
  queries.push(
    ...structuredClone(queries),
    ...structuredClone(queries),
    ...structuredClone(queries),
  );
  return document;
}

describe('页面数据源结构诊断', () => {
  it('只报告已声明 query 分支的真实错误，不混入其他数据源的字段要求', () => {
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

  it('保留独立数据源中的其他真实错误', () => {
    const document = multipleQueries();
    const other = structuredClone(document.dataSources.sales);
    other.source.query.body.dsl_list = [];
    const input = { ...document, dataSources: { ...document.dataSources, other } };
    expect(parsePage(input).errors.map((error) => error.path)).toEqual([
      '/dataSources/sales/source/query/body/dsl_list',
      '/dataSources/other/source/query/body/dsl_list',
    ]);
  });

  it('未知类型定位到 source.type，允许值由产品 Schema 提供', () => {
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

  it('合法查询仍通过原有完整校验', () => {
    expect(parsePage(queryDashboard).ok).toBe(true);
  });

  it('数据源以外的结构错误保留原位置，不为合法数据源制造诊断', () => {
    const input = { ...structuredClone(queryDashboard), unexpected: true };
    const before = JSON.stringify(input);
    expect(parsePage(input).errors).toEqual([expect.objectContaining({ path: '/unexpected' })]);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('不隐藏同一查询中的独立字段错误', () => {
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
    expect(parsePage(input).errors.map((error) => error.path)).toEqual([
      '/dataSources/sales/unexpected',
      '/dataSources/sales/source/query/body/dsl_list',
    ]);
  });

  it('未声明 source.type 时保留原始结构失败，不猜测数据源类型', () => {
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
