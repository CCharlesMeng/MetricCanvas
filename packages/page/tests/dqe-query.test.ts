import { readFileSync } from 'node:fs';
import type { RawPageFixture, RawSectionFixture } from './fixtures/raw-page';
import type { Component } from '../src/page-types';
import type { FieldValue } from '../src/fields/field';
import type { TypedError } from '../src/errors';
import type { DqeQueryDefinition } from '../src/query/query-primitives';
import { describe, expect, it } from 'vitest';
import { parsePage, validate } from '../src/validate';
import {
  initializeQueryParams,
  QUERY_LANGUAGES,
  declaredPaginationLimit,
  isQueryLanguage,
  type JsonObject,
  type JsonValue,
  type PageQuery,
} from '../src/query';
import { objectDateBoundary } from '../src/query/dqe-object';
import { selectQuery, queryLeaves } from '../src/query/query-selection';
import { queryFilterIds } from '../src/filters/amount-filter';
import { pageSelectionVariants } from '../src/query/selection-variants';
import {
  normalizeQueryRows,
  validateContractRows,
  type QueryFieldDefinition,
  normalizeDisplayQueryRows,
  rowCellFallback,
  type QueryDataSourceFieldDefinition,
} from '../src/internal';
import { evaluateCondition, type ConditionContext } from '../src/condition';
import { conditionZ } from '../src/schema/condition';
import { requiredFixture } from './fixtures/required-fixture';

describe('dqe-query', (): void => {
  // 输入尚未经校验，允许测试非法映射、公式和不同组件的字段。
  interface RawQueryInput {
    schemaVersion: string;
    id: string;
    filters: unknown[];
    dataSources: Record<
      string,
      {
        fields: Record<string, Record<string, unknown>>;
        source: {
          type: string;
          initial?: { rows: unknown[]; capturedAt: string; totalCount?: number };
          query: {
            language: string;
            body: {
              dsl_list: Array<{
                filter: Record<string, unknown>;
                output_metrics: unknown[];
                output_dims: string[];
                order: Record<string, unknown>;
              }>;
            };
            filterBindings: Record<string, unknown>;
          };
        };
      }
    >;
    sections: Array<{
      id: string;
      components: Array<{ [key: string]: unknown; props: Record<string, unknown> }>;
    }>;
  }

  function rawPage(): RawQueryInput {
    return {
      schemaVersion: '6.5',
      id: 'dqe-page',
      filters: [
        {
          id: 'region-filter',
          type: 'dimension',
          dimension: 'region',
          default: ['cn'],
        },
      ],
      dataSources: {
        overview: {
          fields: {
            level: {
              queryField: '客户级别',
              type: 'string',
              role: 'dimension',
            },
            count: {
              queryField: 'NA客户数',
              type: 'number',
              role: 'measure',
            },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['客户级别'],
                    output_metrics: ['NA客户数'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                'region-filter': { target: 'dimension', queryField: '地区部' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'card',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'overview' },
              props: {
                rows: [
                  {
                    label: '卓越',
                    valueField: {
                      data: 'main',
                      field: 'count',
                      match: { field: 'level', equals: '卓越NA' },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  describe('raw DQE 页面查询', (): void => {
    it('使用现有查询字段映射归一化内嵌初始行', (): void => {
      const document = rawPage();
      document.dataSources.overview.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [{ 客户级别: '卓越NA', NA客户数: 15 }],
        totalCount: 1,
      };

      const parsed = parsePage(document);

      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors, null, 2));
      }
      const source = parsed.page.dataSources.overview?.source;
      expect(source?.type).toBe('query');
      if (source?.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      expect(source.initial?.rows).toEqual([{ level: '卓越NA', count: 15 }]);
    });

    it('显式结果字段映射、筛选绑定与标量行匹配通过校验', (): void => {
      expect(validate(rawPage())).toEqual([]);
    });

    it('拒绝隐式字段映射与未覆盖的 DQE 输出', (): void => {
      const page = rawPage();
      delete page.dataSources.overview.fields.count.queryField;
      expect(validate(page)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringContaining('/fields/count'),
          }),
        ]),
      );
    });

    it('拒绝多个页面字段映射同一个 DQE 字段', (): void => {
      const page = rawPage();
      page.dataSources.overview.fields.duplicate = {
        queryField: 'NA客户数',
        type: 'number',
        role: 'measure',
      };
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/overview/fields/duplicate/queryField',
        }),
      );
    });

    it('使用公式指标的 alias 作为 DQE 响应字段', (): void => {
      const page = rawPage();
      page.dataSources.overview.source.query.body.dsl_list[0].output_metrics = [
        { formula: 'COUNT(*)', alias: '数量' },
      ];
      page.dataSources.overview.fields.count.queryField = '数量';

      expect(validate(page)).toEqual([]);
    });

    it('接受 DQE 时间粒度返回列且保留旧页面的基础列名', (): void => {
      const page = rawPage();
      const item = page.dataSources.overview.source.query.body.dsl_list[0];
      item.output_dims = ['周期'];
      item.filter.time = { period: 'month', start: '2026-06', end: '2026-08' };
      page.dataSources.overview.fields.level.queryField = '周期(month)';
      page.dataSources.overview.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [{ '周期(month)': '2026-08', NA客户数: 15 }],
        totalCount: 1,
      };
      expect(validate(page)).toEqual([]);
      page.dataSources.overview.fields.level.queryField = '周期';
      page.dataSources.overview.source.initial.rows = [{ 周期: '2026-08', NA客户数: 15 }];
      expect(validate(page)).toEqual([]);
      page.dataSources.overview.fields.level.queryField = '周期(year)';
      delete page.dataSources.overview.source.initial;
      expect(validate(page)).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'QUERY_MAPPING_ERROR' })]),
      );
    });

    it('递归映射一层对象数组并以 detail 角色交给明细排行卡', (): void => {
      const page = rawPage();
      page.dataSources.overview.fields.attributions = {
        queryField: '云服务流水归因明细',
        type: 'recordList',
        role: 'detail',
        items: {
          fields: {
            service: {
              queryField: '云服务',
              type: 'string',
              role: 'dimension',
            },
            delta: {
              queryField: '云服务归因波动金额',
              type: 'number',
              role: 'measure',
            },
            reason: {
              queryField: '云服务波动原因',
              type: 'string',
              role: 'dimension',
            },
          },
        },
      };
      page.dataSources.overview.source.query.body.dsl_list[0].output_metrics.push(
        '云服务流水归因明细',
      );
      page.dataSources.overview.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [
          {
            客户级别: '卓越NA',
            NA客户数: 15,
            云服务流水归因明细: [
              {
                云服务: 'ModelArts',
                云服务归因波动金额: -1200,
                云服务波动原因: '到期未续订',
              },
            ],
          },
        ],
        totalCount: 1,
      };
      page.sections[0].components = [
        {
          id: 'ranking',
          type: 'rankingDetailCard',
          layout: { span: 12 },
          data: { main: 'overview' },
          props: {
            nameField: 'level',
            valueField: 'count',
            details: {
              field: 'attributions',
              titleField: 'service',
              valueField: { field: 'delta', format: 'number-grouped' },
              descriptionField: 'reason',
            },
          },
        },
      ];

      const parsed = parsePage(page);

      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors, null, 2));
      }
      const source = parsed.page.dataSources.overview?.source;
      if (source?.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      expect(source.initial?.rows).toEqual([
        {
          level: '卓越NA',
          count: 15,
          attributions: [{ service: 'ModelArts', delta: -1200, reason: '到期未续订' }],
        },
      ]);
    });

    it('把嵌套明细维度类型错误定位到明细项与原始字段', (): void => {
      const page = rawPage();
      page.dataSources.overview.fields.attributions = {
        queryField: '归因明细',
        type: 'recordList',
        role: 'detail',
        items: {
          fields: {
            delta: {
              queryField: '波动金额',
              type: 'number',
              role: 'dimension',
            },
          },
        },
      };
      page.dataSources.overview.source.query.body.dsl_list[0].output_metrics.push('归因明细');
      page.dataSources.overview.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [{ 客户级别: '卓越NA', NA客户数: 15, 归因明细: [{ 波动金额: '非数字' }] }],
      };

      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/overview/source/initial/rows/0/归因明细/0/波动金额',
        }),
      );
    });

    it('把 DQE 语义 HTML 映射为受控 detail 字段', (): void => {
      const page = rawPage();
      page.dataSources.overview.fields.attributions = {
        queryField: '归因明细HTML',
        type: 'semanticHtml',
        role: 'detail',
      };
      page.dataSources.overview.source.query.body.dsl_list[0].output_metrics.push('归因明细HTML');
      page.dataSources.overview.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [
          {
            客户级别: '卓越NA',
            NA客户数: 15,
            归因明细HTML: '<span class="tone-negative">-12.0万</span>',
          },
        ],
      };
      page.sections[0].components = [
        {
          id: 'ranking',
          type: 'rankingDetailCard',
          layout: { span: 12 },
          data: { main: 'overview' },
          props: {
            nameField: 'level',
            valueField: 'count',
            semanticDescriptionField: 'attributions',
          },
        },
      ];

      const parsed = parsePage(page);

      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors, null, 2));
      }
      const source = parsed.page.dataSources.overview?.source;
      if (source?.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      expect(source.initial?.rows[0]?.attributions).toBe(
        '<span class="tone-negative">-12.0万</span>',
      );
    });

    it('拒绝超过上限的 DQE 语义 HTML', (): void => {
      const page = rawPage();
      page.dataSources.overview.fields.attributions = {
        queryField: '归因明细HTML',
        type: 'semanticHtml',
        role: 'detail',
      };
      page.dataSources.overview.source.query.body.dsl_list[0].output_metrics.push('归因明细HTML');
      page.dataSources.overview.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [
          {
            客户级别: '卓越NA',
            NA客户数: 15,
            归因明细HTML: 'x'.repeat(64_001),
          },
        ],
      };

      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/overview/source/initial/rows/0/归因明细HTML',
        }),
      );
    });

    it('多数据槽表格要求所有数据槽声明同类型维度 rowKey', (): void => {
      const page = rawPage();
      page.dataSources.compare = structuredClone(page.dataSources.overview);
      page.sections[0].components = [
        {
          id: 'table',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'overview', compare: 'compare' },
          props: {
            rowKey: 'level',
            columns: [{ field: 'count' }, { field: { data: 'compare', field: 'count' } }],
            pagination: { mode: 'none' },
          },
        },
      ];

      expect(validate(page)).toEqual([]);

      delete page.sections[0].components[0].props.rowKey;
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rowKey',
        }),
      );
    });
  });
});

