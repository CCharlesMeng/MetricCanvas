import { isEnglishUiLocale, useUiLocale } from './locale';

export interface UiMessages {
  all: string;
  unlimited: string;
  selectPlaceholder: string;
  searchPlaceholder: string;
  searchShort: string;
  filterCandidatesPlaceholder: string;
  selectAll: string;
  clear: string;
  clearFilter: string;
  clearSelectionLabel: string;
  selectedCount: string;
  confirm: string;
  cancel: string;
  close: string;
  closeDialog: string;
  closeAlert: string;
  closeDrawer: string;
  retry: string;
  more: string;
  emptyData: string;
  dataList: string;
  tabsLabel: string;
  paginationLabel: string;
  totalRows: string;
  prevPage: string;
  nextPage: string;
  listSeparator: string;
  rangeTo: string;
  rangeDash: string;
  minLabel: string;
  maxLabel: string;
  unitPrefix: string;
  rangeAriaSuffix: string;
  minAriaSuffix: string;
  maxAriaSuffix: string;
  finiteNumberError: string;
  selectedTagsSuffix: string;
  openPrefix: string;
  removePrefix: string;
  colon: string;
  candidatesSuffix: string;
  optionsSuffix: string;
  searchPrefix: string;
  expandLabel: string;
  collapseLabel: string;
  loadingCandidates: string;
  loadingCandidatesWithSelected: string;
  loadingMore: string;
  loadMoreFailed: string;
  noMatchingOptions: string;
  noAddableOptions: string;
  noOptions: string;
  alertInfo: string;
  alertSuccess: string;
  alertWarning: string;
  alertError: string;
  datePickerLabel: string;
  dateLabel: string;
  periodLabel: string;
  startSuffix: string;
  endSuffix: string;
  startMonthPlaceholder: string;
  endMonthPlaceholder: string;
  startDatePlaceholder: string;
  endDatePlaceholder: string;
  selectMonthPlaceholder: string;
  selectDatePlaceholder: string;
  openDatePicker: string;
  clearTimeRange: string;
  clearTimePoint: string;
  prevYear: string;
  nextYear: string;
  prevMonth: string;
  nextMonth: string;
  weekdays: readonly [string, string, string, string, string, string, string];
  monthLabels: readonly [string, string, string, string, string, string, string, string, string, string, string, string];
  yearSuffix: string;
  monthSuffix: string;
  yearQuarterSingleOnly: string;
  periodBeforeMin: string;
  periodAfterMax: string;
  periodBlocked: string;
  pleaseSelectDate: string;
  pleaseCompleteRange: string;
  rangeOrderInvalid: string;
  dateNotBefore: string;
  dateNotAfter: string;
  invalidDateFormat: string;
  invalidGregorianDate: string;
}

const ZH_CN_UI_MESSAGES: UiMessages = {
  all: '全部',
  unlimited: '不限',
  selectPlaceholder: '请选择',
  searchPlaceholder: '输入关键字搜索',
  searchShort: '搜索',
  filterCandidatesPlaceholder: '筛选当前候选',
  selectAll: '全选',
  clear: '清空',
  clearFilter: '清除筛选',
  clearSelectionLabel: '清空{0}',
  selectedCount: '已选 {0} 项',
  confirm: '确定',
  cancel: '取消',
  close: '关闭',
  closeDialog: '关闭对话框',
  closeAlert: '关闭告警',
  closeDrawer: '关闭抽屉',
  retry: '重试',
  more: '更多',
  emptyData: '暂无数据',
  dataList: '数据列表',
  tabsLabel: '页签',
  paginationLabel: '分页',
  totalRows: '共 {0} 条',
  prevPage: '上一页',
  nextPage: '下一页',
  listSeparator: '、',
  rangeTo: '至',
  rangeDash: '～',
  minLabel: '下限',
  maxLabel: '上限',
  unitPrefix: '单位：',
  rangeAriaSuffix: '{0}范围',
  minAriaSuffix: '{0}下限',
  maxAriaSuffix: '{0}上限',
  finiteNumberError: '请输入有限数字',
  selectedTagsSuffix: '{0}已选标签',
  openPrefix: '打开{0}：{1}',
  removePrefix: '移除{0}：{1}',
  colon: '：',
  candidatesSuffix: '{0}候选',
  optionsSuffix: '{0}选项',
  searchPrefix: '搜索{0}',
  expandLabel: '展开{0}',
  collapseLabel: '收起{0}',
  loadingCandidates: '候选项加载中…',
  loadingCandidatesWithSelected: '候选项加载中，已选项可先调整',
  loadingMore: '正在加载更多',
  loadMoreFailed: '后续候选项加载失败',
  noMatchingOptions: '无匹配候选项',
  noAddableOptions: '暂无可添加的候选项',
  noOptions: '无候选项',
  alertInfo: '消息',
  alertSuccess: '成功',
  alertWarning: '警告',
  alertError: '错误',
  datePickerLabel: '日期选择器',
  dateLabel: '日期',
  periodLabel: '期间',
  startSuffix: '{0}开始',
  endSuffix: '{0}结束',
  startMonthPlaceholder: '开始月份',
  endMonthPlaceholder: '结束月份',
  startDatePlaceholder: '开始日期',
  endDatePlaceholder: '结束日期',
  selectMonthPlaceholder: '请选择月份',
  selectDatePlaceholder: '请选择日期',
  openDatePicker: '打开日期选择器',
  clearTimeRange: '清除时间范围',
  clearTimePoint: '清除时间点',
  prevYear: '前一年',
  nextYear: '后一年',
  prevMonth: '上个月',
  nextMonth: '下个月',
  weekdays: ['日', '一', '二', '三', '四', '五', '六'],
  monthLabels: ['1 月', '2 月', '3 月', '4 月', '5 月', '6 月', '7 月', '8 月', '9 月', '10 月', '11 月', '12 月'],
  yearSuffix: ' 年',
  monthSuffix: ' 月',
  yearQuarterSingleOnly: '年季选择仅支持单个期间',
  periodBeforeMin: '所选完整期间早于日期下限',
  periodAfterMax: '所选完整期间超过日期上限',
  periodBlocked: '所选期间包含禁选区间',
  pleaseSelectDate: '请选择日期',
  pleaseCompleteRange: '请填写完整的起止期间',
  rangeOrderInvalid: '时间范围 from 不得晚于 to',
  dateNotBefore: '日期不得早于 {0}',
  dateNotAfter: '日期不得晚于 {0}',
  invalidDateFormat: '时间范围 {0} 须为 {1} 格式',
  invalidGregorianDate: '时间范围 {0} 不是有效的公历日期',
};

