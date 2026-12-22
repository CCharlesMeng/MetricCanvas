/**
 * Shared currency switcher detection and compact symbol mapping (`CNY`/`RMB` -> `¥`,
 * `USD` -> `$`) for the fixed Plan-B segmented currency tabs control.
 */
import {
  CURRENCY_TOKEN_SYMBOLS,
  type CurrencyTokenOptionInput,
  detectCurrencyToken,
  isCurrencyTokenOptionSet,
} from '@metriccanvas/page/internal';

export type CurrencyTabOptionInput = CurrencyTokenOptionInput;

export interface CurrencyTabOptionDisplay {
  readonly text: string;
  readonly title?: string;
  readonly ariaLabel?: string;
}

export function isCurrencyOptionSet(options: readonly CurrencyTabOptionInput[]): boolean {
  return isCurrencyTokenOptionSet(options);
}

export function isCurrencyTabsMode(
  display: 'select' | 'tabs' | 'tree' | 'search' | undefined,
  options: readonly CurrencyTabOptionInput[],
): boolean {
  return display === 'tabs' && isCurrencyOptionSet(options);
}

export function formatCurrencyTabOption(
  option: CurrencyTabOptionInput,
  currencyTabs: boolean,
): CurrencyTabOptionDisplay {
  if (!currencyTabs) {
    return { text: option.label };
  }
  const code = detectCurrencyToken(option);
  if (!code) {
    return { text: option.label };
  }
  const { symbol, fallbackTitle } = CURRENCY_TOKEN_SYMBOLS[code];
  const rawLabel = option.label.trim();
  const title = rawLabel && rawLabel !== symbol ? rawLabel : fallbackTitle;
  return {
    text: symbol,
    title,
    ariaLabel: title,
  };
}
