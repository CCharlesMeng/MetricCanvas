import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { repoRoot } from '../workbench/workbench-test-harness';
import { type StaticTestServer, startStaticTestServer } from './microfrontend-test-server';

interface SourceMapPayload {
  version: number;
  sources: string[];
  sourcesContent?: string[];
}

interface GeneratedPosition {
  line: number | null;
  column: number | null;
}

interface OriginalPosition {
  source: string | null;
  line: number | null;
  column: number | null;
}

interface SourceMapConsumerInstance {
  generatedPositionFor: (args: {
    source: string;
    line: number;
    column: number;
    bias: number;
  }) => GeneratedPosition;
  originalPositionFor: (args: { line: number; column: number }) => OriginalPosition;
}

interface SourceMapConsumerCtor {
  new (map: SourceMapPayload): SourceMapConsumerInstance;
  LEAST_UPPER_BOUND: number;
}

interface BreakpointTarget {
  source: string;
  line: number;
  generated: { line: number; column: number };
}

interface ParsedScriptInfo {
  scriptId: string;
  url: string;
  sourceMapURL?: string;
}

interface BreakpointHit {
  source: string | null;
  line: number | null;
}

interface DebugReleaseFixture {
  tempDir: string;
  composedDir: string;
  map: SourceMapPayload;
  consumer: SourceMapConsumerInstance;
  targets: BreakpointTarget[];
}

const platformRequire = createRequire(new URL('../../package.json', import.meta.url));
const { SourceMapConsumer } = platformRequire(
  platformRequire.resolve('source-map-js', { paths: [platformRequire.resolve('vite')] }),
) as { SourceMapConsumer: SourceMapConsumerCtor };

