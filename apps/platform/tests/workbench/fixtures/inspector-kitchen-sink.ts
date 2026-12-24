import type { ComponentType } from '../../../src/lib/page-bridge';

export interface KitchenSinkComponentTarget {
  readonly id: string;
  readonly type: ComponentType;
  readonly label: string;
}

export const DASHBOARD_KITCHEN_SINK_COMPONENTS: readonly KitchenSinkComponentTarget[] = [
  { id: 'ks-ioc-header', type: 'iocHeader', label: 'IOC 页头' },
  { id: 'ks-metric-card', type: 'metricCard', label: '指标卡' },
  { id: 'ks-bar-chart', type: 'barChart', label: '柱状图' },
  { id: 'ks-line-chart', type: 'lineChart', label: '折线图' },
  { id: 'ks-pie-chart', type: 'pieChart', label: '饼图' },
  { id: 'ks-table', type: 'table', label: '明细表' },
  { id: 'ks-map-chart', type: 'mapChart', label: '地图' },
  { id: 'ks-gauge', type: 'gauge', label: '仪表盘' },
  { id: 'ks-button', type: 'button', label: '按钮' },
  { id: 'ks-filter-group', type: 'filterGroup', label: '独立筛选' },
  { id: 'ks-text', type: 'text', label: '文本' },
  { id: 'ks-field-text', type: 'fieldText', label: '字段长文本' },
  { id: 'ks-tab-container', type: 'tabContainer', label: 'Tab 容器' },
  { id: 'ks-composite-card', type: 'compositeCard', label: '组合卡' },
  { id: 'ks-key-value-panel', type: 'keyValuePanel', label: '信息面板' },
  { id: 'ks-category-breakdown', type: 'categoryBreakdown', label: '分类明细' },
  { id: 'ks-ranking-card', type: 'rankingCard', label: '排行卡' },
  { id: 'ks-ranking-detail-card', type: 'rankingDetailCard', label: '详细排行卡' },
];

export const REPORT_KITCHEN_SINK_COMPONENTS: readonly KitchenSinkComponentTarget[] = [
  { id: 'ks-report-header', type: 'reportHeader', label: '报告页头' },
  { id: 'ks-ai-summary', type: 'aiSummary', label: 'AI 总结' },
];

export const ALL_KITCHEN_SINK_COMPONENT_TYPES: readonly ComponentType[] = [
  ...DASHBOARD_KITCHEN_SINK_COMPONENTS,
  ...REPORT_KITCHEN_SINK_COMPONENTS,
].map((item): ComponentType => item.type);

