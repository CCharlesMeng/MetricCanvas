import { type EffectiveQuery, isObjectDqeItem, type JsonObject } from '@metriccanvas/page/internal';
import { dqeTimeoutMs } from '../../dqe-timeout';
import type {
  ColumnCandidateProgress,
  ColumnCandidatesPage,
  ColumnCandidatesQuery,
  DataGateway,
  DataGatewayResult,
  DimensionValuesResult,
  QueryDiagnosticContext,
} from '../../ports';
import { reportQueryHttpError } from '../../query/query-http-error';
import { requestInterruptionCode } from '../../query/query-error';
import type { DqeDevDetail } from './dev-detail';
import {
  type DiagnosticCallMeta,
  type DqeDiagnostics,
  diagnosticErrorCode,
  recordDqeDiagnostic,
} from './diagnostics';
import { dimensionValuesDqeItem, encodedDqeItem, type SearchEncoder } from '../encode';
import { cancelledError, classifiedFetchError, DqeGatewayError, httpStatusError } from '../errors';
import {
  type FullQueryCandidatesConfig,
  fullQueryColumnCandidates,
} from '../full-query-candidates';
import { objectColumnCandidates } from '../object-column-candidates';
import type { ObjectSortEncoder } from '../object-query';
import {
  decodeEncodedColumnCandidates,
  envelopeResults,
  unpackBatchResult,
  unpackDimensionValuesResult,
} from '../response';
import {
  captureFailure,
  markIntersection,
  observationOf,
  recordRequest,
  recordResponse,
} from '../../query/inspection';
import { EmptyTableQuery } from '../table-filters';

export const DEFAULT_DQE_ENDPOINT = '/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';

export interface DqeGatewayConfig {
  /** Shared fixed query for page finalization defaults; executed by the engine once per page instance. */
  finalizationSource?: import('../../finalization/finalization').FinalizationSourceDefinition;
  /** Identity of the transport when it supplies authenticated request context outside headers. */
  finalizationCacheIdentity?: readonly string[];
  /** Explicit fallback for services without original-result DISTINCT; retains all query outputs. */
  columnCandidates?: FullQueryCandidatesConfig;
  /** Deployment-verified multi-field object ordering; single-field uses native order_by_field. */
  encodeObjectSort?: ObjectSortEncoder;
  /** Trusted original-result DISTINCT encoding; takes precedence over the explicit fullQuery fallback. */
  encodeColumnCandidates?: (request: ColumnCandidatesQuery) => {
    query: EffectiveQuery;
    valueField: string;
    labelField?: string;
  };
  /** Override contains encoding for a deployment, including multi-field OR search. */
  encodeSearch?: SearchEncoder;
  endpoint?: string;
  headers?: Record<string, string>;
  /** Opt-in HTTP header mapping for locale forwarding (disabled by default to preserve CORS preflight). */
  localeHeader?: string | ((locale: string) => Record<string, string>);
  fetchImpl?: typeof fetch;
  /** 单次 HTTP 请求超时，默认且最少 180000ms；更短配置忽略，更长合法配置保留。 */
  timeoutMs?: number;
  /** Optional HTTP concurrency limit; omitted means no application cap. Each request contains one query. */
  maxConcurrentBatches?: number;
  credentials?: RequestCredentials;
  diagnostics?: DqeDiagnostics;
  /** 开发期明细通道:显式注入才存在,生产渲染通道不得注入。 */
  devDetail?: DqeDevDetail;
}

export interface PendingQuery extends DiagnosticCallMeta {
  signal?: AbortSignal;
  query: EffectiveQuery;
  item: JsonObject;
  /** 已结算(成功、失败或取消):结算恰好一次,诊断也恰好一条。 */
  settled: boolean;
  /** 结算后移除取消信号监听,不泄漏监听器。 */
  releaseSignal?: () => void;
  /** 进入批次后由批次回填:取消时据此落 batchId 并检查批次是否可中止。 */
  batch?: { batchId: string; abortIfAllSettled: () => void };
  resolve: (result: DataGatewayResult) => void;
  reject: (error: unknown) => void;
}