const PREFIXES = ['/releases/debug-one/', '/static/nested/debug-two/'] as const;
const MIME_BY_EXT: Record<string, string> = {
  '.map': 'application/json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

const DEBUG_HOST_HTML = `<!doctype html>
<style>html,body{height:100%;margin:0}#container{height:800px}</style>
<div id="container"></div>
<script src="/qiankun.js"></script>
<script>
window.ready = 0;
window.connectionCounts = { open: 0, closed: 0 };
window.run = async (entry, fail = false) => {
  window.micro = qiankun.loadMicroApp({
    name: entry.includes('debug-one') ? 'metriccanvas-debug-one' : 'metriccanvas-debug-two',
    entry,
    container: '#container',
    props: {
      appList: [{ appUrl: '/metrics' }],
      roleList: ['reader'],
      routeBase: fail ? 'invalid' : '/metrics',
      readConfig: () => null,
      configChanges: 'reload',
      onEvent(event) { if (event.code === 'ready') window.ready++; }
    }
  }, { sandbox: true });
  await window.micro.mountPromise;
};
window.stop = async () => { await window.micro.unmount(); };
</script>`;

function resolveBreakpointTargets(
  map: SourceMapPayload,
  consumer: SourceMapConsumerInstance,
): BreakpointTarget[] {
  const specs = [
    {
      suffix: '/src/microfrontend/entry.ts',
      statement: /^[ \t]*const\s+connection\s*=\s*await\s+connectPortal\s*\(/gm,
    },
    {
      suffix: '/PlatformRoot.svelte',
      statement:
        /^[ \t]*untrack\s*\(\s*\(\s*\)\s*:\s*PlatformServices\s*=>\s*setContext\s*\(\s*PLATFORM_CONTEXT\s*,\s*services\s*\)/gm,
    },
  ];
  return specs.map(
    ({
      suffix,
      statement,
    }): { source: string; line: number; generated: { line: number; column: number } } => {
      const index = map.sources.findIndex((source): boolean => source.endsWith(suffix));
      expect(index).toBeGreaterThanOrEqual(0);
      const content = map.sourcesContent?.[index] ?? '';
      // Keep source positions in the original text, including a statement split across lines.
      const matches = Array.from(content.matchAll(statement));
      const offset = matches[0]?.index;
      const line = offset === undefined ? 0 : content.slice(0, offset).split('\n').length;
      expect(line).toBeGreaterThan(0);
      expect(matches).toHaveLength(1);
      const generated = consumer.generatedPositionFor({
        source: map.sources[index],
        line,
        column: 0,
        bias: SourceMapConsumer.LEAST_UPPER_BOUND,
      });
      expect(generated.line).not.toBeNull();
      expect(generated.column).not.toBeNull();
      if (generated.line === null || generated.column === null) {
        throw Error('源映射缺少生成代码位置');
      }
      return {
        source: map.sources[index],
        line,
        generated: { line: generated.line, column: generated.column },
      };
    },
  );
}

function prepareDebugReleaseFixture(): DebugReleaseFixture {
  const releaseDir = resolve(repoRoot, 'apps/platform/dist/microfrontend-debug');
  const manifest = JSON.parse(readFileSync(join(releaseDir, 'release.json'), 'utf8')) as {
    version: string;
    profile: string;
  };
  expect(manifest.profile).toBe('debug');

  const tarball = resolve(
    repoRoot,
    `apps/platform/dist/metriccanvas-platform-${manifest.version}-debug.tar.gz`,
  );
  expect(existsSync(tarball)).toBe(true);

  const tempDir = mkdtempSync(join(tmpdir(), 'platform-debug-browser-'));
  const unpackedDir = join(tempDir, 'downloaded');
  mkdirSync(unpackedDir);
  execFileSync('tar', ['-xzf', tarball, '-C', unpackedDir]);

  const mapPath = join(unpackedDir, 'assets/platform.umd.js.map');
  const mapText = readFileSync(mapPath, 'utf8');
  expect(mapText).not.toContain('/Users/');
  expect(mapText).not.toContain('/home/');

  const map = JSON.parse(mapText) as SourceMapPayload;
  expect(map.version).toBe(3);
  expect(Array.isArray(map.sourcesContent)).toBe(true);
  expect(map.sourcesContent?.length).toBe(map.sources.length);

  const consumer = new SourceMapConsumer(map);
  const targets = resolveBreakpointTargets(map, consumer);

  const adapterFile = join(tempDir, 'adapter.js');
  writeFileSync(
    adapterFile,
    `window.MetricCanvasDeploymentAdapter={contractVersion:'1',connect(input){
  window.connectionCounts.open++;
  if(input.appList[0].appUrl!=='/metrics'||input.roleList[0]!=='reader')throw Error('Missing portal props');
  return {props:input,disconnect(){window.connectionCounts.closed++;}};
}};`,
  );
  const composedDir = join(tempDir, 'composed');
  execFileSync(
    process.execPath,
    [join(unpackedDir, 'pack-deployment.mjs'), unpackedDir, adapterFile, composedDir],
    {
      cwd: tempDir,
    },
  );

  return {
    tempDir,
    composedDir,
    map,
    consumer,
    targets,
  };
}

function readComposedPrefixFile(
  composedDir: string,
  prefix: string,
  pathname: string,
): Buffer | null {
  const relative = pathname.slice(prefix.length);
  const candidate = resolve(composedDir, relative);
  if (candidate !== composedDir && !candidate.startsWith(`${composedDir}${sep}`)) {
    return null;
  }
  if (!existsSync(candidate)) {
    return null;
  }
  return readFileSync(candidate);
}

function readQiankunUmdBuffer(): Buffer {
  const qiankunDist = process.env.QIANKUN_DIST ?? '';
  const path =
    qiankunDist.length > 0 ? qiankunDist : platformRequire.resolve('qiankun/dist/index.umd.js');
  return readFileSync(path);
}

async function createDebugHostServer(
  composedDir: string,
): Promise<{ server: StaticTestServer; requests: string[] }> {
  const qiankun = readQiankunUmdBuffer();
  const requests: string[] = [];
  const server = await startStaticTestServer(composedDir, (req, res): true => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    requests.push(pathname);
    if (pathname === '/qiankun.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' }).end(qiankun);
      return true;
    }
    const prefix = PREFIXES.find((candidate): boolean => pathname.startsWith(candidate));
    if (prefix) {
      const body = readComposedPrefixFile(composedDir, prefix, pathname);
      if (!body) {
        res.writeHead(404).end();
        return true;
      }
      const mime = MIME_BY_EXT[extname(pathname)] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime }).end(body);
      return true;
    }
    if (extname(pathname)) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(DEBUG_HOST_HTML);
    return true;
  });
  return { server, requests };
}

