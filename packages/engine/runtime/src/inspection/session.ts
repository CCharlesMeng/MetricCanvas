import type { QueryObservation } from '@metriccanvas/data-execution/runtime';
import {
  flattenPageComponents,
  resultSourceIds,
  definitionSourceIds,
  type DataSnapshot,
  type Page,
} from '@metriccanvas/page/internal';
import { safeIssue, type DataInspection, type DataInspector, type DataIssue, type SourceInspection } from './model';

const allowedWarnings = new Set([
  'MISSING_NUMERIC_QUERY_FIELD', 'INVALID_NUMERIC_VALUE', 'NUMERIC_NULL_NOT_ALLOWED',
  'SCALAR_TYPE_MISMATCH', 'SCALAR_NULL_NOT_ALLOWED',
]);

type Origin = SourceInspection['origin'];

function notify(listener: () => void): void {
  try {
    void Promise.resolve(listener()).catch(() => undefined);
  } catch {
    // A panel cannot interrupt other readers.
  }
}

function components(page: Page): DataInspection['components'] {
  return flattenPageComponents(page).flatMap((component) => {
    const slots = Object.entries(component.data ?? {});
    if (!slots.length) {
      return [];
    }
    const props = component.props as { title?: unknown; identity?: { title?: unknown } };
    const label = props?.title ?? props?.identity?.title;
    const title = typeof label === 'string' ? label : component.id;
    return [{ id: component.id, title, slots: Object.fromEntries(slots) }];
  });
}

function describe(
  source: SourceInspection,
  snapshot: DataSnapshot,
  origin: Origin,
  fact?: QueryObservation,
): SourceInspection {
  const next: SourceInspection = {
    id: source.id, dependencies: source.dependencies, warnings: [],
    origin, status: snapshot.status, fact,
  };
  if (snapshot.status === 'error') {
    if (snapshot.error.code === 'DQE_CANCELLED') {
      next.status = 'cancelled';
    } else {
      next.error = safeIssue(source.id, snapshot.error, fact);
    }
  } else if (snapshot.status !== 'loading') {
    next.rows = snapshot.status === 'ready' ? snapshot.rows.length : 0;
    next.totalCount = snapshot.totalCount;
    if (Array.isArray(snapshot.warnings)) {
      next.warnings = [...new Set(snapshot.warnings.slice(0, 32)
        .map((warning): string => warning?.code).filter((code): boolean => allowedWarnings.has(code)))];
    }
  }
  return next;
}

class InspectionSession {
  readonly sources = new Map<string, SourceInspection>();
  readonly history: QueryObservation[] = [];
  readonly latest = new Map<string, QueryObservation>();
  readonly initial = new Map<string, Origin>();
  readonly direct = new Set<string>();
  private index: DataInspection['components'];
  private closed = false;
  constructor(
    page: Page,
    readonly revisionId: string | undefined,
    readonly changed: () => void,
    readonly detach: () => void,
    readonly pageId = page.id,
  ) {
    this.index = components(page);
    for (const [id, source] of Object.entries(page.dataSources)) {
      this.sources.set(id, {
        id, status: 'inactive', origin: 'unknown', warnings: [],
        dependencies: [...new Set([...resultSourceIds(source), ...definitionSourceIds(source)])],
      });
    }
  }

  update(page: Page): void {
    this.index = components(page);
    this.changed();
  }

  begin(id: string): void {
    this.latest.delete(id);
    this.initial.delete(id);
    this.direct.delete(id);
  }

  record(root: string, fact: QueryObservation, active: boolean): void {
    if (this.closed) {
      return;
    }
    const source = this.sources.get(root);
    const related = fact.sourceIds.some((id): boolean => id === root || Boolean(source?.dependencies.includes(id)));
    if (active && related) {
      this.latest.set(root, fact);
    }
    const previous = fact.shared && fact.executionId
      ? this.history.find((item): boolean => item.executionId === fact.executionId && item.startedAt === fact.startedAt)
      : undefined;
    if (previous) {
      previous.shared = true;
      previous.sourceIds = [...new Set([...previous.sourceIds, ...fact.sourceIds])];
    } else {
      this.history.unshift(fact);
      this.history.length = Math.min(100, this.history.length);
    }
    this.changed();
  }

  accept(
    id: string, snapshot: DataSnapshot, raw: DataSnapshot | undefined,
    active: boolean, gated: boolean,
  ): void {
    const source = this.sources.get(id);
    if (!source || this.closed) {
      return;
    }
    this.direct.delete(id);
    if (!active || gated) {
      this.sources.set(id, {
        id, dependencies: source.dependencies, origin: 'unknown',
        status: active ? 'waiting' : 'inactive', warnings: [],
      });
      return;
    }
    const fact = this.latest.get(id);
    const origin = fact?.origin ?? this.initial.get(id) ?? 'unknown';
    const next = describe(source, snapshot, origin, fact);
    if (next.error && raw?.status === 'error') {
      this.direct.add(id);
    }
    this.sources.set(id, next);
  }

  read(): DataInspection {
    return structuredClone({
      pageId: this.pageId, revisionId: this.revisionId, components: this.index,
      sources: [...this.sources.values()], history: this.history,
    });
  }

  issues(): DataIssue[] {
    const issues: DataIssue[] = [];
    for (const id of this.direct) {
      const source = this.sources.get(id);
      if (source?.error && !source.dependencies.some((key): boolean => this.direct.has(key))) {
        issues.push(source.error);
      }
    }
    return structuredClone(issues);
  }

  dispose(): void {
    this.closed = true;
    this.sources.clear();
    this.latest.clear();
    this.initial.clear();
    this.direct.clear();
    this.history.length = 0;
    this.index = [];
    this.detach();
  }
}

interface Owner {
  current?: InspectionSession;
  changed: () => void;
}
const owners = new WeakMap<DataInspector, Owner>();

export function createDataInspector(): DataInspector {
  const listeners = new Set<() => void>();
  let pending = false;
  const owner: Owner = {
    changed(): void {
      if (pending || !listeners.size) {
        return;
      }
      pending = true;
      queueMicrotask((): void => {
        pending = false;
        for (const listener of [...listeners]) {
          notify(listener);
        }
      });
    },
  };
  const reader: DataInspector = {
    read: (): DataInspection | undefined => owner.current?.read(),
    currentIssues: (): DataIssue[] | undefined => owner.current?.issues(),
    subscribe(listener): () => void {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
  };
  owners.set(reader, owner);
  return reader;
}

export function updateInspector(reader: DataInspector | undefined, page: Page): void {
  if (reader) {
    owners.get(reader)?.current?.update(page);
  }
}

export function attachInspector(
  reader: DataInspector | undefined, page: Page, revisionId?: string,
): InspectionSession | undefined {
  const owner = reader && owners.get(reader);
  if (!owner || owner.current) {
    return undefined;
  }
  owner.current = new InspectionSession(page, revisionId, owner.changed, (): void => {
    owner.current = undefined;
    owner.changed();
  });
  owner.changed();
  return owner.current;
}
