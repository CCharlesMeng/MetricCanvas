import type { DqeQueryDefinition } from '../src/query/query-primitives';
import { readFileSync } from 'node:fs';
import type { Page } from '../src/page-types';
import { describe, expect, it } from 'vitest';
import { resolveDataSourceFields, type DataSource } from '../src/internal';
import { parsePage, normalizePageDocument as normalizeInputPage, validate } from '../src/validate';
import {
  defaultMainBindingPaths,
  materializeMainBindingSlots,
} from '../src/fields/field-binding-defaults';
import { resolveField } from '../src/fields/field-resolution';
import { fieldSlot, staticFieldBinding, type FieldDefinition } from '../src/fields/field';
import { mainColumnField, columnBindingKey } from '../src/table/columns';
import { fieldReferenceZ, staticFieldBindingZ } from '../src/schema/primitives';
import currencyPage from '../fixtures/contract-valid/currency-selection-page.json';
import { normalizePageDocument as __m_normalizePageDocument_2 } from '../src';
import { requiredMinorVersion, versionPolicy } from '../src/version';
import { filterQueryResultRows } from '../src/query/query-result-where';
import { type QueryResultWhere } from '../src/query';
import { type Row } from '../src/query/snapshot';
import { queryFilterIds } from '../src/filters/amount-filter';
import { queryResultCases } from '../../../tools/scripts/conformance-vectors/query-results';
import windowPage from '../fixtures/contract-valid/query-result-page-window-page.json';
import bindingErrors from './fixtures/query-result-binding-errors.json';
import { ordinaryQuery } from '../src/period/time-mode';
import { isQueryDataSource } from '../src/query/data-source';
import { queryResultBindingErrors } from '../src/validate/validate-query-results';
import { requiredFixture } from './fixtures/required-fixture';
import type { RawComponentTuplePage, RawPageFixture } from './fixtures/raw-page';

describe('data-source-fields', (): void => {
  describe('v4 页面数据源字段解析', (): void => {
    it('inline 直接使用显式结果字段契约', (): void => {
      const source: DataSource = {
        fields: {
          revenue: {
            type: 'number',
            role: 'measure',
            label: '收入',
            unit: '元',
            nullable: false,
            defaultFormat: 'number-grouped',
          },
        },
        source: {
          type: 'inline',
          rows: [{ revenue: 128600 }],
        },
      };

      expect(resolveDataSourceFields(source)).toEqual(source.fields);
    });

    it('query 解析字段契约时移除外部 queryField', (): void => {
      const source: DataSource = {
        fields: {
          region: {
            queryField: '地区部',
            type: 'string',
            role: 'dimension',
            nullable: false,
          },
          count: {
            queryField: 'NA客户数',
            type: 'number',
            role: 'measure',
            unit: '个',
          },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['地区部'],
                  output_metrics: ['NA客户数'],
                },
              ],
            },
          },
        },
      };

      expect(resolveDataSourceFields(source)).toEqual({
        region: {
          type: 'string',
          role: 'dimension',
          nullable: false,
        },
        count: {
          type: 'number',
          role: 'measure',
          unit: '个',
        },
      });
    });

    it('query money 字段移除 queryField 后保留 CNY 语义与展示建议', (): void => {
      const source: DataSource = {
        fields: {
          amount: {
            queryField: '流水金额',
            type: 'money',
            role: 'measure',
            currency: 'CNY',
            nullable: false,
            defaultFormat: 'cny-adaptive',
          },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: { dsl_list: [{ output_metrics: ['流水金额'] }] },
          },
        },
      };

      expect(resolveDataSourceFields(source)).toEqual({
        amount: {
          type: 'money',
          role: 'measure',
          currency: 'CNY',
          nullable: false,
          defaultFormat: 'cny-adaptive',
        },
      });
    });
  });
});

