import { isEnglishLocale } from './locale';

/**
 * 引擎同源的通用 BI 基础术语表（en-US）。
 * 仅收敛跨行业通用的数据与界面基础词条，不包含具体业务部门专有黑话；
 * 由 `pnpm authoring:contracts` 单源同步到 `metriccanvas-local-authoring`。
 */
export const BUILTIN_GLOSSARY_EN_US: Readonly<Record<string, string>> = {
  统计期间: 'Period',
  期间: 'Period',
  数据月份: 'Data Month',
  月份: 'Month',
  日期: 'Date',
  账期: 'Billing Period',
  采集时间: 'Capture Time',
  更新时间: 'Updated At',
  数据统计时间截至: 'Data as of',
  区域: 'Region',
  币种: 'Currency',
  人民币: 'CNY',
  美元: 'USD',
  万元: '10K CNY',
  万美元: '10K USD',
  亿元: '100M CNY',
  全部: 'All',
  全部期间: 'All Periods',
  合计: 'Total',
  总计: 'Total',
  小计: 'Subtotal',
  汇总: 'Summary',
  平均: 'Average',
  平均值: 'Average',
  均值: 'Average',
  同比: 'YoY',
  环比: 'MoM',
  增长率: 'Growth Rate',
  占比: 'Share',
  比例: 'Ratio',
  完成率: 'Completion Rate',
  达成率: 'Achievement Rate',
  目标: 'Target',
  目标值: 'Target',
  实际: 'Actual',
  实际值: 'Actual',
  预测: 'Forecast',
  趋势: 'Trend',
  明细: 'Details',
  概览: 'Overview',
  总览: 'Overview',
  排名: 'Ranking',
  排行: 'Ranking',
  序号: 'No.',
  名称: 'Name',
  编码: 'Code',
  编号: 'ID',
  类型: 'Type',
  状态: 'Status',
  级别: 'Level',
  等级: 'Grade',
  阶段: 'Stage',
  分类: 'Category',
  备注: 'Notes',
  说明: 'Description',
  责任人: 'Owner',
  负责人: 'Owner',
  客户名称: 'Customer Name',
  项目名称: 'Project Name',
  站点: 'Site',
  行业: 'Industry',
  产业: 'Industry Sector',
  版本号: 'Version',
  是: 'Yes',
  否: 'No',
  暂无: 'N/A',
  暂无数据: 'No data',
  其他: 'Other',
};

