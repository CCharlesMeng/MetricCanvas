import { describe, expect, it, vi } from 'vitest';
import type { Page } from '@metriccanvas/page';
import {
  derivePageCapabilities,
  type FilterDeclaration,
  type NavigationTarget,
  type PageParamValue,
} from '@metriccanvas/page/internal';
import { createFilterState } from '../../runtime/src';
import type { OfficeNavigationInput } from '../src/ioc-header/office-navigation';
import { decideFilterSearch } from '../src/surface/filter-search-policy';
import type { FilterSearchExecutionContext } from '../src/surface/url-param-sync';
import type { PageState, UrlSyncSnapshot } from '../src/surface/types';
import {
  mergedSearch,
  readInitialFilterURL,
  targetInputKeyForPage,
  UrlParamSyncController,
} from '../src/surface/url-param-sync';
import type { RuntimeNavigation, RuntimeViewEvent } from '../src/types';

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    schemaVersion: '1.0',
    id: 'sales-overview',
    title: 'Sales Overview',
    dataSources: {
      main: {
        fields: { region: { type: 'string' } },
        source: { type: 'inline', rows: [{ region: 'CN' }] },
      },
    },
    filters: [{ id: 'region', type: 'dimension', dimension: 'region', label: '区域' }],
    sections: [
      {
        id: 'sec-1',
        components: [
          {
            id: 'tabs-1',
            type: 'tabContainer',
            layout: { span: 12 },
            props: {
              contentLayout: 'grid',
              tabs: [
                { id: 'a', label: 'A', components: [] },
                { id: 'b', label: 'B', components: [] },
              ],
            },
          },
        ],
      },
    ],
    ...overrides,
  } as Page;
}

interface BrowserCall {
  href: string;
  replace: boolean;
}

interface SyncHarness {
  page: Page;
  declarations: FilterDeclaration[];
  filterState: ReturnType<typeof createFilterState>;
  controller: UrlParamSyncController;
  events: RuntimeViewEvent[];
  browserCalls: BrowserCall[];
  getSnapshot: () => UrlSyncSnapshot;
  getPendingOffice: () => OfficeNavigationInput | undefined;
}

function createHarness(
  options: {
    page?: Page;
    blockedFilters?: string[];
    navigation?: RuntimeNavigation;
    initialSearch?: string;
  } = {},
): SyncHarness {
  const page = options.page ?? makePage();
  const declarations: FilterDeclaration[] = page.filters ?? [];
  const filterState = createFilterState(new Map(), declarations, new Map());
  let currentFilters = new Map();
  filterState.subscribe((values): void => {
    currentFilters = new Map(values);
  });
  const events: RuntimeViewEvent[] = [];
  const browserCalls: BrowserCall[] = [];
  let pendingOffice: OfficeNavigationInput | undefined;
  let snapshot: UrlSyncSnapshot = { navigationMessage: '', targetInputs: new Map() };
  const pageState: PageState = {
    phase: 'ready',
    page,
    capabilities: derivePageCapabilities(page),
  };
  const controller = new UrlParamSyncController({
    getPageState: (): typeof pageState => pageState,
    getDeclarationPage: (): Page => page,
    getDeclarations: (): FilterDeclaration[] => declarations,
    getPreparingFilters: (): never[] => [],
    getBlockedFilters: (): string[] => options.blockedFilters ?? [],
    getFilterValues: (): typeof currentFilters => currentFilters,
    getPageParams: (): Map<string, PageParamValue> => new Map(),
    getCandidateClock: (): Date => new Date('2026-06-01T00:00:00Z'),
    getFilterState: (): ReturnType<typeof createFilterState> => filterState,
    getInitialSearch: (): string => options.initialSearch ?? '',
    getNavigation: (): RuntimeNavigation | undefined => options.navigation,
    getEmit:
      (): ((event: RuntimeViewEvent) => number) =>
      (event): number =>
        events.push(event),
    getSnapshot: (): UrlSyncSnapshot => snapshot,
    setPendingOffice: (office): void => {
      pendingOffice = office;
    },
    navigateBrowser: (href, replace): number => browserCalls.push({ href, replace }),
    onChange: (next): void => {
      snapshot = next;
    },
  });
  return {
    page,
    declarations,
    filterState,
    controller,
    events,
    browserCalls,
    getSnapshot: (): UrlSyncSnapshot => snapshot,
    getPendingOffice: (): OfficeNavigationInput | undefined => pendingOffice,
  };
}

