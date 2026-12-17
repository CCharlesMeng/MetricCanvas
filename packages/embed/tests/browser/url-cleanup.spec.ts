import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { PageDocument } from '@metriccanvas/page';
import type { HeaderSharedSlotValue, RuntimeEvent } from '../../src';
import type Governance from '../../../../pages/business/dashboard/ioc/commercial/governance-compliance.json';
import type Authorization from '../../../../pages/business/dashboard/ioc/approval/region-authorization-norms.json';

function setFinalization(doc: typeof Governance | typeof Authorization, name: string): void {
  const mtime = doc.filters?.find((filter): boolean => filter.id === 'mtime');
  if (mtime?.default && typeof mtime.default === 'object') {
    Object.assign(mtime.default, { finalizationName: name });
  }
}

interface RegionCandidate {
  value: string;
  label: string;
  level: string;
  parent?: { level: string; value: string };
}

interface RegionValues {
  kind: 'values';
  candidates: RegionCandidate[];
}

interface DimensionValues {
  kind: 'values';
  candidates: Array<{ value: string; label: string }>;
}

type StartupCandidates = RegionValues | DimensionValues | { kind: 'unavailable' };

interface DualRouterResult {
  replaceCalls: number;
  dualRouterEchoes: number;
  page2Events: string[];
  watchedHasRegionDept: boolean;
  sameWithExternal: boolean;
  diffWithFilter: boolean;
}

interface SharedStateResult {
  bSnapshot: Record<string, HeaderSharedSlotValue>;
  bEvents: Array<{ page?: string; search: string }>;
  bReplaceCount: number;
  survivesAfterUnmount: number;
  disposed: boolean;
  sizeAfterDispose: number;
}

const cleanupPageDocument: unknown = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/navigation/navigation-url-input-cleanup.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

declare global {
  interface Window {
    cleanupProbe: { replacements: number; searches: string[]; events: string[] };
  }
}

async function open(page: Page, mode: string, url: string, adapter = 'default'): Promise<void> {
  await page.goto('/examples/inline.html');
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => !!window.runtime))
    .toBe(true);
  await page.evaluate(
    async ({ pageDoc, targetMode, targetUrl, adapterKind }): Promise<void> => {
      window.runtime.destroy();
      history.replaceState({ navigationId: 7, custom: 'retained' }, '', targetUrl);
      window.cleanupProbe = { replacements: 0, searches: [], events: [] };
      const replace = history.replaceState.bind(history);
      history.replaceState = (state: unknown, title, href): void => {
        window.cleanupProbe.replacements++;
        replace(state, title, href);
      };
      const moduleURL = '/dist/metriccanvas-runtime.es.js';
      const api: typeof import('../../src') =
        targetMode === 'esm' ? await import(moduleURL) : await MetricCanvas.ready;
      const buildNavigation = (
        kind: string,
      ): { replaceSearch: (search: string) => void | Promise<void> } | undefined => {
        if (kind === 'custom') {
          return {
            replaceSearch(search: string): void {
              window.cleanupProbe.searches.push(search);
            },
          };
        }
        if (kind === 'failure') {
          return {
            replaceSearch: async (): Promise<never> => {
              throw Error('host rejected URL update');
            },
          };
        }
        return undefined;
      };
      const navigation = buildNavigation(adapterKind);
      window.runtime = api.mount('#dashboard', {
        document: pageDoc,
        navigation,
        onEvent(event: RuntimeEvent): void {
          window.cleanupProbe.events.push(event.type);
        },
      });
    },
    { pageDoc: cleanupPageDocument, targetMode: mode, targetUrl: url, adapterKind: adapter },
  );
}

