import { readFileSync } from 'node:fs';
import type { RawComponentPage, RawPageFixture } from './fixtures/raw-page';
import { describe, expect, it, test } from 'vitest';
import {
  componentCatalogEntry,
  lintPageTables,
  parsePage as parseInternalPage,
  requiredMinorVersion,
  validate as validateInternalPage,
  versionPolicy as internalVersionPolicy,
  componentCatalog,
} from '../src/internal';
import { validate as __m_validate_2 } from '@metriccanvas/page';
import {
  parsePage as __m_parsePage_2,
  validate as __m_validate_3,
  parsePage as __m_parsePage_3,
  validate as __m_validate_4,
  validate as __m_validate_6,
} from '../src/validate';
import { versionPolicy as __m_versionPolicy_2 } from '../src/version';
import { validate as __m_validate_5 } from '../src/index';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import { type Page } from '../src/page';
import { requiredFixture } from './fixtures/required-fixture';

describe('composite-card', (): void => {
  /**
   * 5.2 批次的协议判定:组合卡(容器)、分类明细(叶子)与同批的字段级增量。
   * 每一项一条正向、一条反向;组合卡的结构不变量逐条钉住报错文案,因为
   * 「白名单外的子组件」在 ajv 侧只会摊成一堆判别联合分支错误。
   */
  interface CardChildDoc {
    id: string;
    type: string;
    layout: { span: number; layer?: string };
    data?: { main: string };
    props: Record<string, unknown> & {
      rows?: Array<{ label: string; valueField: unknown }>;
      categoryLabel?: unknown;
      categoryField?: string;
      swatches?: boolean;
      columns?: Array<{ label?: string; field: unknown }>;
    };
  }
  interface CardPageDoc {
    schemaVersion: string;
    id: string;
    dataSources: Record<string, unknown>;
    sections: Array<{
      id: string;
      components: Array<{
        id: string;
        type: string;
        layout: { span: number };
        data?: { main: string };
        props: Record<string, unknown> & { components: CardChildDoc[] };
      }>;
    }>;
  }

  function cardPage(): CardPageDoc {
    return structuredClone({
      schemaVersion: '6.5',
      id: 'composite-probe',
      dataSources: {
        tiers: {
          fields: {
            tier: { type: 'string', role: 'dimension', label: '分层' },
            count: { type: 'number', role: 'measure', label: '机会点数' },
            amount: { type: 'money', role: 'measure', currency: 'CNY', label: '预签金额' },
          },
          source: {
            type: 'inline',
            rows: [
              { tier: '卓越', count: 12, amount: 3200000 },
              { tier: '战略', count: 8, amount: 1800000 },
            ],
          },
        },
      },
      sections: [
        {
          id: 'top',
          components: [
            {
              id: 'opportunity-card',
              type: 'compositeCard',
              layout: { span: 4 },
              props: {
                title: '机会点概况',
                dividers: true,
                components: [
                  {
                    id: 'opportunity-total',
                    type: 'metricCard',
                    layout: { span: 12 },
                    data: { main: 'tiers' },
                    props: { rows: [{ label: '机会点数', valueField: 'count' }] },
                  },
                  {
                    id: 'opportunity-pie',
                    type: 'pieChart',
                    layout: { span: 6 },
                    data: { main: 'tiers' },
                    props: { categoryField: 'tier', valueField: 'count', ring: '60%' },
                  },
                  {
                    id: 'opportunity-breakdown',
                    type: 'categoryBreakdown',
                    layout: { span: 6 },
                    data: { main: 'tiers' },
                    props: {
                      categoryLabel: '分层',
                      categoryField: 'tier',
                      swatches: true,
                      columns: [
                        { label: '机会点数', field: 'count' },
                        {
                          label: '预签金额',
                          field: { data: 'main', field: 'amount', format: 'cny-adaptive' },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
  }

  type Card = CardPageDoc['sections'][number]['components'][number];
  const card = (page: CardPageDoc): Card => page.sections[0].components[0];
  const children = (page: CardPageDoc): Card['props']['components'] => card(page).props.components;

  function messagesAt(page: unknown, path: string): string[] {
    return validateInternalPage(page)
      .filter((error): boolean => error.path === path)
      .map((error): string => error.message);
  }

  describe('组合卡', (): void => {
    it('接受一张装了指标卡、饼图与分类明细的卡，并进入组件目录', (): void => {
      const parsed = parseInternalPage(cardPage());
      expect(parsed.errors).toEqual([]);
      expect(parsed.ok).toBe(true);

      const entry = componentCatalogEntry('compositeCard');
      expect(entry.label).toBe('组合卡');
      expect(entry.requiredProps).toContain('components[].type');
      expect(componentCatalogEntry('categoryBreakdown').requiredProps).toEqual([
        'categoryField',
        'columns[].label',
        'columns[].field',
      ]);
    });

    it('只接受受控的标题图标，不接受任意资源路径', (): void => {
      const page = cardPage();
      page.schemaVersion = '6.5';
      card(page).props.titleIcon = 'opportunity';
      expect(parseInternalPage(page).errors).toEqual([]);

      card(page).props.titleIcon = '/assets/custom.svg';
      expect(
        parseInternalPage(page).errors.some((error): boolean =>
          error.path.endsWith('/props/titleIcon'),
        ),
      ).toBe(true);
    });

    it('子组件白名单外的类型被拒绝，并说出白名单', (): void => {
      const page = cardPage();
      children(page)[0] = {
        id: 'inner-table',
        type: 'table',
        layout: { span: 12 },
        data: { main: 'tiers' },
        props: { columns: [{ field: 'tier' }] },
      };
      expect(messagesAt(page, '/sections/0/components/0/props/components/0')).toEqual([
        '组合卡子组件不在白名单内:table；当前只准入 aiSummary / filterGroup / barChart / lineChart / mapChart / metricCard / pieChart / gauge / keyValuePanel / categoryBreakdown',
      ]);
    });

    it('卡内不得再嵌套组合卡或 Tab 容器', (): void => {
      for (const type of ['compositeCard', 'tabContainer']) {
        const page = cardPage();
        children(page)[0] = { id: 'inner-container', type, layout: { span: 12 }, props: {} };
        expect(messagesAt(page, '/sections/0/components/0/props/components/0')).toEqual([
          `组合卡内不得再嵌套容器组件:${type}；组合卡内只接受其白名单中的普通子组件`,
        ]);
      }
    });

    it('至少要有一个子组件', (): void => {
      const page = cardPage();
      card(page).props.components = [];
      expect(messagesAt(page, '/sections/0/components/0/props/components')).toEqual([
        '组合卡至少要有一个子组件',
      ]);
    });

    it('纯容器不得声明 data 或 actions', (): void => {
      const page = cardPage();
      card(page).data = { main: 'tiers' };
      card(page).props.actions = [{ writeFilter: 'x', field: 'tier' }];
      expect(messagesAt(page, '/sections/0/components/0/data')).toEqual([
        '组合卡是纯容器，自己不承载数据，不得声明 data；数据由子组件各自声明',
      ]);
      expect(messagesAt(page, '/sections/0/components/0/props/actions')).toEqual([
        '组合卡是纯容器，不承载交互，不得声明 actions；卡里哪个数字可点由那个数字所属的子组件自己声明',
      ]);
    });

    it('卡内禁止叠放层：layer 是分区内的层次，卡内没有分区可铺满', (): void => {
      const page = cardPage();
      children(page)[0].layout.layer = 'backdrop';
      expect(messagesAt(page, '/sections/0/components/0/props/components/0/layout/layer')).toEqual([
        'layout.layer 只能声明在内容分区的顶层组件上',
      ]);
    });

    it('子组件 id 与顶层组件一起判重', (): void => {
      const page = cardPage();
      children(page)[1].id = 'opportunity-total';
      expect(messagesAt(page, '/sections/0/components/0/props/components/1/id')).toEqual([
        'component id 重复:opportunity-total',
      ]);
    });

    it('卡内子组件的数据槽与字段绑定照常判定', (): void => {
      const page = cardPage();
      requiredFixture(children(page)[0].props.rows, 'rows')[0].valueField = 'tier';
      expect(
        messagesAt(page, '/sections/0/components/0/props/components/0/props/rows/0/valueField'),
      ).toEqual(['字段 tier 的 role 为 dimension，此处要求 measure']);
    });
  });

  describe('分类明细', (): void => {
    it('类别列必须是 dimension，度量列必须是 measure', (): void => {
      const page = cardPage();
      const breakdown = children(page)[2];
      breakdown.props.categoryField = 'count';
      requiredFixture(breakdown.props.columns, 'columns')[0].field = 'tier';
      const base = '/sections/0/components/0/props/components/2/props';
      expect(messagesAt(page, `${base}/categoryField`)).toEqual([
        '字段 count 的 role 为 measure，此处要求 dimension',
      ]);
      expect(messagesAt(page, `${base}/columns/0/field`)).toEqual([
        '字段 tier 的 role 为 dimension，此处要求 measure',
      ]);
    });

    it('同色同序：开了色点就必须与同页某个饼图绑同一个类别字段', (): void => {
      const page = cardPage();
      // 饼图改绑另一批类别取值，色点便没有可同色的扇区。
      page.dataSources.other = structuredClone(page.dataSources.tiers);
      children(page)[1].data = { main: 'other' };
      expect(
        messagesAt(page, '/sections/0/components/0/props/components/2/props/swatches'),
      ).toEqual([
        '色点按类别取值取色，要求同页有饼图绑定同一个类别字段:tiers.tier 没有配对的饼图；不需要与扇区同色时去掉 swatches',
      ]);
    });

    it('不开色点时不要求配对饼图', (): void => {
      const page = cardPage();
      children(page).splice(1, 1);
      children(page)[1].props.swatches = false;
      expect(validateInternalPage(page)).toEqual([]);
    });

    it('类别列列头三种表达各自成立：不写、文本、false', (): void => {
      const withoutLabel = cardPage();
      delete children(withoutLabel)[2].props.categoryLabel;
      expect(validateInternalPage(withoutLabel)).toEqual([]);

      // 文本档由 cardPage 本身承载（categoryLabel: '分层'）。
      expect(validateInternalPage(cardPage())).toEqual([]);

      const withoutHeader = cardPage();
      children(withoutHeader)[2].props.categoryLabel = false;
      expect(validateInternalPage(withoutHeader)).toEqual([]);
    });

    it('列头不接受字符串哨兵：空串与 true 都不是「不要列头」的写法', (): void => {
      const base = '/sections/0/components/0/props/components/2/props/categoryLabel';
      for (const value of ['', true]) {
        const page = cardPage();
        children(page)[2].props.categoryLabel = value;
        expect(validateInternalPage(page)).toContainEqual(expect.objectContaining({ path: base }));
      }
    });

    /*
     * 「这一列不要列头」是既有能力的表达面扩展,不单独登记为能力:它只能出现在
     * 分类明细上,而分类明细本身就是 5.2 能力,任何用到它的文档所需的最低次版本
     * 已经是 2。单独登记一条永远不会独立生效的能力只会让能力表变长。
     */
    it('列头表达面不是新能力：用了 false 的文档所需最低次版本仍是分类明细那一档', (): void => {
      const page = cardPage();
      children(page)[2].props.categoryLabel = false;
      expect(requiredMinorVersion(page)).toBe(
        internalVersionPolicy.capabilities['category-breakdown-component'],
      );
    });

    it('同色同序按「同数据源同字段」判定，换一个同名字段的数据源不算配对', (): void => {
      const page = cardPage();
      page.dataSources.other = structuredClone(page.dataSources.tiers);
      children(page)[2].data = { main: 'other' };
      expect(
        messagesAt(page, '/sections/0/components/0/props/components/2/props/swatches'),
      ).toEqual([
        '色点按类别取值取色，要求同页有饼图绑定同一个类别字段:other.tier 没有配对的饼图；不需要与扇区同色时去掉 swatches',
      ]);
    });
  });

  describe('地图图例与 tooltip 扩展字段', (): void => {
    interface MapPageDoc {
      schemaVersion: string;
      id: string;
      dataSources: Record<string, unknown>;
      sections: Array<{
        id: string;
        components: Array<{
          id: string;
          type: string;
          layout: { span: number };
          data: { main: string };
          props: {
            nameField: string;
            valueField: string;
            map: string;
            legend: { title: string; bands: Array<{ label: string; from: number }> };
            tooltipFields: Array<{ label: string; field: string }>;
            variant?: string;
            pinnedSummary?: {
              matchField: string;
              matchValue: unknown;
              titleField: string;
              fields: Array<{ label: string; field: string }>;
            };
          };
        }>;
      }>;
    }
    function mapPage(): MapPageDoc {
      return structuredClone({
        schemaVersion: '6.5',
        id: 'map-probe',
        dataSources: {
          regions: {
            fields: {
              name: { type: 'string', role: 'dimension', label: '地区部' },
              rate: { type: 'number', role: 'measure', label: '管道支持率' },
              count: { type: 'number', role: 'measure', label: '机会点数' },
            },
            source: { type: 'inline', rows: [{ name: '中国', rate: 72.4, count: 18 }] },
          },
        },
        sections: [
          {
            id: 'board',
            components: [
              {
                id: 'map',
                type: 'mapChart',
                layout: { span: 12 },
                data: { main: 'regions' },
                props: {
                  nameField: 'name',
                  valueField: 'rate',
                  map: 'china',
                  legend: {
                    title: '管道支持率',
                    bands: [
                      { label: '0', from: 0 },
                      { label: '1%~50%', from: 1 },
                      { label: '51%~80%', from: 51 },
                      { label: '80%以上', from: 81 },
                    ],
                  },
                  tooltipFields: [{ label: '机会点数', field: 'count' }],
                },
              },
            ],
          },
        ],
      });
    }

    it('接受「标题 + 四档」图例与 tooltip 扩展字段', (): void => {
      expect(validateInternalPage(mapPage())).toEqual([]);
    });

    it('档位下界必须严格递增', (): void => {
      const page = mapPage();
      page.sections[0].components[0].props.legend.bands[2].from = 1;
      expect(messagesAt(page, '/sections/0/components/0/props/legend/bands/2/from')).toEqual([
        '图例档位下界必须严格递增:第 3 档 1 不大于第 2 档 1',
      ]);
    });

    it('tooltip 扩展字段必须引用本组件数据槽里的字段', (): void => {
      const page = mapPage();
      page.sections[0].components[0].props.tooltipFields[0].field = 'missing';
      expect(messagesAt(page, '/sections/0/components/0/props/tooltipFields/0/field')).toEqual([
        '字段 missing 不在数据槽 main 的数据源 regions 中',
      ]);
    });

    it('地域摘要按稳定维度值匹配，且所有绑定都经过字段契约校验', (): void => {
      const page = mapPage();
      page.schemaVersion = '6.5';
      page.sections[0].components[0].props.variant = 'regionalOverview';
      page.sections[0].components[0].props.pinnedSummary = {
        matchField: 'name',
        matchValue: '中国',
        titleField: 'name',
        fields: [{ label: '管道支持率', field: 'rate' }],
      };
      expect(validateInternalPage(page)).toEqual([]);

      page.sections[0].components[0].props.pinnedSummary.fields[0].field = 'missing';
      expect(
        messagesAt(page, '/sections/0/components/0/props/pinnedSummary/fields/0/field'),
      ).toEqual(['字段 missing 不在数据槽 main 的数据源 regions 中']);
    });

    it('地域摘要只属于 regionalOverview，匹配值类型与字段标签必须有效', (): void => {
      const page = mapPage();
      page.schemaVersion = '6.5';
      page.sections[0].components[0].props.pinnedSummary = {
        matchField: 'name',
        matchValue: '中国',
        titleField: 'name',
        fields: [
          { label: '管道支持率', field: 'rate' },
          { label: '管道支持率', field: 'amount' },
        ],
      };
      expect(messagesAt(page, '/sections/0/components/0/props/pinnedSummary')).toEqual([
        'pinnedSummary 只能用于 variant: regionalOverview 的地图',
      ]);
      expect(
        messagesAt(page, '/sections/0/components/0/props/pinnedSummary/fields/1/label'),
      ).toEqual(['地域摘要字段标签重复:管道支持率']);

      page.sections[0].components[0].props.variant = 'regionalOverview';
      page.sections[0].components[0].props.pinnedSummary.matchValue = 42;
      expect(messagesAt(page, '/sections/0/components/0/props/pinnedSummary/matchValue')).toEqual([
        '匹配值不符合字段 name 的类型 string',
      ]);
    });
  });

  describe('同批的字段级增量', (): void => {
    function panelPage(columns: unknown): RawPageFixture {
      return structuredClone({
        schemaVersion: '6.5',
        id: 'panel-probe',
        dataSources: {
          detail: {
            fields: { owner: { type: 'string', role: 'dimension', label: '责任人' } },
            source: { type: 'inline', rows: [{ owner: '张三' }] },
          },
        },
        sections: [
          {
            id: 'body',
            components: [
              {
                id: 'basics',
                type: 'keyValuePanel',
                layout: { span: 3 },
                data: { main: 'detail' },
                props: { columns, items: [{ label: '责任人', field: 'owner' }] },
              },
            ],
          },
        ],
      });
    }

    it('keyValuePanel 的列数闭集接受 1，仍拒绝闭集外的取值', (): void => {
      expect(validateInternalPage(panelPage(1))).toEqual([]);
      expect(validateInternalPage(panelPage(5))).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/props/columns' }),
      );
    });

    function ratioPage(scale: unknown): RawPageFixture {
      const page = {
        schemaVersion: '6.5',
        id: 'ratio-probe',
        dataSources: {
          pipeline: {
            fields: {
              won: { type: 'number', role: 'measure', label: '赢单' },
              total: { type: 'number', role: 'measure', label: '总数' },
              rate: { type: 'number', role: 'measure', label: '赢单率' },
            },
            compute: [
              {
                op: 'ratio',
                numerator: 'won',
                denominator: 'total',
                output: 'rate',
                onZeroDenominator: 'null',
                ...(scale !== undefined ? { scale } : {}),
              },
            ],
            source: { type: 'inline', rows: [{ won: 3, total: 12 }] },
          },
        },
        sections: [
          {
            id: 'body',
            components: [
              {
                id: 'rate-card',
                type: 'metricCard',
                layout: { span: 3 },
                data: { main: 'pipeline' },
                props: { rows: [{ label: '赢单率', valueField: 'rate' }] },
              },
            ],
          },
        ],
      };
      return structuredClone(page);
    }

    it('ratio 的 scale 是只有 100 的闭集，开放数值等于在算子里引入乘法表达式', (): void => {
      expect(validateInternalPage(ratioPage(undefined))).toEqual([]);
      expect(validateInternalPage(ratioPage(100))).toEqual([]);
      expect(validateInternalPage(ratioPage(1000))).toContainEqual(
        expect.objectContaining({ path: '/dataSources/pipeline/compute/0/scale' }),
      );
    });
  });
});

describe('component-title', (): void => {
  interface TitleDocument {
    schemaVersion: string;
    id: string;
    dataSources: Record<string, never>;
    sections: Array<{
      id: string;
      components: Array<{
        id: string;
        type: string;
        layout: { span: number };
        props: Record<string, string>;
      }>;
    }>;
  }

  function textDocument(): TitleDocument {
    return {
      schemaVersion: '6.5',
      id: 'text-title',
      dataSources: {},
      sections: [
        {
          id: 'content',
          components: [
            {
              id: 'text',
              type: 'text',
              layout: { span: 12 },
              props: { title: '说明', body: '正文' },
            },
          ],
        },
      ],
    };
  }

  function reportHeaderDocument(): TitleDocument {
    return {
      schemaVersion: '6.5',
      id: 'report-header-title',
      dataSources: {},
      sections: [
        {
          id: 'content',
          components: [
            {
              id: 'report-header',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title: '经营简报', subtitle: '正文' },
            },
          ],
        },
      ],
    };
  }

  describe('组件标题 Props 规范', (): void => {
    it('text 使用 props.title 并拒绝旧 heading', (): void => {
      expect(validateInternalPage(textDocument())).toEqual([]);
      const legacy = textDocument();
      legacy.sections[0].components[0].props = { heading: '说明', body: '正文' };
      expect(validateInternalPage(legacy)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: '/sections/0/components/0/props/heading' }),
        ]),
      );
    });

    it('text 只在显式声明时把 body 解释为受控语义 HTML', (): void => {
      const semantic = textDocument();
      semantic.sections[0].components[0].props = {
        title: '摘要',
        body: '<span class="detail-value tone-positive">增长</span>',
        bodyFormat: 'semanticHtml',
        variant: 'reportInline',
      };
      expect(validateInternalPage(semantic)).toEqual([]);

      const unsupported = textDocument();
      unsupported.sections[0].components[0].props.bodyFormat = 'html';
      expect(validateInternalPage(unsupported)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: '/sections/0/components/0/props/bodyFormat' }),
        ]),
      );
    });

    it('reportHeader 只在显式声明时把 subtitle 解释为受控语义 HTML', (): void => {
      const semantic = reportHeaderDocument();
      semantic.sections[0].components[0].props = {
        title: '经营简报',
        subtitle: '<p><strong>销售</strong>保持增长</p>',
        subtitleFormat: 'semanticHtml',
      };
      expect(validateInternalPage(semantic)).toEqual([]);

      const unsupported = reportHeaderDocument();
      unsupported.sections[0].components[0].props.subtitleFormat = 'html';
      expect(validateInternalPage(unsupported)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: '/sections/0/components/0/props/subtitleFormat' }),
        ]),
      );
    });

    it('组件能力目录为每种组件声明标题能力', (): void => {
      expect(componentCatalog.every((entry): boolean => entry.title !== undefined)).toBe(true);
      expect(componentCatalog.find((entry): boolean => entry.type === 'reportHeader')?.title).toBe(
        'required',
      );
      expect(componentCatalog.find((entry): boolean => entry.type === 'aiSummary')?.title).toBe(
        'optional',
      );
    });

    it('摘要默认选择 text，只在需求明确声明运行时 SSE 时选择 aiSummary', (): void => {
      const text = componentCatalog.find((entry): boolean => entry.type === 'text');
      const aiSummary = componentCatalog.find((entry): boolean => entry.type === 'aiSummary');

      expect(text?.chooseWhen.join('\n')).toContain('摘要默认');
      expect(aiSummary?.chooseWhen.join('\n')).toContain('明确声明运行时 SSE');
    });
  });
});

