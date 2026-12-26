import {
  createCandidateCache,
  debugWarn,
  preservedQueryError,
  validFilterCandidates,
} from '@metriccanvas/data-execution/runtime';
import type { DataInspector } from './inspection/model';
import { observeAuxiliary } from './inspection/session';
import type { QueryError } from '@metriccanvas/page/internal';
import type { Subscribable } from './orchestrator';
import type {
  DimensionValueCandidate,
  DimensionValuesGateway,
  DimensionValuesResult,
  FilterCandidate,
  FilterCandidatesRequest,
  FilterCandidatesResult,
  RuntimeDataGateway,
} from './ports';

/**
 * 筛选候选值快照:统一运行时按维度名维护的候选值加载状态,形状只在
 * 这里声明一份(issue #54)。
 *
 * | 状态 | 含义 |
 * |---|---|
 * | idle | 尚未请求 |
 * | loading | 候选值查询执行中 |
 * | ready | 真实去重候选值可用 |
 * | empty | 查询成功且候选为空 |
 * | unavailable | 该维度的候选值能力不可用(不伪装成 empty) |
 * | error | 查询失败,携带 issue #51 的结构化查询错误 |
 */
export type DimensionValuesSnapshot =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; candidates: FilterCandidate[] }
  | { status: 'empty' }
  | { status: 'unavailable' | 'denied' | 'unconfigured' }
  | { status: 'error'; error: QueryError };

/** 筛选候选值快照的唯一真元:维度名 → 快照。 */
export type DimensionValuesSnapshots = ReadonlyMap<string, DimensionValuesSnapshot>;

export interface DimensionValuesStream extends Subscribable<DimensionValuesSnapshots> {
  /**
   * 请求一个维度的候选值。同一会话内按维度幂等:已在加载或已有终态的
   * 维度不重复请求。约束变化时用 `reload` 重新取。
   */
  load: (
    dimension: string,
    constraints?: Readonly<Record<string, readonly string[]>>,
    scope?: { filterId: string; level?: string; context?: string } | string,
  ) => void;
  /** 丢弃该维度当前快照并按新约束重新请求。 */
  reload: (
    dimension: string,
    constraints?: Readonly<Record<string, readonly string[]>>,
    scope?: { filterId: string; level?: string; context?: string } | string,
  ) => void;
  loadFilter: (
    request: FilterCandidatesRequest,
    context: string,
    levels?: readonly string[],
    force?: boolean,
  ) => void;
  /** 上游事实不可用时取消当前代次并清除其候选回执。 */
  unavailable: (
    dimension: string,
    scope: { filterId: string; level?: string; context?: string },
  ) => void;
  /** 结束会话:取消全部在途候选值请求,过期结果不再发布。 */
  dispose: () => void;
}

const IDLE: DimensionValuesSnapshot = { status: 'idle' };

function withCandidateLocale(
  filterRequest?: FilterCandidatesRequest,
  locale?: string,
): FilterCandidatesRequest | undefined {
  if (!filterRequest || !locale || filterRequest.locale) {
    return filterRequest;
  }
  return { ...filterRequest, locale };
}

type CandidateRead = (
  signal: AbortSignal,
) => Promise<
  FilterCandidatesResult | Awaited<ReturnType<DimensionValuesGateway['fetchDimensionValues']>>
>;

function candidateReader(
  gateway: RuntimeDataGateway,
  dimension: string,
  constraints?: Readonly<Record<string, readonly string[]>>,
  locale?: string,
  request?: FilterCandidatesRequest,
): CandidateRead | undefined {
  if (request) {
    const fetchCandidates = gateway.fetchFilterCandidates;
    return (
      fetchCandidates &&
      ((signal): Promise<FilterCandidatesResult> =>
        fetchCandidates.call(gateway, request, { signal }))
    );
  }
  const read = capability(gateway);
  if (!read) {
    return undefined;
  }
  return (signal): Promise<DimensionValuesResult> =>
    read(dimension, {
      signal,
      constraints,
      ...(locale ? { locale } : {}),
    });
}

