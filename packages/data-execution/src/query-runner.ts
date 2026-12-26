import {
  canonicalizeJson,
  type DataSnapshot,
  type EffectiveQuery,
} from '@metriccanvas/page/internal';
import type {
  DataGateway,
  QueryDiagnosticContext,
  ColumnCandidate,
  ColumnCandidateProgress,
  ColumnCandidatesQuery,
  ColumnCandidatesPage,
} from './ports';
import { shareObservation } from './query/inspection';
import { executeQuery } from './query/effective-query';
import { candidateKey, validateCandidatePage } from './candidates/column-candidates';

type Result = DataSnapshot | ColumnCandidatesPage;
interface Consumer {
  resolve: (value: Result) => void;
  reject: (cause: unknown) => void;
  onProgress?: ColumnCandidateProgress;
  detach: () => void;
}
interface Request {
  key: string;
  query: EffectiveQuery;
  candidates?: ColumnCandidatesQuery;
  diagnostics: QueryDiagnosticContext;
  controller: AbortController;
  consumers: Set<Consumer>;
  background: boolean;
  progress?: readonly ColumnCandidate[];
}
const cancelled = (): DataSnapshot => ({
  status: 'error',
  error: { code: 'DQE_CANCELLED', message: '查询已取消' },
});

function notifyProgress(consumer: Consumer, candidates?: readonly ColumnCandidate[]): void {
  if (!candidates) {
    return;
  }
  try {
    consumer.onProgress?.(candidates);
  } catch {
    /* A consumer must not interrupt another consumer's read. */
  }
}

function publishProgress(request: Request, candidates: readonly ColumnCandidate[]): void {
  if (request.controller.signal.aborted) {
    return;
  }
  const values = candidates.map((candidate): ColumnCandidate => ({ ...candidate }));
  validateCandidatePage(
    { kind: 'values', candidates: values, totalCount: values.length },
    0,
    values.length,
  );
  const previous = request.progress ?? [];
  if (
    values.length < previous.length ||
    previous.some(
      (item, index): boolean =>
        candidateKey(item.value) !== candidateKey(values[index].value) ||
        item.label !== values[index].label,
    )
  ) {
    throw Object.assign(new Error('候选读取进度与已返回值不一致'), {
      code: 'DQE_ROW_CONTRACT_ERROR',
    });
  }
  request.progress = values;
  for (const consumer of request.consumers) {
    notifyProgress(consumer, values);
  }
}

function validateFinalProgress(
  page: ColumnCandidatesPage,
  progress?: readonly ColumnCandidate[],
): void {
  if (!progress) {
    return;
  }
  const values = new Map(
    progress.map((item): [string, string] => [candidateKey(item.value), item.label]),
  );
  if (
    page.kind !== 'values' ||
    page.totalCount !== values.size ||
    page.candidates.some((item): boolean => values.get(candidateKey(item.value)) !== item.label)
  ) {
    throw Object.assign(new Error('候选读取进度与完整结果不一致'), {
      code: 'DQE_ROW_CONTRACT_ERROR',
    });
  }
}

function normalizeFilterValues(
  values: EffectiveQuery['filterValues'],
): EffectiveQuery['filterValues'] {
  return values.map((value): EffectiveQuery['filterValues'][number] =>
    value.target === 'dimension'
      ? {
          ...value,
          values: [
            ...new Map(
              value.values.map((item): [string, string | number] => [
                JSON.stringify([typeof item, item]),
                item,
              ]),
            ).entries(),
          ]
            .sort(([a], [b]): number => {
              if (a < b) {
                return -1;
              }
              return a > b ? 1 : 0;
            })
            .map(([, item]): string | number => item),
        }
      : value,
  );
}

function runnerCacheKey(
  scope: string,
  query: EffectiveQuery,
  diagnostics: QueryDiagnosticContext,
  candidates?: ColumnCandidatesQuery,
): string {
  const normalized = {
    ...query,
    filterValues: normalizeFilterValues(query.filterValues),
    ...(query.bindingValues ? { bindingValues: normalizeFilterValues(query.bindingValues) } : {}),
    ...(query.tableFilters ? { tableFilters: normalizeFilterValues(query.tableFilters) } : {}),
  };
  return `${scope}:${canonicalizeJson({
    query: normalized,
    ...(diagnostics.locale ? { locale: diagnostics.locale } : {}),
    ...(candidates ? { candidates: { ...candidates, query: normalized } } : {}),
  })}`;
}

