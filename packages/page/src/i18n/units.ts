import { isEnglishLocale } from './locale';

/** 英文环境下应直接隐藏的中文量词闭集（ADR-0133）。 */
export const ENGLISH_HIDDEN_QUANTIFIERS: ReadonlySet<string> = new Set([
  '个',
  '家',
  '户',
  '条',
  '人',
  '次',
]);

/** 英文环境下的标准计量单位映射闭集（ADR-0133）。 */
export const ENGLISH_UNIT_MAP: Readonly<Record<string, string>> = {
  天: 'd',
  分钟: 'min',
  小时: 'h',
  核: 'cores',
  卡: 'cards',
  台: '',
  元: 'CNY',
  美元: 'USD',
  P: 'p',
  p: 'p',
  '%': '%',
  '％': '%',
};

/** 固定中文缩放单位前缀的英文显示映射（用于表头/轴标题静态单位标注）。 */
const SCALED_DISPLAY_UNIT_EN: Readonly<Record<string, string>> = {
  千: 'K',
  万: '10K',
  百万: 'M',
  亿: '100M',
  十亿: 'B',
  万元: '10K CNY',
  亿元: '100M CNY',
  万美元: '10K USD',
  百万美元: 'M USD',
  万个: '10K',
  万家: '10K',
  万人: '10K',
  万户: '10K',
  万条: '10K',
  万次: '10K',
  千分钟: 'K min',
  万分钟: '10K min',
  万核: '10K cores',
  亿核: '100M cores',
  万卡: '10K cards',
  亿卡: '100M cards',
  万台: '10K',
  亿台: '100M',
};

export function isEnglishHiddenQuantifier(unit: string | undefined): boolean {
  if (!unit) return false;
  return ENGLISH_HIDDEN_QUANTIFIERS.has(unit.trim());
}

/**
 * 判断单位是否已由引擎内置规则完整覆盖，提取脚本据此决定无需重复写入页面 i18n。
 */
export function isEngineHandledUnit(unit: string | undefined): boolean {
  if (!unit) return true;
  const trimmed = unit.trim();
  if (!trimmed) return true;
  if (ENGLISH_HIDDEN_QUANTIFIERS.has(trimmed)) return true;
  if (Object.hasOwn(ENGLISH_UNIT_MAP, trimmed)) return true;
  if (Object.hasOwn(SCALED_DISPLAY_UNIT_EN, trimmed)) return true;
  return /^(?:Bytes|bytes|B|[KMGTPEZY]B|bits|bit|[KMGTPEZY]?b)(?:\/s|ps)?$/.test(trimmed);
}

/**
 * 将字段或组件展示单位按当前语种规范化：
 * - 中文保持原值；
 * - 英文隐藏中文量词（个/家/户/条/人/次），映射标准计量单位（天->d 等），
 *   并将中文缩放单位（万/亿/万元等）按 ADR-0133 换算表转换。
 */
export function localizeDisplayUnit(
  unit: string | undefined,
  locale?: string,
  fallbackMessages?: Readonly<Record<string, string>>,
): string {
  if (!unit) return '';
  const trimmed = unit.trim();
  if (!trimmed || !isEnglishLocale(locale)) return unit;
  if (ENGLISH_HIDDEN_QUANTIFIERS.has(trimmed)) return '';
  if (Object.hasOwn(ENGLISH_UNIT_MAP, trimmed)) return ENGLISH_UNIT_MAP[trimmed]!;
  if (Object.hasOwn(SCALED_DISPLAY_UNIT_EN, trimmed)) return SCALED_DISPLAY_UNIT_EN[trimmed]!;
  if (fallbackMessages && Object.hasOwn(fallbackMessages, trimmed)) {
    return fallbackMessages[trimmed]!;
  }
  return unit;
}