describe('surface/url-param-sync', (): void => {
  it('parses URL filters when enabled and returns empty maps when disabled', (): void => {
    const page = makePage();
    const disabled = readInitialFilterURL(
      page,
      'region=CN',
      new Date('2026-06-01'),
      false,
      undefined,
    );
    expect(disabled.fromURL.size).toBe(0);
    expect(disabled.rollingInputs.size).toBe(0);

    const enabled = readInitialFilterURL(
      page,
      'region=CN',
      new Date('2026-06-01'),
      true,
      undefined,
    );
    expect(enabled.fromURL.get('region')).toEqual({
      type: 'dimension',
      dimension: 'region',
      values: ['CN'],
    });
  });

  it('merges filter URL state while keeping preserved host keys', (): void => {
    const page = makePage();
    const declarations = page.filters ?? [];
    const state = createFilterState(
      new Map([['region', { type: 'dimension', dimension: 'region', values: ['EU'] }]]),
      declarations,
      new Map(),
    );
    const merged = mergedSearch({
      page,
      declarations,
      preparingFilters: [],
      state,
      initial: 'region=CN&utm=1&drop=2',
    });
    const params = new URLSearchParams(merged);
    expect(params.get('utm')).toBe('1');
    expect(params.get('region')).toBe('EU');
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(params.get('drop')).toBe('2');

    const preserved = new URLSearchParams(
      mergedSearch({
        page,
        declarations,
        preparingFilters: [],
        state,
        initial: 'region=CN&assistantOpen=true',
      }),
    );
    expect(preserved.get('region')).toBe('EU');
    expect(preserved.get('assistantOpen')).toBe('true');
  });

  it('syncs tab and filter search through RuntimeNavigation.replaceSearch and emits events', (): void => {
    const replaceSearch = vi.fn();
    const h = createHarness({ navigation: { replaceSearch } });
    let tabs: Record<string, string> = { 'tabs-1': 'a' };
    h.controller.bindSession(
      h.page,
      'region=CN',
      { replaceSearch },
      (e): number => h.events.push(e),
      (): Record<string, string> => tabs,
    );

    tabs = { 'tabs-1': 'b' };
    h.controller.syncTabSearch(tabs);
    expect(replaceSearch).toHaveBeenCalledWith(expect.stringContaining('tab.tabs-1=b'), {
      managedKeys: ['region', 'tab.tabs-1'],
    });
    expect(h.events.at(-1)).toEqual({
      type: 'tab-change',
      search: h.controller.getSessionSearch(),
    });

    h.filterState.write('region', { type: 'dimension', dimension: 'region', values: ['US'] });
    const context: FilterSearchExecutionContext = {
      page: h.page,
      declarations: h.declarations,
      preparingFilters: [],
      state: h.filterState,
      navigationAdapter: { replaceSearch },
      emit: (event): void => {
        h.events.push(event);
      },
    };
    const nextSearch = h.controller.applyFilterSearch(
      decideFilterSearch({ kind: 'user-commit' }),
      context,
    );
    expect(nextSearch).toContain('region=US');
    expect(nextSearch).toContain('tab.tabs-1=b');
    expect(h.events.at(-1)?.type).toBe('filter-change');

    // Semantically equivalent search (key order / percent-encoding) skips replaceSearch but still emits filter-change.
    const callsBefore = replaceSearch.mock.calls.length;
    h.controller.setSessionSearch('tab.tabs-1=b&region=US');
    h.controller.applyFilterSearch(decideFilterSearch({ kind: 'user-commit' }), context);
    expect(replaceSearch).toHaveBeenCalledTimes(callsBefore);
    expect(h.events.at(-1)).toMatchObject({
      type: 'filter-change',
      filterRevision: h.filterState.revision,
    });

    // System sync with eventFilterIds emits the extra filter in filter-change without writing it to the URL or sessionSearch.
    replaceSearch.mockClear();
    h.controller.setSessionSearch('');
    const eventSearch = h.controller.applyFilterSearch(
      decideFilterSearch({
        kind: 'system-sync',
        changedIds: new Set(),
        urlHasChangedKeys: false,
        systemAppliedIds: new Set(['region']),
      }),
      context,
    );
    expect(replaceSearch).not.toHaveBeenCalled();
    expect(h.controller.getSessionSearch()).toBe('');
    expect(eventSearch).toContain('region=US');
    expect(h.events.at(-1)).toMatchObject({
      type: 'filter-change',
      search: eventSearch,
      filterRevision: h.filterState.revision,
    });
  });

  // 外部 URL：syncPreservedHostSearch 只把宿主（陌生）参数并入会话地址，不改页面参数、不发事件；
  // 会话未绑定时为空操作；陌生参数始终保留，不写回地址。
  it.each([
    {
      label: 'unbound session',
      bound: false,
      navigation: undefined,
      incoming: 'region=US&utm=2',
      session: '',
      replaced: [] as string[],
    },
    {
      label: 'default preservation',
      bound: true,
      navigation: undefined,
      incoming: 'region=US&utm=2',
      session: 'region=CN&utm=2',
      replaced: [],
    },
    {
      label: 'several unknown host keys',
      bound: true,
      navigation: undefined,
      incoming: 'region=US&utm=2&drop=3',
      // floor-allow: 用户确认移除严格模式（2026-12-14）
      session: 'region=CN&utm=2&drop=3',
      // floor-allow: 用户确认移除严格模式（2026-12-14）
      replaced: [],
    },
    {
      label: 'host key removed by the host',
      bound: true,
      navigation: undefined,
      // floor-allow: 用户确认移除严格模式（2026-12-14）
      incoming: 'region=US',
      session: 'region=CN',
      replaced: [],
    },
  ])('merges preserved host search for $label', ({ bound, incoming, session, replaced }): void => {
    const replaceSearch = vi.fn<NonNullable<RuntimeNavigation['replaceSearch']>>();
    const adapter: RuntimeNavigation = { replaceSearch };
    const h = createHarness({ navigation: adapter });
    if (bound) {
      h.controller.bindSession(
        h.page,
        'region=CN&old=1',
        adapter,
        (e): number => h.events.push(e),
        (): Record<string, string> => ({}),
      );
    }
    h.controller.syncPreservedHostSearch(h.page, incoming);
    expect(h.controller.getSessionSearch()).toBe(session);
    expect(h.controller.hasSessionSearch()).toBe(bound);
    expect(replaceSearch.mock.calls.map(([search]): string => search)).toEqual(replaced);
    expect(h.events).toEqual([]);
  });

  it('blocks navigation when validateTargetInputs references a blocked filter', (): void => {
    const h = createHarness({ blockedFilters: ['region'] });
    const target: NavigationTarget = {
      href: '/detail',
      validateTargetInputs: true,
      query: { r: { source: 'filter', id: 'region' } },
    };
    const result = h.controller.targetResult(target);
    expect(result).toEqual({
      ok: false,
      code: 'NAVIGATION_INPUT_INVALID',
      message: '来源筛选尚未通过当前候选确认',
    });
    h.controller.navigateTarget(target);
    expect(h.getSnapshot().navigationMessage).toBe('来源筛选尚未通过当前候选确认');
    expect(h.events.at(-1)).toMatchObject({ type: 'navigation-error', href: '/detail' });
  });

  it('handles host navigation takeover, browser fallback, and modified clicks', (): void => {
    const navigateSpy = vi.fn((): boolean => true);
    const h = createHarness({
      navigation: { navigate: navigateSpy },
      initialSearch: 'region=CN',
    });

    const preventDefault = vi.fn();
    const clickEvent = {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault,
    } as unknown as MouseEvent;
    h.controller.navigate('/next', clickEvent);
    expect(navigateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ href: '/next', sourcePageId: 'sales-overview' }),
    );
    expect(preventDefault).toHaveBeenCalledTimes(1);

    // Modified click (metaKey) is ignored.
    const metaEvent = { ...clickEvent, metaKey: true } as unknown as MouseEvent;
    h.controller.navigate('/ignored', metaEvent);
    expect(navigateSpy).toHaveBeenCalledTimes(1);

    // Without host navigate takeover, falls back to browser navigation.
    const fallback = createHarness({ initialSearch: 'region=CN' });
    fallback.controller.navigate('/browser-target', undefined, { replace: true });
    expect(fallback.browserCalls).toEqual([{ href: '/browser-target', replace: true }]);
  });

  it('loads target input contracts asynchronously and respects abort disposal', async (): Promise<void> => {
    const h = createHarness();
    expect(targetInputKeyForPage({ phase: 'loading' })).toBe('[]');
    interface TargetInputs {
      pageId: string;
      params: never[];
      filters: never[];
    }
    const dispose = h.controller.loadTargetInputs(['/target-a'], async (): Promise<TargetInputs> => ({
      pageId: 'target-a',
      params: [],
      filters: [],
    }));
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
    expect(h.getSnapshot().targetInputs.has('/target-a')).toBe(true);
    dispose();
  });
});