function isCacheableResult(result: Result): boolean {
  return 'kind' in result || result.status === 'ready' || result.status === 'empty';
}

function remember(cache: Map<string, Result>, key: string, result: Result): void {
  cache.delete(key);
  cache.set(key, result);
  while (cache.size > 256) {
    const oldest = cache.keys().next();
    if (oldest.done === true) {
      break;
    }
    cache.delete(oldest.value);
  }
}

export interface QueryRunner {
  run: (
    query: EffectiveQuery,
    diagnostics: QueryDiagnosticContext,
    scope: string,
    signal?: AbortSignal,
    background?: boolean,
  ) => Promise<DataSnapshot>;
  runCandidates: (
    request: ColumnCandidatesQuery,
    diagnostics: QueryDiagnosticContext,
    scope: string,
    signal?: AbortSignal,
    options?: { background?: boolean; onProgress?: ColumnCandidateProgress },
  ) => Promise<ColumnCandidatesPage>;
  forgetScope: (scope: string) => void;
  dispose: () => void;
}

interface RequestSlots {
  pending: Map<string, Request>;
  running: Set<Request>;
  queue: Request[];
}

// A cancelled gateway may settle after a same-key retry. Only the current owner can free a running slot.
function release({ pending, running, queue }: RequestSlots, request: Request): boolean {
  if (pending.get(request.key) !== request) {
    return false;
  }
  pending.delete(request.key);
  if (running.delete(request)) {
    return true;
  }
  const index = queue.indexOf(request);
  if (index >= 0) {
    queue.splice(index, 1);
  }
  return false;
}

function prioritizeForeground(
  slots: RequestSlots,
  except: Request,
  includeInteractiveCandidates: boolean,
): void {
  // Abort listeners can submit new work during this pass. Only preempt earlier requests.
  const active = [...slots.running];
  for (const request of active) {
    if (request === except) {
      continue;
    }
    if (!request.background && !(includeInteractiveCandidates && request.candidates)) {
      continue;
    }
    release(slots, request);
    request.controller.abort();
    for (const consumer of Array.from(request.consumers)) {
      consumer.detach();
      consumer.resolve(cancelled());
    }
  }
}

interface RunnerState {
  gateway: DataGateway;
  maxConcurrent: number;
  slots: RequestSlots;
  cache: Map<string, Result>;
  disposed: boolean;
}

interface RunRequestOptions {
  signal?: AbortSignal;
  candidates?: ColumnCandidatesQuery;
  background: boolean;
  onProgress?: ColumnCandidateProgress;
}

async function executeRequest(gateway: DataGateway, request: Request): Promise<Result> {
  if (request.query.matchNone === true) {
    return request.candidates
      ? { kind: 'values', candidates: [], totalCount: 0 }
      : { status: 'empty', totalCount: 0 };
  }
  if (!request.candidates) {
    return executeQuery(request.query, gateway, request.diagnostics, request.controller.signal);
  }
  const { candidates, diagnostics, controller } = request;
  const progressive =
    candidates.offset === 0 &&
    [...request.consumers].some(
      (consumer): ColumnCandidateProgress | undefined => consumer.onProgress,
    );
  const onProgress = progressive
    ? (values: readonly ColumnCandidate[]): void => publishProgress(request, values)
    : undefined;
  const page = (await gateway.fetchColumnCandidates?.(
    candidates,
    diagnostics,
    controller.signal,
    onProgress,
  )) ?? { kind: 'unavailable' as const };
  const validated = validateCandidatePage(page, candidates.offset, candidates.limit);
  validateFinalProgress(validated, request.progress);
  return validated;
}

function pumpRunner(state: RunnerState): void {
  const { slots, cache, gateway, maxConcurrent } = state;
  const { running, queue } = slots;
  while (!state.disposed && running.size < maxConcurrent && queue.length > 0) {
    const foreground = queue.findIndex((queued): boolean => !queued.background);
    // Preloads run serially, only after interactive data/candidate reads have settled.
    if (foreground < 0 && running.size > 0) {
      break;
    }
    const request = queue.splice(Math.max(0, foreground), 1)[0];
    if (!request.consumers.size || request.controller.signal.aborted) {
      continue;
    }
    running.add(request);
    void executeRequest(gateway, request)
      .then(
        (result): void => {
          if (!request.controller.signal.aborted && isCacheableResult(result)) {
            remember(cache, request.key, result);
          }
          for (const consumer of Array.from(request.consumers)) {
            consumer.detach();
            consumer.resolve(result);
          }
        },
        (cause: unknown): void => {
          for (const consumer of Array.from(request.consumers)) {
            consumer.detach();
            consumer.reject(cause);
          }
        },
      )
      .finally((): void => {
        if (release(slots, request)) {
          pumpRunner(state);
        }
      });
  }
}

