import { ownEntry } from '../own-entry';
import { isEnglishLocale } from './locale';

/**
 * 纯逻辑层已知中文状态/校验提示的英文映射表。
 * 保留纯逻辑函数默认中文抛错以兼容日志与既有单测，在 UI 呈现边界统一按 locale 翻译。
 */
const ENGINE_ERROR_EXACT_EN: Readonly<Record<string, string>> = {
  等待定稿日期: 'Waiting for finalization date',
  '比较期超出公历范围，请调整时间选择':
    'Comparison period is out of calendar range. Please adjust the period.',
  比较期时间范围不合法: 'Invalid comparison period range',
  '统计截止时间不可用，无法计算同比环比；请刷新数据后重试':
    'Cutoff time is unavailable for period comparison. Please refresh and retry.',
  '所选期间尚无已统计数据，请选择更早的期间':
    'No finalized data for the selected period yet. Please choose an earlier period.',
  近一年必须为已应用的十二个完整自然月: 'Last 1Y must cover 12 complete calendar months.',
  '期间选择与时间范围不一致，请重新选择期间':
    'Period selection does not match the date range. Please reselect.',
  完成期间事实未提供: 'Completed period fact is not provided',
  期间超过可信数据上限: 'Selected period exceeds available data limit',
  所选期间包含显式禁选缺数区间: 'Selected period overlaps a blocked range',
  期间早于声明下限: 'Selected period starts before the allowed minimum',
  期间晚于声明上限: 'Selected period ends after the allowed maximum',
  等待期间事实: 'Waiting for period facts',
  暂无期间数据: 'No period data available',
  期间事实不可用: 'Period facts unavailable',
  日期约束没有可选期间: 'No selectable period under current date constraints',
  查询不支持所选期间粒度: 'Query does not support the selected period granularity',
  期间模式不在允许的: 'Selected period mode is not allowed',
  '期间模式不在允许的 periodModes 中': 'Selected period mode is not allowed',
  '比较期数据加载或计算失败，结果暂不可用。请重试。':
    'Comparison data failed to load or compute. Please retry.',
  '关联数据加载或计算失败，结果暂不可用。请重试。':
    'Joined data failed to load or compute. Please retry.',
  '多来源数据加载失败，请刷新重试。': 'Multi-source data failed to load. Please refresh and retry.',
  '查询超时，请重试': 'Query timed out. Please try again.',
  查询超时: 'Query timed out',
  该操作暂不可用: 'This action is currently unavailable',
  父级定位未完成: 'Parent lookup is incomplete',
  父级匹配失败: 'Failed to match parent record',
  父汇总结果不完整: 'Parent summary result is incomplete',
  '详情参数不完整或无效，请重新选择。':
    'Detail parameters are incomplete or invalid. Please reselect.',
  详情依赖的统计期间尚未就绪: 'Period required by detail view is not ready yet',
  来源筛选尚未通过当前候选确认: 'Source filter has not been confirmed against available options',
  目标页面路由不可用: 'Target page route is unavailable',
  代表处下钻地址必须指向另一个页面: 'Drill-down target must point to another page',
  目标输入契约尚未就绪或不可用: 'Target input contract is unavailable',
  跨页传值不符合导航声明: 'Navigation parameters do not match target contract',
  '来源和目标筛选层级不匹配，请显式传递合法层级': 'Source and target hierarchy levels do not match',
  时间区间不能隐式截成详情单月或单日:
    'A date range cannot be implicitly truncated to a single month or day',
  'URL 指定的区域不在当前授权候选中': 'Region specified in URL is not in authorized options',
  'URL 指定的区域匹配多个层级，请显式指定区域层级':
    'Region in URL matches multiple levels; please specify the level explicitly',
  详情私有筛选不能由页面URL写入: 'Detail-private filters cannot be set from page URL',
  目标筛选取值不在可用候选中: 'Target filter value is not in available options',
  执行快照中的筛选按钮组值不在候选项中:
    'Filter group value in snapshot is not in available options',
  执行快照与页面文档不匹配: 'Execution snapshot does not match page document',
  '页面参数无法生成合法查询条件或内容组，请检查输入值与窗口范围':
    'Page parameters cannot produce valid query filters or section groups',
  时间默认值或可信初始期间不符合声明精度和边界:
    'Default time value does not match declared precision or bounds',
  '时间模式URL必须为合法完整mode/from/to': 'Time mode URL must provide valid mode/from/to',
  筛选初始化值不符合声明或日期边界: 'Initial filter values do not match declaration or date bounds',
  定稿日期无法生成合法的时间默认值: 'Finalization date cannot produce a valid default period',
  页面实例尚未就绪: 'Page runtime is not ready yet',
  '筛选待确认或候选未就绪，暂不能导出页面':
    'Filters are pending confirmation or options; export is unavailable',
  '筛选待确认或候选未就绪，暂不能导出该表':
    'Filters are pending confirmation or options; table export is unavailable',
  报告导出视图适配器未配置: 'Report export view adapter is not configured',
  '仅 Report 页面支持下载整页 PDF': 'Full-page PDF download is only supported on Report pages',
  该导出任务正在执行: 'This export task is already running',
  导出已取消: 'Export cancelled',
  导出失败: 'Export failed',
  'PDF 导出已取消': 'PDF export cancelled',
  当前条件下无可见列: 'No visible columns under current filters',
  子表当前没有可见列: 'No visible columns in child table',
  '父关联字段当前不可见，不能导出': 'Parent link field is hidden and cannot be exported',
  '行键缺失或重复，不能完整导出': 'Row keys are missing or duplicated; export cannot complete',
  置顶汇总不可用: 'Pinned summary is unavailable',
  页面取数未完成: 'Data loading did not complete',
  数值范围不符合有限数字或声明上下限: 'Numeric range violates finite bounds',
  数值范围端点顺序不合法: 'Numeric range start must not exceed end',
  金额单位的币种选择未就绪: 'Currency selection for amount unit is not ready',
  内容格式不受支持: 'Unsupported content format',
  'AI 总结没有返回正文': 'AI summary returned empty content',
  'AI 总结没有可展示的文字': 'AI summary returned no displayable text',
  '数据网关必须实现 fetchData；候选值和指标定义端口可选，声明时必须为函数。':
    'Data gateway must implement fetchData; optional candidate and definition ports must be functions.',
};

