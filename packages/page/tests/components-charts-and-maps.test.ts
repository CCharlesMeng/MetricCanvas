import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { RawComponentPage, RawPageFixture, RawSourceFixture } from './fixtures/raw-page';
import { describe, expect, it } from 'vitest';
import scene from '../fixtures/contract-valid/chart-echarts-option-page.json';
import {
  chartOptionErrors,
  chartOptionErrorsFor,
  collectFilterTextValueReferences,
  collectTextValueCompositions,
  collectTextValueReferences,
  parsePage as parseInternalPage,
  resolveTextValues,
  requiredMinorVersion as requiredPageMinor,
  validate as validateInternalPage,
  barForecastBoundaryIssues as __m_barForecastBoundaryIssues_2,
  type BarChartProps,
} from '../src/internal';
import {
  parsePage as __m_parsePage_2,
  normalizePageDocument,
  validate as __m_validate_2,
  parsePage as __m_parsePage_3,
  validate as __m_validate_3,
} from '../src/validate';
import {
  versionPolicy,
  requiredMinorVersion as __m_requiredMinorVersion_2,
  requiredMinorVersion as __m_requiredMinorVersion_3,
} from '../src/version';
import { barForecastBoundaryIssues as forecastIssues } from '../src/components/bar-forecast-boundary';
import sample from '../fixtures/contract-valid/chart-series-visibility.json';
import { geoRegionName } from '../../engine/widgets/src/components/map-chart/options';
import { requiredFixture } from './fixtures/required-fixture';

