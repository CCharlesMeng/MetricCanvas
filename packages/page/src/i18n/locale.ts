import { ownEntry } from '../own-entry';

export const DEFAULT_LOCALE = 'zh-CN';

const LOCALE_ALIASES: Readonly<Record<string, string>> = {
  zh: 'zh-CN',
  'zh-cn': 'zh-CN',
  'zh-hans': 'zh-CN',
  'zh-hans-cn': 'zh-CN',
  'zh-tw': 'zh-TW',
  'zh-hant': 'zh-TW',
  en: 'en-US',
  'en-us': 'en-US',
  'en-gb': 'en-GB',
};

/**
 * 归一化语种编码：兼容宿主常见下划线写法（zh_CN / en_US）与大小写差异，
 * 省略或非法输入安全回退默认语种 zh-CN。
 */
export function normalizeLocale(value: string | undefined | null): string {
  if (typeof value !== 'string') {
    return DEFAULT_LOCALE;
  }
  const cleaned = value.trim().replaceAll('_', '-');
  if (!cleaned) {
    return DEFAULT_LOCALE;
  }
  const alias = ownEntry(LOCALE_ALIASES, cleaned.toLowerCase());
  if (alias) {
    return alias;
  }
  const parts = cleaned.split('-');
  if (parts.length === 1 && /^[a-z]{2,3}$/i.test(parts[0])) {
    return parts[0].toLowerCase();
  }
  if (
    parts.length === 2 &&
    /^[a-z]{2,3}$/i.test(parts[0]) &&
    /^(?:[a-z]{2}|\d{3})$/i.test(parts[1])
  ) {
    return `${parts[0].toLowerCase()}-${parts[1].toUpperCase()}`;
  }
  return cleaned;
}

export function isEnglishLocale(locale?: string | null): boolean {
  return normalizeLocale(locale).toLowerCase().startsWith('en');
}

export function isChineseLocale(locale?: string | null): boolean {
  return normalizeLocale(locale).toLowerCase().startsWith('zh');
}

/**
 * 在页面/词典的语种映射中解析最匹配的语种键：先精确命中，再按语言前缀命中。
 */
export function resolveLocaleBundle<T>(
  bundles: Readonly<Record<string, T>> | undefined,
  locale: string | undefined,
): T | undefined {
  if (!bundles) {
    return undefined;
  }
  const normalized = normalizeLocale(locale);
  if (Object.hasOwn(bundles, normalized)) {
    return bundles[normalized];
  }
  const prefix = normalized.split('-')[0].toLowerCase();
  for (const [key, value] of Object.entries(bundles)) {
    if (normalizeLocale(key).split('-')[0].toLowerCase() === prefix) {
      return value;
    }
  }
  return undefined;
}