describe('metric-card', (): void => {
  const validate = __m_validate_2;
  describe('指标卡页面', (): void => {
    it('拒绝指标卡行引用数据槽契约外的字段', (): void => {
      const document = {
        schemaVersion: '6.5',
        id: 'sales-summary',
        dataSources: {
          sales: {
            fields: {
              gmv: {
                queryField: 'gmv',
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
                      output_dims: [],
                      output_metrics: ['gmv'],
                    },
                  ],
                },
              },
            },
          },
        },
        sections: [
          {
            id: 'overview',
            components: [
              {
                id: 'w-sales',
                type: 'metricCard',
                layout: { span: 3 },
                data: { main: 'sales' },
                props: {
                  rows: [{ label: '订单数', valueField: 'order-count' }],
                },
              },
            ],
          },
        ],
      };

      expect(validate(document)).toContainEqual({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/0/props/rows/0/valueField',
        message: '字段 order-count 不在数据槽 main 的数据源 sales 中',
      });
    });

    it('值级链接必须绑定至少一个 navigate 或 openDetail 动作', (): void => {
      const document: {
        schemaVersion: string;
        id: string;
        dataSources: Record<string, unknown>;
        sections: Array<{
          id: string;
          components: Array<{
            id: string;
            type: string;
            layout: { span: number };
            data: { main: string };
            props: {
              rows: Array<{ label: string; valueField: string; link?: boolean }>;
              actions?: Array<Record<string, unknown>>;
            };
          }>;
        }>;
      } = {
        schemaVersion: '6.5',
        id: 'metric-row-link-contract',
        dataSources: {
          summary: {
            fields: {
              count: { type: 'number', role: 'measure', label: '机会点数' },
            },
            source: { type: 'inline', rows: [{ count: 12 }] },
          },
        },
        sections: [
          {
            id: 'overview',
            components: [
              {
                id: 'opportunity',
                type: 'metricCard',
                layout: { span: 12 },
                data: { main: 'summary' },
                props: { rows: [{ label: '机会点数', valueField: 'count', link: true }] },
              },
            ],
          },
        ],
      };

      expect(validate(document)).toContainEqual({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/0/props/rows/0/link',
        message: '指标值链接必须至少声明一个 navigate 或 openDetail 动作',
      });

      document.sections[0].components[0].props.actions = [
        { on: 'click', navigate: { href: '/pages/ioc-opportunity-analysis' } },
      ];
      expect(validate(document)).toEqual([]);
    });

    it('支持 6.144 指标行 filterTable 与 selectTab 联动并校验目标列、枚举与版本', (): void => {
      const makeDoc = (
        schemaVersion: string,
        action: Record<string, unknown>,
        extraRow: Record<string, unknown> = {},
      ): RawPageFixture => ({
        schemaVersion,
        id: 'metric-filter-table',
        dataSources: {
          summary: {
            fields: { rate: { type: 'number', role: 'measure', label: '占比' } },
            source: { type: 'inline', rows: [{ rate: 0.8 }] },
          },
          detail: {
            fields: {
              bizType: { type: 'string', role: 'dimension', label: '类型' },
              count: { type: 'number', role: 'measure', label: '次数' },
            },
            source: { type: 'inline', rows: [{ bizType: '商务', count: 5 }] },
          },
        },
        sections: [
          {
            id: 'overview',
            components: [
              {
                id: 'kpi',
                type: 'metricCard',
                layout: { span: 6 },
                data: { main: 'summary' },
                props: {
                  rows: [{ label: '商务占比', valueField: 'rate', action, ...extraRow }],
                },
              },
              {
                id: 'detail-tabs',
                type: 'tabContainer',
                layout: { span: 12 },
                props: {
                  tabs: [
                    {
                      id: 'decision',
                      label: '决策明细',
                      components: [
                        {
                          id: 'decision-table',
                          type: 'table',
                          layout: { span: 12 },
                          data: { main: 'detail' },
                          props: {
                            columns: [
                              {
                                field: 'bizType',
                                title: '类型',
                                enumValues: [
                                  { value: '商务', label: '商务' },
                                  { value: '合同', label: '合同' },
                                ],
                                filterable: { mode: 'select' },
                              },
                              { field: 'count', title: '次数' },
                            ],
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      expect(
        validate(
          makeDoc('6.144', {
            on: 'click',
            filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] },
          }),
        ),
      ).toEqual([]);

      expect(
        validate(
          makeDoc('6.144', {
            on: 'click',
            selectTab: { componentId: 'detail-tabs', tabId: 'decision' },
            filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] },
          }),
        ),
      ).toEqual([]);

      expect(
        validate(
          makeDoc('6.143', {
            on: 'click',
            filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] },
          }),
        ).some((err): boolean => err.message.includes('6.144')),
      ).toBe(true);

      expect(
        validate(
          makeDoc('6.144', {
            on: 'click',
            filterTable: { componentId: 'missing-table', field: 'bizType', values: ['商务'] },
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/action/filterTable/componentId',
        }),
      );

      expect(
        validate(
          makeDoc('6.144', {
            on: 'click',
            filterTable: { componentId: 'decision-table', field: 'count', values: [5] },
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/action/filterTable/field',
        }),
      );

      expect(
        validate(
          makeDoc('6.144', {
            on: 'click',
            filterTable: { componentId: 'decision-table', field: 'bizType', values: ['未知'] },
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/action/filterTable/values',
        }),
      );

      expect(
        validate(
          makeDoc(
            '6.144',
            {
              on: 'click',
              filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] },
            },
            { link: true },
          ),
        ),
      ).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/props/rows/0/link' }),
      );
    });

    it('支持 6.154 指标卡及指标行静态 definition 说明并校验互斥、空白与版本下限', (): void => {
      const makeDoc = (schemaVersion: string, props: Record<string, unknown>): RawPageFixture => ({
        schemaVersion,
        id: 'metric-static-definition',
        layout: 'dashboard',
        dataSources: {
          summary: {
            fields: {
              rate: { type: 'number', role: 'measure', metricCode: 'M_RATE' },
              pending: { type: 'number', role: 'measure' },
            },
            source: { type: 'inline', rows: [{ rate: 0.95, pending: 12 }] },
          },
        },
        sections: [
          {
            id: 'overview',
            components: [
              {
                id: 'kpi',
                type: 'metricCard',
                layout: { span: 4 },
                data: { main: 'summary' },
                props,
              },
            ],
          },
        ],
      });

      expect(
        validate(
          makeDoc('6.154', {
            variant: 'primaryDetail',
            rows: [
              { label: '总闭环率', valueField: 'rate', definition: '已完成闭环 / 应闭环总数' },
            ],
            secondaryRows: [
              { label: '待闭环数', valueField: 'pending', definition: '尚未闭环的事项数' },
            ],
          }),
        ),
      ).toEqual([]);

      expect(
        validate(
          makeDoc('6.154', {
            title: '核心指标',
            definition: '场景口径说明\n不含作废单据',
            rows: [{ label: '总闭环率', valueField: 'rate' }],
          }),
        ),
      ).toEqual([]);

      expect(
        validate(
          makeDoc('6.153', {
            rows: [{ label: '总闭环率', valueField: 'rate', definition: '静态说明' }],
          }),
        ).some((err): boolean => err.message.includes('6.154')),
      ).toBe(true);

      expect(
        validate(
          makeDoc('6.154', {
            rows: [{ label: '总闭环率', valueField: 'rate', definition: '   ' }],
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/definition',
          message: '静态指标说明不能为空白',
        }),
      );

      expect(
        validate(
          makeDoc('6.154', {
            rows: [
              {
                label: '总闭环率',
                valueField: 'rate',
                showDefinition: true,
                definition: '静态说明',
              },
            ],
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/definition',
          message: '同一指标行的 definition 与 showDefinition: true 互斥',
        }),
      );

      expect(
        validate(
          makeDoc('6.154', {
            title: '核心指标',
            tipCode: 'M_RATE',
            definition: '静态说明',
            rows: [{ label: '总闭环率', valueField: 'rate' }],
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/definition',
          message: '同一指标卡的 tipCode 与 definition 互斥',
        }),
      );

      expect(
        validate(
          makeDoc('6.154', {
            title: '核心指标',
            definition: '卡片说明',
            rows: [{ label: '总闭环率', valueField: 'rate', definition: '行说明' }],
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/definition',
          message: '同一指标卡的卡片级气泡与行级 definition 互斥',
        }),
      );

      expect(
        validate(
          makeDoc('6.154', {
            definition: '卡片说明',
            rows: [
              { label: '总闭环率', valueField: 'rate' },
              { label: '待闭环数', valueField: 'pending' },
            ],
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/title',
          message: '指标定义气泡需要非空主标题，或仅有一个带标签的主指标行',
        }),
      );
    });

    const buildMetricChangeCardProps = (
      changeAction: Record<string, unknown>,
      onSecondary: boolean,
    ): Record<string, unknown> => ({
      variant: onSecondary ? 'primaryDetail' : 'compactStrip',
      rows: [
        {
          label: '商务决策意见有效占比',
          valueField: 'rate',
          ...(onSecondary
            ? {}
            : {
                changes: [
                  {
                    label: '有效商务决策次数',
                    field: 'validCount',
                    tone: 'neutral',
                    action: changeAction,
                  },
                ],
              }),
        },
      ],
      ...(onSecondary
        ? {
            secondaryRows: [
              {
                label: '合同占比',
                valueField: 'rate',
                changes: [
                  {
                    label: '有效合同次数',
                    field: 'validCount',
                    tone: 'neutral',
                    action: changeAction,
                  },
                ],
              },
            ],
          }
        : {}),
    });

    const buildMetricChangeDetailTabs = (): Record<string, unknown> => ({
      id: 'detail-tabs',
      type: 'tabContainer',
      layout: { span: 12 },
      props: {
        defaultTab: 'decision',
        tabs: [
          {
            id: 'decision',
            label: '明细',
            component: {
              id: 'decision-table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'details' },
              props: {
                columns: [
                  {
                    field: 'bizType',
                    title: '类型',
                    filterable: { mode: 'select' },
                    enumValues: [
                      { value: '商务', label: '商务' },
                      { value: '合同', label: '合同' },
                    ],
                  },
                  { field: 'count', title: '次数' },
                ],
              },
            },
          },
        ],
      },
    });

    const makeMetricChangeActionDoc = (
      schemaVersion: string,
      changeAction: Record<string, unknown>,
      onSecondary = false,
    ): RawPageFixture => ({
      schemaVersion,
      id: 'metric-change-action-test',
      layout: 'dashboard',
      meta: { title: '子指标变化项点击联动' },
      dataSources: {
        kpi: {
          fields: {
            rate: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
            validCount: { type: 'number', role: 'measure' },
          },
          source: { type: 'inline', rows: [{ rate: 80, validCount: 8 }] },
        },
        details: {
          fields: {
            bizType: { type: 'string', role: 'dimension' },
            count: { type: 'number', role: 'measure' },
          },
          source: { type: 'inline', rows: [{ bizType: '商务', count: 8 }] },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'kpi-card',
              type: 'metricCard',
              layout: { span: 12 },
              data: { main: 'kpi' },
              props: buildMetricChangeCardProps(changeAction, onSecondary),
            },
            buildMetricChangeDetailTabs(),
          ],
        },
      ],
    });

    it('支持 6.146 子指标 changes[].action 联动并校验版本下限与目标引用', (): void => {
      const combined = {
        on: 'click',
        selectTab: { componentId: 'detail-tabs', tabId: 'decision' },
        filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] },
      };

      expect(validate(makeMetricChangeActionDoc('6.146', combined))).toEqual([]);
      expect(validate(makeMetricChangeActionDoc('6.146', combined, true))).toEqual([]);
      expect(requiredMinorVersion(makeMetricChangeActionDoc('6.146', combined))).toBe(146);

      expect(validate(makeMetricChangeActionDoc('6.145', combined))).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/changes/0/action',
          message: expect.stringMatching(/6\.146 引入/),
        }),
      );

      expect(
        validate(
          makeMetricChangeActionDoc('6.146', {
            on: 'click',
            filterTable: { componentId: 'missing-table', field: 'bizType', values: ['商务'] },
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/changes/0/action/filterTable/componentId',
        }),
      );

      expect(
        validate(
          makeMetricChangeActionDoc('6.146', {
            on: 'click',
            selectTab: { componentId: 'detail-tabs', tabId: 'missing-tab' },
          }),
        ),
      ).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/changes/0/action/selectTab/tabId',
        }),
      );
    });

    it('支持 6.147 指标行与子指标 scrollTo 锚点跳转，创作期检测同名歧义且运行时校验不阻断', (): void => {
      const makeDoc = (
        schemaVersion: string,
        rowAction: Record<string, unknown>,
        options: { overlapSectionId?: boolean; onChange?: boolean } = {},
      ): RawPageFixture => ({
        schemaVersion,
        id: 'metric-scroll-to-spec',
        layout: 'dashboard',
        meta: { title: '指标卡锚点跳转' },
        dataSources: {
          kpi: {
            fields: {
              total: { type: 'number', role: 'measure' },
              pending: { type: 'number', role: 'measure' },
            },
            source: { type: 'inline', rows: [{ total: 10, pending: 2 }] },
          },
          details: {
            fields: {
              name: { type: 'string', role: 'dimension' },
            },
            source: { type: 'inline', rows: [{ name: '项目甲' }] },
          },
        },
        sections: [
          {
            id: 'summary-section',
            components: [
              {
                id: 'kpi-card',
                type: 'metricCard',
                layout: { span: 12 },
                data: { main: 'kpi' },
                props: {
                  rows: [
                    options.onChange
                      ? {
                          label: '总数',
                          valueField: 'total',
                          changes: [{ label: '待处理', field: 'pending', action: rowAction }],
                        }
                      : { label: '总数', valueField: 'total', action: rowAction },
                  ],
                },
              },
            ],
          },
          {
            id: options.overlapSectionId ? 'detail-table' : 'detail-section',
            components: [
              {
                id: 'detail-table',
                type: 'table',
                layout: { span: 12 },
                data: { main: 'details' },
                props: { columns: [{ field: 'name', title: '名称' }] },
              },
            ],
          },
        ],
      });

      const scrollToComp = { on: 'click', scrollTo: 'detail-table' };
      const scrollToSec = { on: 'click', scrollTo: 'detail-section' };
      expect(validate(makeDoc('6.147', scrollToComp))).toEqual([]);
      expect(validate(makeDoc('6.147', scrollToSec))).toEqual([]);
      expect(validate(makeDoc('6.147', scrollToComp, { onChange: true }))).toEqual([]);
      expect(requiredMinorVersion(makeDoc('6.147', scrollToComp))).toBe(147);

      expect(validate(makeDoc('6.146', scrollToComp))).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/action/scrollTo',
          message: expect.stringMatching(/6\.147 引入/),
        }),
      );
      expect(validate(makeDoc('6.147', { on: 'click', scrollTo: 'missing-id' }))).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/rows/0/action/scrollTo',
          message: expect.stringMatching(/scrollTo 必须引用当前页已声明的组件 ID 或分区 ID/),
        }),
      );

      const ambiguousDoc = makeDoc('6.147', scrollToComp, { overlapSectionId: true });
      expect(validate(ambiguousDoc)).toEqual([]);
      const lint = lintPageTables(ambiguousDoc);
      expect(lint.warnings).toContainEqual(
        expect.objectContaining({
          code: 'METRIC_SCROLL_TO_AMBIGUOUS_ID',
          path: '/sections/0/components/0/props/rows/0/action/scrollTo',
        }),
      );
    });
  });
});

