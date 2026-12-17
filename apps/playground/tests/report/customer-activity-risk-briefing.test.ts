import { describe, expect, it } from 'vitest';
import { parsePage, validate } from '@metriccanvas/page';
import {
  type Component,
  type AiSummaryComponent,
  type TextComponent,
  type DqeQueryDefinition,
  type TableColumnNode,
  isDqeQueryDefinition,
  type MetricCardComponent,
  type TableColumn,
  type TableComponent,
} from '@metriccanvas/page/internal';
import customerActivityRiskBriefing from '../../../../pages/business/report/customer/customer-activity-risk-briefing.json';
import { requireFixture } from '../fixture-values';

type ParsedBriefingPage = Extract<ReturnType<typeof parsePage>, { ok: true }>['page'];

function assertOverviewAndQueries(page: ParsedBriefingPage): void {
  const overview = page.sections.find((section): boolean => section.id === 'customer-overviews');
  expect(overview?.components).toHaveLength(2);
  expect(
    overview?.components.map((component): { span: number; rows: number } => ({
      span: component.layout.span,
      rows: component.type === 'metricCard' ? component.props.rows.length : 0,
    })),
  ).toEqual([
    { span: 6, rows: 3 },
    { span: 6, rows: 3 },
  ]);

  const overviewQueries = ['overview-na', 'overview-top'].map((id): DqeQueryDefinition => {
    const source = page.dataSources[id].source;
    expect(source.type).toBe('query');
    if (source.type !== 'query') {
      throw new Error(`${id} 不是 query 数据源`);
    }
    return source.query;
  });
  expect(overviewQueries.every(isDqeQueryDefinition)).toBe(true);
  const top100Query = overviewQueries[1];
  if (!isDqeQueryDefinition(top100Query)) {
    throw new Error('overview-top 不是 DQE 查询');
  }
  expect(requireFixture(top100Query.body, '客户排行查询体').dsl_list[0].output_metrics).toEqual([
    { formula: 'COUNT(*)', alias: '数量' },
  ]);
}

function assertProgressTablesAndRiskSummaries(components: Component[]): void {
  const progressTables = components.filter(
    (component): component is TableComponent =>
      component.type === 'table' && component.id.endsWith('-progress-table'),
  );
  expect(progressTables).toHaveLength(4);
  for (const progressTable of progressTables) {
    const leafColumns = progressTable.props.columns
      .flatMap((column): TableColumnNode[] =>
        'kind' in column && column.kind === 'group' ? column.children : [column],
      )
      .filter((column): column is TableColumn => column.kind !== 'group');
    expect(leafColumns.some((column): boolean => column.selection !== undefined)).toBe(true);
    expect(
      leafColumns
        .filter((column): boolean => column.title === '26年未开展客户数')
        .every((column): boolean => column.selection === undefined),
    ).toBe(true);
  }

  const riskSummaries = components.filter((component): boolean => component.id.endsWith('-risk-summary'));
  expect(riskSummaries.map((component): string => component.id)).toEqual([
    'inspection-risk-summary',
    'visit-risk-summary',
    'summit-risk-summary',
    'inactive-risk-summary',
  ]);
  expect(riskSummaries.every((component): component is TextComponent => component.type === 'text')).toBe(true);
  for (const riskSummary of riskSummaries) {
    if (riskSummary.type !== 'text') {
      throw new Error(`${riskSummary.id} 不是静态文本`);
    }
    expect(riskSummary.data).toBeUndefined();
    expect(riskSummary.props).toMatchObject({ title: '风险总结', variant: 'insight' });
    expect(riskSummary.props.body?.trim()).not.toBe('');
  }
  expect(components.some((component): component is AiSummaryComponent => component.type === 'aiSummary')).toBe(
    false,
  );
}

function assertActivityCardsAndDetailTables(components: Component[]): void {
  const activityCards = components.filter(
    (component): component is MetricCardComponent =>
      component.type === 'metricCard' && component.props.variant === 'activityProgress',
  );
  expect(
    activityCards.map((component): { ringPercent?: number; changeUnit?: string } => ({
      ringPercent: (component.props.progress as { ringPercent?: number } | undefined)?.ringPercent,
      changeUnit:
        component.props.rows[0]?.changes?.[0] && (component.props.rows[0].changes[0] as { unit?: string }).unit,
    })),
  ).toEqual([
    { ringPercent: 75, changeUnit: '次' },
    { ringPercent: 75, changeUnit: '次' },
    { ringPercent: 75, changeUnit: '次' },
  ]);

  const tables = components.filter((component): component is TableComponent => component.type === 'table');
  expect(
    tables.every(
      (component): boolean => (component.props as typeof component.props & { fit?: string }).fit === 'container',
    ),
  ).toBe(true);
  expect(
    tables
      .filter((component): boolean => component.id.endsWith('-detail-table'))
      .every((component): boolean => component.layout.connectPrevious === true),
  ).toBe(true);

  const detailColumns = tables.flatMap((component): TableColumnNode[] =>
    component.props.columns.flatMap((column): TableColumnNode[] =>
      column.kind === 'group' ? column.children : [column],
    ),
  );
  expect(
    detailColumns
      .filter((column): column is TableColumn => column.kind !== 'group' && column.title === '序号')
      .every((column): boolean => column.align === 'left'),
  ).toBe(true);
  expect(
    detailColumns
      .filter(
        (column): column is TableColumn =>
          column.kind !== 'group' && column.title?.startsWith('最近一次') === true,
      )
      .every((column): boolean => column.align === 'right'),
  ).toBe(true);
}

describe('客户活动风险简报页面文档', (): void => {
  it('通过当前契约，并声明查询驱动的表格联动', (): void => {
    expect(validate(customerActivityRiskBriefing)).toEqual([]);
    const parsed = parsePage(customerActivityRiskBriefing);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    const page = parsed.page;
    const components = page.sections.flatMap((section): Component[] => section.components);
    expect(page.id).toBe('customer-activity-risk-briefing');
    expect(page.sections.some((section): boolean => section.id === 'report-footer')).toBe(false);
    expect(components.filter((component): component is TableComponent => component.type === 'table')).toHaveLength(
      16,
    );
    expect(Object.values(page.dataSources).every((source): boolean => source.source.type === 'query')).toBe(true);
    expect(page.filters).toHaveLength(9);
    expect(page.filters?.every((filter): boolean => filter.visible === false)).toBe(true);

    assertOverviewAndQueries(page);
    assertProgressTablesAndRiskSummaries(components);
    assertActivityCardsAndDetailTables(components);
  });

  it('保留按角色分组的局部显式字段', (): void => {
    const parsed = parsePage(customerActivityRiskBriefing);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    const sourceLength = JSON.stringify(customerActivityRiskBriefing).length;
    const materializedLength = JSON.stringify(parsed.page).length;
    expect(sourceLength).toBeLessThan(materializedLength);
    expect('definitions' in customerActivityRiskBriefing).toBe(false);
    expect(customerActivityRiskBriefing.dataSources['inspection-detail']?.fields).toHaveProperty(
      'dimensions.customer-name',
      { label: '客户名称', queryField: '客户名称', type: 'string' },
    );
  });
});