export const dashboardKitchenSinkDoc: Record<string, unknown> = {
  schemaVersion: '6.153',
  id: 'inspector-kitchen-sink-dashboard',
  layout: 'dashboard',
  meta: {
    title: '全组件检查器体检看板',
    description: '覆盖 18 类看板组件的侧边检查器端到端验证页面',
  },
  filters: [
    {
      id: 'f-region',
      type: 'dimension',
      dimension: 'region',
      label: '代表处',
      options: [
        { value: 'east', label: '华东' },
        { value: 'south', label: '华南' },
      ],
    },
    {
      id: 'f-channel',
      type: 'dimension',
      dimension: 'channel',
      label: '渠道类型',
      default: ['all'],
    },
    {
      id: 'f-segment',
      type: 'dimension',
      dimension: 'segment',
      label: '客户分层',
      default: ['all'],
    },
  ],
  dataSources: {
    'ds-metrics': {
      fields: {
        region: { type: 'string', role: 'dimension', label: '区域', nullable: false },
        month: { type: 'date', role: 'dimension', label: '月份', nullable: false },
        province: { type: 'string', role: 'dimension', label: '省份', nullable: false },
        summary: { type: 'string', role: 'dimension', label: '原因说明', nullable: false },
        amount: { type: 'number', role: 'measure', label: '签约额', nullable: false },
        profit: { type: 'number', role: 'measure', label: '毛利额', nullable: false },
        growth: { type: 'number', role: 'measure', label: '同比增长', nullable: false },
      },
      source: {
        type: 'inline',
        rows: [
          {
            region: '华东',
            month: '2026-06-01',
            province: '上海',
            summary: '重点客户订单集中落地',
            amount: 1280,
            profit: 420,
            growth: 18.5,
          },
          {
            region: '华南',
            month: '2026-07-01',
            province: '广东',
            summary: '伙伴渠道持续放量',
            amount: 960,
            profit: 310,
            growth: 12.4,
          },
        ],
      },
    },
    'ds-bar-dqe': {
      fields: {
        region: {
          queryField: '区域',
          type: 'string',
          role: 'dimension',
          label: '区域',
          nullable: false,
        },
        amount: {
          queryField: '签约额',
          type: 'number',
          role: 'measure',
          label: '签约额',
          nullable: false,
        },
      },
      source: {
        type: 'query',
        initial: {
          capturedAt: '2026-08-13T00:00:00+08:00',
          rows: [
            { 区域: '华东', 签约额: 1280 },
            { 区域: '华南', 签约额: 960 },
          ],
          totalCount: 2,
        },
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['区域'],
                output_metrics: ['签约额'],
                filter: { dims: [], metrics: [] },
                order: {},
              },
            ],
          },
          filterBindings: {
            'f-channel': { target: 'dimension', queryField: '渠道类型' },
            'f-segment': { target: 'dimension', queryField: '客户分层' },
          },
        },
      },
    },
    'ds-single': {
      fields: {
        owner: { type: 'string', role: 'dimension', label: '负责人', nullable: false },
        summary: { type: 'string', role: 'dimension', label: '项目背景', nullable: false },
        amount: { type: 'number', role: 'measure', label: '签约额', nullable: false },
        profit: { type: 'number', role: 'measure', label: '毛利额', nullable: false },
        rate: { type: 'number', role: 'measure', label: '达成率', nullable: false },
      },
      source: {
        type: 'inline',
        rows: [
          {
            owner: '陈明',
            summary: '核心区域全年经营保持稳步提升，重点项目达成率超预期。',
            amount: 2240,
            profit: 730,
            rate: 86,
          },
        ],
      },
    },
  },
  sections: [
    {
      id: 'sec-header',
      container: 'plain',
      components: [
        {
          id: 'ks-ioc-header',
          type: 'iocHeader',
          layout: { span: 12 },
          props: {
            identity: { title: '全组件体检驾驶舱' },
            note: '用于 20 类组件侧边检查器体检',
            components: [
              { id: 'ks-header-filter', type: 'filterControl', props: { filterId: 'f-region' } },
            ],
          },
        },
      ],
    },
    {
      id: 'sec-charts-and-kpi',
      title: '核心指标与图表',
      components: [
        {
          id: 'ks-metric-card',
          type: 'metricCard',
          layout: { span: 4 },
          data: { main: 'ds-metrics' },
          props: {
            title: '核心经营指标卡',
            rows: [{ label: '累计签约额', valueField: 'amount', unit: '万元' }],
          },
        },
        {
          id: 'ks-bar-chart',
          type: 'barChart',
          layout: { span: 4 },
          data: { main: 'ds-bar-dqe' },
          props: {
            title: '区域签约柱状图',
            categoryField: 'region',
            series: [{ field: 'amount', label: '签约额' }],
          },
        },
        {
          id: 'ks-line-chart',
          type: 'lineChart',
          layout: { span: 4 },
          data: { main: 'ds-metrics' },
          props: {
            title: '月度签约趋势图',
            xField: 'month',
            series: [{ field: 'amount', label: '签约额' }],
          },
        },
        {
          id: 'ks-pie-chart',
          type: 'pieChart',
          layout: { span: 4 },
          data: { main: 'ds-metrics' },
          props: {
            title: '区域占比饼图',
            categoryField: 'region',
            valueField: 'amount',
          },
        },
        {
          id: 'ks-map-chart',
          type: 'mapChart',
          layout: { span: 4 },
          data: { main: 'ds-metrics' },
          props: {
            title: '全国区域分布图',
            map: 'china',
            nameField: 'province',
            valueField: 'amount',
          },
        },
        {
          id: 'ks-gauge',
          type: 'gauge',
          layout: { span: 4 },
          data: { main: 'ds-single' },
          props: {
            title: '年度目标达成率',
            valueField: 'rate',
            min: 0,
            max: 100,
            label: '目标达成',
          },
        },
      ],
    },
    {
      id: 'sec-tables-and-rankings',
      title: '明细与排行',
      components: [
        {
          id: 'ks-table',
          type: 'table',
          layout: { span: 6 },
          data: { main: 'ds-metrics' },
          props: {
            title: '区域经营明细表',
            columns: [
              { field: 'region', title: '区域' },
              { field: 'amount', title: '签约额', align: 'right' },
              { field: 'profit', title: '毛利额', align: 'right' },
            ],
          },
        },
        {
          id: 'ks-ranking-card',
          type: 'rankingCard',
          layout: { span: 3 },
          data: { main: 'ds-metrics' },
          props: {
            title: '代表处业绩排行',
            nameField: 'region',
            valueField: 'amount',
            changeField: 'growth',
          },
        },
        {
          id: 'ks-ranking-detail-card',
          type: 'rankingDetailCard',
          layout: { span: 3 },
          data: { main: 'ds-metrics' },
          props: {
            title: '代表处详细排行',
            metricLabel: '签约额',
            tone: 'positive',
            nameField: 'region',
            valueField: 'amount',
            changeField: 'growth',
            descriptionField: 'summary',
          },
        },
        {
          id: 'ks-key-value-panel',
          type: 'keyValuePanel',
          layout: { span: 6 },
          data: { main: 'ds-single' },
          props: {
            title: '经营基础信息面板',
            columns: 2,
            items: [
              { label: '签约总额', field: 'amount', unit: '万元' },
              { label: '毛利总额', field: 'profit', unit: '万元' },
            ],
          },
        },
        {
          id: 'ks-category-breakdown',
          type: 'categoryBreakdown',
          layout: { span: 6 },
          data: { main: 'ds-metrics' },
          props: {
            title: '区域分类明细',
            categoryField: 'region',
            columns: [
              { label: '签约额', field: 'amount' },
              { label: '毛利额', field: 'profit' },
            ],
          },
        },
      ],
    },
    {
      id: 'sec-controls-and-containers',
      title: '文本、交互与容器',
      components: [
        {
          id: 'ks-filter-group',
          type: 'filterGroup',
          layout: { span: 6 },
          props: {
            filterId: 'f-channel',
            display: 'buttons',
            align: 'left',
            options: [
              { label: '全部', value: 'all' },
              { label: '核心', value: 'core' },
            ],
          },
        },
        {
          id: 'ks-button',
          type: 'button',
          layout: { span: 2 },
          props: {
            label: '查看经营归档',
            action: { on: 'click', navigate: { href: '/pages/archive' } },
          },
        },
        {
          id: 'ks-text',
          type: 'text',
          layout: { span: 4 },
          props: {
            title: '口径说明文本',
            body: '本页面全部指标均按合并口径统计。',
          },
        },
        {
          id: 'ks-field-text',
          type: 'fieldText',
          layout: { span: 12 },
          data: { main: 'ds-single' },
          props: {
            title: '项目背景长文本',
            field: 'summary',
            variant: 'plain',
          },
        },
        {
          id: 'ks-tab-container',
          type: 'tabContainer',
          layout: { span: 6 },
          props: {
            title: '多视角页签容器',
            defaultTab: 'tab-overview',
            tabs: [
              {
                id: 'tab-overview',
                label: '经营总览',
                components: [
                  {
                    id: 'ks-tab-overview-text',
                    type: 'text',
                    layout: { span: 12 },
                    props: { title: '总览摘录', body: '经营总览视角说明' },
                  },
                ],
              },
              {
                id: 'tab-detail',
                label: '明细追踪',
                components: [
                  {
                    id: 'ks-tab-detail-text',
                    type: 'text',
                    layout: { span: 12 },
                    props: { title: '追踪摘录', body: '明细追踪视角说明' },
                  },
                ],
              },
            ],
          },
        },
        {
          id: 'ks-composite-card',
          type: 'compositeCard',
          layout: { span: 6 },
          props: {
            title: '综合分析组合卡',
            components: [
              {
                id: 'ks-composite-metric',
                type: 'metricCard',
                layout: { span: 12 },
                data: { main: 'ds-single' },
                props: {
                  title: '组合卡内置指标',
                  rows: [{ label: '签约总额', valueField: 'amount', unit: '万元' }],
                },
              },
            ],
          },
        },
      ],
    },
  ],
};