describe('chart-option', (): void => {
  function withOption(option: unknown, index = 1): typeof scene {
    const document = structuredClone(scene);
    Object.assign(document.sections[0].components[index].props, { echartsOption: option });
    return document;
  }

  describe('高级 ECharts 呈现协议', (): void => {
    it('直接消费完整场景，登记能力下限而不迁移旧文档', (): void => {
      expect(parseInternalPage(scene).ok).toBe(true);
      expect(requiredPageMinor(scene)).toBe(32);
      expect(parseInternalPage({ ...scene, schemaVersion: '5.4' })).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            type: 'CHART_OPTION_ERROR',
            message: expect.stringContaining('6.32'),
          }),
        ]),
      });
      expect(parseInternalPage({ ...scene, schemaVersion: '6.31' })).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringContaining('echartsOption'),
            message: expect.stringContaining('6.32'),
          }),
        ]),
      });
    });
    it.each([
      [{ series: [{ data: [99] }] }, '/series/0/data'],
      [{ series: [{ type: 'line' }] }, '/series/0/type'],
      [{ series: [{ name: '假指标' }] }, '/series/0/name'],
      [{ series: [{ stack: 'other' }] }, '/series/0/stack'],
      [{ xAxis: { data: ['替换'] } }, '/xAxis/data'],
      [{ yAxis: [{}, {}] }, '/yAxis/1'],
      [{ series: [{}, {}, {}] }, '/series/2'],
      [{ series: [null] }, '/series/0'],
      [{ grid: [] }, '/grid'],
      [{ media: [{ option: { series: [{ data: [1] }] } }] }, '/media'],
      [{ tooltip: { formatter: '<img src=x onerror=alert(1)>' } }, '/tooltip/formatter'],
      [
        { tooltip: { textStyle: { fontFamily: 'Arial;position:fixed' } } },
        '/tooltip/textStyle/fontFamily',
      ],
      [
        { textStyle: { backgroundColor: 'url(https://example.org/pixel)' } },
        '/textStyle/backgroundColor',
      ],
      [{ tooltip: { extraCssText: 'position:fixed' } }, '/tooltip/extraCssText'],
      [{ series: [{ symbol: 'image://https://example.org/a.png' }] }, '/series/0/symbol'],
      [{ tooltip: { valueFormatter: 'function(x){return x}' } }, '/tooltip/valueFormatter'],
    ])('拒绝数据/结构/行为绕过并返回准确路径：%j', (option, suffix): void => {
      expect(chartOptionErrors(withOption(option))).toContainEqual(
        expect.objectContaining({
          type: 'CHART_OPTION_ERROR',
          path: `/sections/0/components/1/props/echartsOption${suffix}`,
        }),
      );
    });
    it.each([
      undefined,
      NaN,
      Infinity,
      (): 1 => 1,
      new Date(),
      {
        get color(): never {
          throw Error('must not execute');
        },
      },
    ])('JS API 非 JSON 输入不会被 stringify 偷偷丢弃', (value): void => {
      expect(parseInternalPage(withOption(value))).toMatchObject({
        ok: false,
        errors: [expect.objectContaining({ type: 'CHART_OPTION_ERROR' })],
      });
    });
    it('混合图显式双轴即使单系列也按实际构造保留两个值轴', (): void => {
      expect(
        chartOptionErrorsFor(
          'barChart',
          { series: [{ kind: 'line' }], dualAxis: true, echartsOption: { yAxis: [{}, {}] } },
          '/props/echartsOption',
        ),
      ).toEqual([]);
    });
    it('保留同一文档中其他原有错误', (): void => {
      const document = withOption({ series: [{ data: [1] }] });
      document.id = '?';
      const result = parseInternalPage(document);
      expect(result).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ type: 'CHART_OPTION_ERROR' }),
          expect.objectContaining({ type: 'SCHEMA_ERROR', path: '/id' }),
        ]),
      });
    });
    it('拒绝循环、原型键与不支持的组件', (): void => {
      const cycle: Record<string, unknown> = {};
      cycle.textStyle = cycle;
      expect(chartOptionErrors(withOption(cycle))[0]?.message).toContain('循环');
      expect(
        chartOptionErrors(withOption(JSON.parse('{"textStyle":{"__proto__":{"x":1}}}'))),
      ).toContainEqual(expect.objectContaining({ path: expect.stringContaining('__proto__') }));
      expect(chartOptionErrors(withOption({}, 0))[0]?.message).toContain('只支持');
    });
    it('参数/筛选/parts 形状在该子树内是不透明 JSON', (): void => {
      const option = {
        textStyle: {
          rich: { a: { param: 'absent' }, b: { filter: 'absent' }, c: { parts: ['a', 'b'] } },
        },
      };
      const document = withOption(option);
      expect(collectTextValueReferences(document)).toEqual([]);
      expect(collectFilterTextValueReferences(document)).toEqual([]);
      expect(collectTextValueCompositions(document)).toEqual([]);
      expect(parseInternalPage(document).ok).toBe(true);
      expect(resolveTextValues(document, { values: new Map() })).toEqual(document);
    });
  });

  it('opaque ECharts byFilter keys neither enable IOC currency capabilities nor get projected', async (): Promise<void> => {
    const { fieldSelectionIds, projectComponentFields } =
      await import('../src/fields/field-selection');
    const document = withOption({
      textStyle: { byFilter: { filterId: 'opaque-name', cases: { RMB: 'red', USD: 'blue' } } },
    });
    expect(requiredPageMinor(document)).toBe(32);
    expect(parseInternalPage(document).ok).toBe(true);
    expect(fieldSelectionIds(document)).toEqual([]);
    const parsed = parseInternalPage(scene);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const component = parsed.page.sections[0].components[1];
    if (component.type !== 'barChart') {
      throw Error('expected actual bar chart');
    }
    const applied = {
      ...component,
      props: {
        ...component.props,
        echartsOption: {
          textStyle: { byFilter: { filterId: 'opaque-name', cases: { RMB: 'red', USD: 'blue' } } },
        },
      },
    };
    expect(projectComponentFields(parsed.page, applied, new Map()).props).toEqual(applied.props);
  });
});

