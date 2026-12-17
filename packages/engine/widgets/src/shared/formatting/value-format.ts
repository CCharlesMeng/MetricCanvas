import type { FieldValue, ValueFormat, ValueFormatPreset } from '@metriccanvas/page/internal';
import {
  basicNumberFormat,
  formatPeriod,
  isDictionaryValueFormat,
  isEnglishLocale,
  isTimeValueFormat,
} from '@metriccanvas/page/internal';
import { formatTime } from './time-format';
import { lookupDisplayDictionary, type DisplayDictionaries } from './display-dictionary';
import { formatAdaptiveMoney } from './adaptive-money-format';
import { currentWidgetLocale } from '../contexts/locale-context';
import { adaptiveNumericText } from './numeric-presentation';
import { mobilePresentation } from '../contexts/widget-contexts';
import { ratioLimitText } from './absolute-display-limit';
import { numericScale } from './numeric-scale';

export type ValuePolarity = 'positive' | 'negative' | 'neutral';
type SignedNumberFormat = Extract<ValueFormat, `number${string}-signed`>;

interface SignedPresentation {
  text: string;
  polarity: ValuePolarity;
}

export const DEFAULT_NULL_TEXT = '—';
export interface ValueFormatContext {
  unit?: string;
  mobile?: boolean;
  displayUnit?: string;
  absoluteDisplayLimit?: number;
  locale?: string;
  displayDictionaries?: DisplayDictionaries;
}

/** 是否呈现真实值；0、false 和恰好等于缺省文案的文本均有效。 */
export function hasDisplayValue(value?: FieldValue): value is NonNullable<FieldValue> {
  return value != null && (typeof value !== 'number' || Number.isFinite(value));
}

/**
 * 将数据快照中的原始值翻译为展示文本。
 * 百分比值沿用数据服务约定:4.24 表示 4.24%,不在组件侧乘 100。
 */