export const reportKitchenSinkDoc: Record<string, unknown> = {
  schemaVersion: '6.153',
  id: 'inspector-kitchen-sink-report',
  layout: 'report',
  meta: {
    title: '全组件检查器体检报告',
    description: '覆盖 reportHeader 与 aiSummary 的报告侧边检查器验证页面',
  },
  dataSources: {},
  sections: [
    {
      id: 'sec-report-head',
      components: [
        {
          id: 'ks-report-header',
          type: 'reportHeader',
          layout: { span: 12 },
          props: {
            title: '季度经营复盘报告',
            subtitle: '覆盖华东与华南核心区域经营表现',
            badge: '季度报告',
            generatedBy: '经营分析中心',
          },
        },
      ],
    },
    {
      id: 'sec-report-body',
      title: '摘要说明',
      components: [
        {
          id: 'ks-ai-summary',
          type: 'aiSummary',
          layout: { span: 12 },
          props: {
            title: '经营智能总结',
            body: '上半年华东与华南经营稳健增长，重点客户贡献突出。',
          },
        },
        {
          id: 'ks-report-body-text',
          type: 'text',
          layout: { span: 12 },
          props: {
            title: '报告导语',
            body: '本报告用于验证报告页头、智能总结及报告布局下的侧边检查器体验。',
          },
        },
      ],
    },
  ],
};