function isValidDimensionValueCandidate(candidate: DimensionValueCandidate): boolean {
  if (!candidate || typeof candidate.value !== 'string' || typeof candidate.label !== 'string') {
    return false;
  }
  return candidate.parentValue === undefined || typeof candidate.parentValue === 'string';
}

// Ordinary dictionaries allow empty strings and duplicate codes, unlike filter trees.
function validDimensionValues(candidates: readonly DimensionValueCandidate[]): boolean {
  if (!Array.isArray(candidates)) {
    return false;
  }
  const entries: readonly DimensionValueCandidate[] = candidates;
  for (const candidate of entries) {
    if (!isValidDimensionValueCandidate(candidate)) {
      return false;
    }
  }
  return true;
}

const VALID_CANDIDATE_RESULT_KINDS = new Set(['values', 'unavailable', 'denied', 'unconfigured']);

function isValidCandidateResult(
  hasFilterRequest: boolean,
  result?: FilterCandidatesResult | DimensionValuesResult,
): result is FilterCandidatesResult | DimensionValuesResult {
  if (!result || !VALID_CANDIDATE_RESULT_KINDS.has(result.kind)) {
    return false;
  }
  return result.kind !== 'values' || hasFilterRequest || validDimensionValues(result.candidates);
}

interface CandidateLoadIdentity {
  slot: string;
  contextSlot?: string;
  normalized?: Record<string, string[]>;
  key: string;
}

function resolveCandidateSlot(
  dimension: string,
  inputScope?: { filterId: string; level?: string; context?: string } | string,
): string {
  if (typeof inputScope === 'string') {
    return candidateKey(dimension, inputScope);
  }
  if (inputScope) {
    return candidateScopeKey(inputScope.filterId, dimension, inputScope.level);
  }
  return dimension;
}

function candidateLoadIdentity(
  dimension: string,
  constraints?: Readonly<Record<string, readonly string[]>>,
  inputScope?: { filterId: string; level?: string; context?: string } | string,
  request?: FilterCandidatesRequest,
  locale?: string,
): CandidateLoadIdentity {
  const scope = typeof inputScope === 'object' ? inputScope : undefined;
  const slot = resolveCandidateSlot(dimension, inputScope);
  const contextSlot =
    scope?.context === undefined
      ? undefined
      : candidateScopeKey(scope.filterId, dimension, scope.level, scope.context);
  const normalized =
    constraints &&
    Object.fromEntries(
      Object.keys(constraints)
        .sort()
        .map((field): [string, string[]] => [field, [...new Set(constraints[field])].sort()]),
    );
  const key = JSON.stringify([
    slot,
    dimension,
    normalized ?? {},
    scope?.context ?? null,
    request ?? null,
    locale ?? null,
  ]);
  return { slot, contextSlot, normalized, key };
}

function resolveCandidateResultSnapshot(
  result: Awaited<ReturnType<CandidateRead>>,
  hasFilterRequest: boolean,
  levels?: readonly string[],
): DimensionValuesSnapshot {
  if (!isValidCandidateResult(hasFilterRequest, result)) {
    return {
      status: 'error',
      error: { code: 'DQE_ROW_CONTRACT_ERROR', message: '候选回执形状无效' },
    };
  }
  if (result.kind !== 'values') {
    return { status: result.kind };
  }
  if (
    hasFilterRequest &&
    (!Array.isArray(result.candidates) || !validFilterCandidates(result.candidates, levels))
  ) {
    return {
      status: 'error',
      error: { code: 'DQE_QUERY_REJECTED', message: '候选结构不符合声明' },
    };
  }
  const candidates = hasFilterRequest
    ? result.candidates
    : [
        ...new Map(
          result.candidates.map(
            (candidate): [string, DimensionValueCandidate | FilterCandidate] => [
              candidate.value,
              candidate,
            ],
          ),
        ).values(),
      ];
  return candidates.length > 0 ? { status: 'ready', candidates } : { status: 'empty' };
}

