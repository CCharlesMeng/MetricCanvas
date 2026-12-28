import type { AssetReceipt } from '../fixtures/asset-receipt';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  startStaticTestServer,
  type StaticTestServer,
} from '../microfrontend/microfrontend-test-server';
import { repoRoot } from '../workbench/workbench-test-harness';

interface QiankunOmBridge {
  state: {
    events: Array<{ code: string }>;
    fetchCalls: Array<{ appId: string; orgId: string }>;
    candidateCalls: Array<{ appId: string; filterId: string }>;
    rootBeforeUpdate: HTMLElement | null;
    omMounted: number;
    omUnmounted: number;
  };
  navigateWorkbench: (path: string) => Promise<boolean>;
  switchToAppB: () => void;
  canLeaveWorkbench: () => Promise<boolean>;
  leaveOmSubApp: () => void;
}

const require = createRequire(import.meta.url);

const SAMPLE_DASHBOARD_DOC = {
  schemaVersion: '6.146',
  id: 'om-dashboard',
  layout: 'dashboard',
  meta: { title: 'OM 经营看板' },
  dataSources: {
    'region-summary': {
      fields: {
        region: {
          type: 'string',
          role: 'dimension',
          queryField: '地区部',
          defaultFormat: { type: 'dictionary', id: 'region-dept-short' },
        },
        revenue: {
          type: 'number',
          role: 'measure',
          queryField: '收入',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['地区部'],
                output_metrics: ['收入'],
                filter: { dims: [], metrics: [] },
                order: {},
              },
            ],
          },
          filterBindings: {
            region: {
              target: 'dimension',
              levelQueryFields: {
                geo: 'geo_pc_code',
                'region-dept': '地区部',
                office: '代表处',
              },
            },
          },
        },
      },
    },
  },
  sections: [
    {
      id: 'header',
      components: [
        {
          id: 'ioc-header',
          type: 'iocHeader',
          layout: { span: 12 },
          props: {
            identity: { title: 'OM 经营看板' },
            presentation: { layout: 'inline' },
            components: [{ id: 'region-control', type: 'regionFilter' }],
          },
        },
      ],
    },
    {
      id: 'body',
      components: [
        {
          id: 'region-table',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'region-summary' },
          props: {
            title: '地区部汇总',
            rowKey: 'region',
            toolbar: {
              export: { format: 'xlsx' },
            },
            columns: [
              { field: 'region', title: '地区部' },
              { field: 'revenue', title: '收入' },
            ],
          },
        },
      ],
    },
  ],
};

function buildAssetReceipt(): AssetReceipt {
  return {
    retCode: 'CBC.0000',
    page_id: SAMPLE_DASHBOARD_DOC.id,
    page_metadata_id: 'metadata-1',
    revision_id: 'r1',
    revision_number: 1,
    is_draft: false,
    page_metadata_definition: JSON.stringify(SAMPLE_DASHBOARD_DOC),
  };
}

function buildOuterPortalHtml(cdnOrigin: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Portal + OM Host</title>
  <style>
    html, body { height: 100%; margin: 0; font-weight: 700; text-align: center; }
    #subapp-container { height: 100%; width: 100%; }
  </style>
</head>
<body>
  <div id="subapp-container"></div>
  <script src="/qiankun.js"></script>
  <script>
    history.replaceState({ angularNavId: 7 }, '', location.href);
    const sharedState = {
      events: [],
      fetchCalls: [],
      candidateCalls: [],
      rootBeforeUpdate: null,
      omMounted: 0,
      omUnmounted: 0
    };
    window.__omSubAppBridge = {
      state: sharedState,
      navigateWorkbench: () => Promise.resolve(false),
      switchToAppB: () => {},
      canLeaveWorkbench: () => Promise.resolve(true),
      leaveOmSubApp() {
        history.pushState({}, '', '/portal/home');
      }
    };
    qiankun.registerMicroApps([{
      name: 'om-subapp',
      entry: '/om-subapp/index.html',
      container: '#subapp-container',
      activeRule: (loc) => loc.pathname.startsWith('/om/'),
      props: {
        cdnOrigin: ${JSON.stringify(cdnOrigin)},
        bridge: window.__omSubAppBridge
      }
    }]);
    qiankun.start({ prefetch: false, sandbox: true });
  </script>
</body>
</html>`;
}

function buildOmSubAppHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>OM SubApp</title></head>
<body>
  <div id="om-workbench-slot" style="height:100%;width:100%"></div>
  <script src="/om-subapp/om-entry.js"></script>
</body>
</html>`;
}

