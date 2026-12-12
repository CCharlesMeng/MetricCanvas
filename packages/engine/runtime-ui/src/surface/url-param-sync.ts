import {
  type createFinalizationPreparation,
  preservedQueryError,
} from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import {
  declaredNavigationTargets,
  type FilterDeclaration,
  filterURLKeys,
  isIocRegionFilterId,
  type NavigationTarget,
  type Row,
  type TextLink,
  tabSearch,
  usesIocRegion,
} from '@metriccanvas/page/internal';
import {
  type ExecutionBootstrap,
  type FilterState,
  type FilterValue,
  type FilterValues,
  type NavigationInputContract,
  type PageParamValues,
  parseFilterSearch,
  resolveNavigationTarget,
} from '../../../runtime/src';
import { requestsRollingFinalization } from '../../../runtime/src/internal';
import type { OfficeNavigationInput } from '../ioc-header/office-navigation';
import { pendingIocRegionURL } from '../ioc-region-default';
import { warnRuntimeFallback } from '../runtime-errors';
import type { RuntimeNavigation, RuntimeNavigationTarget, RuntimeViewEvent } from '../types';
import {
  initializeURLSearch,
  mergePreservedHostSearch,
  pageURLSearch,
  replaceRuntimeSearch,
  sameURLSearch,
  type SearchPreservation,
} from '../url-search';
import type { PageState, UrlSyncSnapshot } from './types';

export interface InitialFilterURLResult {
  fromURL: Map<string, FilterValue>;
  rollingInputs: ReadonlySet<string>;
  pendingRegion: ReturnType<typeof pendingIocRegionURL>;
}

export function readInitialFilterURL(
  page: Page,
  search: string,
  clock: Date,
  enabled: boolean,
  bootstrap: ExecutionBootstrap | undefined,
): InitialFilterURLResult {
  if (!enabled) {
    return {
      fromURL: new Map<string, FilterValue>(),
      rollingInputs: new Set<string>(),
      pendingRegion: undefined,
    };
  }
  const rollingInputs = new Set<string>();
  const query = new URLSearchParams(search);
  const pendingRegion = bootstrap ? undefined : pendingIocRegionURL(page, search);
  const filters = (page.filters ?? []).filter((filter) => {
    if (pendingRegion && isIocRegionFilterId(filter.id)) return false;
    if (bootstrap || !requestsRollingFinalization(filter, query)) return true;
    rollingInputs.add(filter.id);
    return false;
  });
  const fromURL = new Map(parseFilterSearch(search, filters, clock, usesIocRegion(page)));
  return { fromURL, rollingInputs, pendingRegion };
}

export function mergedSearch(
  page: Page,
  declarations: readonly FilterDeclaration[],
  preparingFilters: readonly string[],
  state: FilterState,
  initial: string,
  preserve?: SearchPreservation,
  onlyFilterIds?: ReadonlySet<string>,
): string {
  const params = new URLSearchParams(pageURLSearch(page, initial, preserve));
  const iocRegion = usesIocRegion(page);
  const activeKeys = onlyFilterIds ? new Set<string>() : undefined;
  for (const declaration of declarations) {
    if (preparingFilters.includes(declaration.id)) continue;
    const keys = filterURLKeys(declaration, iocRegion);
    if (
      onlyFilterIds &&
      !onlyFilterIds.has(declaration.id) &&
      !Object.values(keys).some((key) => params.has(key))
    ) {
      continue;
    }
    for (const key of Object.values(keys)) {
      params.delete(key);
      activeKeys?.add(key);
    }
  }
  for (const [key, value] of new URLSearchParams(state.toURL(declarations))) {
    if (!activeKeys || activeKeys.has(key)) params.append(key, value);
  }
  return params.toString();
}

function urlHasAnyChangedFilterKey(
  page: Page,
  declarations: readonly FilterDeclaration[],
  search: string,
  changedIds: ReadonlySet<string>,
): boolean {
  if (!changedIds.size) return false;
  const params = new URLSearchParams(search);
  const iocRegion = usesIocRegion(page);
  for (const declaration of declarations) {
    if (!changedIds.has(declaration.id)) continue;
    const keys = filterURLKeys(declaration, iocRegion);
    if (Object.values(keys).some((key) => params.has(key))) return true;
  }
  return false;
}