export interface EngineUiMessages {
  allPeriods: string;
  all: string;
  allOf: string;
  selectOf: string;
  unlimited: string;
  untitled: string;
  rangeTo: string;
  rangeToShort: string;
  rangeDash: string;
  listSeparator: string;
  loading: string;
  emptyData: string;
  retry: string;
  refresh: string;
  reset: string;
  confirm: string;
  cancel: string;
  close: string;
  back: string;
  backToPrevious: string;
  backToTarget: string;
  moreFilters: string;
  collapse: string;
  expand: string;
  collapseFilters: string;
  expandFilters: string;
  info: string;
  viewPageDescription: string;
  searchPlaceholder: string;
  searchOptionsPlaceholder: string;
  searchFilterCandidatesAria: string;
  selectPlaceholder: string;
  selectAll: string;
  clearSelection: string;
  selectedCount: string;
  selectedNoMatchSuffix: string;
  selectedTag: string;
  exportAction: string;
  exportExcel: string;
  exportPng: string;
  exportPdf: string;
  downloadPdf: string;
  exporting: string;
  cancelExport: string;
  exportFailedWithReason: string;
  exportFailedRetry: string;
  preparingReport: string;
  generatingPdfProgress: string;
  generatingImageProgress: string;
  defaultReportFilename: string;
  defaultTableFilename: string;
  defaultHierarchySheetName: string;
  defaultChildSheetName: string;
  exportAnomalySheetName: string;
  exportAnomalyBanner: string;
  exportAnomalyColTable: string;
  exportAnomalyColSource: string;
  exportAnomalyColIssue: string;
  exportAnomalyColCount: string;
  rawValueSuffix: string;
  noExportPermission: string;
  totalRows: string;
  totalCountLabel: string;
  pageSizeUnit: string;
  perPageAria: string;
  itemsPerPageAria: string;
  goToPage: string;
  goToPageAria: string;
  goToPageSuffix: string;
  prevPage: string;
  nextPage: string;
  loadError: string;
  noPermission: string;
  loginRequired: string;
  timeoutError: string;
  queryUnavailableRetry: string;
  sessionExpiredRetry: string;
  queryFailed: string;
  partialDataNotice: string;
  versionErrorTitle: string;
  invalidPageTitle: string;
  configErrorTitle: string;
  invalidInputsTitle: string;
  invalidInputsHint: string;
  fixErrorsHint: string;
  detailViewTitle: string;
  aiSummaryGenerating: string;
  aiSummaryRegenerate: string;
  aiSummaryEmpty: string;
  aiSummaryEmptyHint: string;
  aiSummaryMissingGenerator: string;
  aiSummaryFailed: string;
  aiSummaryClosed: string;
  metricDefinitionTitle: string;
  metricDefinitionTrigger: string;
  metricDefinitionLoading: string;
  metricDefinitionError: string;
  metricDefinitionNameCode: string;
  metricFormula: string;
  metricManager: string;
  metricUpdatedAt: string;
  metricDefinitionUpdatedNote: string;
  metricDefinitionMore: string;
  metricDefinitionLatest: string;
  metricDefinitionRetry: string;
  dayMode: string;
  dayShort: string;
  monthMode: string;
  monthShort: string;
  weekMode: string;
  isoWeekShort: string;
  yearMode: string;
  quarterMode: string;
  periodYear: string;
  periodQuarter: string;
  periodMonth: string;
  periodLast12Months: string;
  periodGranularityLabel: string;
  periodLabel: string;
  currentPeriod: string;
  periodModeSuffix: string;
  periodWeekDateSuffix: string;
  periodStartSuffix: string;
  periodEndSuffix: string;
  clearTimeRange: string;
  clearNumberRange: string;
  timePresetsLabel: string;
  waitingValidPeriod: string;
  waitingValidCurrency: string;
  waitingFilterConfirmation: string;
  filtersReadOnly: string;
  filterConfirmPreparing: string;
  filterConfirmLoading: string;
  filterConfirmChanged: string;
  filterConfirmAll: string;
  amountLabel: string;
  minPlaceholder: string;
  maxPlaceholder: string;
  minValueAria: string;
  maxValueAria: string;
  amountRangeValidationError: string;
  completeTimeRangeError: string;
  modeDefaultUnavailable: string;
  booleanFilterLabel: string;
  dimensionFilterLabel: string;
  filterLabel: string;
  candidatesInvalidHierarchy: string;
  candidatesEmpty: string;
  candidatesUnavailable: string;
  candidatesDenied: string;
  candidatesUnconfigured: string;
  candidatesLoadFailed: string;
  candidatesLoadFailedWithCode: string;
  candidatesLoadingMore: string;
  candidatesLoadIncomplete: string;
  rowNumberTitle: string;
  noVisibleColumns: string;
  tableSearchFieldAria: string;
  tableSearchAria: string;
  clearTableSearchAria: string;
  tableHeaderFilterTitle: string;
  originalUnitPrefix: string;
  numericFallbackUnit: string;
  expandTable: string;
  restoreTable: string;
  expandSubtable: string;
  collapseSubtable: string;
  subtableAria: string;
  sortPausedTip: string;
  sortClickTip: string;
  sortStateAria: string;
  trendUpAria: string;
  trendDownAria: string;
  reportSummaryTitle: string;
  aiSummaryTitle: string;
  colon: string;
  noMatchingOptions: string;
  includeMode: string;
  excludeMode: string;
  completionRate: string;
  momPrefix: string;
  attributionDetails: string;
  rankAria: string;
  projectTagsAria: string;
  reportTagsAria: string;
  localFilterToolbarAria: string;
  sectionNavigationAria: string;
  pieTableLegendAria: string;
  metricLabel: string;
  metricPendingAria: string;
  unsupportedContentFormat: string;
  authoringDropHint: string;
  authoringDragAria: string;
  authoringDragTitle: string;
  authoringDeleteAria: string;
  authoringDeleteTitle: string;
  authoringCanvasTitle: string;
  authoringCanvasTitleAria: string;
  authoringShrink: string;
  authoringWiden: string;
  authoringComponentAria: string;
  authoringActionsAria: string;
  authoringMoveUp: string;
  authoringMoveUpAria: string;
  authoringMoveDown: string;
  authoringMoveDownAria: string;
  authoringDeleteShort: string;
}