describe('field-binding-default-main', (): void => {
  type BindingPage = RawComponentTuplePage<
    [
      {
        columns: Array<{ field: { data?: unknown }; selection?: unknown }>;
        rowExpansion?: unknown;
      },
      unknown,
      unknown,
      { echartsOption?: unknown },
      ...unknown[],
    ],
    Record<
      string,
      { fields: Record<string, FieldDefinition>; source: { rows: Array<Record<string, unknown>> } }
    >
  >;
  function document(): BindingPage {
    const scene: BindingPage = JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/number-precision-five.json', import.meta.url),
        'utf8',
      ),
    );
    const { params: _params, ...focused } = scene;
    return { ...focused, sections: [requiredFixture(scene.sections.at(-1), 'binding section')] };
  }
  function accepted(input: unknown): Page {
    const parsed = parsePage(input);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  const fieldPath = '/sections/0/components/0/props/columns/1/field';

  describe('object field bindings default to main', (): void => {
    it('materializes declared bindings without mutating or expanding persisted input', (): void => {
      const input = document();
      const before = structuredClone(input);
      const page = accepted(input);
      expect(input).toEqual(before);
      expect(defaultMainBindingPaths(input)).toHaveLength(5);
      expect(defaultMainBindingPaths(page)).toEqual([]);
      const normalized = normalizeInputPage(input);
      expect(normalized.ok && normalized.document).toEqual({ ...input, schemaVersion: '6.119' });
      expect(input.sections[0].components[0].props.columns[1].field).toEqual({
        field: 'change',
        format: 'number-2-signed',
      });
    });

    it('uses only declared slots and fields when a binding shadows a built-in key', (): void => {
      const binding = { data: 'constructor', field: '__proto__' };
      expect(resolveField(binding, {}).definition).toBeUndefined();
      expect(resolveField('constructor', { main: { fields: {} } }).definition).toBeUndefined();
      const definition = document().dataSources['binding-samples'].fields.change;
      const slots = { constructor: { fields: { ['__proto__']: definition } } };
      expect(resolveField(binding, slots).definition).toBe(definition);
    });

    it('resolves omitted and explicit main identically, including direct typed callers', (): void => {
      const slots = {
        main: document().dataSources['binding-samples'],
        extra: document().dataSources['binding-supplement'],
      };
      const omitted = { field: 'change', format: 'number-2-signed' } as const;
      expect(resolveField(omitted, slots)).toEqual(
        resolveField({ ...omitted, data: 'main' }, slots),
      );
      expect(resolveField(omitted, slots).data).toBe('main');
      expect(resolveField({ ...omitted, data: 'extra' }, slots).data).toBe('extra');
      expect(mainColumnField(omitted)).toBe('change');
      expect(columnBindingKey(omitted)).toBe(columnBindingKey('change'));
      expect(fieldSlot(omitted)).toBe('main');
      expect(staticFieldBindingZ.safeParse(omitted).success).toBe(true);
      expect(staticFieldBinding(omitted)).toEqual({ ...omitted, data: 'main' });
      expect(fieldReferenceZ.safeParse({ field: 'change' }).success).toBe(false);
    });

    it.each(['6.113', '6.114', '6.115', '5.4'])(
      'rejects the new declaration in %s at the binding path',
      (schemaVersion): void => {
        const input = document();
        input.schemaVersion = schemaVersion;
        const result = parsePage(input);
        expect(result.ok).toBe(false);
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            path: fieldPath,
            message: expect.stringContaining('由 6.116 引入'),
          }),
        );
      },
    );

    it('keeps old explicit declarations valid and produces identical runtime pages', (): void => {
      const concise = document();
      const explicit = structuredClone(concise);
      materializeMainBindingSlots(explicit);
      expect(accepted(concise)).toEqual(accepted(explicit));
      explicit.schemaVersion = '6.113';
      accepted(explicit);
    });

    it.each([null, '', 'unknown-slot'])(
      'rejects explicit invalid slots instead of defaulting: %s',
      (data): void => {
        const input = document();
        input.sections[0].components[0].props.columns[1].field.data = data;
        const result = parsePage(input);
        expect(result.ok).toBe(false);
        expect(result.errors.some((error): boolean => error.path.startsWith(fieldPath))).toBe(true);
      },
    );

    it('never infers another slot when the field is absent from main', (): void => {
      const input = document();
      delete input.dataSources['binding-samples'].fields.change;
      const explicit = structuredClone(input);
      materializeMainBindingSlots(explicit);
      expect(parsePage(input)).toEqual(parsePage(explicit));
      expect(parsePage(input).errors).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining('不在数据槽 main') }),
      );
    });

    it('does not rewrite source rows, navigation field references or arbitrary ECharts options', (): void => {
      const input = document();
      input.dataSources['binding-samples'].source.rows[0].payload = { field: 'change' };
      input.sections[0].components[3].props.echartsOption = { custom: { field: 'change' } };
      input.sections[0].components[0].props.columns[0].selection = {
        writes: { region: { field: 'name' } },
      };
      const before = structuredClone(input);
      materializeMainBindingSlots(input);
      expect(input.dataSources).toEqual(before.dataSources);
      expect(input.sections[0].components[3].props.echartsOption).toEqual(
        before.sections[0].components[3].props.echartsOption,
      );
      expect(input.sections[0].components[0].props.columns[0].selection).toEqual(
        before.sections[0].components[0].props.columns[0].selection,
      );
    });

    it('covers byFilter cases while preserving applied currency selection', (): void => {
      const input = structuredClone(currencyPage);
      input.schemaVersion = '6.116';
      function omitMain(value: unknown): void {
        if (!value || typeof value !== 'object') {
          return;
        }
        if ('data' in value && value.data === 'main' && 'field' in value) {
          delete value.data;
        }
        Object.values(value).forEach(omitMain);
      }
      omitMain(input);
      expect(
        defaultMainBindingPaths(input).some((path): boolean => path.includes('/byFilter/cases/')),
      ).toBe(true);
      const explicit = structuredClone(input);
      materializeMainBindingSlots(explicit);
      expect(accepted(input)).toEqual(accepted(explicit));
    });

    it('finds bindings in inactive Tabs, detail views, grouped columns and child tables', (): void => {
      const table = structuredClone(document().sections[0].components[0]);
      (table.props as { columns: unknown[] }).columns = [
        {
          kind: 'group',
          id: 'group',
          title: '组',
          children: [
            {
              field: { field: 'change' },
              secondaryField: { field: 'name' },
              pinnedTop: { field: { field: 'change' } },
            },
          ],
        },
      ];
      table.props.rowExpansion = { table: { columns: [{ field: { field: 'change' } }] } };
      const input = {
        sections: [
          {
            components: [
              { type: 'tabContainer', props: { tabs: [{ id: 'inactive', component: table }] } },
            ],
          },
        ],
        detailViews: [{ components: [structuredClone(table)] }],
      };
      expect(defaultMainBindingPaths(input)).toHaveLength(8);
      materializeMainBindingSlots(input);
      expect(defaultMainBindingPaths(input)).toEqual([]);
    });
  });
});

