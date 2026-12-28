import type {
  AiSummaryComponent,
  BarChartComponent,
  MetricCardComponent,
  RankingDetailCardComponent,
  TableComponent,
  Component,
  TableColumnNode,
  TextComponent,
} from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import { parsePage, validate } from '@metriccanvas/page';
import flowReportPageJson from '../../../../pages/business/report/flow/flow-analysis-report.json';
import flowFixtureJson from '../../../../tools/dqe-sim/fixtures/flow-analysis-report.json';

type JsonRow = Record<string, string | number | boolean | null>;

interface RawQuerySource {
  fields: Record<
    string,
    {
      queryField: string;
      type: string;
      role: string;
      currency?: string;
      defaultFormat?: string;
    }
  >;
  source: {
    type: string;
    initial?: { capturedAt: string; rows: JsonRow[]; totalCount?: number };
    query: {
      language: string;
      body: { dsl_list: Array<Record<string, unknown>> };
    };
  };
}

interface FixtureQuery {
  output_dims: string[];
  output_metrics: string[];
  time: { period: string; is_aggregate?: boolean; start: string; end: string };
  filter?: { dims?: unknown[]; metrics?: unknown[] };
  order?: Record<string, unknown>;
  rows: Array<Record<string, unknown>>;
}

const expectedSourceIds = [
  'flow-kpis',
  'overall-monthly-trend',
  'region-monthly-trend',
  'customer-growth-top',
  'customer-decline-top',
  'customer-yoy-drop-top',
  'customer-risk-top',
  'track-analysis',
  'industry-analysis',
] as const;

const expectedMoneyFields = [
  'flow-kpis.annual-total',
  'flow-kpis.current-month',
  'flow-kpis.annual-projection',
  'overall-monthly-trend.core-actual',
  'overall-monthly-trend.communication-actual',
  'overall-monthly-trend.core-forecast',
  'overall-monthly-trend.communication-forecast',
  'region-monthly-trend.stable-actual',
  'region-monthly-trend.one-off-actual',
  'region-monthly-trend.stable-forecast',
  'region-monthly-trend.one-off-forecast',
  'customer-growth-top.amount',
  'customer-decline-top.amount',
  'customer-decline-top.monthly-delta',
  'customer-risk-top.january-amount',
  'customer-risk-top.previous-month-amount',
  'customer-risk-top.current-month-amount',
  'track-analysis.annual-target',
  'track-analysis.flow-amount',
  'track-analysis.public-region-amount',
  'track-analysis.current-month-amount',
  'track-analysis.annual-projection',
  'track-analysis.projection-growth',
  'industry-analysis.annual-target',
  'industry-analysis.flow-amount',
  'industry-analysis.public-region-amount',
  'industry-analysis.current-month-amount',
  'industry-analysis.annual-projection',
  'industry-analysis.projection-growth',
] as const;

const fixture = flowFixtureJson as {
  capturedAt: string;
  queries: Record<string, FixtureQuery>;
};

type ParsedFlowPage = Extract<ReturnType<typeof parsePage>, { ok: true }>['page'];

function assertFlowSectionsAndHeader(page: ParsedFlowPage, components: Component[]): void {
  expect(page.id).toBe('flow-analysis-report');
  const growthSource = page.dataSources['customer-growth-top']?.source;
  expect(growthSource?.type).toBe('query');
  if (growthSource?.type === 'query') {
    expect(growthSource.initial?.rows).toHaveLength(10);
    expect(growthSource.initial?.totalCount).toBe(10);
  }
  expect(page.dataSources['customer-growth-top']?.fields['growth-description']).toMatchObject({
    type: 'semanticHtml',
    role: 'detail',
  });
  expect(page.sections.map((section): string => section.id)).toEqual([
    'report-header',
    'flow-overview',
    'public-region-flow',
    'analysis-heading',
    'customer-analysis',
    'track-analysis',
    'industry-analysis',
  ]);
  expect(
    page.sections.map((section): 'plain' | 'panel' | 'card' | null => section.container ?? null),
  ).toEqual(['plain', 'panel', 'panel', 'plain', 'card', 'card', 'card']);
  const reportHeader = components.find((component): boolean => component.id === 'report-header');
  expect(reportHeader?.type).toBe('reportHeader');
  if (reportHeader?.type === 'reportHeader') {
    expect(reportHeader.props.subtitleFormat).toBe('semanticHtml');
    expect(reportHeader.props.subtitle).toMatch(/^<p>.*<\/p>$/u);
  }
  const growthRanking = components.find((component): boolean => component.id === 'growth-ranking');
  expect(growthRanking?.type).toBe('rankingDetailCard');
  if (growthRanking?.type === 'rankingDetailCard') {
    expect(growthRanking.props.semanticDescriptionField).toBe('growth-description');
    expect(growthRanking.props.descriptionField).toBeUndefined();
  }
}

