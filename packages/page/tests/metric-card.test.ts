import { describe, expect, it } from 'vitest';
import { validate } from '@metriccanvas/page';

describe('指标卡页面', () => {
  it('拒绝指标卡行引用数据槽契约外的字段', () => {
    const document = {
      schemaVersion: '6.5',
      id: 'sales-summary',
      dataSources: {
        sales: {
          fields: {
            gmv: {
              queryField: 'gmv',
              type: 'number',
              role: 'measure'
            }
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['gmv']
                  }
                ]
              }
            }
          }
        }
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
                rows: [{ label: '订单数', valueField: 'order-count' }]
              }
            }
          ]
        }
      ]
    };

    expect(validate(document)).toContainEqual({
      type: 'SCHEMA_ERROR',
      path: '/sections/0/components/0/props/rows/0/valueField',
      message: '字段 order-count 不在数据槽 main 的数据源 sales 中'
    });
  });

  it('值级链接必须绑定至少一个 navigate 或 openDetail 动作', () => {
    const document: any = {
      schemaVersion: '6.5',
      id: 'metric-row-link-contract',
      dataSources: {
        summary: {
          fields: {
            count: { type: 'number', role: 'measure', label: '机会点数' }
          },
          source: { type: 'inline', rows: [{ count: 12 }] }
        }
      },
      sections: [{
        id: 'overview',
        components: [{
          id: 'opportunity',
          type: 'metricCard',
          layout: { span: 12 },
          data: { main: 'summary' },
          props: { rows: [{ label: '机会点数', valueField: 'count', link: true }] }
        }]
      }]
    };

    expect(validate(document)).toContainEqual({
      type: 'SCHEMA_ERROR',
      path: '/sections/0/components/0/props/rows/0/link',
      message: '指标值链接必须至少声明一个 navigate 或 openDetail 动作'
    });

    document.sections[0].components[0].props.actions = [
      { on: 'click', navigate: { href: '/pages/ioc-opportunity-analysis' } }
    ];
    expect(validate(document)).toEqual([]);
  });

  it('支持 6.144 指标行 filterTable 与 selectTab 联动并校验目标列、枚举与版本', () => {
    const makeDoc = (schemaVersion: string, action: Record<string, unknown>, extraRow: Record<string, unknown> = {}) => ({
      schemaVersion,
      id: 'metric-filter-table',
      dataSources: {
        summary: {
          fields: { rate: { type: 'number', role: 'measure', label: '占比' } },
          source: { type: 'inline', rows: [{ rate: 0.8 }] }
        },
        detail: {
          fields: {
            bizType: { type: 'string', role: 'dimension', label: '类型' },
            count: { type: 'number', role: 'measure', label: '次数' }
          },
          source: { type: 'inline', rows: [{ bizType: '商务', count: 5 }] }
        }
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
                rows: [{ label: '商务占比', valueField: 'rate', action, ...extraRow }]
              }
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
                                { value: '合同', label: '合同' }
                              ],
                              filterable: { mode: 'select' }
                            },
                            { field: 'count', title: '次数' }
                          ]
                        }
                      }
                    ]
                  }
                ]
              }
            }
          ]
        }
      ]
    });

    expect(
      validate(
        makeDoc('6.144', {
          on: 'click',
          filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] }
        })
      )
    ).toEqual([]);

    expect(
      validate(
        makeDoc('6.144', {
          on: 'click',
          selectTab: { componentId: 'detail-tabs', tabId: 'decision' },
          filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] }
        })
      )
    ).toEqual([]);

    expect(
      validate(
        makeDoc('6.143', {
          on: 'click',
          filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] }
        })
      ).some((err) => err.message.includes('6.144'))
    ).toBe(true);

    expect(
      validate(
        makeDoc('6.144', {
          on: 'click',
          filterTable: { componentId: 'missing-table', field: 'bizType', values: ['商务'] }
        })
      )
    ).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/rows/0/action/filterTable/componentId' })
    );

    expect(
      validate(
        makeDoc('6.144', {
          on: 'click',
          filterTable: { componentId: 'decision-table', field: 'count', values: [5] }
        })
      )
    ).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/rows/0/action/filterTable/field' })
    );

    expect(
      validate(
        makeDoc('6.144', {
          on: 'click',
          filterTable: { componentId: 'decision-table', field: 'bizType', values: ['未知'] }
        })
      )
    ).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/rows/0/action/filterTable/values' })
    );

    expect(
      validate(
        makeDoc(
          '6.144',
          { on: 'click', filterTable: { componentId: 'decision-table', field: 'bizType', values: ['商务'] } },
          { link: true }
        )
      )
    ).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/rows/0/link' })
    );
  });
});
