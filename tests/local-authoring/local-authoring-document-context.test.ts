import { readFileSync } from 'node:fs';
import { assert, describe, expect, it } from 'vitest';
import { decodeKnowledge } from '../../tools/scripts/local-authoring/local-authoring-knowledge-core';
import { resolveDocumentContext } from '../../tools/scripts/local-authoring/local-authoring-document-context';
import { type QueryKnowledge } from '../../tools/scripts/local-authoring/local-authoring-query-types';
import { findDocumentComponents } from '../../tools/scripts/local-authoring/local-authoring-document-components';
import {
  jsonBytes,
  queryPage,
} from '../../tools/scripts/local-authoring/local-authoring-query-budget';
import {
  indexMetricDirectory,
  planMetricTips,
} from '../../tools/scripts/local-authoring/local-authoring-metric-tips';
import { parsePage } from '../../packages/page/src/validate';

describe('local-authoring-document-context', (): void => {
  const model: QueryKnowledge = decodeKnowledge(
    readFileSync(
      'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/authoring-knowledge/model.json',
      'utf8',
    ),
  );
  const tableAt = '/sections/0/components/0';
  interface TableFixture {
    id: string;
    type?: string;
    layout: { span: number };
    data: string;
    props: {
      columns: Array<{
        field: { data: string; field: string; format?: unknown };
        filterable?: { showSelectAll: boolean; mode?: string };
      }>;
      toolbar: Record<string, unknown>;
    };
  }
  function table(): TableFixture {
    return {
      id: 'repeated',
      type: 'table',
      layout: { span: 12 },
      data: 'records',
      props: {
        columns: [{ field: { data: 'records', field: 'date' } }],
        toolbar: { export: { format: 'xlsx' } },
      },
    };
  }
  interface RepairPage<T> {
    layout: string;
    sections: Array<{ components: T[] }>;
    dataSources?: Record<string, unknown>;
  }
  function page(): RepairPage<TableFixture>;
  function page<T>(component: T): RepairPage<T>;
  function page(component: unknown = table()): RepairPage<unknown> {
    // An intentionally incomplete repair document: it must not pass page validation first.
    return { layout: 'dashboard', sections: [{ components: [component] }] };
  }
  function locate(document: unknown, at: string): ReturnType<typeof resolveDocumentContext> {
    return resolveDocumentContext(model, document, at);
  }

  describe('原始目标页面的准确 Schema 上下文', (): void => {
    it('不依赖整页合法，区分字段格式和导出格式，保留完整祖先 owner', (): void => {
      const document = page();
      const format = locate(document, `${tableAt}/props/columns/0/field/format`);
      expect(format).toMatchObject({
        status: 'resolved',
        documentAt: `${tableAt}/props/columns/0/field/format`,
        owner: 'staticFieldBinding',
        id: 'schema:#/definitions/staticFieldBinding/anyOf/1/properties/format',
      });
      expect(format.enclosingOwners).toEqual([
        'page',
        'section',
        'tableComponent',
        'tableColumnNode',
        'tableColumn',
        'fieldBinding',
        'staticFieldBinding',
      ]);
      expect(locate(document, `${tableAt}/props/toolbar/export/format`)).toMatchObject({
        status: 'resolved',
        owner: 'tableComponent',
        id: 'schema:#/definitions/tableComponent/properties/props/properties/toolbar/properties/export/properties/format',
      });
    });

    it('区分页面 layout 与组件 layout，不把别处的同名 key 当作补属性', (): void => {
      expect(locate(page(), '/layout')).toMatchObject({
        owner: 'page',
        id: 'schema:#/properties/layout',
      });
      expect(locate(page(), `${tableAt}/layout`)).toMatchObject({
        owner: 'tableComponent',
        id: 'schema:#/definitions/tableComponent/properties/layout',
      });
      expect(locate(page(), `${tableAt}/props/columns/0/format`)).toMatchObject({
        status: 'not-found',
        contextAt: `${tableAt}/props/columns/0`,
        candidates: [
          expect.objectContaining({ owner: 'tableColumn', id: 'schema:#/definitions/tableColumn' }),
        ],
      });
    });

    it('已有合法父对象允许补末端属性，不能越过缺失父对象', (): void => {
      expect(locate(page(), `${tableAt}/props/columns/0/width`)).toMatchObject({
        status: 'resolved',
        owner: 'tableColumn',
        id: 'schema:#/definitions/tableColumn/properties/width',
      });
      expect((): ReturnType<typeof locate> => locate(page(), `${tableAt}/props/rowNumber/width`)).toThrow(
        'Missing document parent',
      );
    });

    it('按 Tab 与组合卡实际槽位递归，重复业务 id 不改变路径', (): void => {
      const metric = { id: 'repeated', type: 'metricCard', layout: { span: 6 }, props: {} };
      const composite: { id?: string; type: string; props: Record<string, unknown> } = {
        id: 'repeated',
        type: 'compositeCard',
        props: { components: [metric] },
      };
      const document = page({
        id: 'repeated',
        type: 'tabContainer',
        props: {
          tabs: [
            { id: 'same', components: [table()] },
            { id: 'same', component: composite },
          ],
        },
      });
      expect(
        locate(document, `${tableAt}/props/tabs/0/components/0/props/columns/0/width`),
      ).toMatchObject({
        status: 'resolved',
        owner: 'tableColumn',
      });
      expect(
        locate(document, `${tableAt}/props/tabs/1/component/props/components/0/layout/span`),
      ).toMatchObject({
        status: 'resolved',
        owner: 'metricCardLayout',
        id: 'schema:#/definitions/metricCardLayout/properties/span',
      });
      // The same component type is not legal in every slot: a Tab cannot contain another Tab.
      document.sections[0].components[0].props.tabs[1].component = {
        type: 'tabContainer',
        props: {},
      };
      expect(locate(document, `${tableAt}/props/tabs/1/component/props`)).toMatchObject({
        status: 'needs-context',
      });
    });

    it('Tab 的单组件 property 槽位与数组项都定位到实际组件定义，普通格式属性仍保留', (): void => {
      const document = page({
        type: 'tabContainer',
        props: { tabs: [{ component: table() }, { components: [table()] }] },
      });
      expect(locate(page(), tableAt)).toMatchObject({
        status: 'resolved',
        owner: 'tableComponent',
        id: 'schema:#/definitions/tableComponent',
      });
      const single = `${tableAt}/props/tabs/0/component`;
      expect(locate(document, single)).toMatchObject({
        status: 'resolved',
        owner: 'tableComponent',
        id: 'schema:#/definitions/tableComponent',
      });
      expect(locate(document, `${tableAt}/props/tabs/1/components/0`)).toMatchObject({
        status: 'resolved',
        owner: 'tableComponent',
        id: 'schema:#/definitions/tableComponent',
      });
      expect(locate(document, `${single}/props/columns/0/field`)).toMatchObject({
        status: 'resolved',
        owner: 'tableColumn',
        id: 'schema:#/definitions/tableColumn/properties/field',
      });
      const first = document.sections[0].components[0].props.tabs[0].component;
      if (!first) {
        throw Error('Expected a component in the first tab');
      }
      first.type = 'unknown';
      expect(locate(document, single)).toMatchObject({
        status: 'needs-context',
        contextAt: single,
      });
      delete first.type;
      expect(locate(document, single)).toMatchObject({
        status: 'needs-context',
        contextAt: single,
      });
    });

    it('缺少必填判别字段时不能用待补叶子或旁边独有属性选中分支', (): void => {
      const document = page();
      document.sections[0].components[0].props.columns[0].filterable = { showSelectAll: true };
      expect(locate(document, `${tableAt}/props/columns/0/filterable/showSelectAll`)).toMatchObject(
        {
          status: 'needs-context',
          contextAt: `${tableAt}/props/columns/0/filterable`,
          needs: [
            {
              documentAt: `${tableAt}/props/columns/0/filterable/mode`,
              values: ['select', 'dateRange', 'numberRange'],
            },
          ],
        },
      );
      document.sections[0].components[0].props.columns[0].filterable.mode = 'select';
      expect(locate(document, `${tableAt}/props/columns/0/filterable/showSelectAll`)).toMatchObject(
        { status: 'resolved' },
      );
    });

    it('支持独立详情视图中的真实组件槽位', (): void => {
      const document = { detailViews: [{ components: [table()] }] };
      expect(locate(document, '/detailViews/0/components/0/props/columns/0/width')).toMatchObject({
        status: 'resolved',
        owner: 'tableColumn',
      });
    });

    it.each([undefined, 'unknown-type'])(
      '缺失或未知组件 type (%s) 返回候选，不从 props 形状猜',
      (type): void => {
        const component = table();
        if (type === undefined) {
          delete component.type;
        } else {
          component.type = type;
        }
        const result = locate(page(component), `${tableAt}/props/columns/0/width`);
        expect(result).toMatchObject({
          status: 'needs-context',
          contextAt: tableAt,
          needs: [
            expect.objectContaining({
              documentAt: `${tableAt}/type`,
              values: expect.arrayContaining(['table', 'metricCard']),
            }),
          ],
        });
        expect(result.id).toBeUndefined();
        expect(result.candidates).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              owner: 'tableComponent',
              id: 'schema:#/definitions/tableComponent',
            }),
            expect.objectContaining({ owner: 'metricCardComponent' }),
          ]),
        );
      },
    );

    it('格式对象 type 缺失时不按 leaf key 推断对象分支，显式 type 后可定位对应分支属性', (): void => {
      const document = page();
      document.sections[0].components[0].props.columns[0].field.format = { pattern: 'YYYY-MM-DD' };
      expect(locate(document, `${tableAt}/props/columns/0/field/format/type`)).toMatchObject({
        status: 'needs-context',
        contextAt: `${tableAt}/props/columns/0/field/format`,
        needs: [
          {
            documentAt: `${tableAt}/props/columns/0/field/format/type`,
            values: ['time', 'dictionary'],
          },
        ],
      });
      document.sections[0].components[0].props.columns[0].field.format = {
        type: 'time',
        pattern: 'YYYY-MM-DD',
      };
      expect(locate(document, `${tableAt}/props/columns/0/field/format/type`)).toMatchObject({
        status: 'resolved',
        owner: 'staticFieldBinding',
        id: 'schema:#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/1/properties/type',
      });
      document.sections[0].components[0].props.columns[0].field.format = {
        type: 'dictionary',
        id: 'region-dept-short',
      };
      expect(locate(document, `${tableAt}/props/columns/0/field/format/id`)).toMatchObject({
        status: 'resolved',
        owner: 'staticFieldBinding',
        id: 'schema:#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/2/properties/id',
      });
      document.sections[0].components[0].props.columns[0].field.format = 42;
      expect(locate(document, `${tableAt}/props/columns/0/field/format`)).toMatchObject({
        status: 'resolved',
      });
    });

    it('数据源根据实际 source.type 判别，字段声明与任意记录键通过 Schema 槽位定位', (): void => {
      const document = {
        dataSources: { '账本/主~表': { source: { type: 'inline', rows: [] }, fields: {} } },
      };
      expect(locate(document, '/dataSources/账本~1主~0表/fields')).toMatchObject({
        status: 'resolved',
        owner: 'inlineDataSource',
        id: 'schema:#/definitions/inlineDataSource/properties/fields',
      });
      expect(locate(document, '/dataSources/账本~1主~0表/fields/new')).toMatchObject({
        status: 'needs-context',
      });
    });

    it.each([
      '/sections/-/components',
      '/sections/00/components',
      '/sections/1/components',
      `${tableAt}/props/columns/1`,
      `${tableAt}/props/columns/-`,
    ])('拒绝缺失或不合法数组位置 %s', (at): void => {
      expect((): ReturnType<typeof locate> => locate(page(), at)).toThrow(/array position/u);
    });

    it.each(['#', 'sections/0', '/sections/~2'])('拒绝非 JSON Pointer %s', (at): void => {
      expect((): ReturnType<typeof locate> => locate(page(), at)).toThrow('JSON Pointer');
    });

    it('交集中的引用属性保持规范身份，递归 Schema 沿有限文档路径继续', (): void => {
      const composed: QueryKnowledge = {
        ...model,
        schema: {
          type: 'object',
          properties: {
            entry: {
              allOf: [
                { $ref: '#/definitions/box' },
                { type: 'object', properties: { extra: { type: 'boolean' } } },
              ],
            },
          },
          definitions: {
            box: {
              type: 'object',
              properties: {
                value: { type: 'string' },
                next: { $ref: '#/definitions/box' },
              },
            },
          },
        },
      };
      expect(
        resolveDocumentContext(composed, { entry: { next: {} } }, '/entry/next/value'),
      ).toMatchObject({
        status: 'resolved',
        owner: 'box',
        id: 'schema:#/definitions/box/properties/value',
      });
      expect(resolveDocumentContext(composed, { entry: {} }, '/entry/extra')).toMatchObject({
        status: 'resolved',
        owner: 'page',
        id: 'schema:#/properties/entry/allOf/1/properties/extra',
      });
    });

    it('两个结构分支同时有依据时返回 ambiguous，不随意选择第一个', (): void => {
      const overlapping: QueryKnowledge = {
        ...model,
        schema: {
          type: 'object',
          properties: {
            choice: {
              anyOf: [
                {
                  type: 'object',
                  properties: { left: { type: 'number' }, value: { type: 'number' } },
                },
                {
                  type: 'object',
                  properties: { right: { type: 'number' }, value: { type: 'string' } },
                },
              ],
            },
          },
        },
      };
      const result = resolveDocumentContext(
        overlapping,
        { choice: { left: 1, right: 2 } },
        '/choice/value',
      );
      expect(result.status).toBe('ambiguous');
      expect(result.candidates).toHaveLength(2);
      expect(result.id).toBeUndefined();
    });

    it('定位只返回短规范身份，不泄露查询或数据行，且输入不变', (): void => {
      const document = page();
      document.dataSources = {
        rows: { source: { type: 'inline', rows: [{ secret: 'PRIVATE ROW' }] } },
        remote: { source: { type: 'query', query: { body: 'PRIVATE QUERY' } } },
      };
      const before = JSON.stringify(document);
      const result = locate(document, `${tableAt}/props/columns/0/field/format`);
      expect(JSON.stringify(document)).toBe(before);
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE|rows|query/u);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(1024);
      expect(locate(document, '')).toMatchObject({
        status: 'resolved',
        owner: 'page',
        id: 'schema:#',
      });
    });
  });

  describe('通过真实已有属性排除禁止该属性的联合分支', (): void => {
    function chart(
      series: Record<string, unknown>,
    ): RepairPage<{
      type: string;
      id: string;
      props: { categoryField: string; series: Array<typeof series> };
    }> {
      return page({
        type: 'barChart',
        id: 'chart',
        props: { categoryField: 'category', series: [series] },
      });
    }
    const seriesAt = `${tableAt}/props/series/0`;

    it('field/value按not:{}互斥声明定位，不借助不相关必填属性', (): void => {
      expect(locate(chart({ field: 'amount' }), `${seriesAt}/field`)).toMatchObject({
        status: 'resolved',
        owner: 'barChartSeries',
        id: 'schema:#/definitions/barChartSeries/anyOf/0/properties/field',
      });
      expect(locate(chart({ value: 0 }), `${seriesAt}/format`)).toMatchObject({
        status: 'resolved',
        owner: 'barChartSeries',
        id: 'schema:#/definitions/barChartSeries/anyOf/1/properties/format',
      });
      expect(locate(chart({ value: null }), `${seriesAt}/format`).status).toBe('resolved');
    });

    it('field/value同存或都缺时保持缺口，不选择第一分支', (): void => {
      expect(locate(chart({ field: 'amount', value: 0 }), `${seriesAt}/field`).status).not.toBe(
        'resolved',
      );
      expect(locate(chart({}), `${seriesAt}/field`).status).not.toBe('resolved');
    });

    it('布尔false属性同样排除且不因缺少非判别必填字段拒绝局部修复', (): void => {
      const altered = structuredClone(model);
      const branches = altered.schema.definitions?.barChartSeries.anyOf;
      assert.isDefined(branches);
      assert.isDefined(branches[0].properties);
      assert.isDefined(branches[1].properties);
      assert.isDefined(branches[0].required);
      Object.assign(branches[0].properties, { value: false });
      Object.assign(branches[1].properties, { field: false });
      branches[0].required.push('unrelatedRepairField');
      expect(
        resolveDocumentContext(altered, chart({ field: 'amount' }), `${seriesAt}/field`).status,
      ).toBe('resolved');
      expect(
        resolveDocumentContext(altered, chart({ value: 0 }), `${seriesAt}/format`).status,
      ).toBe('resolved');
      expect(
        resolveDocumentContext(altered, chart({ field: 'amount', value: 0 }), `${seriesAt}/field`)
          .status,
      ).not.toBe('resolved');
    });
  });
});