export interface DqeTransportContext {
  config: DqeGatewayConfig;
  endpoint: string;
  headers: Record<string, string>;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  maxConcurrentBatches: number;
  credentials: RequestCredentials;
  diagnostics?: DqeDiagnostics;
  devDetail?: DqeDevDetail;
  sequence: number;
  batchSequence: number;
  scheduled: boolean;
  pending: PendingQuery[];
  activeBatches: number;
  batchWaiters: Array<() => void>;
}

export function createDqeTransportContext(config: DqeGatewayConfig): DqeTransportContext {
  return {
    config,
    endpoint: config.endpoint ?? DEFAULT_DQE_ENDPOINT,
    headers: config.headers ?? {},
    fetchImpl: config.fetchImpl ?? ((input, init): Promise<Response> => fetch(input, init)),
    timeoutMs: dqeTimeoutMs(config.timeoutMs),
    maxConcurrentBatches: config.maxConcurrentBatches ?? Infinity,
    credentials: config.credentials ?? 'same-origin',
    diagnostics: config.diagnostics,
    devDetail: config.devDetail,
    sequence: 0,
    batchSequence: 0,
    scheduled: false,
    pending: [],
    activeBatches: 0,
    batchWaiters: [],
  };
}

export function dqeFinalizationIdentity(
  endpoint: string,
  headers: Record<string, string>,
): readonly string[] | undefined {
  const normalized = new Headers(headers);
  const identity = ['x-operator-id', 'x-workspace-id', 'x-auth-token'].map(
    (name): string | undefined => normalized.get(name)?.trim(),
  );
  if (!identity.every((value): value is string => !!value)) {
    return undefined;
  }
  return [endpoint, ...identity, normalized.get('cftk') ?? ''];
}

function acquireBatch(ctx: DqeTransportContext): Promise<void> {
  if (ctx.activeBatches < ctx.maxConcurrentBatches) {
    ctx.activeBatches += 1;
    return Promise.resolve();
  }
  return new Promise((resolve): number => ctx.batchWaiters.push(resolve));
}

function releaseBatch(ctx: DqeTransportContext): void {
  const next = ctx.batchWaiters.shift();
  if (next) {
    next();
  } else {
    ctx.activeBatches -= 1;
  }
}

/** 结算幂等闸:已取消的查询不再接收迟到的成功结果或错误,诊断恰好一条。 */
function settleCall(call: PendingQuery): boolean {
  if (call.settled) {
    return false;
  }
  call.settled = true;
  call.releaseSignal?.();
  return true;
}

function settleSuccess(
  ctx: DqeTransportContext,
  call: PendingQuery,
  result: DataGatewayResult,
  batchId: string,
  requestId?: string,
): void {
  if (!settleCall(call)) {
    return;
  }
  recordDqeDiagnostic(
    call,
    {
      status: 'success',
      batchId,
      ...(requestId !== undefined ? { requestId } : {}),
      rowCount: result.rows.length,
      ...(result.totalCount !== undefined ? { totalCount: result.totalCount } : {}),
      ...(result.warnings !== undefined ? { warnings: result.warnings } : {}),
    },
    ctx.diagnostics,
  );
  call.resolve(result);
}

function signalInterruption(signal?: AbortSignal): 'DQE_CANCELLED' | 'DQE_TIMEOUT' | undefined {
  if (!signal?.aborted) {
    return undefined;
  }
  return requestInterruptionCode(signal.reason) ?? 'DQE_CANCELLED';
}

function batchAbortInterruption(
  timedOut: boolean,
  controller: AbortController,
  calls: readonly PendingQuery[],
): 'DQE_CANCELLED' | 'DQE_TIMEOUT' | undefined {
  if (timedOut) {
    return undefined;
  }
  const controllerInterruption = signalInterruption(controller.signal);
  if (controllerInterruption) {
    return controllerInterruption;
  }
  if (!calls.every((call): boolean | undefined => call.signal?.aborted)) {
    return undefined;
  }
  return calls.some((call): boolean => signalInterruption(call.signal) === 'DQE_TIMEOUT')
    ? 'DQE_TIMEOUT'
    : 'DQE_CANCELLED';
}

