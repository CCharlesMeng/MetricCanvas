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

class CandidatePager implements CandidatePaging {
  private reader?: CandidatePageReader;
  private snapshot = empty();
  private open = false;
  private searchTerm = '';
  private inflight?: AbortController;
  private scheduled?: () => void;

  constructor(
    private readonly publish: (page: CandidatePages) => void,
    private readonly schedule: IdleSchedule,
  ) {}

  private update(next: CandidatePages): void {
    this.snapshot = next;
    this.publish(next);
  }

  private cancelScheduled(): void {
    this.scheduled?.();
    this.scheduled = undefined;
  }

  dispose(): void {
    this.cancelScheduled();
    this.inflight?.abort();
    this.inflight = undefined;
  }

  private reset(): void {
    this.dispose();
    this.update(empty());
    if (this.open) {
      this.more();
      return;
    }
    if (this.reader?.preload) {
      this.scheduled = this.schedule((): void => {
        this.scheduled = undefined;
        this.start(0);
      });
    }
  }

  private merge(
    result: FilterCandidatesResult,
    current: CandidatePageReader,
    offset: number,
  ): void {
    if (result.kind !== 'values' || result.totalCount === undefined) {
      this.failedWindow(current, offset, '候选回执不可用');
      return;
    }
    const previous = this.snapshot.candidates;
    if (this.snapshot.total !== undefined && this.snapshot.total !== result.totalCount) {
      this.failedWindow(current, offset, '候选总数已变化');
      return;
    }
    const loaded = new Set(previous.map((item): string => item.value));
    if (result.candidates.some((item): boolean => loaded.has(item.value))) {
      this.failedWindow(current, offset, '候选稳定值跨批重复');
      return;
    }
    this.update({
      candidates: [...previous, ...result.candidates],
      total: result.totalCount,
      loading: false,
      error: false,
    });
  }

  private failedWindow(current: CandidatePageReader, offset: number, reason: string): void {
    debugWarn('[MetricCanvas][FILTER_CANDIDATE_WINDOW]', {
      filterId: current.filterId,
      dataSourceId: current.sourceId,
      offset,
      limit: current.limit,
      reason,
    });
    this.update({ ...this.snapshot, loading: false, error: true });
  }

  private async load(
    current: CandidatePageReader,
    request: AbortController,
    offset: number,
  ): Promise<void> {
    try {
      const result = await current.read(offset, this.searchTerm, request.signal);
      if (request === this.inflight) {
        this.merge(result, current, offset);
      }
    } catch (cause) {
      if (request === this.inflight) {
        const code = preservedQueryError(cause).code;
        if (code === 'DQE_CANCELLED') {
          this.update({ ...this.snapshot, loading: false });
        } else {
          this.failedWindow(current, offset, code);
        }
      }
    } finally {
      if (this.inflight === request) {
        this.inflight = undefined;
      }
    }
  }

  more(): void {
    const offset = this.snapshot.candidates.length;
    if (!this.open || offset >= (this.snapshot.total ?? Infinity)) {
      return;
    }
    this.start(offset);
  }

  private start(offset: number): void {
    if (!this.reader || this.reader.waiting || this.inflight != null) {
      return;
    }
    this.inflight = new AbortController();
    this.update({ ...this.snapshot, loading: true, error: false });
    void this.load(this.reader, this.inflight, offset);
  }

  configure(next?: CandidatePageReader): void {
    const changed = this.reader?.key !== next?.key || this.reader?.preload !== next?.preload;
    this.reader = next;
    if (changed) {
      this.reset();
    }
  }

  setOpen(next: boolean): void {
    if (next === this.open) {
      return;
    }
    this.open = next;
    if (!this.reader?.preload || this.searchTerm) {
      this.searchTerm = '';
      this.reset();
      return;
    }
    this.cancelScheduled();
    if (this.open && this.snapshot.total === undefined) {
      this.more();
    }
  }

  search(term: string): void {
    const next = term.trim();
    if (next === this.searchTerm) {
      return;
    }
    this.searchTerm = next;
    this.reset();
  }
}

/** One dependency context and at most one live window request. */
export function candidatePaging(
  publish: (page: CandidatePages) => void,
  schedule: IdleSchedule = scheduleCandidateIdle,
): CandidatePaging {
  const pager = new CandidatePager(publish, schedule);
  return {
    configure: (next): void => pager.configure(next),
    setOpen: (next): void => pager.setOpen(next),
    search: (term): void => pager.search(term),
    more: (): void => pager.more(),
    dispose: (): void => pager.dispose(),
  };
}