describe('chart-constant-values', (): void => {
  const parsePage = __m_parsePage_2;
  function document(
    type: string,
    props: Record<string, unknown>,
    withData = true,
  ): RawPageFixture<{ main: { fields: Record<'category' | 'actual', object>; source: object } }> {
    return {
      schemaVersion: versionPolicy.current,
      id: 'constant-test',
      layout: 'dashboard',
      dataSources: {
        main: {
          fields: {
            category: { type: 'string', role: 'dimension', label: '地区' },
            actual: { type: 'number', role: 'measure', label: '实际', unit: '个' },
          },
          source: { type: 'inline', rows: [{ category: '北京', actual: 1 }] },
        },
      },
      sections: [
        {
          id: 's',
          components: [
            {
              id: 'c',
              type,
              layout: { span: 6 },
              ...(withData ? { data: { main: 'main' } } : {}),
              props,
            },
          ],
        },
      ],
    };
  }

  it.each([
    ['barChart', { categoryField: 'category', series: [{ field: 'actual' }, { value: 2 }] }],
    ['lineChart', { xField: 'category', series: [{ value: 0 }] }],
    ['pieChart', { categoryField: 'category', value: 2 }],
    [
      'mapChart',
      {
        nameField: 'category',
        value: 2,
        map: 'china',
        tooltipFields: [{ label: '目标', value: 3 }],
      },
    ],
    ['gauge', { value: 2 }],
  ])('accepts constant values for %s', (type, props): void => {
    const result = parsePage(document(type, props));
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });

  it.each([
    { field: 'actual', value: 2 },
    {},
    { value: '2' },
    { value: [2] },
    { value: { value: 2 } },
    { value: Number.NaN },
    { value: Infinity },
  ])('rejects invalid or ambiguous series origins: %j', (source): void => {
    expect(parsePage(document('lineChart', { xField: 'category', series: [source] })).ok).toBe(
      false,
    );
    expect(
      normalizePageDocument(document('lineChart', { xField: 'category', series: [source] })).ok,
    ).toBe(false);
  });
  it('accepts a standalone constant gauge, but requires a slot for field values', (): void => {
    expect(parsePage(document('gauge', { value: 2 }, false)).ok).toBe(true);
    expect(parsePage(document('gauge', { valueField: 'actual' }, false)).ok).toBe(false);
  });
  it('retains the same-axis unit and currency checks for mixed constants', (): void => {
    const series = [
      { field: 'actual', kind: 'bar', axis: 'primary' },
      { value: 2, kind: 'line', axis: 'primary', unit: '个' },
    ];
    expect(parsePage(document('barChart', { categoryField: 'category', series })).ok).toBe(true);
    expect(
      parsePage(
        document('barChart', {
          categoryField: 'category',
          series: [series[0], { ...series[1], unit: '元' }],
        }),
      ).ok,
    ).toBe(false);
  });
  it('requires an explicit compatible currency for money presentation', (): void => {
    expect(parsePage(document('gauge', { value: 2, format: 'cny-adaptive' }, false)).ok).toBe(
      false,
    );
    expect(
      parsePage(document('gauge', { value: 2, format: 'cny-adaptive', currency: 'CNY' }, false)).ok,
    ).toBe(true);
  });
  it('enforces the capability floor on constants and empty behavior', (): void => {
    const input = document('gauge', { value: 2 }, false);
    input.schemaVersion = '6.51';
    expect(parsePage(input).ok).toBe(false);
  });
  it('applies the existing forecast boundary to constant series', (): void => {
    const props = { categoryField: 'category', series: [{ value: 2, role: 'forecast' as const }] };
    expect(forecastIssues(props, [{ category: '1月' }], '2026-02-01')).toHaveLength(1);
    expect(forecastIssues(props, [{ category: '3月' }], '2026-02-01')).toEqual([]);
  });

  it('locates a constant forecast error at its series declaration rather than a fake row field', (): void => {
    const base = document('barChart', {
      categoryField: 'category',
      series: [{ value: 2, role: 'forecast' }],
    });
    const fields = base.dataSources.main.fields;
    const input = {
      ...base,
      dataSources: {
        main: {
          fields: {
            category: { ...fields.category, queryField: 'category' },
            actual: { ...fields.actual, queryField: 'actual' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: { dsl_list: [{ output_dims: ['category'], output_metrics: ['actual'] }] },
            },
            initial: { capturedAt: '2026-02-01T00:00:00Z', rows: [{ category: '1月', actual: 1 }] },
          },
        },
      },
    };
    const result = parsePage(input);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/sections/0/components/0/props/series/0/value' }),
      ]),
    );
  });
});