describe('query-output-measures', (): void => {
  const normalizePageDocument = __m_normalizePageDocument_2;

  type CountPage = RawComponentTuplePage<
    [{ series: Array<{ field: string }> }, ...unknown[]],
    {
      counts: {
        fields: Record<string, Record<string, unknown>>;
        source: {
          initial?: { rows: Array<Record<string, unknown>> };
          query: {
            body: {
              dsl_list: Array<{
                output_dims: string[];
                output_metrics: string[];
                filter: { time?: unknown };
              }>;
            };
          };
        };
      };
    }
  >;
  function document(): CountPage {
    return JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/stored-count-measures.json', 'utf8'),
    );
  }

  describe('DQE 直接返回的数值显式作为度量', (): void => {
    it('保留查询、原始行粒度和数值维度，不自动聚合或提升字段角色', (): void => {
      const input = document();
      const before = structuredClone(input);
      const result = parsePage(input);
      expect(result.ok, JSON.stringify(result)).toBe(true);
      if (!result.ok) {
        return;
      }
      const source = result.page.dataSources.counts;
      expect(source.source).toMatchObject({ query: before.dataSources.counts.source.query });
      expect(source.fields.regionId.role).toBe('dimension');
      expect(source.fields.projects.role).toBe('measure');
      expect(source.source).toMatchObject({
        initial: {
          rows: [
            { region: '东区', regionId: 101, projects: 12, completed: 9 },
            { region: '南区', regionId: 102, projects: 7, completed: 5 },
            { region: '零值区', regionId: 103, projects: 0, completed: 0 },
            { region: '缺失区', regionId: 104, projects: null, completed: 3 },
          ],
        },
      });
      expect(input).toEqual(before);
      const normalized = normalizePageDocument(input);
      if (!normalized.ok) {
        throw new Error(JSON.stringify(normalized.errors));
      }
      expect(normalized.document).toEqual({ ...input, schemaVersion: '6.80' });
    });

    it('分组写法支持现成金额；缺失与数值字符串沿用查询度量归一化', (): void => {
      const input = document();
      const { region, regionId, projects, completed } = input.dataSources.counts.fields;
      delete region.role;
      delete regionId.role;
      delete projects.role;
      delete completed.role;
      projects.type = 'money';
      projects.currency = 'CNY';
      projects.unit = '元';
      input.dataSources.counts.fields = {
        dimensions: { region, regionId },
        measures: { projects, completed },
      };
      requiredFixture(input.dataSources.counts.source.initial, 'initial').rows[0]['存量项目数量'] =
        '12';
      requiredFixture(input.dataSources.counts.source.initial, 'initial').rows[1]['存量项目数量'] =
        '--';
      expect(requiredMinorVersion(input)).toBe(56);
      const result = parsePage(input);
      expect(result.ok, JSON.stringify(result)).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.page.dataSources.counts.source).toMatchObject({
        initial: {
          rows: [{ projects: 12 }, { projects: null }, { projects: 0 }, { projects: null }],
        },
      });
    });

    it.each(['6.55', '5.4'])('旧版本 %s 不得借读取兼容通道使用新映射', (schemaVersion): void => {
      const input = document();
      input.schemaVersion = schemaVersion;
      expect(validate(input)).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining('由 6.56 引入') }),
      );
    });

    it('时间粒度返回列的映射也必须遵守新能力版本下限', (): void => {
      const input = document();
      delete input.dataSources.counts.source.initial;
      input.dataSources.counts.fields.projects.queryField = '存量项目数量(month)';
      const item = input.dataSources.counts.source.query.body.dsl_list[0];
      item.output_dims = item.output_dims.filter(
        (name: string): boolean => name !== '存量已完成数量',
      );
      item.output_metrics = ['存量已完成数量'];
      item.filter.time = { period: 'month', start: '2026-10', end: '2026-10' };
      expect(validate(input)).toEqual([]);
      input.schemaVersion = '6.55';
      expect(validate(input)).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining('由 6.56 引入') }),
      );
    });

    it.each(['string', 'boolean', 'date', 'datetime'])(
      'output_dims 的 %s 字段不得声明为度量',
      (type): void => {
        const input = document();
        delete input.dataSources.counts.source.initial;
        input.dataSources.counts.fields.projects.type = type;
        expect(validate(input)).toContainEqual(
          expect.objectContaining({ message: 'DQE 维度 存量项目数量 的 role 必须为 dimension' }),
        );
      },
    );

    it('数值维度仍不能绑定系列，output_metrics 仍必须为度量', (): void => {
      const input = document();
      input.sections[0].components[0].props.series[0].field = 'regionId';
      expect(validate(input)).toContainEqual(
        expect.objectContaining({
          message: '字段 regionId 的 role 为 dimension，此处要求 measure',
        }),
      );
      const query = input.dataSources.counts.source.query.body.dsl_list[0];
      query.output_dims = query.output_dims.filter(
        (name: string): boolean => name !== '存量区域编号',
      );
      query.output_metrics = ['存量区域编号'];
      expect(validate(input)).toContainEqual(
        expect.objectContaining({ message: 'DQE 度量 存量区域编号 的 role 必须为 measure' }),
      );
    });

    it.each(['query-modes-page', 'time-modes-page'])('所有静态分支参与能力探测：%s', (id): void => {
      const input: RawPageFixture = JSON.parse(
        readFileSync(`packages/page/fixtures/contract-valid/${id}.json`, 'utf8'),
      );
      input.schemaVersion = versionPolicy.current;
      for (const source of Object.values(input.dataSources) as Array<{
        source: {
          query: {
            queryModes?: {
              cases: Record<
                string,
                {
                  body: {
                    dsl_list: Array<{
                      output_dims: string[];
                      output_metrics: Array<string | { alias: string }>;
                    }>;
                  };
                }
              >;
            };
            timeModes?: {
              cases: Record<
                string,
                {
                  body: {
                    dsl_list: Array<{
                      output_dims: string[];
                      output_metrics: Array<string | { alias: string }>;
                    }>;
                  };
                }
              >;
            };
          };
        };
      }>) {
        const query = source.source.query;
        const selection = query.queryModes ?? query.timeModes;
        if (!selection) {
          continue;
        }
        for (const leaf of Object.values(selection.cases)) {
          const item = leaf.body.dsl_list[0];
          item.output_dims.push(
            ...item.output_metrics.map((metric): string =>
              typeof metric === 'string' ? metric : metric.alias,
            ),
          );
          item.output_metrics = [];
        }
      }
      expect(validate(input)).toEqual([]);
      expect(requiredMinorVersion(input)).toBe(id === 'query-modes-page' ? 57 : 56);
      input.schemaVersion = '6.55';
      expect(validate(input)).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining('由 6.56 引入') }),
      );
    });
  });
});

