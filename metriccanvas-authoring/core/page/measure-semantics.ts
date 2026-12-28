/**
 * Shared authoring-time measure semantics for `page.scaffold`, `table.scaffold`,
 * and `dataSource.build`. Resolves page currency (defaulting to CNY when omitted)
 * and identifies base-unit monetary measures without double-scaling pre-scaled units.
 */

export type PageCurrency = 'CNY' | 'USD';

const PERCENT_RATE_RE = /(?:率|占比|比例)$/;
const SIGNED_RATE_RE = /(?:同比|环比|增速|增长率|变动率)/;
const PRE_SCALED_UNIT_RE =
  /(?:万|亿|千|百万|million|billion|thousand|(?:\(|（)\s*(?:k|m|b|万元|亿元|万美元|亿美元|千元)\s*(?:\)|）))/i;
const NON_MONEY_SUFFIX_RE =
  /(?:数|量|次|个|家|户|笔|单|件|人|天|日|月|年|小时|分钟|秒|率|比|分|评分|得分|指数|系数|排名|名次|编码|编号|id)$/i;
const BASE_CURRENCY_UNITS = new Set([
  '',
  '元',
  '人民币',
  '人民币元',
  'cny',
  'rmb',
  '¥',
  '美元',
  'usd',
  '$',
]);
const MONETARY_NAME_RE =
  /(?:金额|营收|收入|销售额|签约额|成交额|合同额|回款额|回款|流水|费用|成本|利润|毛利|净利|预算|货款|应收|应付|客单价|单价|总价|净额|总额|产值|gmv|\b(?:amount|revenue|sales|cost|profit|budget|price|income|spend|expense)\b)/i;
const NON_MONEY_FORMAT_PREFIXES = [
  'percent-',
  'points-',
  'yoy-',
  'count-',
  'resource-',
  'bytes-',
  'minutes-',
  'messages-',
  'billing-',
];

export interface MeasureSemanticsHint {
  type?: string;
  currency?: unknown;
  unit?: string;
  format?: string;
}

export function normalizePageCurrency(raw: unknown): PageCurrency | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const token = raw.trim().toUpperCase();
  if (token === 'USD' || token === '美元') {
    return 'USD';
  }
  if (token === 'CNY' || token === 'RMB' || token === '人民币') {
    return 'CNY';
  }
  return undefined;
}

export function resolvePageCurrency(raw: unknown): PageCurrency {
  return normalizePageCurrency(raw) ?? 'CNY';
}

export function currencyBaseUnit(currency: PageCurrency): string {
  return currency === 'USD' ? '美元' : '元';
}

export function inferMeasureRateFormat(
  queryField: string,
  explicitFormat?: string,
): string | undefined {
  if (explicitFormat) {
    return explicitFormat;
  }
  if (SIGNED_RATE_RE.test(queryField)) {
    return 'percent-adaptive-signed';
  }
  if (PERCENT_RATE_RE.test(queryField)) {
    return 'percent-1';
  }
  return undefined;
}

export function inferFallbackMeasureUnit(queryField: string, moneyCurrency?: PageCurrency): string {
  if (moneyCurrency) {
    return currencyBaseUnit(moneyCurrency);
  }
  return PERCENT_RATE_RE.test(queryField) ? '%' : '数值';
}

function currencyFromFormat(format?: string): PageCurrency | undefined {
  if (!format) {
    return undefined;
  }
  if (format.startsWith('usd-')) {
    return 'USD';
  }
  if (format.startsWith('cny-')) {
    return 'CNY';
  }
  return undefined;
}

function hasNonMoneyFormat(format?: string): boolean {
  if (!format) {
    return false;
  }
  return NON_MONEY_FORMAT_PREFIXES.some((prefix): boolean => format.startsWith(prefix));
}

function hasPreScaledOrPhysicalUnit(queryField: string, unit?: string): boolean {
  const trimmedUnit = unit?.trim() ?? '';
  if (PRE_SCALED_UNIT_RE.test(queryField) || PRE_SCALED_UNIT_RE.test(trimmedUnit)) {
    return true;
  }
  return trimmedUnit.length > 0 && !BASE_CURRENCY_UNITS.has(trimmedUnit.toLowerCase());
}

/**
 * Decides whether a measure field should be emitted as `type: "money"` and which
 * static currency applies (`pageCurrency` defaults to `CNY` when omitted).
 */
export function resolveMeasureMoneyCurrency(
  queryField: string,
  pageCurrency: PageCurrency,
  hint: MeasureSemanticsHint = {},
): PageCurrency | undefined {
  const explicitCurrency = normalizePageCurrency(hint.currency) ?? currencyFromFormat(hint.format);
  if (hint.type === 'money') {
    return explicitCurrency ?? pageCurrency;
  }
  if (hint.type !== undefined) {
    return undefined;
  }
  if (explicitCurrency) {
    return explicitCurrency;
  }
  if (
    hasNonMoneyFormat(hint.format) ||
    SIGNED_RATE_RE.test(queryField) ||
    PERCENT_RATE_RE.test(queryField)
  ) {
    return undefined;
  }
  if (
    hasPreScaledOrPhysicalUnit(queryField, hint.unit) ||
    NON_MONEY_SUFFIX_RE.test(queryField.trim())
  ) {
    return undefined;
  }
  return MONETARY_NAME_RE.test(queryField) ? pageCurrency : undefined;
}
