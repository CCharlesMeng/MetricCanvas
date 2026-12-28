import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { repoRoot } from '../workbench/workbench-test-harness';
import {
  type StaticTestServer,
  composeTestDeployment,
  startStaticTestServer,
} from './microfrontend-test-server';

type PanguMode = 'injected' | 'legacy' | 'custom' | 'empty' | 'undefined' | 'throw';

const MODES: readonly PanguMode[] = ['injected', 'legacy', 'custom', 'empty', 'undefined', 'throw'];
const require = createRequire(import.meta.url);

const SYNTHETIC_SDK = `window.receipts.loaded++;
window.pangu={instance(){return {
  renderChat(selector){window.receipts.mounted++;document.querySelector(selector).textContent='合成盘古对话';},
  destroy(){window.receipts.destroyed++;}
};}};`;

const HOST_HTML = `<!doctype html><meta charset="utf-8"><title>Pangu deployment fixture</title>
<style>html,body,#container{height:100%;margin:0}</style><div id="container"></div>
<script src="/qiankun.js"></script><script>
window.receipts={read:0,loaded:0,mounted:0,destroyed:0,disconnected:0};
const mode=new URL(location.href).searchParams.get('mode');
window.__METRICCANVAS_PANGU__={resourceUrl:mode==='legacy'?'/sdk.js':'/wrong-sdk.js',version:'legacy'};
const deployment=mode==='empty'?null:mode==='undefined'?undefined:{resourceUrl:'/sdk.js',version:'injected'};
const platformProps={routeBase:'/metrics',readConfig:()=>null,configChanges:'reload'};
qiankun.registerMicroApps([{name:'metriccanvas',entry:'/release/index.html',container:'#container',
 activeRule:location=>location.pathname.startsWith('/metrics/'),
 props:{mode,deployment,receipts:window.receipts,platformProps}}]);
window.leave=()=>history.pushState({},'','/outside');
qiankun.start({prefetch:false,sandbox:true});</script>`;

const MIME_BY_EXT: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

function resolveBundleDir(): string {
  const configuredProfile = process.env.MICROFRONTEND_PROFILE ?? '';
  const profile = configuredProfile.length > 0 ? configuredProfile : 'production';
  if (!['production', 'debug'].includes(profile)) {
    throw Error(`Invalid MICROFRONTEND_PROFILE: ${profile}`);
  }
  return resolve(
    repoRoot,
    `apps/platform/dist/microfrontend${profile === 'debug' ? '-debug' : ''}`,
  );
}

function readReleaseFile(outputDir: string, pathname: string): Buffer | null {
  const candidate = resolve(outputDir, pathname.slice('/release/'.length));
  if (candidate !== outputDir && !candidate.startsWith(`${outputDir}${sep}`)) {
    return null;
  }
  return readFileSync(candidate);
}

async function createPanguTestServer(outputDir: string): Promise<StaticTestServer> {
  const qiankunDist = process.env.QIANKUN_DIST ?? '';
  const qiankunPath =
    qiankunDist.length > 0 ? qiankunDist : require.resolve('qiankun/dist/index.umd.js');
  const qiankun = readFileSync(qiankunPath);
  return startStaticTestServer(outputDir, (req, res): true => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/qiankun.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(qiankun);
      return true;
    }
    if (pathname === '/sdk.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(SYNTHETIC_SDK);
      return true;
    }
    if (pathname.startsWith('/release/')) {
      try {
        const body = readReleaseFile(outputDir, pathname);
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
    if (extname(pathname)) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(HOST_HTML);
    return true;
  });
}

async function assertModeBehavior(
  page: Page,
  origin: string,
  mode: PanguMode,
  resources: string[],
): Promise<void> {
  if (mode === 'empty' || mode === 'undefined' || mode === 'throw') {
    const message = mode === 'throw' ? '盘古部署配置读取失败' : '未配置盘古静态资源地址和版本号';
    await expect(page.getByTestId('chat-unavailable')).toContainText(message);
    await expect(page.getByTestId('chat-unavailable')).not.toContainText(
      'private-reader-diagnostic',
    );
    expect(resources).toEqual([]);
    return;
  }
  const label = mode === 'custom' ? '部署自有对话' : '合成盘古对话';
  await expect(page.getByText(label, { exact: true })).toBeVisible();
  const version = mode === 'legacy' ? 'legacy' : 'injected';
  const expectedResources = mode === 'custom' ? [] : [`${origin}/sdk.js?v=${version}`];
  expect(resources).toEqual(expectedResources);
}

async function verifyScenario(browser: Browser, origin: string, mode: PanguMode): Promise<void> {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors: string[] = [];
  const resources: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  page.on('request', (request): void => {
    if (request.url().includes('sdk.js')) {
      resources.push(request.url());
    }
  });

  try {
    await page.goto(`${origin}/metrics/create?mode=${mode}`);
    await page.getByRole('button', { name: '新建页面', exact: true }).click();
    await expect(page.getByTestId('workbench')).toBeVisible();
    await assertModeBehavior(page, origin, mode, resources);

    await page.evaluate((): void => (window as unknown as { leave: () => void }).leave());
    await expect(page.getByTestId('workbench')).toHaveCount(0);
    await expect
      .poll((): Promise<number> =>
        page.evaluate(
          (): number =>
            (window as unknown as { receipts: { disconnected: number } }).receipts.disconnected,
        ),
      )
      .toBe(1);

    const receipts = await page.evaluate(
      (): Record<string, number> =>
        (window as unknown as { receipts: Record<string, number> }).receipts,
    );
    const mounted = mode === 'injected' || mode === 'legacy' || mode === 'custom' ? 1 : 0;
    expect(receipts).toEqual({
      read: mode === 'legacy' || mode === 'custom' ? 0 : 1,
      loaded: mode === 'legacy' || mode === 'injected' ? 1 : 0,
      mounted,
      destroyed: mounted,
      disconnected: 1,
    });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

test('composed microfrontend verifies all 6 pangu deployment adapter modes under qiankun', async ({
  browser,
}): Promise<void> => {
  const platformDir = resolveBundleDir();
  const tempDir = mkdtempSync(resolve(tmpdir(), 'pangu-deployment-browser-'));
  const outputDir = resolve(tempDir, 'composed');
  const adapter = fileURLToPath(new URL('./fixtures/pangu-deployment-adapter.js', import.meta.url));
  await composeTestDeployment({ platform: platformDir, adapter, output: outputDir });

  const server = await createPanguTestServer(outputDir);
  try {
    for (const mode of MODES) {
      await verifyScenario(browser, server.origin, mode);
    }
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