const ENGINE_ERROR_PATTERNS_EN: ReadonlyArray<{
  pattern: RegExp;
  format: (match: RegExpExecArray) => string;
}> = [
  {
    pattern: /^日期不得晚于\s+(?<value>.+)$/,
    format: (m): string => `Date must not be later than ${m.groups?.value ?? ''}`,
  },
  {
    pattern: /^月份不得晚于\s+(?<value>.+)$/,
    format: (m): string => `Month must not be later than ${m.groups?.value ?? ''}`,
  },
  {
    pattern: /^期间不得晚于\s+(?<value>.+)$/,
    format: (m): string => `Period must not be later than ${m.groups?.value ?? ''}`,
  },
  {
    pattern: /^期间事实等待输入$/,
    format: (): string => 'Waiting for period facts',
  },
  {
    pattern: /^期间事实不可用$/,
    format: (): string => 'Period facts unavailable',
  },
  {
    pattern:
      /^页面需要协议版本\s+(?<required>.+?)，当前引擎支持\s+(?<supported>.+?)。请使用支持该页面协议版本的引擎。$/,
    format: (m): string =>
      `Page requires schema version ${m.groups?.required ?? ''}, but this engine supports ${m.groups?.supported ?? ''}. Please upgrade the engine.`,
  },
  {
    pattern: /^(?<pageType>.+?)\s+页面必须提供数据网关。$/,
    format: (m): string => `${m.groups?.pageType ?? ''} page requires a dataGateway.`,
  },
  {
    pattern: /^导出准备超过\s+(?<minutes>\d+)\s+分钟$/,
    format: (m): string => `Export preparation timed out after ${m.groups?.minutes ?? ''} minutes`,
  },
  {
    pattern: /^父子导出准备超过\s+(?<minutes>\d+)\s+分钟$/,
    format: (m): string =>
      `Hierarchy export preparation timed out after ${m.groups?.minutes ?? ''} minutes`,
  },
  {
    pattern: /^报告生成超过60秒未取得进展$/,
    format: (): string => 'Report generation timed out after 60 seconds',
  },
  {
    pattern: /^图片生成超过60秒未取得进展$/,
    format: (): string => 'Image export timed out after 60 seconds',
  },
  {
    pattern: /^导出准备超过 60 秒$/,
    format: (): string => 'Export preparation timed out after 60 seconds',
  },
  {
    pattern: /^当前报告尺寸超出图片导出支持范围$/,
    format: (): string => 'Report dimensions exceed PNG export limits',
  },
  {
    pattern: /^图片文件超过 128 MiB 导出上限$/,
    format: (): string => 'PNG file exceeds the 128 MiB export limit',
  },
  {
    pattern: /^目标未声明URL输入：(?<target>.+)$/,
    format: (m): string => `Target does not declare URL input: ${m.groups?.target ?? ''}`,
  },
  {
    pattern: /^显式映射缺少必需值：(?<target>.+)$/,
    format: (m): string => `Missing required mapped value: ${m.groups?.target ?? ''}`,
  },
  {
    pattern: /^目标参数缺失或类型不匹配：(?<target>.+)$/,
    format: (m): string => `Target parameters missing or invalid: ${m.groups?.target ?? ''}`,
  },
];

/**
 * 在 UI 展示边界将引擎内置状态/错误提示按当前 locale 本地化；
 * 中文直接原样返回，英文优先查精确映射再查参数化模板，未知外部错误原文透传。
 */
export function localizeEngineErrorMessage(message: string, locale?: string): string {
  if (!message || !isEnglishLocale(locale)) {
    return message;
  }
  const trimmed = message.trim();
  const exact = ownEntry(ENGINE_ERROR_EXACT_EN, trimmed);
  if (exact !== undefined) {
    return exact;
  }
  for (const entry of ENGINE_ERROR_PATTERNS_EN) {
    const match = entry.pattern.exec(trimmed);
    if (match) {
      return entry.format(match);
    }
  }
  return message;
}