function enqueueRequest(
  state: RunnerState,
  query: EffectiveQuery,
  diagnostics: QueryDiagnosticContext,
  scope: string,
  { signal, candidates, background, onProgress }: RunRequestOptions,
): Promise<Result> {
  if (state.disposed || signal?.aborted === true) {
    return Promise.resolve(cancelled());
  }
  const key = runnerCacheKey(scope, query, diagnostics, candidates);
  const hit = state.cache.get(key);
  if (hit) {
    state.cache.delete(key);
    state.cache.set(key, hit);
    shareObservation(diagnostics, true);
    return Promise.resolve(hit);
  }
  const shared = state.slots.pending.get(key);
  let request = shared;
  if (!request) {
    request = {
      key,
      query,
      ...(candidates ? { candidates: structuredClone(candidates) } : {}),
      background,
      diagnostics: { ...diagnostics },
      controller: new AbortController(),
      consumers: new Set(),
    };
    state.slots.pending.set(key, request);
    state.slots.queue.push(request);
  }
  request.diagnostics.dataSourceIds = [
    ...new Set([
      ...(request.diagnostics.dataSourceIds ?? []),
      ...(diagnostics.dataSourceIds ?? []),
    ]),
  ];
  const current = request;
  return new Promise((resolve, reject): void => {
    const consumer: Consumer = {
      resolve(value): void {
        shareObservation(diagnostics, false, shared?.diagnostics);
        resolve(value);
      },
      reject,
      onProgress,
      detach(): void {
        signal?.removeEventListener('abort', abort);
        current.consumers.delete(consumer);
      },
    };
    const abort = (): void => {
      consumer.detach();
      resolve(cancelled());
      if (!current.consumers.size) {
        const freed = release(state.slots, current);
        current.controller.abort();
        // Finish dispatching a shared abort signal before starting another queued request.
        if (freed && state.slots.queue.length > 0) {
          queueMicrotask((): void => pumpRunner(state));
        }
      }
    };
    current.consumers.add(consumer);
    signal?.addEventListener('abort', abort, { once: true });
    // A preempted gateway can synchronously start another read from its abort listener.
    if (!background) {
      current.background = false;
      prioritizeForeground(state.slots, current, candidates === undefined);
    }
    if (current.consumers.has(consumer)) {
      notifyProgress(consumer, current.progress);
    }
    pumpRunner(state);
  });
}

/** Ready foreground reads dispatch immediately by default; explicit limits and idle preloads remain supported. */
export function createQueryRunner({
  gateway,
  maxConcurrent = Infinity,
}: {
  gateway: DataGateway;
  maxConcurrent?: number;
}): QueryRunner {
  const state: RunnerState = {
    gateway,
    maxConcurrent,
    slots: { pending: new Map(), running: new Set(), queue: [] },
    cache: new Map<string, Result>(),
    disposed: false,
  };
  return {
    async run(query, diagnostics, scope, signal, background = false): Promise<DataSnapshot> {
      const result = await enqueueRequest(state, query, diagnostics, scope, { signal, background });
      if ('status' in result) {
        return result;
      }
      throw new Error('查询结果类型不匹配');
    },
    async runCandidates(
      request,
      diagnostics,
      scope,
      signal,
      { background = false, onProgress } = {},
    ): Promise<ColumnCandidatesPage> {
      const result = await enqueueRequest(state, request.query, diagnostics, scope, {
        signal,
        candidates: request,
        background,
        onProgress,
      });
      if ('kind' in result) {
        return result;
      }
      throw Object.assign(new Error('候选读取已取消'), { code: 'DQE_CANCELLED' });
    },
    forgetScope(scope: string): void {
      for (const key of state.cache.keys()) {
        if (key.startsWith(`${scope}:`)) {
          state.cache.delete(key);
        }
      }
    },
    dispose(): void {
      state.disposed = true;
      for (const request of state.slots.pending.values()) {
        request.controller.abort();
        for (const consumer of Array.from(request.consumers)) {
          consumer.detach();
          consumer.resolve(cancelled());
        }
      }
      state.slots.queue.length = 0;
      state.slots.running.clear();
      state.slots.pending.clear();
      state.cache.clear();
    },
  };
}