function normalizeFilterCandidatesRequest(
  request: FilterCandidatesRequest,
): FilterCandidatesRequest {
  const { booleans } = request.constraints;
  return {
    ...request,
    constraints: {
      ...(booleans
        ? {
            booleans: Object.fromEntries(
              Object.keys(booleans)
                .sort()
                .map((id): [string, boolean] => [id, booleans[id]]),
            ),
          }
        : {}),
      dimensions: Object.fromEntries(
        Object.keys(request.constraints.dimensions)
          .sort()
          .map((id): [string, string[]] => [
            id,
            [...new Set(request.constraints.dimensions[id])].sort(),
          ]),
      ),
      times: Object.fromEntries(
        Object.keys(request.constraints.times)
          .sort()
          .map((id): [string, FilterCandidatesRequest['constraints']['times'][string]] => [
            id,
            request.constraints.times[id],
          ]),
      ),
    },
  };
}

interface CandidateDispatchContext {
  slot: string;
  key: string;
  contextSlot?: string;
  hasFilterRequest: boolean;
  levels?: readonly string[];
  fetch: CandidateRead;
  observe?: ReturnType<typeof candidateObserver>;
}

class DimensionValuesController implements DimensionValuesStream {
  private readonly snapshots = new Map<string, DimensionValuesSnapshot>();
  private readonly subscribers = new Set<(value: DimensionValuesSnapshots) => void>();
  private readonly requests = new Map<string, AbortController>();
  private readonly activeLoads = new Map<string, { key?: string }>();
  private readonly contextKeys = new Map<string, string>();
  private readonly cache = createCandidateCache<DimensionValuesSnapshot>((snapshot): number =>
    snapshot.status === 'ready' ? snapshot.candidates.length : 0,
  );
  private disposed = false;
  private publication = 0;

  constructor(
    private readonly gateway: RuntimeDataGateway,
    private readonly getLocale?: () => string | undefined,
    private readonly getInspector?: () => DataInspector | undefined,
  ) {}

  private publish(slot: string, snapshot: DimensionValuesSnapshot, contextSlot?: string): void {
    const previous = this.contextKeys.get(slot);
    if (previous && previous !== contextSlot) {
      this.snapshots.delete(previous);
      this.contextKeys.delete(slot);
    }
    this.snapshots.set(slot, snapshot);
    if (contextSlot) {
      this.contextKeys.set(slot, contextSlot);
      this.snapshots.set(contextSlot, snapshot);
    }
    const current: DimensionValuesSnapshots = new Map(this.snapshots);
    const revision = ++this.publication;
    for (const subscriber of this.subscribers) {
      // Nested publication already delivered the newer full snapshot.
      if (revision !== this.publication) {
        return;
      }
      notify(subscriber, current);
    }
  }

  private cancel(slot: string): void {
    const controller = this.requests.get(slot);
    this.requests.delete(slot);
    controller?.abort();
  }

  private claimSlot(slot: string, key?: string): boolean {
    // Aborting the previous request may synchronously reload even the same key.
    const claim = { key };
    this.activeLoads.set(slot, claim);
    this.cancel(slot);
    return this.activeLoads.get(slot) === claim;
  }

  private dispatchFetch(ctx: CandidateDispatchContext): void {
    const controller = new AbortController();
    if (ctx.observe) {
      const observe = ctx.observe;
      controller.signal.addEventListener('abort', (): void => observe('cancelled'), { once: true });
    }
    this.requests.set(ctx.slot, controller);
    this.publish(ctx.slot, { status: 'loading' }, ctx.contextSlot);
    if (this.requests.get(ctx.slot) !== controller) {
      return;
    }
    const settle = (snapshot: DimensionValuesSnapshot): void => {
      if (this.requests.get(ctx.slot) !== controller) {
        return;
      }
      this.requests.delete(ctx.slot);
      ctx.observe?.(snapshot);
      this.cache.set(ctx.key, snapshot);
      this.publish(ctx.slot, snapshot, ctx.contextSlot);
    };
    const fail = (cause: unknown): void => {
      const error = preservedQueryError(cause);
      if (error.code === 'DQE_CANCELLED') {
        ctx.observe?.('cancelled');
        if (this.requests.get(ctx.slot) === controller) {
          this.requests.delete(ctx.slot);
          this.activeLoads.delete(ctx.slot);
        }
        return;
      }
      settle({ status: 'error', error });
    };
    let pending: ReturnType<CandidateRead>;
    try {
      pending = ctx.fetch(controller.signal);
    } catch (cause) {
      fail(cause);
      return;
    }
    pending.then(
      (result): void => {
        if (this.requests.get(ctx.slot) !== controller) {
          return;
        }
        settle(resolveCandidateResultSnapshot(result, ctx.hasFilterRequest, ctx.levels));
      },
      (cause: unknown): void => fail(cause),
    );
  }

