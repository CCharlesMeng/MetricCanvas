import { describe, expect, it } from 'vitest';
import {
  DQE_EXECUTE_PATH,
  executeFixtureItem,
} from '../../../packages/embed/tests/dqe-fixture-endpoint.mjs';
import { DEFAULT_DQE_ENDPOINT } from '../../../packages/engine/data-gateway/src/index';
import { parsePage } from '../../../packages/page/src';
import iocOpportunityListFixture from '../../../pages/business/dashboard/ioc/opportunity/ioc-opportunity-list.json';
import { iocNameFilterItem } from '../fixtures/ioc-name-filters.mjs';
import fixture from '../fixtures/ioc-opportunity-list.json';
import { executeDqeItem } from '../src/execute';

const page = structuredClone(iocOpportunityListFixture);
const pageItem = page.dataSources['opportunity-list'].source.query.body.dsl_list[0];

function query(
  dims: Array<Record<string, unknown>> = [],
  order: Record<string, unknown> = {},
): {
  output_dims: string[];
  output_metrics: string[];
  filter: { dims: Array<Record<string, unknown>>; metrics: [] };
  order: Record<string, unknown>;
} {
  return { ...pageItem, filter: { dims, metrics: [] }, order };
}

describe('清单指标范围比较', (): void => {
  const metricQuery = (operator: unknown): Record<string, unknown> => ({
    ...query(),
    filter: {
      dims: [],
      metrics: [{ metric_name: 'bidding_amount', operator, metric_value_list: [0] }],
    },
  });

  it.each([
    { operator: 'constructor' },
    { operator: 'toString' },
    { operator: '__proto__' },
    { operator: ['>='] },
    { operator: { toString: 'invalid' } },
  ])('仿真与嵌入宿主都拒绝非协议算子 $operator', ({ operator }): void => {
    const item = metricQuery(operator);
    const before = structuredClone(item);
    for (const run of [executeDqeItem, executeFixtureItem]) {
      expect(run(item)).toMatchObject({
        code: 'DQE_SIM_UNSUPPORTED_QUERY',
        retDesc: expect.stringContaining('不支持的比较算子'),
        data: [],
        total_count: 0,
      });
      expect(item).toStrictEqual(before);
    }
    expect(executeFixtureItem(item)).toStrictEqual(executeDqeItem(item));
  });

  it('维度比较算子包含不可转为字符串的对象时两侧都返回拒绝结果', (): void => {
    const item = query([
      {
        dim_name: 'create_time',
        dim_value_list: ['2025-12'],
        operator: { toString: 'invalid' },
      },
    ]);
    const result = executeDqeItem(item);
    expect(result).toMatchObject({
      code: 'DQE_SIM_UNSUPPORTED_QUERY',
      retDesc: '不支持的维度比较算子:格式无效',
      data: [],
    });
    expect(executeFixtureItem(item)).toStrictEqual(result);
  });

  it.each(['>=', '<=', '>', '<'])('保留指标范围算子 %s 的数值边界', (operator): void => {
    const item = metricQuery(operator);
    const result = executeDqeItem(item);
    expect(result.code).toBe('SUCCESS');
    expect(executeFixtureItem(item)).toStrictEqual(result);
  });
});

