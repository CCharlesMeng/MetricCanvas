import {
  inspectShape,
  type SourceProgram,
  type QueryObservation,
} from '@metriccanvas/data-execution/runtime';
import {
  resultSourceIds,
  definitionSourceIds,
  type DataSnapshot,
  type Page,
} from '@metriccanvas/page/internal';
import { components, fieldLabels } from './component-index';
import {
  safeIssue,
  type DataInspection,
  type DataInspector,
  type DataIssue,
  type SourceInspection,
  type InspectionRecord,
} from './model';

const sessions = new WeakMap<SourceProgram, InspectionSession>();

type Origin = SourceInspection['origin'];

function notify(listener: () => void): void {
  try {
    void Promise.resolve(listener()).catch(() => undefined);
  } catch {
    // A panel cannot interrupt other readers.
  }
}

function describe(
  source: SourceInspection,
  snapshot: DataSnapshot,
  origin: Origin,
  fact?: QueryObservation,
): SourceInspection {
  const next: SourceInspection = {
    id: source.id,
    dependencies: source.dependencies,
    warnings: [],
    origin,
    status: snapshot.status,
    fact,
  };
  if (snapshot.status === 'error') {
    if (snapshot.error.code === 'DQE_CANCELLED') {
      next.status = 'cancelled';
    } else {
      next.error = safeIssue(source.id, snapshot.error, fact);
    }
    return next;
  }
  if (snapshot.status !== 'loading') {
    next.rows = snapshot.status === 'ready' ? snapshot.rows.length : 0;
    next.totalCount = snapshot.totalCount;
    if (Array.isArray(snapshot.warnings)) {
      const safe = snapshot.warnings.filter(
        (warning): boolean =>
          warning?.code === 'TABLE_RESULT_RECOVERED' ||
          warning?.code === 'COMPUTE_MISSING_KEY_ROWS',
      );
      next.warnings = [...new Set(safe.map((warning): string => warning.code))];
      next.warningCount = safe.reduce(
        (sum, w): number => sum + (Number.isSafeInteger(w.count) ? w.count : 0),
        0,
      );
    }
  }
  return next;
}

type Capture = (token: object, request: string, response: unknown) => void;
const tokens = new WeakMap<object, object>();
function tokenFor(owner: object): object {
  const token = tokens.get(owner) ?? {};
  tokens.set(owner, token);
  return token;
}

class InspectionSession {
  captureFailure?: (fact: QueryObservation, request: string, response: unknown) => void;

  issueToken(id: string): object | undefined {
    const source = this.sources.get(id);
    return source?.error && this.direct.has(id) ? tokenFor(source.fact ?? source) : undefined;
  }

  readonly sources = new Map<string, SourceInspection>();
  readonly history: InspectionRecord[] = [];
  private dropped = 0;
  private program?: SourceProgram;
  private initialFields = new Map<string, QueryObservation['fields']>();
  private failures = new Map<string, Map<string, QueryObservation>>();
  private pending = new Map<string, Set<InspectionRecord>>();
  readonly latest = new Map<string, QueryObservation>();
  readonly initial = new Map<string, Origin>();
  readonly direct = new Set<string>();
  private labels: DataInspection['fieldLabels'];
  private readonly contracts = new Map<string, Parameters<typeof inspectShape>[1]>();
  private index: DataInspection['components'];
  private closed = false;
  constructor(
    page: Page,
    readonly changed: () => void,
    readonly detach: () => void,
    readonly revisionId?: string,
    readonly pageId = page.id,
  ) {
    this.labels = fieldLabels(page);
    this.index = components(page);
    for (const [id, source] of Object.entries(page.dataSources)) {
      this.contracts.set(id, source.fields ?? {});
      if (source.source.type === 'query' && source.source.initial?.warnings) {
        const fields = source.source.initial.warnings
          .slice(0, 32)
          .filter((item): boolean => Object.hasOwn(source.fields, item.fieldId))
          .map(({ code, fieldId, count }) => ({ code, fieldId, count }));
        this.initialFields.set(id, fields);
      }
      this.sources.set(id, {
        id,
        status: 'inactive',
        origin: 'unknown',
        warnings: [],
        dependencies: [...new Set([...resultSourceIds(source), ...definitionSourceIds(source)])],
      });
    }
  }