describe('chart-series-visibility', (): void => {
  describe('chart series presentation contract', (): void => {
    it('accepts the complete inline page and recognizes filters consumed only by series', (): void => {
      expect(validateInternalPage(sample)).toEqual([]);
    });
    it.each(['6.88', '6.87', '6.86', '6.85', '5.4'])(
      'rejects series conditions on %s at the declaration path',
      (schemaVersion): void => {
        expect(validateInternalPage({ ...sample, schemaVersion })).toContainEqual(
          expect.objectContaining({
            type: 'SCHEMA_ERROR',
            path: '/sections/1/components/0/props/series/2/visibleWhen',
          }),
        );
      },
    );
    it.each([
      { filter: 'missing', part: 'value', op: 'eq', value: true },
      { row: 'sales', op: 'gt', value: 1 },
      { filter: 'show-rate', part: 'value', op: 'eq', value: 'true' },
      { filter: 'scope', part: 'values', op: 'gt', value: 1 },
    ])('rejects invalid condition references and types', (visibleWhen): void => {
      const document = structuredClone(sample);
      const props = document.sections[1].components[0].props;
      if (!('series' in props)) {
        throw Error('expected chart');
      }
      Object.assign(props.series[2], { visibleWhen });
      expect(validateInternalPage(document)).toContainEqual(
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections/1/components/0/props/series/2/visibleWhen',
        }),
      );
    });
    it('keeps historical series without conditions readable', (): void => {
      const document = structuredClone(sample);
      document.schemaVersion = '6.85';
      for (const component of document.sections[1].components) {
        if (!('series' in component.props)) {
          throw Error('expected chart');
        }
        for (const series of component.props.series) {
          Reflect.deleteProperty(series, 'visibleWhen');
        }
      }
      document.filters = [];
      document.sections.shift();
      expect(validateInternalPage(document)).toEqual([]);
    });
  });
});

describe('chart-tooltip-color-rule', (): void => {
  const validate = __m_validate_2;
  const requiredMinorVersion = __m_requiredMinorVersion_2;

  interface TooltipSeries {
    tooltip?: { colorRule?: unknown };
    tooltipColorRule?: unknown;
    field: string;
  }
  function definition(): RawComponentPage<
    { series: TooltipSeries[] },
    { changes: RawSourceFixture }
  > {
    return JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/chart-tooltip-color-rule.json', import.meta.url),
        'utf8',
      ),
    );
  }

  describe('chart tooltip color rule protocol', (): void => {
    it('validates scoped rules on bar, line and mixed series and requires Schema 6.134', (): void => {
      const page = definition();
      expect(validate(page)).toEqual([]);
      expect(requiredMinorVersion(page)).toBe(134);
      page.schemaVersion = '6.133';
      const paths = validate(page).map((error): string => error.path);
      expect(paths).toHaveLength(6);
      expect(paths).toContain('/sections/0/components/1/props/series/0/tooltip/colorRule');
      expect(paths).toContain('/sections/0/components/2/props/series/1/tooltip/colorRule');
    });

    it('requires a nested rule and a numeric field', (): void => {
      const page = definition();
      const series = page.sections[0].components[0].props.series[0];
      const tooltip = requiredFixture(series.tooltip, 'tooltip');
      series.tooltip = {};
      expect(validate(page)).not.toEqual([]);
      delete series.tooltip;
      series.tooltipColorRule = tooltip.colorRule;
      expect(validate(page)).not.toEqual([]);
      delete series.tooltipColorRule;
      series.tooltip = tooltip;
      page.dataSources.changes.fields.note = { type: 'string', role: 'measure', nullable: true };
      series.field = 'note';
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/series/0/tooltip/colorRule',
          message: 'colorRule 只支持 number 或 money 字段',
        }),
      );
    });
  });
});

