import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import flowFixtureJson from '../fixtures/flow-analysis-report.json';
import { executeDqeItem } from '../src/execute';
import { parsePage } from '../../../packages/page/src';
import {
  initializePageParams,
  resolvePageParams,
} from '../../../packages/engine/runtime/src/page-params';
import { requiredFixture } from './required-fixture';

it('参数报告接受代表处与时间条件；未配置样本的期间返回空结果且不回退', (): void => {
  const parsed = parsePage(
    JSON.parse(
      readFileSync('packages/page/fixtures/compat/flow-analysis-report-params.json', 'utf8'),
    ),
  );
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  for (const [search, nonempty] of [
    ['', 11],
    ['report-month=2099-01', 0],
    ['representative-office=上海代表处', 0],
  ] as const) {
    const values = resolvePageParams(search, parsed.page.params ?? []).values;
    const page = initializePageParams(parsed.page, values);
    const results = Object.values(page.dataSources).map(
      (source): ReturnType<typeof executeDqeItem> => {
        if (source.source.type !== 'query') {
          throw new Error('expected query');
        }
        return executeDqeItem(requiredFixture(source.source.query.body, 'query.body').dsl_list[0]);
      },
    );
    expect(results.every((r): boolean => r.code === 'SUCCESS')).toBe(true);
    expect(results.filter((r): boolean => r.data.length > 0)).toHaveLength(nonempty);
  }
});

it('时间范围趋势返回范围内已有月份，不要求与全年样本范围完全相等', (): void => {
  const parsed = parsePage(
    JSON.parse(
      readFileSync('packages/page/fixtures/compat/flow-analysis-report-params.json', 'utf8'),
    ),
  );
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  const page = initializePageParams(
    parsed.page,
    resolvePageParams('', parsed.page.params ?? []).values,
  );
  for (const [id, months] of [
    ['flow-previous-month', ['1月']],
    ['flow-last-12-months', ['1月', '2月']],
    ['flow-year-to-date', ['1月', '2月']],
  ] as const) {
    const source = page.dataSources[id].source;
    if (source.type !== 'query') {
      throw new Error('expected query');
    }
    const result = executeDqeItem(requiredFixture(source.query.body, 'query.body').dsl_list[0]);
    expect(result.code).toBe('SUCCESS');
    expect(
      result.data.map((row): unknown => row.month),
      id,
    ).toEqual(months);
  }
});

interface FlowQueryFixture {
  output_dims: string[];
  output_metrics: string[];
  time: {
    period: string;
    is_aggregate?: boolean;
    start: string;
    end: string;
  };
  filter?: {
    dims?: unknown[];
    metrics?: unknown[];
  };
  order?: Record<string, unknown>;
  rows: Array<Record<string, unknown>>;
}

const fixture = flowFixtureJson as {
  capturedAt: string;
  queries: Record<string, FlowQueryFixture>;
};

const expectedQueryIds = [
  'flow-kpis',
  'overall-monthly-trend',
  'region-monthly-trend',
  'customer-growth-top',
  'customer-decline-top',
  'customer-yoy-drop-top',
  'customer-risk-top',
  'track-analysis',
  'industry-analysis',
];

