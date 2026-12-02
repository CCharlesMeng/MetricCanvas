import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import groupedParamsPage from '../fixtures/contract-valid/grouped-params-page.json';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import { parsePage } from '../src/validate';
import { runValidateCli, type ValidateJsonOutput } from '../src/validate-cli';
import { versionPolicy } from '../src/version';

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
      allowedValues: expect.arrayContaining(['dataSources', 'filters', 'id', 'layout', 'schemaVersion', 'sections']),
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

describe('深度可操作诊断与组件级子联合全收窄', () => {
  it('table.columns 未知属性返回合法列属性全集、别名建议与 fixOptions，且无分组列旁支噪声', () => {
    const doc = cloneDoc(queryDashboard);
    const col0 = doc.sections[0].components[0].props.columns[0] as Record<string, unknown>;
    col0.label = '区域';
    const errors = parsePage(doc).errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toEqual(
      expect.objectContaining({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/0/props/columns/0/label',
        code: 'UNKNOWN_FIELD',
        allowedValues: expect.arrayContaining([
          'align',
          'arrowRule',
          'colorRule',
          'field',
          'filterable',
          'pinnedTop',
          'sortable',
          'title',
          'width',
        ]),
        fixOptions: expect.arrayContaining([
          '将未定义字段 "label" 改为 "title"',
          '移除未定义字段 "label"',
        ]),
        hint: expect.stringContaining('title'),
      }),
    );
    expect(errors[0]?.hint).toContain('当前对象允许的字段：');
    assertNoUnionNoise(errors);

    const arrowTypoDoc = cloneDoc(queryDashboard);
    const col1 = arrowTypoDoc.sections[0].components[0].props.columns[1] as Record<string, unknown>;
    col1.trendArrow = { mode: 'fixed', arrow: 'up' };
    const arrowErrors = parsePage(arrowTypoDoc).errors;
    expect(arrowErrors).toHaveLength(1);
    expect(arrowErrors[0]).toEqual(
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/1/trendArrow',
        code: 'UNKNOWN_FIELD',
        fixOptions: expect.arrayContaining(['将未定义字段 "trendArrow" 改为 "arrowRule"']),
      }),
    );
    assertNoUnionNoise(arrowErrors);
  });

  it('table.columns 错误枚举与分组 children 递归收窄输出精准诊断', () => {
    const doc = cloneDoc(queryDashboard);
    const col1 = doc.sections[0].components[0].props.columns[1] as Record<string, unknown>;
    col1.align = 'center';
    const errors = parsePage(doc).errors;
    expect(errors).toEqual([
      expect.objectContaining({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/0/props/columns/1/align',
        code: 'INVALID_ENUM',
        expected: 'left | right',
        allowedValues: ['left', 'right'],
      }),
    ]);
    assertNoUnionNoise(errors);

    const groupedDoc = cloneDoc(queryDashboard);
    (groupedDoc.sections[0].components[0].props as { columns: unknown[] }).columns = [
      {
        kind: 'group',
        id: 'metrics-group',
        title: '指标组',
        children: [{ field: 'gmv', align: 'middle' }],
      },
    ];
    const groupedErrors = parsePage(groupedDoc).errors;
    expect(groupedErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/0/children/0/align',
        code: 'INVALID_ENUM',
        allowedValues: ['left', 'right'],
      }),
    ]);
    assertNoUnionNoise(groupedErrors);
  });

  it('tableColumn.filterable 按 mode 收窄并给出拼写与合法子属性建议', () => {
    const badModeDoc = cloneDoc(queryDashboard);
    (badModeDoc.sections[0].components[0].props.columns[0] as Record<string, unknown>).filterable =
      { mode: 'fuzzy' };
    const badModeErrors = parsePage(badModeDoc).errors;
    expect(badModeErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/0/filterable/mode',
        code: 'INVALID_DISCRIMINATOR',
        allowedValues: ['select', 'dateRange', 'numberRange'],
      }),
    ]);
    assertNoUnionNoise(badModeErrors);

    const selectAliasDoc = cloneDoc(queryDashboard);
    (
      selectAliasDoc.sections[0].components[0].props.columns[0] as Record<string, unknown>
    ).filterable = { mode: 'select', searchable: true };
    const selectAliasErrors = parsePage(selectAliasDoc).errors;
    expect(selectAliasErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/0/filterable/searchable',
        code: 'UNKNOWN_FIELD',
        allowedValues: [
          'allBehavior',
          'defaultValues',
          'initialParam',
          'mode',
          'showSearch',
          'showSelectAll',
        ],
        fixOptions: expect.arrayContaining(['将未定义字段 "searchable" 改为 "showSearch"']),
      }),
    ]);
    assertNoUnionNoise(selectAliasErrors);

    const rangeExtraDoc = cloneDoc(queryDashboard);
    (
      rangeExtraDoc.sections[0].components[0].props.columns[1] as Record<string, unknown>
    ).filterable = { mode: 'numberRange', showSearch: true };
    const rangeErrors = parsePage(rangeExtraDoc).errors;
    expect(rangeErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/1/filterable/showSearch',
        code: 'UNKNOWN_FIELD',
        allowedValues: ['mode'],
      }),
    ]);
    assertNoUnionNoise(rangeErrors);
  });

  it('tableColumn.pinnedTop 按 text vs field 分支收窄并透传嵌套 fieldBinding 诊断', () => {
    const textDoc = cloneDoc(queryDashboard);
    (textDoc.sections[0].components[0].props.columns[0] as Record<string, unknown>).pinnedTop = {
      text: '合计',
      extraProp: 1,
    };
    const textErrors = parsePage(textDoc).errors;
    expect(textErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/0/pinnedTop/extraProp',
        code: 'UNKNOWN_FIELD',
        allowedValues: ['text'],
      }),
    ]);
    assertNoUnionNoise(textErrors);

    const fieldDoc = cloneDoc(queryDashboard);
    (fieldDoc.sections[0].components[0].props.columns[1] as Record<string, unknown>).pinnedTop = {
      field: '123bad',
    };
    const fieldErrors = parsePage(fieldDoc).errors;
    expect(fieldErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/1/pinnedTop/field',
        code: 'PATTERN_MISMATCH',
      }),
    ]);
    assertNoUnionNoise(fieldErrors);
  });

  it('iocHeader.props 未知属性、back 混合联合枚举聚合与 components 子控件收窄', () => {
    const baseIoc = cloneDoc(inlineReport);
    (baseIoc as Record<string, unknown>).schemaVersion = '6.100';
    (baseIoc.sections[0].components as unknown[]).unshift({
      id: 'page-header',
      type: 'iocHeader',
      layout: { span: 12 },
      props: { identity: { title: '监控总览' } },
    });

    const unknownPropDoc = cloneDoc(baseIoc);
    (unknownPropDoc.sections[0].components[0].props as Record<string, unknown>).columns = [];
    const unknownErrors = parsePage(unknownPropDoc).errors;
    expect(unknownErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns',
        code: 'UNKNOWN_FIELD',
        allowedValues: expect.arrayContaining([
          'back',
          'components',
          'filterIds',
          'filterRows',
          'identity',
          'note',
          'presentation',
          'readOnly',
        ]),
        fixOptions: expect.arrayContaining(['将未定义字段 "columns" 改为 "components"']),
      }),
    ]);
    assertNoUnionNoise(unknownErrors);

    const badBackDoc = cloneDoc(baseIoc);
    (badBackDoc.sections[0].components[0].props as Record<string, unknown>).back = 'none';
    const backErrors = parsePage(badBackDoc).errors;
    expect(backErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/back',
        code: 'UNION_MISMATCH',
        expected: 'boolean | "auto"',
        allowedValues: [true, false, 'auto'],
        hint: expect.stringContaining('boolean | "auto"'),
      }),
    ]);

    const badControlDoc = cloneDoc(baseIoc);
    (badControlDoc.sections[0].components[0].props as Record<string, unknown>).components = [
      { id: 'ctrl-1', type: 'searchBox', props: {} },
    ];
    const controlErrors = parsePage(badControlDoc).errors;
    expect(controlErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/components/0/type',
        code: 'INVALID_DISCRIMINATOR',
        allowedValues: ['filterControl', 'regionFilter'],
      }),
    ]);
    assertNoUnionNoise(controlErrors);

    const filterCtrlBadPropDoc = cloneDoc(baseIoc);
    (filterCtrlBadPropDoc.sections[0].components[0].props as Record<string, unknown>).components = [
      { id: 'ctrl-1', type: 'filterControl', props: { filterId: 'f1', extraCtrlProp: true } },
    ];
    const filterCtrlErrors = parsePage(filterCtrlBadPropDoc).errors;
    expect(filterCtrlErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/components/0/props/extraCtrlProp',
        code: 'UNKNOWN_FIELD',
        allowedValues: ['filterId'],
      }),
    ]);
    assertNoUnionNoise(filterCtrlErrors);
  });

  it('section.container / componentAction / colorRule / arrowRule 收窄与 fieldFormat 联合聚合', () => {
    const containerDoc = cloneDoc(inlineReport);
    (containerDoc.sections[0] as Record<string, unknown>).container = 123;
    const containerErrors = parsePage(containerDoc).errors;
    expect(containerErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/container',
        code: 'INVALID_ENUM',
        allowedValues: ['plain', 'panel', 'card'],
      }),
    ]);

    const actionDoc = cloneDoc(queryDashboard);
    (actionDoc.sections[0].components[0].props as Record<string, unknown>).actions = [
      { on: 'click', navigate: { href: '/target', bogusFlag: true } },
    ];
    const actionErrors = parsePage(actionDoc).errors;
    expect(actionErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/actions/0/navigate/bogusFlag',
        code: 'UNKNOWN_FIELD',
        allowedValues: ['enabledWhen', 'href', 'query', 'validateTargetInputs', 'visibleWhen'],
      }),
    ]);
    assertNoUnionNoise(actionErrors);

    const colorDoc = cloneDoc(queryDashboard);
    (colorDoc.sections[0].components[0].props.columns[1] as Record<string, unknown>).colorRule = {
      mode: 'fixed',
      color: 'blue',
    };
    const colorErrors = parsePage(colorDoc).errors;
    expect(colorErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns/1/colorRule/color',
        code: 'INVALID_ENUM',
        allowedValues: ['red', 'green'],
      }),
    ]);
    assertNoUnionNoise(colorErrors);

    const formatDoc = cloneDoc(inlineReport);
    (
      formatDoc.sections[0].components[1].props as { rows: Array<{ valueField: unknown }> }
    ).rows[0].valueField = { field: 'gmv', format: 123 };
    const formatErrors = parsePage(formatDoc).errors;
    expect(formatErrors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/1/props/rows/0/valueField/format',
        code: 'UNION_MISMATCH',
        expected: expect.stringContaining('object (required: type, pattern)'),
        allowedValues: expect.arrayContaining(['text', 'number-grouped', 'cny-adaptive']),
      }),
    ]);
  });

  it('MISSING_REQUIRED_FIELD 针对 layout.span / layout / dataSources / props 必填项与枚举必填项输出精确约束', () => {
    const missingSpanDoc = cloneDoc(inlineReport);
    delete (missingSpanDoc.sections[0].components[1].layout as { span?: number }).span;
    expect(parsePage(missingSpanDoc).errors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/1/layout/span',
        code: 'MISSING_REQUIRED_FIELD',
        expected: 'integer (1..12)',
        hint: expect.stringContaining('integer (1..12)'),
      }),
    ]);

    const missingLayoutDoc = cloneDoc(inlineReport);
    delete (missingLayoutDoc.sections[0].components[1] as { layout?: unknown }).layout;
    expect(parsePage(missingLayoutDoc).errors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/1/layout',
        code: 'MISSING_REQUIRED_FIELD',
        expected: 'object (required: span)',
      }),
    ]);

    const missingSourcesDoc = cloneDoc(inlineReport);
    delete (missingSourcesDoc as { dataSources?: unknown }).dataSources;
    expect(parsePage(missingSourcesDoc).errors).toEqual([
      expect.objectContaining({
        path: '/dataSources',
        code: 'MISSING_REQUIRED_FIELD',
        expected: 'object',
      }),
    ]);

    const missingColumnsDoc = cloneDoc(queryDashboard);
    delete (missingColumnsDoc.sections[0].components[0].props as { columns?: unknown }).columns;
    expect(parsePage(missingColumnsDoc).errors).toEqual([
      expect.objectContaining({
        path: '/sections/0/components/0/props/columns',
        code: 'MISSING_REQUIRED_FIELD',
        expected: 'array (minItems >= 1)',
      }),
    ]);

    const missingEnumDoc = {
      ...cloneDoc(inlineReport),
      params: [{ id: 'report-month', type: 'time' }],
    };
    expect(parsePage(missingEnumDoc).errors).toEqual([
      expect.objectContaining({
        path: '/params/0/granularity',
        code: 'MISSING_REQUIRED_FIELD',
        expected: 'month | date',
        allowedValues: ['month', 'date'],
        hint: expect.stringContaining('month, date'),
      }),
    ]);
  });

  it('UNKNOWN_FIELD 自动排除 { not: {} } 禁用属性（barChart series field 分支不推荐 value）', () => {
    const doc = cloneDoc(queryDashboard);
    (doc.sections[0].components as unknown[]).push({
      id: 'sales-bar',
      type: 'barChart',
      layout: { span: 12 },
      data: { main: 'sales' },
      props: {
        categoryField: 'region',
        series: [{ name: '销售额', field: 'gmv', bogusSeriesKey: 1 }],
      },
    });
    const errors = parsePage(doc).errors;
    const unknownSeriesError = errors.find(
      (error) => error.path === '/sections/0/components/1/props/series/0/bogusSeriesKey',
    );
    expect(unknownSeriesError).toBeDefined();
    expect(unknownSeriesError?.code).toBe('UNKNOWN_FIELD');
    expect(unknownSeriesError?.allowedValues).toContain('field');
    expect(unknownSeriesError?.allowedValues).not.toContain('value');
  });

  it('visibleWhen 结构错误精准收窄到对应条件分支，不退化报缺 all', () => {
    const doc = cloneDoc(queryDashboard) as Record<string, unknown>;
    doc.schemaVersion = versionPolicy.current;
    doc.filters = [
      { id: 'caliber', type: 'dimension', dimension: 'caliber', label: '口径', default: ['商务'] },
    ];
    const sections = doc.sections as Array<Record<string, unknown>>;
    sections[0]!.visibleWhen = {
      filter: 'caliber',
      part: 'values',
      op: 'containsAny',
      value: '合同',
    };
    const errors = parsePage(doc).errors;
    expect(errors.some((error) => error.path.endsWith('/all'))).toBe(false);
    expect(errors.some((error) => error.path === '/sections/0/visibleWhen/values')).toBe(true);
    expect(errors.some((error) => error.path === '/sections/0/visibleWhen/value')).toBe(true);
    assertNoUnionNoise(errors);
  });

  it('维度筛选器在 visibleWhen 误写 part:"value" 时给出精准诊断与 part:"values" 示例', () => {
    const doc = cloneDoc(queryDashboard) as Record<string, unknown>;
    doc.schemaVersion = versionPolicy.current;
    doc.filters = [
      { id: 'caliber', type: 'dimension', dimension: 'caliber', label: '口径', default: ['商务'] },
    ];
    const sections = doc.sections as Array<Record<string, unknown>>;
    sections[0]!.visibleWhen = {
      filter: 'caliber',
      part: 'value',
      op: 'eq',
      value: '合同',
    };
    const errors = parsePage(doc).errors;
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/sections/0/visibleWhen',
          code: 'CONDITION_INVALID_FILTER_PART',
          allowedValues: ['values'],
          message: expect.stringContaining('part:"values"'),
          hint: expect.stringContaining('containsAny'),
        }),
      ]),
    );
  });

  it('filterGroup 引用含 options/selection 冲突字段的筛选器时直接点名冲突字段', () => {
    const doc = cloneDoc(queryDashboard) as Record<string, unknown>;
    doc.schemaVersion = versionPolicy.current;
    doc.filters = [
      {
        id: 'site-scope',
        type: 'dimension',
        dimension: 'site_scope',
        label: '区域范围',
        selection: { mode: 'single' },
        options: [{ label: '国内', value: '国内' }],
        default: ['国内'],
      },
    ];
    const sections = doc.sections as Array<{ components: Array<Record<string, unknown>> }>;
    sections[0]!.components.unshift({
      id: 'site-switch',
      type: 'filterGroup',
      layout: { span: 12 },
      props: {
        filterId: 'site-scope',
        display: 'buttons',
        options: [{ label: '国内', value: '国内' }],
      },
    });
    const errors = parsePage(doc).errors;
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/sections/0/components/0/props/filterId',
          message: expect.stringContaining('options, selection'),
          hint: expect.stringContaining('options, selection'),
        }),
      ]),
    );
  });
});
