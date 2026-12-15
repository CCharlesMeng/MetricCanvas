import type { RawPageFixture, RawSourceFixture } from './fixtures/raw-page';
import { describe, expect, it } from 'vitest';
import { lintCrossNodeRules } from '../src/lint/cross-node-rules';
import type { TableLintFinding } from '../src/lint/table-linter';
import { parsePage } from '../src/validate';
import { versionPolicy } from '../src/version';

function baseLongSource(): RawSourceFixture {
  return {
    fields: {
      month: { type: 'string', role: 'dimension', label: '月份' },
      product: { type: 'string', role: 'dimension', label: '产品' },
      amount: { type: 'number', role: 'measure', label: '销售额', unit: '万元' },
    },
    source: {
      type: 'inline',
      rows: [
        { month: '2026-01', product: '产品A', amount: 100 },
        { month: '2026-01', product: '产品B', amount: 200 },
        { month: '2026-02', product: '产品A', amount: 150 },
        { month: '2026-02', product: '产品B', amount: 250 },
      ],
    },
  };
}

function makePage(
  component: Record<string, unknown>,
  schemaVersion = versionPolicy.current,
): RawPageFixture {
  return {
    schemaVersion,
    id: 'chart-series-field-test',
    layout: 'report',
    dataSources: {
      trend: baseLongSource(),
    },
    sections: [
      {
        id: 'main',
        components: [component],
      },
    ],
  };
}

describe('chart seriesField 协议校验与版本能力下限', (): void => {
  it('6.149 支持 lineChart 与 barChart 声明 seriesField 拆分长表系列', (): void => {
    const lineDoc = makePage({
      id: 'multi-line',
      type: 'lineChart',
      layout: { span: 12 },
      data: { main: 'trend' },
      props: {
        title: '各产品月趋势',
        xField: 'month',
        seriesField: 'product',
        series: [{ field: 'amount' }],
      },
    });
    expect(parsePage(lineDoc).ok).toBe(true);

    const barDoc = makePage({
      id: 'grouped-bar',
      type: 'barChart',
      layout: { span: 12 },
      data: { main: 'trend' },
      props: {
        title: '各产品月对比',
        categoryField: 'month',
        seriesField: 'product',
        stacked: true,
        showStackTotalLabels: true,
        series: [{ field: 'amount' }],
      },
    });
    expect(parsePage(barDoc).ok).toBe(true);
  });

  it('6.148 及更早版本拒绝 seriesField', (): void => {
    const doc = makePage(
      {
        id: 'old-line',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: {
          xField: 'month',
          seriesField: 'product',
          series: [{ field: 'amount' }],
        },
      },
      '6.148',
    );
    const result = parsePage(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e): boolean => e.path === '/sections/0/components/0/props/seriesField' && e.message.includes('6.148'))).toBe(true);
    }
  });

  it('拒绝 seriesField 非维度、与横轴同名、多系列、常量系列与双轴组合', (): void => {
    const badRole = parsePage(
      makePage({
        id: 'bad-role',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: { xField: 'month', seriesField: 'amount', series: [{ field: 'amount' }] },
      }),
    );
    expect(badRole.ok).toBe(false);

    const sameAsAxis = parsePage(
      makePage({
        id: 'same-axis',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: { xField: 'month', seriesField: 'month', series: [{ field: 'amount' }] },
      }),
    );
    expect(sameAsAxis.ok).toBe(false);
    if (!sameAsAxis.ok) {
      expect(sameAsAxis.errors.some((e): boolean => e.message.includes('不得与横轴/类别字段相同'))).toBe(true);
    }

    const multiSeries = parsePage(
      makePage({
        id: 'multi-series',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: {
          xField: 'month',
          seriesField: 'product',
          dualAxis: true,
          series: [{ field: 'amount' }, { value: 100, label: '目标' }],
        },
      }),
    );
    expect(multiSeries.ok).toBe(false);
    if (!multiSeries.ok) {
      expect(multiSeries.errors.some((e): boolean => e.path.endsWith('/props/series'))).toBe(true);
      expect(multiSeries.errors.some((e): boolean => e.path.endsWith('/props/dualAxis'))).toBe(true);
    }

    const barConflicts = parsePage(
      makePage({
        id: 'bar-conflicts',
        type: 'barChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: {
          categoryField: 'month',
          seriesField: 'product',
          order: { field: 'amount', direction: 'desc' },
          series: [{ field: 'amount', aggregate: 'avg' }],
        },
      }),
    );
    expect(barConflicts.ok).toBe(false);
    if (!barConflicts.ok) {
      expect(barConflicts.errors.some((e): boolean => e.path.endsWith('/props/order'))).toBe(true);
      expect(barConflicts.errors.some((e): boolean => e.path.endsWith('/props/series'))).toBe(true);
    }
  });

  it('禁止在 lineChart / barChart / pieChart 字段绑定中使用 match', (): void => {
    const lineWithMatch = parsePage(
      makePage({
        id: 'line-match',
        type: 'lineChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: {
          xField: 'month',
          series: [
            { label: '产品A', field: { data: 'main', field: 'amount', match: { field: 'product', equals: '产品A' } } },
          ],
        },
      }),
    );
    expect(lineWithMatch.ok).toBe(false);
    if (!lineWithMatch.ok) {
      expect(
        lineWithMatch.errors.some(
          (e): boolean =>
            e.path === '/sections/0/components/0/props/series/0/field/match' &&
            e.message.includes('seriesField'),
        ),
      ).toBe(true);
    }

    const barWithMatch = parsePage(
      makePage({
        id: 'bar-match',
        type: 'barChart',
        layout: { span: 12 },
        data: { main: 'trend' },
        props: {
          categoryField: 'month',
          series: [
            { label: '产品A', field: { data: 'main', field: 'amount', match: { field: 'product', equals: '产品A' } } },
          ],
        },
      }),
    );
    expect(barWithMatch.ok).toBe(false);

    const pieWithMatch = parsePage(
      makePage({
        id: 'pie-match',
        type: 'pieChart',
        layout: { span: 6 },
        data: { main: 'trend' },
        props: {
          categoryField: 'product',
          valueField: { data: 'main', field: 'amount', match: { field: 'month', equals: '2026-01' } },
        },
      }),
    );
    expect(pieWithMatch.ok).toBe(false);
  });

  it('lint 检测未声明 seriesField 且横轴值重复的长表数据，并在加 seriesField 后消除警告', (): void => {
    const ungrouped = makePage({
      id: 'dup-line',
      type: 'lineChart',
      layout: { span: 12 },
      data: { main: 'trend' },
      props: {
        xField: 'month',
        series: [{ field: 'amount' }],
      },
    });
    const warnings: TableLintFinding[] = [];
    lintCrossNodeRules(ungrouped as unknown as Record<string, unknown>, warnings);
    expect(warnings.some((w): boolean => w.code === 'CHART_DUPLICATE_CATEGORY_WITHOUT_SERIES_FIELD')).toBe(true);

    const grouped = makePage({
      id: 'grouped-line',
      type: 'lineChart',
      layout: { span: 12 },
      data: { main: 'trend' },
      props: {
        xField: 'month',
        seriesField: 'product',
        series: [{ field: 'amount' }],
      },
    });
    const cleanWarnings: TableLintFinding[] = [];
    lintCrossNodeRules(grouped as unknown as Record<string, unknown>, cleanWarnings);
    expect(cleanWarnings.some((w): boolean => w.code === 'CHART_DUPLICATE_CATEGORY_WITHOUT_SERIES_FIELD')).toBe(false);
  });
});