describe('query-result-where', (): void => {
  const parsed = parsePage(
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/query-result-where-page.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const fields = parsed.page.dataSources.projects.fields;
  const row: Row = {
    'project-id': 'A',
    status: '进行中',
    enabled: false,
    amount: 1000000,
    duration: 0,
    day: '2026-10-01',
    at: '2026-10-01T00:00:00Z',
  };
  const select = (where: QueryResultWhere, rows: Row[] = [row]): Row[] =>
    filterQueryResultRows(rows, where, fields);

  describe('raw result row selection contract', (): void => {
    it.each<QueryResultWhere>([
      { field: 'status', op: 'eq', value: '进行中' },
      { field: 'status', op: 'ne', value: '结束' },
      { field: 'status', op: 'in', values: ['结束', '进行中'] },
      { field: 'status', op: 'notIn', values: ['结束'] },
      { field: 'duration', op: 'eq', value: 0 },
      { field: 'enabled', op: 'eq', value: false },
      { field: 'amount', op: 'gte', value: 1000000 },
      { field: 'amount', op: 'lte', value: 1000000 },
      { field: 'amount', op: 'gt', value: 999999 },
      { field: 'duration', op: 'lt', value: 1 },
      { field: 'day', op: 'eq', value: '2026-10-01' },
      { field: 'at', op: 'in', values: ['2026-10-01T00:00:00Z'] },
      { field: 'amount', op: 'isNotNull' },
    ])('matches typed raw values: %j', (where): void => expect(select(where)).toEqual([row]));
    it('combines nested all/any and preserves the source values, order and identity', (): void => {
      const rows = [
        row,
        { ...row, 'project-id': 'B', amount: 2 },
        { ...row, 'project-id': 'C', status: '结束', amount: 2 },
      ];
      const before = structuredClone(rows);
      const result = select(
        {
          all: [
            { field: 'status', op: 'eq', value: '进行中' },
            {
              any: [
                { field: 'enabled', op: 'eq', value: false },
                { field: 'amount', op: 'isNull' },
              ],
            },
          ],
        },
        rows,
      );
      expect(result).toEqual(rows.slice(0, 2));
      expect(result[0]).toBe(row);
      expect(rows).toEqual(before);
    });
    it.each<QueryResultWhere>([
      { field: 'amount', op: 'ne', value: 1 },
      { field: 'amount', op: 'notIn', values: [1] },
      { field: 'amount', op: 'eq', value: 0 },
      { field: 'amount', op: 'gt', value: 0 },
      { field: 'amount', op: 'isNotNull' },
    ])('null does not match ordinary or non-null conditions: %j', (where): void =>
      expect(select(where, [{ ...row, amount: null }])).toEqual([]),
    );
    it('explicitly selects null and does not trim strings or round numbers', (): void => {
      expect(select({ field: 'amount', op: 'isNull' }, [{ ...row, amount: null }])).toHaveLength(1);
      expect(
        select({ field: 'status', op: 'eq', value: '进行中' }, [{ ...row, status: ' 进行中 ' }]),
      ).toEqual([]);
      expect(
        select({ field: 'amount', op: 'gt', value: 1000000 }, [{ ...row, amount: 1000000.001 }]),
      ).toHaveLength(1);
    });
    it.each([undefined, '1', true, NaN, Infinity])(
      'rejects invalid predicate fields even behind boolean short circuits: %s',
      (value): void => {
        const invalid = { ...row };
        Reflect.set(invalid, 'amount', value);
        expect((): Row[] =>
          select(
            {
              any: [
                { field: 'status', op: 'eq', value: '进行中' },
                { field: 'amount', op: 'gt', value: 0 },
              ],
            },
            [invalid],
          ),
        ).toThrow('过滤字段');
      },
    );
    it('validates declarations even for empty results and rejects computed/unknown fields', (): void => {
      expect((): Row[] => select({ all: [] }, [])).toThrow('声明不合法');
      expect((): Row[] => select({ field: 'amount', op: 'notIn', values: [] }, [])).toThrow(
        '声明不合法',
      );
      expect((): Row[] => select({ field: 'unknown', op: 'isNull' }, [])).toThrow('声明不合法');
      expect((): Row[] => select({ field: 'amount', op: 'eq', value: '1' }, [])).toThrow(
        '声明不合法',
      );
    });
  });
});

describe('query-binding-when', (): void => {
  type WhenQuery = DqeQueryDefinition &
    Required<Pick<DqeQueryDefinition, 'body' | 'filterBindings'>>;
  type WhenPage = RawPageFixture<{ offices: { source: { query: WhenQuery } } }> & {
    filters: unknown[];
  };
  const document = (): WhenPage =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/filter-binding-when.json', 'utf8'),
    );
  describe('dimension binding applicability', (): void => {
    it('accepts a filter condition and subscribes to its controller without binding that controller', (): void => {
      const input = document();
      const result = parsePage(input);
      expect(result).toMatchObject({ ok: true });
      expect(queryFilterIds(input.dataSources.offices.source.query)).toEqual(['site', 'region']);
      delete input.dataSources.offices.source.query.filterBindings.region;
      expect(parsePage(input).ok).toBe(true);
      expect(queryFilterIds(input.dataSources.offices.source.query)).toEqual(['site', 'region']);
    });
    it.each([
      { filter: 'missing', part: 'level', op: 'eq', value: 'geo' },
      { filter: 'region', part: 'level', op: 'eq', value: 'missing' },
      { filter: 'region', part: 'values', op: 'eq', value: 'geo' },
      { permission: 'admin' },
      { fact: 'scope', op: 'eq', value: 'geo' },
      { row: 'region', op: 'eq', value: 'geo' },
    ])('rejects an invalid or external condition %j', (condition): void => {
      const input = document();
      (input.dataSources.offices.source.query.filterBindings.site as { when?: unknown }).when =
        condition;
      expect(parsePage(input)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            path: '/dataSources/offices/source/query/filterBindings/site/when',
          }),
        ]),
      });
    });
    it('rejects the new capability in an older document and leaves historical bindings valid', (): void => {
      const input = document();
      input.schemaVersion = '6.98';
      expect(parsePage(input).ok).toBe(false);
      delete (input.dataSources.offices.source.query.filterBindings.site as { when?: unknown })
        .when;
      expect(parsePage(input).ok).toBe(true);
    });
    it('validates queryModes conditions in every case at their original paths', (): void => {
      const input = document();
      const query = input.dataSources.offices.source.query;
      input.filters.push({
        id: 'mode',
        type: 'dimension',
        dimension: 'mode',
        default: ['a'],
        options: [
          { label: 'A', value: 'a' },
          { label: 'B', value: 'b' },
        ],
        selection: { mode: 'single', required: true },
      });
      (input.dataSources.offices.source as { query: DqeQueryDefinition }).query = {
        language: 'dqe',
        queryModes: {
          filterId: 'mode',
          cases: {
            a: { body: query.body, filterBindings: query.filterBindings },
            b: structuredClone({ body: query.body, filterBindings: query.filterBindings }),
          },
        },
      };
      expect(parsePage(input).ok).toBe(true);
      (
        requiredFixture(input.dataSources.offices.source.query.queryModes, 'queryModes').cases.b
          .filterBindings.site as { when: { filter: string } }
      ).when.filter = 'missing';
      expect(parsePage(input)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            path: '/dataSources/offices/source/query/queryModes/cases/b/filterBindings/site/when',
          }),
        ]),
      });
    });
  });
});