  update(page: Page): void {
    this.labels = fieldLabels(page);
    this.index = components(page);
    this.changed();
  }

  bind(program: SourceProgram): void {
    this.program = program;
    sessions.set(program, this);
  }

  begin(id: string): void {
    this.finish(id, 'expired');
    this.failures.delete(id);
    this.latest.delete(id);
    this.initial.delete(id);
    this.initialFields.delete(id);
    this.direct.delete(id);
    this.changed();
  }

  private append(record: InspectionRecord): void {
    if (this.closed) {
      return;
    }
    this.history.unshift(record);
    if (this.history.length > 100) {
      const removed = this.history.pop();
      for (const root of removed?.roots ?? []) {
        if (removed) {
          this.pending.get(root)?.delete(removed);
        }
      }
      this.dropped += 1;
    }
    this.changed();
  }

  auxiliary(
    purpose: Exclude<InspectionRecord['purpose'], 'screen'>,
  ): (fact: QueryObservation) => void {
    return (fact): void => {
      const disposition = fact.errorCode === 'DQE_CANCELLED' ? 'cancelled' : undefined;
      this.append({
        ...structuredClone(fact),
        purpose,
        disposition: fact.unavailable ? 'unavailable' : disposition,
      });
    };
  }

  private track(root: string, fact: QueryObservation): void {
    const related = fact.sourceIds.filter(
      (id): boolean => id === root || Boolean(this.sources.get(root)?.dependencies.includes(id)),
    );
    if (!related.length) {
      return;
    }
    this.latest.set(root, fact);
    if (fact.errorCode && fact.errorCode !== 'DQE_CANCELLED') {
      const failures = this.failures.get(root) ?? new Map<string, QueryObservation>();
      const member = related.find((id): boolean => id !== root) ?? root;
      failures.set(member, fact);
      this.failures.set(root, failures);
    }
  }

  record(
    root: string,
    fact: QueryObservation,
    active: boolean,
    generation?: number,
    trigger?: InspectionRecord['trigger'],
  ): void {
    if (this.closed) {
      return;
    }
    const previous =
      fact.shared && fact.executionId
        ? this.history.find(
            (item): boolean =>
              item.purpose === 'screen' &&
              item.executionId === fact.executionId &&
              item.startedAt === fact.startedAt,
          )
        : undefined;
    const record: InspectionRecord = previous ?? {
      ...fact,
      purpose: 'screen',
      roots: [root],
      generation,
      trigger,
      disposition: fact.errorCode === 'DQE_CANCELLED' ? 'cancelled' : 'expired',
    };
    if (previous) {
      previous.shared = true;
      previous.roots = [...new Set([...(previous.roots ?? []), root])];
      previous.sourceIds = [...new Set([...previous.sourceIds, ...fact.sourceIds])];
    } else {
      this.append(record);
    }
    if (active && record.disposition !== 'cancelled') {
      this.track(root, fact);
      const records = this.pending.get(root) ?? new Set<InspectionRecord>();
      records.add(record);
      this.pending.set(root, records);
      record.disposition = 'pending';
    }
    this.changed();
  }

  finish(id: string, state: 'adopted' | 'expired' | 'recovered'): void {
    for (const record of this.pending.get(id) ?? []) {
      if (record.disposition === 'pending' || state !== 'expired') {
        record.disposition = state === 'recovered' && !record.errorCode ? 'adopted' : state;
      }
    }
    this.pending.delete(id);
  }

  private describeResult(source: SourceInspection, snapshot: DataSnapshot): SourceInspection {
    const failures = this.failures.get(source.id);
    const first = failures?.values().next().value;
    const fact =
      snapshot.status === 'error'
        ? (first ?? this.latest.get(source.id))
        : this.latest.get(source.id);
    const origin = fact?.origin ?? this.initial.get(source.id) ?? 'unknown';
    const next = describe(source, snapshot, origin, fact);
    if (origin === 'initial' && !fact) {
      next.initialFields = this.initialFields.get(source.id);
    }
    if (snapshot.status !== 'loading') {
      const recovered = !next.error && (first || next.warnings.includes('TABLE_RESULT_RECOVERED'));
      this.finish(source.id, recovered ? 'recovered' : 'adopted');
      if (recovered) {
        next.recoveredFrom = first?.errorCode;
      }
      next.failedMembers = [...(failures?.keys() ?? [])].filter(
        (key): boolean => key !== source.id,
      );
    }
    return next;
  }

