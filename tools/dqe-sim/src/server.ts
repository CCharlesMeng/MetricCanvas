import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import { executeDqeItem } from './execute';
import { executePartnerHealth } from './partner-health';

export const DQE_EXECUTE_PATH = '/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';
export const AI_SUMMARY_CONVERSATIONS_PATH = '/api/ai/conversations/';
export const DEFAULT_DQE_SIM_PORT = 18228;
export const DEFAULT_DQE_SIM_HOST = '0.0.0.0';

const DEFAULT_AI_SUMMARY_TEXT = [
  '1. **整体NA客户未考察情况**：各代表处均存在无公司考察NA客户，需结合清单逐项关注。',
  '',
  '2. **2026年未考察情况**：2026年无公司考察NA客户数据已纳入本次风险检查。',
  '',
  '3. **TOP100项目客户未考察情况**：TOP100项目客户相关未考察数据已纳入重点跟踪。',
].join('\n');

export interface DqeSimServerOptions {
  logger?: ((message: string) => void) | false;
  createRequestId?: () => string;
  now?: () => number;
  aiSummaryText?: string;
  aiSummaryCharacterIntervalMs?: number;
}

interface RouteResult {
  status: number;
  body?: unknown;
  requestBody?: unknown;
}

function writeStdoutLine(message: string): void {
  process.stdout.write(`${message}\n`);
}

export function createDqeSimServer(
  options: DqeSimServerOptions = {},
): ReturnType<typeof createServer> {
  const logger = options.logger === false ? undefined : (options.logger ?? writeStdoutLine);
  const now = options.now ?? Date.now;
  let requestSequence = 0;
  const createRequestId = options.createRequestId ?? ((): string => `dqe-sim-${++requestSequence}`);

  return createServer((request, response): void => {
    const startedAt = now();
    const requestId = createRequestId();
    const url = new URL(request.url ?? '/', 'http://dqe-sim');
    if (request.method === 'POST' && isAiSummaryChatPath(url.pathname)) {
      void streamAiSummary(request, response, {
        requestId,
        text: options.aiSummaryText,
        characterIntervalMs: options.aiSummaryCharacterIntervalMs ?? 35,
      }).then(
        (result): void => {
          logExchange(requestId, request, result, now() - startedAt, logger);
        },
        (cause: unknown): void => {
          const result: RouteResult = {
            status: 500,
            body: {
              retCode: 'CBC.9999',
              retDesc: `DQE Sim AI Summary 内部错误:${String(cause)}`,
            },
          };
          finishStreamErrorResponse(response, result, requestId, request, cause);
          logExchange(requestId, request, result, now() - startedAt, logger);
        },
      );
      return;
    }
    void route(request).then(
      (result): void => {
        writeResponse(response, result.status, result.body, requestId, request);
        logExchange(requestId, request, result, now() - startedAt, logger);
      },
      (cause: unknown): void => {
        const result: RouteResult = {
          status: 500,
          body: {
            retCode: 'CBC.9999',
            retDesc: `DQE Sim 内部错误:${String(cause)}`,
          },
        };
        writeResponse(response, result.status, result.body, requestId, request);
        logExchange(requestId, request, result, now() - startedAt, logger);
      },
    );
  });
}

async function route(request: IncomingMessage): Promise<RouteResult> {
  const url = new URL(request.url ?? '/', 'http://dqe-sim');
  if (request.method === 'OPTIONS') {
    return { status: 204 };
  }
  if (request.method === 'GET' && url.pathname === '/__health') {
    return {
      status: 200,
      body: { status: 'ok', service: 'dqe-sim' },
    };
  }
  if (request.method !== 'POST' || url.pathname !== DQE_EXECUTE_PATH) {
    return {
      status: 404,
      body: {
        retCode: 'CBC.9404',
        retDesc: `未知端点:${request.method ?? 'UNKNOWN'} ${url.pathname}`,
      },
    };
  }

  const parsed = await readJson(request);
  if (!parsed.ok) {
    return {
      status: 400,
      body: { retCode: 'CBC.9001', retDesc: '请求体不是合法 JSON' },
      requestBody: parsed.raw,
    };
  }
  if (!isRecord(parsed.value) || !isInputArray(parsed.value.dsl_list)) {
    return {
      status: 400,
      body: { retCode: 'CBC.9001', retDesc: '请求体必须包含 dsl_list 数组' },
      requestBody: parsed.value,
    };
  }
  // Temporary visual testing: only the loading demo opts into this delay.
  const loadingDemoDelayMs = Number(process.env.DQE_LOADING_DEMO_DELAY_MS ?? 0);
  if (
    Number.isFinite(loadingDemoDelayMs) &&
    loadingDemoDelayMs > 0 &&
    parsed.value.dsl_list.some(
      (item): boolean => isRecord(item) && item.schema_id === 'MC_LOADING_STRUCTURE_DEMO',
    )
  ) {
    await delay(loadingDemoDelayMs);
  }
  return {
    status: 200,
    body: {
      retCode: 'CBC.0000',
      retDesc: null,
      results: parsed.value.dsl_list.map(
        (item): ReturnType<typeof executeHttpItem> => executeHttpItem(item, url),
      ),
    },
    requestBody: parsed.value,
  };
}