export function initialSearchWithFinalization(
  page: Page,
  declarations: readonly FilterDeclaration[],
  preparingFilters: readonly string[],
  state: FilterState,
  preparation: ReturnType<typeof createFinalizationPreparation>,
  search: string,
  navigationAdapter?: RuntimeNavigation,
): string {
  const initial = initializeURLSearch(page, search, navigationAdapter);
  if (!preparation.deferred.size || preparation.pending.size) return initial;
  const next = mergedSearch(
    page,
    declarations,
    preparingFilters,
    state,
    initial,
    navigationAdapter,
    new Set(preparation.deferred.keys()),
  );
  if (!sameURLSearch(next, initial)) replaceRuntimeSearch(navigationAdapter, next, page);
  return next;
}

export function targetInputKeyForPage(pageState: PageState): string {
  if (pageState.phase !== 'ready') return '[]';
  const hrefs = [
    ...new Set(
      declaredNavigationTargets(pageState.page)
        .filter((target) => target.validateTargetInputs)
        .map((target) => target.href),
    ),
  ].sort();
  return JSON.stringify(hrefs);
}

export type NavigationTargetResolution =
  | { ok: true; href: string }
  | {
      ok: false;
      code: 'NAVIGATION_INPUT_INVALID' | 'NAVIGATION_INPUT_UNAVAILABLE';
      message: string;
    };

export interface UrlParamSyncDeps {
  getPageState: () => PageState;
  getDeclarationPage: () => Page | undefined;
  getDeclarations: () => readonly FilterDeclaration[];
  getPreparingFilters: () => readonly string[];
  getBlockedFilters: () => readonly string[];
  getFilterValues: () => FilterValues;
  getPageParams: () => PageParamValues;
  getCandidateClock: () => Date;
  getFilterState: () => FilterState | null;
  getInitialSearch: () => string;
  getNavigation: () => RuntimeNavigation | undefined;
  getEmit: () => ((event: RuntimeViewEvent) => void) | undefined;
  getSnapshot: () => UrlSyncSnapshot;
  setPendingOffice: (office: OfficeNavigationInput | undefined) => void;
  navigateBrowser?: (href: string, replace: boolean) => void;
  onChange: (snapshot: UrlSyncSnapshot) => void;
}