for (const mode of ['esm', 'classic']) {
  test(`${mode}: NAV-URL-04 default initialization preserves unknown host keys without extra history or events`, async ({
    page,
  }): Promise<void> => {
    const input =
      '/examples/inline.html?account=A%2BB&active=true&view=detail&tenant=t&assistantOpen=true#section';
    await open(page, mode, input);
    await expect(page.getByText('A+B', { exact: true })).toBeVisible();
    await expect(page.getByText('true', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '明细', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page).toHaveURL(
      /account=A%2BB&active=true&view=detail&tenant=t&assistantOpen=true#section$/,
    );
    expect(
      await page.evaluate((): { navigationId: number; custom: string } => history.state),
    ).toEqual({
      navigationId: 7,
      custom: 'retained',
    });
    expect(await page.evaluate((): Window['cleanupProbe'] => window.cleanupProbe)).toEqual({
      replacements: 0,
      searches: [],
      events: ['ready'],
    });
    const length = await page.evaluate((): number => history.length);
    await page.getByRole('tab', { name: '概况', exact: true }).click();
    await expect(page).toHaveURL(/tab.views=overview/);
    expect(new URL(page.url()).searchParams.get('assistantOpen')).toBe('true');
    expect(new URL(page.url()).searchParams.get('tenant')).toBe('t');
    expect(await page.evaluate((): number => history.length)).toBe(length);
    await page.reload();
    await expect
      .poll((): Promise<boolean> => page.evaluate((): boolean => !!window.runtime))
      .toBe(true);
    expect(new URL(page.url()).searchParams.get('assistantOpen')).toBe('true');
  });

  test(`${mode}: preserves unknown keys in both query areas and retains outer host keys across tab switches`, async ({
    page,
  }): Promise<void> => {
    await open(
      page,
      mode,
      '/examples/inline.html?tenant=t&account=outer&extra=x#!/detail?account=inner&active=true&view=detail&extra=y#section',
    );
    await expect(page.getByText('inner', { exact: true })).toBeVisible();
    const url = new URL(page.url());
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(url.search).toBe('?tenant=t&account=outer&extra=x');
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(url.hash).toBe('#!/detail?account=inner&active=true&view=detail&extra=y#section');
    await page.getByRole('tab', { name: '概况', exact: true }).click();
    await expect.poll((): string => new URL(page.url()).hash).toContain('tab.views=overview');
    expect(new URL(page.url()).search).toBe('?tenant=t');
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(new URL(page.url()).hash).toContain('extra=y');
  });
}

test('custom host adapter owns writing; a full update without it restores the browser default', async ({
  page,
}): Promise<void> => {
  await open(page, 'esm', '/examples/inline.html?account=A&tenant=t&unused=x', 'custom');
  await expect(page.getByText('A', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '明细', exact: true }).click();
  // floor-allow: 用户确认移除严格模式（2026-12-14）
  expect(await page.evaluate((): string[] => window.cleanupProbe.searches)).toEqual([
    'account=A&tenant=t&unused=x&tab.views=detail',
  ]);
  expect(new URL(page.url()).searchParams.get('unused')).toBe('x');
  expect(await page.evaluate((): number => window.cleanupProbe.replacements)).toBe(0);
  await page.evaluate(
    ({ pageDoc }): void => window.runtime.update({ document: pageDoc }),
    { pageDoc: cleanupPageDocument },
  );
  await page.getByRole('tab', { name: '概况', exact: true }).click();
  // floor-allow: 用户确认移除严格模式（2026-12-14）
  await expect(page).toHaveURL(/tab\.views=overview/);
  expect(new URL(page.url()).searchParams.get('tenant')).toBe('t');
  // floor-allow: 用户确认移除严格模式（2026-12-14）
  expect(new URL(page.url()).searchParams.get('unused')).toBe('x');
  expect(await page.evaluate((): number => window.cleanupProbe.replacements)).toBe(1);
});

test('NAV-URL-03 invalid declared input blocks initialization and leaves the original URL available for diagnosis', async ({
  page,
}): Promise<void> => {
  await open(page, 'esm', '/examples/inline.html?account=A&active=invalid&extra=x');
  await expect(
    page.getByRole('heading', { name: '页面输入不完整或无效', exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get('extra')).toBe('x');
  expect(await page.evaluate((): number => window.cleanupProbe.replacements)).toBe(0);
});

test('an asynchronous host rejection does not break the initialized page', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await open(page, 'esm', '/examples/inline.html?account=A&extra=x', 'failure');
  await expect(page.getByText('A', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '明细', exact: true }).click();
  await expect(page.getByText('明细内容', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('cross-page update into finalization + key-national-only page with inline navigation closures converges without query storms', async ({
  page,
}): Promise<void> => {
  const pageA: typeof Governance = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/business/dashboard/ioc/commercial/governance-compliance.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const pageB: typeof Authorization = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/business/dashboard/ioc/approval/region-authorization-norms.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  setFinalization(pageA, '行权效率');
  setFinalization(pageB, '行权规范');

  let executeStarted = 0;
  let executeSucceeded = 0;
  let executeAborted = 0;
  page.on('request', (req): void => {
    if (req.url().includes('/repro-dsl-execute')) {
      executeStarted++;
    }
  });
  page.on('response', (res): void => {
    if (res.url().includes('/repro-dsl-execute') && res.status() === 200) {
      executeSucceeded++;
    }
  });
  page.on('requestfailed', (req): void => {
    if (req.url().includes('/repro-dsl-execute')) {
      executeAborted++;
    }
  });

  await page.route('**/repro-dsl-execute', async (route): Promise<void> => {
    const item = route.request().postDataJSON()?.dsl_list?.[0] as
      | { output_dims?: string[]; output_metrics?: string[] }
      | undefined;
    if (item?.output_dims?.includes('名称')) {
      await route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: [
            {
              code: 'SUCCESS',
              total_count: 2,
              data: [
                { 名称: '行权效率', 截止日期: '2026-11-15' },
                { 名称: '行权规范', 截止日期: '2026-11-15' },
              ],
            },
          ],
        },
      });
      return;
    }
    const row: Record<string, string | number> = {};
    for (const dim of item?.output_dims ?? []) {
      row[dim] = '示例';
    }
    for (const metric of item?.output_metrics ?? []) {
      row[metric] = 1;
    }
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: [{ code: 'SUCCESS', total_count: 1, data: [row] }] },
    });
  });

  await page.goto('/examples/inline.html');
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => !!window.runtime))
    .toBe(true);
  await page.evaluate(
    async ({ firstPage }): Promise<void> => {
      window.runtime.destroy();
      const moduleURL = '/dist/metriccanvas-runtime.es.js';
      const api: typeof import('../../src') = await import(moduleURL);
      const regionNodes = [
        { level: 'region-dept', value: '全球', label: '全球' },
        { level: 'region-dept', value: '中国地区部', label: '中国地区部' },
      ];
      const officeNodes = [
        {
          level: 'office',
          value: '上海代表处',
          label: '上海代表处',
          parent: { level: 'region-dept', value: '中国地区部' },
        },
      ];
      const regionHandler = async (
        request: { level?: string },
        options: { signal: AbortSignal },
      ): Promise<RegionValues> => {
        options.signal.throwIfAborted();
        const values = request.level === 'geo' ? [] : regionNodes;
        return {
          kind: 'values' as const,
          candidates: request.level === 'office' ? [...values, ...officeNodes] : values,
        };
      };
      const base = api.createDqeGateway({
        endpoint: '/repro-dsl-execute',
        headers: { 'X-Auth-Token': 't', 'X-Operator-Id': 'u', 'X-Workspace-Id': 'w' },
        finalizationSource: {
          nameField: '名称',
          dateField: '截止日期',
          body: {
            dsl_list: [
              {
                output_dims: ['名称', '截止日期'],
                output_metrics: [],
                filter: { dims: [], metrics: [] },
              },
            ],
          },
        },
      });
      const gateway = api.withOperationMapRegion(
        {
          ...base,
          fetchData: base.fetchData.bind(base),
          fetchFilterCandidates: async (request, options): Promise<StartupCandidates> => {
            if (request.filterId === 'region') {
              return regionHandler(request, options);
            }
            if (['key-national-only', 'key-rep-only', 'key-office'].includes(request.filterId)) {
              return { kind: 'values', candidates: [{ value: '上海代表处', label: '上海代表处' }] };
            }
            return { kind: 'unavailable' };
          },
          fetchDimensionValues: async (): Promise<DimensionValues> => ({
            kind: 'values',
            candidates: [{ value: '卓越NA', label: '卓越NA' }],
          }),
        },
        { fetchRegionCandidates: regionHandler },
      );

      const host = window as unknown as {
        __testGateway: typeof gateway;
        __testDoc: unknown;
        __testMakeNav: () => { replaceSearch: (search: string) => void };
        __testUpdates: number;
        __testLatestNavTag: number;
        __testReadyPages: string[];
      };
      host.__testGateway = gateway;
      host.__testDoc = firstPage;
      host.__testUpdates = 0;
      host.__testLatestNavTag = 0;
      host.__testReadyPages = [];
      let navId = 0;
      host.__testMakeNav = (): { replaceSearch: (search: string) => void } => {
        const currentTag = ++navId;
        return {
          replaceSearch: (search: string): void => {
            host.__testLatestNavTag = currentTag;
            const serialized = search.replaceAll('%3A', ':');
            const nextUrl = `${location.pathname}${serialized ? `?${serialized}` : ''}`;
            const mismatch = search !== location.search.replace(/^\?/, '');
            history.replaceState(history.state, '', nextUrl);
            if (mismatch && host.__testUpdates < 30) {
              host.__testUpdates++;
              queueMicrotask((): void => {
                window.runtime.update({
                  document: host.__testDoc,
                  dataGateway: host.__testGateway,
                  initialSearch: location.search,
                  navigation: host.__testMakeNav(),
                });
              });
            }
          },
        };
      };

      window.runtime = api.mount('#dashboard', {
        document: firstPage,
        dataGateway: gateway,
        initialSearch: location.search,
        navigation: host.__testMakeNav(),
        onEvent(event: RuntimeEvent): void {
          if (event.type === 'ready') {
            host.__testReadyPages.push(event.pageId);
          }
        },
      });
    },
    { firstPage: pageA },
  );

  await expect
    .poll(
      (): Promise<string[]> =>
        page.evaluate(
          (): string[] => (window as unknown as { __testReadyPages: string[] }).__testReadyPages,
        ),
    )
    .toContain('governance-compliance');
  await expect.poll((): number => executeSucceeded).toBeGreaterThanOrEqual(7);

  executeStarted = 0;
  executeSucceeded = 0;
  executeAborted = 0;
  await page.evaluate(
    ({ secondPage }): void => {
      const host = window as unknown as {
        __testGateway: unknown;
        __testDoc: unknown;
        __testMakeNav: () => { replaceSearch: (search: string) => void };
        __testUpdates: number;
      };
      host.__testUpdates = 0;
      host.__testDoc = secondPage;
      history.replaceState(
        history.state,
        '',
        `${location.pathname}?mtime=month:2026-11&region-dept=%E5%85%A8%E7%90%83`,
      );
      window.runtime.update({
        document: secondPage,
        dataGateway: host.__testGateway as Parameters<
          typeof window.runtime.update
        >[0]['dataGateway'],
        initialSearch: location.search,
        navigation: host.__testMakeNav(),
      });
    },
    { secondPage: pageB },
  );

  await expect
    .poll(
      (): Promise<string[]> =>
        page.evaluate(
          (): string[] => (window as unknown as { __testReadyPages: string[] }).__testReadyPages,
        ),
    )
    .toContain('region-authorization-norms');
  await expect.poll((): number => executeSucceeded).toBeGreaterThanOrEqual(5);
  expect(executeAborted).toBe(0);
  expect(executeStarted).toBe(executeSucceeded);
  expect(
    await page.evaluate(
      (): number => (window as unknown as { __testUpdates: number }).__testUpdates,
    ),
  ).toBeLessThanOrEqual(2);
});

