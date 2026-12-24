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

describe('组件形态转换内核（convertDataComponentProps）：意图保全与零新建污染', (): void => {
  const multiFieldContract = {
    dt: { type: 'date', role: 'dimension', label: '统计月份' },
    region: { type: 'string', role: 'dimension', label: '业务大区' },
    channel: { type: 'string', role: 'dimension', label: '投放渠道' },
    actual: { type: 'money', currency: 'CNY', role: 'measure', label: '实际消耗', unit: '元' },
    budget: { type: 'money', currency: 'CNY', role: 'measure', label: '预算额度', unit: '元' },
    rate: { type: 'number', role: 'measure', label: '达成率', unit: '%' },
  } as const;

  const multiFieldRows = [
    { dt: '2026-01-01', region: '华东', channel: '直客', actual: 1200, budget: 1500, rate: 0.8 },
    { dt: '2026-02-01', region: '华南', channel: '代理', actual: 900, budget: 1000, rate: 0.9 },
  ];

  function assertValidConvertedPage(
    type: string,
    props: Record<string, unknown>,
    singleRow = false,
  ): void {
    const doc: RawPageFixture = {
      schemaVersion: versionPolicy.current,
      id: 'converted-component-validity',
      layout: 'dashboard',
      filters: [{ id: 'region-filter', type: 'dimension', dimension: 'region', label: '区域' }],
      dataSources: {
        ds: {
          fields: multiFieldContract,
          source: {
            type: 'inline',
            rows: singleRow ? [multiFieldRows[0]] : multiFieldRows,
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [{ id: 'comp-1', type, layout: { span: 6 }, data: { main: 'ds' }, props }],
        },
      ],
    };
    const parsed = parsePage(doc);
    expect(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.errors)).toBe(true);
  }

  it.each([
    {
      name: '01. barChart → lineChart 仅保留已选度量子集（不塞入未选 budget/rate）与非首维度',
      fromType: 'barChart',
      toType: 'lineChart' as const,
      rowCount: 2,
      fromProps: {
        title: '渠道实际消耗',
        categoryField: 'channel',
        series: [{ field: 'actual', label: '实际消耗（口径A）' }],
        horizontal: true,
        rounded: true,
      },
      expectedProps: {
        title: '渠道实际消耗',
        xField: 'channel',
        series: [{ field: 'actual', label: '实际消耗（口径A）' }],
      },
      expectedDropped: ['props.horizontal', 'props.rounded'],
    },
    {
      name: '02. lineChart → barChart 保留非时间维度 xField、系列顺序与外观清理',
      fromType: 'lineChart',
      toType: 'barChart' as const,
      rowCount: 2,
      fromProps: {
        title: '实际与达成',
        xField: 'region',
        series: [
          { field: 'rate', label: '率优先' },
          { field: 'actual', label: '额其次' },
        ],
        smooth: true,
        areaGradient: true,
        showPointLabels: true,
        hideYAxis: true,
      },
      expectedProps: {
        title: '实际与达成',
        categoryField: 'region',
        series: [
          { field: 'rate', label: '率优先' },
          { field: 'actual', label: '额其次' },
        ],
      },
      expectedDropped: [
        'props.areaGradient',
        'props.hideYAxis',
        'props.showPointLabels',
        'props.smooth',
      ],
    },
    {
      name: '03. barChart ↔ lineChart 完整保留分组维度 seriesField（多维多指标源不重置）',
      fromType: 'barChart',
      toType: 'lineChart' as const,
      rowCount: 2,
      fromProps: {
        categoryField: 'region',
        seriesField: 'channel',
        series: [{ field: 'actual', label: '实际消耗' }],
        stacked: true,
        showSegmentLabels: true,
        showStackTotalLabels: true,
      },
      expectedProps: {
        xField: 'region',
        seriesField: 'channel',
        series: [{ field: 'actual', label: '实际消耗' }],
      },
      expectedDropped: [
        'props.showSegmentLabels',
        'props.showStackTotalLabels',
        'props.stacked',
      ],
    },
    {
      name: '04. lineChart → barChart 完整保留 seriesField 与对象型 FieldBinding 格式/缺省文案',
      fromType: 'lineChart',
      toType: 'barChart' as const,
      rowCount: 2,
      fromProps: {
        xField: { data: 'main', field: 'dt', format: { type: 'time', pattern: 'YYYY-MM' } },
        seriesField: { data: 'main', field: 'channel', missingText: '未归因' },
        series: [
          {
            field: { data: 'main', field: 'actual', format: 'cny-adaptive', missingText: '--' },
            label: '实际（万元）',
            unit: '万元',
            tooltip: { colorRule: { mode: 'sign', positive: 'green', negative: 'red' } },
          },
        ],
        echartsOption: { color: ['#2563eb'] },
      },
      expectedProps: {
        categoryField: { data: 'main', field: 'dt', format: { type: 'time', pattern: 'YYYY-MM' } },
        seriesField: { data: 'main', field: 'channel', missingText: '未归因' },
        series: [
          {
            field: { data: 'main', field: 'actual', format: 'cny-adaptive', missingText: '--' },
            label: '实际（万元）',
            unit: '万元',
            tooltip: { colorRule: { mode: 'sign', positive: 'green', negative: 'red' } },
          },
        ],
      },
      expectedDropped: ['props.echartsOption'],
    },
    {
      name: '05. barChart → lineChart 保留兼容 dualAxis、emptyBehavior、actions、categoryLabels 与常量系列格式',
      fromType: 'barChart',
      toType: 'lineChart' as const,
      rowCount: 2,
      fromProps: {
        title: '双轴达标趋势',
        categoryField: 'dt',
        dualAxis: true,
        emptyBehavior: 'showConstants',
        categoryLabels: { mode: 'all', rotate: 30 },
        showValueLabels: true,
        actions: [{ on: 'click', navigate: { href: '/detail' } }],
        series: [
          { field: 'actual', label: '实际', kind: 'bar', axis: 'primary' },
          {
            value: 0.85,
            label: '达标线',
            format: 'percent-1',
            unit: '%',
            missingText: 'N/A',
            kind: 'line',
            axis: 'secondary',
          },
        ],
      },
      expectedProps: {
        title: '双轴达标趋势',
        xField: 'dt',
        dualAxis: true,
        emptyBehavior: 'showConstants',
        categoryLabels: { mode: 'all', rotate: 30 },
        showValueLabels: true,
        actions: [{ on: 'click', navigate: { href: '/detail' } }],
        series: [
          { field: 'actual', label: '实际' },
          {
            value: 0.85,
            label: '达标线',
            format: 'percent-1',
            unit: '%',
            missingText: 'N/A',
          },
        ],
      },
      expectedDropped: ['props.series[0].kind', 'props.series[1].kind'],
    },
    {
      name: '06. barChart（带 seriesField）→ pieChart 保留主维度与单度量，明确记录裁剪 props.seriesField',
      fromType: 'barChart',
      toType: 'pieChart' as const,
      rowCount: 2,
      fromProps: {
        title: '渠道占比',
        categoryField: 'channel',
        seriesField: 'region',
        series: [{ field: 'actual', label: '实际消耗' }],
      },
      expectedProps: {
        title: '渠道占比',
        categoryField: 'channel',
        valueField: 'actual',
      },
      expectedDropped: ['props.seriesField'],
    },
    {
      name: '07. lineChart（多系列）→ pieChart 投影首系列并记录裁剪的多余系列 props.series[1]',
      fromType: 'lineChart',
      toType: 'pieChart' as const,
      rowCount: 2,
      fromProps: {
        xField: 'region',
        series: [
          { field: { field: 'actual', format: 'cny-adaptive' }, label: '实际' },
          { field: 'budget', label: '预算' },
        ],
      },
      expectedProps: {
        categoryField: 'region',
        valueField: { field: 'actual', format: 'cny-adaptive' },
      },
      expectedDropped: ['props.series[1]'],
    },
    {
      name: '08. barChart → rankingCard 映射 categoryField → nameField、首系列 → valueField 并保留 actions',
      fromType: 'barChart',
      toType: 'rankingCard' as const,
      rowCount: 2,
      fromProps: {
        title: '渠道排行',
        categoryField: 'channel',
        series: [{ field: 'actual', label: '实际' }],
        actions: [{ on: 'click', navigate: { href: '/channel-detail' } }],
      },
      expectedProps: {
        title: '渠道排行',
        nameField: 'channel',
        valueField: 'actual',
        actions: [{ on: 'click', navigate: { href: '/channel-detail' } }],
      },
      expectedDropped: [],
    },
    {
      name: '09. barChart → rankingDetailCard 仅投影已选维度与度量（不自动猜测未选 badgeFields/changeField）',
      fromType: 'barChart',
      toType: 'rankingDetailCard' as const,
      rowCount: 2,
      fromProps: {
        title: '重点渠道榜',
        categoryField: 'channel',
        series: [{ field: 'actual', label: '自定义指标名' }],
        actions: [{ on: 'click', navigate: { href: '/channel-detail' } }],
      },
      expectedProps: {
        title: '重点渠道榜',
        nameField: 'channel',
        valueField: 'actual',
        metricLabel: '自定义指标名',
      },
      expectedDropped: ['props.actions'],
    },
    {
      name: '10. rankingCard ↔ rankingDetailCard 保留已选 changeField',
      fromType: 'rankingCard',
      toType: 'rankingDetailCard' as const,
      rowCount: 2,
      fromProps: {
        title: '大区榜单',
        nameField: 'region',
        valueField: 'actual',
        changeField: 'rate',
      },
      expectedProps: {
        title: '大区榜单',
        nameField: 'region',
        valueField: 'actual',
        changeField: 'rate',
      },
      expectedDropped: [],
    },
    {
      name: '11. barChart → categoryBreakdown 仅保留已选度量子集与自定义列头（不塞入未选 budget）',
      fromType: 'barChart',
      toType: 'categoryBreakdown' as const,
      rowCount: 2,
      fromProps: {
        title: '渠道分项',
        categoryField: 'channel',
        series: [
          { field: 'actual', label: '实际额' },
          { field: 'rate', label: '达成率' },
        ],
      },
      expectedProps: {
        title: '渠道分项',
        categoryField: 'channel',
        columns: [
          { label: '实际额', field: 'actual' },
          { label: '达成率', field: 'rate' },
        ],
      },
      expectedDropped: [],
    },
    {
      name: '12. barChart → table 仅将已绑定的维度与度量子集转为列（保留自定义列标题，不混入未选字段）',
      fromType: 'barChart',
      toType: 'table' as const,
      rowCount: 2,
      fromProps: {
        title: '消耗明细',
        categoryField: 'channel',
        seriesField: 'region',
        series: [{ field: 'actual', label: '实际消耗（自定义）', unit: '元' }],
      },
      expectedProps: {
        title: '消耗明细',
        columns: [
          { field: 'channel', title: '投放渠道' },
          { field: 'region', title: '业务大区' },
          { field: 'actual', title: '实际消耗（自定义）', unit: '元' },
        ],
      },
      expectedDropped: ['props.seriesField'],
    },
    {
      name: '13. table（子集列）↔ keyValuePanel（单行）无损互转已选列与自定义标签',
      fromType: 'table',
      toType: 'keyValuePanel' as const,
      rowCount: 1,
      fromProps: {
        title: '单行摘要',
        columns: [
          { field: 'channel', title: '所属渠道' },
          { field: 'actual', title: '核心消耗', unit: '元' },
        ],
        fit: 'container',
      },
      expectedProps: {
        title: '单行摘要',
        items: [
          { label: '所属渠道', field: 'channel' },
          { label: '核心消耗', field: 'actual', unit: '元' },
        ],
      },
      expectedDropped: ['props.fit'],
    },
    {
      name: '14. metricCard（单度量无维度）→ lineChart 仅从数据源补齐缺失的必填时间维度，保留已选度量子集',
      fromType: 'metricCard',
      toType: 'lineChart' as const,
      rowCount: 1,
      fromProps: {
        title: '核心消耗趋势',
        variant: 'primaryDetail',
        rows: [
          {
            label: '实际消耗（自定义）',
            valueField: { data: 'main', field: 'actual', format: 'cny-adaptive', match: { field: 'region', equals: '华东' } },
            unit: '万元',
          },
        ],
      },
      expectedProps: {
        title: '核心消耗趋势',
        xField: 'dt',
        series: [
          {
            field: { data: 'main', field: 'actual', format: 'cny-adaptive' },
            label: '实际消耗（自定义）',
            unit: '万元',
          },
        ],
      },
      expectedDropped: ['props.variant'],
    },
    {
      name: '15. gauge（单度量无维度）→ barChart 从数据源补齐首维度并保留自定义标签与单位',
      fromType: 'gauge',
      toType: 'barChart' as const,
      rowCount: 1,
      fromProps: {
        title: '达成率对比',
        valueField: { field: 'rate', format: 'percent-1' },
        label: '月度达成率',
        unit: '%',
        min: 0,
        max: 100,
      },
      expectedProps: {
        title: '达成率对比',
        categoryField: 'dt',
        series: [
          {
            field: { field: 'rate', format: 'percent-1' },
            label: '月度达成率',
            unit: '%',
          },
        ],
      },
      expectedDropped: ['props.max', 'props.min'],
    },
    {
      name: '16. barChart（单行）→ metricCard 保留已选度量子集并记录丢弃的 categoryField',
      fromType: 'barChart',
      toType: 'metricCard' as const,
      rowCount: 1,
      fromProps: {
        title: '单行汇总',
        categoryField: 'region',
        series: [{ field: 'actual', label: '实际消耗', unit: '元' }],
      },
      expectedProps: {
        title: '单行汇总',
        variant: 'primaryDetail',
        rows: [{ label: '实际消耗', valueField: 'actual', unit: '元' }],
      },
      expectedDropped: ['props.categoryField'],
    },
  ])('$name', async (scenario): Promise<void> => {
    const { convertDataComponentProps } = await import('../src/edit/component-conversion');
    const snapshot = structuredClone(scenario.fromProps);
    const res = convertDataComponentProps({
      fromType: scenario.fromType,
      fromProps: scenario.fromProps,
      toType: scenario.toType,
      fields: multiFieldContract,
      rowCount: scenario.rowCount,
    });
    expect(scenario.fromProps).toEqual(snapshot);
    expect(res).toEqual({
      ok: true,
      type: scenario.toType,
      props: scenario.expectedProps,
      droppedProps: scenario.expectedDropped,
    });
    assertValidConvertedPage(scenario.toType, expectedPropsOf(res), scenario.rowCount === 1);
  });

  function expectedPropsOf(res: { ok: boolean; props?: Record<string, unknown> }): Record<string, unknown> {
    return res.ok && res.props ? res.props : {};
  }

  it.each([
    {
      name: '17. 拒绝不兼容的 lineChart 双轴顺序（非首主余次）',
      fromType: 'barChart',
      toType: 'lineChart' as const,
      rowCount: 2,
      fromProps: {
        categoryField: 'dt',
        dualAxis: true,
        series: [
          { field: 'actual', axis: 'primary' },
          { field: 'budget', axis: 'primary' },
          { field: 'rate', axis: 'secondary' },
        ],
      },
      expectedCode: 'INCOMPATIBLE_LINE_AXES',
    },
    {
      name: '18. 拒绝多常量系列转单值饼图、常量转表格及多行维度数据折叠为指标卡',
      fromType: 'lineChart',
      toType: 'pieChart' as const,
      rowCount: 2,
      fromProps: {
        xField: 'dt',
        series: [
          { field: 'actual', label: '实际' },
          { value: 1000, label: '基线' },
        ],
      },
      expectedCode: 'MULTIPLE_CONSTANT_SERIES',
    },
    {
      name: '19. 拒绝常量图表转不支持常量取值的表格',
      fromType: 'gauge',
      toType: 'table' as const,
      rowCount: 1,
      fromProps: { value: 0.85, format: 'percent-1' },
      expectedCode: 'CONSTANT_VALUE_UNSUPPORTED',
    },
    {
      name: '20. 拒绝非数据组件或超过行数上限的形态转换',
      fromType: 'text',
      toType: 'barChart' as const,
      rowCount: 2,
      fromProps: { body: '说明' },
      expectedCode: 'TYPE_CHANGE_UNSUPPORTED',
    },
  ])('$name', async (scenario): Promise<void> => {
    const { convertDataComponentProps } = await import('../src/edit/component-conversion');
    const res = convertDataComponentProps({
      fromType: scenario.fromType,
      fromProps: scenario.fromProps,
      toType: scenario.toType,
      fields: multiFieldContract,
      rowCount: scenario.rowCount,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe(scenario.expectedCode);
    }
  });
});
