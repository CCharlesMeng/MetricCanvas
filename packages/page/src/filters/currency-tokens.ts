/**
 * Canonical currency option token recognition & compact symbol mapping (`人民币`/`CNY`/`RMB` -> `￥`,
 * `美元`/`USD` -> `$`, `欧元`/`EUR` -> `€`), shared between static page lint (`CURRENCY_FILTER_DROPDOWN_FORBIDDEN`)
 * and runtime segmented currency tabs UI.
 */

export type CurrencyTokenCode = 'CNY' | 'USD' | 'EUR';

export interface CurrencyTokenOptionInput {
  readonly value: string;
  readonly label: string;
}

const CNY_TOKEN_RE = /^(?:cny|rmb|人民币|元|￥|¥)$/i;
const USD_TOKEN_RE = /^(?:usd|美元|美金|\$)$/i;
const EUR_TOKEN_RE = /^(?:eur|欧元|€)$/i;

export const CURRENCY_TOKEN_SYMBOLS: Readonly<
  Record<CurrencyTokenCode, { readonly symbol: string; readonly fallbackTitle: string }>
> = {
  CNY: { symbol: '￥', fallbackTitle: '人民币' },
  USD: { symbol: '$', fallbackTitle: '美元' },
  EUR: { symbol: '€', fallbackTitle: '欧元' },
};

export function detectCurrencyToken(option: CurrencyTokenOptionInput): CurrencyTokenCode | undefined {
  const value = option.value.trim();
  const label = option.label.trim();
  if (CNY_TOKEN_RE.test(value) || CNY_TOKEN_RE.test(label)) {
    return 'CNY';
  }
  if (USD_TOKEN_RE.test(value) || USD_TOKEN_RE.test(label)) {
    return 'USD';
  }
  if (EUR_TOKEN_RE.test(value) || EUR_TOKEN_RE.test(label)) {
    return 'EUR';
  }
  return undefined;
}

export function isCurrencyTokenOptionSet(options: readonly CurrencyTokenOptionInput[]): boolean {
  if (options.length < 2 || options.length > 4) {
    return false;
  }
  let hasCny = false;
  let hasUsd = false;
  for (const option of options) {
    const code = detectCurrencyToken(option);
    if (!code) {
      return false;
    }
    hasCny ||= code === 'CNY';
    hasUsd ||= code === 'USD';
  }
  return hasCny && hasUsd;
}