const ZH_CN_UI_MESSAGES: EngineUiMessages = {
  allPeriods: '全部期间',
  all: '全部',
  allOf: '全部{0}',
  selectOf: '请选择{0}',
  unlimited: '不限',
  untitled: '未命名',
  rangeTo: ' 至 ',
  rangeToShort: '至',
  rangeDash: '～',
  listSeparator: '、',
  loading: '加载中…',
  emptyData: '暂无数据',
  retry: '重试',
  refresh: '刷新',
  reset: '重置',
  confirm: '确定',
  cancel: '取消',
  close: '关闭',
  back: '返回',
  backToPrevious: '返回上一页',
  backToTarget: '返回{0}',
  moreFilters: '更多筛选',
  collapse: '收起',
  expand: '展开',
  collapseFilters: '收起筛选',
  expandFilters: '展开筛选',
  info: '说明',
  viewPageDescription: '查看页面说明',
  searchPlaceholder: '请输入关键词搜索',
  searchOptionsPlaceholder: '搜索选项',
  searchFilterCandidatesAria: '搜索筛选候选值',
  selectPlaceholder: '请选择',
  selectAll: '全选',
  clearSelection: '清空',
  selectedCount: '已选 {0} 项',
  selectedNoMatchSuffix: '，当前条件下无匹配',
  selectedTag: '已选',
  exportAction: '导出',
  exportExcel: '导出 Excel',
  exportPng: '导出图片',
  exportPdf: '导出 PDF',
  downloadPdf: '下载 PDF',
  exporting: '正在导出…',
  cancelExport: '取消导出',
  exportFailedWithReason: '导出失败：{0}',
  exportFailedRetry: '导出失败，重试',
  preparingReport: '正在准备报告…',
  generatingPdfProgress: '正在生成 PDF（{0}/{1} 页）…',
  generatingImageProgress: '正在生成图片（{0}%）…',
  defaultReportFilename: '导出报告',
  defaultTableFilename: '表格数据',
  defaultHierarchySheetName: '父子表格',
  defaultChildSheetName: '子表明细',
  exportAnomalySheetName: '数据异常说明',
  exportAnomalyBanner: '本文件包含经过容错整理的可用数据，可能存在缺项；空值显示为 --。',
  exportAnomalyColTable: '数据表',
  exportAnomalyColSource: '数据源',
  exportAnomalyColIssue: '异常及处理方式',
  exportAnomalyColCount: '次数',
  rawValueSuffix: '原值',
  noExportPermission: '暂无导出权限',
  totalRows: '共 {0} 条',
  totalCountLabel: '总条数： ',
  pageSizeUnit: '条/页',
  perPageAria: '每页 {0} 条',
  itemsPerPageAria: '每页显示数量',
  goToPage: '跳至',
  goToPageAria: '跳转页码',
  goToPageSuffix: '页',
  prevPage: '上一页',
  nextPage: '下一页',
  loadError: '数据加载失败',
  noPermission: '暂无数据查看权限',
  loginRequired: '登录状态已失效，请重新登录',
  timeoutError: '数据查询超时，请稍后重试',
  queryUnavailableRetry: '查询暂时不可用，请稍后重试',
  sessionExpiredRetry: '登录状态已失效，请重新登录后重试',
  queryFailed: '查询失败',
  partialDataNotice: '当前载入 {0} 条，共 {1} 条（部分数据）',
  versionErrorTitle: '引擎不支持页面协议版本',
  invalidPageTitle: '页面文档未通过校验',
  configErrorTitle: '统一运行时接入配置不完整',
  invalidInputsTitle: '页面输入不完整或无效',
  invalidInputsHint: '请检查链接中的筛选值、日期粒度及必需输入。',
  fixErrorsHint: '修复以下错误后保存，页面会自动刷新。',
  detailViewTitle: '详情',
  aiSummaryGenerating: '正在生成分析总结…',
  aiSummaryRegenerate: '重新生成',
  aiSummaryEmpty: '暂无分析总结',
  aiSummaryEmptyHint: '当前条件的分析摘要尚未生成。',
  aiSummaryMissingGenerator: 'AI 总结未配置 generate(question, contextInfo)',
  aiSummaryFailed: 'AI 总结生成失败',
  aiSummaryClosed: 'AI 总结会话已关闭',
  metricDefinitionTitle: '指标定义',
  metricDefinitionTrigger: '查看{0}的指标定义',
  metricDefinitionLoading: '正在加载指标的定义和解释，请稍等…',
  metricDefinitionError: '网络出小差了，暂时没办法获取到指标的定义，请点击刷新重新加载。',
  metricDefinitionNameCode: '指标名称（指标编码）',
  metricFormula: '计算公式',
  metricManager: '指标解释人',
  metricUpdatedAt: '更新时间',
  metricDefinitionUpdatedNote: '注：此指标在 {0} 进行了指标定义更新',
  metricDefinitionMore: '查看更多',
  metricDefinitionLatest: '查看最新指标定义',
  metricDefinitionRetry: '重新加载',
  dayMode: '按日',
  dayShort: '日',
  monthMode: '按月',
  monthShort: '月',
  weekMode: '按周',
  isoWeekShort: 'ISO周',
  yearMode: '按年',
  quarterMode: '按季',
  periodYear: '年',
  periodQuarter: '季',
  periodMonth: '月',
  periodLast12Months: '近一年',
  periodGranularityLabel: '时间粒度',
  periodLabel: '期间',
  currentPeriod: '当前期间',
  periodModeSuffix: '{0}模式',
  periodWeekDateSuffix: '{0}周内日期',
  periodStartSuffix: '{0}开始',
  periodEndSuffix: '{0}结束',
  clearTimeRange: '清除时间范围',
  clearNumberRange: '清除数值区间',
  timePresetsLabel: '时间快捷预设',
  waitingValidPeriod: '等待合法期间',
  waitingValidCurrency: '等待合法币种选择',
  waitingFilterConfirmation: '等待筛选确认或可信候选：{0}',
  filtersReadOnly: '筛选只读',
  filterConfirmPreparing: '等待筛选条件准备',
  filterConfirmLoading: '正在加载候选项',
  filterConfirmChanged: '筛选范围已变更，请重新选择',
  filterConfirmAll: '确认不限',
  amountLabel: '金额',
  minPlaceholder: '下限',
  maxPlaceholder: '上限',
  minValueAria: '数值下限',
  maxValueAria: '数值上限',
  amountRangeValidationError: '请输入合法范围；双边下限须严格小于上限，金额不能为负',
  completeTimeRangeError: '请填写完整的起止期间',
  modeDefaultUnavailable: '该模式的默认期间不可用',
  booleanFilterLabel: '布尔筛选',
  dimensionFilterLabel: '维度筛选',
  filterLabel: '筛选',
  candidatesInvalidHierarchy: '候选层级无效',
  candidatesEmpty: '没有候选项',
  candidatesUnavailable: '候选值能力不可用',
  candidatesDenied: '无权访问候选项',
  candidatesUnconfigured: '候选能力未配置',
  candidatesLoadFailed: '候选项加载失败',
  candidatesLoadFailedWithCode: '候选项加载失败({0})',
  candidatesLoadingMore: '正在加载更多选项',
  candidatesLoadIncomplete: '候选加载未完成',
  rowNumberTitle: '序号',
  noVisibleColumns: '当前条件下无可见列',
  tableSearchFieldAria: '表格搜索字段',
  tableSearchAria: '表格搜索',
  clearTableSearchAria: '清空表格搜索',
  tableHeaderFilterTitle: '表头筛选',
  originalUnitPrefix: '原始单位：',
  numericFallbackUnit: '数值',
  expandTable: '放大表格',
  restoreTable: '还原表格',
  expandSubtable: '展开子表格',
  collapseSubtable: '收起子表格',
  subtableAria: '子表格',
  sortPausedTip: '搜索期间暂停该列排序，清空搜索后恢复',
  sortClickTip: '点击排序,Shift+点击追加多列排序',
  sortStateAria: '排序:{0}',
  trendUpAria: '上箭头',
  trendDownAria: '下箭头',
  reportSummaryTitle: '报告摘要',
  aiSummaryTitle: 'AI 总结',
  colon: '：',
  noMatchingOptions: '无匹配选项',
  includeMode: '包含',
  excludeMode: '排除',
  completionRate: '完成率',
  momPrefix: '环比',
  attributionDetails: '归因明细（{0}）',
  rankAria: '第 {0} 名',
  projectTagsAria: '项目标签',
  reportTagsAria: '报告标签',
  localFilterToolbarAria: '局部筛选工具栏',
  sectionNavigationAria: '内容导航',
  pieTableLegendAria: '表格式图例',
  metricLabel: '指标',
  metricPendingAria: '{0}数据待补充',
  unsupportedContentFormat: '内容格式不受支持',
  authoringDropHint: '拖动组件到此分区',
  authoringDragAria: '拖动组件 {0}',
  authoringDragTitle: '拖动调整位置',
  authoringDeleteAria: '删除组件 {0}',
  authoringDeleteTitle: '删除组件（可撤销）',
  authoringCanvasTitle: '画布内标题',
  authoringCanvasTitleAria: '{0} 画布内标题',
  authoringShrink: '缩小组件',
  authoringWiden: '加宽组件',
  authoringComponentAria: '组件：{0}',
  authoringActionsAria: '组件操作 {0}',
  authoringMoveUp: '↑ 上移',
  authoringMoveUpAria: '上移组件',
  authoringMoveDown: '↓ 下移',
  authoringMoveDownAria: '下移组件',
  authoringDeleteShort: '删除',
};