  private start(
    dimension: string,
    force: boolean,
    constraints?: Readonly<Record<string, readonly string[]>>,
    inputScope?: { filterId: string; level?: string; context?: string } | string,
    filter?: { request: FilterCandidatesRequest; levels?: readonly string[] },
  ): void {
    if (this.disposed) {
      return;
    }
    const filterRequest = filter?.request;
    const locale = filterRequest?.locale ?? this.getLocale?.();
    const effectiveRequest = withCandidateLocale(filterRequest, locale);
    const { slot, contextSlot, normalized, key } = candidateLoadIdentity(
      dimension,
      constraints,
      inputScope,
      effectiveRequest,
      locale,
    );
    if (!force && this.activeLoads.get(slot)?.key === key) {
      return;
    }
    if (force) {
      this.cache.delete(key);
    }
    if (!this.claimSlot(slot, key)) {
      return;
    }
    const observe = candidateObserver(this.getInspector?.(), inputScope);
    const cached = this.cache.get(key);
    if (cached) {
      observe?.(cached, 'cache');
      this.publish(slot, cached, contextSlot);
      return;
    }
    if (
      filterRequest != null &&
      Object.values(filterRequest.constraints.dimensions).some(
        (values): boolean => values.length === 0,
      )
    ) {
      observe?.({ status: 'empty' }, 'intersection');
      this.publish(slot, { status: 'empty' }, contextSlot);
      return;
    }
    const fetch = candidateReader(this.gateway, dimension, normalized, locale, effectiveRequest);
    if (!fetch) {
      observe?.({ status: 'unavailable' }, 'local');
      this.publish(slot, { status: 'unavailable' }, contextSlot);
      return;
    }
    this.dispatchFetch({
      slot,
      key,
      contextSlot,
      hasFilterRequest: Boolean(filterRequest),
      levels: filter?.levels,
      fetch,
      observe,
    });
  }

  subscribe(run: (value: DimensionValuesSnapshots) => void): () => boolean {
    this.subscribers.add(run);
    notify(run, new Map(this.snapshots));
    return (): boolean => this.subscribers.delete(run);
  }

  load(
    dimension: string,
    constraints?: Readonly<Record<string, readonly string[]>>,
    scope?: { filterId: string; level?: string; context?: string } | string,
  ): void {
    this.start(dimension, false, constraints, scope);
  }

  reload(
    dimension: string,
    constraints?: Readonly<Record<string, readonly string[]>>,
    scope?: { filterId: string; level?: string; context?: string } | string,
  ): void {
    this.start(dimension, true, constraints, scope);
  }

  loadFilter(
    request: FilterCandidatesRequest,
    context?: string,
    levels?: readonly string[],
    force = false,
  ): void {
    const normalized = normalizeFilterCandidatesRequest(request);
    this.start(
      request.dimension,
      force,
      normalized.constraints.dimensions,
      { filterId: request.filterId, level: request.level, context },
      { request: normalized, levels },
    );
  }

  unavailable(
    dimension: string,
    scope: { filterId: string; level?: string; context?: string },
  ): void {
    if (this.disposed) {
      return;
    }
    const slot = candidateScopeKey(scope.filterId, dimension, scope.level);
    for (const key of this.cache.keys()) {
      if (JSON.parse(key)[0] === slot) {
        this.cache.delete(key);
      }
    }
    if (!this.claimSlot(slot)) {
      return;
    }
    this.activeLoads.delete(slot);
    this.publish(
      slot,
      { status: 'unavailable' },
      scope.context === undefined
        ? undefined
        : candidateScopeKey(scope.filterId, dimension, scope.level, scope.context),
    );
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const slot of this.requests.keys()) {
      this.cancel(slot);
    }
    this.cache.clear();
    this.activeLoads.clear();
    this.contextKeys.clear();
    this.snapshots.clear();
    this.subscribers.clear();
  }
}

