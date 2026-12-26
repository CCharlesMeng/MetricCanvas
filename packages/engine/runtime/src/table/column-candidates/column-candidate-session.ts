import type {
  ColumnCandidate,
  ColumnCandidateProgress,
  ColumnCandidatesPage,
} from '@metriccanvas/data-execution';
import {
  candidateKey,
  preservedQueryError,
  sortColumnCandidates,
} from '@metriccanvas/data-execution/runtime';
import { queryErrorDisposition } from '@metriccanvas/page/internal';
import { createCandidatePreload, type IdleSchedule } from './preload';
export interface ColumnCandidatesSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'empty' | 'unavailable' | 'error';
  candidates: ColumnCandidate[];
  search: string;
  totalCount?: number;
  error?: import('@metriccanvas/page/internal').QueryError;
}
interface Entry {
  key: string;
  open: boolean;
  generation: number;
  snapshot: ColumnCandidatesSnapshot;
  controller?: AbortController;
  pending?: Promise<void>;
  available?: readonly ColumnCandidate[];
}
function readySnapshot(
  candidates: ColumnCandidate[],
  totalCount: number,
  search: string,
): ColumnCandidatesSnapshot {
  return { status: candidates.length > 0 ? 'ready' : 'empty', candidates, totalCount, search };
}

function completePage(
  value: Entry,
  before: ColumnCandidatesSnapshot,
  page: ColumnCandidatesPage,
  append: boolean,
): ColumnCandidatesSnapshot {
  const search = before.search;
  if (page.kind === 'unavailable') {
    return { status: 'unavailable', candidates: [], search };
  }

  if (value.open && value.available != null) {
    const visible = value.snapshot.candidates;
    const displayed = new Set(visible.map((candidate): string => candidateKey(candidate.value)));
    const remaining = sortColumnCandidates(
      value.available.filter((candidate): boolean => !displayed.has(candidateKey(candidate.value))),
    );
    value.available = [...visible, ...remaining];
    return readySnapshot(visible.length > 0 ? visible : page.candidates, page.totalCount, search);
  }
  value.available = undefined;

  const candidates = append ? [...before.candidates, ...page.candidates] : page.candidates;
  if (
    append &&
    (before.totalCount !== page.totalCount ||
      new Set(candidates.map((c): string => candidateKey(c.value))).size !== candidates.length)
  ) {
    throw Object.assign(new Error('候选分页范围已变化，请重试'), {
      code: 'DQE_ROW_CONTRACT_ERROR',
    });
  }
  return readySnapshot(candidates, page.totalCount, search);
}

function candidateFailure(value: Entry, cause: unknown): ColumnCandidatesSnapshot {
  const error = preservedQueryError(cause);
  const { search, candidates } = value.snapshot;
  const retain = value.available && queryErrorDisposition(error.code) === 'retry';
  value.available = undefined;
  if (error.code === 'DQE_CANCELLED') {
    return { status: 'idle', candidates: [], search };
  }
  return { status: 'error', candidates: retain ? candidates : [], search, error };
}

interface ColumnCandidatesSession {
  preloadVisible: (value: boolean) => void;
  retain: (fields: ReadonlySet<string>) => void;
  snapshots: () => Record<string, ColumnCandidatesSnapshot>;
  open: (field: string) => void;
  close: (field: string) => void;
  sync: () => void;
  search: (field: string, search: string) => void;
  more: (field: string) => void;
  retry: (field: string) => void;
  dispose: () => void;
}

type ReadColumnCandidates = (
  field: string,
  search: string,
  offset: number,
  signal: AbortSignal,
  preload?: boolean,
  onProgress?: ColumnCandidateProgress,
) => Promise<ColumnCandidatesPage>;

class ColumnCandidatesController implements ColumnCandidatesSession {
  private readonly entries = new Map<string, Entry>();
  private readonly pageSize: number;
  private readonly preload: ReturnType<typeof createCandidatePreload>;
  private disposed = false;

  constructor(
    private readonly read: ReadColumnCandidates,
    private readonly contextKey: (field: string) => string,
    private readonly changed: () => void,
    options: { fields?: () => readonly string[]; schedule?: IdleSchedule; pageSize?: number },
  ) {
    this.pageSize = options.pageSize ?? 50;
    this.preload = createCandidatePreload({
      fields: options.fields ?? ((): never[] => []),
      schedule: options.schedule,
      needed: (field): boolean => {
        const value = this.entry(field);
        return value.key !== this.contextKey(field) || value.snapshot.status === 'idle';
      },
      load: (field): Promise<void> => {
        const value = this.entry(field);
        if (value.snapshot.status === 'loading' && value.key === this.contextKey(field)) {
          return value.pending ?? Promise.resolve();
        }
        return this.start(field, false, true);
      },
      cancel: (field): void => {
        const value = this.entry(field);
        if (!value.open) {
          this.cancel(value);
        }
      },
    });
  }

  private cancel(value: Entry): void {
    if (this.disposed) {
      return;
    }
    value.generation++;
    value.controller?.abort();
    if (value.snapshot.status === 'loading') {
      value.available = undefined;
      value.snapshot = { status: 'idle', candidates: [], search: value.snapshot.search };
      this.changed();
    }
  }

