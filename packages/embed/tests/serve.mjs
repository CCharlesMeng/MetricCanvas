import {iocKeyOfficeCandidates} from '../../../tools/dqe-sim/fixtures/ioc-name-filters.mjs';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import {iocRegionCandidates} from '../../../tools/dqe-sim/fixtures/ioc-region-candidates.mjs';
import {iocTimeCandidates} from './fixtures/ioc-time-candidates.mjs';
import {iocBusinessCandidates} from './fixtures/ioc-header-business-candidates.mjs';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { DQE_EXECUTE_PATH, executeFixtureItem } from './dqe-fixture-endpoint.mjs';

const root = resolve(import.meta.dirname, '..');
const pagesRoot = resolve(root, '../../pages');
const compatPagesRoot = resolve(root, '../page/fixtures/compat');
const embedFixturesRoot = resolve(root, 'tests/fixtures');
const contractValidRoot = resolve(root, '../page/fixtures/contract-valid');
const pages = pageFilesById(pagesRoot);
const compatPages = pageFilesById(compatPagesRoot);
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],['.mjs','text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml']
]);

function contentFile(pathname) {
  const servingCompat = pathname.startsWith('/compat/');
  const servingPages = pathname.startsWith('/pages/');
  const publicRoot = servingCompat ? compatPagesRoot : servingPages ? pagesRoot : root;
  const publicPath = servingCompat ? pathname.slice('/compat'.length) : servingPages ? pathname.slice('/pages'.length) : pathname;
  const pageId = (servingCompat || servingPages) && /^\/[^/]+\.json$/.test(publicPath) ? publicPath.slice(1, -5) : undefined;
  const pageMap = servingCompat ? compatPages : pages;
  const file = pageId ? pageMap.get(pageId) ?? resolve(publicRoot, `.${publicPath}`) : resolve(publicRoot, `.${publicPath}`);
  return { publicRoot, file };
}

async function findFixtureFile(pathname) {
  if (!pathname.startsWith('/fixtures/') || !pathname.endsWith('.json')) return null;
  const name = pathname.slice('/fixtures/'.length);
  if (name.includes('/') || name.includes('..')) return null;
  const embedCandidate = resolve(embedFixturesRoot, name);
  const validCandidate = resolve(contractValidRoot, name);
  return await stat(embedCandidate).then(s => s.isFile() ? embedCandidate : null, () => null)
    ?? await stat(validCandidate).then(s => s.isFile() ? validCandidate : null, () => null);
}

async function serveStaticFile(pathname, response) {
  const { publicRoot, file } = contentFile(pathname);
  if (file !== publicRoot && !file.startsWith(`${publicRoot}${sep}`)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  const info = await stat(file);
  if (!info.isFile()) throw new Error('Not a file');
  response.writeHead(200, {
    'content-type': contentTypes.get(extname(file)) ?? 'application/octet-stream'
  });
  createReadStream(file).pipe(response);
}

async function handleRequest(request, response) {
  const pathname = decodeURIComponent(
    new URL(request.url ?? '/', 'http://127.0.0.1').pathname
  );
  if (pathname === '/__fixtures/key-office-filter.js') {
    response.writeHead(200, { 'content-type': 'text/javascript' });
    createReadStream(resolve(root, 'tests/fixtures/key-office-filter.mjs')).pipe(response);
    return;
  }
  if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
  const fixtureTarget = await findFixtureFile(pathname);
  if (fixtureTarget) {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    createReadStream(fixtureTarget).pipe(response);
    return;
  }
  if (pathname === '/__fixtures/filter-candidates' && request.method === 'POST') { await respondCandidates(request, response); return; }
  if (pathname === DQE_EXECUTE_PATH) { await respondDqe(request, response); return; }
  if (/^\/(?:pages|compat)\/[^/.]+$/.test(pathname)) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    createReadStream(resolve(root, 'examples/navigation.html')).pipe(response);
    return;
  }
  await serveStaticFile(pathname, response);
}

createServer(async (request, response) => {
  try {
    await handleRequest(request, response);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(Number(process.env.MC_EMBED_EXAMPLE_PORT ?? 4175), '127.0.0.1', () => {
  const origin = `http://127.0.0.1:${process.env.MC_EMBED_EXAMPLE_PORT ?? 4175}`;
  console.log(`嵌入示例内容服务已启动：${origin}（Ctrl+C 停止）`);
  console.log(`  DQE 端点：${origin}${DQE_EXECUTE_PATH}`);
  for (const id of pageIds()) console.log(`  页面：${origin}/pages/${id}`);
});

/** 启动时列出可直接打开的页面，省得对着一个没有回显的进程猜它起没起。 */
function pageIds() {
  try {
    return [...pages.keys()].sort();
  } catch {
    return [];
  }
}

async function respondCandidates(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  json(response, 200, iocKeyOfficeCandidates(value) ?? iocTimeCandidates(value) ?? iocRegionCandidates(value,{names:request.headers['x-ioc-region-values']==='names',includeGeo:request.headers['x-ioc-region-geo']!=='no'}) ?? iocBusinessCandidates(value));
}

async function respondDqe(request, response) {
  if (request.method !== 'POST') {
    response.writeHead(405).end('Method not allowed');
    return;
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    json(response, 400, { retCode: 'CBC.9001', retDesc: '请求体不是合法 JSON' });
    return;
  }
  if (!Array.isArray(body?.dsl_list)) {
    json(response, 400, { retCode: 'CBC.9001', retDesc: '请求体必须包含 dsl_list 数组' });
    return;
  }
  json(response, 200, {
    retCode: 'CBC.0000',
    retDesc: null,
    results: body.dsl_list.map(executeFixtureItem)
  });
}

function json(response, status, payload) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}