/**
 * 筛选候选值加载器:候选值从端口到显式状态的唯一编排点。
 *
 * - 数据网关未声明候选值能力(未实现 DimensionValuesGateway)时,
 *   维度直接进入 unavailable,不发起请求也不伪装成空结果;
 * - 在途请求经 AbortSignal 可取消,dispose 后过期结果不会覆盖筛选状态;
 * - 失败保留结构化查询错误分类(issue #51),未携带分类兜底 UNKNOWN。
 */
export function createDimensionValuesLoader(
  gateway: RuntimeDataGateway,
  getLocale?: () => string | undefined,
  getInspector?: () => DataInspector | undefined,
): DimensionValuesStream {
  const controller = new DimensionValuesController(gateway, getLocale, getInspector);
  return {
    subscribe: (run): (() => boolean) => controller.subscribe(run),
    load: (dimension, constraints, scope): void => controller.load(dimension, constraints, scope),
    reload: (dimension, constraints, scope): void =>
      controller.reload(dimension, constraints, scope),
    loadFilter: (request, context, levels, force): void =>
      controller.loadFilter(request, context, levels, force),
    unavailable: (dimension, scope): void => controller.unavailable(dimension, scope),
    dispose: (): void => controller.dispose(),
  };
}

/** 便于消费方取快照缺省值:未请求过的维度视为 idle。 */
export function dimensionValuesSnapshot(
  snapshots: DimensionValuesSnapshots,
  dimension: string,
  consumerId?: string,
): DimensionValuesSnapshot {
  return snapshots.get(candidateKey(dimension, consumerId)) ?? IDLE;
}

function capability(
  gateway: RuntimeDataGateway,
): DimensionValuesGateway['fetchDimensionValues'] | undefined {
  return typeof gateway.fetchDimensionValues === 'function'
    ? gateway.fetchDimensionValues.bind(gateway)
    : undefined;
}

function notify(
  run: (value: DimensionValuesSnapshots) => void,
  snapshots: DimensionValuesSnapshots,
): void {
  try {
    run(snapshots);
  } catch (cause) {
    debugWarn('[MetricCanvas][DIMENSION_VALUES] 筛选候选值订阅方回调抛出异常(已隔离)', cause);
  }
}

/** Page filters and table-column candidates have distinct slots, even for the same dimension. */
export function candidateScopeKey(
  filterId: string,
  dimension: string,
  level?: string,
  context?: string,
): string {
  return JSON.stringify([
    'filter',
    filterId,
    dimension,
    level ?? null,
    ...(context === undefined ? [] : [context]),
  ]);
}

export function candidateKey(dimension: string, consumerId?: string): string {
  return consumerId ? `${consumerId}:${dimension}` : dimension;
}

function candidateObserver(reader?: DataInspector, scope?: { filterId: string } | string) {
  const observe = observeAuxiliary('candidate', reader);
  if (!observe) {
    return undefined;
  }
  const startedAt = Date.now();
  const sourceIds = typeof scope === 'object' ? [scope.filterId] : [];
  let settled = false;
  return (
    snapshot: DimensionValuesSnapshot | 'cancelled',
    origin: 'cache' | 'intersection' | 'gateway' | 'local' = 'gateway',
  ): void => {
    if (settled) {
      return;
    }
    settled = true;
    const base = { origin, sourceIds, startedAt, elapsedMs: Date.now() - startedAt };
    if (snapshot === 'cancelled') {
      observe({ ...base, errorCode: 'DQE_CANCELLED' });
      return;
    }
    const emptyCount = snapshot.status === 'empty' ? 0 : undefined;
    observe({
      ...base,
      unavailable: ['unavailable', 'denied', 'unconfigured'].includes(snapshot.status),
      errorCode: snapshot.status === 'error' ? snapshot.error.code : undefined,
      rowCount: snapshot.status === 'ready' ? snapshot.candidates.length : emptyCount,
    });
  };
}