  private entry(field: string): Entry {
    let value = this.entries.get(field);
    if (!value) {
      value = {
        key: '',
        open: false,
        generation: 0,
        snapshot: { status: 'idle', candidates: [], search: '' },
      };
      this.entries.set(field, value);
    }
    return value;
  }

  private start(field: string, append = false, background = false): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    const value = this.entry(field);
    const offset = append ? value.snapshot.candidates.length : 0;
    value.controller?.abort();
    const controller = new AbortController();
    const generation = ++value.generation;
    const before = value.snapshot;
    value.controller = controller;
    value.available = undefined;
    value.key = this.contextKey(field);
    value.snapshot = {
      status: 'loading',
      search: before.search,
      candidates: append ? before.candidates : [],
      ...(append ? { totalCount: before.totalCount } : {}),
    };
    this.changed();
    const active = (): boolean =>
      !this.disposed &&
      generation === value.generation &&
      !controller.signal.aborted &&
      value.key === this.contextKey(field);
    const onProgress: ColumnCandidateProgress = (available): void => {
      if (!active()) {
        return;
      }
      value.available = available;
      const length = Math.min(this.pageSize, available.length);
      if (length === value.snapshot.candidates.length) {
        return;
      }
      value.snapshot = {
        status: 'loading',
        search: before.search,
        candidates: available.slice(0, length),
      };
      this.changed();
    };
    value.pending = this.read(
      field,
      before.search,
      offset,
      controller.signal,
      background,
      onProgress,
    )
      .then((page): void => {
        if (!active()) {
          return;
        }
        value.snapshot = completePage(value, before, page, append);
        this.changed();
      })
      .catch((cause: unknown): void => {
        if (!active()) {
          return;
        }
        value.snapshot = candidateFailure(value, cause);
        this.changed();
      });
    return value.pending;
  }

  preloadVisible(value: boolean): void {
    this.preload.visible(value);
  }

  retain(fields: ReadonlySet<string>): void {
    for (const [field, value] of this.entries) {
      if (!fields.has(field)) {
        value.generation++;
        value.controller?.abort();
        this.entries.delete(field);
      }
    }
  }

  snapshots(): Record<string, ColumnCandidatesSnapshot> {
    return Object.fromEntries(
      [...this.entries].map(([field, value]): [string, ColumnCandidatesSnapshot] => [
        field,
        value.snapshot,
      ]),
    );
  }

  open(field: string): void {
    const value = this.entry(field);
    value.open = true;
    if (value.key !== this.contextKey(field) || ['idle', 'error'].includes(value.snapshot.status)) {
      void this.start(field);
    }
  }

  close(field: string): void {
    const value = this.entry(field);
    value.open = false;
    this.cancel(value);
    if (!value.available) {
      return;
    }
    value.available = sortColumnCandidates([...value.available]);
    value.snapshot = {
      ...value.snapshot,
      candidates: value.available.slice(0, value.snapshot.candidates.length),
    };
    this.changed();
  }

  sync(): void {
    for (const [field, value] of this.entries) {
      if (value.key !== this.contextKey(field)) {
        if (value.open) {
          void this.start(field);
        } else {
          value.generation++;
          value.controller?.abort();
          value.key = '';
          value.available = undefined;
          value.snapshot = { status: 'idle', candidates: [], search: value.snapshot.search };
        }
      }
    }
    this.preload.sync();
  }

  search(field: string, search: string): void {
    const value = this.entry(field);
    if (search === value.snapshot.search) {
      return;
    }
    value.snapshot = { ...value.snapshot, search };
    void this.start(field);
  }

  more(field: string): void {
    const value = this.entry(field);
    const { status, totalCount, candidates } = value.snapshot;
    if (status !== 'ready' || (totalCount !== undefined && totalCount <= candidates.length)) {
      return;
    }
    if (!value.available) {
      void this.start(field, true);
      return;
    }
    value.snapshot = {
      ...value.snapshot,
      candidates: value.available.slice(0, candidates.length + this.pageSize),
    };
    this.changed();
  }

  retry(field: string): void {
    void this.start(field);
  }

  dispose(): void {
    this.disposed = true;
    for (const value of this.entries.values()) {
      value.generation++;
      value.controller?.abort();
    }
    this.preload.dispose();
    this.entries.clear();
  }
}

/** Candidate UI state is per consumer; business views stay in TableSession. */
export function createColumnCandidatesSession(
  read: ReadColumnCandidates,
  contextKey: (field: string) => string,
  changed: () => void,
  options: { fields?: () => readonly string[]; schedule?: IdleSchedule; pageSize?: number } = {},
): ColumnCandidatesSession {
  const controller = new ColumnCandidatesController(read, contextKey, changed, options);
  return {
    preloadVisible: (value): void => controller.preloadVisible(value),
    retain: (fields): void => controller.retain(fields),
    snapshots: (): Record<string, ColumnCandidatesSnapshot> => controller.snapshots(),
    open: (field): void => controller.open(field),
    close: (field): void => controller.close(field),
    sync: (): void => controller.sync(),
    search: (field, search): void => controller.search(field, search),
    more: (field): void => controller.more(field),
    retry: (field): void => controller.retry(field),
    dispose: (): void => controller.dispose(),
  };
}