const OM_SUBAPP_ENTRY_JS = `(() => {
  let workbench = null;
  let bridge = null;

  function createOmRuntime(appId, orgId, shortName, canExport, revenue) {
    return {
      dataGateway: {
        async fetchData() {
          bridge.state.fetchCalls.push({ appId, orgId });
          return { rows: [{ region: '中国地区部', revenue }], totalCount: 1 };
        },
        async fetchFilterCandidates(request) {
          bridge.state.candidateCalls.push({ appId, filterId: request.filterId });
          return {
            kind: 'values',
            candidates: [
              { value: '中国地区部', label: '中国地区部', level: 'region-dept' },
              { value: '北京代表处', label: '北京代表处', level: 'office', parent: '中国地区部' }
            ]
          };
        }
      },
      displayDictionaries: {
        'region-dept-short': (value) => String(value) === '中国地区部' ? shortName : String(value)
      },
      permissions: { canExport }
    };
  }

  function createOptions(initialPath) {
    return {
      initialPath,
      runtime: createOmRuntime('om-app-a', 'org-a', '中国区-A', true, 1280),
      readConfig: () => ({
        pageMetadataBaseUrl: '/fixture-assets',
        authToken: 'om-token',
        operatorId: 'om-user',
        workspaceId: 'om-ws'
      }),
      onEvent: (event) => bridge.state.events.push(event)
    };
  }

  window['om-subapp'] = {
    async bootstrap() {},
    async mount(props) {
      bridge = props.bridge;
      bridge.state.omMounted += 1;
      props.container.style.height = '100%';
      const slot = props.container.querySelector('#om-workbench-slot');
      const mode = new URL(window.location.href).searchParams.get('loader') || 'esm';
      if (mode === 'global') {
        window.__METRICCANVAS_WORKBENCH_BASE_URL__ = props.cdnOrigin + '/metriccanvas-workbench.global.js';
        await new Promise((resolveScript, rejectScript) => {
          const script = document.createElement('script');
          script.src = props.cdnOrigin + '/metriccanvas-workbench.global.js';
          script.onload = () => resolveScript();
          script.onerror = () => rejectScript(new Error('global loader failed'));
          document.head.appendChild(script);
        });
        await window.MetricCanvasWorkbench.ready;
        workbench = await window.MetricCanvasWorkbench.mountWorkbench(slot, createOptions('/manage'));
      } else {
        const mod = await import(props.cdnOrigin + '/metriccanvas-workbench.es.js');
        workbench = await mod.mountWorkbench(slot, createOptions('/manage/pages/om-dashboard?resource=metadata-1'));
      }
      bridge.navigateWorkbench = (path) => workbench.navigate(path);
      bridge.switchToAppB = () => {
        bridge.state.rootBeforeUpdate = slot.querySelector('.platform-app');
        workbench.updateRuntime(createOmRuntime('om-app-b', 'org-b', '中国区-B', false, 2560));
      };
      bridge.canLeaveWorkbench = () => Promise.resolve(workbench.canLeave());
    },
    async unmount() {
      if (bridge) bridge.state.omUnmounted += 1;
      if (workbench) {
        const current = workbench;
        workbench = null;
        await current.destroy();
      }
    }
  };
})();`;

async function installAssetApiMock(page: Page): Promise<void> {
  const receipt = buildAssetReceipt();
  await page.route(
    /\/fixture-assets\/(?:user-page-metadata|query-page-metadata-for-edit)/,
    async (route): Promise<void> => {
      const url = route.request().url();
      if (url.endsWith('/history')) {
        await route.fulfill({ json: { retCode: 'CBC.0000', history_list: [] } });
        return;
      }
      const payload =
        url.includes('user-page-metadata?') && !url.includes('query-page-metadata-for-edit')
          ? { retCode: 'CBC.0000', total: 1, page_metadata_list: [receipt] }
          : receipt;
      await route.fulfill({ json: payload });
    },
  );
}

let cdnServer: StaticTestServer;
let portalServer: StaticTestServer;

