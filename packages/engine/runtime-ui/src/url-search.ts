import { debugWarn } from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import { filterURLKeys, parseRuntimePage, usesIocRegion, walkPageComponents } from '@metriccanvas/page/internal';
import type { RuntimeNavigation } from './types';

export type SearchPreservation =
  | readonly string[]
  | Pick<RuntimeNavigation, 'preserveSearchParams' | 'preserveUnknownSearchParams'>;

interface PageURLKeySets {
  owned: Set<string>;
  disabled: Set<string>;
}

function collectPageURLKeys(page: Page): PageURLKeySets {
  const owned = new Set<string>();
  const disabled = new Set<string>();
  const iocRegion = usesIocRegion(page);
  for (const parameter of page.params ?? []) owned.add(parameter.id);
  for (const filter of page.filters ?? []) {
    if (filter.urlParams === false) {
      for (const key of Object.values(filterURLKeys({ ...filter, urlParams: undefined }, iocRegion))) {
        disabled.add(key);
      }
    } else {
      for (const key of Object.values(filterURLKeys(filter, iocRegion))) owned.add(key);
    }
  }
  walkPageComponents(page, component => {
    if (component.type !== 'tabContainer') return;
    owned.add(`tab.${component.id}`);
    if (component.props.initialTabUrlParam) owned.add(component.props.initialTabUrlParam);
  });
  return { owned, disabled };
}

export function pageManagedURLKeys(page: Page): readonly string[] {
  const { owned, disabled } = collectPageURLKeys(page);
  return [...new Set([...owned, ...disabled])];
}

/** Return the URL query keys actively watched by a raw or parsed page document (excludes `urlParams: false`). */
export function pageWatchedURLKeys(document: unknown): readonly string[] {
  const parsed = parseRuntimePage(document);
  if (!parsed.ok) return [];
  return [...collectPageURLKeys(parsed.page).owned];
}

/** Compare two query strings using only the URL keys watched by a raw or parsed page document. */
export function samePageURLInputs(document: unknown, left: string, right: string): boolean {
  const parsed = parseRuntimePage(document);
  if (!parsed.ok) return sameURLSearch(left, right);
  return samePageURLInput(parsed.page, left, right);
}

function sameStringList(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

/** Compare navigation configuration shape, ignoring fresh callback closures with identical behavior. */
export function sameNavigationShape(
  left: RuntimeNavigation | undefined,
  right: RuntimeNavigation | undefined,
): boolean {
  if (left === right) return true;
  return (
    Boolean(left?.resolveHref) === Boolean(right?.resolveHref) &&
    Boolean(left?.resolveTargetInputs) === Boolean(right?.resolveTargetInputs) &&
    Boolean(left?.replaceSearch) === Boolean(right?.replaceSearch) &&
    Boolean(left?.navigate) === Boolean(right?.navigate) &&
    Boolean(left?.back) === Boolean(right?.back) &&
    left?.preserveUnknownSearchParams === right?.preserveUnknownSearchParams &&
    sameStringList(left?.preserveSearchParams, right?.preserveSearchParams) &&
    left?.returnContext?.entryId === right?.returnContext?.entryId &&
    left?.returnContext?.label === right?.returnContext?.label &&
    Boolean(left?.returnContext?.back) === Boolean(right?.returnContext?.back)
  );
}

function preservationOptions(preserve: SearchPreservation | undefined): {
  list: readonly string[];
  preserveUnknown: boolean;
} {
  if (!preserve) return { list: [], preserveUnknown: true };
  if (Array.isArray(preserve)) return { list: preserve, preserveUnknown: true };
  const record = preserve as Pick<
    RuntimeNavigation,
    'preserveSearchParams' | 'preserveUnknownSearchParams'
  >;
  return {
    list: record.preserveSearchParams ?? [],
    preserveUnknown: record.preserveUnknownSearchParams !== false,
  };
}

/** Compare decoded query parameters by key (ignoring key order, leading `?`, and percent-encoding). */
export function sameURLSearch(left: string, right: string): boolean {
  const leftParams = new URLSearchParams(left);
  const rightParams = new URLSearchParams(right);
  const leftKeys = new Set(leftParams.keys());
  const rightKeys = new Set(rightParams.keys());
  if (leftKeys.size !== rightKeys.size) return false;
  for (const key of leftKeys) {
    const leftValues = leftParams.getAll(key);
    const rightValues = rightParams.getAll(key);
    if (leftValues.length !== rightValues.length) return false;
    if (leftValues.some((value, index) => value !== rightValues[index])) return false;
  }
  return true;
}

/** Compare only the page-declared params, filters, and tab inputs between two query strings. */
export function samePageURLInput(page: Page, left: string, right: string): boolean {
  const strict = { preserveUnknownSearchParams: false } as const;
  return sameURLSearch(pageURLSearch(page, left, strict), pageURLSearch(page, right, strict));
}

/** Update preserved host-owned keys inside the active session search without altering page inputs. */
export function mergePreservedHostSearch(
  page: Page,
  currentSearch: string,
  incomingSearch: string,
  preserve?: SearchPreservation,
): string {
  const { owned, disabled } = collectPageURLKeys(page);
  const { list, preserveUnknown } = preservationOptions(preserve);
  const allowedHost = new Set(list);
  const current = new URLSearchParams(currentSearch);
  const incoming = new URLSearchParams(incomingSearch);
  for (const key of new Set(current.keys())) {
    if (!owned.has(key)) current.delete(key);
  }
  for (const [key, value] of incoming) {
    if (owned.has(key) || disabled.has(key)) continue;
    if (preserveUnknown || allowedHost.has(key)) current.append(key, value);
  }
  return current.toString();
}

/** Keep declared inputs verbatim: validation, including invalid values, belongs to initialization. */
export function pageURLSearch(
  page: Page,
  search: string,
  preserve: SearchPreservation = [],
): string {
  const { owned, disabled } = collectPageURLKeys(page);
  const { list, preserveUnknown } = preservationOptions(preserve);
  for (const key of list) if (!disabled.has(key)) owned.add(key);
  const query = new URLSearchParams(search);
  for (const key of new Set(query.keys())) {
    const keep = preserveUnknown ? owned.has(key) || !disabled.has(key) : owned.has(key);
    if (!keep) query.delete(key);
  }
  return query.toString();
}

/** Address synchronization must not interrupt an initialized page or its queries. */
export function replaceRuntimeSearch(
  navigation: RuntimeNavigation | undefined,
  search: string,
  page?: Page,
): void {
  try {
    const replaceSearch = navigation?.replaceSearch;
    if (!replaceSearch) return;
    const result =
      navigation.preserveUnknownSearchParams !== false && page
        ? replaceSearch(search, { managedKeys: pageManagedURLKeys(page) })
        : replaceSearch(search);
    void Promise.resolve(result).catch(reportSearchError);
  } catch (error) {
    reportSearchError(error);
  }
}

function reportSearchError(error: unknown): void {
  debugWarn('MetricCanvas URL synchronization failed', error);
}

export function initializeURLSearch(page: Page, search: string, navigation?: RuntimeNavigation): string {
  const cleaned = pageURLSearch(page, search, navigation);
  if (!sameURLSearch(cleaned, search)) replaceRuntimeSearch(navigation, cleaned, page);
  return cleaned;
}
