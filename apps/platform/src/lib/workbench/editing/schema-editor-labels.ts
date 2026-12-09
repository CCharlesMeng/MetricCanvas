/** Business-friendly Chinese labels for schema-driven property controls & complex fallbacks. */

export const PROP_LABELS: Record<string, string> = {
  subtitle: '副标题',
  badge: '角标文字',
  showTrendArrows: '显示涨跌箭头',
  horizontal: '横向柱状图',
  stacked: '堆叠显示',
  rounded: '圆角柱体',
  showSegmentLabels: '显示数值标签',
  showStackTotalLabels: '显示合计标签',
  smooth: '平滑曲线',
  areaGradient: '面积渐变',
  showPointLabels: '显示数据点数值',
  hideYAxis: '隐藏纵轴',
  ring: '环形内径（如 50%）',
  labelLine: '显示引导线',
  fit: '表格宽度适配',
  height: '固定高度（px）',
  expand: '允许展开全屏',
  bottomFade: '底部渐隐过渡',
  variant: '展示样式',
  titleIcon: '标题图标',
  filterLayout: '筛选区排版',
  dividers: '子模块分隔线',
  map: '地图范围',
  scatter: '标点形态',
  readOnly: '只读模式',
  note: '页头备注',
  content: '正文内容',
  text: '展示文字',
  body: '正文内容',
  align: '对齐方式',
  label: '按钮文字',
  emptyBehavior: '空数据展示',
  dualAxis: '启用双纵轴',
  showLegend: '显示图例',
  max: '最大值',
  min: '最小值',
  compoundCellLayout: '复合列排版',
  rowKey: '行唯一标识列',
  rowKindField: '行类型列',
  mergeBy: '合并相同行依据',
  hierarchyFilter: '关联区域筛选',
  showHeader: '显示表头',
  striped: '斑马纹行底色',
  compact: '紧凑模式',
  promptTemplate: '智能总结提示词',
  filterTable: '联动表格表头筛选',
  followFilters: '跟随表头筛选',
  byMember: '按合并成员汇总',
  additionalData: '附加置顶数据槽',
  sum: '汇总求和',
  ratio: '汇总比率',
};

export const ENUM_LABELS: Record<string, string> = {
  content: '按内容自适应',
  container: '铺满容器宽度',
  left: '左对齐',
  right: '右对齐',
  center: '居中',
  default: '默认',
  showConstants: '保留参考线',
  china: '中国地图',
  world: '全球地图',
  regional: '区域视图',
  point: '普通标点',
  effect: '波纹高亮标点',
  compact: '紧凑卡片',
  projectNorms: '项目规范卡片',
  metricGrid: '指标网格卡片',
  primaryDetail: '主值 + 对比详情',
  regionalOverview: '区域总览风格',
  opportunity: '商机图标',
  tieredManagement: '分层管理图标',
  review: '评审图标',
  toolbar: '左右工具栏排版',
  inline: '单行排版',
  stacked: '双行排版',
  field: '数据列',
  constant: '固定数值',
};

/** Keys handled by dedicated composite UI or common header/layout controls (Tier 2). */
export const TIER2_COMPOSITE_KEYS = new Set([
  'title',
  'columns',
  'series',
  'rows',
  'secondaryRows',
  'exportButtons',
  'pdfExport',
  'pngExport',
  'pinnedTop',
  'filterIds',
  'components',
  'tabs',
  'identity',
  'presentation',
  'visibleWhen',
  'enabledWhen',
  'rowVisibleWhen',
  'valueField',
  'value',
  'tags',
  'filterRows',
]);

/** Internal/compat keys not shown to business users unless needed. */
export const HIDDEN_INTERNAL_KEYS = new Set([
  'rowKey',
  'rowKindField',
  'mergeBy',
  'hierarchyFilter',
  'compoundCellLayout',
]);

export const COMPLEX_FALLBACK_META: Record<string, { label: string; summary: string }> = {
  legend: { label: '图例与色阶分段', summary: '已配置图例样式或颜色分段区间' },
  tooltipRows: { label: '悬浮提示卡片排版', summary: '已配置鼠标悬停时的多行指标对比卡片' },
  tooltipFields: { label: '悬浮提示列配置', summary: '已配置悬浮提示显示的额外列' },
  actions: { label: '点击交互动作', summary: '已配置点击模块后的联动或跳转规则' },
  pagination: { label: '分页设置', summary: '已配置表格分页模式与每页条数' },
  rowExpansion: { label: '行展开明细配置', summary: '已配置点击行展开的嵌套明细视图' },
  toolbar: { label: '表格工具栏配置', summary: '已配置表格顶部搜索、筛选或导出工具栏' },
  defaultSort: { label: '默认排序规则', summary: '已配置加载时的默认排序列与方向' },
  rowNumber: { label: '序号列设置', summary: '已配置表格自动序号列样式' },
  echartsOption: { label: '自定义图表高阶样式', summary: '已配置定制化的图表视觉参数' },
  nameMap: { label: '区域名称映射表', summary: '已配置地图区域名称别名对照' },
  pinnedSummary: { label: '地图汇总浮层', summary: '已配置地图角落常驻汇总卡片' },
  back: { label: '页头返回按钮规则', summary: '已配置返回按钮的目标路径与显示条件' },
  colorRule: { label: '数值涨跌色规则', summary: '已配置按正负或阈值自动变色规则' },
  metricDefinitions: { label: '指标口径说明气泡', summary: '已配置表头或指标旁的口径说明提示' },
  relatedDataSources: { label: '智能总结关联数据', summary: '已指定参与智能总结的数据范围' },
  relatedSections: { label: '智能总结关联章节', summary: '已指定参与智能总结的页面章节' },
};

export function businessPropLabel(key: string): string {
  return PROP_LABELS[key] ?? key;
}

export function businessEnumLabel(value: string): string {
  return ENUM_LABELS[value] ?? value;
}

export function complexFallbackSummary(key: string): { label: string; summary: string } {
  return (
    COMPLEX_FALLBACK_META[key] ?? {
      label: businessPropLabel(key),
      summary: '已配置该项高级规则，修改其他属性时将原样保留',
    }
  );
}
