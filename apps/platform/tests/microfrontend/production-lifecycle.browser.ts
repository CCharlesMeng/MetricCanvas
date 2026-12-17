import type { AssetReceipt } from '../fixtures/asset-receipt';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { createTestIdentity, repoRoot } from '../workbench/workbench-test-harness';
import {
  composeTestDeployment,
  startStaticTestServer,
  type StaticTestServer,
} from './microfrontend-test-server';

interface HostEvent {
  code: string;
}

interface HostApi {
  config: Record<string, unknown> | null;
  events: HostEvent[];
  subscribers: Set<() => void>;
  adapterCounters: { open: number; closed: number };
  go: (path: string) => Promise<boolean>;
}

interface BundleSetup {
  distDir: string;
  adapterMode: boolean;
  deploymentDir?: string;
}

interface AssetMockState {
  doc: {
    schemaVersion: string;
    layout: string;
    id: string;
    dataSources: Record<string, unknown>;
    sections: Array<{
      id: string;
      components: Array<{
        id: string;
        type: string;
        layout: { span: number };
        props: { title: string; body: string };
      }>;
    }>;
  };
  revision: number;
  isDraft: boolean;
  writes: number;
  delayWrite: boolean;
  releaseWrite: (() => void) | null;
  tokens: Array<string | undefined>;
}

const require = createRequire(import.meta.url);
const MIME_BY_EXT: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

async function prepareBundleSetup(): Promise<BundleSetup> {
  const adapterMode = process.env.DEPLOYMENT_ADAPTER_TEST === '1';
  const profile = process.env.MICROFRONTEND_PROFILE || 'production';
  if (!['production', 'debug'].includes(profile)) {
    throw Error(`Invalid MICROFRONTEND_PROFILE: ${profile}`);
  }
  const baseDist = resolve(
    repoRoot,
    `apps/platform/dist/microfrontend${profile === 'debug' ? '-debug' : ''}`,
  );
  if (!adapterMode) {
    return { distDir: baseDist, adapterMode };
  }

  const deploymentDir = mkdtempSync(resolve(tmpdir(), 'platform-browser-deployment-'));
  const adapter = resolve(deploymentDir, 'adapter.js');
  writeFileSync(
    adapter,
    `window.MetricCanvasDeploymentAdapter={contractVersion:'1',connect(input){
  window.adapterCounters.open++;
  return {props:typeof input.readConfig==='function'?input:window.testDeploymentProps,
    disconnect(){window.adapterCounters.closed++;}};
}};`,
  );
  const composed = resolve(deploymentDir, 'composed');
  await composeTestDeployment({ platform: baseDist, adapter, output: composed });
  return { distDir: composed, adapterMode, deploymentDir };
}

function buildProductionHostHtml(adapterMode: boolean): string {
  const qiankunProps = adapterMode ? '{appList:[],roleList:[]}' : 'window.testDeploymentProps';
  return `<!doctype html><title>Portal title</title><style>html,body{height:100%;margin:0}#container{height:850px}</style>
<header id="portal">Test portal</header><div id="container"></div><script src="/qiankun.js"></script><script>
window.events=[];window.subscribers=new Set();
window.config={
  dqeEndpoint:'',pageMetadataBaseUrl:'/fixture-assets',authToken:'fixture',
  operatorId:'test-user',workspaceId:'test-workspace'
};
let approved;
function commitRoute(path){
 approved=new URL(path,location.href).href;
 history.pushState({},'',path);
}
window.go=async(path)=>{if(window.guard && !await window.guard())return false;commitRoute(path);return true;};
window.adapterCounters={open:0,closed:0};
window.testDeploymentProps={
  routeBase:'/metrics',readConfig:()=>window.config,
  subscribeConfig:fn=>{subscribers.add(fn);return()=>subscribers.delete(fn)},
  onEvent:event=>events.push(event),
  registerLeaveGuard:fn=>{window.guard=fn;return()=>{window.guard=undefined}}
};
qiankun.registerMicroApps([{
  name:'metriccanvas',entry:'/release/index.html',container:'#container',
  activeRule:location=>location.pathname==='/metrics'||location.pathname.startsWith('/metrics/'),
  props:${qiankunProps}
}]);
window.addEventListener('single-spa:before-routing-event',event=>{
 const before=new URL(event.detail.oldUrl),after=new URL(event.detail.newUrl);
 const inside=url=>url.pathname==='/metrics'||url.pathname.startsWith('/metrics/');
 const allowed=approved===after.href;
 approved=undefined;
 if(!inside(before)||inside(after)||allowed||!window.guard)return;
 const check=window.guard;
 const decision=check();
 if(decision===true)return;
 event.detail.cancelNavigation();
 if(decision!==false)decision.then(accepted=>{
   if(accepted&&location.href===before.href&&window.guard===check)commitRoute(after.href);
 });
});
qiankun.start({prefetch:false,sandbox:true});</script>`;
}