function settleFailure(
  ctx: DqeTransportContext,
  call: PendingQuery,
  cause: unknown,
  batchId?: string,
  requestId?: string,
): void {
  if (!settleCall(call)) {
    return;
  }
  if (
    cause instanceof DqeGatewayError &&
    cause.code !== 'DQE_CANCELLED' &&
    cause.detail !== undefined
  ) {
    console.error(`[MetricCanvas][${cause.code}] ${cause.message}`, {
      ...call.context,
      executionId: call.executionId,
      batchId,
      requestId,
      detail: cause.detail,
    });
  }
  recordDqeDiagnostic(
    call,
    {
      status: 'error',
      ...(batchId !== undefined ? { batchId } : {}),
      ...(requestId !== undefined ? { requestId } : {}),
      errorCode: diagnosticErrorCode(cause),
    },
    ctx.diagnostics,
  );
  call.reject(cause);
}

function resolveLocaleHeaders(config: DqeGatewayConfig, locale?: string): Record<string, string> {
  if (!locale || !config.localeHeader) {
    return {};
  }
  return typeof config.localeHeader === 'string'
    ? { [config.localeHeader]: locale }
    : config.localeHeader(locale);
}

function postDqeItems(
  ctx: DqeTransportContext,
  items: readonly JsonObject[],
  signal: AbortSignal,
  locale?: string,
  dispatched?: (body: string) => void,
): Promise<Response> {
  const doFetch = ctx.fetchImpl;
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'content-type': 'application/json;charset=utf-8',
      ...ctx.headers,
      ...resolveLocaleHeaders(ctx.config, locale),
    },
    credentials: ctx.credentials,
    body: JSON.stringify({ dsl_list: items }),
    signal,
  };
  dispatched?.(init.body as string);
  return doFetch(ctx.endpoint, init);
}

function canCaptureFailure(cause: unknown, call: PendingQuery): boolean {
  if (call.settled || !(cause instanceof DqeGatewayError)) {
    return false;
  }
  const code = observationOf(call.context)?.upstreamCode;
  if (cause.code === 'DQE_QUERY_REJECTED') {
    return code === 'NO_MATCH' || code === 'FILTER_NO_MATCH';
  }
  return cause.code === 'DQE_FIELD_MAPPING_ERROR' && code === 'SUCCESS';
}

function settleBatchResults(
  ctx: DqeTransportContext,
  calls: readonly PendingQuery[],
  results: readonly unknown[],
  wire: { request: string; response: unknown },
  batchId: string,
  requestId?: string,
): void {
  results.forEach((rawResult, index): void => {
    const call = calls[index];
    try {
      recordResponse(rawResult, call.query, index, call.context);
      settleSuccess(
        ctx,
        call,
        unpackBatchResult(rawResult, call.query, observationOf(call.context)),
        batchId,
        requestId,
      );
    } catch (cause) {
      if (calls.length === 1 && canCaptureFailure(cause, call)) {
        const observation = observationOf(call.context);
        if (observation) {
          captureFailure(observation, wire.request, wire.response);
        }
      }
      settleFailure(ctx, call, cause, batchId, requestId);
    }
  });
}

async function executeBatch(ctx: DqeTransportContext, queued: PendingQuery[]): Promise<void> {
  await acquireBatch(ctx);
  // 等待批次并发额度期间可能已有查询被取消:只把未结算的查询发往上游。
  const calls = queued.filter((call): boolean => !call.settled);
  if (calls.length === 0) {
    releaseBatch(ctx);
    return;
  }
  const batchId = `dqe-batch-${++ctx.batchSequence}`;
  let requestId: string | undefined;
  let timedOut = false;
  const controller = new AbortController();
  // Each transport now owns one logical query; cancellation aborts its HTTP request.
  // Keep settlement idempotent so a late transport response cannot publish success.
  const abortIfAllSettled = (): void => {
    if (calls.every((call): boolean => call.settled)) {
      controller.abort();
    }
  };
  for (const call of calls) {
    const observation = observationOf(call.context);
    if (observation) {
      observation.origin = 'dqe';
      observation.stage = 'transport';
      observation.batchId = batchId;
    }
    call.batch = { batchId, abortIfAllSettled };
  }
  const timer = setTimeout((): void => {
    timedOut = true;
    controller.abort();
  }, ctx.timeoutMs);
  try {
    let request = '';
    const fact = observationOf(calls[0]?.context);
    const response = await postDqeItems(
      ctx,
      calls.map((call): JsonObject => call.item),
      controller.signal,
      calls[0]?.context?.locale,
      (body): void => {
        request = body;
        if (fact) {
          fact.dispatch = 'attempted';
        }
      },
    );
    if (fact) {
      fact.dispatch = 'responded';
      fact.httpStatus = response.status;
    }
    requestId = response.headers.get('x-request-id') ?? undefined;
    if (!response.ok) {
      for (const call of calls) {
        reportQueryHttpError(response.status, call.signal);
      }
      throw httpStatusError(response.status);
    }
    for (const call of calls) {
      const observation = observationOf(call.context);
      if (observation) {
        observation.stage = 'response';
      }
    }
    const envelope: unknown = await response.json();
    const results = envelopeResults(envelope, calls.length);
    settleBatchResults(ctx, calls, results, { request, response: envelope }, batchId, requestId);
  } catch (cause) {
    const error = classifiedFetchError(
      cause,
      timedOut,
      ctx.timeoutMs,
      batchAbortInterruption(timedOut, controller, calls),
    );
    for (const call of calls) {
      settleFailure(ctx, call, error, batchId, requestId);
    }
  } finally {
    clearTimeout(timer);
    releaseBatch(ctx);
  }
}