describe('dqe-object-query', (): void => {
  type ObjectQuery = DqeQueryDefinition & {
    body: {
      dsl_list: [
        Record<string, unknown> & {
          output_fields: unknown[];
          filter: { fields: Array<Record<string, unknown>> };
        },
      ];
    };
    filterBindings: Record<string, Record<string, unknown>>;
  };
  type ObjectPage = RawPageFixture<
    {
      records: { fields: Record<string, Record<string, unknown>>; source: { query: ObjectQuery } };
    },
    RawSectionFixture<{ columns?: Array<{ selection?: unknown }>; body?: string }>
  > & { filters: unknown[] };
  const load = (): ObjectPage =>
    JSON.parse(readFileSync('pages/capabilities/query/query-execution-and-objects.json', 'utf8'));
  const objectQuery = (page = load()): ObjectQuery => page.dataSources.records.source.query;

  describe('DQE object page contract', (): void => {
    it('validates the actual Dashboard with window bindings, complete computation and mixed query association', (): void => {
      expect(validate(load())).toEqual([]);
    });
    it.each([
      'object-type',
      'empty-output',
      'duplicate-output',
      'mixed-output',
      'time-field',
      'time-format',
      'field-condition',
      'version',
    ])('rejects %s', (kind): void => {
      const page = load();
      const query = objectQuery(page);
      const item = query.body.dsl_list[0];
      if (kind === 'object-type') {
        delete item.object_type;
      }
      if (kind === 'empty-output') {
        item.output_fields = [];
      }
      if (kind === 'duplicate-output') {
        item.output_fields.push(item.output_fields[0]);
      }
      if (kind === 'mixed-output') {
        item.output_dims = ['商务编号'];
      }
      if (kind === 'time-field') {
        delete query.filterBindings['dqeobj-period'].queryField;
      }
      if (kind === 'time-format') {
        delete query.filterBindings['dqeobj-period'].valueFormat;
      }
      if (kind === 'field-condition') {
        item.filter.fields[0].value_list = 'bad';
      }
      if (kind === 'version') {
        page.schemaVersion = '6.51';
      }
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('does not impose a role inferred from output_fields', (): void => {
      const page = load();
      page.dataSources.records.fields.business.role = 'measure';
      expect(validate(page).some((error): boolean => error.message.includes('DQE 维度'))).toBe(false);
    });
    it('checks object output consistency across query mode branches', (): void => {
      const page = load();
      const query = objectQuery(page);
      const leaf = { body: query.body, filterBindings: query.filterBindings };
      page.filters.push({
        id: 'mode',
        type: 'dimension',
        dimension: 'object_mode',
        default: ['a'],
        options: [
          { label: 'A', value: 'a' },
          { label: 'B', value: 'b' },
        ],
        selection: { mode: 'single', required: true },
      });
      query.queryModes = {
        filterId: 'mode',
        cases: { a: structuredClone(leaf), b: structuredClone(leaf) },
      };
      delete (query as Partial<ObjectQuery>).body;
      delete (query as Partial<ObjectQuery>).filterBindings;
      expect(validate(page)).toEqual([]);
      (query.queryModes.cases.b.body.dsl_list[0].output_fields as JsonValue[]).pop();
      expect(validate(page).some((error): boolean => error.message.includes('相同字段'))).toBe(true);
    });
    it('resolves object dimension and paired date parameters without mutating the saved body', (): void => {
      const page = load();
      const query = objectQuery(page);
      delete (query as Partial<ObjectQuery>).filterBindings;
      page.params = {
        query: {
          dimensions: [
            {
              id: 'business-input',
              dim_name: '商务编号',
              label: '商务',
              required: true,
              dim_value_list: ['B001'],
            },
          ],
          times: [
            {
              id: 'period-input',
              label: '期间',
              required: true,
              granularity: 'month',
              start: '2025-02',
              end: '2025-02',
            },
          ],
        },
      };
      query.body.dsl_list[0].filter.fields = [
        { field_name: '商务编号', value_list: { param: 'business-input' }, operator: '=' },
        {
          field_name: '特价审批通过时间',
          value_list: { param: 'period-input', part: 'start', valueFormat: 'datetime' },
          operator: '>=',
        },
        {
          field_name: '特价审批通过时间',
          value_list: { param: 'period-input', part: 'end', valueFormat: 'datetime' },
          operator: '<=',
        },
      ];
      const result = parsePage(page);
      if (!result.ok) {
        throw Error(JSON.stringify(result.errors));
      }
      const resolved = initializeQueryParams(
        query,
        new Map<string, string[] | { start: string; end: string }>([
          ['business-input', ['B002']],
          ['period-input', { start: '2024-02', end: '2024-02' }],
        ]),
      );
      expect(requiredFixture(resolved.body, 'body').dsl_list[0].filter).toMatchObject({
        fields: [
          { value_list: ['B002'] },
          { value_list: ['2024-02-01 00:00:00'] },
          { value_list: ['2024-02-29 23:59:59'] },
        ],
      });
      expect(query.body.dsl_list[0].filter.fields[0].value_list).toEqual({
        param: 'business-input',
      });
      query.body.dsl_list[0].filter.fields.pop();
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('uses explicit calendar formats', (): void => {
      expect(objectDateBoundary('2025-02', true, 'datetime')).toBe('2025-02-28 23:59:59');
      expect(objectDateBoundary('2025-02-03', false, 'iso')).toBe('2025-02-03');
      expect(objectDateBoundary('2025-02', false, 'compact')).toBe('202502');
    });
  });

  it('supports month windows and explicit legacy binding migration for object queries', async (): Promise<void> => {
    const { migrateParamBindings, resolvePageParams } = await import('../src');
    const page = load();
    const query = objectQuery(page);
    page.schemaVersion = '6.58';
    page.filters = [];
    delete (query as Partial<ObjectQuery>).filterBindings;
    page.params = [
      {
        id: 'period-input',
        type: 'time',
        granularity: 'month',
        required: true,
        value: '2025-02',
      },
    ];
    query.paramBindings = {
      'period-input': {
        target: 'time',
        queryField: '特价审批通过时间',
        valueFormat: 'datetime',
        window: { kind: 'period', unit: 'month' },
      },
    };
    query.body.dsl_list[0].filter.fields = [];
    page.dataSources = { records: page.dataSources.records };
    page.sections = [
      requiredFixture(
        page.sections.find((s): boolean => s.id === 'object'),
        'object',
      ),
    ];
    delete requiredFixture(page.sections[0].components[0].props.columns, 'columns')[1].selection;
    const migrated = migrateParamBindings(page);
    if (!migrated.ok) {
      throw Error(JSON.stringify(migrated.issues));
    }
    expect(migrated.document.schemaVersion).toBe('6.119');
    const resolved = resolvePageParams(migrated.document);
    if (!resolved.ok) {
      throw Error(JSON.stringify(resolved.issues));
    }
    const source = resolved.resolvedPage.dataSources.records.source;
    if (source.type !== 'query') {
      throw Error('source');
    }
    expect(requiredFixture(source.query.body, 'body').dsl_list[0].filter).toMatchObject({
      fields: [{ value_list: ['2025-02-01 00:00:00'] }, { value_list: ['2025-02-28 23:59:59'] }],
    });
  });

  it('extracts simple object equality parameters and round trips the original query', async (): Promise<void> => {
    const { extractPageParams, applyPageParamSelection } = await import('../src');
    const page = load();
    const query = objectQuery(page);
    delete (query as Partial<ObjectQuery>).filterBindings;
    page.filters = [];
    page.dataSources = { records: page.dataSources.records };
    page.sections = [
      {
        id: 'main',
        components: [
          { id: 'note', type: 'text', layout: { span: 12 }, props: { body: '对象参数' } },
        ],
      },
    ];
    query.body.dsl_list[0].filter.fields = [
      { field_name: '商务编号', value_list: ['B001'], operator: '=' },
    ];
    const extraction = extractPageParams(page, { baseline: 'object-v1' });
    if (!extraction.ok) {
      throw Error(JSON.stringify(extraction.issues));
    }
    expect(extraction.candidates).toHaveLength(1);
    const applied = applyPageParamSelection(extraction, [extraction.candidates[0].id]);
    if (!applied.ok) {
      throw Error(JSON.stringify(applied.issues));
    }
    expect(applied.originalValues).toMatchObject({ [extraction.candidates[0].id]: ['B001'] });
  });

  it('permits object and metric mode branches with the same explicit result contract', (): void => {
    const page = load();
    const query = objectQuery(page);
    const leaf = { body: query.body, filterBindings: query.filterBindings };
    page.filters.push({
      id: 'mode',
      type: 'dimension',
      dimension: 'mixed_mode',
      default: ['object'],
      options: [
        { label: '对象', value: 'object' },
        { label: '指标', value: 'metric' },
      ],
      selection: { mode: 'single', required: true },
    });
    const metric = structuredClone(leaf);
    metric.filterBindings['dqeobj-period'] = { target: 'time' };
    (metric.body.dsl_list as unknown[])[0] = {
      output_dims: ['审批记录ID', '商务编号', '特价审批通过时间', '区域'],
      output_metrics: ['审批金额', '预算金额'],
      filter: { time: { period: 'day', is_aggregate: false }, dims: [], metrics: [] },
      order: { limit: 5, offset: 0 },
    };
    query.queryModes = { filterId: 'mode', cases: { object: leaf, metric } };
    delete (query as Partial<ObjectQuery>).body;
    delete (query as Partial<ObjectQuery>).filterBindings;
    expect(validate(page)).toEqual([]);
  });
});

describe('query-language', (): void => {
  function dqeQuery(order?: unknown): PageQuery {
    const item: JsonObject = {
      output_dims: ['区域'],
      output_metrics: ['销售额'],
      filter: { dims: [], metrics: [] },
    };
    if (order !== undefined) {
      item.order = order as JsonValue;
    }
    return {
      language: 'dqe',
      body: { dsl_list: [item] },
    };
  }

  function queryPage(language: string): RawPageFixture {
    return {
      schemaVersion: '6.5',
      id: 'language-page',
      dataSources: {
        sales: {
          fields: {
            region: { queryField: '区域', type: 'string', role: 'dimension' },
            revenue: { queryField: '销售额', type: 'number', role: 'measure' },
          },
          source: {
            type: 'query',
            query: {
              language,
              body: {
                dsl_list: [
                  {
                    output_dims: ['区域'],
                    output_metrics: ['销售额'],
                    filter: { dims: [], metrics: [] },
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
          id: 'main',
          components: [
            {
              id: 'table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: { columns: [{ field: 'region' }, { field: 'revenue' }] },
            },
          ],
        },
      ],
    };
  }

  describe('查询协议闭集(language 判别联合)', (): void => {
    it('闭集当前仅 dqe,isQueryLanguage 对集外取值失败关闭', (): void => {
      expect(QUERY_LANGUAGES).toEqual(['dqe']);
      expect(isQueryLanguage('dqe')).toBe(true);
      for (const outside of ['graphql', 'rest', 'sql', '', undefined, null, 42]) {
        expect(isQueryLanguage(outside)).toBe(false);
      }
    });

    it('页面文档校验拒绝闭集之外的 language,dqe 分支原样通过', (): void => {
      expect(validate(queryPage('dqe'))).toEqual([]);
      const errors = validate(queryPage('graphql'));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors).toContainEqual(
        expect.objectContaining({
          path: expect.stringContaining('/dataSources/sales/source'),
        }),
      );
    });
  });

  describe('查询定义自述的分页能力(协议中立)', (): void => {
    it('dqe 分支声明合法 order.limit 时返回每页行数', (): void => {
      expect(declaredPaginationLimit(dqeQuery({ offset: 0, limit: 10 }))).toBe(10);
    });

    it('未声明或声明不合法时返回 undefined', (): void => {
      expect(declaredPaginationLimit(dqeQuery())).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery({}))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery({ limit: 0 }))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery({ limit: -5 }))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery({ limit: 2.5 }))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery({ limit: '10' }))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery('not-an-object'))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery([{ limit: 10 }]))).toBeUndefined();
      expect(declaredPaginationLimit(dqeQuery(null))).toBeUndefined();
    });
  });
});