describe('query-result-bindings', (): void => {
  interface CascadeSource<Bindings> {
    source: {
      resultScope?: string;
      query: {
        resultBindings: Bindings;
        body: { dsl_list: Array<{ filter: { dims: unknown[] }; order: { offset?: number } }> };
      };
    };
    compute: Array<{ columns: Array<{ valueField?: string }> }>;
    fields: Record<string, { unit?: string }>;
  }
  type ResultBindings = Array<{
    source: string;
    field: string;
    target: string;
    queryField: string;
    maxValues: number;
  }>;
  type CascadeInput = RawPageFixture<{
    'project-efficiency-bottom5': CascadeSource<ResultBindings | undefined>;
    'project-efficiency-bottom5-stages': CascadeSource<ResultBindings>;
  }>;
  const fixture = (): CascadeInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/query-cascade-page.json', import.meta.url),
        'utf8',
      ),
    );
  const base = 'project-efficiency-bottom5';
  const detail = `${base}-stages`;

  describe('raw query result bindings', (): void => {
    it('rejects an incomplete shared fixture before creating validation cases', (): void => {
      const input = fixture();
      delete (input.dataSources as Partial<CascadeInput['dataSources']>)[detail];
      const before = structuredClone(input);
      expect((): unknown => queryResultCases(input)).toThrow('both participating sources');
      expect(input).toEqual(before);
    });
    it.each(queryResultCases(fixture()))(
      'shared conformance: $name',
      ({ input, expected }): void => {
        const before = structuredClone(input);
        const errors = validate(input);
        expect(errors.length === 0).toBe(expected.ok);
        const expectedPath = expected.path;
        if (expectedPath) {
          expect(errors.some((error): boolean => error.path?.startsWith(expectedPath))).toBe(true);
        }
        expect(input).toEqual(before);
      },
    );
    it('accepts raw-query dependency followed by pivot and left join', (): void =>
      expect(validate(fixture())).toEqual([]));
    it.each(['6.11', '6.12', '6.13'])('rejects the new capability in %s', (version): void => {
      const page = fixture();
      page.schemaVersion = version;
      expect(validate(page).some((error): boolean => error.message.includes('6.14'))).toBe(true);
    });
    it.each([
      [
        'unknown source',
        (p: ReturnType<typeof fixture>): string =>
          (p.dataSources[detail].source.query.resultBindings[0].source = 'absent'),
      ],
      [
        'computed field',
        (p: ReturnType<typeof fixture>): string =>
          (p.dataSources[detail].source.query.resultBindings[0].field = 'rep-office-time'),
      ],
      [
        'self cycle',
        (p: ReturnType<typeof fixture>): string =>
          (p.dataSources[detail].source.query.resultBindings[0].source = detail),
      ],
      [
        'two-query cycle',
        (p: ReturnType<typeof fixture>): Array<{
          source: string;
          field: string;
          target: string;
          queryField: string;
          maxValues: number;
        }> =>
          (p.dataSources[base].source.query.resultBindings = [
            {
              source: detail,
              field: 'commerce-id',
              target: 'dimension',
              queryField: 'x',
              maxValues: 5,
            },
          ]),
      ],
      [
        'static conflict',
        (p: ReturnType<typeof fixture>): Array<{ dim_name: string; dim_value_list: string[] }> =>
          (p.dataSources[detail].source.query.body.dsl_list[0].filter.dims = [
            { dim_name: '商务编号', dim_value_list: ['X'] },
          ]),
      ],
      [
        'invalid bound',
        (p: ReturnType<typeof fixture>): number =>
          (p.dataSources[detail].source.query.resultBindings[0].maxValues = 1001),
      ],
      [
        'offset',
        (p: ReturnType<typeof fixture>): number =>
          (p.dataSources[base].source.query.body.dsl_list[0].order.offset = 0),
      ],
      [
        'incomplete auxiliary',
        (p: ReturnType<typeof fixture>): boolean => delete p.dataSources[detail].source.resultScope,
      ],
      [
        'pivot measure repeated',
        (p: ReturnType<typeof fixture>): boolean =>
          delete p.dataSources[detail].compute[0].columns[1].valueField,
      ],
      [
        'pivot unit mismatch',
        (p: ReturnType<typeof fixture>): string =>
          (p.dataSources[detail].fields['rep-office-count'].unit = '天'),
      ],
    ])('rejects %s', (_, change): void => {
      const page = fixture();
      change(page);
      expect(validate(page).length).toBeGreaterThan(0);
    });
  });
});

