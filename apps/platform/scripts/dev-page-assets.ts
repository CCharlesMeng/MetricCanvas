import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate, type PageDocument } from '@metriccanvas/page';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const collection = '/rest/cdi/cdinl2databuilderservice/v1/user-page-metadata';
const editLookupPath = '/rest/cdi/cdinl2databuilderservice/v1/query-page-metadata-for-edit';
const seeds = [
  'layout-cards-tabs-and-i18n',
  'ioc-project-overview',
  'tokens-report',
  'flow-analysis-report',
  'report-filters-and-queries',
];
interface RecordValue {
  page_metadata_id: string;
  page_id: string;
  layout?: 'report' | 'dashboard';
  page_url?: string | null;
  revision_id: string;
  revision_number: number;
  is_draft: boolean;
  description: string;
  created_at: string;
  updated_at: string;
  page_metadata_definition: PageDocument;
}
interface Store {
  format: 1;
  records: RecordValue[];
}
const file = resolve(root, '.scratch/platform-page-assets/store.json');
let store: Store;
try {
  store = JSON.parse(await readFile(file, 'utf8'));
  if (store.format !== 1 || !Array.isArray(store.records)) {
    throw Error('Unsupported local page asset store');
  }
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    throw error;
  }
  const now = new Date().toISOString();
  const records: RecordValue[] = [];
  const pages = pageFilesById(resolve(root, 'pages'));
  for (const [index, name] of seeds.entries()) {
    const pageFile = pages.get(name);
    if (!pageFile) {
      throw Error(`Missing seed page: ${name}`);
    }
    const document: PageDocument = JSON.parse(await readFile(pageFile, 'utf8'));
    if (validate(document).length) {
      throw Error(`Invalid seed page: ${name}`);
    }
    records.push({
      page_metadata_id: `local-${name}`,
      page_id: String(document.id),
      layout: document.layout === 'dashboard' ? 'dashboard' : 'report',
      revision_id: randomUUID(),
      revision_number: 1,
      is_draft: index !== 2 && index !== 3,
      description: document.meta?.description ?? name,
      created_at: now,
      updated_at: now,
      page_metadata_definition: document,
    });
  }
  store = { format: 1, records };
  await persist(store);
}
async function persist(value: Store): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}
async function body(request: AsyncIterable<Buffer>): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 8 * 1024 * 1024) {
      throw Error('Request too large');
    }
    chunks.push(chunk);
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Error('Invalid JSON body');
  }
  return value as Record<string, unknown>;
}
interface RecordSummary extends Omit<RecordValue, 'page_metadata_definition'> {
  supported_fields: string;
}

function summary(record: RecordValue): RecordSummary {
  const { page_metadata_definition: _, ...value } = record;
  const metrics = new Set<string>();
  const dimensions = new Set<string>();
  for (const source of Object.values(record.page_metadata_definition.dataSources)) {
    for (const [id, field] of Object.entries(source.fields ?? {})) {
      const name: string = typeof field.label === 'string' ? field.label : id;
      if (field.role === 'measure') {
        metrics.add(name);
        continue;
      }
      if (field.role === 'dimension') {
        dimensions.add(name);
      }
    }
  }
  return {
    ...value,
    supported_fields: JSON.stringify({ metrics: [...metrics], dimensions: [...dimensions] }),
  };
}
interface AssetReply {
  send: (status: number, value: unknown) => void;
  fail: (status: number, code: string, message: string) => void;
  noContent: () => void;
}

function createReply(response: ServerResponse): AssetReply {
  const send = (status: number, value: unknown): void => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
  };
  return {
    send,
    fail: (status, code, message): void => send(status, { retCode: code, code, message }),
    noContent(): void {
      response.writeHead(204);
      response.end();
    },
  };
}

function listPages(url: URL, reply: AssetReply): void {
  const filter = url.searchParams.get('isDraft');
  const layout = url.searchParams.get('layout');
  const records = store.records.filter((record): boolean => {
    const draftOk = filter === null || record.is_draft === (filter === 'true');
    const layoutOk =
      layout === null ||
      (record.layout ?? record.page_metadata_definition.layout ?? 'report') === layout;
    return draftOk && layoutOk;
  });
  const page = Math.max(1, Number(url.searchParams.get('pageNo')) || 1);
  const size = Math.max(1, Math.min(1000, Number(url.searchParams.get('pageSize')) || 20));
  reply.send(200, {
    retCode: 'CBC.0000',
    total: records.length,
    page_metadata_list: records
      .slice((page - 1) * size, page * size)
      .map((record): RecordValue | RecordSummary =>
        url.searchParams.get('needDefinition') === 'true' ? record : summary(record),
      ),
  });
}

function isValidPageUrl(value: unknown): value is string | null | undefined {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.length <= 512)
  );
}

function buildSavedRecord(
  document: PageDocument,
  layout: 'report' | 'dashboard',
  isDraft: boolean,
  pageUrl?: string | null,
  existing?: RecordValue,
): RecordValue {
  const now = new Date().toISOString();
  return {
    page_metadata_id: existing ? existing.page_metadata_id : `local-${randomUUID()}`,
    page_id: String(document.id),
    layout,
    ...(pageUrl === undefined ? {} : { page_url: pageUrl }),
    revision_id: randomUUID(),
    revision_number: existing ? existing.revision_number + 1 : 1,
    is_draft: isDraft,
    description: document.meta?.description ?? '',
    created_at: existing ? existing.created_at : now,
    updated_at: now,
    page_metadata_definition: document,
  };
}