function assertFlowComponentInventoryAndVariants(components: Component[]): void {
  expect(
    components.filter((component): component is BarChartComponent => component.type === 'barChart'),
  ).toHaveLength(2);
  expect(
    components.filter(
      (component): component is MetricCardComponent => component.type === 'metricCard',
    ),
  ).toHaveLength(7);
  expect(
    components.filter(
      (component): component is RankingDetailCardComponent =>
        component.type === 'rankingDetailCard',
    ),
  ).toHaveLength(2);
  expect(
    components.filter((component): component is TableComponent => component.type === 'table'),
  ).toHaveLength(4);
  expect(
    components.filter(
      (component): component is AiSummaryComponent => component.type === 'aiSummary',
    ),
  ).toHaveLength(0);

  const overviewCards = components.filter(
    (component): boolean =>
      component.type === 'metricCard' && component.props.variant === 'compactSummary',
  );
  const regionCards = components.filter(
    (component): boolean =>
      component.type === 'metricCard' && component.props.variant === 'dualSummary',
  );
  expect(overviewCards).toHaveLength(3);
  expect(regionCards).toHaveLength(4);
  expect(regionCards.map((component): number => component.layout.span)).toEqual([4, 4, 4, 12]);
  expect(
    regionCards.map((component): 'stacked' | 'twoColumn' | null =>
      component.type === 'metricCard' ? (component.props.panelLayout ?? 'stacked') : null,
    ),
  ).toEqual(['stacked', 'stacked', 'stacked', 'twoColumn']);
  expect(
    regionCards.map((component): string | null | undefined =>
      component.type === 'metricCard' ? component.props.secondaryTitle : null,
    ),
  ).toEqual(['卓越', '战略', '核心', '商业市场']);
  expect(
    components.filter(
      (component): boolean => component.type === 'text' && component.props.variant === 'riskNotice',
    ),
  ).toHaveLength(1);
  expect(
    components.filter(
      (component): boolean => component.type === 'text' && component.props.variant === 'heading',
    ),
  ).toHaveLength(1);
  expect(
    components.filter(
      (component): boolean =>
        component.type === 'barChart' && component.props.variant === 'reportForecast',
    ),
  ).toHaveLength(2);
  expect(
    components.filter(
      (component): boolean =>
        component.type === 'text' &&
        ['customer-summary', 'track-summary', 'industry-summary'].includes(component.id) &&
        component.props.variant === 'reportInline',
    ),
  ).toHaveLength(3);
  expect(
    components.filter(
      (component): boolean =>
        component.type === 'rankingDetailCard' && component.props.variant === 'report',
    ),
  ).toHaveLength(2);
  expect(
    components.filter(
      (component): boolean =>
        component.type === 'table' && component.props.variant === 'reportCompact',
    ),
  ).toHaveLength(4);
}