test.beforeAll(async (): Promise<void> => {
  const embedDist = resolve(repoRoot, 'apps/platform/dist/workbench-embed');
  const qiankunDist = process.env.QIANKUN_DIST ?? '';
  const qiankunBundle = readFileSync(
    qiankunDist.length > 0 ? qiankunDist : require.resolve('qiankun/dist/index.umd.js'),
  );
  cdnServer = await startStaticTestServer(embedDist);
  const portalHtml = buildOuterPortalHtml(cdnServer.origin);
  const omSubAppHtml = buildOmSubAppHtml();
  portalServer = await startStaticTestServer(embedDist, (req, res): true => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/qiankun.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(qiankunBundle);
      return true;
    }
    if (pathname === '/om-subapp/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(omSubAppHtml);
      return true;
    }
    if (pathname === '/om-subapp/om-entry.js') {
      res
        .writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
        .end(OM_SUBAPP_ENTRY_JS);
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(portalHtml);
    return true;
  });
});

test.afterAll(async (): Promise<void> => {
  await Promise.all([cdnServer?.close(), portalServer?.close()]);
});

test('embedded cancel and discard stay scoped to this instance and resolve on teardown', async ({
  page,
}): Promise<void> => {
  await installAssetApiMock(page);
  await page.goto(`${portalServer.origin}/om/apps/ioc/studio?loader=esm`);
  await expect(page.getByTestId('global-rail')).toBeVisible();
  await page.evaluate((): Promise<boolean> =>
    (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge.navigateWorkbench(
      '/create?page=om-dashboard&resource=metadata-1',
    ),
  );
  const title = page.getByLabel('页面标题', { exact: true });
  await expect(title).toBeEditable();
  const canLeave = (): Promise<boolean> =>
    page.evaluate((): Promise<boolean> =>
      (
        window as unknown as { __omSubAppBridge: QiankunOmBridge }
      ).__omSubAppBridge.canLeaveWorkbench(),
    );
  await title.focus();
  expect(await canLeave()).toBe(true);
  await title.fill('待确认工作副本');
  const cancelled = canLeave();
  const dialog = page.getByRole('dialog', { name: '离开当前页面' });
  await expect(dialog).toBeVisible();
  expect(await canLeave()).toBe(false);
  await page.keyboard.press('Escape');
  expect(await cancelled).toBe(false);
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('待确认工作副本');
  await expect(page.getByTestId('workbench-save-status')).toContainText('未保存');
  await title.fill('放弃这个版本');
  const accepted = canLeave();
  await dialog.getByRole('button', { name: '放弃修改并离开' }).click();
  expect(await accepted).toBe(true);
  await expect(page).toHaveURL(/om\/apps\/ioc\/studio/);
  const pending = canLeave();
  await expect(dialog).toBeVisible();
  await page.evaluate((): void =>
    (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge.leaveOmSubApp(),
  );
  expect(await pending).toBe(false);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('global-rail')).toHaveCount(0);
});

test('qiankun sub-app remotely loads ESM workbench SDK, preserves portal router/title, hot-updates OM runtime, and cleans up on qiankun unmount', async ({
  page,
}): Promise<void> => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error): number => pageErrors.push(error.message));
  await installAssetApiMock(page);

  await page.goto(`${portalServer.origin}/om/apps/ioc/studio?loader=esm`);

  await expect(page.getByTestId('global-rail')).toBeVisible();
  await expect(page.getByText('中国区-A', { exact: true })).toBeVisible();
  await expect(page.getByText('1,280', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /导出/ })).toBeVisible();

  const initialChecks = await page.evaluate(
    (
      cdnOrigin,
    ): {
      omMounted: number;
      pathname: string;
      title: string;
      historyState: unknown;
      appTextAlign: string | null;
      appDisplay: string | null;
      readingPadding: string | null;
      hasCss: boolean;
      fetchCalls: Array<{ appId: string; orgId: string }>;
      candidateCalls: Array<{ appId: string; filterId: string }>;
    } => {
      const bridge = (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge;
      const appEl = document.querySelector<HTMLElement>('.platform-app');
      const readingContent = document.querySelector<HTMLElement>(
        '.reading-content.dashboard-layout',
      );
      return {
        omMounted: bridge.state.omMounted,
        pathname: location.pathname,
        title: document.title,
        historyState: history.state,
        appTextAlign: appEl ? getComputedStyle(appEl).textAlign : null,
        appDisplay: appEl ? getComputedStyle(appEl).display : null,
        readingPadding: readingContent ? getComputedStyle(readingContent).padding : null,
        hasCss:
          Boolean(document.querySelector(`link[href="${cdnOrigin}/metriccanvas-workbench.css"]`)) ||
          Array.from(document.querySelectorAll('style')).some((el): boolean =>
            el.textContent?.includes('platform-app'),
          ),
        fetchCalls: bridge.state.fetchCalls,
        candidateCalls: bridge.state.candidateCalls,
      };
    },
    cdnServer.origin,
  );

  expect(initialChecks.omMounted).toBe(1);
  expect(initialChecks.pathname).toBe('/om/apps/ioc/studio');
  expect(initialChecks.title).toBe('Portal + OM Host');
  expect(initialChecks.historyState).toEqual({ angularNavId: 7 });
  expect(initialChecks.appTextAlign).toBe('left');
  expect(initialChecks.appDisplay).toBe('grid');
  expect(initialChecks.readingPadding).toBe('0px');
  expect(initialChecks.hasCss).toBe(true);
  expect(
    initialChecks.fetchCalls.some(
      (call): boolean => call.appId === 'om-app-a' && call.orgId === 'org-a',
    ),
  ).toBe(true);
  expect(
    initialChecks.candidateCalls.some(
      (call): boolean => call.appId === 'om-app-a' && call.filterId === 'region',
    ),
  ).toBe(true);

  await page.getByRole('link', { name: '页面管理', exact: true }).click();
  await expect(page.getByRole('link', { name: /OM 经营看板|om-dashboard/ })).toBeVisible();
  expect(await page.evaluate((): string => location.pathname)).toBe('/om/apps/ioc/studio');

  await page.evaluate((): Promise<boolean> =>
    (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge.navigateWorkbench(
      '/create?page=om-dashboard&resource=metadata-1',
    ),
  );
  await expect(page.getByTestId('workbench')).toBeVisible();
  await expect(page.getByText('中国区-A', { exact: true })).toBeVisible();
  expect(
    await page.evaluate((): { pathname: string; title: string } => ({
      pathname: location.pathname,
      title: document.title,
    })),
  ).toEqual({
    pathname: '/om/apps/ioc/studio',
    title: 'Portal + OM Host',
  });

  await page.evaluate((): void =>
    (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge.switchToAppB(),
  );
  await expect(page.getByText('中国区-B', { exact: true })).toBeVisible();
  await expect(page.getByText('2,560', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /导出/ })).toHaveCount(0);

  const afterHotUpdate = await page.evaluate(
    (): { sameRootNode: boolean; hasAppBFetch: boolean } => {
      const bridge = (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge;
      return {
        sameRootNode: bridge.state.rootBeforeUpdate === document.querySelector('.platform-app'),
        hasAppBFetch: bridge.state.fetchCalls.some(
          (call): boolean => call.appId === 'om-app-b' && call.orgId === 'org-b',
        ),
      };
    },
  );
  expect(afterHotUpdate.sameRootNode).toBe(true);
  expect(afterHotUpdate.hasAppBFetch).toBe(true);

  expect(
    await page.evaluate((): Promise<boolean> =>
      (
        window as unknown as { __omSubAppBridge: QiankunOmBridge }
      ).__omSubAppBridge.canLeaveWorkbench(),
    ),
  ).toBe(true);

  await page.evaluate((): void =>
    (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge.leaveOmSubApp(),
  );
  await expect(page.getByTestId('global-rail')).toHaveCount(0);

  const afterUnmount = await page.evaluate(
    (): { omUnmounted: number; appCount: number; cssLinkCount: number } => {
      const bridge = (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge;
      return {
        omUnmounted: bridge.state.omUnmounted,
        appCount: document.querySelectorAll('.platform-app').length,
        cssLinkCount: document.querySelectorAll('link[data-metriccanvas-workbench-css]').length,
      };
    },
  );
  expect(afterUnmount).toEqual({ omUnmounted: 1, appCount: 0, cssLinkCount: 0 });
  expect(pageErrors).toEqual([]);
});

test('qiankun sub-app loads classic global script loader across origins and unmounts cleanly', async ({
  page,
}): Promise<void> => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error): number => pageErrors.push(error.message));
  await installAssetApiMock(page);

  await page.goto(`${portalServer.origin}/om/apps/ioc/global?loader=global`);

  await expect(page.getByTestId('global-rail')).toBeVisible();
  await expect(page.getByRole('link', { name: /OM 经营看板|om-dashboard/ })).toBeVisible();
  expect(
    await page.evaluate((): { pathname: string; title: string } => ({
      pathname: location.pathname,
      title: document.title,
    })),
  ).toEqual({
    pathname: '/om/apps/ioc/global',
    title: 'Portal + OM Host',
  });

  await page.evaluate((): void =>
    (window as unknown as { __omSubAppBridge: QiankunOmBridge }).__omSubAppBridge.leaveOmSubApp(),
  );
  await expect(page.getByTestId('global-rail')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
