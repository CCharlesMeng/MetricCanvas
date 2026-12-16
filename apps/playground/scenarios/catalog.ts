import type { PlaygroundComponentType } from './components';

export type ComponentType = PlaygroundComponentType;
export type DataTopic =
  | 'sources'
  | 'conditions'
  | 'relationships'
  | 'interactions'
  | 'results'
  | 'output';
export type LayoutTopic = 'dashboard' | 'report' | 'sections' | 'containers';
export interface Scene {
  id: string;
  title: string;
  owner: `components/${ComponentType}` | `data/${DataTopic}` | `layouts/${LayoutTopic}`;
  components: ComponentType[];
  topics: DataTopic[];
  layouts?: LayoutTopic[];
  pages: string[];
  question: string;
  isolateComponents?: boolean;
}

/** Only recommended learning scenarios need an index. Page discovery remains automatic. */
export const scenes: readonly Scene[] = [
  {
    id: 'table-presentation',
    title: '表格呈现、表头与序号',
    owner: 'components/table',
    components: ['table'],
    topics: ['results'],
    pages: ['table-presentation-and-columns', 'golden-dashboard-detail-table'],
    question: '怎样组织列、合并表头，并保持排序后的序号与导出一致？',
  },
  {
    id: 'table-search',
    title: '表格搜索与列筛选',
    owner: 'components/table',
    components: ['table'],
    topics: ['results', 'conditions'],
    pages: ['table-search-and-filters'],
    question: '按哪个字段查找？候选搜索和表格过滤分别影响什么？',
  },
  {
    id: 'record-selection',
    title: '点击记录联动下游数据',
    owner: 'data/interactions',
    components: ['table'],
    topics: ['interactions', 'conditions'],
    pages: ['ioc-header-layout-and-selection', 'table-hierarchy-and-expansion'],
    question: '点击区域写入什么筛选，下游哪些查询重新执行？',
  },
  {
    id: 'record-detail',
    title: '打开记录详情',
    owner: 'data/interactions',
    components: ['table', 'metricCard'],
    topics: ['interactions', 'relationships'],
    pages: ['table-hierarchy-and-expansion', 'golden-dashboard-ioc-overview'],
    question: '详情来自当前快照还是独立查询，空结果怎样呈现？',
  },
  {
    id: 'child-records',
    title: '展开父行关联明细',
    owner: 'components/table',
    components: ['table'],
    topics: ['interactions', 'relationships'],
    pages: ['table-hierarchy-and-expansion'],
    question: '父行怎样关联子记录？不同父行的分页和查询是否独立？',
  },
  {
    id: 'multiple-sources',
    title: '多查询组合与全局结果',
    owner: 'data/relationships',
    components: ['table'],
    topics: ['relationships', 'results'],
    pages: [
      'table-joins-union-and-recovery',
      'golden-multi-metric-paged-join',
      'golden-multi-metric-record-join',
      'golden-multi-object-paged-union',
      'golden-multi-slot-pinned-table',
    ],
    question: '按键补列与逐行拼接有什么区别，排序和分页覆盖哪份结果？',
  },
  {
    id: 'ioc-header',
    title: '页面级筛选与 IOC 页头',
    owner: 'components/iocHeader',
    components: ['iocHeader'],
    topics: ['conditions', 'sources'],
    pages: [
      'ioc-header-controls-and-map',
      'ioc-header-layout-and-selection',
      'ioc-header-office-drill-and-title-link',
      'golden-dashboard-ioc-overview',
      'ioc-project-overview',
    ],
    question: '页面级条件如何影响业务查询，候选缺失时哪些查询等待？',
  },
  {
    id: 'time-conditions',
    title: '期间、候选与可信数据期',
    owner: 'data/conditions',
    components: [],
    topics: ['conditions'],
    pages: ['filters-period-and-finalization', 'filters-ioc-async-preparation'],
    question: '时间控件、已应用期间、候选与查询口径怎样对应？',
  },
  {
    id: 'business-conditions',
    title: '业务候选、层级与金额',
    owner: 'data/conditions',
    components: [],
    topics: ['conditions'],
    pages: ['filters-key-office', 'ioc-header-controls-and-map'],
    question: '候选、层级代码、币种与金额范围怎样进入查询？',
  },
  {
    id: 'report-time',
    title: '报告页头与时间联动',
    owner: 'components/reportHeader',
    components: ['reportHeader'],
    topics: ['conditions', 'sources'],
    layouts: ['report'],
    pages: ['report-filters-and-queries'],
    question: '报告标题和查询怎样消费同一份已应用时间？',
  },
  {
    id: 'local-filter',
    title: '局部筛选驱动多个消费者',
    owner: 'data/conditions',
    components: ['filterGroup', 'compositeCard', 'lineChart', 'metricCard', 'table'],
    topics: ['conditions', 'interactions', 'relationships'],
    pages: ['filters-controls-exclusions-and-visibility', 'layout-cards-tabs-and-i18n'],
    question: '局部条件怎样影响图表和指标，未订阅的来源为什么保持不变？',
  },
  {
    id: 'visibility',
    title: '条件显隐与操作资格',
    owner: 'data/conditions',
    components: ['button'],
    topics: ['conditions', 'interactions'],
    pages: ['filters-controls-exclusions-and-visibility', 'navigation-target-capabilities'],
    question: '条件如何控制显示和操作，权限事实未就绪时会发生什么？',
  },
  {
    id: 'charts',
    title: '图表字段与高级呈现',
    owner: 'components/barChart',
    components: ['barChart', 'lineChart', 'pieChart', 'mapChart'],
    topics: ['sources'],
    pages: ['charts-presentation-and-series', 'layout-cards-tabs-and-i18n'],
    question: '类别、时间与度量怎样绑定，呈现设置是否改变数据语义？',
  },
  {
    id: 'metric-values',
    title: '指标格式与构成关系',
    owner: 'components/metricCard',
    components: ['metricCard'],
    topics: ['sources', 'relationships'],
    pages: [
      'layout-cards-tabs-and-i18n',
      'data-formats-and-compute',
      'golden-dashboard-period-comparison',
    ],
    question: '指标展示格式与数值口径怎样区分，构成关系怎样呈现？',
  },
  {
    id: 'containers',
    title: 'Tab 与组合卡组织内容',
    owner: 'components/tabContainer',
    components: ['tabContainer', 'compositeCard'],
    topics: ['interactions', 'relationships'],
    layouts: ['containers', 'dashboard', 'report'],
    pages: ['layout-cards-tabs-and-i18n', 'report-filters-and-queries'],
    question: '组件如何组合，切换 Tab 何时查询，访问过的面板怎样保留？',
  },
  {
    id: 'export',
    title: '导出当前条件下的结果',
    owner: 'data/output',
    components: ['reportHeader', 'table'],
    topics: ['output', 'results'],
    layouts: ['report'],
    pages: [
      'report-ai-summary-and-export',
      'report-filters-and-queries',
      'golden-report-business-overview',
    ],
    question: 'Excel 完整匹配结果与报告整页输出分别包含什么？',
  },
  {
    id: 'summary',
    title: '基于关联数据生成 AI 总结',
    owner: 'components/aiSummary',
    components: ['aiSummary'],
    topics: ['output', 'relationships'],
    layouts: ['report'],
    pages: [
      'report-ai-summary-and-export',
      'report-filters-and-queries',
      'golden-report-business-overview',
    ],
    question: '总结使用哪些数据，切换条件后的请求和缓存怎样处理？',
  },
  {
    id: 'query-results',
    title: '查询窗口与结果处理',
    owner: 'data/results',
    components: ['table', 'metricCard', 'barChart'],
    topics: ['results', 'sources'],
    pages: ['query-execution-and-objects', 'data-formats-and-compute'],
    question: '结果过滤消费当前窗口还是完整行集，非法数值怎样处理？',
  },
  {
    id: 'navigation',
    title: '跨页传值与 URL 初始化',
    owner: 'data/output',
    components: ['text'],
    topics: ['output', 'interactions'],
    pages: [
      'navigation-source-capabilities',
      'navigation-target-capabilities',
      'navigation-url-input-cleanup',
      'filters-region-url-and-back-hidden',
      'ioc-header-office-drill-and-title-link',
    ],
    question: '哪些条件被显式传递，目标页怎样恢复，来源状态是否受影响？',
  },
  {
    id: 'headings',
    title: '布局形态与分区标题',
    owner: 'layouts/sections',
    components: ['text'],
    topics: [],
    layouts: ['dashboard', 'report', 'sections'],
    pages: ['layout-cards-tabs-and-i18n', 'report-filters-and-queries', 'mc-content-layout-demo'],
    question: '页面外框、分区容器和组件标题各自控制哪一层？',
  },
  {
    id: 'foundations',
    title: '基础组件与共享内联数据',
    owner: 'data/sources',
    components: [
      'gauge',
      'rankingCard',
      'rankingDetailCard',
      'keyValuePanel',
      'categoryBreakdown',
      'fieldText',
    ],
    topics: ['sources', 'relationships'],
    layouts: ['dashboard', 'sections'],
    isolateComponents: true,
    pages: ['layout-cards-tabs-and-i18n'],
    question: '同一份内联记录怎样供给排行、分类明细、信息面板与长文本？',
  },
  {
    id: 'golden-dashboard-tables',
    title: 'L1 黄金示例：看板表格与多源拼接',
    owner: 'components/table',
    components: ['iocHeader', 'table'],
    topics: ['results', 'relationships'],
    layouts: ['dashboard'],
    pages: [
      'golden-dashboard-detail-table',
      'golden-multi-metric-paged-join',
      'golden-multi-metric-record-join',
      'golden-multi-object-paged-union',
      'golden-multi-slot-pinned-table',
    ],
    question: 'L1 治理单表、横向/一对多关联、纵向合并与置顶汇总的标准协议怎样组织？',
  },
  {
    id: 'golden-dashboard-charts',
    title: 'L1 黄金示例：看板总览与图表筛选',
    owner: 'layouts/dashboard',
    components: ['iocHeader', 'barChart'],
    topics: ['conditions', 'sources'],
    layouts: ['dashboard'],
    pages: ['golden-dashboard-charts-and-filters', 'golden-dashboard-ioc-overview'],
    question: '看板总览、组合卡指标切换与柱饼图表联动在最新 6.143 协议下的标准写法？',
  },
  {
    id: 'golden-dashboard-metrics-and-maps',
    title: 'L1 黄金示例：看板指标、仪表与地图排行',
    owner: 'layouts/dashboard',
    components: ['iocHeader'],
    topics: ['sources', 'conditions'],
    layouts: ['dashboard'],
    pages: [
      'golden-dashboard-period-comparison',
      'golden-dashboard-line-gauge-kv',
      'golden-dashboard-map-and-ranking',
    ],
    question: '同环比指标、折线仪表属性组与地图/排行联动在看板中怎样标准声明？',
  },
  {
    id: 'golden-report-overview',
    title: 'L1 黄金示例：Report 经营总结与对比排行',
    owner: 'layouts/report',
    components: ['reportHeader'],
    topics: ['output', 'sources'],
    layouts: ['report'],
    pages: ['golden-report-business-overview', 'golden-report-comparison-ranking'],
    question: 'Report 定宽报告页头导出、AI 总结与排名对比在最新协议下怎样标准表达？',
  },
];

export const pageSearchInputs: Readonly<Record<string, string>> = {
  'filters-region-url-and-back-hidden':
    'entity=合成对象&region-dept=中国地区部&rep-office=上海代表处',
  'navigation-target-capabilities':
    'project-id=P-001&project-name=示例项目甲&origin=专题直接入口&month=2026-09',
};

export const sceneCompanions: Readonly<Record<string, Array<{ title: string; href: string }>>> = {};