function flushPending(ctx: DqeTransportContext): void {
  ctx.scheduled = false;
  // 进入批次前已被取消的查询不再发往上游(它们已按 DQE_CANCELLED 结算)。
  const calls = ctx.pending.filter((call): boolean => !call.settled);
  ctx.pending = [];
  // Independent queries must not wait for the slowest item in one HTTP envelope.
  // The existing semaphore still bounds transport concurrency, including candidates.
  for (const call of calls) {
    void executeBatch(ctx, [call]);
  }
}

function failEarly(
  ctx: DqeTransportContext,
  execution: DiagnosticCallMeta,
  cause: unknown,
): Promise<never> {
  recordDqeDiagnostic(
    execution,
    {
      status: 'error',
      errorCode: diagnosticErrorCode(cause),
    },
    ctx.diagnostics,
  );
  return Promise.reject(cause);
}

function attachAbortSignal(
  ctx: DqeTransportContext,
  call: PendingQuery,
  signal?: AbortSignal,
): void {
  if (!signal) {
    return;
  }
  const onAbort = (): void => {
    const batch = call.batch;
    settleFailure(ctx, call, cancelledError(), batch?.batchId);
    batch?.abortIfAllSettled();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  call.releaseSignal = (): void => signal.removeEventListener('abort', onAbort);
}

export function enqueueFetchData(
  ctx: DqeTransportContext,
  query: EffectiveQuery,
  diagnosticContext?: QueryDiagnosticContext,
  signal?: AbortSignal,
): Promise<DataGatewayResult> {
  const execution: DiagnosticCallMeta = {
    executionId: `dqe-exec-${++ctx.sequence}`,
    startedAt: new Date().toISOString(),
    startedMs: Date.now(),
    ...(diagnosticContext ? { context: diagnosticContext } : {}),
  };
  const observation = observationOf(diagnosticContext);
  if (observation) {
    observation.origin = 'local';
    observation.stage = 'encode';
    observation.dispatch = 'not_sent';
    observation.executionId = execution.executionId;
  }
  if (signal?.aborted ?? false) {
    return failEarly(ctx, execution, cancelledError());
  }
  if (query.language !== 'dqe') {
    return failEarly(
      ctx,
      execution,
      new DqeGatewayError('DQE_CONFIG_ERROR', 'DQE 数据网关收到非 DQE 生效查询'),
    );
  }
  if (query.body.dsl_list.length !== 1) {
    return failEarly(
      ctx,
      execution,
      new DqeGatewayError(
        'DQE_CONFIG_ERROR',
        `一个命名页面数据源必须包含一个 DQE 查询项,收到 ${query.body.dsl_list.length} 个`,
      ),
    );
  }
  let item: JsonObject;
  try {
    item = encodedDqeItem(query, ctx.config.encodeSearch, ctx.config.encodeObjectSort);
  } catch (cause) {
    if (observation && cause instanceof DqeGatewayError) {
      const path = (cause.detail as { path?: unknown } | undefined)?.path;
      if (
        path === 'filter.time.start' ||
        path === 'filter.time.end' ||
        path === 'filter.time.period'
      ) {
        observation.path = path;
      }
    }
    if (cause instanceof EmptyTableQuery) {
      markIntersection(diagnosticContext);
      recordDqeDiagnostic(
        execution,
        {
          status: 'success',
          rowCount: 0,
          totalCount: 0,
        },
        ctx.diagnostics,
      );
      return Promise.resolve({ rows: [], totalCount: 0 });
    }
    return failEarly(ctx, execution, cause);
  }
  if (observation) {
    recordRequest(observation, query, item);
  }
  ctx.devDetail?.record(execution.executionId, item);
  return new Promise<DataGatewayResult>((resolve, reject): void => {
    const call: PendingQuery = {
      signal,
      ...execution,
      query,
      item,
      settled: false,
      resolve,
      reject,
    };
    attachAbortSignal(ctx, call, signal);
    ctx.pending.push(call);
    if (!ctx.scheduled) {
      ctx.scheduled = true;
      queueMicrotask((): void => flushPending(ctx));
    }
  });
}

/**
 * 维度候选值查询:单项 DQE 执行,独立于生效查询批次——它有自己的
 * 取消信号,不能与批内其他查询共享一个 AbortController;并发额度仍
 * 与批量执行共享。候选值查询不是生效查询,不落查询诊断记录(issue #47
 * 的诊断形状按生效查询声明)。
 */
export async function fetchDimensionValuesOnce(
  ctx: DqeTransportContext,
  dimension: string,
  signal?: AbortSignal,
  constraints?: Readonly<Record<string, readonly string[]>>,
  locale?: string,
): Promise<DimensionValuesResult> {
  if (signal?.aborted ?? false) {
    throw new DqeGatewayError('DQE_CANCELLED', '候选值请求已被取消');
  }
  await acquireBatch(ctx);
  if (signal?.aborted ?? false) {
    releaseBatch(ctx);
    throw cancelledError();
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout((): void => {
    timedOut = true;
    controller.abort();
  }, ctx.timeoutMs);
  const abortByCaller = (): void => controller.abort();
  if (signal?.aborted ?? false) {
    controller.abort();
  } else {
    signal?.addEventListener('abort', abortByCaller, { once: true });
  }
  try {
    const response = await postDqeItems(
      ctx,
      [dimensionValuesDqeItem(dimension, constraints)],
      controller.signal,
      locale,
    );
    if (!response.ok) {
      reportQueryHttpError(response.status, signal);
      throw httpStatusError(response.status);
    }
    const [result] = envelopeResults(await response.json(), 1);
    return unpackDimensionValuesResult(result, dimension);
  } catch (cause) {
    const aborted = timedOut
      ? undefined
      : (signalInterruption(signal) ?? signalInterruption(controller.signal));
    throw classifiedFetchError(cause, timedOut, ctx.timeoutMs, aborted);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortByCaller);
    releaseBatch(ctx);
  }
}

export async function fetchColumnCandidatesWithGateway(
  config: DqeGatewayConfig,
  fetchData: DataGateway['fetchData'],
  request: ColumnCandidatesQuery,
  {
    context,
    signal,
    onProgress,
  }: {
    context?: QueryDiagnosticContext;
    signal?: AbortSignal;
    onProgress?: ColumnCandidateProgress;
  } = {},
): Promise<ColumnCandidatesPage> {
  if (signal?.aborted ?? false) {
    throw new DqeGatewayError('DQE_CANCELLED', '候选值请求已被取消');
  }
  if (!config.encodeColumnCandidates) {
    if (isObjectDqeItem(request.query.body.dsl_list[0])) {
      const projected = await objectColumnCandidates(
        request,
        fetchData,
        context,
        signal,
        config.columnCandidates?.maxRows,
      );
      if (projected.kind !== 'unavailable') {
        return projected;
      }
    }
    const candidatesConfig = config.columnCandidates;
    if (!candidatesConfig) {
      return { kind: 'unavailable' };
    }
    return fullQueryColumnCandidates(request, fetchData, candidatesConfig, {
      context,
      signal,
      onProgress,
    });
  }
  const encoded = config.encodeColumnCandidates(structuredClone(request));
  let result: DataGatewayResult;
  try {
    result = await fetchData(encoded.query, context, signal);
  } catch (cause) {
    if (cause instanceof DqeGatewayError && cause.code === 'DQE_QUERY_REJECTED') {
      return { kind: 'unavailable' };
    }
    throw cause;
  }
  return decodeEncodedColumnCandidates(result, encoded, request.offset, request.limit);
}