describe('metric-before', (): void => {
  const parsePage = __m_parsePage_2;
  const validate = __m_validate_3;

  interface EquationComponent {
    id: string;
    type: string;
    props: Record<string, unknown>;
    layout: {
      span: number;
      before?: { text: string; gap?: unknown };
      after?: unknown;
      layer?: string;
      connectPrevious?: boolean;
    };
  }
  interface EquationSection {
    id: string;
    columnTracks?: number[];
    container?: string;
    components: EquationComponent[];
  }
  const example = (): RawPageFixture<Record<string, unknown>, EquationSection> =>
    JSON.parse(readFileSync('packages/page/tests/fixtures/metric-before-legacy.json', 'utf8'));
  const cards = (page: ReturnType<typeof example>): EquationComponent[] =>
    requiredFixture(
      page.sections.find((section): boolean => section.id === 'equation'),
      'equation',
    ).components;

  describe('指标卡前置连接文字', (): void => {
    it('验收原有声明：四张卡各占三列，连接文字不再作为组件占列', (): void => {
      const page = example();
      const original = structuredClone(page);
      expect(parsePage(page).ok).toBe(true);
      expect(
        cards(page).map((card: { layout: { span: number } }): number => card.layout.span),
      ).toEqual([3, 3, 3, 3]);
      expect(
        cards(page).map(
          (card: { layout: { before?: { text: string } } }): string | undefined =>
            card.layout.before?.text,
        ),
      ).toEqual([undefined, '=', '+', '+']);
      expect(page).toEqual(original);
    });
    it.each([4, 8, 12, 16, 24, undefined])('支持受控间距 %s', (gap): void => {
      const page = example();
      requiredFixture(cards(page)[1].layout.before, 'before').gap = gap;
      expect(parsePage(page).ok).toBe(true);
    });
    it.each([-1, 0, 7, 32, '8', '8px'])('拒绝非法间距 %s', (gap): void => {
      const page = example();
      requiredFixture(cards(page)[1].layout.before, 'before').gap = gap;
      expect(parsePage(page).ok).toBe(false);
    });
    it.each([
      'report',
      'tracks',
      'nested',
      'panel',
      'backdrop',
      'connect',
      'span',
      'empty',
      'previous',
      'after',
      'version',
    ])('拒绝超出首期范围：%s', (kind): void => {
      const page = example();
      const section = requiredFixture(
        page.sections.find((s): boolean => s.id === 'equation'),
        'equation',
      );
      if (kind === 'report') {
        page.layout = 'report';
      }
      if (kind === 'tracks') {
        section.columnTracks = [1, 1, 1, 1];
      }
      if (kind === 'panel') {
        section.container = 'panel';
      }
      if (kind === 'backdrop') {
        section.components[0].layout.layer = 'backdrop';
      }
      if (kind === 'connect') {
        section.components[0].layout.connectPrevious = true;
      }
      if (kind === 'span') {
        section.components[0].layout.span = 4;
      }
      if (kind === 'empty') {
        requiredFixture(section.components[1].layout.before, 'before').text = '   ';
      }
      if (kind === 'previous') {
        section.components[0] = {
          id: 'plain',
          type: 'text',
          layout: { span: 3 },
          props: { body: '正文' },
        };
      }
      if (kind === 'after') {
        section.components[0].layout.after = { text: '+' };
      }
      if (kind === 'version') {
        page.schemaVersion = '6.33';
      }
      if (kind === 'nested') {
        section.components = [
          {
            id: 'nested',
            type: 'compositeCard',
            layout: { span: 12 },
            props: { components: section.components },
          },
        ];
      }
      expect(parsePage(page).ok).toBe(false);
      if (kind === 'version') {
        expect(validate(page).some((error): boolean => error.path.endsWith('/layout/before'))).toBe(
          true,
        );
      }
    });
    it('缺失可选参数只移除对应连接，不删除指标卡或改写原文', (): void => {
      const page = example();
      page.params = [{ id: 'connector', type: 'string', required: false }];
      (requiredFixture(cards(page)[1].layout.before, 'before') as { text: unknown }).text = {
        param: 'connector',
      };
      const parsed = parsePage(page);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      const section = requiredFixture(
        parsed.page.sections.find((s): boolean => s.id === 'equation'),
        'equation',
      );
      expect(section.components).toHaveLength(4);
      expect(section.components[1].layout).not.toHaveProperty('before');
      expect(requiredFixture(cards(page)[1].layout.before, 'before').text).toEqual({
        param: 'connector',
      });
    });
    it('首卡 before 保留声明，实际是否显示由相邻排布决定', (): void => {
      const page = example();
      cards(page)[0].layout.before = { text: '其中' };
      expect(parsePage(page).ok).toBe(true);
    });
  });
});