describe('bar-forecast-boundary', (): void => {
  const barForecastBoundaryIssues = __m_barForecastBoundaryIssues_2;
  /**
   * 实际/预测边界规则的首个专属测试(此前零覆盖,见 issue #72)。
   * 规则:以采集时间所在月为界,统计月及之前不得有预测值,统计月之后不得有实际值;
   * 仅对 "N月" 类目与显式 actual/forecast role 生效。
   */
  const props: BarChartProps = {
    categoryField: 'month',
    series: [
      { field: 'actualValue', role: 'actual' },
      { field: 'forecastValue', role: 'forecast' },
    ],
  };

  const capturedAt = '2026-06-15T08:00:00Z';

  describe('barForecastBoundaryIssues', (): void => {
    it('合法排布:统计月及之前只有实际,之后只有预测,无问题', (): void => {
      const rows = [
        { month: '5月', actualValue: 100, forecastValue: null },
        { month: '6月', actualValue: 120, forecastValue: null },
        { month: '7月', actualValue: null, forecastValue: 130 },
      ];
      expect(barForecastBoundaryIssues(props, rows, capturedAt)).toEqual([]);
    });

    it('统计月及之前出现预测值:报告问题并定位行与字段', (): void => {
      const rows = [{ month: '6月', actualValue: null, forecastValue: 130 }];
      const issues = barForecastBoundaryIssues(props, rows, capturedAt);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ rowIndex: 0, field: 'forecastValue' });
    });

    it('统计月之后出现实际值:报告问题', (): void => {
      const rows = [{ month: '7月', actualValue: 110, forecastValue: null }];
      const issues = barForecastBoundaryIssues(props, rows, capturedAt);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ rowIndex: 0, field: 'actualValue' });
    });

    it('无 role 的系列不参与判定', (): void => {
      const noRoleProps: BarChartProps = {
        categoryField: 'month',
        series: [{ field: 'value' }],
      };
      const rows = [{ month: '7月', value: 110 }];
      expect(barForecastBoundaryIssues(noRoleProps, rows, capturedAt)).toEqual([]);
    });

    it('类目不是 "N月" 形态时规则静默不生效', (): void => {
      const rows = [
        { month: '2026-07', actualValue: 110, forecastValue: null },
        { month: 'Q3', actualValue: 110, forecastValue: null },
      ];
      expect(barForecastBoundaryIssues(props, rows, capturedAt)).toEqual([]);
    });

    it('capturedAt 无法解析出月份时规则静默不生效', (): void => {
      const rows = [{ month: '7月', actualValue: 110, forecastValue: null }];
      expect(barForecastBoundaryIssues(props, rows, 'not-a-date')).toEqual([]);
    });

    it('null 值不视为提供了系列数据', (): void => {
      const rows = [{ month: '6月', actualValue: null, forecastValue: null }];
      expect(barForecastBoundaryIssues(props, rows, capturedAt)).toEqual([]);
    });

    it('对象形式的字段绑定同样生效', (): void => {
      const boundProps: BarChartProps = {
        categoryField: { data: 'main', field: 'month' },
        series: [{ field: { data: 'main', field: 'forecastValue' }, role: 'forecast' }],
      };
      const rows = [{ month: '5月', forecastValue: 99 }];
      const issues = barForecastBoundaryIssues(boundProps, rows, capturedAt);
      expect(issues).toHaveLength(1);
      expect(issues[0].field).toBe('forecastValue');
    });
  });
});