export function formatValue(
  value?: FieldValue,
  format?: ValueFormat,
  missingText = DEFAULT_NULL_TEXT,
  context: ValueFormatContext = {},
): string {
  if (!hasDisplayValue(value)) {
    return missingValueText(missingText);
  }
  if (!format && typeof value !== 'number') {
    return String(value);
  }
  const effectiveFormat: ValueFormat = format ?? 'number';
  const activeLocale = currentWidgetLocale(context.locale);
  if (effectiveFormat === 'text') {
    return String(value);
  }
  if (isTimeValueFormat(effectiveFormat)) {
    return formatTime(value, effectiveFormat, activeLocale);
  }
  if (isDictionaryValueFormat(effectiveFormat)) {
    return (
      lookupDisplayDictionary(context.displayDictionaries ?? null, effectiveFormat.id, value) ??
      String(value)
    );
  }
  if (effectiveFormat === 'period') {
    return formatPeriod(String(value), activeLocale);
  }
  if (effectiveFormat === 'date') {
    return formatDate(value);
  }
  if (effectiveFormat === 'date-month-day') {
    const date = formatDate(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date;
  }

  const numeric = finiteNumber(value);
  if (numeric === undefined) {
    return String(value);
  }

  return formatNumericValue(numeric, effectiveFormat, { ...context, locale: activeLocale });
}

function missingValueText(text: string): string {
  return ['--', '- -', '—', '–', '-', '--%', '- -%'].includes(text) ? DEFAULT_NULL_TEXT : text;
}

function formatNumericValue(
  numeric: number,
  format: ValueFormatPreset,
  context: ValueFormatContext,
): string {
  if (context.absoluteDisplayLimit === undefined) {
    const limited = ratioLimitText(numeric, format, context.displayUnit, context.locale);
    if (limited !== undefined) {
      return limited;
    }
  }
  const adaptive = adaptiveNumericText(
    numeric,
    format,
    context.unit,
    context.mobile ?? mobilePresentation(),
    context.locale,
  );
  if (adaptive !== undefined) {
    return adaptive;
  }
  if (format === 'percent-raw') {
    return `${numeric}%`;
  }
  if (format === 'yoy-p-signed' || format === 'points-1-signed') {
    return pointValueText(numeric, format, context.locale);
  }
  const percent = /^percent-(?<digits>[012])(?<signed>-signed)?$/.exec(format)?.groups;
  if (percent) {
    return `${percent.signed && numeric > 0 ? '+' : ''}${formatNumber(numeric, Number(percent.digits))}%`;
  }
  return formatStandardNumber(numeric, format, context.locale);
}

function pointValueText(
  value: number,
  format: 'points-1-signed' | 'yoy-p-signed',
  locale?: string,
): string {
  const unit = isEnglishLocale(locale) ? 'p' : 'P';
  if (format === 'yoy-p-signed') {
    return yoyPresentation(value, unit).text;
  }
  return `${signedNumberPresentation(value, 'number-1-ungrouped-signed').text}${unit}`;
}

function formatStandardNumber(numeric: number, format: ValueFormatPreset, locale?: string): string {
  if (isSignedNumberFormat(format)) {
    return signedNumberPresentation(numeric, format).text;
  }
  const basic = basicNumberFormat(format);
  if (basic) {
    return basicNumberText(numeric, basic);
  }
  switch (format) {
    case 'cny-adaptive-trimmed':
    case 'cny-adaptive-trimmed-no-yuan':
    case 'usd-adaptive-km':
      return formatAdaptiveMoney(numeric, format, locale);
    default:
      return formatCompactNumber(numeric, format, locale);
  }
}

/** 新增 signed 数值格式按展示精度判断方向；其它格式仍按原始值。 */
export function valuePolarity(value?: FieldValue, format?: ValueFormat): ValuePolarity {
  const numeric = finiteNumber(value);
  if (numeric === undefined || numeric === 0) {
    return 'neutral';
  }
  if (format === 'yoy-p-signed') {
    return yoyPresentation(numeric).polarity;
  }
  if (format === 'points-1-signed') {
    return signedNumberPresentation(numeric, 'number-1-signed').polarity;
  }
  if (isSignedNumberFormat(format)) {
    return signedNumberPresentation(numeric, format).polarity;
  }
  return numeric > 0 ? 'positive' : 'negative';
}

/** 同比先按两位小数舍入，再乘100；最后的整数格式消除二进制乘法尾数。 */
function yoyPresentation(value: number, unit = 'P'): SignedPresentation {
  const rounded = signedNumberPresentation(value, 'number-2-ungrouped-signed');
  const magnitude = formatNumber(Number(rounded.text) * 100, 0);
  return {
    text: `${rounded.polarity === 'positive' ? '+' : ''}${magnitude}${unit}`,
    polarity: rounded.polarity,
  };
}

export function isSignedNumberFormat(format?: ValueFormat): format is SignedNumberFormat {
  return typeof format === 'string' && format.startsWith('number') && format.endsWith('-signed');
}

/** 文本与方向共用同一次舍入，负零及舍入到零均无符号。 */
function signedNumberPresentation(
  value: number,
  format: SignedNumberFormat,
): SignedPresentation {
  const options = basicNumberFormat(format);
  if (!options) {
    throw new TypeError('Signed presentation requires a basic number format.');
  }
  const magnitude = basicNumberText(Math.abs(value), options);
  let polarity: ValuePolarity = 'neutral';
  if (Number(magnitude.replaceAll(',', '')) !== 0) {
    polarity = value > 0 ? 'positive' : 'negative';
  }
  const sign = { positive: '+', negative: '-', neutral: '' }[polarity];
  return { text: `${sign}${magnitude}`, polarity };
}

/** Group the original decimal text without imposing Intl's default three-digit rounding. */
function groupNumberText(text: string): string {
  if (/[eE]/.test(text)) {
    return text;
  }
  const [integer, fraction] = text.split('.');
  const grouped = integer.replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

function basicNumberText(
  value: number,
  options: NonNullable<ReturnType<typeof basicNumberFormat>>,
): string {
  if (options.digits === undefined) {
    return options.grouped ? groupNumberText(String(value)) : String(value);
  }
  return formatNumber(value, options.digits, options.grouped).replace(/^-0$/, '0');
}

/**
 * 数据值 → 有限数字。空值、布尔、空串、非数值字符串与 NaN/Infinity 一律视为缺失。
 * 展示格式化、表格 rateBar 与图表的数据缺口(折线断开、柱条不画)共用这一份判定。
 */
export function finiteNumber(value?: FieldValue): number | undefined {
  if (value == null) {
    return undefined;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  if (value.trim() === '') {
    return undefined;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

/**
 * 数值 → 以「万」为单位的数字文本(不含单位后缀)。
 * compact-wan 预设、图表数值标签与轴刻度共用这一份换算与舍入,
 * 不得在组件目录内另写 /1e4 + 取整的第二实现。
 */
export function wanUnits(value: number, fractionDigits = 0, grouped = true): string {
  return formatNumber(value / 1e4, fractionDigits, grouped);
}

function formatNumber(
  value: number,
  fractionDigits?: number,
  grouped = false,
): string {
  return new Intl.NumberFormat('en-US', {
    useGrouping: grouped,
    ...(fractionDigits === undefined
      ? {}
      : {
          minimumFractionDigits: 0,
          maximumFractionDigits: fractionDigits,
        }),
  }).format(value);
}

function formatDate(value: FieldValue): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const calendarDate = /^(?<date>\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/.exec(trimmed);
    return calendarDate?.groups?.date ?? trimmed;
  }

  if (typeof value !== 'number') {
    return String(value);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().slice(0, 10);
}

function formatCompactNumber(numeric: number, format: ValueFormatPreset, locale?: string): string {
  const scale = numericScale(format, Math.abs(numeric), '', false, locale);
  if (!scale) {
    return String(numeric);
  }
  const body = formatNumber(Math.abs(numeric) / scale.divisor, scale.digits, scale.grouped);
  const sign = numeric < 0 && Number(body.replaceAll(',', '')) !== 0 ? '-' : '';
  return `${sign}${scale.prefix ?? ''}${body}${scale.unit}`;
}
