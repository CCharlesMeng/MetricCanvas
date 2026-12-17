interface PropertyComponentFixture {
  id: string;
  type: string;
  layout: { span: number };
  data?: { main: string };
  props: Record<string, unknown> & {
    title: string;
    actions?: Array<{ on: string; navigate: { href: string } }>;
  };
}

interface PropertyPage {
  schemaVersion: string;
  id: string;
  layout: string;
  dataSources: {
    data: {
      fields: Record<
        'category' | 'value' | 'delta',
        { type: string; role: string; nullable: boolean }
      >;
      source: { type: string; rows: Array<{ category: string; value: number; delta: number }> };
    };
  };
  sections: Array<{
    id: string;
    components: PropertyComponentFixture[];
  }>;
}

const PROPERTY_DATA = { main: 'data' };
const PROPERTY_LAYOUT = { span: 12 };
const PROPERTY_ACTIONS = [{ on: 'click', navigate: { href: 'https://example.com/details' } }];

function buildHeaderAndMetricComponents(): PropertyComponentFixture[] {
  return [
    {
      id: 'header',
      type: 'reportHeader',
      layout: PROPERTY_LAYOUT,
      props: {
        title: '属性测试报告',
        subtitle: '原副标题',
        badge: '原徽标',
        tags: ['原标签'],
        asOf: { label: '截至', value: '2026-09' },
        decoration: 'shortBar',
      },
    },
    {
      id: 'metric',
      type: 'metricCard',
      layout: PROPERTY_LAYOUT,
      data: PROPERTY_DATA,
      props: {
        title: '指标属性',
        rows: [
          {
            label: '销售',
            context: '本月',
            valueField: { data: 'main', field: 'value', format: 'compact-yi-1' },
            unit: '元',
            changes: [{ label: '同比', field: 'delta', tone: 'positive' }],
          },
        ],
        secondaryRows: [{ label: '辅助', valueField: 'delta' }],
        showTrendArrows: true,
        actions: PROPERTY_ACTIONS,
      },
    },
  ];
}

function buildChartComponents(): PropertyComponentFixture[] {
  return [
    {
      id: 'bar',
      type: 'barChart',
      layout: PROPERTY_LAYOUT,
      data: PROPERTY_DATA,
      props: {
        title: '柱状属性',
        categoryField: 'category',
        series: [{ field: 'value', label: '金额', role: 'actual', stackOrder: 1 }],
        dualAxis: true,
        actions: PROPERTY_ACTIONS,
      },
    },
    {
      id: 'line',
      type: 'lineChart',
      layout: PROPERTY_LAYOUT,
      data: PROPERTY_DATA,
      props: {
        title: '折线属性',
        xField: 'category',
        series: [{ field: 'value', label: '趋势' }],
        stacked: true,
        actions: PROPERTY_ACTIONS,
      },
    },
    {
      id: 'pie',
      type: 'pieChart',
      layout: PROPERTY_LAYOUT,
      data: PROPERTY_DATA,
      props: {
        title: '饼图属性',
        categoryField: 'category',
        valueField: 'value',
        ring: '40%',
        actions: PROPERTY_ACTIONS,
      },
    },
  ];
}

function buildTableComponent(): PropertyComponentFixture {
  return {
    id: 'table',
    type: 'table',
    layout: PROPERTY_LAYOUT,
    data: PROPERTY_DATA,
    props: {
      title: '表格属性',
      subtitle: '表格说明',
      columns: [
        {
          kind: 'group',
          id: 'group',
          title: '分组',
          children: [
            { field: 'category', title: '类别', sortable: true },
            {
              field: 'value',
              title: '金额',
              width: 120,
              align: 'right',
              visual: 'signed',
            },
          ],
        },
      ],
      pagination: { mode: 'local', pageSize: 10 },
      actions: PROPERTY_ACTIONS,
    },
  };
}

export function propertyFixture(): PropertyPage {
  return {
    schemaVersion: '6.5',
    id: 'properties-page',
    layout: 'report',
    dataSources: {
      data: {
        fields: {
          category: { type: 'string', role: 'dimension', nullable: false },
          value: { type: 'number', role: 'measure', nullable: false },
          delta: { type: 'number', role: 'measure', nullable: false },
        },
        source: { type: 'inline', rows: [{ category: '甲', value: 120, delta: 3 }] },
      },
    },
    sections: [
      {
        id: 's',
        components: [
          ...buildHeaderAndMetricComponents(),
          ...buildChartComponents(),
          buildTableComponent(),
        ],
      },
    ],
  };
}