describe('query-result-binding-parity', (): void => {
  function simultaneousViolations(): Page {
    const parsed = parsePage(structuredClone(windowPage));
    if (!parsed.ok) {
      throw Error('fixture');
    }
    const page = parsed.page;
    const upstream = page.dataSources.projects;
    const downstream = page.dataSources['details-high'];
    if (!isQueryDataSource(upstream) || !isQueryDataSource(downstream)) {
      throw Error('query fixture');
    }
    upstream.source.resultScope = 'complete';
    ordinaryQuery(upstream.source.query).body.dsl_list[0].order = { offset: 3, limit: 0 };
    upstream.compute = [
      {
        op: 'grandTotal',
        measures: ['amount'],
        rowKind: { field: 'kind', value: 'total' },
        label: { field: 'project-id', value: 'total' },
      },
    ];
    const binding = requiredFixture(downstream.source.query.resultBindings, 'resultBindings')[0];
    downstream.source.query.resultBindings = [
      { ...binding, where: { field: 'missing', op: 'gt', value: 1 } },
      { ...binding },
    ];
    upstream.source.query.resultBindings = [
      {
        source: 'details-high',
        field: 'project-id',
        target: 'dimension',
        queryField: 'cycle',
        maxValues: 1,
      },
    ];
    return page;
  }

  it('preserves the full ordered pre-refactor diagnostics for simultaneous result-binding and dependency violations', (): void => {
    const page = simultaneousViolations();
    const original = structuredClone(page);
    expect(queryResultBindingErrors(page)).toEqual(bindingErrors);
    expect(page).toEqual(original);
  });
});
