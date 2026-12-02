import { describe, expect, it } from 'vitest';
import { validate } from '../src/validate';

const forecastSource = (overrides: Record<string, unknown> = {}) => ({
  fields: {
    'business-type': { type: 'string', role: 'dimension' },
    'row-kind': { type: 'string', role: 'dimension', nullable: true },
    jan: { type: 'number', role: 'measure', collapsible: true, nullable: true }
  },
  compute: [
    {
      op: 'groupSubtotal',
      groupBy: 'business-type',
      measures: ['jan'],
      rowKind: { field: 'row-kind', value: 'subtotal' },
      labelSuffix: '合计'
    }
  ],
  source: { type: 'inline', rows: [{ 'business-type': '类型A', jan: 100 }] },
  ...overrides
});

const page = (tableProps: Record<string, unknown>, source = forecastSource()) => ({
  schemaVersion: '6.5',
  id: 'forecast',
  dataSources: { forecast: source },
  sections: [
    {
      id: 'body',
      components: [
        {
          id: 'grid',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'forecast' },
          props: { columns: [{ field: 'business-type' }, { field: 'jan' }], ...tableProps }
        }
      ]
    }
  ]
});

describe('表格呈现能力', () => {
  it('行类别字段 + 首列合并的表格通过校验', () => {
    expect(
      validate(page({ rowKindField: 'row-kind', mergeBy: 'business-type' }))
    ).toEqual([]);
  });

  it('行类别字段必须确由折叠算子写入：跨层契约两侧同时校验', () => {
    const errors = validate(
      page({ rowKindField: 'business-type' })
    );

    expect(errors.map((error) => error.message)).toContain(
      '行类别字段 business-type 没有任何折叠算子写入；小计与合计由计算阶段产出，表格只识别不计算'
    );
  });

  it('行类别字段不在数据源中被拒绝', () => {
    const errors = validate(page({ rowKindField: 'typo' }));
    expect(errors.map((error) => error.message)).toContain(
      '行类别字段 typo 不在数据源 forecast 中'
    );
  });

  it('mergeBy 必须是表格已声明的列字段', () => {
    const errors = validate(page({ mergeBy: 'row-kind' }));
    expect(errors.map((error) => error.message)).toContain(
      'mergeBy 必须是表格已声明的列字段:row-kind'
    );
  });
});

describe('信息面板与字段长文本', () => {
  const infoPage = (components: unknown[]) => ({
    schemaVersion: '6.5',
    id: 'detail',
    dataSources: {
      info: {
        fields: {
          owner: { type: 'string', role: 'dimension' },
          background: { type: 'string', role: 'dimension', nullable: true },
          notes: { type: 'recordList', role: 'detail', items: { fields: { a: { type: 'string', role: 'dimension' } } } }
        },
        source: { type: 'inline', rows: [{ owner: '张三', background: '项目背景…', notes: [] }] }
      }
    },
    sections: [{ id: 'body', components }]
  });

  it('两个组件都通过校验', () => {
    expect(
      validate(
        infoPage([
          {
            id: 'panel',
            type: 'keyValuePanel',
            layout: { span: 12 },
            data: { main: 'info' },
            props: { title: '项目基本信息', columns: 3, items: [{ label: 'Owner', field: 'owner' }] }
          },
          {
            id: 'background',
            type: 'fieldText',
            layout: { span: 12 },
            data: { main: 'info' },
            props: { title: '项目背景', field: 'background' }
          }
        ])
      )
    ).toEqual([]);
  });

  it('信息面板不得绑定嵌套明细字段', () => {
    const errors = validate(
      infoPage([
        {
          id: 'panel',
          type: 'keyValuePanel',
          layout: { span: 12 },
          data: { main: 'info' },
          props: { items: [{ label: '备注', field: 'notes' }] }
        }
      ])
    );

    expect(errors.map((error) => error.path)).toContain(
      '/sections/0/components/0/props/items/0/field'
    );
  });

  it('长文本引用未知字段被拒绝', () => {
    const errors = validate(
      infoPage([
        {
          id: 'background',
          type: 'fieldText',
          layout: { span: 12 },
          data: { main: 'info' },
          props: { field: 'typo' }
        }
      ])
    );

    expect(errors.map((error) => error.message)).toContain(
      '字段 typo 不在数据槽 main 的数据源 info 中'
    );
  });
});