describe('IOC 维度名称别名', (): void => {
  it.each(['constructor', '__proto__', 'toString', 'unknown_dimension'])(
    '未知维度 %s 保留原名并在两个执行入口给出相同诊断',
    (name): void => {
      const unknown = { dim_name: name, dim_value_list: ['上海代表处'] };
      const item = query([unknown]);
      const before = structuredClone(item);
      expect(iocNameFilterItem(item)).toStrictEqual(before);
      const mixed = query([{ dim_name: '代表处', dim_value_list: ['上海代表处'] }, unknown]);
      expect(iocNameFilterItem(mixed)).toMatchObject({
        filter: { dims: [{ dim_name: 'rep_office_code', dim_value_list: ['SH-01'] }, unknown] },
      });
      const result = executeDqeItem(item);
      expect(result).toMatchObject({
        code: 'DQE_SIM_UNSUPPORTED_QUERY',
        retDesc: `机会点清单不支持的维度筛选:${name}`,
        data: [],
        total_count: 0,
      });
      expect(executeFixtureItem(item)).toStrictEqual(result);
      expect(item).toStrictEqual(before);
    },
  );

  it('只转换已声明的三个别名，保留其他筛选、未命中字典的值、比较算子和查询窗口', (): void => {
    const region = { dim_name: '地区部', dim_value_list: ['北京', '未登记地区部'] };
    const office = { dim_name: '代表处', dim_value_list: ['上海代表处'] };
    const level = { dim_name: '客户级别', dim_value_list: ['核心NA'] };
    const existing = { dim_name: 'create_time', operator: '>=', dim_value_list: ['2025-12'] };
    const item = query([region, office, level, existing], { offset: 1, limit: 2 });
    const before = structuredClone(item);
    expect(iocNameFilterItem(item)).toStrictEqual({
      ...before,
      filter: {
        ...before.filter,
        dims: [
          { dim_name: 'region_dept_code', dim_value_list: ['CN-BJ', '未登记地区部'] },
          { dim_name: 'rep_office_code', dim_value_list: ['SH-01'] },
          { dim_name: 'public_cloud_na_level', dim_value_list: ['核心NA'] },
          existing,
        ],
      },
    });
    const selected = query([office]);
    const expected = executeDqeItem(
      query([{ dim_name: 'rep_office_code', dim_value_list: ['SH-01'] }]),
    );
    expect(expected).toMatchObject({ code: 'SUCCESS', total_count: 1 });
    expect(executeDqeItem(selected)).toStrictEqual(expected);
    expect(executeFixtureItem(selected)).toStrictEqual(expected);
    expect(item).toStrictEqual(before);
  });

  it('非字符串维度名不应通过隐式转换命中已知别名', (): void => {
    const item = query([{ dim_name: ['代表处'], dim_value_list: ['上海代表处'] }]);
    const before = structuredClone(item);
    expect(iocNameFilterItem(item)).toStrictEqual(before);
    expect(executeDqeItem(item)).toMatchObject({
      code: 'DQE_SIM_UNSUPPORTED_QUERY',
      retDesc: '维度筛选格式无效',
    });
    expect(item).toStrictEqual(before);
  });

  it('不转换未匹配签名中的已知别名或未知名称', (): void => {
    const item = query([
      { dim_name: '代表处', dim_value_list: ['上海代表处'] },
      { dim_name: 'constructor', dim_value_list: ['A'] },
    ]);
    item.output_metrics = ['unregistered_metric'];
    const before = structuredClone(item);
    expect(iocNameFilterItem(item)).toBe(item);
    expect(item).toStrictEqual(before);
  });
});