describe('流水分析报告 DQE fixture', (): void => {
  it('九类查询严格匹配并返回全部声明字段', (): void => {
    expect(Object.keys(fixture.queries)).toEqual(expectedQueryIds);

    for (const [id, query] of Object.entries(fixture.queries)) {
      const result = executeDqeItem(dqeItem(query));
      expect(result.code, id).toBe('SUCCESS');
      expect(result.data, id).toEqual(query.rows);
      expect(result.data.length, id).toBeGreaterThan(0);
      const expectedFields = [...query.output_dims, ...query.output_metrics].sort();
      for (const row of result.data) {
        expect(Object.keys(row).sort(), id).toEqual(expectedFields);
      }
    }
  });

  it('两张趋势固定十二行，分别使用 1.x 亿与千亿级并保持 actual/forecast 互斥', (): void => {
    const overall = fixture.queries['overall-monthly-trend'].rows;
    const region = fixture.queries['region-monthly-trend'].rows;

    expect(overall).toHaveLength(12);
    expect(region).toHaveLength(12);
    overall.forEach((row, index): void => {
      const month = index + 1;
      expect(row.month).toBe(`${month}月`);
      expect(row['core-actual']).toBe(month <= 2 ? 120_000_000 + (month * 2_000_000) : null);
      expect(row['communication-actual']).toBe(month <= 2 ? 105_000_000 + (month * 1_000_000) : null);
      expect(row['core-forecast']).toBe(month >= 3 ? 120_000_000 + (month * 2_000_000) : null);
      expect(row['communication-forecast']).toBe(
        month >= 3 ? 105_000_000 + (month * 1_000_000) : null,
      );
    });
    region.forEach((row, index): void => {
      const month = index + 1;
      expect(row['stable-actual']).toBe(
        month <= 2 ? 115_000_000_000 + (month * 1_500_000_000) : null,
      );
      expect(row['one-off-actual']).toBe(
        month <= 2 ? 101_000_000_000 + (month * 1_200_000_000) : null,
      );
      expect(row['stable-forecast']).toBe(
        month >= 3 ? 115_000_000_000 + (month * 1_500_000_000) : null,
      );
      expect(row['one-off-forecast']).toBe(
        month >= 3 ? 101_000_000_000 + (month * 1_200_000_000) : null,
      );
    });
  });

  it('所有非空金额均为元的有限数字，客户排行符合各自查询顺序', (): void => {
    const amountFields = new Set([
      'annual-total',
      'current-month',
      'annual-projection',
      'core-actual',
      'communication-actual',
      'core-forecast',
      'communication-forecast',
      'stable-actual',
      'one-off-actual',
      'stable-forecast',
      'one-off-forecast',
      'amount',
      'january-amount',
      'previous-month-amount',
      'current-month-amount',
      'annual-target',
      'flow-amount',
      'public-region-amount',
      'current-month-amount',
      'annual-projection',
      'projection-growth',
    ]);

    for (const query of Object.values(fixture.queries)) {
      for (const row of query.rows) {
        for (const [field, value] of Object.entries(row)) {
          if (!amountFields.has(field) || value === null) {
            continue;
          }
          expect(typeof value, field).toBe('number');
          expect(Number.isFinite(value), field).toBe(true);
        }
      }
    }

    for (const id of [
      'customer-growth-top',
      'customer-decline-top',
      'customer-yoy-drop-top',
      'customer-risk-top',
    ]) {
      const rows = fixture.queries[id].rows;
      const values =
        id === 'customer-yoy-drop-top'
          ? rows.map((row): number => embeddedNumbers(String(row.reason))[0] ?? Number.NaN)
          : rows.map((row): number => {
              if (id === 'customer-decline-top') {
                return Number(row['公有云流水月变化']);
              }
              return Number(row[id === 'customer-risk-top' ? 'current-month-amount' : 'amount']);
            });
      expect(
        values.every(
          (value, index): boolean =>
            index === 0 ||
            (id === 'customer-decline-top' || id === 'customer-yoy-drop-top'
              ? values[index - 1] < value
              : values[index - 1] > value),
        ),
        id,
      ).toBe(true);
    }
  });

  it('下降客户保留真实 Top10，并以语义 HTML 承载完整归因明细', (): void => {
    const query = fixture.queries['customer-decline-top'];
    const result = executeDqeItem(dqeItem(query));
    const detailLengths = result.data.map((row): number => {
      const details = row['云服务流水归因明细'];
      expect(typeof details).toBe('string');
      if (typeof details !== 'string') {
        return 0;
      }
      expect(details).not.toMatch(/\b(?:style|onclick)=/u);
      return details.match(/<span class="detail-title">/gu)?.length ?? 0;
    });

    expect(result.code).toBe('SUCCESS');
    expect(result.data).toHaveLength(10);
    expect(result.total_count).toBe(10);
    expect(detailLengths).toEqual([7, 1, 2, 1, 6, 1, 2, 1, 1, 1]);
    expect(detailLengths.reduce((total, count): number => total + count, 0)).toBe(23);
    expect(detailLengths.every((count): boolean => count > 0)).toBe(true);
    expect(result.data[0]?.['云服务流水归因明细']).toContain('tone-negative');
    expect(result.data[0]?.['云服务流水归因明细']).toContain('tone-positive');
  });

  it('增长客户补齐 Top10，保持金额降序且每行以语义 HTML 承载增长明细', (): void => {
    const query = fixture.queries['customer-growth-top'];
    const result = executeDqeItem(dqeItem(query));

    expect(result.code).toBe('SUCCESS');
    expect(result.data).toHaveLength(10);
    expect(result.total_count).toBe(10);
    expect(result.data.map((row): unknown => row['customer-name'])).toEqual(
      Array.from({ length: 10 }, (_, index): string => `客户${String.fromCharCode(65 + index)}`),
    );
    for (const row of result.data) {
      const details = row['growth-description'];
      expect(typeof details).toBe('string');
      if (typeof details !== 'string') {
        continue;
      }
      expect(details).toContain('<span class="detail-title">');
      expect(details).toContain('<span class="detail-description">');
      expect(details).toContain('detail-value tone-positive');
      expect(details).not.toMatch(/\b(?:style|onclick)=/u);
    }
  });

  it('同比掉量查询只用 reason 承载负掉量与正月均流水差值', (): void => {
    const query = fixture.queries['customer-yoy-drop-top'];
    const rows = query.rows;

    expect(query.output_metrics).toEqual([]);

    for (const row of rows) {
      const reason = row.reason;
      expect(typeof reason).toBe('string');
      if (typeof reason !== 'string') {
        continue;
      }
      expect(reason).not.toMatch(/<data\s/u);
      expect(reason).toContain('月均流水差值');
      expect(row).not.toHaveProperty('drop-difference');
      expect(row).not.toHaveProperty('monthly-average');
      const [dropDifference, monthlyAverage] = embeddedNumbers(reason);
      expect(dropDifference).toBeLessThan(0);
      expect(monthlyAverage).toBeGreaterThan(0);
    }
  });

  it('风险分类返回本月相对 1 月和上月的有符号差值', (): void => {
    const rows = fixture.queries['customer-risk-top'].rows;

    for (const row of rows) {
      const riskType = row['risk-type'];
      expect(typeof riskType).toBe('string');
      if (typeof riskType !== 'string') {
        continue;
      }
      expect(riskType).not.toMatch(/<data\s/u);
      expect(embeddedNumbers(riskType)).toEqual([
        Number(row['current-month-amount']) - Number(row['january-amount']),
        Number(row['current-month-amount']) - Number(row['previous-month-amount']),
      ]);
    }
  });

  it('严格拒绝同字段但时间范围不匹配的查询', (): void => {
    const query = fixture.queries['flow-kpis'];
    const item = dqeItem(query);
    item.filter.time.end = '2026-03';

    expect(executeDqeItem(item)).toMatchObject({
      code: 'DQE_SIM_UNSUPPORTED_QUERY',
      data: [],
    });
  });
});

function filterFields(filter: FlowQueryFixture['filter']): NonNullable<FlowQueryFixture['filter']> {
  if (!filter) {
    return { dims: [], metrics: [] };
  }
  return {
    ...(Object.hasOwn(filter, 'dims') ? { dims: filter.dims } : {}),
    ...(Object.hasOwn(filter, 'metrics') ? { metrics: filter.metrics } : {}),
  };
}

function dqeItem(query: FlowQueryFixture): {
  output_dims: string[];
  output_metrics: string[];
  filter: FlowQueryFixture['filter'] & { time: FlowQueryFixture['time'] };
  order: Record<string, unknown>;
} {
  return {
    output_dims: query.output_dims,
    output_metrics: query.output_metrics,
    filter: {
      time: { ...query.time },
      ...filterFields(query.filter),
    },
    order: query.order ?? {},
  };
}

function embeddedNumbers(source: string): number[] {
  return Array.from(
    source.matchAll(/<data>(?<amount>[+-]?(?:0|[1-9]\d*)(?:\.\d+)?)<\/data>/gu),
    (match): number => Number(match.groups?.amount),
  );
}
