import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { RawPageFixture, RawSourceFixture } from './fixtures/raw-page';
import type { TimeRangeFilterDeclaration } from '../src/filters/filter-types';
import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  collectTextValueReferences,
  formatSuitsParamType,
  isTextValueReference,
  pageParamErrors,
  textValueScope,
  type PageParamDeclaration,
} from '../src/params/page-param';
import { resolveTextValues, validationResolution } from '../src/params/text-value';
import { validate as validatePageInput } from '../src/validate';
import {
  canonicalizeJson,
  parsePage,
  validate as __m_validate_2,
  normalizePageDocument,
  resolvePageParams as resolvePublicParams,
  validate as __m_validate_3,
  extractPageParams,
  applyPageParamSelection,
  validate as __m_validate_4,
  validate as __m_validate_5,
  migrateParamBindings,
} from '../src';
import fixture from '../fixtures/contract-valid/inline-params-page.json';
import { resolvePageParams as __m_resolvePageParams_2 } from '../src/params/resolve-page-params';
import groupedFixture from '../fixtures/contract-valid/grouped-params-page.json';
import tokenPage from '../fixtures/parameter-extraction/tokens-parameter-source.json';
import filled from '../fixtures/contract-valid/inline-params-values-page.json';
import timePage from '../fixtures/contract-valid/time-params-page.json';
import dimensionPage from '../fixtures/contract-valid/dimension-params-page.json';
import flowPage from '../fixtures/compat/flow-analysis-report-params.json';
import { requiredFixture } from './fixtures/required-fixture';

describe('page-param', (): void => {
  const param = (
    id: string,
    overrides: Partial<PageParamDeclaration> = {},
  ): PageParamDeclaration => ({ id, type: 'string', required: true, ...overrides });

  describe('文本取值引用的形状识别', (): void => {
    it('只认 param 与可选 format 两个键', (): void => {
      expect(isTextValueReference({ param: 'code' })).toBe(true);
      expect(isTextValueReference({ param: 'amount', format: 'cny-adaptive' })).toBe(true);
      expect(isTextValueReference({ param: 'code', extra: 1 })).toBe(false);
      expect(isTextValueReference({ param: 1 })).toBe(false);
      expect(isTextValueReference({ param: 'code', format: 'nope' })).toBe(false);
      expect(isTextValueReference({ field: 'code' })).toBe(false);
      expect(isTextValueReference('code')).toBe(false);
    });

    it('数据源不在文本取值作用域内：请求体与数据行不会被误判为引用', (): void => {
      const document = {
        params: [param('code')],
        dataSources: {
          rows: {
            source: { type: 'inline', rows: [{ param: '看起来像引用但它是数据' }] },
          },
        },
        sections: [{ id: 's', components: [{ props: { title: { param: 'code' } } }] }],
      };

      expect(textValueScope(document)).not.toHaveProperty('dataSources');
      expect(collectTextValueReferences(document).map((usage): string => usage.path)).toEqual([
        '/sections/0/components/0/props/title',
      ]);
    });
  });

  describe('文本取值整值替换', (): void => {
    const document = {
      sections: [
        {
          components: [
            {
              props: {
                title: { param: 'page-title' },
                badge: { param: 'code' },
                tags: [{ param: 'a' }, '固定标签', { param: 'b' }],
              },
            },
          ],
        },
      ],
    };

    it('引用解析为参数取值，可选参数缺失时属性消失、数组项被移除', (): void => {
      const resolved = resolveTextValues(document, {
        values: new Map<string, string>([
          ['page-title', 'XX云迁移项目'],
          ['b', '战略客户'],
        ]),
      }) as typeof document;

      expect(resolved.sections[0].components[0].props).toEqual({
        title: 'XX云迁移项目',
        tags: ['固定标签', '战略客户'],
      });
    });

    it('引用可携带展示格式，格式化由调用方注入', (): void => {
      const resolved = resolveTextValues(
        { title: { param: 'amount', format: 'cny-adaptive' } },
        {
          values: new Map([['amount', 12_800_000]]),
          format: (value, format): string => `${String(value)}@${format ?? 'text'}`,
        },
      );

      expect(resolved).toEqual({ title: '12800000@cny-adaptive' });
    });

    it('缺省格式化只做字面量转字符串', (): void => {
      expect(
        resolveTextValues({ title: { param: 'count' } }, { values: new Map([['count', 42]]) }),
      ).toEqual({ title: '42' });
    });

    it('校验期代入：必需参数取默认值或占位符，可选参数按缺席处理', (): void => {
      const resolution = validationResolution([
        param('code'),
        param('title', { label: '页面标题' }),
        param('count', { type: 'number' }),
        param('mtime', { default: '202604' }),
        param('tag', { required: false }),
      ]);

      expect([...resolution.values]).toEqual([
        ['code', 'code'],
        ['title', '页面标题'],
        ['count', 0],
        ['mtime', '202604'],
      ]);
    });
  });

  describe('格式与参数类型相容', (): void => {
    it('数值格式只配 number，日历格式只配 string，text 通用', (): void => {
      expect(formatSuitsParamType('cny-adaptive', 'number')).toBe(true);
      expect(formatSuitsParamType('cny-adaptive', 'string')).toBe(false);
      expect(formatSuitsParamType('date', 'string')).toBe(true);
      expect(formatSuitsParamType('date', 'number')).toBe(false);
      expect(formatSuitsParamType('text', 'boolean')).toBe(true);
    });
  });

  describe('页面参数不变式', (): void => {
    const referencing = (paramId: string): { sections: Array<{ components: Array<{ props: { title: { param: string } } }> }> } => ({
      sections: [{ components: [{ props: { title: { param: paramId } } }] }],
    });

    it('id 重复、与筛选器同名、默认值类型不符都被拒绝', (): void => {
      const errors = pageParamErrors(
        [
          param('code'),
          param('code'),
          param('region'),
          param('count', { type: 'number', default: 'x' }),
        ],
        new Set(['region']),
        {
          sections: [
            {
              components: [
                { props: { title: { param: 'code' } } },
                { props: { subtitle: { param: 'region' } } },
                { props: { badge: { param: 'count' } } },
              ],
            },
          ],
        },
      );

      expect(errors.map((error): string => error.message)).toEqual([
        '页面参数 id 重复:code',
        '页面参数与筛选器同名:region;同一语义只能取一种形态',
        '默认值不符合参数类型 number',
      ]);
    });

    it('引用未声明参数被拒绝', (): void => {
      expect(pageParamErrors([param('code')], new Set(), referencing('typo'))).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/0/props/title/param',
          message: '文本取值引用了未声明的页面参数:typo',
        }),
        expect.objectContaining({ path: '/params/0/id' }),
      ]);
    });

    it('没有消费者的参数被拒绝', (): void => {
      const [error] = pageParamErrors([param('code')], new Set(), { sections: [] });
      expect(error?.message).toContain('没有任何消费者');
    });

    it('格式与参数类型不相容被拒绝', (): void => {
      const errors = pageParamErrors([param('code')], new Set(), {
        sections: [{ components: [{ props: { title: { param: 'code', format: 'percent-1' } } }] }],
      });
      expect(errors[0]?.path).toBe('/sections/0/components/0/props/title/format');
    });
  });

  describe('参数化页面的端到端校验', (): void => {
    const page = (overrides: Record<string, unknown>): RawPageFixture => ({
      schemaVersion: '6.5',
      id: 'detail',
      dataSources: {
        info: {
          fields: { name: { type: 'string', role: 'dimension' } },
          source: { type: 'inline', rows: [{ name: '客户 A' }] },
        },
      },
      sections: [
        {
          id: 'head',
          components: [
            {
              id: 'header',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title: { param: 'page-title' }, tags: [{ param: 'level' }] },
            },
          ],
        },
      ],
      ...overrides,
    });

    it('必需参数进标题、可选参数进标签的页面通过校验', (): void => {
      expect(
        validatePageInput(
          page({
            params: [
              { id: 'page-title', type: 'string', required: true },
              { id: 'level', type: 'string', required: false },
            ],
          }),
        ),
      ).toEqual([]);
    });

    it('必填文本属性引用可选参数被拒绝，并给出原因', (): void => {
      const errors = validatePageInput(
        page({
          params: [
            { id: 'page-title', type: 'string', required: false },
            { id: 'level', type: 'string', required: false },
          ],
        }),
      );

      expect(errors.map((error): string => error.message)).toContain(
        '可选页面参数缺失时引用处整体消失；必填文本属性只能引用必需参数',
      );
    });
  });
});

