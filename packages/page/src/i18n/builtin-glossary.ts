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
  unlimited: string;
  untitled: string;
  rangeTo: string;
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
  moreFilters: string;
  collapse: string;
  expand: string;
  searchPlaceholder: string;
  selectPlaceholder: string;
  selectAll: string;
  clearSelection: string;
  selectedCount: string;
  exportExcel: string;
  exportPng: string;
  exportPdf: string;
  exporting: string;
  noExportPermission: string;
  totalRows: string;
  pageSizeUnit: string;
  prevPage: string;
  nextPage: string;
  loadError: string;
  noPermission: string;
  loginRequired: string;
  timeoutError: string;
  versionErrorTitle: string;
  invalidPageTitle: string;
  configErrorTitle: string;
  detailViewTitle: string;
  aiSummaryGenerating: string;
  aiSummaryRegenerate: string;
  aiSummaryEmpty: string;
  metricDefinitionTitle: string;
  metricFormula: string;
  metricManager: string;
  metricUpdatedAt: string;
  dayMode: string;
  monthMode: string;
  weekMode: string;
  yearMode: string;
  quarterMode: string;
  periodYear: string;
  periodQuarter: string;
  periodMonth: string;
  periodLast12Months: string;
  rowNumberTitle: string;
  reportSummaryTitle: string;
  aiSummaryTitle: string;
  colon: string;
  noMatchingOptions: string;
  includeMode: string;
  excludeMode: string;
}

const ZH_CN_UI_MESSAGES: EngineUiMessages = {
  allPeriods: '全部期间',
  all: '全部',
  unlimited: '不限',
  untitled: '未命名',
  rangeTo: ' 至 ',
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
  moreFilters: '更多筛选',
  collapse: '收起',
  expand: '展开',
  searchPlaceholder: '请输入关键词搜索',
  selectPlaceholder: '请选择',
  selectAll: '全选',
  clearSelection: '清空',
  selectedCount: '已选 {0} 项',
  exportExcel: '导出 Excel',
  exportPng: '导出图片',
  exportPdf: '导出 PDF',
  exporting: '导出中…',
  noExportPermission: '暂无导出权限',
  totalRows: '共 {0} 条',
  pageSizeUnit: '条/页',
  prevPage: '上一页',
  nextPage: '下一页',
  loadError: '数据加载失败',
  noPermission: '暂无数据查看权限',
  loginRequired: '登录状态已失效，请重新登录',
  timeoutError: '数据查询超时，请稍后重试',
  versionErrorTitle: '页面版本不兼容',
  invalidPageTitle: '页面配置校验失败',
  configErrorTitle: '运行时配置错误',
  detailViewTitle: '详情',
  aiSummaryGenerating: '正在生成分析总结…',
  aiSummaryRegenerate: '重新生成',
  aiSummaryEmpty: '暂无分析总结',
  metricDefinitionTitle: '指标定义',
  metricFormula: '计算公式',
  metricManager: '负责人',
  metricUpdatedAt: '更新时间',
  dayMode: '按日',
  monthMode: '按月',
  weekMode: '按周',
  yearMode: '按年',
  quarterMode: '按季',
  periodYear: '年',
  periodQuarter: '季',
  periodMonth: '月',
  periodLast12Months: '近一年',
  rowNumberTitle: '序号',
  reportSummaryTitle: '报告摘要',
  aiSummaryTitle: 'AI 总结',
  colon: '：',
  noMatchingOptions: '无匹配选项',
  includeMode: '包含',
  excludeMode: '排除',
};

const EN_US_UI_MESSAGES: EngineUiMessages = {
  allPeriods: 'All Periods',
  all: 'All',
  unlimited: 'Unlimited',
  untitled: 'Untitled',
  rangeTo: ' to ',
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
  moreFilters: 'More Filters',
  collapse: 'Collapse',
  expand: 'Expand',
  searchPlaceholder: 'Search...',
  selectPlaceholder: 'Select',
  selectAll: 'Select All',
  clearSelection: 'Clear',
  selectedCount: '{0} selected',
  exportExcel: 'Export Excel',
  exportPng: 'Export PNG',
  exportPdf: 'Export PDF',
  exporting: 'Exporting...',
  noExportPermission: 'No export permission',
  totalRows: '{0} total',
  pageSizeUnit: '/ page',
  prevPage: 'Previous',
  nextPage: 'Next',
  loadError: 'Failed to load data',
  noPermission: 'No permission to view this data',
  loginRequired: 'Session expired. Please sign in again.',
  timeoutError: 'Query timed out. Please try again.',
  versionErrorTitle: 'Incompatible Page Schema Version',
  invalidPageTitle: 'Invalid Page Configuration',
  configErrorTitle: 'Runtime Configuration Error',
  detailViewTitle: 'Details',
  aiSummaryGenerating: 'Generating summary...',
  aiSummaryRegenerate: 'Regenerate',
  aiSummaryEmpty: 'No summary available',
  metricDefinitionTitle: 'Metric Definition',
  metricFormula: 'Formula',
  metricManager: 'Owner',
  metricUpdatedAt: 'Updated',
  dayMode: 'Day',
  monthMode: 'Month',
  weekMode: 'Week',
  yearMode: 'Year',
  quarterMode: 'Quarter',
  periodYear: 'Year',
  periodQuarter: 'Quarter',
  periodMonth: 'Month',
  periodLast12Months: 'Last 1Y',
  rowNumberTitle: 'No.',
  reportSummaryTitle: 'Executive Summary',
  aiSummaryTitle: 'AI Summary',
  colon: ': ',
  noMatchingOptions: 'No matching options',
  includeMode: 'Include',
  excludeMode: 'Exclude',
};

export function engineUiMessages(locale?: string): EngineUiMessages {
  return isEnglishLocale(locale) ? EN_US_UI_MESSAGES : ZH_CN_UI_MESSAGES;
}

export function formatUiMessage(template: string, ...args: Array<string | number>): string {
  return template.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)] ?? ''));
}