function executeHttpItem(
  item: unknown,
  url: URL,
): ReturnType<typeof executePartnerHealth> | ReturnType<typeof executeDqeItem> {
  if (url.searchParams.get('fixture') === 'partner-health') {
    return executePartnerHealth(item, url.searchParams.get('state') ?? 'ready');
  }
  return executeDqeItem(item);
}

function writeResponse(
  response: ServerResponse,
  status: number,
  body: unknown,
  requestId: string,
  request: IncomingMessage,
): void {
  cors(response, request);
  response.setHeader('x-request-id', requestId);
  if (status === 204) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { 'content-type': 'application/json;charset=utf-8' });
  response.end(JSON.stringify(body));
}

function cors(response: ServerResponse, request: IncomingMessage): void {
  const origin = request.headers.origin;
  response.setHeader('access-control-allow-origin', origin ?? '*');
  if (origin) {
    response.setHeader('access-control-allow-credentials', 'true');
    response.setHeader('vary', 'Origin');
  }
  response.setHeader(
    'access-control-allow-headers',
    'content-type,client,env,x-auth-token,x-operator-id,x-workspace-id',
  );
  response.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  response.setHeader('access-control-expose-headers', 'x-request-id');
}

function isAiSummaryChatPath(pathname: string): boolean {
  if (!pathname.startsWith(AI_SUMMARY_CONVERSATIONS_PATH)) {
    return false;
  }
  const conversationRoute = pathname.slice(AI_SUMMARY_CONVERSATIONS_PATH.length);
  return /^[^/]+\/chat$/u.test(conversationRoute);
}

async function streamAiSummary(
  request: IncomingMessage,
  response: ServerResponse,
  input: {
    requestId: string;
    text?: string;
    characterIntervalMs: number;
  },
): Promise<RouteResult> {
  const parsed = await readJson(request);
  if (!parsed.ok) {
    const result: RouteResult = {
      status: 400,
      body: { retCode: 'CBC.9001', retDesc: '请求体不是合法 JSON' },
      requestBody: parsed.raw,
    };
    writeResponse(response, result.status, result.body, input.requestId, request);
    return result;
  }
  if (!isRecord(parsed.value)) {
    const result: RouteResult = {
      status: 400,
      body: { retCode: 'CBC.9001', retDesc: '请求体必须是 JSON 对象' },
      requestBody: parsed.value,
    };
    writeResponse(response, result.status, result.body, input.requestId, request);
    return result;
  }

  cors(response, request);
  response.setHeader('x-request-id', input.requestId);
  response.writeHead(200, {
    'content-type': 'text/event-stream;charset=utf-8',
    'cache-control': 'no-cache,no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  response.flushHeaders();

  const text = input.text ?? DEFAULT_AI_SUMMARY_TEXT;
  const characters = Array.from(text);
  const characterIntervalMs = Math.max(0, input.characterIntervalMs);
  for (let index = 0; index < characters.length; index += 1) {
    if (response.destroyed) {
      break;
    }
    response.write(
      `data: ${JSON.stringify({ event: 'generate', content: characters[index] })}\n\n`,
    );
    if (index < characters.length - 1) {
      await delay(characterIntervalMs);
    }
  }
  if (!response.destroyed) {
    response.end(`data: ${JSON.stringify({ event: 'finish', content: {} })}\n\n`);
  }
  return {
    status: response.destroyed ? 499 : 200,
    body: { streamedCharacters: characters.length },
    requestBody: parsed.value,
  };
}

function delay(durationMs: number): Promise<void> {
  return new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, durationMs));
}

function finishStreamErrorResponse(
  response: ServerResponse,
  result: RouteResult,
  requestId: string,
  request: IncomingMessage,
  cause: unknown,
): void {
  if (!response.headersSent) {
    writeResponse(response, result.status, result.body, requestId, request);
    return;
  }
  if (!response.writableEnded) {
    response.destroy(cause instanceof Error ? cause : undefined);
  }
}

function logExchange(
  requestId: string,
  request: IncomingMessage,
  result: RouteResult,
  durationMs: number,
  logger?: (message: string) => void,
): void {
  if (!logger) {
    return;
  }
  logger(
    `[DQE Sim][${requestId}] ${request.method ?? 'UNKNOWN'} ${request.url ?? '/'} ${result.status} ${durationMs}ms\n${JSON.stringify(
      {
        request: result.requestBody ?? null,
        response: result.body ?? null,
      },
      null,
      2,
    )}`,
  );
}

async function readJson(
  request: AsyncIterable<unknown>,
): Promise<{ ok: true; value: unknown } | { ok: false; raw: string }> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else if (typeof chunk === 'string') {
      chunks.push(Buffer.from(chunk, 'utf8'));
    } else if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk));
    } else {
      throw new TypeError('Expected an HTTP request body chunk');
    }
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, raw };
  }
}

if (process.argv[1]?.endsWith('server.ts')) {
  const port = Number(process.env.DQE_SIM_PORT ?? DEFAULT_DQE_SIM_PORT);
  const host = process.env.DQE_SIM_HOST ?? DEFAULT_DQE_SIM_HOST;
  createDqeSimServer().listen(port, host, (): void => {
    writeStdoutLine(`DQE Sim 已启动:http://${host}:${port}${DQE_EXECUTE_PATH}(Ctrl+C 停止)`);
  });
}