describe('grouped-params', (): void => {
  const validate = __m_validate_2;
  const document = (): GroupedParamDoc =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/grouped-params-page.json', 'utf8'),
    );

  it('分层参数校验、读写规范化保留原结构，运行态共用声明，原文不变', (): void => {
    const raw = document();
    const before = JSON.stringify(raw);
    const parsed = parsePage(raw);
    expect(parsed.errors).toEqual([]);
    if (!parsed.ok) {
      throw new Error('invalid');
    }
    expect(parsed.page.params?.map((p): string => p.id)).toEqual([
      'region',
      'report-period',
      'report-month',
    ]);
    expect(JSON.stringify(parsed.page.sections)).toContain('2026-01 至 2026-06');
    const normalized = normalizePageDocument(raw);
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.document.params).toEqual(raw.params);
    }
    const dimension = parsed.page.params?.[0].value;
    if (Array.isArray(dimension)) {
      dimension.push('运行态修改');
    }
    expect(JSON.stringify(raw)).toBe(before);
  });

  it('同一页面同时写「区间原样用」与「点 + window 派生」', (): void => {
    const parsed = parsePage(document());
    if (!parsed.ok) {
      throw new Error('invalid');
    }
    const time = (id: string): unknown => {
      const source = parsed.page.dataSources[id].source;
      if (source.type !== 'query') {
        throw new Error('not a query');
      }
      return (
        requiredFixture(source.query.body, 'body').dsl_list[0].filter as Record<string, unknown>
      ).time;
    };
    // 校验产物保留引用原样,派生发生在取值期;这里只确认两种写法共存且各自完整。
    expect(time('current')).toEqual({
      period: 'month',
      is_aggregate: true,
      param: 'report-period',
    });
    expect(time('rolling')).toEqual({
      period: 'month',
      is_aggregate: false,
      param: 'report-month',
      window: { kind: 'lastN', unit: 'month', n: 12 },
    });
  });

  it('未填值模板可校验，纯展示输入支持实际 value', (): void => {
    const raw = document();
    delete raw.params.query.dimensions[0].dim_value_list;
    for (const time of raw.params.query.times) {
      delete time.start;
      delete time.end;
    }
    raw.params.display = [{ id: 'heading', type: 'string', value: '对比报告' }];
    raw.sections[0].components[0].props.title = { param: 'heading' };
    expect(validate(raw)).toEqual([]);
  });

  interface GroupedParamDoc {
    schemaVersion: string;
    params: Record<string, unknown> & {
      query: {
        dimensions: Array<Record<string, unknown>>;
        times: Array<Record<string, unknown>>;
        time?: unknown;
      };
      display?: Array<Record<string, unknown>>;
    };
    filters?: unknown[];
    sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    dataSources: Record<
      string,
      {
        source: {
          query: {
            body: {
              dsl_list: Array<{
                output_dims: unknown[];
                filter: { time: Record<string, unknown>; dims: Array<Record<string, unknown>> };
              }>;
            };
            filterBindings?: Record<string, unknown>;
          };
        };
      }
    >;
  }

  it.each<readonly [string, (p: GroupedParamDoc) => void]>([
    [
      '旧版本不能使用新结构',
      (p): void => {
        p.schemaVersion = '6.5';
      },
    ],
    [
      '跨层ID重复',
      (p): void => {
        p.params.query.times[0].id = 'region';
      },
    ],
    [
      '单数time不接受',
      (p): void => {
        p.params.query.time = p.params.query.times[0];
        delete (p.params.query as { times?: unknown }).times;
      },
    ],
    [
      '分组不能留在顶层',
      (p): void => {
        p.params = {
          dimensions: p.params.query.dimensions,
          times: p.params.query.times,
        } as unknown as GroupedParamDoc['params'];
      },
    ],
    [
      '重复维度值',
      (p): void => {
        p.params.query.dimensions[0].dim_value_list = ['A', 'A'];
      },
    ],
    [
      '空维度值',
      (p): void => {
        p.params.query.dimensions[0].dim_value_list = [];
      },
    ],
    [
      '时间半填',
      (p): void => {
        delete p.params.query.times[0].end;
      },
    ],
    [
      '时间逆序',
      (p): void => {
        p.params.query.times[0].start = '2027-01';
      },
    ],
    [
      '非法日历',
      (p): void => {
        Object.assign(p.params.query.times[0], {
          granularity: 'date',
          start: '2026-02-29',
          end: '2026-03-01',
        });
      },
    ],
    [
      '禁止聚合设置进入参数',
      (p): void => {
        p.params.query.times[0].is_aggregate = true;
      },
    ],
    [
      '旧default不能充当实际值',
      (p): void => {
        p.params.query.times[0].default = '2026-01';
      },
    ],
    [
      '引用未知参数',
      (p): void => {
        p.dataSources.current.source.query.body.dsl_list[0].filter.time.param = 'missing';
      },
    ],
    [
      '两端点写法已退役',
      (p): void => {
        p.dataSources.current.source.query.body.dsl_list[0].filter.time = {
          period: 'month',
          is_aggregate: true,
          start: { param: 'report-period', part: 'start' },
          end: { param: 'report-period', part: 'end' },
        };
      },
    ],
    [
      '引用不能与字面量起止并存',
      (p): void => {
        p.dataSources.current.source.query.body.dsl_list[0].filter.time.start = '2026-01';
      },
    ],
    [
      '窗口与参数精度不相容',
      (p): void => {
        p.dataSources.rolling.source.query.body.dsl_list[0].filter.time.window = {
          kind: 'lastN',
          unit: 'day',
          n: 7,
        };
      },
    ],
    [
      '窗口派生要求基准为单点',
      (p): void => {
        p.dataSources.rolling.source.query.body.dsl_list[0].filter.time.param = 'report-period';
      },
    ],
    [
      '展示输入不能进查询',
      (p): void => {
        p.params.display = [{ id: 'note', type: 'string', value: '中国地区部' }];
        p.dataSources.current.source.query.body.dsl_list[0].filter.dims[0].dim_value_list = {
          param: 'note',
        };
      },
    ],
    [
      '禁止引用字段名',
      (p): void => {
        p.dataSources.current.source.query.body.dsl_list[0].output_dims = [{ param: 'region' }];
      },
    ],
    [
      '目标维度必须一致',
      (p): void => {
        p.params.query.dimensions[0].dim_name = 'office';
      },
    ],
    [
      '不允许可选查询时间',
      (p): void => {
        p.params.query.times[0].required = false;
      },
    ],
    [
      '聚合精度不兼容',
      (p): void => {
        p.dataSources.current.source.query.body.dsl_list[0].filter.time.period = 'day';
      },
    ],
    [
      '原位与筛选不能双控',
      (p): void => {
        p.dataSources.current.source.query.filterBindings = { period: { target: 'time' } };
      },
    ],
  ])('%s', (_, mutate): void => {
    const raw = document();
    mutate(raw);
    expect(validate(raw).length).toBeGreaterThan(0);
  });
});