  accept(
    id: string,
    snapshot: DataSnapshot,
    active: boolean,
    gated: boolean,
    raw?: DataSnapshot,
  ): void {
    const source = this.sources.get(id);
    if (!source || this.closed) {
      return;
    }
    this.direct.delete(id);
    if (!active || gated) {
      this.finish(id, 'expired');
      this.sources.set(id, {
        id,
        dependencies: source.dependencies,
        origin: 'unknown',
        status: active ? 'waiting' : 'inactive',
        warnings: [],
      });
      return;
    }
    const next = this.describeResult(source, snapshot);
    if (!next.fact?.shape && snapshot.status === 'ready') {
      next.snapshotShape = inspectShape(snapshot.rows, this.contracts.get(source.id) ?? {});
    }
    if (next.error && raw?.status === 'error') {
      this.direct.add(id);
    }
    this.sources.set(id, next);
  }

  read(): DataInspection {
    return structuredClone({
      fieldLabels: this.labels,
      pageId: this.pageId,
      revisionId: this.revisionId,
      components: this.index,
      sources: [...this.sources.values()].map(
        (source): SourceInspection => ({
          ...source,
          blockedBy: source.error ? this.blockedBy(source) : undefined,
        }),
      ),
      history: this.history,
      dropped: this.dropped,
    });
  }

  private blockedBy(source: SourceInspection): string[] {
    const pending = new Set(source.dependencies);
    const failures: string[] = [];
    for (const key of pending) {
      if (this.direct.has(key) && key !== source.id) {
        failures.push(key);
      } else {
        for (const parent of this.sources.get(key)?.dependencies ?? []) {
          pending.add(parent);
        }
      }
    }
    return failures;
  }

  issues(): DataIssue[] {
    const issues: DataIssue[] = [];
    for (const id of this.direct) {
      const source = this.sources.get(id);
      if (source?.error && !this.blockedBy(source).length) {
        issues.push(source.error);
      }
    }
    return structuredClone(issues);
  }

  dispose(): void {
    this.closed = true;
    if (this.program) {
      sessions.delete(this.program);
      this.program = undefined;
    }
    this.pending.clear();
    this.failures.clear();
    this.sources.clear();
    this.latest.clear();
    this.initial.clear();
    this.initialFields.clear();
    this.direct.clear();
    this.history.length = 0;
    this.index = [];
    this.labels = {};
    this.detach();
  }
}

interface Owner {
  current?: InspectionSession;
  capture?: Capture;
  changed: () => void;
}
const owners = new WeakMap<DataInspector, Owner>();

export function createDataInspector(capture?: Capture): DataInspector {
  const listeners = new Set<() => void>();
  let pending = false;
  const owner: Owner = {
    capture,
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
    issueToken: (id): object | undefined => owner.current?.issueToken(id),
    currentIssues: (): DataIssue[] | undefined => owner.current?.issues(),
    subscribe(listener): () => void {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
  };
  owners.set(reader, owner);
  return reader;
}

export function updateInspector(page: Page, reader?: DataInspector): void {
  if (reader) {
    owners.get(reader)?.current?.update(page);
  }
}

export function attachInspector(
  page: Page,
  reader?: DataInspector,
  revisionId?: string,
): InspectionSession | undefined {
  const owner = reader && owners.get(reader);
  if (!owner || owner.current) {
    return undefined;
  }
  owner.current = new InspectionSession(
    page,
    owner.changed,
    (): void => {
      owner.current = undefined;
      owner.changed();
    },
    revisionId,
  );
  const capture = owner.capture;
  if (capture) {
    owner.current.captureFailure = (fact, request, response): void =>
      capture(tokenFor(fact), request, response);
  }
  owner.changed();
  return owner.current;
}

export function observeAuxiliary(
  purpose: Exclude<InspectionRecord['purpose'], 'screen'>,
  target?: SourceProgram | DataInspector,
): ((fact: QueryObservation) => void) | undefined {
  if (!target) {
    return undefined;
  }
  const session = 'currentIssues' in target ? owners.get(target)?.current : sessions.get(target);
  return session?.auxiliary(purpose);
}
