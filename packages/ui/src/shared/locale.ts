import { getContext, setContext } from 'svelte';

export const DEFAULT_UI_LOCALE = 'zh-CN';

export const UI_LOCALE_CONTEXT = Symbol('metriccanvas-ui-locale');

export type UiLocaleReader = () => string;

const DEFAULT_READER: UiLocaleReader = (): string => DEFAULT_UI_LOCALE;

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

/** 归一化 UI 语种标识，兼容下划线与大小写差异，缺省回退 zh-CN。 */
export function normalizeUiLocale(value?: string | null): string {
  if (typeof value !== 'string') {
    return DEFAULT_UI_LOCALE;
  }
  const cleaned = value.trim().replaceAll('_', '-');
  if (!cleaned) {
    return DEFAULT_UI_LOCALE;
  }
  const alias = LOCALE_ALIASES[cleaned.toLowerCase()];
  if (alias) {
    return alias;
  }
  const parts = cleaned.split('-');
  if (parts.length === 1 && /^[a-z]{2,3}$/i.test(parts[0]!)) {
    return parts[0]!.toLowerCase();
  }
  if (
    parts.length === 2 &&
    /^[a-z]{2,3}$/i.test(parts[0]!) &&
    /^(?:[a-z]{2}|\d{3})$/i.test(parts[1]!)
  ) {
    return `${parts[0]!.toLowerCase()}-${parts[1]!.toUpperCase()}`;
  }
  return cleaned;
}

export function isEnglishUiLocale(locale?: string | null): boolean {
  return normalizeUiLocale(locale).toLowerCase().startsWith('en');
}

/** 在统一运行时根部单点注册响应式语种读取器，所有 UI 原语自动继承。 */
export function setUiLocale(reader: UiLocaleReader): void {
  setContext(UI_LOCALE_CONTEXT, reader);
}

/** 读取当前组件树注入的响应式语种；脱离 Svelte 上下文时安全回退 zh-CN。 */
export function useUiLocale(): UiLocaleReader {
  try {
    return getContext<UiLocaleReader | undefined>(UI_LOCALE_CONTEXT) ?? DEFAULT_READER;
  } catch {
    return DEFAULT_READER;
  }
}

export function currentUiLocale(explicit?: string): string {
  if (explicit !== undefined) {
    return normalizeUiLocale(explicit);
  }
  return normalizeUiLocale(useUiLocale()());
}