test('cross-page update avoids default replaceSearch dual-router ping-pong, refreshes onEvent, and ignores external host URL params', async ({
  page,
}): Promise<void> => {
  const pageA: typeof Governance = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/business/dashboard/ioc/commercial/governance-compliance.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const pageB: typeof Authorization = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/business/dashboard/ioc/approval/region-authorization-norms.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  setFinalization(pageA, '行权效率');
  setFinalization(pageB, '行权规范');

  let executeStarted = 0;
  let executeSucceeded = 0;
  let executeAborted = 0;
  page.on('request', (req): void => {
    if (req.url().includes('/dual-router-dsl')) {
      executeStarted++;
    }
  });
  page.on('response', (res): void => {
    if (res.url().includes('/dual-router-dsl') && res.status() === 200) {
      executeSucceeded++;
    }
  });
  page.on('requestfailed', (req): void => {
    if (req.url().includes('/dual-router-dsl')) {
      executeAborted++;
    }
  });

  await page.route('**/dual-router-dsl', async (route): Promise<void> => {
    const item = route.request().postDataJSON()?.dsl_list?.[0] as
      | { output_dims?: string[]; output_metrics?: string[] }
      | undefined;
    if (item?.output_dims?.includes('名称')) {
      await route.fulfill({
        json: {
          retCode: 'CBC.0000',
          results: [
            {
              code: 'SUCCESS',
              total_count: 2,
              data: [
                { 名称: '行权效率', 截止日期: '2026-11-15' },
                { 名称: '行权规范', 截止日期: '2026-11-15' },
              ],
            },
          ],
        },
      });
      return;
    }
    const row: Record<string, string | number> = {};
    for (const dim of item?.output_dims ?? []) {
      row[dim] = '示例';
    }
    for (const metric of item?.output_metrics ?? []) {
      row[metric] = 1;
    }
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: [{ code: 'SUCCESS', total_count: 1, data: [row] }] },
    });
  });

  await page.goto('/examples/inline.html');
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => !!window.runtime))
    .toBe(true);
  await page.evaluate(
    async ({ firstPage }): Promise<void> => {
      window.runtime.destroy();
      const moduleURL = '/dist/metriccanvas-runtime.es.js';
      const api: typeof import('../../src') = await import(moduleURL);
      const regionNodes = [
        { level: 'region-dept', value: '全球', label: '全球' },
        { level: 'region-dept', value: '中国地区部', label: '中国地区部' },
      ];
      const regionHandler = async (
        request: { level?: string },
        options: { signal: AbortSignal },
      ): Promise<RegionValues> => {
        options.signal.throwIfAborted();
        return { kind: 'values' as const, candidates: request.level === 'geo' ? [] : regionNodes };
      };
      const base = api.createDqeGateway({
        endpoint: '/dual-router-dsl',
        headers: { 'X-Auth-Token': 't', 'X-Operator-Id': 'u', 'X-Workspace-Id': 'w' },
        finalizationSource: {
          nameField: '名称',
          dateField: '截止日期',
          body: {
            dsl_list: [
              {
                output_dims: ['名称', '截止日期'],
                output_metrics: [],
                filter: { dims: [], metrics: [] },
              },
            ],
          },
        },
      });
      const gateway = api.withOperationMapRegion(
        {
          ...base,
          fetchData: base.fetchData.bind(base),
          fetchFilterCandidates: async (request, options): Promise<StartupCandidates> => {
            if (request.filterId === 'region') {
              return regionHandler(request, options);
            }
            if (['key-national-only', 'key-rep-only', 'key-office'].includes(request.filterId)) {
              return { kind: 'values', candidates: [{ value: '上海代表处', label: '上海代表处' }] };
            }
            return { kind: 'unavailable' };
          },
          fetchDimensionValues: async (): Promise<DimensionValues> => ({
            kind: 'values',
            candidates: [{ value: '卓越NA', label: '卓越NA' }],
          }),
        },
        { fetchRegionCandidates: regionHandler },
      );

      const state = {
        api,
        gateway,
        activeDoc: firstPage as unknown,
        replaceCalls: 0,
        dualRouterEchoes: 0,
        page1Events: [] as string[],
        page2Events: [] as string[],
        makeNav: (): { replaceSearch: (search: string) => void } => ({
          replaceSearch(search: string): void {
            state.replaceCalls++;
            const nextUrl = `${location.pathname}${search ? `?${search}` : ''}`;
            history.replaceState(history.state, '', nextUrl);
            // Simulate a single-spa host shell router asynchronously echoing this replaceState back as popstate -> update().
            if (state.dualRouterEchoes < 20) {
              state.dualRouterEchoes++;
              setTimeout((): void => {
                history.replaceState(history.state, '', nextUrl);
                window.runtime.update({
                  document: state.activeDoc,
                  dataGateway: state.gateway,
                  initialSearch: search,
                  navigation: state.makeNav(),
                });
              }, 10);
            }
          },
        }),
      };
      (window as unknown as { __dualRouter: typeof state }).__dualRouter = state;

      window.runtime = api.mount('#dashboard', {
        document: firstPage,
        dataGateway: gateway,
        initialSearch: '',
        navigation: state.makeNav(),
        onEvent(event: RuntimeEvent): void {
          if (event.type === 'ready' || event.type === 'filter-change') {
            state.page1Events.push(
              `${event.type}:${event.type === 'ready' ? event.pageId : event.filterRevision}`,
            );
          }
        },
      });
    },
    { firstPage: pageA },
  );

  await expect
    .poll(
      (): Promise<string[]> =>
        page.evaluate(
          (): string[] =>
            (window as unknown as { __dualRouter: { page1Events: string[] } }).__dualRouter
              .page1Events,
        ),
    )
    .toContain('ready:governance-compliance');
  await expect.poll((): number => executeSucceeded).toBeGreaterThanOrEqual(7);

  // Switch via menu to pageB on an empty URL + microtask geography regionMap update + fresh Page 2 onEvent.
  executeStarted = 0;
  executeSucceeded = 0;
  executeAborted = 0;
  await page.evaluate(
    ({ secondPage }): void => {
      const state = (
        window as unknown as {
          __dualRouter: {
            api: typeof import('../../src');
            gateway: Parameters<typeof window.runtime.update>[0]['dataGateway'];
            activeDoc: unknown;
            replaceCalls: number;
            dualRouterEchoes: number;
            page2Events: string[];
            makeNav: () => { replaceSearch: (search: string) => void };
          };
        }
      ).__dualRouter;
      state.replaceCalls = 0;
      state.dualRouterEchoes = 0;
      state.activeDoc = secondPage;
      history.pushState(null, '', location.pathname);
      const input = {
        document: secondPage,
        dataGateway: state.gateway,
        initialSearch: '',
        navigation: state.makeNav(),
        regionMap: {
          geography: { world: {} },
          resolveViewport: async (): Promise<undefined> => undefined,
        },
        onEvent(event: RuntimeEvent): void {
          if (event.type === 'ready' || event.type === 'filter-change') {
            state.page2Events.push(
              `${event.type}:${event.type === 'ready' ? event.pageId : event.filterRevision}`,
            );
          }
        },
      };
      window.runtime.update(input);
      Promise.resolve().then((): void => {
        window.runtime.update({
          ...input,
          regionMap: {
            geography: { world: {}, china: {} },
            resolveViewport: async (): Promise<undefined> => undefined,
          },
        });
      });
    },
    { secondPage: pageB },
  );

  await expect
    .poll(
      (): Promise<string[]> =>
        page.evaluate(
          (): string[] =>
            (window as unknown as { __dualRouter: { page2Events: string[] } }).__dualRouter
              .page2Events,
        ),
    )
    .toContain('ready:region-authorization-norms');
  await expect.poll((): number => executeSucceeded).toBeGreaterThanOrEqual(5);

  const afterSwitch = await page.evaluate(
    ({ secondPage }): DualRouterResult => {
      const state = (
        window as unknown as {
          __dualRouter: {
            api: typeof import('../../src');
            replaceCalls: number;
            dualRouterEchoes: number;
            page2Events: string[];
          };
        }
      ).__dualRouter;
      return {
        replaceCalls: state.replaceCalls,
        dualRouterEchoes: state.dualRouterEchoes,
        page2Events: state.page2Events,
        watchedHasRegionDept: state.api.pageWatchedURLKeys(secondPage).includes('region-dept'),
        sameWithExternal: state.api.samePageURLInputs(secondPage, '', '?hostDrawer=open&trace=42'),
        diffWithFilter: state.api.samePageURLInputs(
          secondPage,
          '',
          '?region-dept=%E6%AC%A7%E6%B4%B2%E5%9C%B0%E5%8C%BA%E9%83%A8',
        ),
      };
    },
    { secondPage: pageB },
  );
  expect(afterSwitch.replaceCalls).toBe(0);
  expect(afterSwitch.dualRouterEchoes).toBe(0);
  expect(afterSwitch.watchedHasRegionDept).toBe(true);
  expect(afterSwitch.sameWithExternal).toBe(true);
  expect(afterSwitch.diffWithFilter).toBe(false);
  // Empty URL initializes regionDefault once after finalization resolves (no storm or dual-router loop).
  expect(executeStarted).toBeLessThanOrEqual(12);
  expect(executeSucceeded).toBeGreaterThanOrEqual(5);
  expect(executeAborted).toBeLessThanOrEqual(5);

  // External host URL parameter change arriving via update() with cloned document + fresh navigation must not re-query.
  const queriesBeforeExternal = executeStarted;
  await page.evaluate(
    ({ secondPage }): void => {
      const state = (
        window as unknown as {
          __dualRouter: {
            gateway: Parameters<typeof window.runtime.update>[0]['dataGateway'];
            makeNav: () => { replaceSearch: (search: string) => void };
          };
        }
      ).__dualRouter;
      window.runtime.update({
        document: structuredClone(secondPage),
        dataGateway: state.gateway,
        initialSearch: '?hostDrawer=open&trace=42',
        navigation: state.makeNav(),
      });
    },
    { secondPage: pageB },
  );
  await expect
    .poll(
      (): Promise<number> =>
        page.evaluate(
          (): number => window.document.querySelectorAll('[data-metriccanvas-runtime]').length,
        ),
    )
    .toBe(1);
  expect(executeStarted).toBe(queriesBeforeExternal);
});