function readDistRelease(distDir: string, pathname: string): Buffer | null {
  const candidate = resolve(distDir, pathname.slice('/release/'.length));
  if (candidate !== distDir && !candidate.startsWith(`${distDir}${sep}`)) {
    return null;
  }
  return readFileSync(candidate);
}

async function createHostServer(distDir: string, adapterMode: boolean): Promise<StaticTestServer> {
  const qiankunPath = process.env.QIANKUN_DIST || require.resolve('qiankun/dist/index.umd.js');
  const qiankun = readFileSync(qiankunPath);
  const hostHtml = buildProductionHostHtml(adapterMode);
  return startStaticTestServer(distDir, (req, res): true => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/qiankun.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(qiankun);
      return true;
    }
    if (pathname.startsWith('/release/')) {
      try {
        const body = readDistRelease(distDir, pathname);
        if (!body) {
          res.writeHead(404).end();
          return true;
        }
        const mime = MIME_BY_EXT[extname(pathname)] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime }).end(body);
      } catch {
        res.writeHead(404).end();
      }
      return true;
    }
    if (pathname.startsWith('/fixture-assets')) {
      res.writeHead(503).end();
      return true;
    }
    if (extname(pathname)) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(hostHtml);
    return true;
  });
}

function createInitialAssetState(): AssetMockState {
  return {
    doc: {
      schemaVersion: '6.5',
      layout: 'report',
      id: 'asset-test',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'text',
              type: 'text',
              layout: { span: 12 },
              props: { title: '原始标题', body: '页面内容' },
            },
          ],
        },
      ],
    },
    revision: 1,
    isDraft: true,
    writes: 0,
    delayWrite: false,
    releaseWrite: null,
    tokens: [],
  };
}

function formatReceipt(state: AssetMockState): AssetReceipt {
  return {
    retCode: 'CBC.0000',
    page_id: state.doc.id,
    page_metadata_id: 'metadata-1',
    revision_id: `r${state.revision}`,
    revision_number: state.revision,
    is_draft: state.isDraft,
    page_metadata_definition: JSON.stringify(state.doc),
  };
}

function flushDelayedWrite(state: AssetMockState): void {
  state.delayWrite = false;
  const release = state.releaseWrite;
  state.releaseWrite = null;
  release?.();
}

async function selectFirstComponentTitle(inspector: Locator): Promise<Locator> {
  await expect(inspector.page().getByTestId('workbench')).toBeVisible();
  const expandButton = inspector.page().getByRole('button', { name: '展开配置栏', exact: true });
  if (await expandButton.isVisible()) {
    await expandButton.click();
  }
  const titleInput = inspector.getByLabel('组件标题');
  if (await titleInput.isVisible()) {
    return titleInput;
  }
  await inspector.locator('[data-order-component]').first().click();
  await expect(titleInput).toBeVisible();
  return titleInput;
}

async function installAssetRouteMocks(
  page: Page,
  state: AssetMockState,
  fixtureRequests: string[],
): Promise<void> {
  await page.route('**/__fixtures/**', async (route): Promise<void> => {
    fixtureRequests.push(route.request().url());
    await route.fulfill({ status: 404 });
  });
  await page.route('**/fixture-assets/user-page-metadata**', async (route): Promise<void> => {
    const req = route.request();
    state.tokens.push(req.headers()['x-auth-token']);
    if (req.url().endsWith('/history')) {
      await route.fulfill({ json: { retCode: 'CBC.0000', history_list: [] } });
      return;
    }
    if (req.method() === 'PUT') {
      const body = req.postDataJSON() as {
        page_metadata_definition: AssetMockState['doc'];
        is_draft: boolean;
      };
      state.doc = body.page_metadata_definition;
      state.isDraft = body.is_draft;
      state.revision++;
      state.writes++;
      if (state.delayWrite) {
        await new Promise<void>((resolveWrite): void => {
          state.releaseWrite = resolveWrite;
        });
      }
    }
    const payload = req.url().includes('?')
      ? { retCode: 'CBC.0000', total: 1, page_metadata_list: [formatReceipt(state)] }
      : formatReceipt(state);
    await route.fulfill({ json: payload }).catch((): void => {});
  });
}