describe('metric-primary-detail', (): void => {
  const parsePage = __m_parsePage_3;
  const validate = __m_validate_4;
  const versionPolicy = __m_versionPolicy_2;
  interface SecondaryRowInput {
    valueField: { field: string };
    link?: boolean;
  }
  interface DetailCardInput {
    rows: unknown[];
    secondaryRows: SecondaryRowInput[];
    actions?: unknown;
    variant: string;
  }
  const example = (): RawComponentPage<DetailCardInput> =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/metric-card-primary-detail.json', 'utf8'),
    );

  describe('主指标与多行次级指标', (): void => {
    it('接受真实演示页的0/1/3/6行，校验不改变原始声明', (): void => {
      const page = example();
      const original = structuredClone(page);
      expect(parsePage(page).ok).toBe(true);
      expect(
        page.sections[0].components.map(
          (card: { props: { secondaryRows?: unknown[] } }): number =>
            card.props.secondaryRows?.length ?? 0,
        ),
      ).toEqual([0, 1, 3, 6]);
      expect(page).toEqual(original);
    });

    it('次级指标数量没有人为上限', (): void => {
      const page = example();
      const props = page.sections[0].components[1].props;
      props.secondaryRows = Array.from({ length: 20 }, (): SecondaryRowInput =>
        structuredClone(props.secondaryRows[0]),
      );
      expect(parsePage(page).ok).toBe(true);
    });

    it('拒绝把多个主指标塞进主次指标形态', (): void => {
      const page = example();
      const props = page.sections[0].components[0].props;
      props.rows.push(structuredClone(props.rows[0]));
      expect(validate(page)).toContainEqual({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/0/props/rows',
        message: 'primaryDetail 指标卡必须且只能声明一个主指标；次级指标放入 secondaryRows',
      });
    });

    it('新形态的版本下限生效', (): void => {
      const page = example();
      page.schemaVersion = '6.64';
      expect(validate(page).some((error): boolean => error.message.includes('由 6.65 引入'))).toBe(
        true,
      );
      page.schemaVersion = versionPolicy.current;
      expect(parsePage(page).ok).toBe(true);
    });

    it('次级指标复用字段契约，未知字段不会静默显示为空', (): void => {
      const page = example();
      page.sections[0].components[1].props.secondaryRows[0].valueField.field = 'unknown';
      expect(validate(page)).toContainEqual({
        type: 'SCHEMA_ERROR',
        path: '/sections/0/components/1/props/secondaryRows/0/valueField',
        message: '字段 unknown 不在数据槽 main 的数据源 metrics 中',
      });
    });

    it('指标值链接必须显式声明动作', (): void => {
      const page = example();
      const props = page.sections[1].components[1].props;
      props.secondaryRows = [props.secondaryRows[0]];
      delete props.actions;
      expect(
        validate(page).some((error): boolean => error.path.endsWith('/secondaryRows/0/link')),
      ).toBe(true);
      props.secondaryRows[0].link = false;
      expect(parsePage(page).ok).toBe(true);
    });

    it('旧形态仍然允许多个主行', (): void => {
      const page = example();
      const props = page.sections[0].components[0].props;
      props.variant = 'compactStack';
      props.rows.push(structuredClone(props.rows[0]));
      expect(parsePage(page).ok).toBe(true);
    });
  });
});

