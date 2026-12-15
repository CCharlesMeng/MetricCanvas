import type { DataTopic } from './catalog';

export interface DataFeature {
  id: string;
  topic: DataTopic;
  title: string;
  description: string;
  /** Scene supplies the trusted environment and cross-page group; pages demonstrate this specific function. */
  examples: Array<{ scene: string; pages: string[] }>;
}

export const dataFeatures: readonly DataFeature[] = [
  {
    id: 'inline-data',
    topic: 'sources',
    title: '内联数据',
    description: '在页面文档中提供静态记录，并绑定到展示组件。',
    examples: [
      { scene: 'foundations', pages: ['layout-cards-tabs-and-i18n'] },
      { scene: 'headings', pages: ['mc-content-layout-demo'] },
    ],
  },
  {
    id: 'query-fields',
    topic: 'sources',
    title: '查询定义与字段绑定',
    description: '查看查询输出字段怎样供给指标、图表和明细。',
    examples: [
      { scene: 'ioc-header', pages: ['ioc-header-controls-and-map'] },
      { scene: 'report-time', pages: ['report-filters-and-queries'] },
    ],
  },
  {
    id: 'query-modes',
    topic: 'sources',
    title: '按条件切换查询',
    description: '同一组消费者随业务选项切换查询，保持输出字段一致。',
    examples: [{ scene: 'local-filter', pages: ['filters-controls-exclusions-and-visibility'] }],
  },
  {
    id: 'time-range',
    topic: 'conditions',
    title: '时间范围筛选',
    description: '将已应用时间绑定到查询；比较看板期间与报表时间范围。',
    examples: [
      { scene: 'report-time', pages: ['report-filters-and-queries'] },
      { scene: 'time-conditions', pages: ['filters-period-and-finalization'] },
    ],
  },
  {
    id: 'available-period',
    topic: 'conditions',
    title: '可用数据期与日历边界',
    description: '候选时间和可信数据期约束查询，未绑定的来源保持独立。',
    examples: [{ scene: 'time-conditions', pages: ['filters-ioc-async-preparation'] }],
  },
  {
    id: 'hierarchical-filter',
    topic: 'conditions',
    title: '层级维度筛选',
    description: '按地区部、代表处等层级筛选，核对取值与层级对应的查询。',
    examples: [
      {
        scene: 'business-conditions',
        pages: ['filters-key-office', 'ioc-header-controls-and-map'],
      },
    ],
  },
  {
    id: 'local-query-filter',
    topic: 'conditions',
    title: '局部筛选与查询订阅',
    description: '筛选只更新显式订阅的查询，其他来源保持不变。',
    examples: [
      { scene: 'local-filter', pages: ['filters-controls-exclusions-and-visibility'] },
      { scene: 'charts', pages: ['charts-presentation-and-series'] },
    ],
  },
  {
    id: 'shared-source',
    topic: 'relationships',
    title: '共享数据源',
    description: '多个组件消费同一份记录或查询结果，观察共同刷新。',
    examples: [
      { scene: 'foundations', pages: ['layout-cards-tabs-and-i18n'] },
      { scene: 'local-filter', pages: ['filters-controls-exclusions-and-visibility'] },
    ],
  },
  {
    id: 'keyed-join',
    topic: 'relationships',
    title: '按键补列',
    description: '通过关联键组合多个查询的列，再进行全局结果处理。',
    examples: [
      {
        scene: 'multiple-sources',
        pages: ['table-joins-union-and-recovery', 'golden-multi-metric-paged-join'],
      },
    ],
  },
  {
    id: 'ordered-merge',
    topic: 'relationships',
    title: '多来源有序合并',
    description: '用 pagedUnion 显式映射字段、保留重复记录，并整体排序、计数和分页；模拟接口验证。',
    examples: [
      {
        scene: 'multiple-sources',
        pages: ['table-joins-union-and-recovery', 'golden-multi-object-paged-union'],
      },
    ],
  },
  {
    id: 'result-cascade',
    topic: 'relationships',
    title: '查询结果驱动下游查询',
    description: '从当前查询窗口提取项目，再按独立条件查询评估明细。',
    examples: [{ scene: 'query-results', pages: ['query-execution-and-objects'] }],
  },
  {
    id: 'parent-child',
    topic: 'relationships',
    title: '父行与子记录关联',
    description: '按父行关联内联明细或按需查询的子记录。',
    examples: [{ scene: 'child-records', pages: ['table-hierarchy-and-expansion'] }],
  },
  {
    id: 'selection-linkage',
    topic: 'interactions',
    title: '点击记录联动查询',
    description: '选择记录写入筛选，只有绑定下游重新查询。',
    examples: [
      {
        scene: 'record-selection',
        pages: ['ioc-header-layout-and-selection', 'table-hierarchy-and-expansion'],
      },
    ],
  },
  {
    id: 'detail-overlay',
    topic: 'interactions',
    title: '详情弹窗与抽屉',
    description: '从指标或表格打开已有快照的详情，包括空结果。',
    examples: [{ scene: 'record-detail', pages: ['table-hierarchy-and-expansion'] }],
  },
  {
    id: 'row-expansion',
    topic: 'interactions',
    title: '行展开查明细',
    description: '展开不同父行，检查子表的查询、分页和折叠生命周期。',
    examples: [{ scene: 'child-records', pages: ['table-hierarchy-and-expansion'] }],
  },
  {
    id: 'tab-query',
    topic: 'interactions',
    title: 'Tab 切换与取数',
    description: '切换内容面板，观察查询激活与已访问内容保留。',
    examples: [
      { scene: 'containers', pages: ['layout-cards-tabs-and-i18n', 'report-filters-and-queries'] },
    ],
  },
  {
    id: 'conditional-visibility',
    topic: 'interactions',
    title: '条件显隐',
    description: '筛选控制分区、组件和行的显示，核对父容器与导出结果。',
    examples: [{ scene: 'visibility', pages: ['filters-controls-exclusions-and-visibility'] }],
  },
  {
    id: 'search',
    topic: 'results',
    title: '字段切换与包含匹配',
    description: '选择搜索字段，输入部分名称或编码，查看包含匹配结果。',
    examples: [{ scene: 'table-search', pages: ['table-search-and-filters'] }],
  },
  {
    id: 'sort-page',
    topic: 'results',
    title: '排序与分页',
    description: '改变排序、页码与每页条数，核对全局顺序和结果总数。',
    examples: [
      { scene: 'table-presentation', pages: ['table-presentation-and-columns'] },
      { scene: 'multiple-sources', pages: ['table-joins-union-and-recovery'] },
    ],
  },
  {
    id: 'missing-values',
    topic: 'results',
    title: '缺失值与真实零',
    description: '查询非法数值显示为缺失，真实零保留；缺省表格单元格不触发操作。',
    examples: [
      { scene: 'query-results', pages: ['query-execution-and-objects'] },
      { scene: 'table-presentation', pages: ['table-presentation-and-columns'] },
    ],
  },
  {
    id: 'cross-page',
    topic: 'output',
    title: '跨页传值',
    description: '显式传递来源条件与行字段，查看目标页接收的页面参数。',
    examples: [
      {
        scene: 'navigation',
        pages: [
          'navigation-source-capabilities',
          'navigation-target-capabilities',
          'filters-region-url-and-back-hidden',
        ],
      },
      { scene: 'export', pages: ['report-filters-and-queries'] },
    ],
  },
  {
    id: 'url-state',
    topic: 'output',
    title: 'URL 初始化与状态恢复',
    description: '从 URL 恢复筛选或选中 Tab；导航参数与运行页面查询串保持隔离。',
    examples: [
      {
        scene: 'navigation',
        pages: ['navigation-url-input-cleanup', 'filters-region-url-and-back-hidden'],
      },
      { scene: 'containers', pages: ['report-filters-and-queries'] },
    ],
  },
  {
    id: 'excel',
    topic: 'output',
    title: 'Excel 导出',
    description: '导出已应用搜索和筛选下的完整匹配行，核对当前分页与导出范围。',
    examples: [
      { scene: 'export', pages: ['report-filters-and-queries'] },
      { scene: 'table-presentation', pages: ['table-presentation-and-columns'] },
    ],
  },
  {
    id: 'pdf',
    topic: 'output',
    title: 'PDF 导出',
    description: '按当前条件输出整份报表，核对内容与分页。',
    examples: [
      { scene: 'export', pages: ['report-ai-summary-and-export', 'report-filters-and-queries'] },
    ],
  },
  {
    id: 'png',
    topic: 'output',
    title: 'PNG 导出与长内容',
    description: '导出整页图片，比较长报表与缩放回退边界。',
    examples: [{ scene: 'export', pages: ['report-ai-summary-and-export'] }],
  },
  {
    id: 'ai-summary',
    topic: 'output',
    title: 'AI 总结',
    description: '使用显式关联数据生成总结，观察请求与缓存边界。',
    examples: [
      { scene: 'summary', pages: ['report-ai-summary-and-export', 'report-filters-and-queries'] },
    ],
  },
  {
    id: 'golden-l1-dashboard',
    topic: 'sources',
    title: 'L1 黄金标准（Dashboard）',
    description: '复用 authoring-governance 唯一真源的 6.143 Dashboard 黄金示例。',
    examples: [
      {
        scene: 'golden-dashboard-tables',
        pages: [
          'golden-dashboard-detail-table',
          'golden-multi-object-paged-union',
          'golden-multi-slot-pinned-table',
        ],
      },
      {
        scene: 'golden-dashboard-charts',
        pages: ['golden-dashboard-charts-and-filters', 'golden-dashboard-ioc-overview'],
      },
      {
        scene: 'golden-dashboard-metrics-and-maps',
        pages: [
          'golden-dashboard-period-comparison',
          'golden-dashboard-line-gauge-kv',
          'golden-dashboard-map-and-ranking',
        ],
      },
    ],
  },
  {
    id: 'golden-l1-report',
    topic: 'output',
    title: 'L1 黄金标准（Report）',
    description: '复用 authoring-governance 唯一真源的 2 份 6.143 Report 黄金示例。',
    examples: [
      {
        scene: 'golden-report-overview',
        pages: ['golden-report-business-overview', 'golden-report-comparison-ranking'],
      },
    ],
  },
];
