import type { FilterCandidate, FilterCandidatesResult } from '@metriccanvas/data-execution';
import { debugWarn, preservedQueryError } from '@metriccanvas/data-execution/runtime';
import { scheduleCandidateIdle, type IdleSchedule } from '../../../runtime/src/internal';

export interface CandidatePageReader {
  key: string;
  filterId: string;
  sourceId: string;
  limit: number;
  preload?: boolean;
  waiting?: boolean;
  read: (offset: number, search: string, signal: AbortSignal) => Promise<FilterCandidatesResult>;
}

export interface CandidatePages {
  candidates: FilterCandidate[];
  total?: number;
  loading: boolean;
  error: boolean;
}

const empty = (): CandidatePages => ({ candidates: [], loading: false, error: false });

interface CandidatePaging {
  more: () => void;
  dispose: () => void;
  configure: (next?: CandidatePageReader) => void;
  setOpen: (next: boolean) => void;
  search: (term: string) => void;
}

/** One dependency context and at most one live window request. */
export function candidatePaging(
  publish: (page: CandidatePages) => void,
  schedule: IdleSchedule = scheduleCandidateIdle,
): CandidatePaging {
  let reader: CandidatePageReader | undefined;
  let snapshot = empty();
  let open = false;
  let search = '';
  let inflight: AbortController | undefined;
  let scheduled: (() => void) | undefined;

  function update(next: CandidatePages): void {
    snapshot = next;
    publish(next);
  }

  function cancelScheduled(): void {
    scheduled?.();
    scheduled = undefined;
  }

  function cancel(): void {
    cancelScheduled();
    inflight?.abort();
    inflight = undefined;
  }

  function reset(): void {
    cancel();
    update(empty());
    if (open) {
      more();
      return;
    }
    if (reader?.preload) {
      scheduled = schedule((): void => {
        scheduled = undefined;
        start(0);
      });
    }
  }

  function merge(
    result: FilterCandidatesResult,
    current: CandidatePageReader,
    offset: number,
  ): void {
    if (result.kind !== 'values' || result.totalCount === undefined) {
      failedWindow(current, offset, '候选回执不可用');
      return;
    }
    const previous = snapshot.candidates;
    if (snapshot.total !== undefined && snapshot.total !== result.totalCount) {
      failedWindow(current, offset, '候选总数已变化');
      return;
    }
    const loaded = new Set(previous.map((item): string => item.value));
    if (result.candidates.some((item): boolean => loaded.has(item.value))) {
      failedWindow(current, offset, '候选稳定值跨批重复');
      return;
    }
    update({
      candidates: [...previous, ...result.candidates],
      total: result.totalCount,
      loading: false,
      error: false,
    });
  }

  function failedWindow(current: CandidatePageReader, offset: number, reason: string): void {
    debugWarn('[MetricCanvas][FILTER_CANDIDATE_WINDOW]', {
      filterId: current.filterId,
      dataSourceId: current.sourceId,
      offset,
      limit: current.limit,
      reason,
    });
    update({ ...snapshot, loading: false, error: true });
  }

  async function load(
    current: CandidatePageReader,
    request: AbortController,
    offset: number,
  ): Promise<void> {
    try {
      const result = await current.read(offset, search, request.signal);
      if (request === inflight) {
        merge(result, current, offset);
      }
    } catch (cause) {
      if (request === inflight) {
        const code = preservedQueryError(cause).code;
        if (code === 'DQE_CANCELLED') {
          update({ ...snapshot, loading: false });
        } else {
          failedWindow(current, offset, code);
        }
      }
    } finally {
      if (inflight === request) {
        inflight = undefined;
      }
    }
  }

  function more(): void {
    const offset = snapshot.candidates.length;
    if (!open || offset >= (snapshot.total ?? Infinity)) {
      return;
    }
    start(offset);
  }

  function start(offset: number): void {
    if (!reader || reader.waiting || inflight != null) {
      return;
    }
    inflight = new AbortController();
    update({ ...snapshot, loading: true, error: false });
    void load(reader, inflight, offset);
  }

  return {
    configure(next?: CandidatePageReader): void {
      const changed = reader?.key !== next?.key || reader?.preload !== next?.preload;
      reader = next;
      if (changed) {
        reset();
      }
    },
    setOpen(next: boolean): void {
      if (next === open) {
        return;
      }
      open = next;
      if (!reader?.preload || search) {
        search = '';
        reset();
        return;
      }
      cancelScheduled();
      if (open && snapshot.total === undefined) {
        more();
      }
    },
    search(term: string): void {
      const next = term.trim();
      if (next === search) {
        return;
      }
      search = next;
      reset();
    },
    more,
    dispose: cancel,
  };
}