test(
  'shares IOC header state across pages with different filter names via external createHeaderSharedState, with zero replaceSearch and clean dispose',
  async ({ page }): Promise<void> => {
  await page.goto('/examples/inline.html');
  await expect
    .poll((): Promise<boolean> => page.evaluate((): boolean => !!window.runtime))
    .toBe(true);

  const result = await page.evaluate(async (): Promise<SharedStateResult> => {
    window.runtime.destroy();
    const moduleURL = '/dist/metriccanvas-runtime.es.js';
    const api: typeof import('../../src') = await import(moduleURL);
    const shared = api.createHeaderSharedState({ maxEntries: 16 });
    const replaceCalls: string[] = [];
    const filterEvents: Array<{ page?: string; search: string }> = [];

    const makeDoc = (id: string, standard: boolean): PageDocument => ({
      schemaVersion: '6.148',
      id,
      layout: 'dashboard',
      meta: { title: id },
      filters: [
        ...(standard
          ? []
          : [
              {
                id: 'period',
                type: 'timeRange',
                display: 'period',
                precision: 'date',
                label: '统计期间',
                required: true,
                default: { mode: 'month' },
              },
              { id: 'key-office', type: 'boolean', label: '重点国代', default: false },
            ] satisfies NonNullable<PageDocument['filters']>),
        {
          id: standard ? 'customer-category' : 'customer-class',
          type: 'dimension',
          dimension: 'customerCategory',
          label: '客户分类',
          options: [
            { value: '战略NA', label: '战略NA' },
            { value: '卓越NA', label: '卓越NA' },
          ],
        },
      ],
      dataSources: {
        ds: {
          fields: { v: { type: 'number', role: 'measure', label: '值' } },
          source: { type: 'inline', rows: [{ v: 1 }] },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: id },
                components: standard
                  ? [
                      { id: 'c-key', type: 'keyOfficeFilter' },
                      { id: 'c-period', type: 'periodFilter', props: { precision: 'month' } },
                      {
                        id: 'c-cust',
                        type: 'filterControl',
                        props: { filterId: 'customer-category' },
                      },
                    ]
                  : [
                      { id: 'c-key', type: 'filterControl', props: { filterId: 'key-office' } },
                      { id: 'c-period', type: 'filterControl', props: { filterId: 'period' } },
                      {
                        id: 'c-cust',
                        type: 'filterControl',
                        props: { filterId: 'customer-class' },
                      },
                    ],
              },
            },
            {
              id: 'tbl',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'ds' },
              props: { title: id, columns: [{ field: 'v', title: '值' }] },
            },
          ],
        },
      ],
    });

    const waitReady = (pageId: string, opts: Parameters<typeof api.mount>[1]): Promise<void> =>
      new Promise<void>((resolve): void => {
        const nextOpts = {
          ...opts,
          onEvent(event: RuntimeEvent): void {
            if (event.type === 'filter-change') {
              filterEvents.push({ page: pageId, search: event.search });
            }
            if (event.type === 'ready' && event.pageId === pageId) {
              resolve();
            }
          },
        };
        if (window.runtime) {
          window.runtime.update(nextOpts);
        } else {
          window.runtime = api.mount('#dashboard', nextOpts);
        }
      });

    // Mount Page A with explicit URL params (updates external shared store).
    (window as unknown as { runtime?: typeof window.runtime }).runtime = undefined;
    await waitReady('share-a', {
      document: makeDoc('share-a', false),
      initialSearch: '?period=month:2026-09&key-office=true&customer-class=%E6%88%98%E7%95%A5NA',
      headerSharedState: shared,
      navigation: {
        replaceSearch: (s: string): void => {
          replaceCalls.push(s);
        },
      },
    });

    // Simulate AI -> non-AI -> AI: destroy mount handle, external shared store survives!
    window.runtime.destroy();
    (window as unknown as { runtime?: typeof window.runtime }).runtime = undefined;
    replaceCalls.length = 0;

    // Fresh mount on Page B (6.148 periodFilter + keyOfficeFilter) with empty URL inherits shared state with 0 replaceSearch!
    await waitReady('share-b', {
      document: makeDoc('share-b', true),
      initialSearch: '',
      headerSharedState: shared,
      navigation: {
        replaceSearch: (s: string): void => {
          replaceCalls.push(s);
        },
      },
    });

    const bSnapshot = Object.fromEntries(shared.snapshot());
    const bEvents = filterEvents.filter((e): boolean => e.page === 'share-b');
    const bReplaceCount = replaceCalls.length;
    window.runtime.destroy();
    const survivesAfterUnmount = shared.size;
    shared.dispose();
    return {
      bSnapshot,
      bEvents,
      bReplaceCount,
      survivesAfterUnmount,
      disposed: shared.disposed,
      sizeAfterDispose: shared.size,
    };
  });

  expect(result.bReplaceCount).toBe(0);
  expect(result.survivesAfterUnmount).toBe(3);
  expect(result.disposed).toBe(true);
  expect(result.sizeAfterDispose).toBe(0);
  expect(result.bSnapshot['ioc:key-office']).toEqual({ kind: 'boolean', value: true });
  expect(result.bSnapshot['dim:customerCategory']).toEqual({
    kind: 'dimension',
    values: ['战略NA'],
  });
  expect(result.bSnapshot['ioc:period']).toMatchObject({
    kind: 'time',
    selection: { mode: 'month', value: '2026-09' },
  });
});