async function inspectPausedBreakpoint(
  cdp: CDPSession,
  event: {
    hitBreakpoints?: string[];
    callFrames: Array<{
      callFrameId: string;
      location: { lineNumber: number; columnNumber?: number };
    }>;
  },
  consumer: SourceMapConsumerInstance,
  breakpoints: Map<string, BreakpointTarget>,
  hits: BreakpointHit[],
): Promise<void> {
  const hitId = event.hitBreakpoints?.[0];
  const target = hitId ? breakpoints.get(hitId) : undefined;
  if (!target) {
    return;
  }

  const frame = event.callFrames[0];
  const original = consumer.originalPositionFor({
    line: frame.location.lineNumber + 1,
    column: frame.location.columnNumber ?? 0,
  });
  expect(original.source).toBe(target.source);
  expect(original.line).toBe(target.line);

  if (target.source.endsWith('/entry.ts')) {
    const evaluated = await cdp.send('Debugger.evaluateOnCallFrame', {
      callFrameId: frame.callFrameId,
      expression: 'JSON.stringify({appList:props.appList,roleList:props.roleList})',
      returnByValue: true,
    });
    expect(JSON.parse(String(evaluated.result.value ?? '{}'))).toEqual({
      appList: [{ appUrl: '/metrics' }],
      roleList: ['reader'],
    });
  }
  hits.push({ source: original.source, line: original.line });
}

interface MountProbe {
  page: Page;
  cdp: CDPSession;
  origin: string;
  prefix: string;
  expectedSources: string[];
  parsed: ParsedScriptInfo[];
  hits: BreakpointHit[];
  getProbeError: () => unknown;
}

async function verifyPrefixMountAndMap({
  page,
  cdp,
  origin,
  prefix,
  expectedSources,
  parsed,
  hits,
  getProbeError,
}: MountProbe): Promise<void> {
  const before = hits.length;
  await page.evaluate(
    (entry): Promise<void> =>
      (window as unknown as { run: (entry: string) => Promise<void> }).run(entry),
    `${prefix}index.html`,
  );
  const err = getProbeError();
  if (err) {
    throw err;
  }

  await expect(page.getByTestId('platform-app')).toBeVisible();
  expect(hits.length).toBeGreaterThanOrEqual(before + 2);

  const script = parsed.at(-1);
  expect(script?.url).toBe(`${origin}${prefix}assets/platform.umd.js`);
  expect(script?.sourceMapURL).toBe('platform.umd.js.map');

  if (!script?.sourceMapURL) {
    throw Error('脚本缺少源映射地址');
  }
  const mapUrl = new URL(script.sourceMapURL, script.url).href;
  const mapResponse = await page.request.get(mapUrl);
  expect(mapResponse.status()).toBe(200);
  const fetchedMap = (await mapResponse.json()) as { sources: string[] };
  expect(fetchedMap.sources).toEqual(expectedSources);

  const sourceResult = await cdp.send('Debugger.getScriptSource', { scriptId: script.scriptId });
  expect(sourceResult.scriptSource).toContain('with(this)');
  // The qiankun loader prefixes its wrapper on line 1 while compiled app mappings stay line-aligned.
  expect(sourceResult.scriptSource.split('\n').length).toBeGreaterThan(1000);

  await page.evaluate((): Promise<void> =>
    (window as unknown as { stop: () => Promise<void> }).stop(),
  );
  await expect(page.getByTestId('platform-app')).toHaveCount(0);
}