async function verifyHistoryApplyPageModalAndTokenRotation(
  page: Page,
  state: AssetMockState,
): Promise<void> {
  await page.getByRole('link', { name: /asset-test/ }).click();
  await expect(page.getByTestId('workbench')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/metrics\/manage$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/metrics\/create\?page=asset-test&resource=metadata-1$/);
  await page.reload();
  await expect(page.getByTestId('workbench')).toBeVisible();

  await expect(page.getByTestId('chat-unavailable')).toBeVisible();
  const canvas = page.getByRole('main', { name: '页面画布', exact: true });
  await expect(canvas.getByText('页面内容', { exact: true })).toBeVisible();
  // Reload can paint the cached draft before the active workbench finishes attaching storage.
  await expect(page.getByLabel('页面标题', { exact: true })).toBeEnabled();
  state.doc.sections[0].components[0].props.body = '窗口事件已刷新页面';
  state.revision++;
  await page.evaluate((): boolean =>
    window.dispatchEvent(
      new CustomEvent('metriccanvas:apply-page', { detail: { pageId: 'asset-test' } }),
    ),
  );
  await expect(canvas.getByText('窗口事件已刷新页面', { exact: true })).toBeVisible();
  expect(state.writes).toBe(0);

  const portalOverflow = await page.locator('body').evaluate((el): string => el.style.overflow);
  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.getByText('开发者选项', { exact: true }).click();
  await page.getByRole('button', { name: '查看元数据', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.locator('body').evaluate((el): string => el.style.overflow)).toBe(
    portalOverflow,
  );
  expect(
    await page
      .locator('#portal')
      .evaluate((el): boolean => (el as HTMLElement & { inert: boolean }).inert),
  ).toBe(false);
  await page.getByRole('button', { name: '关闭抽屉', exact: true }).click();

  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
  const inspector = page.getByRole('complementary', { name: '检查器' });
  const titleInput = await selectFirstComponentTitle(inspector);
  await titleInput.fill('修改后的标题');
  await titleInput.press('Tab');
  expect(state.writes).toBe(0);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => state.writes).toBe(1);
  await expect(page.getByText('草稿已保存。')).toBeVisible();

  expect(
    await page.evaluate(
      (): number =>
        (window as unknown as HostApi).events.filter((e): boolean => e.code === 'ready').length,
    ),
  ).toBe(1);
  await page.evaluate((): void => {
    const api = window as unknown as HostApi;
    api.config = { ...api.config, authToken: 'rotated' };
    for (const fn of api.subscribers) {
      fn();
    }
  });

  await page.getByRole('link', { name: '页面管理', exact: true }).click();
  await expect(page).toHaveURL(/\/metrics\/manage$/);
  expect(state.tokens.at(-1)).toBe('rotated');
  await page.getByRole('link', { name: /asset-test/ }).click();
  await expect(page.getByTestId('workbench')).toBeVisible();
  await expect(await selectFirstComponentTitle(inspector)).toHaveValue('修改后的标题');
}

