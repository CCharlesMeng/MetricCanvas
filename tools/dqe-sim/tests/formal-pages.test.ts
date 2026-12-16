import type { JsonObject } from '../../../packages/page/src/internal';
import { describe, expect, it } from 'vitest';
import { parsePage } from '../../../packages/page/src';
import {
  hasQueryFieldMapping,
  isQueryDataSource,
  type DataSources,
  type QueryDataSource,
} from '../../../packages/page/src/internal';
import customerActivityRiskPage from '../../../pages/business/report/customer/customer-activity-risk-briefing.json';
import flowAnalysisReportPage from '../../../pages/business/report/flow/flow-analysis-report.json';
import { executeDqeItem } from '../src/execute';
import { requiredFixture } from './required-fixture';

function requireQueryDataSources(dataSources: DataSources): Record<string, QueryDataSource> {
  const querySources: Record<string, QueryDataSource> = Object.create(null);
  for (const [sourceId, dataSource] of Object.entries(dataSources)) {
    if (!isQueryDataSource(dataSource)) {
      throw new Error(`正式页面数据源必须为 query:${sourceId}`);
    }
    querySources[sourceId] = dataSource;
  }
  return querySources;
}

const parsedPage = parsePage(customerActivityRiskPage);
if (!parsedPage.ok) {
  throw new Error(`正式页面解析失败:${JSON.stringify(parsedPage.errors)}`);
}
const customerActivityRiskSources = requireQueryDataSources(parsedPage.page.dataSources);

const parsedFlowAnalysisReport = parsePage(flowAnalysisReportPage);
if (!parsedFlowAnalysisReport.ok) {
  throw new Error(`流水分析报告解析失败:${JSON.stringify(parsedFlowAnalysisReport.errors)}`);
}
const flowAnalysisReportSources = requireQueryDataSources(
  parsedFlowAnalysisReport.page.dataSources,
);

describe('正式页面 DQE 场景', (): void => {
  it('客户活动风险页的每条查询都能返回非空结果', (): void => {
    const sources = Object.values(customerActivityRiskSources);
    const items = sources.flatMap(
      (dataSource): [JsonObject] =>
        requiredFixture(dataSource.source.query.body, 'query.body').dsl_list,
    );
    const results = items.map(executeDqeItem);

    expect(results).toHaveLength(22);
    expect(results.map((result): 'SUCCESS' | 'DQE_SIM_UNSUPPORTED_QUERY' => result.code)).toEqual(
      Array.from({ length: 22 }, (): string => 'SUCCESS'),
    );
    expect(results.every((result): boolean => result.data.length > 0)).toBe(true);

    results.forEach((result, index): void => {
      const firstRow = result.data[0];
      for (const field of Object.values(sources[index].fields)) {
        if (!hasQueryFieldMapping(field)) {
          continue;
        }
        expect(firstRow).toHaveProperty(field.queryField);
      }
    });
  });

  it('按页面筛选绑定过滤客户明细', (): void => {
    const item = structuredClone(
      requiredFixture(
        customerActivityRiskSources['inspection-detail'].source.query.body,
        'query.body',
      ).dsl_list[0],
    ) as {
      filter: {
        dims: Array<{ dim_name: string; dim_value_list: string[]; operator?: string }>;
      };
    };
    item.filter.dims = [
      {
        dim_name: '代表处',
        dim_value_list: ['北京代表处'],
      },
      {
        dim_name: '是否TOP100项目客户',
        dim_value_list: ['是'],
      },
      {
        dim_name: '最近一次公司考察时间',
        dim_value_list: ['2026-01-01'],
        operator: '<',
      },
    ];
    (item as unknown as { order: { offset: number; limit: number } }).order = {
      offset: 10,
      limit: 10,
    };

    const result = executeDqeItem(item);

    expect(result.code).toBe('SUCCESS');
    expect(result.data).toHaveLength(10);
    expect(result.total_count).toBe(20);
    expect(result.data[0]?.['客户名称']).toBe('北京代表处客户011');
    expect(
      result.data.every(
        (row): boolean =>
          row['代表处'] === '北京代表处' &&
          (row['最近一次公司考察时间'] === null ||
            String(row['最近一次公司考察时间']) < '2026-01-01'),
      ),
    ).toBe(true);
  });

  it('流水分析报告的每条查询均按迁移后的结果字段契约返回', (): void => {
    const sources = Object.values(flowAnalysisReportSources);
    const results = sources.map(
      (source): ReturnType<typeof executeDqeItem> =>
        executeDqeItem(requiredFixture(source.source.query.body, 'query.body').dsl_list[0]),
    );

    expect(results).toHaveLength(9);
    expect(results.every((result): boolean => result.code === 'SUCCESS')).toBe(true);
    results.forEach((result, index): void => {
      expect(result.data.length).toBeGreaterThan(0);
      for (const field of Object.values(sources[index].fields)) {
        if (!hasQueryFieldMapping(field)) {
          continue;
        }
        expect(result.data[0]).toHaveProperty(field.queryField);
      }
    });
  });
});