describe('bar-series-average', (): void => {
  const parsePage = __m_parsePage_3;

  interface MeanChart {
    id: string;
    type: string;
    layout: { span: number };
    props: Record<string, unknown> & {
      series?: Array<Record<string, unknown>>;
      components?: MeanChart[];
    };
  }
  function example(): RawPageFixture<Record<string, unknown>, { components: MeanChart[] }> {
    return JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/sdt-period-aggregation.json', 'utf8'),
    );
  }
  it('declares current and average field series in the same chart without changing the page', (): void => {
    const document = example();
    const before = structuredClone(document);
    expect(
      requiredFixture(document.sections[0].components.at(-1), 'mean chart').props.series,
    ).toEqual([
      { field: 'decision-count', label: '当前值', unit: '次' },
      { field: 'decision-count', label: '均值', aggregate: 'avg', unit: '次' },
    ]);
    expect(parsePage(document).errors).toEqual([]);
    expect(document).toEqual(before);
  });
  it('gates nested average series at 6.103 and keeps ordinary series readable at 6.97', (): void => {
    const document = example();
    const chart = requiredFixture(document.sections[0].components.pop(), 'mean chart');
    document.sections[0].components.push({
      id: 'charts',
      type: 'compositeCard',
      layout: { span: 12 },
      props: { components: [chart] },
    });
    document.schemaVersion = '6.102';
    expect(parsePage(document).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/sections/0/components/3/props/components/0/props/series/1/aggregate',
          message: expect.stringContaining('6.103'),
        }),
      ]),
    );
    delete requiredFixture(chart.props.series, 'series')[1].aggregate;
    document.schemaVersion = '6.97';
    expect(parsePage(document).errors).toEqual([]);
  });
  it.each(['sum', true, {}, ['avg'], null])('rejects malformed aggregation %j', (value): void => {
    const document = example();
    requiredFixture(
      requiredFixture(document.sections[0].components.at(-1), 'mean chart').props.series,
      'series',
    )[1].aggregate = value;
    expect(
      parsePage(document).errors.some((error): boolean =>
        error.path.includes('/series/1/aggregate'),
      ),
    ).toBe(true);
  });
  it.each(['stacked', 'variant', 'role', 'line'])('rejects %s mean series', (kind): void => {
    const document = example();
    const props = requiredFixture(document.sections[0].components.at(-1), 'mean chart').props;
    if (kind === 'stacked') {
      props.stacked = true;
    }
    if (kind === 'variant') {
      props.variant = 'reportForecast';
    }
    if (kind === 'role') {
      requiredFixture(props.series, 'series')[1].role = 'actual';
    }
    if (kind === 'line') {
      requiredFixture(props.series, 'series')[1] = {
        ...requiredFixture(props.series, 'series')[1],
        kind: 'line',
        axis: 'primary',
      };
    }
    expect(parsePage(document).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/sections/0/components/3/props/series/1/aggregate',
          message: expect.stringContaining('前端均值'),
        }),
      ]),
    );
  });
  it('rejects the abandoned category option and aggregation on a constant', (): void => {
    const document = example();
    const props = requiredFixture(document.sections[0].components.at(-1), 'mean chart').props;
    props.averageCategory = '均值';
    expect(
      parsePage(document).errors.some((error): boolean => error.path.endsWith('/averageCategory')),
    ).toBe(true);
    delete props.averageCategory;
    requiredFixture(props.series, 'series')[1] = { value: 3, aggregate: 'avg' };
    expect(parsePage(document).ok).toBe(false);
  });
});