describe('query-modes', (): void => {
  interface ModeSource {
    source: {
      query: DqeQueryDefinition & { queryModes: NonNullable<DqeQueryDefinition['queryModes']> };
      initial?: unknown;
    };
    fields: Record<string, Record<string, unknown>>;
  }
  type ModePage = RawPageFixture<
    Record<string, ModeSource>,
    RawSectionFixture<{
      components?: Array<{ props: { options: unknown } }>;
      body?: string;
    }>
  > & {
    filters: Array<
      Record<string, unknown> & { id: string; selection?: { mode: string; required: boolean } }
    >;
  };
  const load = (): ModePage =>
    JSON.parse(
      readFileSync(
        'pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
        'utf8',
      ),
    );

  describe('fixed single-select query branches', (): void => {
    it('validates the actual chart page and discovers the selector and per-case predicates', (): void => {
      const page = load();
      expect(validate(page)).toEqual([]);
      const query = page.dataSources['amount-trend'].source.query;
      expect(queryFilterIds(query)).toEqual(['business', 'qmode-region']);
      expect(queryLeaves(query).map((leaf): JsonValue => leaf.body.dsl_list[0].output_metrics)).toEqual([
        ['签约金额'],
        ['商机金额'],
      ]);
    });
    it.each([
      'missing-case',
      'extra-case',
      'wrong-output',
      'wrong-selector',
      'root-body',
      'root-binding',
      'unknown-field',
      'selector-predicate',
      'time-and-dimension',
    ])('rejects %s', (kind): void => {
      const page = load();
      const query = page.dataSources['amount-trend'].source.query;
      const cases = query.queryModes.cases;
      if (kind === 'missing-case') {
        delete cases.opportunities;
      }
      if (kind === 'extra-case') {
        cases.unknown = structuredClone(cases.contracts);
      }
      if (kind === 'wrong-output') {
        cases.opportunities.body.dsl_list[0].output_metrics = ['其他金额'];
      }
      if (kind === 'wrong-selector') {
        query.queryModes.filterId = 'absent';
      }
      if (kind === 'root-body') {
        query.body = cases.contracts.body;
      }
      if (kind === 'root-binding') {
        query.filterBindings = {};
      }
      if (kind === 'unknown-field') {
        (cases.opportunities.filterBindings['qmode-region'] as { queryField?: string }).queryField =
          '';
      }
      if (kind === 'selector-predicate') {
        cases.opportunities.filterBindings.business = {
          target: 'dimension',
          queryField: 'business',
        };
      }
      if (kind === 'time-and-dimension') {
        query.timeModes = { filterId: 'period', cases: { day: cases.contracts } };
      }
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('also accepts a required single enum without a filterGroup', (): void => {
      const page = load();
      const components = requiredFixture(
        requiredFixture(
          page.sections.find((s): boolean => s.id === 'qmode-overview'),
          'qmode-overview',
        ).components[0].props.components,
        'components',
      );
      const business = requiredFixture(
        page.filters.find((f): boolean => f.id === 'business'),
        'business',
      );
      const control = requiredFixture(components.shift(), 'control');
      business.options = control.props.options;
      business.selection = { mode: 'single', required: true };
      expect(validate(page)).toEqual([]);
      business.selection.mode = 'multiple';
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('gates the feature at 6.50', (): void => {
      const page = load();
      page.schemaVersion = '6.49';
      expect(validate(page).some((error): boolean => error.message.includes('6.50'))).toBe(true);
    });
    it('reports root conflicts together with stable per-case field mapping pointers', (): void => {
      const page = load();
      const source = page.dataSources['amount-trend'];
      const cases = source.source.query.queryModes.cases;
      const paths: string[] = [];
      for (const [key, leaf] of Object.entries(cases)) {
        for (let i = 0; i < 12; i += 1) {
          const id = `extra-${i}`;
          source.fields[id] = { type: 'number', role: 'measure' };
          requiredFixture(leaf.fieldMappings, 'fieldMappings')[id] = `bad-${i}`;
          paths.push(`/dataSources/amount-trend/source/query/queryModes/cases/${key}/fieldMappings/${id}`);
        }
      }
      source.fields.amount.queryField = '签约金额';
      const errors = validate(page);
      expect(errors.map((error): string => error.path)).toEqual([
        '/dataSources/amount-trend/source/query', ...paths,
      ]);
      delete source.fields.amount.queryField;
      expect(validate(page)).toEqual(errors.slice(1));
    });
    it('keeps independent mappings visible across broken branches and sources', (): void => {
      const page = load();
      const trend = page.dataSources['amount-trend'];
      const total = page.dataSources['amount-total'];
      const cases = trend.source.query.queryModes.cases;
      trend.fields.amount.queryField = '金额';
      const partial = requiredFixture(cases.contracts.fieldMappings, 'contracts');
      delete partial.amount;
      partial.month = '错误月份';
      requiredFixture(cases.opportunities.fieldMappings, 'opportunities').amount = '错误金额';
      const other = total.source.query.queryModes;
      other.filterId = 'missing-selector';
      requiredFixture(other.cases.contracts.fieldMappings, 'total').unknown = '未知字段';
      const errors = validate(page);
      const trendPath = '/dataSources/amount-trend/source/query/queryModes/cases';
      expect(errors.map((error): string => error.message)).toEqual(expect.arrayContaining([
        expect.stringContaining('fieldMappings缺少页面字段:amount'),
        expect.stringContaining('fieldMappings必须引用已声明的外部结果字段:unknown'),
        expect.stringContaining('queryModes必须引用'),
        expect.stringContaining('根fields保留结果字段契约'),
      ]));
      expect(errors.filter((error): boolean => error.message.includes('不在 DQE 输出字段中'))
        .map((error): string => error.path)).toEqual([
        `${trendPath}/contracts/fieldMappings/month`,
        `${trendPath}/opportunities/fieldMappings/amount`,
      ]);
      expect(partial).not.toHaveProperty('amount');
    });
    it('checks each mapped leaf once even with independent selectors', (): void => {
      const page = load();
      const other = page.dataSources['amount-total'].source.query.queryModes;
      other.filterId = 'second';
      page.filters.push({
        id: 'second', type: 'dimension', dimension: 'second',
        selection: { mode: 'single', required: true }, default: ['contracts'],
        options: Object.keys(other.cases).map((value): { value: string; label: string } => ({ value, label: value })),
      });
      const cases = page.dataSources['amount-trend'].source.query.queryModes.cases;
      requiredFixture(cases.contracts.fieldMappings, 'contracts').amount = '未输出';
      const errors = validate(page);
      expect(errors.filter((error): boolean => error.message.includes('未输出 不在 DQE 输出字段中'))).toHaveLength(1);
    });
    it('gates branch response mappings at 6.57', (): void => {
      const page = load();
      page.schemaVersion = '6.56';
      expect(validate(page).some((error): boolean => error.message.includes('6.57'))).toBe(true);
    });
    it.each([
      'missing',
      'unknown',
      'duplicate',
      'mixed-root',
      'missing-branch',
      'fake-alias',
      'initial',
    ])('rejects invalid response mapping: %s', (kind): void => {
      const page = load();
      const source = page.dataSources['amount-trend'];
      const leaf = source.source.query.queryModes.cases.opportunities;
      if (kind === 'missing') {
        delete requiredFixture(leaf.fieldMappings, 'fieldMappings').amount;
      }
      if (kind === 'unknown') {
        requiredFixture(leaf.fieldMappings, 'fieldMappings').unknown = '商机金额';
      }
      if (kind === 'duplicate') {
        requiredFixture(leaf.fieldMappings, 'fieldMappings').amount = '月份';
      }
      if (kind === 'mixed-root') {
        source.fields.amount.queryField = '金额';
      }
      if (kind === 'missing-branch') {
        delete leaf.fieldMappings;
      }
      if (kind === 'fake-alias') {
        leaf.body.dsl_list[0].output_metrics = [{ name: '商机金额', alias: '商机金额' }];
      }
      if (kind === 'initial') {
        source.source.initial = { capturedAt: '2026-10-23T00:00:00Z', rows: [] };
      }
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('accepts explicit formula columns without treating ordinary metrics as formulas', (): void => {
      const page = load();
      const leaf = page.dataSources['amount-trend'].source.query.queryModes.cases.opportunities;
      leaf.body.dsl_list[0].output_metrics = [{ formula: 'COUNT(*)', alias: '商机金额' }];
      expect(validate(page)).toEqual([]);
    });
    it('uses one coherent assignment when query branches and field selection share an enum', (): void => {
      interface ModeLeaf {
        body: { dsl_list: Array<{ filter: { dims: unknown[] } }> };
      }
      const page: RawPageFixture<{
        main: {
          source: { query: { queryModes: { filterId: string; cases: Record<string, ModeLeaf> } } };
        };
      }> = JSON.parse(
        readFileSync(
          'packages/page/fixtures/contract-valid/query-mode-binding-branches-page.json',
          'utf8',
        ),
      );
      const query = page.dataSources.main.source.query;
      const leaf = query.queryModes.cases.a;
      query.queryModes = {
        filterId: 'currency',
        cases: { RMB: structuredClone(leaf), USD: structuredClone(leaf) },
      };
      for (const [currency, entry] of Object.entries(query.queryModes.cases) as Array<
        [string, typeof leaf]
      >) {
        entry.body.dsl_list[0].filter.dims = [
          { dim_name: 'currency_code', dim_value_list: [currency] },
        ];
      }
      const parsed = parsePage(page);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const variants = [...pageSelectionVariants(parsed.page)];
      expect(variants).toHaveLength(2);
      expect(
        variants.map((variant): Component['props'] => variant.sections[0].components[0].props),
      ).toMatchObject([
        { rows: [{ valueField: { field: 'total-cny' } }] },
        { rows: [{ valueField: { field: 'total-usd' } }] },
      ]);
    });
    it.each([
      undefined,
      { type: 'dimension', values: [] },
      { type: 'dimension', values: ['contracts', 'opportunities'] },
      { type: 'dimension', values: ['unknown'] },
      { type: 'timeRange', mode: 'contracts' },
      { type: 'dimension', values: ['__proto__'] },
    ])('rejects invalid runtime choice %j without a first-case fallback', (value): void => {
      const parsed = parsePage(load());
      if (!parsed.ok) {
        throw Error('page');
      }
      const source = parsed.page.dataSources['amount-trend'].source;
      if (source.type !== 'query') {
        throw Error('source');
      }
      expect((): DqeQueryDefinition & { body: NonNullable<DqeQueryDefinition['body']> } =>
        selectQuery(source.query, new Map(value ? [['business', value]] : [])),
      ).toThrow();
    });
    it('checks the complete selection product before expanding variants', (): void => {
      const page = load();
      const source = page.dataSources['amount-trend'];
      page.dataSources = {};
      page.sections = [
        {
          id: 'budget',
          components: [
            { id: 'note', type: 'text', layout: { span: 12 }, props: { body: '组合预算验收' } },
          ],
        },
      ];
      page.filters = [];
      for (let index = 0; index < 13; index++) {
        const id = `mode-${index}`;
        const copy = structuredClone(source);
        copy.source.query.queryModes.filterId = id;
        for (const leaf of Object.values(copy.source.query.queryModes.cases)) {
          leaf.filterBindings = {};
        }
        page.dataSources[id] = copy;
        page.filters.push({
          id,
          type: 'dimension',
          dimension: id,
          default: ['contracts'],
          options: [
            { label: '签约', value: 'contracts' },
            { label: '商机', value: 'opportunities' },
          ],
          selection: { mode: 'single', required: true },
        });
      }
      expect((): TypedError[] => validate(page)).not.toThrow();
      expect(validate(page)).toContainEqual(
        expect.objectContaining({ path: '/dataSources', message: '查询模式组合超过4096' }),
      );
    });
  });
});

describe('query-numeric-tolerance', (): void => {
  const number: QueryFieldDefinition = {
    queryField: '数值',
    type: 'number',
    role: 'measure',
    nullable: false,
  };
  const money: QueryFieldDefinition = {
    queryField: '数值',
    type: 'money',
    role: 'measure',
    currency: 'CNY',
    nullable: false,
  };

  describe('查询数值度量容错', (): void => {
    it.each([number, money])('$type 未返回属性时保留行和字段，置空并按字段汇总告警', (field): void => {
      const input = [{ 编码: 'A', 数值: 0 }, { 编码: 'B' }, { 编码: 'C', 数值: -4 }, { 编码: 'D' }];
      const original = structuredClone(input);
      const result = normalizeQueryRows(input, {
        key: { queryField: '编码', type: 'string', role: 'dimension', nullable: false },
        value: field,
      });
      expect(result).toMatchObject({
        ok: true,
        rows: [
          { key: 'A', value: 0 },
          { key: 'B', value: null },
          { key: 'C', value: -4 },
          { key: 'D', value: null },
        ],
        warnings: [
          {
            code: 'MISSING_NUMERIC_QUERY_FIELD',
            fieldId: 'value',
            queryField: '数值',
            expectedType: field.type,
            count: 2,
          },
        ],
      });
      expect(input).toEqual(original);
      expect(JSON.stringify(result)).not.toContain('cellFallbacks');
    });

    it('整列数值未返回也保留声明字段，可空声明仍记录缺列告警', (): void => {
      const result = normalizeQueryRows([{}, {}], { value: { ...number, nullable: true } });
      expect(result).toMatchObject({
        ok: true,
        rows: [{ value: null }, { value: null }],
        warnings: [
          {
            code: 'MISSING_NUMERIC_QUERY_FIELD',
            fieldId: 'value',
            queryField: '数值',
            count: 2,
          },
        ],
      });
    });

    it.each([number, money])('$type 保留有效值和全部行，不把缺失、布尔或对象变成零', (field): void => {
      const values = [
        10,
        '--',
        null,
        ' 12.5 ',
        0,
        -4,
        '',
        ' ',
        true,
        false,
        {},
        [],
        'bad',
        NaN,
        Infinity,
        -Infinity,
        '0x10',
        '1,000',
        '12%',
      ];
      const input = values.map((value): { 数值: unknown } => ({ 数值: value }));
      const result = normalizeQueryRows(input, { value: field });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw Error('数值异常不得阻断查询');
      }
      expect(result.rows.map((row): FieldValue => row.value)).toEqual([
        10,
        null,
        null,
        12.5,
        0,
        -4,
        ...Array(13).fill(null),
      ]);
      expect(result.rows).toHaveLength(input.length);
      expect(input[1].数值).toBe('--');
      expect(result).toHaveProperty(
        'warnings',
        expect.arrayContaining([
          expect.objectContaining({
            fieldId: 'value',
            queryField: '数值',
            count: expect.any(Number),
          }),
        ]),
      );
      expect(JSON.stringify(result.warnings)).not.toContain('bad');
    });

    it('可空数值的正常 null 不告警；十进制、科学计数法转为有限数字', (): void => {
      const result = normalizeQueryRows([{ 数值: null }, { 数值: '1e2' }, { 数值: '-.5' }], {
        value: { ...number, nullable: true },
      });
      expect(result).toMatchObject({
        ok: true,
        rows: [{ value: null }, { value: 100 }, { value: -0.5 }],
      });
      const missing = normalizeQueryRows([{ 数值: null }], {
        value: { ...number, nullable: true },
      });
      expect(missing).not.toHaveProperty('warnings');
    });

    it('大批异常只按字段和原因计数，诊断大小不随行数增长', (): void => {
      const result = normalizeQueryRows(
        Array.from({ length: 1000 }, (): { 数值: string } => ({ 数值: '--' })),
        { value: number },
      );
      expect(result).toMatchObject({
        ok: true,
        warnings: [
          { fieldId: 'value', queryField: '数值', code: 'INVALID_NUMERIC_VALUE', count: 1000 },
        ],
      });
      if (result.ok) {
        expect(result.warnings).toHaveLength(1);
      }
    });

    it('嵌套明细的数值项采用相同规则，但维度和结构继续严格校验', (): void => {
      const detail: QueryFieldDefinition = {
        queryField: '明细',
        type: 'recordList',
        role: 'detail',
        items: {
          fields: {
            key: { queryField: '编码', type: 'string', role: 'dimension', nullable: false },
            value: number,
            amount: { ...money, queryField: '金额' },
          },
        },
      };
      const input = [
        {
          明细: [
            { 编码: 'A', 数值: '--', 金额: '12.5' },
            { 编码: 'B', 数值: null, 金额: true },
          ],
        },
      ];
      expect(normalizeQueryRows(input, { detail })).toMatchObject({
        ok: true,
        rows: [
          {
            detail: [
              { key: 'A', value: null, amount: 12.5 },
              { key: 'B', value: null, amount: null },
            ],
          },
        ],
      });
      for (const value of [[{ 编码: null, 数值: 1, 金额: 1 }], ['bad'], [{ 编码: 'A', 金额: 1 }]]) {
        expect(normalizeQueryRows([{ 明细: value }], { detail }).ok).toBe(false);
      }
    });

    it('缺维度字段、行结构与 inline 继续严格；标量失配保留展示证据而不提升类型', (): void => {
      expect(normalizeQueryRows([{}], { value: { ...number, role: 'dimension' } })).toMatchObject({
        ok: false,
        issues: [
          {
            code: 'MISSING_QUERY_FIELD',
            rowIndex: 0,
            fieldId: 'value',
            queryField: '数值',
            actualFields: [],
          },
        ],
      });
      expect(normalizeQueryRows([null], { value: number })).toEqual({
        ok: false,
        issues: [{ code: 'ROW_NOT_OBJECT', rowIndex: 0 }],
      });
      for (const value of ['--', '12', null]) {
        expect(
          normalizeQueryRows([{ 数值: value }], { value: { ...number, role: 'dimension' } }),
        ).toMatchObject({ ok: true, rows: [{ value: null }] });
      }
      expect(
        normalizeQueryRows([{ 数值: 12 }], {
          value: { queryField: '数值', type: 'string', role: 'dimension' },
        }),
      ).toMatchObject({
        ok: true,
        rows: [{ value: null }],
        cellFallbacks: { 0: { value: { raw: 12 } } },
      });
      for (const value of ['--', '12', null]) {
        expect(validateContractRows([{ value }], { value: number }).ok).toBe(false);
      }
    });
  });
});

describe('display-query-rows', (): void => {
  it('保留原型同名的查询字段、明细和页面字段，不改变结果行原型', (): void => {
    const fields: Record<string, QueryDataSourceFieldDefinition> = {
      ['__proto__']: { queryField: 'constructor', type: 'string', role: 'dimension' },
      constructor: {
        queryField: 'toString',
        type: 'recordList',
        role: 'detail',
        items: {
          fields: { ['__proto__']: { queryField: 'name', type: 'string', role: 'dimension' } },
        },
      } as const,
    };
    const input = [{ constructor: '甲', toString: [{ name: '乙' }] }];
    const rows = [{ ['__proto__']: '甲', constructor: [{ ['__proto__']: '乙' }] }];
    const query = normalizeQueryRows(input, fields);
    expect(query).toMatchObject({ ok: true, rows });
    const display = normalizeDisplayQueryRows(input, fields);
    const repeated = normalizeDisplayQueryRows(display.rows, fields, true);
    for (const result of [display, repeated]) {
      expect(result.rows.map(Object.entries)).toStrictEqual(rows.map(Object.entries));
      expect(Object.getPrototypeOf(result.rows[0])).toBe(Object.prototype);
    }
  });

  it('仅将真实存在的列降级证据写入快照，保留原型同名列及其空值', (): void => {
    const fields: Record<string, QueryDataSourceFieldDefinition> = {
      ['__proto__']: { queryField: 'n', type: 'number', role: 'measure' },
      ok: { queryField: 'str', type: 'string', role: 'dimension' },
    };
    const input = [{ n: '未披露', str: 42 }, { str: '空' }];
    const rows = [{ ['__proto__']: null, ok: null }, { ['__proto__']: null, ok: '空' }];
    const query = normalizeQueryRows(input, fields);
    expect(query).toMatchObject({ ok: true, rows });
    const display = normalizeDisplayQueryRows(input, fields);
    expect(display.rows).toStrictEqual(rows);
    expect(display.cellFallbacks).toStrictEqual({
      0: {
        ['__proto__']: { raw: '未披露', reason: 'INVALID_NUMERIC_VALUE' },
        ok: { raw: 42, reason: 'TYPE_MISMATCH' },
      },
    });
    expect(normalizeDisplayQueryRows(display.rows, fields, true)).toStrictEqual(display);
  });

  it('其他列出现降级时，原型同名但无证据的列仍为空', (): void => {
    const display = normalizeDisplayQueryRows([{ str: 42 }], {
      ok: { queryField: 'str', type: 'string', role: 'dimension' },
    });
    for (const field of ['constructor', 'toString', '__proto__']) {
      expect(rowCellFallback(display.rows[0], field)).toBeUndefined();
    }
  });

  it('keeps valid nested detail mappings in both raw and normalized field spaces', (): void => {
    const fields: Record<string, QueryDataSourceFieldDefinition> = {
      details: {
        queryField: 'RAW',
        type: 'recordList',
        role: 'detail',
        items: { fields: { name: { queryField: 'RAW_NAME', type: 'string', role: 'dimension' } } },
      },
    };
    const raw = normalizeDisplayQueryRows([{ RAW: [{ RAW_NAME: 'item' }] }], fields);
    expect(raw.rows).toEqual([{ details: [{ name: 'item' }] }]);
    expect(normalizeDisplayQueryRows(raw.rows, fields, true).rows).toEqual(raw.rows);
    expect(normalizeDisplayQueryRows([{ RAW: { invalid: true } }], fields).rows).toEqual([
      { details: null },
    ]);
    expect(normalizeQueryRows([{ RAW: { invalid: true } }], fields).ok).toBe(false);
  });

  it('retains multiple scalar fallbacks without consuming them as typed values', (): void => {
    const fields: Record<string, QueryDataSourceFieldDefinition> = {
      a: { queryField: 'A', type: 'string', role: 'dimension' },
      b: { queryField: 'B', type: 'number', role: 'measure' },
    };
    const result = normalizeDisplayQueryRows([{ A: 123, B: 'unavailable' }], fields);
    expect(result.rows).toEqual([{ a: null, b: null }]);
    expect(rowCellFallback(result.rows[0], 'a')?.raw).toBe(123);
    expect(rowCellFallback(result.rows[0], 'b')?.raw).toBe('unavailable');
    const repeated = normalizeDisplayQueryRows(result.rows, fields, true);
    expect(repeated.cellFallbacks).toEqual(result.cellFallbacks);
  });
});

describe('condition', (): void => {
  const context: ConditionContext = {
    declarations: [
      {
        id: 'org',
        type: 'dimension',
        dimension: 'global',
        defaultLevel: 'global',
        hierarchy: [
          { id: 'global', dimension: 'global' },
          { id: 'department', dimension: 'department' },
        ],
      },
    ],
    filters: new Map(),
  };
  describe('shared presentation conditions', (): void => {
    it('uses declared default and explicit empty level', (): void => {
      const condition = { filter: 'org', part: 'level', op: 'ne', value: 'department' } as const;
      expect(evaluateCondition(condition, context).status).toBe('allow');
      expect(
        evaluateCondition(condition, {
          ...context,
          filters: new Map([['org', { type: 'dimension', level: 'department', values: [] }]]),
        }).status,
      ).toBe('deny');
    });
    it('validates all inputs before not or any', (): void => {
      expect(evaluateCondition({ not: { permission: 'missing' } }, context).status).toBe('error');
      expect(
        evaluateCondition(
          { any: [{ permission: 'a' }, { permission: 'b' }] },
          {
            ...context,
            displaySnapshot: {
              permissionRevision: 'a',
              permissions: { a: { status: 'ready', value: true }, b: { status: 'pending' } },
              values: {},
            },
          },
        ).status,
      ).toBe('pending');
    });
    it('rejects mixed types and stale scoped facts', (): void => {
      expect(
        evaluateCondition({ row: 'x', op: 'eq', value: 1 }, { ...context, row: { x: '1' } }).status,
      ).toBe('error');
      expect(
        evaluateCondition(
          { fact: 'ready', op: 'eq', value: true },
          {
            ...context,
            filterRevision: 2,
            displaySnapshot: {
              permissionRevision: 'a',
              permissions: {},
              values: { ready: { status: 'ready', value: true, filterRevision: 1 } },
            },
          },
        ).status,
      ).toBe('pending');
    });
    it.each([
      { op: 'isEmpty' as const },
      { op: 'isNotEmpty' as const },
      { op: 'ne' as const, value: 1 },
      { op: 'notIn' as const, values: [1] },
    ])('does not match a null row value with $op', (test): void => {
      expect(evaluateCondition({ row: 'x', ...test }, { ...context, row: { x: null } })).toEqual({
        status: 'deny',
      });
    });

    it.each([
      { op: 'containsAny' as const, status: 'allow' },
      { op: 'containsAll' as const, status: 'deny' },
    ])('checks partial array matches with $op', ({ op, status }): void => {
      expect(
        evaluateCondition({ row: 'x', op, values: [1, 2] }, { ...context, row: { x: [1] } }),
      ).toEqual({ status });
    });

    it('keeps condition nodes strict', (): void => {
      expect(
        conditionZ.safeParse({
          filter: 'org',
          part: 'level',
          op: 'eq',
          value: 'department',
          script: 'x',
        }).success,
      ).toBe(false);
      expect(conditionZ.safeParse({ all: [] }).success).toBe(false);
    });
  });
});
