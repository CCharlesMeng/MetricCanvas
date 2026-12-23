/**
 * Single source of truth for IOC header primary filter ordering (1B tiered policy):
 * - Hard tier (blocking lint warning): scope boolean switches -> currency -> time -> other filters
 * - Soft tier (non-blocking advisory): recommended sub-ordering inside scope switches and other filters
 *
 * Consumed by both `@metriccanvas/page` static lint and authoring/Relay evaluation scorers.
 */
import { isCurrencyTokenOptionSet } from '../filters/currency-tokens';
import {
  IOC_CURRENCY_FILTER_ID,
  IOC_KEY_OFFICE_CANONICAL_ID,
  IOC_PERIOD_FILTER_ID,
} from './ioc-header-controls';

type JsonObj = Record<string, unknown>;

export type BuiltinHeaderControlType =
  | 'keyOfficeFilter'
  | 'currencyFilter'
  | 'periodFilter'
  | 'regionFilter';

export interface HeaderOrderItem {
  readonly id: string;
  readonly label: string;
  readonly type?: string;
  readonly display?: string;
  readonly options?: unknown;
  readonly hasCandidateWindow?: boolean;
  readonly builtinControlType?: BuiltinHeaderControlType;
}

export interface HeaderOrderContext {
  readonly queryBoundFilters: ReadonlySet<string>;
  readonly numberRangeUnitFilters?: ReadonlySet<string>;
}

export interface HeaderOrderPair {
  readonly itemId: string;
  readonly itemLabel: string;
  readonly beforeId: string;
  readonly beforeLabel: string;
}

export interface HeaderOrderEvaluation {
  readonly sourceKey: 'components' | 'filterIds';
  readonly primaryIds: readonly string[];
  readonly hardOutOfOrder: boolean;
  readonly advisoryOutOfOrder: boolean;
  readonly recommendedOrder: readonly string[];
  readonly hardViolation?: HeaderOrderPair;
  readonly advisoryViolation?: HeaderOrderPair;
}

const KEY_OFFICE_IDS = new Set(['key-office', 'key-national-only', 'key-rep-only']);

const LIST_TAG_BOOLEAN_RE = /是否突破|是否上量|breakthrough|growth/i;
const SCOPE_BOOLEAN_ID_RE =
  /key[-_]?rep|key[-_]?only|key[-_]?office|top[-_]?100|overseas|chinese[-_]?overseas|^yw$|include[-_]?yw|parent[-_]?customer/i;
const SCOPE_BOOLEAN_LABEL_RE = /仅看|重点国代|Top\s*100|含\s*YW|中资出海|父客户视角/i;

const SCOPE_BOOLEAN_SUB_RULES: ReadonlyArray<readonly [RegExp, number]> = [
  [/top\s*100|top[-_]?100/i, 10],
  [/重点国代|key[-_]?office|key[-_]?national|key[-_]?rep/i, 20],
  [/含\s*yw|include[-_]?yw|^yw$/i, 30],
  [/中资出海|overseas/i, 40],
  [/父客户视角|parent[-_]?customer/i, 50],
];

const OTHER_FILTER_SUB_RULES: ReadonlyArray<readonly [RegExp, number]> = [
  // Organization / customer / industry
  [/产业|sector|lv2[-_]?prod/i, 110],
  [/^region$|区域|代表处|地区部/i, 120],
  [/客户分类|NA\s*类型|customer[-_]?(?:class|category)|na[-_]?type/i, 130],
  [/云行业|行业|trade|industry/i, 140],
  [/拓展部|dev[-_]?dept/i, 150],
  [/父子客户|parent[-_]?child/i, 160],
  // Business attributes
  [/活动类型|activity[-_]?type/i, 210],
  [/业务类型|business[-_]?type|biz[-_]?type/i, 220],
  [/跨\s*BG|cross[-_]?bg/i, 230],
  [/项目级别|项目等级|project[-_]?level/i, 240],
  [/超期状态|overdue/i, 250],
  [/机会点阶段|opportunity[-_]?stage/i, 260],
  // List sorting / tagging
  [/客户排序|排序|customer[-_]?sort/i, 410],
  [/是否突破|breakthrough/i, 420],
  [/是否上量|growth/i, 430],
  // Trailing controls
  [/模型类型|model[-_]?type/i, 510],
  [/激励策略|incentive/i, 520],
  [/月份多选|month[-_]?select/i, 530],
  [/模式切换|mode[-_]?switch/i, 540],
];

