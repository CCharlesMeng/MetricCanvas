/**
 * Minimal locale formatting tokens needed by core page validation/text resolution
 * (`amount-filter.ts`, `text-value.ts`) without pulling browser-only `ui-messages.ts`
 * into offline Node CLI bundles.
 */
import { isEnglishLocale } from './locale';

export interface CoreTextTokens {
  readonly allPeriods: string;
  readonly all: string;
  readonly unlimited: string;
  readonly untitled: string;
  readonly rangeTo: string;
  readonly rangeDash: string;
  readonly listSeparator: string;
}

const ZH_CN_CORE_TOKENS: CoreTextTokens = {
  allPeriods: '全部期间',
  all: '全部',
  unlimited: '不限',
  untitled: '未命名',
  rangeTo: ' 至 ',
  rangeDash: '～',
  listSeparator: '、',
};

const EN_US_CORE_TOKENS: CoreTextTokens = {
  allPeriods: 'All Periods',
  all: 'All',
  unlimited: 'Unlimited',
  untitled: 'Untitled',
  rangeTo: ' to ',
  rangeDash: '–',
  listSeparator: ', ',
};

export function coreTextTokens(locale?: string): CoreTextTokens {
  return isEnglishLocale(locale) ? EN_US_CORE_TOKENS : ZH_CN_CORE_TOKENS;
}