describe('inline-param-contract', (): void => {
  const validate = __m_validate_3;
  interface InlineParamVector {
    name: string;
    input: unknown;
    expected: unknown;
  }

  const vectors = JSON.parse(
    readFileSync(
      new URL(
        '../../../contracts/metriccanvas/page/conformance/inline-params.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as { cases: InlineParamVector[] };

  it.each(vectors.cases)('shared inline contract: $name', (vector): void => {
    expect(normalizePageDocument(vector.input)).toEqual(vector.expected);
    expect(validate(vector.input).length === 0).toBe(
      ['unfilled-template', 'filled-range', 'anchor-window'].includes(vector.name),
    );
  });

  it('accepts a complete unfilled Page, but never executes it without required values', (): void => {
    expect(validate(fixture)).toEqual([]);
    expect(resolvePublicParams(fixture).ok).toBe(false);
  });
  it('rejects old-version required omission and uncontrolled/malformed query references', (): void => {
    interface InlineMutationDoc {
      schemaVersion: string;
      params: unknown[];
      dataSources: Record<
        string,
        {
          source: {
            query: {
              body: {
                dsl_list: Array<{
                  output_metrics: unknown[];
                  filter: {
                    dims: Array<{ dim_value_list: unknown }>;
                    time: Record<string, unknown>;
                  };
                }>;
              };
              paramBindings?: Record<string, unknown>;
            };
          };
        }
      >;
      sections: Array<{ components: unknown[] }>;
    }
    const mutations: Array<(p: InlineMutationDoc) => void> = [
      (p): void => {
        p.schemaVersion = '6.4';
        p.params = [{ id: 'region', type: 'string' }];
        p.dataSources = {};
        p.sections[0].components.pop();
      },
      (p): void => {
        p.dataSources.tokens.source.query.body.dsl_list[0].output_metrics = [{ param: 'region' }];
      },
      (p): void => {
        p.dataSources.tokens.source.query.body.dsl_list[0].filter.dims[0].dim_value_list = {
          param: 'region',
          extra: 1,
        };
      },
      (p): void => {
        p.dataSources.tokens.source.query.body.dsl_list[0].filter.time.part = 'other';
      },
      (p): void => {
        p.dataSources.tokens.source.query.paramBindings = {
          region: { target: 'dimension', queryField: 'other' },
        };
      },
    ];
    for (const mutate of mutations) {
      const p = structuredClone(fixture) as unknown as InlineMutationDoc;
      mutate(p);
      expect(validate(p).length).toBeGreaterThan(0);
    }
  });
  it('resolves complete typed values and text together, preserving a filled reference document', (): void => {
    const result = resolvePublicParams(fixture, {
      region: ['中国区'],
      'report-period': { start: '2026-01', end: '2026-06', granularity: 'month' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect((result.resolvedPage.sections[0].components[1].props as { body?: string }).body).toBe(
      '2026-01 至 2026-06',
    );
    expect(result.document.dataSources).toEqual(fixture.dataSources);
    expect(resolvePublicParams({ ...fixture, sections: [] }).ok).toBe(false);
  });
});

describe('resolve-page-params', (): void => {
  const resolvePageParams = __m_resolvePageParams_2;
  const template = (): typeof fixture => structuredClone(fixture);

  describe('resolvePageParams', (): void => {
    it('materializes only an execution copy and preserves the template references', (): void => {
      const input = template();
      const result = resolvePageParams(input, {
        region: ['中国区'],
        'report-period': { start: '2026-01', end: '2026-06', granularity: 'month' },
      });
      expect(result.ok).toBe(true);
      expect(
        input.dataSources.tokens.source.query.body.dsl_list[0].filter.dims[0].dim_value_list,
      ).toEqual({ param: 'region' });
      if (!result.ok) {
        throw new Error(JSON.stringify(result.issues));
      }
      const tokenSource = result.resolvedPage.dataSources.tokens.source;
      if (tokenSource.type !== 'query') {
        throw new Error('expected query source');
      }
      const query = (
        requiredFixture(tokenSource.query.body, 'body').dsl_list[0] as {
          filter: { dims: Array<{ dim_value_list: unknown }>; time: unknown };
        }
      ).filter;
      expect(query.dims[0].dim_value_list).toEqual(['中国区']);
      expect(query.time).toMatchObject({ start: '2026-01', end: '2026-06' });
    });

    it('runs the example and resolves its saved inputs identically to supplied values', (): void => {
      const stdout = execFileSync(
        process.execPath,
        ['--import', 'tsx', 'packages/page/examples/resolve-page-params.ts'],
        { encoding: 'utf8' },
      );
      const output: { document: unknown; dqe: unknown } = JSON.parse(stdout);
      const supplied = resolvePageParams(template(), {
        region: ['中国区'],
        'report-period': { start: '2026-01', end: '2026-06' },
      });
      if (!supplied.ok) {
        throw new Error(JSON.stringify(supplied.issues));
      }
      const source = supplied.resolvedPage.dataSources.tokens.source;
      if (source.type !== 'query') {
        throw new Error('expected query source');
      }
      expect(output).toEqual({ document: supplied.document, dqe: source.query.body });
      expect(resolvePageParams(output.document)).toEqual(supplied);
    });

    it('rejects a scalar even when only one grouped dimension value is supplied', (): void => {
      const result = resolvePageParams(template(), {
        region: '中国区',
        'report-period': { start: '2026-01', end: '2026-06' },
      });
      expect(result).toMatchObject({
        ok: false,
        issues: [{ code: 'INVALID_VALUE', path: '/params/query/dimensions/0', param: 'region' }],
      });
    });

    it('fails closed for missing, unknown, and wrong-spelled supplied values', (): void => {
      expect(resolvePageParams(template()).ok).toBe(false);
      expect(
        resolvePageParams(template(), { report_period: '2026-01' }).issues.map((x): string => x.message),
      ).toContain('未知输入:report_period');
      expect(resolvePageParams(template(), { region: [] }).ok).toBe(false);
    });
    it('accepts leap-day closed intervals, rejects bad calendars, and never falls back from invalid explicit inputs', (): void => {
      const raw = template() as ReturnType<typeof template> & {
        params: { query: { times: Array<{ granularity: string }> } };
        dataSources: {
          tokens: {
            source: {
              query: { body: { dsl_list: Array<{ filter: { time: { period: string } } }> } };
            };
          };
        };
      };
      raw.params.query.times[0].granularity = 'date';
      raw.dataSources.tokens.source.query.body.dsl_list[0].filter.time.period = 'day';
      const values = {
        region: ['中国区'],
        'report-period': { start: '2024-02-29', end: '2024-03-01', granularity: 'date' },
      };
      const r = resolvePageParams(raw, values);
      expect(r.ok).toBe(true);
      if (!r.ok) {
        throw Error('fixture');
      }
      expect(resolvePageParams(r.document, { region: [] }).ok).toBe(false);
      expect(
        resolvePageParams(raw, {
          ...values,
          'report-period': { ...values['report-period'], start: '2025-02-29' },
        }).ok,
      ).toBe(false);
      expect(
        resolvePageParams(raw, {
          ...values,
          'report-period': { ...values['report-period'], start: '2024-03-02' },
        }).ok,
      ).toBe(false);
      expect(resolvePageParams(raw, values)).toEqual(r);
    });
  });

  it('fills grouped templates without flattening declarations or mixing independent time ranges', (): void => {
    const input = structuredClone(groupedFixture);
    delete (input.params.query.dimensions[0] as { dim_value_list?: string[] }).dim_value_list;
    for (const time of input.params.query.times) {
      delete (time as { start?: string }).start;
      delete (time as { end?: string }).end;
    }
    const before = structuredClone(input);
    expect(resolvePageParams(input).ok).toBe(false);
    const values = {
      region: ['欧洲地区部'],
      'report-period': { start: '2026-07', end: '2026-09' },
      'report-month': { start: '2026-09', end: '2026-09' },
    };
    const result = resolvePageParams(input, values);
    if (!result.ok) {
      throw Error(JSON.stringify(result.issues));
    }
    expect(input).toEqual(before);
    expect(result.document.params).toEqual({
      query: {
        dimensions: [{ ...before.params.query.dimensions[0], dim_value_list: values.region }],
        times: before.params.query.times.map(
          (time): typeof time & { start: string; end: string } => ({
            ...time,
            ...values[time.id as 'report-period' | 'report-month'],
          }),
        ),
      },
    });
    for (const [id, period] of [
      ['current', { start: '2026-07', end: '2026-09' }],
      ['rolling', { start: '2025-10', end: '2026-09' }],
    ] as const) {
      const source = result.resolvedPage.dataSources[id].source;
      if (source.type !== 'query') {
        throw Error('expected query');
      }
      expect(requiredFixture(source.query.body, 'body').dsl_list[0].filter).toMatchObject({
        dims: [{ dim_name: 'region', dim_value_list: values.region }],
        time: period,
      });
    }
    expect(resolvePageParams(result.document)).toEqual(result);
    expect(
      resolvePageParams(input, { ...values, 'report-month': { start: '2026-08', end: '2026-09' } })
        .ok,
    ).toBe(false);
  });
});

describe('tokens-parameter-roundtrip', (): void => {
  const validate = __m_validate_4;
  afterEach((): ReturnType<typeof vi.useRealTimers> => vi.useRealTimers());
  function tokensTemplate(): {
    e: Extract<ReturnType<typeof extractPageParams>, { ok: true }>;
    s: Extract<ReturnType<typeof applyPageParamSelection>, { ok: true }>;
  } {
    const identities = Object.fromEntries(
      Object.keys(tokenPage.dataSources).map((id): [string, { 区域: string }] => [
        id,
        { 区域: 'region' },
      ]),
    );
    const e = extractPageParams(tokenPage, {
      baseline: 'tokens-r1',
      timeIdentities: Object.fromEntries(
        Object.keys(tokenPage.dataSources).map((id): [string, string] => [
          id,
          'tokens-business-period',
        ]),
      ),
      dimensionIdentities: identities,
    });
    if (!e.ok) {
      throw Error(JSON.stringify(e.issues));
    }
    const s = applyPageParamSelection(
      e,
      e.candidates.map((c): string => c.id),
    );
    if (!s.ok) {
      throw Error(JSON.stringify(s.issues));
    }
    return { e, s };
  }
  it('Tokens: all five verified queries round-trip, changed region/period changes only values and authorized DQE targets', (): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 15));
    const original = structuredClone(tokenPage);
    const { e, s } = tokensTemplate();
    expect(e.candidates.map((c): Array<string | number | boolean> => [c.id, c.coveredQueries.length, c.defaultSelected])).toEqual([
      ['region', 5, true],
      ['report-period', 5, true],
    ]);
    expect(validate(s.document)).toEqual([]);
    expect(Object.values(s.document.dataSources).every((d): boolean => !('initial' in d.source))).toBe(true);
    for (const inputs of [
      s.originalValues,
      {
        region: ['欧洲区'],
        'report-period': { start: '2026-07', end: '2026-12', granularity: 'month' },
      },
    ]) {
      const r = resolvePublicParams(s.document, inputs);
      expect(r.ok).toBe(true);
      if (!r.ok) {
        throw Error(JSON.stringify(r.issues));
      }
      const stripped = structuredClone(r.document);
      if (Array.isArray(stripped.params) || !stripped.params) {
        throw Error('expected grouped parameters');
      }
      for (const p of stripped.params.query?.dimensions ?? []) {
        delete p.dim_value_list;
      }
      for (const p of stripped.params.query?.times ?? []) {
        delete p.start;
        delete p.end;
      }
      expect(stripped).toEqual(s.document);
      expect(resolvePublicParams(s.document, inputs)).toEqual(r);
      interface SourceQueryBody {
        dsl_list: Array<{
          filter: { dims: Array<{ dim_value_list: unknown }>; time: Record<string, unknown> };
        }>;
      }
      for (const [id, ds] of Object.entries(r.resolvedPage.dataSources)) {
        if (ds.source.type !== 'query') {
          throw Error('query');
        }
        const before = structuredClone(
          (
            tokenPage.dataSources as Record<
              string,
              { source: { query: { body: SourceQueryBody } } }
            >
          )[id].source.query.body,
        );
        before.dsl_list[0].filter.dims[0].dim_value_list = inputs.region;
        const periodInput = inputs['report-period'] as { start: string; end: string };
        Object.assign(before.dsl_list[0].filter.time, {
          start: periodInput.start,
          end: periodInput.end,
        });
        const time = before.dsl_list[0].filter.time;
        delete time.start;
        delete time.end;
        expect(ds.source.query.body).toEqual(before);
        expect(
          r.resolvedPage.filters?.find(
            (f): f is TimeRangeFilterDeclaration => f.type === 'timeRange',
          )?.default,
        ).toEqual({
          from: periodInput.start,
          to: periodInput.end,
        });
      }
    }
    expect(tokenPage).toEqual(original);
  });
  it('rejects a removed date filter before creating a partial parameter binding', (): void => {
    const { e } = tokensTemplate();
    const period = requiredFixture(
      e.candidates.find((item): boolean => item.id === 'report-period'),
      'report-period',
    );
    period.locations[0].filterId = 'removed-period';
    const before = structuredClone(e);
    expect(applyPageParamSelection(e, [period.id])).toEqual({
      ok: false,
      issues: [{ code: 'INVALID_PAGE', path: '/dataSources', message: '日期筛选类型不匹配' }],
    });
    expect(e).toEqual(before);
  });

  it('rejects an incomplete period declaration before writing any filter', (): void => {
    const { e } = tokensTemplate();
    const period = requiredFixture(
      e.candidates.find((item): boolean => item.id === 'report-period'),
      'report-period',
    );
    delete period.declaration.granularity;
    const before = structuredClone(e);
    expect(applyPageParamSelection(e, [period.id])).toEqual({
      ok: false,
      issues: [{ code: 'INVALID_PAGE', path: '/dataSources', message: '分组参数不支持此提取类型' }],
    });
    expect(e).toEqual(before);
  });

  it.each(['invalid', '/gone/field', '/id/field', '/sections/0/removed'])(
    'reports a stale dimension location %s without changing the extraction',
    (path): void => {
      const { e } = tokensTemplate();
      const region = requiredFixture(
        e.candidates.find((item): boolean => item.id === 'region'),
        'region',
      );
      region.locations[0].path = path;
      const before = structuredClone(e);
      expect(applyPageParamSelection(e, [region.id])).toEqual({
        ok: false,
        issues: [{ code: 'INVALID_PAGE', path, message: '参数位置已改变，须重新提取' }],
      });
      expect(e).toEqual(before);
    },
  );

  it('stable ids survive label changes and repeated preparation; stale source and unknown selections fail closed', (): void => {
    const { e } = tokensTemplate();
    const previous = structuredClone(e.candidates);
    previous[0].declaration.label = '不同显示名';
    const next = extractPageParams(tokenPage, {
      baseline: 'tokens-r2',
      timeIdentities: Object.fromEntries(
        Object.keys(tokenPage.dataSources).map((id): [string, string] => [
          id,
          'tokens-business-period',
        ]),
      ),
      dimensionIdentities: Object.fromEntries(
        Object.keys(tokenPage.dataSources).map((id): [string, { 区域: string }] => [
          id,
          { 区域: 'region' },
        ]),
      ),
      previousCandidates: previous,
    });
    expect(next.ok && next.candidates.map((c): string => c.id)).toEqual(e.candidates.map((c): string => c.id));
    expect(applyPageParamSelection(e, ['report_period']).ok).toBe(false);
    e.source.id = 'changed';
    expect(applyPageParamSelection(e, []).ok).toBe(false);
  });
  it('coverage defaults require a strict majority and more than one query, without extracting groupBy or metric conditions', (): void => {
    const raw = structuredClone(tokenPage) as unknown as {
      dataSources: Record<
        string,
        {
          fields: Record<string, unknown>;
          source: {
            type: string;
            query: {
              body: {
                dsl_list: Array<{
                  filter: { dims: Array<{ dim_value_list: string[] }>; metrics?: unknown[] };
                }>;
              };
            };
          };
        }
      >;
    };
    const ids = Object.keys(raw.dataSources);
    for (const [i, id] of ids.entries()) {
      raw.dataSources[id].source.query.body.dsl_list[0].filter.dims[0].dim_value_list = [
        i < 3 ? '中国区' : '欧洲区',
      ];
      raw.dataSources[id].source.query.body.dsl_list[0].filter.metrics = [
        { metric_name: 'Tokens消耗量', operator: 'gt', value: 100 },
      ];
    }
    const e = extractPageParams(raw, {
      baseline: 'coverage-r1',
      timeIdentities: Object.fromEntries(ids.map((id): [string, string] => [id, 'tokens-business-period'])),
      dimensionIdentities: Object.fromEntries(ids.map((id): [string, { 区域: string }] => [id, { 区域: 'region' }])),
    });
    if (!e.ok) {
      throw Error(JSON.stringify(e.issues));
    }
    const dimensions = e.candidates.filter((c): boolean => c.declaration.type === 'dimension');
    expect(dimensions).toHaveLength(2);
    expect(dimensions.find((c): boolean => c.originalValue === '中国区')).toMatchObject({
      defaultSelected: true,
      uncoveredQueries: expect.any(Array),
    });
    expect(dimensions.find((c): boolean => c.originalValue === '欧洲区')?.defaultSelected).toBe(false);
    expect(e.candidates).toHaveLength(3);
    const chosen = requiredFixture(
      dimensions.find((c): boolean => c.originalValue === '中国区'),
      '中国区',
    );
    const selected = applyPageParamSelection(e, [chosen.id]);
    if (!selected.ok) {
      throw Error(JSON.stringify(selected.issues));
    }
    for (const id of chosen.uncoveredQueries) {
      expect(selected.document.dataSources[id]).toEqual({
        ...raw.dataSources[id],
        source: { type: 'query', query: raw.dataSources[id].source.query },
      });
    }
  });
  it('composite literal text requires an explicit reviewed replacement, never a global string substitution', (): void => {
    const raw = structuredClone(tokenPage);
    (raw.sections[0].components[0] as { props: Record<string, unknown> }).props = {
      body: '中国区：Tokens',
    };
    const e = extractPageParams(raw, {
      baseline: 'r1',
      dimensionIdentities: Object.fromEntries(
        Object.keys(raw.dataSources).map((id): [string, { 区域: string }] => [id, { 区域: 'region' }]),
      ),
    });
    if (!e.ok) {
      throw Error('fixture');
    }
    expect(applyPageParamSelection(e, ['region']).ok).toBe(false);
    const selected = applyPageParamSelection(e, ['region'], {
      '/sections/0/components/0/props/body': { param: 'region' },
    });
    expect(selected.ok).toBe(true);
    const none = applyPageParamSelection(e, []);
    expect(none.ok && none.document.sections).toEqual(raw.sections);
  });
});

describe('extract-page-params', (): void => {
  type ConcreteSource = RawSourceFixture & {
    source: {
      query: {
        body: {
          dsl_list: Array<{
            output_dims?: string[];
            filter: {
              time: Record<string, unknown>;
              dims: Array<{ dim_name: string; dim_value_list: string[] }>;
            };
          }>;
        };
        filterBindings?: unknown;
      };
    };
  };
  type ConcretePage = RawPageFixture<Record<string, ConcreteSource>, { components: unknown[] }>;
  function concrete(): ConcretePage {
    const resolved = resolvePublicParams(filled);
    if (!resolved.ok) {
      throw Error('fixture');
    }
    const p: ConcretePage = JSON.parse(JSON.stringify(resolved.resolvedPage));
    delete p.params;
    p.dataSources.trend = structuredClone(p.dataSources.tokens);
    p.dataSources.trend.source.query.body.dsl_list[0].filter.time.is_aggregate = false;
    p.sections[0].components = [
      { id: 'title', type: 'text', layout: { span: 12 }, props: { body: 'Tokens' } },
    ];
    return p;
  }
  it('extracts identical trusted dimension identity/range, selects explicitly and round-trips original DQE', (): void => {
    const p = concrete();
    const extraction = extractPageParams(p, {
      baseline: 'revision-1',
      timeIdentities: { tokens: 'report-period', trend: 'report-period' },
      dimensionIdentities: { tokens: { 区域: 'region' }, trend: { 区域: 'region' } },
    });
    expect(extraction.ok).toBe(true);
    if (!extraction.ok) {
      throw Error(JSON.stringify(extraction.issues));
    }
    expect(extraction.candidates).toHaveLength(2);
    expect(extraction.candidates.every((c): boolean => c.defaultSelected)).toBe(true);
    const selected = applyPageParamSelection(
      extraction,
      extraction.candidates.map((c): string => c.id),
    );
    expect(selected.ok).toBe(true);
    if (!selected.ok) {
      throw Error(JSON.stringify(selected.issues));
    }
    if (Array.isArray(selected.document.params) || !selected.document.params) {
      throw Error('expected grouped parameters');
    }
    expect(
      selected.document.params.query?.dimensions?.every(
        (dimension): boolean => dimension.dim_value_list === undefined,
      ),
    ).toBe(true);
    expect(
      selected.document.params.query?.times?.every(
        (range): boolean => range.start === undefined && range.end === undefined,
      ),
    ).toBe(true);
    const result = resolvePublicParams(selected.document, selected.originalValues);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    for (const id of Object.keys(p.dataSources)) {
      const resolvedSource = result.resolvedPage.dataSources[id].source;
      if (resolvedSource.type !== 'query') {
        throw Error('expected query');
      }
      const after = resolvedSource.query;
      const original = p.dataSources[id].source.query.body.dsl_list[0].filter.time;
      const filter = result.resolvedPage.filters?.find(
        (f): f is TimeRangeFilterDeclaration => f.type === 'timeRange',
      );
      expect(filter?.default).toEqual({ from: original.start, to: original.end });
      expect(
        (requiredFixture(after.body, 'body').dsl_list[0] as { filter: { time: unknown } }).filter
          .time,
      ).toEqual({
        period: original.period,
        is_aggregate: original.is_aggregate,
      });
      expect(after.filterBindings).toBeDefined();
    }
    expect(p.params).toBeUndefined();
  });
  it('does not merge same-named dimensions without identity or different values; single-source is unselected', (): void => {
    const p = concrete();
    p.dataSources.trend.source.query.body.dsl_list[0].filter.dims[0].dim_value_list = ['全球'];
    const e = extractPageParams(p, { baseline: 'revision-1' });
    expect(e.ok).toBe(true);
    if (!e.ok) {
      return;
    }
    expect(e.candidates.filter((c): boolean => c.declaration.type === 'dimension')).toHaveLength(2);
    expect(
      e.candidates
        .filter((c): boolean => c.declaration.type === 'dimension')
        .every((c): boolean => !c.defaultSelected),
    ).toBe(true);
    const single = concrete();
    delete single.dataSources.trend;
    const s = extractPageParams(single, { baseline: 'revision-2' });
    if (!s.ok) {
      throw Error('failed');
    }
    expect(s.candidates.every((c): boolean => !c.defaultSelected)).toBe(true);
  });
  it('rejects extraction when a dimension is already owned by a filter', (): void => {
    const p = concrete();
    p.filters = [
      { id: 'region-filter', type: 'dimension', dimension: 'region', default: ['中国区'] },
    ];
    p.dataSources.tokens.fields.region = { type: 'string', role: 'dimension', queryField: '区域' };
    p.dataSources.tokens.source.query.body.dsl_list[0].output_dims = ['区域'];
    p.dataSources.tokens.source.query.filterBindings = {
      'region-filter': { target: 'dimension', queryField: '区域' },
    };
    p.dataSources.tokens.source.query.body.dsl_list[0].filter.dims.push({
      dim_name: '模型',
      dim_value_list: ['m1'],
    });
    const e = extractPageParams(p, {
      baseline: 'r1',
      dimensionIdentities: { tokens: { 区域: 'region' }, trend: { 区域: 'region' } },
    });
    if (!e.ok) {
      throw Error(JSON.stringify(e.issues));
    }
    expect(applyPageParamSelection(e, ['region']).ok).toBe(false);
  });
});

describe('param-bindings', (): void => {
  const validate = __m_validate_5;
  const template = (): ParamBindingDoc =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/dimension-params-page.json', 'utf8'),
    );
  it('单/多值参数与部分共享目标合法，规范化保留原文参数', (): void => {
    const raw = template();
    expect(validate(raw)).toEqual([]);
    expect(normalizePageDocument(raw)).toEqual({ ok: true, document: raw, errors: [] });
    raw.params[0].multiple = false;
    raw.params[0].default = 'APAC';
    expect(validate(raw)).toEqual([]);
  });
  interface ParamBindingDoc {
    schemaVersion: string;
    params: Array<Record<string, unknown>>;
    filters: Array<Record<string, unknown>>;
    dataSources: Record<
      string,
      {
        source: {
          query: {
            body: { dsl_list: Array<{ filter: { dims: unknown[] } }> };
            paramBindings: Record<string, Record<string, unknown>>;
          };
        };
      }
    >;
  }
  it.each<readonly [string, (p: ParamBindingDoc) => void, string]>([
    [
      '旧版本拒绝',
      (p): void => {
        p.schemaVersion = '6.1';
      },
      '/schemaVersion',
    ],
    [
      '默认形状',
      (p): void => {
        p.params[0].default = 'APAC';
      },
      '/params/0/default',
    ],
    [
      '重复值',
      (p): void => {
        p.params[0].default = ['APAC', 'APAC'];
      },
      '/params/0/default',
    ],
    [
      '未知参数',
      (p): void => {
        p.filters[0].initialParam = 'missing';
      },
      '/filters/0/initialParam',
    ],
    [
      '双默认',
      (p): void => {
        p.filters[0].default = ['EU'];
      },
      '/filters/0/initialParam',
    ],
    [
      '查询双默认',
      (p): void => {
        p.dataSources.sales.source.query.body.dsl_list[0].filter.dims = [
          { dim_name: 'region', dim_value_list: ['EU'] },
        ];
      },
      '/dataSources/sales/source/query/paramBindings/regions',
    ],
    [
      '错目标',
      (p): void => {
        p.dataSources.sales.source.query.paramBindings.regions.queryField = 'another';
      },
      '/dataSources/sales/source/query/filterBindings/region-filter',
    ],
    [
      '未知目标参数',
      (p): void => {
        p.dataSources.shared.source.query.paramBindings.missing = {
          target: 'dimension',
          queryField: 'other',
        };
      },
      '/dataSources/shared/source/query/paramBindings/missing',
    ],
    [
      '同目标双来源',
      (p): void => {
        p.dataSources.shared.source.query.paramBindings.segment.queryField = 'region';
      },
      '/dataSources/shared/source/query/paramBindings/segment',
    ],
    [
      '标量误绑维度',
      (p): void => {
        p.params[1].type = 'string';
      },
      '/dataSources/shared/source/query/paramBindings/segment',
    ],
  ])('%s拒绝且可定位', (_, mutate, path): void => {
    const raw = template();
    mutate(raw);
    expect(validate(raw)).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'SCHEMA_ERROR', path })]),
    );
  });
});