const EN_US_UI_MESSAGES: UiMessages = {
  all: 'All',
  unlimited: 'Unlimited',
  selectPlaceholder: 'Select',
  searchPlaceholder: 'Search...',
  searchShort: 'Search',
  filterCandidatesPlaceholder: 'Filter options',
  selectAll: 'Select All',
  clear: 'Clear',
  clearFilter: 'Clear filter',
  clearSelectionLabel: 'Clear {0}',
  selectedCount: '{0} selected',
  confirm: 'Confirm',
  cancel: 'Cancel',
  close: 'Close',
  closeDialog: 'Close dialog',
  closeAlert: 'Close alert',
  closeDrawer: 'Close drawer',
  retry: 'Retry',
  more: 'More',
  emptyData: 'No data',
  dataList: 'Data list',
  tabsLabel: 'Tabs',
  paginationLabel: 'Pagination',
  totalRows: '{0} total',
  prevPage: 'Previous',
  nextPage: 'Next',
  listSeparator: ', ',
  rangeTo: 'to',
  rangeDash: '–',
  minLabel: 'Min',
  maxLabel: 'Max',
  unitPrefix: 'Unit: ',
  rangeAriaSuffix: '{0} range',
  minAriaSuffix: '{0} minimum',
  maxAriaSuffix: '{0} maximum',
  finiteNumberError: 'Please enter a valid number',
  selectedTagsSuffix: 'Selected {0} tags',
  openPrefix: 'Open {0}: {1}',
  removePrefix: 'Remove {0}: {1}',
  colon: ': ',
  candidatesSuffix: '{0} options',
  optionsSuffix: '{0} choices',
  searchPrefix: 'Search {0}',
  expandLabel: 'Expand {0}',
  collapseLabel: 'Collapse {0}',
  loadingCandidates: 'Loading options...',
  loadingCandidatesWithSelected: 'Loading options; selected items can still be adjusted',
  loadingMore: 'Loading more...',
  loadMoreFailed: 'Failed to load more options',
  noMatchingOptions: 'No matching options',
  noAddableOptions: 'No more options available',
  noOptions: 'No options',
  alertInfo: 'Info',
  alertSuccess: 'Success',
  alertWarning: 'Warning',
  alertError: 'Error',
  datePickerLabel: 'Date Picker',
  dateLabel: 'Date',
  periodLabel: 'Period',
  startSuffix: '{0} start',
  endSuffix: '{0} end',
  startMonthPlaceholder: 'Start month',
  endMonthPlaceholder: 'End month',
  startDatePlaceholder: 'Start date',
  endDatePlaceholder: 'End date',
  selectMonthPlaceholder: 'Select month',
  selectDatePlaceholder: 'Select date',
  openDatePicker: 'Open date picker',
  clearTimeRange: 'Clear date range',
  clearTimePoint: 'Clear date',
  prevYear: 'Previous year',
  nextYear: 'Next year',
  prevMonth: 'Previous month',
  nextMonth: 'Next month',
  weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  monthLabels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  yearSuffix: '',
  monthSuffix: '',
  yearQuarterSingleOnly: 'Year and quarter selection supports a single period only',
  periodBeforeMin: 'Selected period starts before the minimum allowed date',
  periodAfterMax: 'Selected period ends after the maximum allowed date',
  periodBlocked: 'Selected period overlaps a blocked range',
  pleaseSelectDate: 'Please select a date',
  pleaseCompleteRange: 'Please enter both start and end dates',
  rangeOrderInvalid: 'Start date must not be later than end date',
  dateNotBefore: 'Date must not be earlier than {0}',
  dateNotAfter: 'Date must not be later than {0}',
  invalidDateFormat: 'Date {0} must use {1} format',
  invalidGregorianDate: 'Date {0} is not a valid calendar date',
};

export function uiMessages(locale?: string): UiMessages {
  return isEnglishUiLocale(locale) ? EN_US_UI_MESSAGES : ZH_CN_UI_MESSAGES;
}

export function useUiMessages(explicitLocale?: () => string | undefined): () => UiMessages {
  const readContextLocale = useUiLocale();
  return (): UiMessages => uiMessages(explicitLocale?.() ?? readContextLocale());
}

export function formatUiTemplate(template: string, ...args: Array<string | number>): string {
  return template.replace(/\{\d+\}/g, (token): string =>
    String(args[Number(token.slice(1, -1))] ?? ''),
  );
}