test('debug release tarball verifies qiankun proxy CDP breakpoints, dual prefixes and error stack source mapping', async ({
  page,
}): Promise<void> => {
  const fixture = prepareDebugReleaseFixture();
  const { server, requests } = await createDebugHostServer(fixture.composedDir);
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));

  const cdp = await page.context().newCDPSession(page);
  const parsed: ParsedScriptInfo[] = [];
  const hits: BreakpointHit[] = [];
  const breakpoints = new Map<string, BreakpointTarget>();
  let probeError: unknown = null;

  cdp.on('Debugger.scriptParsed', (event): void => {
    if (event.url.endsWith('/assets/platform.umd.js')) {
      parsed.push({ scriptId: event.scriptId, url: event.url, sourceMapURL: event.sourceMapURL });
    }
  });
  cdp.on('Debugger.paused', async (event): Promise<void> => {
    try {
      await inspectPausedBreakpoint(cdp, event, fixture.consumer, breakpoints, hits);
    } catch (error) {
      probeError = error;
    } finally {
      await cdp.send('Debugger.resume').catch((): void => {});
    }
  });

  try {
    await cdp.send('Debugger.enable');
    await page.goto(`${server.origin}/metrics/manage`);

    for (const target of fixture.targets) {
      const result = await cdp.send('Debugger.setBreakpointByUrl', {
        urlRegex: 'platform\\.umd\\.js$',
        lineNumber: target.generated.line - 1,
        columnNumber: target.generated.column,
      });
      breakpoints.set(result.breakpointId, target);
    }

    for (const prefix of PREFIXES) {
      await verifyPrefixMountAndMap({
        page,
        cdp,
        origin: server.origin,
        prefix,
        expectedSources: fixture.map.sources,
        parsed,
        hits,
        getProbeError: (): unknown => probeError,
      });
    }

    const counters = await page.evaluate(
      (): { ready: number; connectionCounts: { open: number; closed: number } } => ({
        ready: (window as unknown as { ready: number }).ready,
        connectionCounts: (
          window as unknown as { connectionCounts: { open: number; closed: number } }
        ).connectionCounts,
      }),
    );
    expect(counters).toEqual({ ready: 2, connectionCounts: { open: 2, closed: 2 } });

    const stack = await page.evaluate(async (entryPath): Promise<string> => {
      try {
        await (
          window as unknown as { run: (targetEntry: string, fail?: boolean) => Promise<void> }
        ).run(entryPath, true);
        throw Error('Expected invalid routeBase to fail');
      } catch (error) {
        return error instanceof Error ? (error.stack ?? '') : String(error);
      }
    }, `${PREFIXES[1]}index.html`);

    const generatedFrame = stack.match(/platform\.umd\.js:(?<line>\d+):(?<column>\d+)/);
    expect(generatedFrame).not.toBeNull();
    if (!generatedFrame) {
      throw Error('错误堆栈缺少生成脚本位置');
    }
    const stackSource = fixture.consumer.originalPositionFor({
      line: Number(generatedFrame.groups?.line),
      column: Number(generatedFrame.groups?.column) - 1,
    });
    expect(stackSource.source).toMatch(/\/integration\/routes\.ts$/);
    expect(stackSource.line ?? 0).toBeGreaterThan(0);

    expect(errors).toEqual([]);
    for (const prefix of PREFIXES) {
      expect(requests).toContain(`${prefix}assets/platform.css`);
    }
    expect(
      (await page.request.get(`${server.origin}${PREFIXES[0]}assets/missing.js`)).status(),
    ).toBe(404);
  } finally {
    await cdp.detach().catch((): void => {});
    await server.close();
    rmSync(fixture.tempDir, { recursive: true, force: true });
  }
});