for (const mode of ['esm', 'classic']) {
  test(`${mode}: tab changes keep host edits and deletions made after mount`, async ({
    page,
  }): Promise<void> => {
    await open(page, mode, '/examples/inline.html?account=A&view=detail&tenant=old&gone=1#section');
    const tab = page.getByRole('tab', { name: '概况', exact: true });
    await expect(tab).toBeVisible();
    const length = await page.evaluate((): number => {
      const currentUrl = new URL(location.href);
      currentUrl.searchParams.set('tenant', 'live');
      currentUrl.searchParams.delete('gone');
      currentUrl.searchParams.append('added', 'yes');
      currentUrl.searchParams.append('tenant', 'second');
      history.replaceState({ navigationId: 8 }, '', currentUrl);
      return history.length;
    });
    await tab.click();
    await expect(page).toHaveURL(/tab\.views=overview/);
    const url = new URL(page.url());
    expect(url.searchParams.getAll('tenant')).toEqual(['live', 'second']);
    expect(url.searchParams.has('gone')).toBe(false);
    expect(url.searchParams.get('added')).toBe('yes');
    expect(url.hash).toBe('#section');
    expect(await page.evaluate((): number => history.length)).toBe(length);
    expect(await page.evaluate((): { navigationId: number } => history.state)).toEqual({
      navigationId: 8,
    });
    expect(await page.evaluate((): string[] => window.cleanupProbe.events)).toEqual([
      'ready',
      'tab-change',
    ]);
  });
}