describe('DQE Sim 机会点清单', (): void => {
  it('夹具的输出字段与页面查询逐字一致，缺一项就换不出数据', (): void => {
    const parsed = parsePage(page);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    expect(fixture.output_dims).toEqual(pageItem.output_dims);
    expect(fixture.output_metrics).toEqual(pageItem.output_metrics);
  });

  it('层级区域的三个谓词字段各自命中，取同一个代表处不会落到上层字段', (): void => {
    const counts = (['geo_pc_code', 'region_dept_code', 'rep_office_code'] as const).map(
      (field, index): number => {
        const value = ['R99', 'CN-EAST', 'SH-01'][index];
        const result = executeDqeItem(query([{ dim_name: field, dim_value_list: [value] }]));
        expect(result.code).toBe('SUCCESS');
        return result.total_count;
      },
    );
    expect(counts).toEqual([9, 3, 1]);
    // 上层编码送到下层字段上就是空集：字段选错不会悄悄换出一批别的行。
    expect(
      executeDqeItem(query([{ dim_name: 'rep_office_code', dim_value_list: ['R99'] }])).total_count,
    ).toBe(0);
  });

  it('只投影声明的输出字段，谓词专用列不外溢到结果行', (): void => {
    const [row] = executeDqeItem(query()).data;
    expect(Object.keys(row).sort()).toEqual(
      [...fixture.output_dims, ...fixture.output_metrics].sort(),
    );
    expect(row).not.toHaveProperty('rep_office_code');
  });

  it('面外维度明确拒答，不用空结果冒充不支持', (): void => {
    const result = executeDqeItem(query([{ dim_name: 'unsupported_dim', dim_value_list: ['x'] }]));
    expect(result.code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
    expect(result.retDesc).toContain('unsupported_dim');
  });

  // 宿主在 DQE 默认端点上应答，浏览器侧 createDqeGateway() 才能不写死路径。
  it('嵌入测试宿主应答的路径就是网关的默认端点', (): void => {
    expect(DQE_EXECUTE_PATH).toBe(DEFAULT_DQE_ENDPOINT);
  });

  it('嵌入测试宿主的纯 node 端点与本仿真对同一请求给出同一结果', (): void => {
    for (const dims of [
      [],
      [{ dim_name: 'rep_office_code', dim_value_list: ['SH-01'] }],
      [{ dim_name: 'region_dept_code', dim_value_list: ['CN-EAST'] }],
      [{ dim_name: 'cloud_class', dim_value_list: ['公有云'] }],
    ]) {
      expect(executeFixtureItem(query(dims))).toEqual(executeDqeItem(query(dims)));
    }
  });

  // 服务端排序与表头区间筛选(ADR-0086)：分页下本地排序只能排到当前页。
  it('order_by_field/type 单字段排序，表头区间筛选走带 operator 的维度谓词', (): void => {
    const descending = executeDqeItem(
      query([], { order_by_field: 'bidding_amount', type: 'desc' }),
    );
    expect(descending.code).toBe('SUCCESS');
    expect(descending.data.map((row): unknown => row.bidding_amount)).toEqual(
      [...descending.data.map((row): number => row.bidding_amount as number)].sort(
        (a, b): number => b - a,
      ),
    );
    expect(descending.data[0].opportunity_code).toBe('OPP202604004');

    const ranged = executeDqeItem(
      query([{ dim_name: 'create_time', dim_value_list: ['2025-12'], operator: '>=' }]),
    );
    expect(ranged.code).toBe('SUCCESS');
    expect(ranged.data.every((row): boolean => String(row.create_time) >= '2025-12')).toBe(true);
    expect(ranged.total_count).toBeLessThan(10);

    expect(executeDqeItem(query([], { order_by_field: 'bidding_amount', type: '随便' })).code).toBe(
      'DQE_SIM_UNSUPPORTED_QUERY',
    );
  });

  it('维度区间先核实单个端点，再校验比较算子', (): void => {
    const cases: Array<[string[], string]> = [
      [['2025-12', '2026-01'], '维度区间筛选 create_time 需要单个端点'],
      [['2025-12'], '不支持的维度比较算子:>'],
    ];
    for (const [values, retDesc] of cases) {
      const item = query([{ dim_name: 'create_time', dim_value_list: values, operator: '>' }]);
      expect(executeDqeItem(item)).toMatchObject({
        code: 'DQE_SIM_UNSUPPORTED_QUERY',
        retDesc,
        data: [],
        total_count: 0,
      });
    }
  });

  it('候选值查询两侧也一致，含级联收窄与越界约束的拒答', (): void => {
    const candidates = (
      dimension: string,
      dims: unknown[] = [],
    ): {
      output_dims: string[];
      output_metrics: [];
      filter: { dims: unknown[]; metrics: [] };
      order: Record<string, never>;
    } => ({
      output_dims: [dimension],
      output_metrics: [],
      filter: { dims, metrics: [] },
      order: {},
    });
    for (const item of [
      candidates('sub-industry-level2'),
      candidates('sub-industry-level2', [
        { dim_name: 'sub-industry-level1', dim_value_list: ['零售'] },
      ]),
      candidates('rep-office-code', [
        { dim_name: 'region-dept-code', dim_value_list: ['CN-EAST'] },
      ]),
      // 越界约束两侧都拒答，不是一侧静默放行。
      candidates('sub-industry-level2', [{ dim_name: 'cloud-class', dim_value_list: ['公有云'] }]),
    ]) {
      expect(executeFixtureItem(item)).toEqual(executeDqeItem(item));
    }
  });
});