function resolveSavedLayout(
  inputLayout: unknown,
  rawDocument?: PageDocument,
): 'report' | 'dashboard' {
  if (inputLayout === 'dashboard' || inputLayout === 'report') {
    return inputLayout;
  }
  return rawDocument?.layout === 'dashboard' ? 'dashboard' : 'report';
}

async function savePage(
  request: IncomingMessage,
  reply: AssetReply,
  existing?: { record: RecordValue; index: number },
): Promise<void> {
  const input = await body(request);
  const rawDocument = input.page_metadata_definition as PageDocument | undefined;
  const resolvedLayout = resolveSavedLayout(input.layout, rawDocument);
  const document = rawDocument
    ? ({ ...rawDocument, layout: rawDocument.layout ?? resolvedLayout } as PageDocument)
    : undefined;
  if (!document || validate(document).length || typeof input.is_draft !== 'boolean') {
    return reply.fail(400, 'INVALID_INPUT', '页面文档或状态无效。');
  }
  if (document.id !== (existing ? existing.record.page_id : input.page_id)) {
    return reply.fail(400, 'INVALID_INPUT', '页面标识不匹配。');
  }
  if (!existing && store.records.some((value): boolean => value.page_id === input.page_id)) {
    return reply.fail(409, 'REVISION_CONFLICT', '本地页面已存在。');
  }
  if (existing && input.base_revision_id !== existing.record.revision_id) {
    return reply.fail(409, 'REVISION_CONFLICT', '页面已更新，请重新打开。');
  }
  if (!isValidPageUrl(input.page_url)) {
    return reply.fail(400, 'INVALID_INPUT', '页面 URL 无效或超过 512 个字符。');
  }
  const pageUrl = input.page_url !== undefined ? input.page_url : existing?.record.page_url;
  const saved = buildSavedRecord(document, resolvedLayout, input.is_draft, pageUrl, existing?.record);
  const next = structuredClone(store);
  if (!existing) {
    next.records.push(saved);
  } else {
    next.records[existing.index] = saved;
  }
  await persist(next);
  store = next;
  return reply.send(200, { retCode: 'CBC.0000', ...saved });
}

function isHistoryReadRequest(parts: readonly string[], method?: string): boolean {
  return parts.length === 2 && parts[1] === 'history' && method === 'GET';
}

async function handleRecord(
  request: IncomingMessage,
  parts: string[],
  reply: AssetReply,
): Promise<void> {
  const index = store.records.findIndex(
    (entry): boolean => entry.page_metadata_id === decodeURIComponent(parts[0] ?? ''),
  );
  const record = store.records[index];
  if (parts.length && !record) {
    return reply.fail(404, 'PAGE_NOT_FOUND', '本地页面不存在。');
  }
  if (record && isHistoryReadRequest(parts, request.method)) {
    return reply.send(200, { retCode: 'CBC.0000', history_list: [] });
  }
  if (record && parts.length === 1) {
    switch (request.method) {
      case 'GET':
        return reply.send(200, { retCode: 'CBC.0000', ...record });
      case 'PUT':
        return savePage(request, reply, { record, index });
      case 'DELETE': {
        const next = structuredClone(store);
        next.records.splice(index, 1);
        await persist(next);
        store = next;
        return reply.noContent();
      }
      default:
        break;
    }
  }
  return reply.fail(
    404,
    'UNSUPPORTED',
    '本地预置服务只支持目录、当前页面和明确保存/删除；未实现历史恢复。',
  );
}

function handleRequest(request: IncomingMessage, reply: AssetReply): void | Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1:8080');
  if (url.pathname === '/__health') {
    return reply.send(200, {
      status: 'ok',
      service: 'local-page-assets',
      pages: store.records.length,
    });
  }
  if (url.pathname === editLookupPath && request.method === 'GET') {
    const id = url.searchParams.get('page_metadata_id') ?? '';
    return handleRecord(request, id ? [encodeURIComponent(id)] : [], reply);
  }
  if (url.pathname === collection) {
    if (request.method === 'GET') {
      return listPages(url, reply);
    }
    if (request.method === 'POST') {
      return savePage(request, reply);
    }
  }
  const parts = url.pathname.startsWith(`${collection}/`)
    ? url.pathname.slice(collection.length + 1).split('/')
    : [];
  return handleRecord(request, parts, reply);
}

let writes: Promise<void> = Promise.resolve();
const server = createServer((request, response): void => {
  const origin = request.headers.origin;
  if (origin && !/^https?:\/\/(?:127\.0\.0\.1|localhost):(?:5174|5175|4174)$/.test(origin)) {
    response.writeHead(403);
    response.end();
    return;
  }
  if (origin) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  response.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Auth-Token, X-Operator-Id, cftk',
  );
  if (request.headers['access-control-request-private-network'] === 'true') {
    response.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return;
  }
  const reply = createReply(response);
  // Serialize mutations with reads so a stale base cannot race a successful write.
  writes = writes
    .then((): void | Promise<void> => handleRequest(request, reply))
    .catch((error: unknown): void => {
      reply.fail(500, 'LOCAL_STORE_ERROR', error instanceof Error ? error.message : String(error));
    });
});
server.listen(8080, '127.0.0.1', (): void => {
  process.stdout.write(
    `本机页面资产已就绪：${store.records.length} 个页面，http://127.0.0.1:8080${collection}\n`,
  );
  process.stdout.write(`修改保存在 ${file}；pages 原文件不改写。仅开发数据，不是 Java 服务验收。\n`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, (): typeof server => server.close());
}
