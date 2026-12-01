import type { DataTopic } from './catalog';

export interface DataFeature {
  id: string;
  topic: DataTopic;
  title: string;
  description: string;
  /** Scene supplies the trusted environment and cross-page group; pages demonstrate this specific function. */
  examples: { scene: string; pages: string[] }[];
}

export const dataFeatures: readonly DataFeature[] = [
  { id: 'inline-data', topic: 'sources', title: '内联数据', description: '在页面文档中提供静态记录，并绑定到展示组件。',
    examples: [{ scene: 'foundations', pages: ['component-foundations'] }, { scene: 'export', pages: ['table-toolbar-demo'] }] },
  { id: 'query-fields', topic: 'sources', title: '查询定义与字段绑定', description: '查看查询输出字段怎样供给指标、图表和明细。',
    examples: [{ scene: 'ioc-header', pages: ['ioc-header-demo'] }, { scene: 'report-time', pages: ['report-date-filter-example'] }] },
  { id: 'query-modes', topic: 'sources', title: '按条件切换查询', description: '同一组消费者随业务选项切换查询，保持输出字段一致。',
    examples: [{ scene: 'local-filter', pages: ['query-mode-chart-demo'] }] },
  { id: 'time-range', topic: 'conditions', title: '时间范围筛选', description: '将已应用时间绑定到查询；比较看板期间与报表时间范围。',
    examples: [{ scene: 'report-time', pages: ['dashboard-period-filter', 'report-date-filter-example'] }, { scene: 'time-conditions', pages: ['ioc-header-overview-demo', 'ioc-header-detail-demo'] }] },
  { id: 'date-grain', topic: 'conditions', title: '日、月、周切换', description: '切换日期粒度，并核对完整期间与查询范围。',
    examples: [{ scene: 'time-conditions', pages: ['ioc-header-time-modes-demo'] }] },
  { id: 'month-set', topic: 'conditions', title: '不连续月份', description: '选择多个离散月份，结果不包含中间未选择的月份。',
    examples: [{ scene: 'time-conditions', pages: ['ioc-header-month-set-demo'] }, { scene: 'ioc-header', pages: ['ioc-header-months'] }] },
  { id: 'time-presets', topic: 'conditions', title: '快捷期间', description: '使用快捷期间后核对实际应用的日期边界。',
    examples: [{ scene: 'time-conditions', pages: ['ioc-header-time-presets-demo'] }] },
  { id: 'available-period', topic: 'conditions', title: '可用数据期与日历边界', description: '候选时间和可信数据期约束查询，未绑定的来源保持独立。',
    examples: [{ scene: 'time-conditions', pages: ['ioc-header-availability-demo', 'ioc-header-calendar-window-demo'] }] },
  { id: 'dimension-options', topic: 'conditions', title: '单选、多选与勾选', description: '选择维度候选，核对已应用值、停用项和不限语义。',
    examples: [{ scene: 'business-conditions', pages: ['ioc-header-business-options-demo', 'ioc-header-business-detail-demo'] }, { scene: 'ioc-header', pages: ['ioc-header-models', 'ioc-header-groups', 'ioc-header-incentives', 'ioc-header-business'] }] },
  { id: 'hierarchical-filter', topic: 'conditions', title: '层级维度筛选', description: '按地区部、代表处等层级筛选，核对取值与层级对应的查询。',
    examples: [{ scene: 'business-conditions', pages: ['ioc-header-business-tree-demo'] }, { scene: 'charts', pages: ['region-map'] }] },
  { id: 'dependent-options', topic: 'conditions', title: '上下级候选联动', description: '更改上级条件后清理下级选择，并等待新候选就绪。',
    examples: [{ scene: 'business-conditions', pages: ['ioc-header-dense-filter-demo'] }, { scene: 'ioc-header', pages: ['ioc-header-inputs', 'ioc-header-unconfigured'] }] },
  { id: 'currency-range', topic: 'conditions', title: '币种与金额范围', description: '切换币种后重选金额范围，比较查询基本单位与显示单位。',
    examples: [{ scene: 'business-conditions', pages: ['ioc-header-currency-demo'] }, { scene: 'ioc-header', pages: ['ioc-header-currency'] }] },
  { id: 'local-query-filter', topic: 'conditions', title: '局部筛选与查询订阅', description: '筛选只更新显式订阅的查询，其他来源保持不变。',
    examples: [{ scene: 'local-filter', pages: ['filter-group-page', 'filter-group-parallel-selects', 'filter-group-state-page'] }, { scene: 'charts', pages: ['chart-local-filter-page'] }, { scene: 'containers', pages: ['tab-mixed-content-report'] }] },
  { id: 'shared-source', topic: 'relationships', title: '共享数据源', description: '多个组件消费同一份记录或查询结果，观察共同刷新。',
    examples: [{ scene: 'foundations', pages: ['component-foundations'] }, { scene: 'local-filter', pages: ['query-mode-chart-demo'] }, { scene: 'export', pages: ['table-toolbar-demo'] }] },
  { id: 'keyed-join', topic: 'relationships', title: '按键补列', description: '通过关联键组合多个查询的列，再进行全局结果处理。',
    examples: [{ scene: 'multiple-sources', pages: ['multi-query-table', 'record-join-demo'] }] },
  { id: 'ordered-merge', topic: 'relationships', title: '多来源有序合并', description: '用 pagedUnion 显式映射字段、保留重复记录，并整体排序、计数和分页；模拟接口验证。',
    examples: [{ scene: 'multiple-sources', pages: ['multi-source-table', 'decision-opinion-details'] }] },
  { id: 'result-cascade', topic: 'relationships', title: '查询结果驱动下游查询', description: '从当前查询窗口提取项目，再按独立条件查询评估明细。',
    examples: [{ scene: 'query-results', pages: ['query-result-where-page'] }] },
  { id: 'parent-child', topic: 'relationships', title: '父行与子记录关联', description: '按父行关联内联明细或按需查询的子记录。',
    examples: [{ scene: 'child-records', pages: ['table-row-expansion-inline', 'table-row-expansion-query', 'table-hierarchy-selection'] }] },
  { id: 'selection-linkage', topic: 'interactions', title: '点击记录联动查询', description: '选择记录写入筛选，只有绑定下游重新查询。',
    examples: [{ scene: 'record-selection', pages: ['table-cell-selection'] }, { scene: 'ioc-header', pages: ['ioc-header-selection'] }] },
  { id: 'detail-overlay', topic: 'interactions', title: '详情弹窗与抽屉', description: '从指标或表格打开已有快照的详情，包括空结果。',
    examples: [{ scene: 'record-detail', pages: ['table-detail-overlay'] }] },
  { id: 'row-expansion', topic: 'interactions', title: '行展开查明细', description: '展开不同父行，检查子表的查询、分页和折叠生命周期。',
    examples: [{ scene: 'child-records', pages: ['table-row-expansion-inline', 'table-row-expansion-query', 'table-hierarchy-selection'] }] },
  { id: 'tab-query', topic: 'interactions', title: 'Tab 切换与取数', description: '切换内容面板，观察查询激活与已访问内容保留。',
    examples: [{ scene: 'containers', pages: ['tab-mixed-content', 'tab-mixed-content-report'] }] },
  { id: 'conditional-visibility', topic: 'interactions', title: '条件显隐', description: '筛选控制分区、组件和行的显示，核对父容器与导出结果。',
    examples: [{ scene: 'visibility', pages: ['page-visibility-region-linkage', 'page-visibility-report'] }] },
  { id: 'permission-facts', topic: 'interactions', title: '权限与事实就绪状态', description: '通过本地模拟输入检查允许、拒绝、等待和错误时的显示资格。',
    examples: [{ scene: 'visibility', pages: ['page-visibility-inputs'] }] },
  { id: 'search', topic: 'results', title: '字段切换与包含匹配', description: '选择搜索字段，输入部分名称或编码，查看包含匹配结果。',
    examples: [{ scene: 'table-search', pages: ['table-search-options-demo'] }, { scene: 'export', pages: ['table-toolbar-demo'] }] },
  { id: 'column-filter', topic: 'results', title: '列候选与范围筛选', description: '搜索候选、选择取值或数值范围，核对多列联动及失配已选值。',
    examples: [{ scene: 'table-search', pages: ['table-column-candidates'] }, { scene: 'multiple-sources', pages: ['multi-source-table', 'decision-opinion-details'] }] },
  { id: 'sort-page', topic: 'results', title: '排序与分页', description: '改变排序、页码与每页条数，核对全局顺序和结果总数。',
    examples: [{ scene: 'table-presentation', pages: ['table-tiny-os'] }, { scene: 'multiple-sources', pages: ['multi-query-table', 'decision-opinion-details'] }, { scene: 'query-results', pages: ['query-result-where-page'] }] },
  { id: 'result-window', topic: 'results', title: '当前窗口与完整结果', description: '区分当前查询页、下游窗口与完整匹配结果的处理范围。',
    examples: [{ scene: 'query-results', pages: ['query-result-where-page'] }, { scene: 'multiple-sources', pages: ['multi-query-table'] }] },
  { id: 'missing-values', topic: 'results', title: '缺失值与真实零', description: '查询非法数值显示为缺失，真实零保留；缺省表格单元格不触发操作。',
    examples: [{ scene: 'query-results', pages: ['query-numeric-tolerance'] }, { scene: 'table-presentation', pages: ['table-missing-cell-actions'] }] },
  { id: 'cross-page', topic: 'output', title: '跨页传值', description: '显式传递来源条件与行字段，查看目标页接收的页面参数。',
    examples: [{ scene: 'navigation', pages: ['ioc-header-navigation-source-demo', 'ioc-header-navigation-list-demo', 'ioc-header-navigation-detail-demo', 'ioc-content-navigation', 'tab-url-source', 'tab-url-initialization', 'demo', 'sales-detail'] }] },
  { id: 'url-state', topic: 'output', title: 'URL 初始化与状态恢复', description: '从 URL 恢复筛选或选中 Tab；导航参数与运行页面查询串保持隔离。',
    examples: [{ scene: 'local-filter', pages: ['filter-group-page', 'query-mode-chart-demo'] }, { scene: 'containers', pages: ['tab-url-initialization'] }] },
  { id: 'excel', topic: 'output', title: 'Excel 导出', description: '导出已应用搜索和筛选下的完整匹配行，核对当前分页与导出范围。',
    examples: [{ scene: 'export', pages: ['table-toolbar-demo'] }, { scene: 'table-presentation', pages: ['table-row-number'] }] },
  { id: 'pdf', topic: 'output', title: 'PDF 导出', description: '按当前条件输出整份报表，核对内容与分页。',
    examples: [{ scene: 'export', pages: ['report-pdf-export'] }, { scene: 'visibility', pages: ['page-visibility-report'] }] },
  { id: 'png', topic: 'output', title: 'PNG 导出与长内容', description: '导出整页图片，比较长报表与缩放回退边界。',
    examples: [{ scene: 'export', pages: ['report-png-export', 'report-png-long-export', 'report-export-scale-fallback'] }] },
  { id: 'ai-summary', topic: 'output', title: 'AI 总结', description: '使用显式关联数据生成总结，观察请求与缓存边界。',
    examples: [{ scene: 'summary', pages: ['report-ai-summary'] }] },
  { id: 'golden-l1-dashboard', topic: 'sources', title: 'L1 黄金标准（Dashboard）', description: '复用 authoring-governance 唯一真源的 6.143 Dashboard 黄金示例。',
    examples: [
      { scene: 'golden-dashboard-tables', pages: ['golden-dashboard-detail-table', 'golden-multi-object-paged-union', 'golden-multi-slot-pinned-table'] },
      { scene: 'golden-dashboard-charts', pages: ['golden-dashboard-charts-and-filters', 'golden-dashboard-ioc-overview'] },
      { scene: 'golden-dashboard-metrics-and-maps', pages: ['golden-dashboard-period-comparison', 'golden-dashboard-line-gauge-kv', 'golden-dashboard-map-and-ranking'] }
    ] },
  { id: 'golden-l1-report', topic: 'output', title: 'L1 黄金标准（Report）', description: '复用 authoring-governance 唯一真源的 2 份 6.143 Report 黄金示例。',
    examples: [
      { scene: 'golden-report-overview', pages: ['golden-report-business-overview', 'golden-report-comparison-ranking'] }
    ] }
];