describe('6.144 置顶汇总联动与分页合并源按成员汇总', () => {
  const querySource = (dims: string[], metrics: string[], fields: Record<string, unknown>, complete = true) => ({
    fields,
    source: {
      type: 'query',
      ...(complete ? { resultScope: 'complete' } : {}),
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: dims, output_metrics: metrics }] }
      }
    }
  });

  const makeUnionPinnedDoc = (
    schemaVersion = '6.144',
    pinnedTop: Record<string, unknown> = {
      byMember: { commercial: 'biz-summary', contract: 'contract-summary' },
      followFilters: true
    },
    columns?: unknown[]
  ) => ({
    schemaVersion,
    id: 'union-pinned-top-test',
    dataSources: {
      biz: querySource(
        ['商务审批人'],
        ['决策次数', '有效次数', '有效占比'],
        {
          approver: { type: 'string', role: 'dimension', nullable: false, queryField: '商务审批人' },
          total: { type: 'number', role: 'measure', queryField: '决策次数' },
          valid: { type: 'number', role: 'measure', queryField: '有效次数' },
          rate: { type: 'number', role: 'measure', queryField: '有效占比' }
        },
        false
      ),
      contract: querySource(
        ['合同审批人'],
        ['合同决策次数', '合同有效次数', '合同有效占比'],
        {
          approver: { type: 'string', role: 'dimension', nullable: false, queryField: '合同审批人' },
          total: { type: 'number', role: 'measure', queryField: '合同决策次数' },
          valid: { type: 'number', role: 'measure', queryField: '合同有效次数' },
          rate: { type: 'number', role: 'measure', queryField: '合同有效占比' }
        },
        false
      ),
      'biz-sum': querySource([], ['决策次数', '有效次数'], {
        total: { type: 'number', role: 'measure', queryField: '决策次数' },
        valid: { type: 'number', role: 'measure', queryField: '有效次数' }
      }),
      'contract-sum': querySource([], ['合同决策次数', '合同有效次数'], {
        total: { type: 'number', role: 'measure', queryField: '合同决策次数' },
        valid: { type: 'number', role: 'measure', queryField: '合同有效次数' }
      }),
      merged: {
        fields: {
          'row-id': { type: 'string', role: 'dimension', nullable: false },
          'source-id': { type: 'string', role: 'dimension', nullable: false },
          approver: { type: 'string', role: 'dimension' },
          bizType: { type: 'string', role: 'dimension' },
          total: { type: 'number', role: 'measure' },
          valid: { type: 'number', role: 'measure' },
          rate: { type: 'number', role: 'measure' }
        },
        source: {
          type: 'pagedUnion',
          rowKey: 'row-id',
          sourceField: 'source-id',
          members: {
            commercial: {
              source: 'biz',
              rowKey: 'approver',
              projection: {
                approver: { field: 'approver' },
                bizType: { value: '商务' },
                total: { field: 'total' },
                valid: { field: 'valid' },
                rate: { field: 'rate' }
              }
            },
            contract: {
              source: 'contract',
              rowKey: 'approver',
              projection: {
                approver: { field: 'approver' },
                bizType: { value: '合同' },
                total: { field: 'total' },
                valid: { field: 'valid' },
                rate: { field: 'rate' }
              }
            }
          },
          ordering: {
            default: [{ field: 'total', direction: 'desc' }],
            sortableFields: ['total'],
            nulls: 'last'
          },
          pagination: { pageSize: 20 }
        }
      }
    },
    sections: [
      {
        id: 'body',
        components: [
          {
            id: 'union-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'merged', 'biz-summary': 'biz-sum', 'contract-summary': 'contract-sum' },
            props: {
              rowKey: 'row-id',
              pagination: { mode: 'query' },
              pinnedTop,
              columns: columns ?? [
                { field: 'approver', title: '审批人', pinnedTop: { text: '合计' } },
                { field: 'bizType', title: '类型', filterable: { mode: 'select' } },
                { field: 'total', title: '决策总次数', pinnedTop: { sum: true } },
                { field: 'valid', title: '有效意见数', pinnedTop: { sum: 'valid' } },
                { field: 'rate', title: '有效意见占比', pinnedTop: { ratio: ['valid', 'total'] } }
              ]
            }
          }
        ]
      }
    ]
  });

  it('合法的 byMember + followFilters + sum/ratio 声明在 6.144 通过并在 6.143 报错', () => {
    expect(validate(makeUnionPinnedDoc('6.144'))).toEqual([]);
    expect(validate(makeUnionPinnedDoc('6.143')).some((e) => e.message.includes('6.144'))).toBe(true);
  });

  it('拒绝 byMember 缺少或未知成员、在 byMember 中使用 field、以及缺字段的 sum/ratio', () => {
    expect(
      validate(
        makeUnionPinnedDoc('6.144', {
          byMember: { commercial: 'biz-summary', unknown: 'contract-summary' },
          followFilters: true
        })
      ).some((e) => e.path === '/sections/0/components/0/props/pinnedTop/byMember/unknown')
    ).toBe(true);

    expect(
      validate(
        makeUnionPinnedDoc('6.144', undefined, [
          { field: 'approver', title: '审批人', pinnedTop: { text: '合计' } },
          { field: 'total', title: '决策总次数', pinnedTop: { field: { data: 'biz-summary', field: 'total' } } }
        ])
      ).some((e) => e.message.includes('byMember 置顶汇总列仅支持'))
    ).toBe(true);

    expect(
      validate(
        makeUnionPinnedDoc('6.144', undefined, [
          { field: 'approver', title: '审批人', pinnedTop: { text: '合计' } },
          { field: 'total', title: '决策总次数', pinnedTop: { sum: 'missing-field' } },
          { field: 'rate', title: '有效意见占比', pinnedTop: { ratio: ['valid', 'missing-den'] } }
        ])
      ).map((e) => e.path)
    ).toEqual(
      expect.arrayContaining([
        '/sections/0/components/0/props/columns/1/pinnedTop/sum',
        '/sections/0/components/0/props/columns/2/pinnedTop/ratio'
      ])
    );
  });
});