function isObj(value: unknown): value is JsonObj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStr(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function isCurrencyOptionList(options: unknown): boolean {
  if (!Array.isArray(options) || options.length < 2 || options.length > 4) {
    return false;
  }
  const normalized: Array<{ value: string; label: string }> = [];
  for (const option of options as readonly unknown[]) {
    if (!isObj(option)) {
      return false;
    }
    normalized.push({
      value: typeof option.value === 'string' ? option.value : '',
      label: typeof option.label === 'string' ? option.label : '',
    });
  }
  return isCurrencyTokenOptionSet(normalized);
}

function isCurrencyHeaderItem(item: HeaderOrderItem, ctx: HeaderOrderContext): boolean {
  if (item.builtinControlType === 'currencyFilter') {
    return true;
  }
  if (ctx.numberRangeUnitFilters?.has(item.id)) {
    return true;
  }
  return isCurrencyOptionList(item.options);
}

function isScopeBooleanHeaderItem(item: HeaderOrderItem, ctx: HeaderOrderContext): boolean {
  if (item.builtinControlType === 'keyOfficeFilter') {
    return true;
  }
  if (item.type !== 'boolean') {
    return false;
  }
  const haystack = `${item.id} ${item.label}`;
  if (LIST_TAG_BOOLEAN_RE.test(haystack)) {
    return false;
  }
  if (
    KEY_OFFICE_IDS.has(item.id) ||
    SCOPE_BOOLEAN_ID_RE.test(item.id) ||
    SCOPE_BOOLEAN_LABEL_RE.test(item.label)
  ) {
    return true;
  }
  return ctx.queryBoundFilters.has(item.id);
}

/**
 * Hard tier (0..3):
 * 0 = scope boolean switches, 1 = currency, 2 = time, 3 = remaining filters.
 */
export function headerHardOrderRank(item: HeaderOrderItem, ctx: HeaderOrderContext): number {
  if (isScopeBooleanHeaderItem(item, ctx)) {
    return 0;
  }
  if (isCurrencyHeaderItem(item, ctx)) {
    return 1;
  }
  if (
    item.builtinControlType === 'periodFilter' ||
    item.type === 'timeRange' ||
    item.type === 'timePoint'
  ) {
    return 2;
  }
  return 3;
}

function matchSubRank(
  haystack: string,
  rules: ReadonlyArray<readonly [RegExp, number]>,
): number | undefined {
  for (const [pattern, rank] of rules) {
    if (pattern.test(haystack)) {
      return rank;
    }
  }
  return undefined;
}

/**
 * Soft sub-rank inside tier 0 or tier 3. Returns undefined for custom/unclassified filters
 * so advisory checks stay tolerant and never false-positive on custom business names.
 */
export function headerSoftSubRank(item: HeaderOrderItem, hardRank: number): number | undefined {
  const haystack = `${item.id} ${item.label}`;
  if (hardRank === 0) {
    if (item.builtinControlType === 'keyOfficeFilter') {
      return 20;
    }
    return matchSubRank(haystack, SCOPE_BOOLEAN_SUB_RULES);
  }
  if (hardRank !== 3) {
    return undefined;
  }
  if (item.builtinControlType === 'regionFilter') {
    return 120;
  }
  if (item.type === 'numberRange') {
    return 310;
  }
  if (item.hasCandidateWindow) {
    return 530;
  }
  return matchSubRank(haystack, OTHER_FILTER_SUB_RULES);
}

function collectMovedFilterRowIds(rows: unknown): Set<string> {
  const moved = new Set<string>();
  if (!Array.isArray(rows)) {
    return moved;
  }
  for (const row of rows as readonly unknown[]) {
    if (!isObj(row) || !Array.isArray(row.filterIds)) {
      continue;
    }
    for (const id of row.filterIds as readonly unknown[]) {
      if (typeof id === 'string') {
        moved.add(id);
      }
    }
  }
  return moved;
}

function itemFromFilterDef(id: string, def?: JsonObj): HeaderOrderItem | undefined {
  if (!def) {
    return undefined;
  }
  return {
    id,
    label: asStr(def.label) ?? asStr(def.emptyLabel) ?? id,
    type: asStr(def.type),
    display: asStr(def.display),
    options: def.options,
    hasCandidateWindow: isObj(def.candidateWindow),
  };
}

function itemFromHeaderControl(
  control: unknown,
  filterMap: ReadonlyMap<string, JsonObj>,
): HeaderOrderItem | undefined {
  if (!isObj(control)) {
    return undefined;
  }
  const type = asStr(control.type);
  const props = isObj(control.props) ? control.props : undefined;
  if (type === 'keyOfficeFilter') {
    return {
      id: IOC_KEY_OFFICE_CANONICAL_ID,
      label: asStr(props?.label) ?? '仅看重点国代',
      type: 'boolean',
      builtinControlType: 'keyOfficeFilter',
    };
  }
  if (type === 'currencyFilter') {
    return {
      id: IOC_CURRENCY_FILTER_ID,
      label: asStr(props?.label) ?? '币种',
      type: 'dimension',
      display: 'tabs',
      options: props?.options,
      builtinControlType: 'currencyFilter',
    };
  }
  if (type === 'periodFilter') {
    return {
      id: IOC_PERIOD_FILTER_ID,
      label: asStr(props?.label) ?? '统计期间',
      type: 'timeRange',
      display: 'period',
      builtinControlType: 'periodFilter',
    };
  }
  if (type === 'regionFilter') {
    return {
      id: 'region',
      label: '区域',
      type: 'dimension',
      display: 'tree',
      builtinControlType: 'regionFilter',
    };
  }
  if (type === 'filterControl') {
    const filterId = asStr(props?.filterId);
    return filterId ? itemFromFilterDef(filterId, filterMap.get(filterId)) : undefined;
  }
  return undefined;
}

export function extractPrimaryHeaderItems(
  headerProps: JsonObj,
  filterMap: ReadonlyMap<string, JsonObj>,
): { readonly sourceKey: 'components' | 'filterIds'; readonly items: HeaderOrderItem[] } {
  const moved = collectMovedFilterRowIds(headerProps.filterRows);
  if (Array.isArray(headerProps.components)) {
    const items: HeaderOrderItem[] = [];
    for (const control of headerProps.components as readonly unknown[]) {
      const item = itemFromHeaderControl(control, filterMap);
      if (item && !moved.has(item.id)) {
        items.push(item);
      }
    }
    return { sourceKey: 'components', items };
  }
  const items: HeaderOrderItem[] = [];
  if (Array.isArray(headerProps.filterIds)) {
    for (const id of headerProps.filterIds as readonly unknown[]) {
      if (typeof id !== 'string' || moved.has(id)) {
        continue;
      }
      const item = itemFromFilterDef(id, filterMap.get(id));
      if (item) {
        items.push(item);
      }
    }
  }
  return { sourceKey: 'filterIds', items };
}

function findHardViolation(
  ranked: ReadonlyArray<{ readonly item: HeaderOrderItem; readonly hard: number }>,
): HeaderOrderPair | undefined {
  let maxHard = -1;
  let maxItem: HeaderOrderItem | undefined;
  for (const entry of ranked) {
    if (entry.hard < maxHard && maxItem) {
      return {
        itemId: entry.item.id,
        itemLabel: entry.item.label,
        beforeId: maxItem.id,
        beforeLabel: maxItem.label,
      };
    }
    if (entry.hard > maxHard) {
      maxHard = entry.hard;
      maxItem = entry.item;
    }
  }
  return undefined;
}

function findAdvisoryViolation(
  ranked: ReadonlyArray<{
    readonly item: HeaderOrderItem;
    readonly hard: number;
    readonly soft?: number;
  }>,
): HeaderOrderPair | undefined {
  const maxSoftByHard = new Map<number, { soft: number; item: HeaderOrderItem }>();
  for (const entry of ranked) {
    if (entry.soft === undefined) {
      continue;
    }
    const prev = maxSoftByHard.get(entry.hard);
    if (prev && entry.soft < prev.soft) {
      return {
        itemId: entry.item.id,
        itemLabel: entry.item.label,
        beforeId: prev.item.id,
        beforeLabel: prev.item.label,
      };
    }
    if (!prev || entry.soft > prev.soft) {
      maxSoftByHard.set(entry.hard, { soft: entry.soft, item: entry.item });
    }
  }
  return undefined;
}

function computeRecommendedOrder(
  ranked: ReadonlyArray<{
    readonly item: HeaderOrderItem;
    readonly hard: number;
    readonly soft?: number;
    readonly index: number;
  }>,
): string[] {
  const sorted = [...ranked].sort((a, b): number => {
    if (a.hard !== b.hard) {
      return a.hard - b.hard;
    }
    if (a.soft !== undefined && b.soft !== undefined && a.soft !== b.soft) {
      return a.soft - b.soft;
    }
    return a.index - b.index;
  });
  return sorted.map((entry): string => entry.item.id);
}

/** Evaluate IOC header primary filter ordering under the 1B tiered policy. */
export function evaluateIocHeaderFilterOrder(
  headerProps: JsonObj,
  filterMap: ReadonlyMap<string, JsonObj>,
  ctx: HeaderOrderContext,
): HeaderOrderEvaluation {
  const { sourceKey, items } = extractPrimaryHeaderItems(headerProps, filterMap);
  const ranked = items.map((item, index) => {
    const hard = headerHardOrderRank(item, ctx);
    const soft = headerSoftSubRank(item, hard);
    return { item, hard, soft, index };
  });
  const hardViolation = findHardViolation(ranked);
  const advisoryViolation = hardViolation ? undefined : findAdvisoryViolation(ranked);
  return {
    sourceKey,
    primaryIds: items.map((item): string => item.id),
    hardOutOfOrder: hardViolation !== undefined,
    advisoryOutOfOrder: advisoryViolation !== undefined,
    recommendedOrder: computeRecommendedOrder(ranked),
    ...(hardViolation ? { hardViolation } : {}),
    ...(advisoryViolation ? { advisoryViolation } : {}),
  };
}