const EN_US_UI_MESSAGES: EngineUiMessages = {
  allPeriods: 'All Periods',
  all: 'All',
  allOf: 'All {0}',
  selectOf: 'Select {0}',
  unlimited: 'Unlimited',
  untitled: 'Untitled',
  rangeTo: ' to ',
  rangeToShort: 'to',
  rangeDash: '–',
  listSeparator: ', ',
  loading: 'Loading...',
  emptyData: 'No data',
  retry: 'Retry',
  refresh: 'Refresh',
  reset: 'Reset',
  confirm: 'Confirm',
  cancel: 'Cancel',
  close: 'Close',
  back: 'Back',
  backToPrevious: 'Back',
  backToTarget: 'Back to {0}',
  moreFilters: 'More Filters',
  collapse: 'Collapse',
  expand: 'Expand',
  collapseFilters: 'Collapse Filters',
  expandFilters: 'Expand Filters',
  info: 'Info',
  viewPageDescription: 'View page description',
  searchPlaceholder: 'Search...',
  searchOptionsPlaceholder: 'Search options',
  searchFilterCandidatesAria: 'Search filter options',
  selectPlaceholder: 'Select',
  selectAll: 'Select All',
  clearSelection: 'Clear',
  selectedCount: '{0} selected',
  selectedNoMatchSuffix: ', no match under current filters',
  selectedTag: 'Selected',
  exportAction: 'Export',
  exportExcel: 'Export Excel',
  exportPng: 'Export PNG',
  exportPdf: 'Export PDF',
  downloadPdf: 'Download PDF',
  exporting: 'Exporting...',
  cancelExport: 'Cancel Export',
  exportFailedWithReason: 'Export failed: {0}',
  exportFailedRetry: 'Export failed, retry',
  preparingReport: 'Preparing report...',
  generatingPdfProgress: 'Generating PDF ({0}/{1} pages)...',
  generatingImageProgress: 'Generating image ({0}%)...',
  defaultReportFilename: 'Report',
  defaultTableFilename: 'Table Data',
  defaultHierarchySheetName: 'Hierarchy Table',
  defaultChildSheetName: 'Child Details',
  exportAnomalySheetName: 'Data Anomalies',
  exportAnomalyBanner: 'This file contains fault-tolerant data and may have missing values (shown as --).',
  exportAnomalyColTable: 'Table',
  exportAnomalyColSource: 'Data Source',
  exportAnomalyColIssue: 'Anomaly & Handling',
  exportAnomalyColCount: 'Count',
  rawValueSuffix: 'Raw',
  noExportPermission: 'No export permission',
  totalRows: '{0} total',
  totalCountLabel: 'Total: ',
  pageSizeUnit: '/ page',
  perPageAria: '{0} per page',
  itemsPerPageAria: 'Items per page',
  goToPage: 'Go to',
  goToPageAria: 'Jump to page',
  goToPageSuffix: '',
  prevPage: 'Previous',
  nextPage: 'Next',
  loadError: 'Failed to load data',
  noPermission: 'No permission to view this data',
  loginRequired: 'Session expired. Please sign in again.',
  timeoutError: 'Query timed out. Please try again.',
  queryUnavailableRetry: 'Query is temporarily unavailable. Please try again.',
  sessionExpiredRetry: 'Session expired. Please sign in and try again.',
  queryFailed: 'Query failed',
  partialDataNotice: 'Loaded {0} of {1} rows (partial data)',
  versionErrorTitle: 'Incompatible Page Schema Version',
  invalidPageTitle: 'Invalid Page Configuration',
  configErrorTitle: 'Runtime Configuration Error',
  invalidInputsTitle: 'Invalid or Incomplete Page Inputs',
  invalidInputsHint: 'Please check the filter values, date granularity, and required inputs in the URL.',
  fixErrorsHint: 'Fix the errors below and save to refresh automatically.',
  detailViewTitle: 'Details',
  aiSummaryGenerating: 'Generating summary...',
  aiSummaryRegenerate: 'Regenerate',
  aiSummaryEmpty: 'No summary available',
  aiSummaryEmptyHint: 'No summary has been generated for the current filters yet.',
  aiSummaryMissingGenerator: 'AI Summary is missing generate(question, contextInfo)',
  aiSummaryFailed: 'Failed to generate AI summary',
  aiSummaryClosed: 'AI Summary session closed',
  metricDefinitionTitle: 'Metric Definition',
  metricDefinitionTrigger: 'View metric definition for {0}',
  metricDefinitionLoading: 'Loading metric definition...',
  metricDefinitionError: 'Unable to load metric definition. Please retry.',
  metricDefinitionNameCode: 'Metric Name (Code)',
  metricFormula: 'Formula',
  metricManager: 'Owner',
  metricUpdatedAt: 'Updated',
  metricDefinitionUpdatedNote: 'Note: Updated on {0}',
  metricDefinitionMore: 'View more',
  metricDefinitionLatest: 'View latest definition',
  metricDefinitionRetry: 'Reload',
  dayMode: 'Day',
  dayShort: 'Day',
  monthMode: 'Month',
  monthShort: 'Month',
  weekMode: 'Week',
  isoWeekShort: 'ISO Week',
  yearMode: 'Year',
  quarterMode: 'Quarter',
  periodYear: 'Year',
  periodQuarter: 'Quarter',
  periodMonth: 'Month',
  periodLast12Months: 'Last 1Y',
  periodGranularityLabel: 'Time Granularity',
  periodLabel: 'Period',
  currentPeriod: 'Current Period',
  periodModeSuffix: '{0} mode',
  periodWeekDateSuffix: '{0} week date',
  periodStartSuffix: '{0} start',
  periodEndSuffix: '{0} end',
  clearTimeRange: 'Clear date range',
  clearNumberRange: 'Clear numeric range',
  timePresetsLabel: 'Quick time presets',
  waitingValidPeriod: 'Waiting for valid period',
  waitingValidCurrency: 'Waiting for valid currency selection',
  waitingFilterConfirmation: 'Waiting for filter confirmation or candidates: {0}',
  filtersReadOnly: 'Filters are read-only',
  filterConfirmPreparing: 'Preparing filter conditions...',
  filterConfirmLoading: 'Loading options...',
  filterConfirmChanged: 'Filter scope changed; please reselect',
  filterConfirmAll: 'Confirm All',
  amountLabel: 'Amount',
  minPlaceholder: 'Min',
  maxPlaceholder: 'Max',
  minValueAria: 'Minimum value',
  maxValueAria: 'Maximum value',
  amountRangeValidationError: 'Enter a valid range: min must be strictly less than max and non-negative',
  completeTimeRangeError: 'Please enter both start and end dates',
  modeDefaultUnavailable: 'Default period for this mode is unavailable',
  booleanFilterLabel: 'Boolean Filter',
  dimensionFilterLabel: 'Dimension Filter',
  filterLabel: 'Filter',
  candidatesInvalidHierarchy: 'Invalid option hierarchy',
  candidatesEmpty: 'No options',
  candidatesUnavailable: 'Options unavailable',
  candidatesDenied: 'No permission to access options',
  candidatesUnconfigured: 'Options not configured',
  candidatesLoadFailed: 'Failed to load options',
  candidatesLoadFailedWithCode: 'Failed to load options ({0})',
  candidatesLoadingMore: 'Loading more options...',
  candidatesLoadIncomplete: 'Options partially loaded',
  rowNumberTitle: 'No.',
  noVisibleColumns: 'No visible columns under current filters',
  tableSearchFieldAria: 'Table search field',
  tableSearchAria: 'Search table',
  clearTableSearchAria: 'Clear table search',
  tableHeaderFilterTitle: 'Column filter',
  originalUnitPrefix: 'Original unit: ',
  numericFallbackUnit: 'Value',
  expandTable: 'Expand table',
  restoreTable: 'Restore table',
  expandSubtable: 'Expand subtable',
  collapseSubtable: 'Collapse subtable',
  subtableAria: 'Subtable',
  sortPausedTip: 'Sorting is paused while searching; clear search to resume',
  sortClickTip: 'Click to sort, Shift+Click for multi-column sort',
  sortStateAria: 'Sort: {0}',
  trendUpAria: 'Up arrow',
  trendDownAria: 'Down arrow',
  reportSummaryTitle: 'Executive Summary',
  aiSummaryTitle: 'AI Summary',
  colon: ': ',
  noMatchingOptions: 'No matching options',
  includeMode: 'Include',
  excludeMode: 'Exclude',
  completionRate: 'Completion Rate',
  momPrefix: 'MoM',
  attributionDetails: 'Attribution Details ({0})',
  rankAria: 'Rank {0}',
  projectTagsAria: 'Project tags',
  reportTagsAria: 'Report tags',
  localFilterToolbarAria: 'Local filter toolbar',
  sectionNavigationAria: 'Section navigation',
  pieTableLegendAria: 'Table legend',
  metricLabel: 'Metric',
  metricPendingAria: '{0} data pending',
  unsupportedContentFormat: 'Unsupported content format',
  authoringDropHint: 'Drag components to this section',
  authoringDragAria: 'Drag component {0}',
  authoringDragTitle: 'Drag to reorder',
  authoringDeleteAria: 'Delete component {0}',
  authoringDeleteTitle: 'Delete component (undoable)',
  authoringCanvasTitle: 'Canvas Title',
  authoringCanvasTitleAria: '{0} canvas title',
  authoringShrink: 'Shrink component',
  authoringWiden: 'Widen component',
  authoringComponentAria: 'Component: {0}',
  authoringActionsAria: 'Component actions {0}',
  authoringMoveUp: '↑ Move Up',
  authoringMoveUpAria: 'Move component up',
  authoringMoveDown: '↓ Move Down',
  authoringMoveDownAria: 'Move component down',
  authoringDeleteShort: 'Delete',
};

export function engineUiMessages(locale?: string): EngineUiMessages {
  return isEnglishLocale(locale) ? EN_US_UI_MESSAGES : ZH_CN_UI_MESSAGES;
}

export function formatUiMessage(template: string, ...args: Array<string | number>): string {
  return template.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)] ?? ''));
}