describe('migrate-param-bindings', (): void => {
  const requiredDimensions = structuredClone(dimensionPage);
  requiredDimensions.params[1].required = true;
  requiredDimensions.params[1].default = 'Enterprise';
  it.each([timePage, requiredDimensions, flowPage])(
    'explicit migration preserves every executed DQE body and the original',
    (page): void => {
      const original = JSON.stringify(page);
      const migrated = migrateParamBindings(page);
      expect(migrated.ok, JSON.stringify(migrated.issues)).toBe(true);
      if (!migrated.ok) {
        throw Error(JSON.stringify(migrated.issues));
      }
      const before = resolvePublicParams(page);
      const after = resolvePublicParams(migrated.document);
      expect(before.ok && after.ok).toBe(true);
      if (!before.ok || !after.ok) {
        return;
      }
      for (const id of Object.keys(page.dataSources)) {
        const a = before.resolvedPage.dataSources[id].source;
        const b = after.resolvedPage.dataSources[id].source;
        if (a.type === 'query' && b.type === 'query') {
          expect(b.query.body).toEqual(a.query.body);
        }
      }
      expect(JSON.stringify(page)).toBe(original);
    },
  );
  it('rejects optional legacy query bindings instead of silently changing their semantics', (): void => {
    expect(migrateParamBindings(dimensionPage).ok).toBe(false);
  });
});

