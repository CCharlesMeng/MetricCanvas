import { isEnglishLocale } from './locale';

/** 英文环境下应直接隐藏的中文纯计数/量词闭集（ADR-0133 及系统性国际化扩展）。 */
export const ENGLISH_HIDDEN_QUANTIFIERS: ReadonlySet<string> = new Set([
  '个',
  '家',
  '户',
  '条',
  '人',
  '次',
  '位',
  '台',
  '名',
  '笔',
  '单',
  '件',
  '项',
  '座',
  '套',
]);

/** 英文环境下的标准计量单位映射闭集（ADR-0133）。 */
export const ENGLISH_UNIT_MAP: Readonly<Record<string, string>> = {
  天: 'd',
  秒: 's',
  分钟: 'min',
  小时: 'h',
  周: 'wk',
  月: 'mo',
  年: 'yr',
  核: 'cores',
  卡: 'cards',
  元: 'CNY',
  美元: 'USD',
  P: 'p',
  p: 'p',
  '%': '%',
  '％': '%',
};

/** 固定中文缩放前缀（按长度降序，确保「百万/十亿」优先于单字前缀匹配）。 */
export const CHINESE_SCALE_PREFIX_EN: ReadonlyArray<readonly [prefix: string, english: string]> = [
  ['百万', 'M'],
  ['十亿', 'B'],
  ['千', 'K'],
  ['万', '10K'],
  ['亿', '100M'],
];

const DATA_RATE_UNIT_PATTERN = /^(?:Bytes|bytes|B|[KMGTPEZY]B|bits|bit|[KMGTPEZY]?b)(?:\/s|ps)?$/;

function splitChineseScalePrefix(unit: string): { scaleEn: string; rest: string } | undefined {
  for (const [prefix, scaleEn] of CHINESE_SCALE_PREFIX_EN) {
    if (unit.startsWith(prefix)) {
      return { scaleEn, rest: unit.slice(prefix.length).trim() };
    }
  }
  return undefined;
}

function resolveBaseUnitEn(
  unit: string,
  pageMessages?: Readonly<Record<string, string>>,
): string | undefined {
  if (pageMessages && Object.hasOwn(pageMessages, unit)) {
    return pageMessages[unit]!;
  }
  if (ENGLISH_HIDDEN_QUANTIFIERS.has(unit)) {
    return '';
  }
  if (Object.hasOwn(ENGLISH_UNIT_MAP, unit)) {
    return ENGLISH_UNIT_MAP[unit]!;
  }
  if (DATA_RATE_UNIT_PATTERN.test(unit)) {
    return unit;
  }
  return undefined;
}

export function isEnglishHiddenQuantifier(unit: string | undefined): boolean {
  if (!unit) {
    return false;
  }
  return ENGLISH_HIDDEN_QUANTIFIERS.has(unit.trim());
}

/**
 * 判断单位是否已由引擎内置组合规则完整覆盖，提取脚本据此决定无需重复写入页面 i18n。
 */
export function isEngineHandledUnit(unit: string | undefined): boolean {
  if (!unit) {
    return true;
  }
  const trimmed = unit.trim();
  if (!trimmed) {
    return true;
  }
  if (resolveBaseUnitEn(trimmed) !== undefined) {
    return true;
  }
  const scaled = splitChineseScalePrefix(trimmed);
  if (!scaled) {
    return false;
  }
  return scaled.rest === '' || resolveBaseUnitEn(scaled.rest) !== undefined;
}

/**
 * 将字段或组件展示单位按当前语种规范化：
 * - 中文保持原值；
 * - 英文优先采用页面显式声明的 `pageMessages`（允许页面显式覆盖「家 -> customers」等），
 *   其次匹配内置隐藏量词与标准计量单位，再按「缩放前缀 × 基础单位」组合解析
 *   （例如 万位 -> 10K、万核 -> 10K cores、亿元 -> 100M CNY）。
 */
export function localizeDisplayUnit(
  unit: string | undefined,
  locale?: string,
  pageMessages?: Readonly<Record<string, string>>,
): string {
  if (!unit) {
    return '';
  }
  const trimmed = unit.trim();
  if (!trimmed || !isEnglishLocale(locale)) {
    return unit;
  }
  const direct = resolveBaseUnitEn(trimmed, pageMessages);
  if (direct !== undefined) {
    return direct;
  }
  const scaled = splitChineseScalePrefix(trimmed);
  if (scaled) {
    if (scaled.rest === '') {
      return scaled.scaleEn;
    }
    const baseEn = resolveBaseUnitEn(scaled.rest, pageMessages);
    if (baseEn !== undefined) {
      return baseEn ? `${scaled.scaleEn} ${baseEn}` : scaled.scaleEn;
    }
  }
  return unit;
}