async function verifyLeaveGuardAndIdentityInvalidation(
  page: Page,
  state: AssetMockState,
): Promise<void> {
  const inspector = page.getByRole('complementary', { name: '检查器' });
  state.delayWrite = true;
  await inspector.getByLabel('组件标题').fill('未确认的标题');
  await inspector.getByLabel('组件标题').press('Tab');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => state.writes).toBe(2);

  const manage = page.getByRole('link', { name: '页面管理', exact: true });
  await manage.click();
  await expect(page).toHaveURL(/\/metrics\/manage$/);
  const leaving = page.evaluate((): Promise<boolean> => (window as unknown as HostApi).go('/outside'));
  const dialog = page.getByRole('dialog', { name: '离开当前页面' });
  await expect(dialog).toContainText('当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？');
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(await leaving).toBe(false);
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/metrics\/manage$/);
  await page.evaluate((): void => history.pushState({}, '', '/outside'));
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/metrics\/manage$/);
  flushDelayedWrite(state);

  await page.getByRole('link', { name: '创作', exact: true }).click();
  await expect(
    page
      .getByRole('main', { name: '页面画布', exact: true })
      .getByRole('heading', { name: '未确认的标题', exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('workbench-save-status')).toContainText('已保存');
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled();

  await page.evaluate((): Promise<boolean> => (window as unknown as HostApi).go('/outside'));
  await expect(page.locator('[data-testid="platform-app"]')).toHaveCount(0);
  expect(await page.evaluate((): number => (window as unknown as HostApi).subscribers.size)).toBe(
    0,
  );
  expect(await page.locator('#portal').innerText()).toBe('Test portal');

  await page.evaluate((): Promise<boolean> => (window as unknown as HostApi).go('/metrics/manage'));
  await expect(page.getByRole('link', { name: /asset-test/ })).toBeVisible();
  await page.evaluate((): void => {
    const api = window as unknown as HostApi;
    api.config = { ...api.config, operatorId: 'other-user' };
    for (const fn of Array.from(api.subscribers)) {
      fn();
    }
  });
  await expect(page.getByRole('alert')).toContainText('身份或服务目标已变化');
  expect(
    await page.evaluate(
      (): number =>
        (window as unknown as HostApi).events.filter(
          (e): boolean => e.code === 'session-invalidated',
        ).length,
    ),
  ).toBe(1);

  await page.evaluate((): Promise<boolean> => (window as unknown as HostApi).go('/metrics-other'));
  await expect(page.locator('[data-testid="platform-app"]')).toHaveCount(0);
  await page.evaluate(async (): Promise<void> => {
    const api = window as unknown as HostApi;
    await api.go('/metrics/manage');
    await api.go('/outside');
    await api.go('/metrics/manage');
  });
  await expect(page.getByRole('link', { name: /asset-test/ })).toBeVisible();
  expect(await page.locator('[data-testid="platform-app"]').count()).toBe(1);
}

async function verifyCrossPrefixBackAndDurableLogoutRecovery(
  page: Page,
  origin: string,
  state: AssetMockState,
  adapterMode: boolean,
): Promise<void> {
  const inspector = page.getByRole('complementary', { name: '检查器' });
  await page.goto(`${origin}/outside`);
  await page.evaluate(
    (): Promise<boolean> =>
      (window as unknown as HostApi).go('/metrics/?page=asset-test&resource=metadata-1'),
  );
  const titleInput = await selectFirstComponentTitle(inspector);

  state.delayWrite = true;
  await titleInput.fill('跨区域后退保护');
  await titleInput.press('Tab');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => state.writes).toBe(3);
  const crossingUrl = page.url();
  await page.goBack();
  const leaveDialog = page.getByRole('dialog', { name: '离开当前页面' });
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole('button', { name: '取消' }).click();
  await expect(leaveDialog).toHaveCount(0);
  await expect(page).toHaveURL(crossingUrl);
  flushDelayedWrite(state);
  await expect(inspector).toBeVisible();
  await expect(page.getByText('草稿已保存。')).toBeVisible();

  // Keep write #4 in-flight when config drops to null so durable unconfirmed recovery is deterministic.
  state.delayWrite = true;
  await inspector.getByLabel('组件标题').fill('发送后退出');
  await inspector.getByLabel('组件标题').press('Tab');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => state.writes).toBe(4);
  await page.evaluate((): void => {
    const api = window as unknown as HostApi;
    api.config = null;
    for (const fn of Array.from(api.subscribers)) {
      fn();
    }
  });
  await expect(page.getByRole('alert')).toContainText('身份或服务目标已变化');

  await page.goto(`${origin}/metrics/?page=asset-test&resource=metadata-1`);
  await expect(page.getByTestId('workbench')).toBeVisible();
  await expect(
    page.getByText(/原保存结果未确认|保存结果未确认|已停止重发|恢复的原保存需要核实/).first(),
  ).toBeVisible();
  expect(state.writes).toBe(4);
  flushDelayedWrite(state);

  await page.evaluate((): void => {
    const api = window as unknown as HostApi;
    api.config = null;
    for (const fn of Array.from(api.subscribers)) {
      fn();
    }
  });
  await page.evaluate((): Promise<boolean> => (window as unknown as HostApi).go('/outside'));
  await expect(page.locator('[data-testid="platform-app"]')).toHaveCount(0);

  const failureCleanup = await page.evaluate(
    async (): Promise<{ failed: boolean; count: number; roots: number }> => {
      let count = 0;
      const element = document.createElement('div');
      element.style.height = '700px';
      document.body.append(element);
      const q = (
        window as unknown as {
          qiankun: {
            loadMicroApp: (
              app: Record<string, unknown>,
              opts: Record<string, unknown>,
            ) => { mountPromise: Promise<unknown> };
          };
        }
      ).qiankun;
      const bad = q.loadMicroApp(
        {
          name: 'failure-probe',
          entry: '/release/index.html',
          container: element,
          props: {
            routeBase: '/metrics',
            readConfig: (): null => null,
            subscribeConfig: (): (() => number) => {
              count++;
              return (): number => count--;
            },
            onEvent: (): never => {
              throw Error('expected ready failure');
            },
          },
        },
        { sandbox: true },
      );
      let failed = false;
      try {
        await bad.mountPromise;
      } catch {
        failed = true;
      }
      const result = {
        failed,
        count,
        roots: element.querySelectorAll('[data-testid="platform-app"]').length,
      };
      element.remove();
      return result;
    },
  );
  expect(failureCleanup).toEqual({ failed: true, count: 0, roots: 0 });
  if (adapterMode) {
    expect(
      await page.evaluate((): boolean => {
        const c = (window as unknown as HostApi).adapterCounters;
        return c.open === c.closed && c.open > 1;
      }),
    ).toBe(true);
  }
}