describe('apply-param-candidates legacy layoutForm compatibility', (): void => {
  it('does not insert reportHeader when extracting date params from a legacy layoutForm dashboard page', (): void => {
    const legacyDashboard = structuredClone(tokenPage) as unknown as Record<string, unknown> & {
      layout?: string;
      layoutForm?: string;
      sections: Array<{ components: Array<{ type: string }> }>;
    };
    delete legacyDashboard.layout;
    legacyDashboard.layoutForm = 'dashboard';
    const beforeSnapshot = JSON.stringify(legacyDashboard);

    const extracted = extractPageParams(legacyDashboard, {
      baseline: 'legacy-dashboard-r1',
      timeIdentities: Object.fromEntries(
        Object.keys(tokenPage.dataSources).map((id): [string, string] => [
          id,
          'tokens-business-period',
        ]),
      ),
    });
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) {
      throw Error(JSON.stringify(extracted.issues));
    }
    const dateCandidate = requiredFixture(
      extracted.candidates.find((c): boolean => c.declaration.type === 'timeRange'),
      '日期参数候选',
    );
    const applied = applyPageParamSelection(extracted, [dateCandidate.id]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) {
      throw Error(JSON.stringify(applied.issues));
    }
    const components = applied.document.sections.flatMap((section) => section.components);
    expect(components.some((component): boolean => component.type === 'reportHeader')).toBe(false);
    expect((applied.document as unknown as Record<string, unknown>).layoutForm).toBe('dashboard');
    expect(JSON.stringify(legacyDashboard)).toBe(beforeSnapshot);
    expect(canonicalizeJson(extracted.source)).toBe(extracted.sourceKey);
  });
});