describe('pie-table-legend', (): void => {
  const validate = __m_validate_3;
  const requiredMinorVersion = __m_requiredMinorVersion_3;
  interface LegendInput {
    legend: { columns: Array<Record<string, unknown>> };
    sort?: string;
    categoryOrder?: string[];
    echartsOption?: unknown;
    variant?: string;
  }
  function document(
    name = 'pie-table-legend',
  ): RawComponentPage<LegendInput, Record<string, RawSourceFixture>> {
    return JSON.parse(
      readFileSync(new URL(`../fixtures/contract-valid/${name}.json`, import.meta.url), 'utf8'),
    );
  }

  describe('pie table legend contract', (): void => {
    it('accepts omitted units and alignment and validates each supported alignment', (): void => {
      const page = document();
      expect(validate(page)).toEqual([]);
      for (const align of ['left', 'center', 'right']) {
        page.sections[0].components[0].props.legend.columns[0].align = align;
        page.sections[0].components[0].props.legend.columns[0].unit = '家';
        expect(validate(page)).toEqual([]);
      }
      page.sections[0].components[0].props.legend.columns[0].align = 'justify';
      expect(validate(page).length).toBeGreaterThan(0);
    });

    it('validates the real Playground declaration and requires its capability version', (): void => {
      const page = document();
      expect(validate(page)).toEqual([]);
      expect(requiredMinorVersion(page)).toBe(64);
      page.schemaVersion = '6.63';
      expect(validate(page).some((error): boolean => error.type === 'SCHEMA_ERROR')).toBe(true);
    });

    it('checks legend field roles and mutually exclusive ordering declarations', (): void => {
      const page = document();
      const props = page.sections[0].components[0].props;
      props.legend.columns[0].field = 'band';
      props.sort = 'desc';
      props.categoryOrder = ['a', 'a'];
      const issues = validate(page);
      expect(issues.some((error): boolean => error.path.endsWith('/legend/columns/0/field'))).toBe(
        true,
      );
      expect(issues.filter((error): boolean => error.path.endsWith('/categoryOrder'))).toHaveLength(
        2,
      );
    });

    it('rejects competing native legends and compact-only layout', (): void => {
      const page = document();
      const props = page.sections[0].components[0].props;
      props.echartsOption = { legend: { show: true } };
      props.variant = 'compactRing';
      const issues = validate(page);
      expect(issues.some((error): boolean => error.path.endsWith('/echartsOption/legend'))).toBe(
        true,
      );
      expect(issues.some((error): boolean => error.path.endsWith('/props/legend'))).toBe(true);
    });

    it('requires 6.133 at every configured legend column', (): void => {
      const page = document('pie-legend-color-rule');
      expect(validate(page)).toEqual([]);
      expect(requiredMinorVersion(page)).toBe(133);
      page.schemaVersion = '6.132';
      expect(validate(page).map((error): string => error.path)).toEqual([
        '/sections/0/components/0/props/legend/columns/0/colorRule',
        '/sections/0/components/0/props/legend/columns/1/colorRule',
        '/sections/0/components/0/props/legend/columns/2/colorRule',
        '/sections/0/components/0/props/legend/columns/3/colorRule',
      ]);
    });

    it('rejects invalid rules and allows only numeric field bindings to use them', (): void => {
      const page = document('pie-legend-color-rule');
      const columns = page.sections[0].components[0].props.legend.columns;
      const rule = columns[0].colorRule;
      columns[0].colorRule = null;
      expect(validate(page)).not.toEqual([]);
      columns[0].colorRule = rule;
      columns[4].colorRule = rule;
      expect(validate(page)).not.toEqual([]);
      delete columns[4].colorRule;
      page.dataSources['customers-by-region'].fields.note = {
        type: 'string',
        role: 'measure',
        nullable: true,
      };
      columns[0].field = 'note';
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/legend/columns/0/colorRule',
          message: 'colorRule 只支持 number 或 money 字段',
        }),
      );
    });
  });
});

describe('map-regions', (): void => {
  const contract: {
    maps: Record<string, { source: { file: string; sha256: string }; regions: string[] }>;
  } = JSON.parse(readFileSync('contracts/metriccanvas/page/map-regions.json', 'utf8'));
  it.each(['china', 'world'])('%s地名来自实际底图且nameMap映射一致', (name): void => {
    const map = contract.maps[name];
    const source = readFileSync(map.source.file, 'utf8');
    const features = (JSON.parse(source) as { features: Array<{ properties: { name?: unknown } }> })
      .features;
    const regions = [
      ...new Set(
        features
          .map((f): unknown => f.properties.name)
          .filter((n): n is string => typeof n === 'string' && n.length > 0),
      ),
    ].sort();
    expect(map.source.sha256).toBe(createHash('sha256').update(source).digest('hex'));
    expect(map.regions).toEqual(regions);
    expect(map.regions.length).toBeGreaterThan(0);
    expect(
      geoRegionName({ region: 'business-name' }, 'region', { 'business-name': map.regions[0] }),
    ).toBe(map.regions[0]);
    expect(geoRegionName({ region: map.regions[0] }, 'region')).toBe(map.regions[0]);
  });
});