describe('流水分析报告页面文档', (): void => {
  it('声明七个区块和完整的可见组件组合', (): void => {
    expect(validate(flowReportPageJson)).toEqual([]);
    const parsed = parsePage(flowReportPageJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    const components = parsed.page.sections.flatMap((section): Component[] => section.components);
    assertFlowSectionsAndHeader(parsed.page, components);
    assertFlowComponentInventoryAndVariants(components);
  });

  it('九个独立 query 均有显式 queryField 和严格 DQE 签名，真实下降查询不用 initial 阻止首查', (): void => {
    const sources: Record<string, RawQuerySource> = flowReportPageJson.dataSources;
    expect(Object.keys(sources)).toEqual(expectedSourceIds);

    for (const id of expectedSourceIds) {
      const source = sources[id];
      const queryFixture = fixture.queries[id];
      expect(source.source.type, id).toBe('query');
      if (id === 'customer-decline-top') {
        expect(source.source.initial, id).toBeUndefined();
      } else {
        expect(source.source.initial?.capturedAt, id).toBe(fixture.capturedAt);
        expect(source.source.initial?.rows, id).toEqual(queryFixture.rows);
        expect(source.source.initial?.totalCount, id).toBe(queryFixture.rows.length);
      }
      expect(
        Object.values(source.fields).every((field): boolean => field.queryField.length > 0),
        id,
      ).toBe(true);
      expect(
        Object.values(source.fields)
          .map((field): string => field.queryField)
          .sort(),
        id,
      ).toEqual([...queryFixture.output_dims, ...queryFixture.output_metrics].sort());
      expect(source.source.query.body.dsl_list, id).toEqual([
        {
          output_dims: queryFixture.output_dims,
          output_metrics: queryFixture.output_metrics,
          filter: {
            time: queryFixture.time,
            ...(queryFixture.filter ?? { dims: [], metrics: [] }),
          },
          order: queryFixture.order ?? {},
        },
      ]);
    }
  });

  it('两张预测趋势保持实际/预测互斥，分别使用 1.x 亿与千亿级金额', (): void => {
    const sources: Record<string, RawQuerySource> = flowReportPageJson.dataSources;
    for (const [id, actualFields, forecastFields] of [
      [
        'overall-monthly-trend',
        ['core-actual', 'communication-actual'],
        ['core-forecast', 'communication-forecast'],
      ],
      [
        'region-monthly-trend',
        ['stable-actual', 'one-off-actual'],
        ['stable-forecast', 'one-off-forecast'],
      ],
    ] as const) {
      const initial = sources[id].source.initial;
      if (!initial) {
        throw new Error(`${id} 必须有内嵌初始行`);
      }
      const rows = initial.rows;
      const range =
        id === 'overall-monthly-trend'
          ? { min: 100_000_000, max: 200_000_000 }
          : { min: 100_000_000_000, max: 200_000_000_000 };
      expect(rows).toHaveLength(12);
      rows.forEach((row, index): void => {
        for (const field of index < 2 ? actualFields : forecastFields) {
          const value = row[field];
          expect(typeof value, `${id}:${index}:${field}`).toBe('number');
          if (typeof value === 'number') {
            expect(value, `${id}:${index}:${field}`).toBeGreaterThan(range.min);
            expect(value, `${id}:${index}:${field}`).toBeLessThan(range.max);
          }
        }
        for (const field of index < 2 ? forecastFields : actualFields) {
          expect(row[field], `${id}:${index}:${field}`).toBeNull();
        }
      });
    }

    const parsed = parsePage(flowReportPageJson);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const charts = parsed.page.sections
      .flatMap((section): Component[] => section.components)
      .filter((component): component is BarChartComponent => component.type === 'barChart');
    expect(charts.every((chart): boolean => chart.props.stacked === true)).toBe(true);
    expect(charts.every((chart): boolean => chart.props.series.length === 4)).toBe(true);
    expect(charts.every((chart): boolean => chart.props.actions === undefined)).toBe(true);
  });

  it('报告页声明涨跌箭头、可配置堆叠顺序与金额标签，并保持客户表文字中性', (): void => {
    const parsed = parsePage(flowReportPageJson);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const components = parsed.page.sections.flatMap((section): Component[] => section.components);
    const metrics = components.filter(
      (component): component is MetricCardComponent => component.type === 'metricCard',
    );
    const charts = components.filter(
      (component): component is BarChartComponent => component.type === 'barChart',
    );
    const customerTableColumns = components.flatMap((component): TableColumnNode[] =>
      component.type === 'table' &&
      (component.id === 'yoy-drop-table' || component.id === 'risk-table')
        ? component.props.columns
        : [],
    );

    expect(metrics.every((metric): boolean => metric.props.showTrendArrows === true)).toBe(true);
    expect(charts.every((chart): boolean => chart.props.showSegmentLabels === true)).toBe(true);
    expect(charts.every((chart): boolean => chart.props.showStackTotalLabels === true)).toBe(true);
    expect(
      charts.map((chart): Array<number | undefined> =>
        chart.props.series.map((series): number | undefined => series.stackOrder),
      ),
    ).toEqual([
      [2, 1, 2, 1],
      [2, 1, 2, 1],
    ]);
    expect(
      customerTableColumns.every(
        (column): boolean => !('dangerValues' in column) || column.dangerValues === undefined,
      ),
    ).toBe(true);
  });

  it('人民币字段完整迁移为 money/CNY，百分比继续保持 number', (): void => {
    const sources: Record<string, RawQuerySource> = flowReportPageJson.dataSources;
    const actualMoneyFields = Object.entries(sources).flatMap(([sourceId, source]): string[] =>
      Object.entries(source.fields)
        .filter(([, field]): boolean => field.type === 'money')
        .map(([fieldName]): string => `${sourceId}.${fieldName}`),
    );

    expect(actualMoneyFields).toEqual(expectedMoneyFields);
    for (const path of expectedMoneyFields) {
      const [sourceId, fieldName] = path.split('.');
      expect(sources[sourceId]?.fields[fieldName], path).toMatchObject({
        type: 'money',
        role: 'measure',
        currency: 'CNY',
        defaultFormat: 'compact-million-2',
      });
    }

    const percentFields = Object.values(sources).flatMap(
      (
        source,
      ): Array<{
        queryField: string;
        type: string;
        role: string;
        currency?: string;
        defaultFormat?: string;
      }> =>
        Object.values(source.fields).filter((field): boolean | undefined =>
          field.defaultFormat?.startsWith('percent-'),
        ),
    );
    expect(percentFields.length).toBeGreaterThan(0);
    expect(percentFields.every((field): boolean => field.type === 'number')).toBe(true);
  });

  it('两张客户表以对象绑定消费 semanticHtml/detail，同比掉量表只保留 reason 金额真源', (): void => {
    const parsed = parsePage(flowReportPageJson);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const components = parsed.page.sections.flatMap((section): Component[] => section.components);
    const yoy = components.find((component): boolean => component.id === 'yoy-drop-table');
    const risk = components.find((component): boolean => component.id === 'risk-table');
    if (yoy?.type !== 'table' || risk?.type !== 'table') {
      throw new Error('目标客户表缺失');
    }

    expect(parsed.page.dataSources['customer-yoy-drop-top']?.fields.reason).toMatchObject({
      type: 'semanticHtml',
      role: 'detail',
    });
    expect(parsed.page.dataSources['customer-risk-top']?.fields['risk-type']).toMatchObject({
      type: 'semanticHtml',
      role: 'detail',
    });
    expect(
      yoy.props.columns.find(
        (column): boolean =>
          column.kind !== 'group' &&
          typeof column.field !== 'string' &&
          'field' in column.field &&
          column.field.field === 'reason',
      ),
    ).toMatchObject({
      field: { data: 'main', field: 'reason', format: 'compact-million-2' },
      visual: 'signed',
    });
    expect(
      risk.props.columns.find(
        (column): boolean =>
          column.kind !== 'group' &&
          typeof column.field !== 'string' &&
          'field' in column.field &&
          column.field.field === 'risk-type',
      ),
    ).toMatchObject({
      field: { data: 'main', field: 'risk-type', format: 'compact-million-2' },
      width: 180,
      visual: 'signed',
    });
    expect(
      risk.props.columns.map((column): number | undefined =>
        column.kind === 'group' ? undefined : column.width,
      ),
    ).toEqual([145, 180, 80, 80, 80]);
    expect(
      parsed.page.dataSources['customer-yoy-drop-top']?.fields['drop-difference'],
    ).toBeUndefined();
    expect(
      parsed.page.dataSources['customer-yoy-drop-top']?.fields['monthly-average'],
    ).toBeUndefined();
    expect(
      yoy.props.columns.map((column): string | undefined => {
        if (column.kind === 'group') {
          return undefined;
        }
        if (typeof column.field === 'string') {
          return column.field;
        }
        if ('field' in column.field) {
          return column.field.field;
        }
        return undefined;
      }),
    ).toEqual(['customer-name', 'reason']);
    expect(
      yoy.props.columns.map((column): number | undefined =>
        column.kind === 'group' ? undefined : column.width,
      ),
    ).toEqual([160, 410]);

    const rows =
      (flowReportPageJson.dataSources['customer-yoy-drop-top'] as RawQuerySource).source.initial
        ?.rows ?? [];
    expect(rows.every((row): boolean => !('drop-difference' in row))).toBe(true);
    expect(rows.every((row): boolean => !('monthly-average' in row))).toBe(true);
    expect(rows.every((row): boolean => String(row.reason).match(/<data>/gu)?.length === 2)).toBe(
      true,
    );
  });

  it('三个摘要由页面文档直接返回受控语义 HTML text 正文，不声明 SSE AI 总结', (): void => {
    const parsed = parsePage(flowReportPageJson);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const components = parsed.page.sections.flatMap((section): Component[] => section.components);
    const summaries = components
      .filter((component): boolean =>
        ['customer-summary', 'track-summary', 'industry-summary'].includes(component.id),
      )
      .map((component): TextComponent => {
        if (component.type !== 'text') {
          throw new Error(`${component.id} 必须是 text`);
        }
        return component;
      });

    expect(
      components.some(
        (component): component is AiSummaryComponent => component.type === 'aiSummary',
      ),
    ).toBe(false);
    expect(summaries.every((summary): boolean => summary.props.variant === 'reportInline')).toBe(
      true,
    );
    expect(summaries.every((summary): boolean => summary.props.title === undefined)).toBe(true);
    expect(summaries.every((summary): boolean => summary.props.bodyFormat === 'semanticHtml')).toBe(
      true,
    );
    expect(summaries.every((summary): boolean => typeof summary.props.body === 'string')).toBe(
      true,
    );
    expect(
      summaries.every((summary): boolean | undefined =>
        summary.props.body?.includes('tone-positive'),
      ),
    ).toBe(true);
    expect(
      summaries.every((summary): boolean | undefined =>
        summary.props.body?.includes('tone-negative'),
      ),
    ).toBe(true);
    expect(
      summaries.every((summary): boolean | undefined => summary.props.body?.startsWith('<span>')),
    ).toBe(true);
    expect(
      summaries.every((summary): boolean | undefined => summary.props.body?.endsWith('</span>')),
    ).toBe(true);
    expect(summaries.every((summary): boolean => !summary.props.body?.includes('<p>'))).toBe(true);
  });
});