describe('local-authoring-document-components', (): void => {
  interface ComponentDirectory {
    dataSources: Record<string, unknown>;
    detailViews: unknown[];
    sections: Array<{
      components: Array<{
        id: string;
        type: string;
        props: {
          tabs: [
            {
              label: string;
              components: Array<{
                id: string;
                type: string;
                data: Record<string, unknown>;
                props: Record<string, unknown>;
              }>;
            },
            { label: string; component: unknown },
          ];
        };
      }>;
    }>;
  }
  function document(): ComponentDirectory {
    return {
      dataSources: {
        records: {
          fields: { createdAt: { type: 'datetime' } },
          source: { type: 'inline', rows: [{ secret: 'PRIVATE_ROWS'.repeat(20_000) }] },
        },
        remote: { source: { type: 'query', query: { body: 'RAW_QUERY'.repeat(20_000) } } },
      },
      sections: [
        {
          components: [
            {
              id: 'tabs',
              type: 'tabContainer',
              props: {
                tabs: [
                  {
                    label: '境内合同',
                    components: [
                      {
                        id: 'duplicate',
                        type: 'table',
                        data: { main: 'records', compare: 'remote' },
                        props: {
                          title: '签约时间',
                          rows: ['HIDDEN_PROPS'],
                          columns: [{ field: 'createdAt' }],
                        },
                      },
                    ],
                  },
                  {
                    label: '境外合同',
                    component: {
                      id: 'duplicate',
                      type: 'compositeCard',
                      props: {
                        title: '经营概览',
                        components: [
                          {
                            id: 'metric',
                            type: 'metricCard',
                            data: { main: 'records' },
                            props: { title: '收入' },
                          },
                          { id: 'custom', type: 'unknown-component', props: { title: '未知组件' } },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
      detailViews: [{ components: [{ id: 'detail', type: 'table', props: { title: '详情' } }] }],
    };
  }
  const tableAt = '/sections/0/components/0/props/tabs/0/components/0';
  const compositeAt = '/sections/0/components/0/props/tabs/1/component';

  describe('原始页面的安全组件目录', (): void => {
    it('沿真实组件树列出两种 Tab、组合卡、详情视图，重复 id 保留准确路径', (): void => {
      const result = findDocumentComponents(document());
      expect(result.items.map((item): string => item.documentAt)).toEqual([
        '/sections/0/components/0',
        tableAt,
        compositeAt,
        `${compositeAt}/props/components/0`,
        `${compositeAt}/props/components/1`,
        '/detailViews/0/components/0',
      ]);
      expect(result.items.filter((item): boolean => item.componentId === 'duplicate')).toHaveLength(2);
      expect(result.items[1]).toEqual({
        componentId: 'duplicate',
        type: 'table',
        documentAt: tableAt,
        title: '签约时间',
        tabLabels: ['境内合同'],
        slots: [
          { slot: 'main', source: 'records', fieldsAt: '/dataSources/records/fields' },
          { slot: 'compare', source: 'remote', fieldsAt: '/dataSources/remote/fields' },
        ],
      });
    });

    it.each(['duplicate', 'TABLE', '签约时间', '境内合同'])(
      '按组件 id、type、标题或祖先 Tab 标签搜索 %s',
      (query): void => {
        const result = findDocumentComponents(document(), {
          query,
          owner: 'table',
          at: '/sections',
        });
        expect(result.items).toHaveLength(1);
        expect(result.items[0].documentAt).toBe(tableAt);
      },
    );

    it('范围按 JSON Pointer 边界匹配，不把索引 1 当作 10 的前缀', (): void => {
      const raw: { sections: Array<{ components: Array<{ id: string; type: string }> }> } =
        document();
      raw.sections[0].components = Array.from({ length: 11 }, (_, index): { id: string; type: string } => ({
        id: String(index),
        type: 'table',
      }));
      expect(
        findDocumentComponents(raw, { at: '/sections/0/components/1' }).items.map(
          (item): string | undefined => item.componentId,
        ),
      ).toEqual(['1']);
      expect(findDocumentComponents(document(), { at: compositeAt }).items).toHaveLength(3);
      expect(findDocumentComponents(document(), { at: '/absent' }).items).toEqual([]);
    });

    it('修复中的嵌套 Tab 保留所有实际祖先标签，不读取标签对象正文', (): void => {
      const raw = {
        sections: [
          {
            components: [
              {
                type: 'tabContainer',
                props: {
                  tabs: [
                    {
                      label: '外层',
                      component: {
                        type: 'tabContainer',
                        props: {
                          tabs: [{ label: '内层', component: { type: 'table', props: {} } }],
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      expect(findDocumentComponents(raw, { owner: 'table' }).items[0].tabLabels).toEqual([
        '外层',
        '内层',
      ]);
    });

    it('修复中的不完整页面与未知 type 可列出，动态文本不被求值或回传', (): void => {
      const raw = {
        sections: [
          {
            components: [
              { id: 'x', type: 'custom', props: { title: { source: 'RAW_QUERY' } } },
              {},
            ],
          },
        ],
      };
      expect(findDocumentComponents(raw).items).toEqual([
        { componentId: 'x', type: 'custom', documentAt: '/sections/0/components/0' },
        { documentAt: '/sections/0/components/1' },
      ]);
      expect(findDocumentComponents(null).items).toEqual([]);
    });

    it('只展示受控短 slot 引用，不读取源本体；过长或非法引用明确省略', (): void => {
      const raw = document();
      const table = raw.sections[0].components[0].props.tabs[0].components[0];
      if (!table) {
        throw Error('Expected a table fixture in the first tab');
      }
      table.data = {
        main: 'missing',
        compare: 'records',
        target: 'remote',
        extra: 'records',
        ['long'.repeat(1000)]: 'records',
        query: 'RAW_QUERY'.repeat(20_000),
        nested: { rows: 'PRIVATE_ROWS' },
      };
      const item = findDocumentComponents(raw, { at: tableAt }).items[0];
      expect(item.slots).toEqual([
        { slot: 'main', source: 'missing', fieldsAt: '/dataSources/missing/fields' },
        { slot: 'compare', source: 'records', fieldsAt: '/dataSources/records/fields' },
        { slot: 'target', source: 'remote', fieldsAt: '/dataSources/remote/fields' },
      ]);
      expect(item).toMatchObject({ slotsStatus: 'partial', omittedSlots: 4, documentAt: tableAt });
      expect(JSON.stringify(item)).not.toMatch(/RAW_QUERY|PRIVATE_ROWS/u);
    });

    it('长标题给短摘要但搜索仍覆盖完整标题，非标准 data 形态只给状态', (): void => {
      const raw = {
        sections: [
          {
            components: [
              {
                id: 'test',
                type: 'table',
                data: 'PRIVATE_ROWS'.repeat(20_000),
                props: { title: `${'合同'.repeat(2000)}唯一搜索尾词` },
              },
            ],
          },
        ],
      };
      const item = findDocumentComponents(raw, { query: '唯一搜索尾词' }).items[0];
      expect(item.title).toBe(`${'合同'.repeat(40)}…`);
      expect(item.slotsStatus).toBe('unsupported-shape');
      expect(JSON.stringify(item)).not.toContain('PRIVATE_ROWS');
    });

    it('IOC 页头使用静态身份标题，普通组件不把同名 identity 当作标题', (): void => {
      const raw = {
        sections: [
          {
            components: [
              { type: 'iocHeader', props: { identity: { title: '合同看板' } } },
              { type: 'table', props: { identity: { title: 'PRIVATE_ROWS' } } },
            ],
          },
        ],
      };
      expect(findDocumentComponents(raw, { query: '合同看板' }).items).toHaveLength(1);
      expect(findDocumentComponents(raw).items[1].title).toBeUndefined();
    });

    it('整个目录绝不复制 props、data、source、query、rows 或原始目标文档', (): void => {
      const raw = document();
      const before = JSON.stringify(raw);
      const result = findDocumentComponents(raw);
      expect(JSON.stringify(result)).not.toMatch(
        /PRIVATE_ROWS|RAW_QUERY|HIDDEN_PROPS|columns|createdAt/u,
      );
      expect(JSON.stringify(raw)).toBe(before);
      expect(Object.keys(result)).toEqual(['kind', 'documentAt', 'items', 'read']);
      expect(result.read).toEqual({
        script: 'cli.mjs',
        command: 'scan',
        positionFlag: '--at',
        facets: ['config', 'bindings', 'fields', 'consumers', 'samples'],
      });
    });

    it('queryPage 集成逐页保持 1KiB，覆盖全部目录且游标绑定内容', (): void => {
      const result = findDocumentComponents(document());
      const options = { at: '', limit: 1 };
      const received: unknown[] = [];
      let cursor: string | undefined;
      do {
        const page = queryPage(result, { ...options, cursor }, 'find', 'raw-document-revision');
        expect(jsonBytes(page)).toBeLessThanOrEqual(1024);
        expect(JSON.stringify(page)).not.toMatch(/PRIVATE_ROWS|RAW_QUERY/u);
        received.push(...(page.items as unknown[]));
        cursor = page.next as string | undefined;
      } while (cursor);
      expect(received).toEqual(result.items);
      const first = queryPage(result, options, 'find', 'raw-document-revision');
      expect((): ReturnType<typeof queryPage> =>
        queryPage(result, { ...options, cursor: String(first.next) }, 'find', 'changed-revision'),
      ).toThrow('Stale');
    });

    it.each(['#', 'sections/0', '/sections/~2'])('拒绝非 JSON Pointer 范围 %s', (at): void => {
      expect((): ReturnType<typeof findDocumentComponents> => findDocumentComponents(document(), { at })).toThrow('JSON Pointer');
    });
  });
});

describe('local-authoring-metric-tips', (): void => {
  interface BusinessField {
    type?: string;
    role?: string;
    queryField?: string;
    metricCode?: string;
    frameworkExecution?: BusinessField;
  }
  interface BusinessRow { label: string; showDefinition?: boolean }
  interface BusinessPage {
    [key: string]: unknown;
    schemaVersion: string;
    dataSources: Record<
      string,
      {
        fields: Record<string, BusinessField>;
        source: {
          type: string;
          query?: { body: { dsl_list: Array<{ output_metrics: string[] }> } };
          rows?: Array<{ metricCode: string }>;
        };
      }
    >;
    sections: Array<{
      components: Array<{
        id: string;
        data: { main: string };
        props: { rows: BusinessRow[]; secondaryRows: BusinessRow[]; tipCode?: string };
      }>;
    }>;
  }
  interface CatalogItem {
    code: string;
    source: string;
    queries: Array<{ queryField: string; dimensions?: Record<string, string[]> }>;
  }

  const businessResult = (): BusinessPage =>
    JSON.parse(
      readFileSync('pages/business/dashboard/ioc/approval/rep-business-result.json', 'utf8'),
    );
  const scopedClosure = '决策闭环任务总体闭环率(投标-商务-合同)';
  const catalogItem = (
    code: string,
    queryField: string,
    dimensions?: Record<string, string[]>,
  ): CatalogItem => ({
    code,
    source: '合成目录',
    queries: [{ queryField, dimensions }],
  });

  describe('批量匹配指标定义气泡', (): void => {
    it('旧页仍允许使用名为 metricCode 的结果字段', (): void => {
      const document = businessResult();
      document.dataSources['legacy-code-values'] = {
        fields: { metricCode: { type: 'string', role: 'dimension' } },
        source: { type: 'inline', rows: [{ metricCode: 'ZB0000377' }] },
      };
      expect(parsePage(document).ok).toBe(true);
    });

    it('开启气泡的指标行引用未知数据源时返回校验错误', (): void => {
      const document = businessResult();
      document.schemaVersion = '6.129';
      const card = document.sections[2].components[2];
      card.data.main = 'missing-data-source';
      card.props.rows[0].showDefinition = true;
      const result = parsePage(document);
      expect(result).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ path: '/sections/2/components/2/props/rows/0/showDefinition' }),
        ]),
      });
    });

    it('每个主次指标单独匹配，保留查询和无关字段，重复执行保持幂等', (): void => {
      const document = businessResult();
      document.schemaVersion = '6.129';
      const catalog = indexMetricDirectory({
        metrics: [
          catalogItem('DEMO-TENDER', scopedClosure, { 决策业务类型: ['投标'] }),
          catalogItem('DEMO-BUSINESS', scopedClosure, { 决策业务类型: ['商务'] }),
          catalogItem('DEMO-CONTRACT', scopedClosure, { 决策业务类型: ['合同'] }),
        ],
      });
      const plan = planMetricTips(document, catalog);
      expect(plan.changes).toBe(3);
      const card = (plan.candidate.sections as typeof document.sections)[2].components[2];
      expect(
        card.props.rows.map((item: { showDefinition?: boolean }): boolean | undefined => item.showDefinition),
      ).toEqual([true]);
      expect(
        card.props.secondaryRows.map((row: { showDefinition?: boolean }): boolean | undefined => row.showDefinition),
      ).toEqual([true, true]);
      expect(card.props).not.toHaveProperty('tipCode');
      const sources = plan.candidate.dataSources as typeof document.dataSources;
      expect(sources['total-closure'].fields.totalClosure.metricCode).toBe('DEMO-TENDER');
      expect(sources['business-decision-closure'].fields.businessDecisionClosure.metricCode).toBe(
        'DEMO-BUSINESS',
      );
      expect(sources['contract-decision-closure'].fields.contractDecisionClosure.metricCode).toBe(
        'DEMO-CONTRACT',
      );
      expect(sources['business-decision-closure'].source).toEqual(
        document.dataSources['business-decision-closure'].source,
      );
      expect(sources['high-risk-contract']).toEqual(document.dataSources['high-risk-contract']);
      expect(document.sections[2].components[2].props.rows[0].showDefinition).toBeUndefined();
      expect(parsePage(plan.candidate).ok).toBe(true);
      expect(planMetricTips(plan.candidate, catalog).changes).toBe(0);
    });

    it('同一字段写一次，逐行开启，并跳过显式关闭和已配置旧版气泡的卡片', (): void => {
      const document = businessResult();
      document.schemaVersion = '6.129';
      const cards = document.sections[2].components;
      cards[0].props.tipCode = 'MANUAL';
      const framework = cards[1];
      const row = framework.props.rows[0];
      framework.props.rows = [
        row,
        { ...row, label: '复用', showDefinition: false },
        { ...row, label: '复用并开启' },
      ];
      const source = document.dataSources['framework-execution'];
      source.fields.other = { type: 'number', role: 'measure', queryField: '其他指标' };
      if (!source.source.query) {
        throw new Error('Missing framework-execution query');
      }
      source.source.query.body.dsl_list[0].output_metrics.push('其他指标');
      const catalog = indexMetricDirectory({
        metrics: [
          catalogItem('DEMO-FRAMEWORK', '框架执行率'),
          catalogItem('DEMO-OTHER', '其他指标'),
        ],
      });
      const plan = planMetricTips(document, catalog);
      expect(plan.changes).toBe(2);
      expect(plan.cards).toContainEqual(
        expect.objectContaining({ componentId: cards[0].id, status: 'existing', code: 'MANUAL' }),
      );
      const result = (plan.candidate.sections as typeof document.sections)[2].components[1];
      expect(
        result.props.rows.map((item: { showDefinition?: boolean }): boolean | undefined => item.showDefinition),
      ).toEqual([true, false, true]);
      const fields = (plan.candidate.dataSources as typeof document.dataSources)[
        'framework-execution'
      ].fields;
      expect(fields.frameworkExecution.metricCode).toBe('DEMO-FRAMEWORK');
      expect(fields.other.metricCode).toBeUndefined();
      expect(parsePage(plan.candidate).ok).toBe(true);
    });

    it('歧义或手工编码冲突留待确认，确定的匹配可写回分组声明', (): void => {
      const document = businessResult();
      document.schemaVersion = '6.129';
      const source = document.dataSources['framework-execution'];
      const { role: _role, ...measure } = source.fields.frameworkExecution;
      source.fields = { measures: { frameworkExecution: measure } };
      const direct = catalogItem('DEMO-FRAMEWORK', '框架执行率');
      const ambiguous = indexMetricDirectory({
        metrics: [direct, catalogItem('DEMO-REGIONAL', '框架执行率', { 区域: ['地区部'] })],
      });
      const uncertain = planMetricTips(document, ambiguous);
      expect(uncertain.changes).toBe(0);
      expect(JSON.stringify(uncertain.cards)).toContain('ambiguous-catalog');
      const catalog = indexMetricDirectory({ metrics: [direct] });
      const matched = planMetricTips(document, catalog);
      expect(matched.changes).toBe(1);
      expect(matched.candidate.dataSources).toHaveProperty(
        ['framework-execution', 'fields', 'measures', 'frameworkExecution', 'metricCode'],
        direct.code,
      );
      expect(parsePage(matched.candidate).ok).toBe(true);
      measure.metricCode = 'MANUAL';
      const conflict = planMetricTips(document, catalog);
      expect(conflict.changes).toBe(0);
      expect(JSON.stringify(conflict.cards)).toContain('metric-code-conflict');
      expect(conflict.candidate).toEqual(document);
    });
  });
});