describe('secondary-metric-bindings', (): void => {
  const validate = __m_validate_5;
  test('secondary metric rows validate field existence and measure role like primary rows', (): void => {
    for (const valueField of ['missing', 'region']) {
      const document = structuredClone(inlineReport);
      Object.assign(document.dataSources.overview.fields, {
        region: { type: 'string', role: 'dimension' },
      });
      Object.assign(document.dataSources.overview.source.rows[0], { region: '北京' });
      const metric = document.sections[0].components[1];
      Object.assign(metric.props, {
        secondaryRows: [{ label: '次指标', valueField }],
        secondaryTitle: '次面板',
      });
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/props/secondaryRows/0/valueField',
        }),
      );
    }
  });

  test('secondary changes validate their measure binding', (): void => {
    const document = structuredClone(inlineReport);
    Object.assign(document.sections[0].components[1].props, {
      secondaryRows: [
        { label: '次指标', valueField: 'gmv', changes: [{ label: '变化', field: 'missing' }] },
      ],
    });
    expect(validate(document)).toContainEqual(
      expect.objectContaining({
        path: '/sections/0/components/1/props/secondaryRows/0/changes/0/field',
      }),
    );
  });
});

describe('detail-views', (): void => {
  const validate = __m_validate_6;
  const fixture = (): Page =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/detail-views.json', import.meta.url),
        'utf8',
      ),
    );
  describe('detail view contract', (): void => {
    it('accepts declared view, required row binding and complete result table', (): void =>
      expect(validate(fixture())).toEqual([]));
    it('validates column navigation bindings and rejects conflicting column actions', (): void => {
      const page = fixture();
      const component = page.sections[1].components[0];
      if (component.type !== 'table') {
        throw new Error('fixture');
      }
      const column = component.props.columns[0];
      if (column.kind === 'group') {
        throw new Error('fixture');
      }
      column.navigate = { href: '/customer', query: { id: { source: 'row', field: 'name' } } };
      expect(validate(page)).toEqual([]);
      requiredFixture(column.navigate.query, 'navigate.query').id = {
        source: 'row',
        field: 'missing',
      };
      expect(validate(page).some((error): boolean => error.message.includes('可传参'))).toBe(true);
      column.openDetail = { surface: 'modal', fields: [{ label: '客户', field: 'name' }] };
      expect(validate(page).some((error): boolean => error.message.includes('不得冲突'))).toBe(
        true,
      );
    });
    it.each(['version', 'unknown-view', 'binding', 'recursive', 'visible-filter', 'window'])(
      'rejects unsafe or incomplete view %s',
      (kind): void => {
        const page = fixture();
        const component = page.sections[1].components[0];
        if (component.type !== 'table') {
          throw new Error('fixture');
        }
        if (kind === 'version') {
          page.schemaVersion = '6.11';
        }
        if (kind === 'unknown-view') {
          requiredFixture(page.detailViews, 'detailViews')[0].id = 'other';
        }
        if (kind === 'binding') {
          component.props.actions = [
            { on: 'click', openDetail: { surface: 'drawer', view: 'trend' } },
          ];
        }
        if (kind === 'recursive') {
          requiredFixture(page.detailViews, 'detailViews')[0].components = [component];
        }
        if (kind === 'visible-filter') {
          requiredFixture(page.filters, 'filters')[1].visible = true;
        }
        const source = page.dataSources.detail;
        if (kind === 'window' && source.source.type === 'query') {
          source.source.resultScope = undefined;
        }
        expect(validate(page).length).toBeGreaterThan(0);
      },
    );
  });
});