function isModifiedClickEvent(event: MouseEvent): boolean {
  return (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

function defaultNavigateBrowser(href: string, replace: boolean): void {
  const resolved = new URL(href, window.document.baseURI).href;
  window.location[replace ? 'replace' : 'assign'](resolved);
}

export class UrlParamSyncController {
  private state: UrlSyncSnapshot = {
    navigationMessage: '',
    targetInputs: new Map<string, NavigationInputContract>(),
  };
  private sessionSearch = '';
  private sessionSearchBound = false;
  private sessionPage: Page | undefined;
  private sessionNavigation: RuntimeNavigation | undefined;
  private sessionEmit: ((event: RuntimeViewEvent) => void) | undefined;
  private tabSelectionsRef: () => Record<string, string> = () => ({});

  constructor(private readonly deps: UrlParamSyncDeps) {}

  get snapshot(): UrlSyncSnapshot {
    return this.state;
  }

  private publish(patch: Partial<UrlSyncSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onChange(this.state);
  }

  setNavigationMessage(message: string): void {
    if (this.state.navigationMessage === message) return;
    this.publish({ navigationMessage: message });
  }

  clearTargetInputs(): void {
    this.publish({ targetInputs: new Map() });
  }

  bindSession(
    page: Page,
    search: string,
    navigationAdapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
    getTabSelections: () => Record<string, string>,
  ): void {
    this.sessionPage = page;
    this.sessionSearch = search;
    this.sessionSearchBound = true;
    this.sessionNavigation = navigationAdapter;
    this.sessionEmit = emit;
    this.tabSelectionsRef = getTabSelections;
  }

  updateNavigation(
    navigationAdapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
  ): void {
    this.sessionNavigation = navigationAdapter;
    this.sessionEmit = emit;
  }

  resetSessionSearch(): void {
    this.sessionPage = undefined;
    this.sessionSearch = '';
    this.sessionSearchBound = false;
    this.sessionNavigation = undefined;
    this.sessionEmit = undefined;
    this.tabSelectionsRef = () => ({});
  }

  setSessionSearch(search: string): void {
    this.sessionSearch = search;
    this.sessionSearchBound = true;
  }

  getSessionSearch(): string {
    return this.sessionSearch;
  }

  hasSessionSearch(): boolean {
    return this.sessionSearchBound;
  }

  syncPreservedHostSearch(
    page: Page,
    incomingSearch: string,
    navigation?: RuntimeNavigation,
  ): void {
    if (!this.sessionSearchBound) return;
    this.sessionSearch = mergePreservedHostSearch(page, this.sessionSearch, incomingSearch, navigation);
    if (navigation?.preserveUnknownSearchParams === false) {
      const cleaned = pageURLSearch(page, incomingSearch, navigation);
      if (!sameURLSearch(cleaned, incomingSearch)) {
        replaceRuntimeSearch(navigation, this.sessionSearch, page);
      }
    }
  }

  syncedTabSearch(value: string): string {
    if (!this.sessionPage) return value;
    return tabSearch(value, this.tabSelectionsRef(), this.sessionPage);
  }

  syncTabSearch(selections: Record<string, string>): void {
    if (!this.sessionPage) return;
    const nextSearch = tabSearch(this.sessionSearch, selections, this.sessionPage);
    if (sameURLSearch(nextSearch, this.sessionSearch)) return;
    this.sessionSearch = nextSearch;
    replaceRuntimeSearch(this.sessionNavigation, nextSearch, this.sessionPage);
    this.sessionEmit?.({ type: 'tab-change', search: nextSearch });
  }

  private mergeEventSearch(
    page: Page,
    declarations: readonly FilterDeclaration[],
    preparingFilters: readonly string[],
    state: FilterState,
    baseSearch: string,
    navigationAdapter: RuntimeNavigation | undefined,
    onlyFilterIds: ReadonlySet<string> | undefined,
    eventFilterIds: ReadonlySet<string> | undefined,
    fallbackSearch: string,
  ): string {
    if (!eventFilterIds?.size) return fallbackSearch;
    const ids = onlyFilterIds ? new Set([...onlyFilterIds, ...eventFilterIds]) : eventFilterIds;
    return this.syncedTabSearch(
      mergedSearch(page, declarations, preparingFilters, state, baseSearch, navigationAdapter, ids),
    );
  }

  syncFilterSearch(
    page: Page,
    declarations: readonly FilterDeclaration[],
    preparingFilters: readonly string[],
    state: FilterState,
    navigationAdapter: RuntimeNavigation | undefined,
    emit: ((event: RuntimeViewEvent) => void) | undefined,
    replaceWhenUnchanged = false,
    onlyFilterIds?: ReadonlySet<string>,
    syncURLOnlyIfPresent = false,
    eventFilterIds?: ReadonlySet<string>,
  ): string {
    const merged = mergedSearch(
      page,
      declarations,
      preparingFilters,
      state,
      this.sessionSearch,
      navigationAdapter,
      onlyFilterIds,
    );
    const nextSearch = this.syncedTabSearch(merged);
    const shouldWriteURL =
      !syncURLOnlyIfPresent ||
      urlHasAnyChangedFilterKey(page, declarations, this.sessionSearch, onlyFilterIds ?? new Set());
    if (shouldWriteURL) {
      const searchChanged = !sameURLSearch(nextSearch, this.sessionSearch);
      this.sessionSearch = nextSearch;
      this.sessionSearchBound = true;
      if (replaceWhenUnchanged || searchChanged) {
        replaceRuntimeSearch(navigationAdapter, nextSearch, page);
      }
    }
    const eventSearch = this.mergeEventSearch(
      page,
      declarations,
      preparingFilters,
      state,
      shouldWriteURL ? nextSearch : this.sessionSearch,
      navigationAdapter,
      onlyFilterIds,
      eventFilterIds,
      nextSearch,
    );
    emit?.({ type: 'filter-change', search: eventSearch, filterRevision: state.revision });
    return eventSearch;
  }

  loadTargetInputs(
    hrefs: readonly string[],
    provider: RuntimeNavigation['resolveTargetInputs'],
  ): () => void {
    const controller = new AbortController();
    this.publish({ targetInputs: new Map() });
    if (provider) {
      for (const href of hrefs) {
        void Promise.resolve()
          .then(() => provider(href, { signal: controller.signal }))
          .then((contract) => {
            if (!controller.signal.aborted && contract) {
              const next = new Map(this.state.targetInputs);
              next.set(href, structuredClone(contract));
              this.publish({ targetInputs: next });
            }
          })
          .catch((cause) => {
            if (
              !controller.signal.aborted &&
              preservedQueryError(cause).code !== 'DQE_CANCELLED'
            ) {
              warnRuntimeFallback('NAVIGATION_TARGET_INPUTS', '读取目标页面输入契约失败', {
                href,
                cause,
              });
            }
          });
      }
    }
    return () => controller.abort();
  }

  targetResult(
    target: NavigationTarget,
    row: Row = {},
    filters: FilterValues = this.deps.getFilterValues(),
    verifiedRegion = false,
  ): NavigationTargetResolution {
    const blockedFilters = this.deps.getBlockedFilters();
    const hasBlockedSource =
      target.validateTargetInputs &&
      Object.values(target.query ?? {}).some(
        (binding) =>
          binding.source === 'filter' &&
          blockedFilters.includes(binding.id) &&
          !(verifiedRegion && isIocRegionFilterId(binding.id)),
      );
    if (hasBlockedSource) {
      return {
        ok: false,
        code: 'NAVIGATION_INPUT_INVALID',
        message: '来源筛选尚未通过当前候选确认',
      };
    }
    const targetInputs = this.deps.getSnapshot().targetInputs;
    const result = resolveNavigationTarget(
      target,
      filters,
      this.deps.getPageParams(),
      row,
      targetInputs.get(target.href),
      this.deps.getCandidateClock(),
    );
    if (!result.ok) return result;
    const navigation = this.deps.getNavigation();
    try {
      return { ok: true, href: navigation?.resolveHref?.(result.href) ?? result.href };
    } catch (cause) {
      warnRuntimeFallback('NAVIGATION_RESOLVE', '解析目标页面路由失败', {
        href: result.href,
        cause,
      });
      return {
        ok: false,
        code: 'NAVIGATION_INPUT_UNAVAILABLE',
        message: '目标页面路由不可用',
      };
    }
  }

  targetHref(target: NavigationTarget, row: Row = {}): string | undefined {
    const result = this.targetResult(target, row);
    return result.ok ? result.href : undefined;
  }

  navigateTarget(target: NavigationTarget, row: Row = {}, event?: MouseEvent): void {
    const result = this.targetResult(target, row);
    if (!result.ok) {
      event?.preventDefault();
      this.setNavigationMessage(result.message);
      this.deps.getEmit()?.({
        type: 'navigation-error',
        href: target.href,
        code: result.code,
        message: result.message,
      });
      return;
    }
    this.setNavigationMessage('');
    this.navigate(result.href, event);
  }

  navigate(
    href: string,
    event?: MouseEvent,
    entry?: Pick<RuntimeNavigationTarget, 'replace' | 'sourcePageId'>,
    office?: OfficeNavigationInput,
  ): void {
    if (event && isModifiedClickEvent(event)) return;
    const pageState = this.deps.getPageState();
    const sourcePageId = pageState.phase === 'ready' ? pageState.page.id : undefined;
    this.deps.setPendingOffice(office);
    const search = this.deps.getInitialSearch();
    const filterState = this.deps.getFilterState();
    const declarationPage = this.deps.getDeclarationPage();
    const navigation = this.deps.getNavigation();
    const sourceSearch =
      filterState && declarationPage
        ? mergedSearch(
            declarationPage,
            this.deps.getDeclarations(),
            this.deps.getPreparingFilters(),
            filterState,
            search,
            navigation,
          )
        : search;
    const target: RuntimeNavigationTarget = { href, sourcePageId, sourceSearch, ...entry };
    this.deps.getEmit()?.({ type: 'navigate', ...target });
    if (navigation?.navigate?.(target) === true) {
      event?.preventDefault();
    } else if (!event) {
      const browserNav = this.deps.navigateBrowser ?? defaultNavigateBrowser;
      browserNav(href, !!entry?.replace);
    }
  }

  textLink(link: TextLink) {
    return {
      label: link.label,
      href: this.targetHref(link),
      onclick: (event: MouseEvent) => this.navigateTarget(link, {}, event),
    };
  }
}