async function verifyPreviewWindow(
  browser: Browser,
  origin: string,
  state: AssetMockState,
  errors: string[],
): Promise<void> {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const previewPage = await context.newPage();
  previewPage.on('pageerror', (error): number => errors.push(error.message));
  let previewAssetRequests = 0;
  await previewPage.route('**/fixture-assets/**', async (route): Promise<void> => {
    previewAssetRequests++;
    await route.abort();
  });

  try {
    await previewPage.goto(`${origin}/metrics/create?new=1`);
    await expect(previewPage.getByText('尚无页面文档')).toBeVisible();
    const previewDocument = { ...state.doc, id: 'window-preview' };
    await previewPage.evaluate((previewJson): void => {
      window.dispatchEvent(new CustomEvent('metriccanvas:apply-page', { detail: { previewJson } }));
    }, previewDocument);
    const previewCanvas = previewPage.getByRole('main', { name: '页面画布', exact: true });
    await expect(previewCanvas.getByText('窗口事件已刷新页面', { exact: true })).toBeVisible();

    await previewPage.evaluate((): void => {
      window.dispatchEvent(new CustomEvent('metriccanvas:apply-page', { detail: { pageId: '' } }));
    });
    await expect(
      previewPage.getByText('应用通知无效：需要 previewJson 或非空的 pageId。', { exact: true }),
    ).toBeVisible();
    await expect(previewCanvas.getByText('窗口事件已刷新页面', { exact: true })).toBeVisible();
    expect(previewAssetRequests).toBe(0);
  } finally {
    await context.close();
  }
}

async function verifyDevLabBlocks(
  page: Page,
  origin: string,
  fixtureRequests: string[],
): Promise<void> {
  for (const devPath of [
    '/metrics/language',
    '/metrics/publication',
    '/metrics/dialogue',
    '/metrics/apply-page',
  ]) {
    await page.goto(`${origin}${devPath}`);
    await expect(page.getByRole('alert')).toContainText('页面不存在。');
  }
  expect(fixtureRequests).toEqual([]);
}

test('qiankun host verifies lifecycle, guards, apply-page, token rotation, logout recovery and dev-lab blocking', async ({
  browser,
}): Promise<void> => {
  const setup = await prepareBundleSetup();
  const server = await createHostServer(setup.distDir, setup.adapterMode);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors: string[] = [];
  const fixtureRequests: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));

  const state = createInitialAssetState();
  const identity = createTestIdentity('mf');
  expect(identity.operatorId).toContain('mf-');

  try {
    await installAssetRouteMocks(page, state, fixtureRequests);
    await page.goto(`${server.origin}/metrics/manage`);
    await expect(page.getByRole('link', { name: /asset-test/ })).toBeVisible();
    expect(await page.title()).toBe('Portal title');
    expect(
      await page
        .locator('[data-testid="platform-app"]')
        .evaluate((el): string => getComputedStyle(el).display),
    ).toBe('grid');

    await verifyHistoryApplyPageModalAndTokenRotation(page, state);
    await verifyLeaveGuardAndIdentityInvalidation(page, state);
    await verifyCrossPrefixBackAndDurableLogoutRecovery(
      page,
      server.origin,
      state,
      setup.adapterMode,
    );
    await verifyPreviewWindow(browser, server.origin, state, errors);
    await verifyDevLabBlocks(page, server.origin, fixtureRequests);
    expect(errors).toEqual([]);
  } finally {
    flushDelayedWrite(state);
    await context.close();
    await server.close();
    if (setup.deploymentDir) {
      rmSync(setup.deploymentDir, { recursive: true, force: true });
    }
  }
});
