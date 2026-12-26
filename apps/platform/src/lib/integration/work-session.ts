import {
  navigationTarget,
  platformPath,
  type PlatformRoute,
  resolvePlatformRoute,
  workTaskKey,
} from './routes';
import {
  AuthoringStorageConflict,
  createIndexedAuthoringStorage,
  type AuthoringStorage,
  type StorageScope,
} from '../workbench/session/authoring-storage';
import { emitPlatformDiagnostic } from '../platform-diagnostics';

export const DEFAULT_MAX_WORK_TASKS = 8;

export interface WorkTask {
  key: string;
  url: string;
}

export interface WorkSessionState {
  format: 1;
  current: string | null;
  tasks: WorkTask[];
  directory: string;
  scroll: number;
  focus: string | null;
}

export interface WorkSessionOptions {
  scope: StorageScope;
  base: string;
  origin: string;
  storage?: AuthoringStorage<WorkSessionState>;
  maxTasks?: number;
}

type RuntimeReader = () => { pageId: string | null; resourceId: string | null; busy: boolean };

function createEmptySessionState(base: string): WorkSessionState {
  return {
    format: 1,
    current: null,
    tasks: [],
    directory: platformPath(base, '/manage'),
    scroll: 0,
    focus: null,
  };
}

function parseSessionUrl(
  value: string | URL,
  origin: string,
  base: string,
): ReturnType<typeof resolvePlatformRoute> {
  const input = new URL(value, origin);
  if (input.origin !== origin) {
    throw Error('工作任务目标无效。');
  }
  return resolvePlatformRoute(input, base);
}

interface TaskAddress {
  url: URL;
  route: Extract<PlatformRoute, { kind: 'create' }>;
}

function parseTaskAddress(value: string | URL, origin: string, base: string): TaskAddress {
  const result = parseSessionUrl(value, origin, base);
  if (result.route.kind !== 'create') {
    throw Error('工作任务目标无效。');
  }
  return { ...result, route: result.route };
}

function isValidWorkSessionEnvelope(value: WorkSessionState): boolean {
  if (value.format !== 1 || !Array.isArray(value.tasks) || typeof value.directory !== 'string') {
    return false;
  }
  if (!Number.isFinite(value.scroll) || value.scroll < 0) {
    return false;
  }
  return value.focus === null || typeof value.focus === 'string';
}

function rawStoredPageId(taskUrl: string, origin: string): string | null {
  try {
    const raw = new URL(taskUrl, origin).searchParams;
    return raw.get('page') ?? raw.get('pageId');
  } catch {
    return null;
  }
}

function legacyPageTaskKeys(
  route: Extract<PlatformRoute, { kind: 'create' }>,
  rawPageId: string | null,
): string[] {
  if (route.sessionId || route.taskId) {
    return [];
  }
  const pageId = route.pageId ?? rawPageId;
  if (!pageId) {
    return [];
  }
  const keys = [JSON.stringify([pageId, route.resourceId])];
  if (route.resourceId) {
    keys.push(JSON.stringify(pageId));
  }
  return keys;
}

function migrateStoredTask(
  task: WorkTask,
  origin: string,
  base: string,
): { task: WorkTask; legacyKey: string | null } {
  if (typeof task.key !== 'string' || typeof task.url !== 'string') {
    throw Error();
  }
  const rawPageId = rawStoredPageId(task.url, origin);
  const { url, route } = parseTaskAddress(task.url, origin, base);
  const nextKey = workTaskKey(route);
  const legacyKeys = legacyPageTaskKeys(route, rawPageId);
  const matchesCurrent = nextKey !== null && task.key === nextKey;
  const matchesLegacy = legacyKeys.includes(task.key);
  const matchesKey = matchesCurrent || matchesLegacy;
  if (!matchesKey || route.newTask || !nextKey) {
    throw Error();
  }
  url.searchParams.delete('info');
  return {
    task: { key: nextKey, url: `${url.pathname}${url.search}` },
    legacyKey: matchesLegacy ? task.key : null,
  };
}

function collapseMigratedTasks(
  entries: ReadonlyArray<{ task: WorkTask; legacyKey: string | null; rawKey: string }>,
  current: string | null,
): { tasks: WorkTask[]; current: string | null } {
  const byKey = new Map<string, { task: WorkTask; preferred: boolean }>();
  let nextCurrent = current;
  for (const entry of entries) {
    const isCurrent = current !== null && entry.rawKey === current;
    if (isCurrent) {
      nextCurrent = entry.task.key;
    }
    const existing = byKey.get(entry.task.key);
    if (!existing || isCurrent || !existing.preferred) {
      byKey.set(entry.task.key, { task: entry.task, preferred: isCurrent });
    }
  }
  return {
    tasks: [...byKey.values()].map((entry): WorkTask => entry.task),
    current: nextCurrent,
  };
}

function validateAndMigrateSessionState(
  value: WorkSessionState,
  origin: string,
  base: string,
): WorkSessionState {
  if (!isValidWorkSessionEnvelope(value)) {
    throw Error();
  }
  const rawKeys = value.tasks.map((task): string => task.key);
  if (new Set(rawKeys).size !== rawKeys.length) {
    throw Error();
  }
  const migratedEntries = value.tasks.map(
    (
      task,
    ): {
      task: WorkTask;
      legacyKey: string | null;
      rawKey: string;
    } => ({
      ...migrateStoredTask(task, origin, base),
      rawKey: task.key,
    }),
  );
  const { tasks, current } = collapseMigratedTasks(migratedEntries, value.current);
  const directory = parseSessionUrl(value.directory, origin, base);
  const validCurrent = current === null || tasks.some((task): boolean => task.key === current);
  if (directory.route.kind !== 'management' || !validCurrent) {
    throw Error();
  }
  return {
    ...structuredClone(value),
    current,
    tasks,
    directory: `${directory.url.pathname}${directory.url.search}`,
  };
}

function mergeQueryIntoTaskUrl(
  currentUrl: string,
  incomingUrl: URL,
  origin: string,
  base: string,
): string {
  const target = parseTaskAddress(currentUrl, origin, base).url;
  for (const name of new Set(incomingUrl.searchParams.keys())) {
    target.searchParams.delete(name);
    for (const value of incomingUrl.searchParams.getAll(name)) {
      target.searchParams.append(name, value);
    }
  }
  const canonical = parseTaskAddress(target, origin, base).url;
  return `${canonical.pathname}${canonical.search}`;
}

function reconcileLocalTaskBinding(
  existingUrl: string,
  requested: { pageId?: string | null; resourceId?: string | null },
  url: URL,
  origin: string,
  base: string,
): void {
  // A saved local task may have gained its page/resource after its original deep link was issued.
  // When a different page is explicitly opened or applied on the same task, accept the new binding
  // without carrying over the previous page's resourceId.
  const saved = parseTaskAddress(existingUrl, origin, base).route;
  if (!requested.pageId && !requested.resourceId) {
    if (saved.resourceId) {
      url.searchParams.set('resource', saved.resourceId);
      url.searchParams.delete('page');
      return;
    }
    if (saved.pageId) {
      url.searchParams.set('page', saved.pageId);
    }
    return;
  }
  const samePageMissingResource =
    Boolean(requested.pageId) && saved.pageId === requested.pageId && !requested.resourceId;
  if (samePageMissingResource && saved.resourceId) {
    url.searchParams.set('resource', saved.resourceId);
    url.searchParams.delete('page');
  }
}

function applyBindIdentityParams(url: URL, pageId: string, resourceId?: string): void {
  if (resourceId) {
    url.searchParams.set('resource', resourceId);
    url.searchParams.delete('page');
    return;
  }
  url.searchParams.set('page', pageId);
  url.searchParams.delete('resource');
}

function applyTaskRebind(
  state: WorkSessionState,
  key: string,
  nextKey: string,
  target: string,
): void {
  if (nextKey === key) {
    const task = state.tasks.find((item): boolean => item.key === key);
    if (task) {
      task.url = target;
    }
    return;
  }
  const oldIndex = state.tasks.findIndex((item): boolean => item.key === key);
  const existingNext = state.tasks.find((item): boolean => item.key === nextKey);
  if (existingNext) {
    existingNext.url = target;
    if (oldIndex >= 0) {
      state.tasks.splice(oldIndex, 1);
    }
  } else if (oldIndex >= 0) {
    state.tasks[oldIndex] = { key: nextKey, url: target };
  } else {
    state.tasks.push({ key: nextKey, url: target });
  }
  if (state.current === key) {
    state.current = nextKey;
  }
}

function normalizeMaxTasks(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : DEFAULT_MAX_WORK_TASKS;
}

function pruneIdleTasks(
  state: WorkSessionState,
  maxTasks: number,
  isBusy: (task: WorkTask) => boolean,
): void {
  while (state.tasks.length > maxTasks) {
    const evictIndex = state.tasks.findIndex(
      (task): boolean => task.key !== state.current && !isBusy(task),
    );
    if (evictIndex < 0) {
      break;
    }
    state.tasks.splice(evictIndex, 1);
  }
}

export function selectMountedWorkTasks(options: {
  tasks: readonly WorkTask[];
  current: string | null;
  creating: boolean;
  busyKeys: ReadonlySet<string>;
}): WorkTask[] {
  const { tasks, current, creating, busyKeys } = options;
  return tasks.filter(
    (task): boolean => (creating && task.key === current) || busyKeys.has(task.key),
  );
}

class WorkSessionController {
  private readonly scope: StorageScope;
  private readonly base: string;
  private readonly origin: string;
  private readonly maxTasks: number;
  private readonly storage: AuthoringStorage<WorkSessionState>;
  private readonly runtimes = new Map<string, RuntimeReader>();
  private readonly listeners = new Set<(value: WorkSessionState) => void>();
  private version = 0;
  private disposed = false;
  private state: WorkSessionState;
  private serial: Promise<unknown> = Promise.resolve();

  constructor(options: WorkSessionOptions) {
    this.scope = options.scope;
    this.base = options.base;
    this.origin = options.origin;
    this.maxTasks = normalizeMaxTasks(options.maxTasks);
    this.storage = options.storage ?? createIndexedAuthoringStorage<WorkSessionState>();
    this.state = createEmptySessionState(options.base);
  }

  private isTaskBusy(task: WorkTask): boolean {
    const taskHref = new URL(task.url, this.origin).href;
    if (this.runtimes.get(taskHref)?.().busy) {
      return true;
    }
    const { route } = parseTaskAddress(task.url, this.origin, this.base);
    return [...this.runtimes.values()].some((read): boolean => {
      const value = read();
      if (!value.busy) {
        return false;
      }
      if (route.resourceId) {
        return value.resourceId === route.resourceId;
      }
      return Boolean(route.pageId && value.pageId === route.pageId);
    });
  }

  snapshot(): WorkSessionState {
    return structuredClone(this.state);
  }

  private emit(): void {
    const snapshot = Array.from(this.listeners);
    for (const listener of snapshot) {
      try {
        listener(this.snapshot());
      } catch (error) {
        emitPlatformDiagnostic('error', '[MetricCanvas][WORK_SESSION_LISTENER_ERROR]', error);
      }
    }
  }

  private check(signal?: AbortSignal): void {
    if (this.disposed) {
      throw Error('平台工作会话已失效。');
    }
    signal?.throwIfAborted();
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.serial.then(operation);
    this.serial = result.catch((): void => {});
    return result;
  }

  private async reloadLatestState(signal?: AbortSignal): Promise<boolean> {
    this.check(signal);
    const record = await this.storage.read(this.scope);
    if (this.disposed) {
      return false;
    }
    if (!record) {
      this.version = 0;
      this.state = createEmptySessionState(this.base);
      return true;
    }
    try {
      const validated = validateAndMigrateSessionState(record.value, this.origin, this.base);
      this.version = record.version;
      this.state = validated;
      return true;
    } catch (cause) {
      throw new Error('工作会话恢复记录无效或迁移未成功，原记录已保留。', { cause });
    }
  }

  private async runProtectedChange(
    change: (draft: WorkSessionState) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      this.check(signal);
      const next = this.snapshot();
      let nextVersion: number;
      try {
        change(next);
        nextVersion = await this.storage.write(this.scope, this.version, structuredClone(next));
      } catch (error) {
        if (error instanceof AuthoringStorageConflict && attempt < 2) {
          if (await this.reloadLatestState(signal)) {
            continue;
          }
        }
        throw error;
      }
      this.state = next;
      this.version = nextVersion;
      if (!this.disposed) {
        this.emit();
      }
      return;
    }
  }

  private protect(change: (draft: WorkSessionState) => void, signal?: AbortSignal): Promise<void> {
    return this.enqueue((): Promise<void> => this.runProtectedChange(change, signal));
  }

  private async runRestore(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const record = await this.storage.read(this.scope);
    if (this.disposed) {
      return;
    }
    if (record) {
      // Validate the whole record before migrating any URL. Invalid records remain untouched.
      try {
        const migrated = validateAndMigrateSessionState(record.value, this.origin, this.base);
        pruneIdleTasks(migrated, this.maxTasks, (): false => false);
        let nextVersion = record.version;
        if (JSON.stringify(migrated) !== JSON.stringify(record.value)) {
          nextVersion = await this.storage.write(this.scope, nextVersion, migrated);
        }
        this.version = nextVersion;
        if (this.disposed) {
          return;
        }
        this.state = migrated;
      } catch (cause) {
        throw new Error('工作会话恢复记录无效或迁移未成功，原记录已保留。', { cause });
      }
    }
    this.emit();
  }

  private async runReset(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const record = await this.storage.read(this.scope);
    if (this.disposed) {
      return;
    }
    const expectedVersion = record?.version ?? 0;
    const clean = createEmptySessionState(this.base);
    this.version = await this.storage.write(this.scope, expectedVersion, structuredClone(clean));
    if (!this.disposed) {
      this.state = clean;
      this.emit();
    }
  }

  register(key: string, read: RuntimeReader): () => void {
    this.runtimes.set(key, read);
    return (): void => {
      if (this.runtimes.get(key) === read) {
        this.runtimes.delete(key);
      }
    };
  }

  canMutate(asset: { pageId: string; resourceId: string }): boolean {
    return ![...this.runtimes.values()].some((read): boolean => {
      const value = read();
      if (!value.busy) {
        return false;
      }
      return value.resourceId
        ? value.resourceId === asset.resourceId
        : value.pageId === asset.pageId;
    });
  }

  subscribe(listener: (value: WorkSessionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  restore(): Promise<void> {
    return this.enqueue((): Promise<void> => this.runRestore());
  }

  async open(input: URL, signal?: AbortSignal): Promise<string> {
    this.check(signal);
    const { url, route } = parseTaskAddress(
      navigationTarget(input, this.base),
      this.origin,
      this.base,
    );
    const key = workTaskKey(route);
    if (!key) {
      const current = this.state.tasks.find((task): boolean => task.key === this.state.current);
      return current
        ? mergeQueryIntoTaskUrl(current.url, url, this.origin, this.base)
        : `${url.pathname}${url.search}`;
    }
    const showPageInfo = route.showPageInfo;
    url.searchParams.delete('info');
    const initialHref = url.href;
    await this.protect((draft): void => {
      const attemptUrl = new URL(initialHref);
      const existingIndex = draft.tasks.findIndex((task): boolean => task.key === key);
      const existing = existingIndex >= 0 ? draft.tasks[existingIndex] : undefined;
      if (existing && route.taskId) {
        reconcileLocalTaskBinding(existing.url, route, attemptUrl, this.origin, this.base);
      }
      const canonical = parseTaskAddress(attemptUrl, this.origin, this.base).url;
      const address = `${canonical.pathname}${canonical.search}`;
      if (existingIndex >= 0) {
        draft.tasks.splice(existingIndex, 1);
      }
      draft.tasks.push({ key, url: address });
      draft.current = key;
      pruneIdleTasks(draft, this.maxTasks, (task): boolean => this.isTaskBusy(task));
    }, signal);
    const storedUrl =
      this.state.tasks.find((task): boolean => task.key === key)?.url ??
      `${url.pathname}${url.search}`;
    const target = parseTaskAddress(storedUrl, this.origin, this.base).url;
    if (showPageInfo) {
      target.searchParams.set('info', '1');
    }
    target.searchParams.sort();
    return `${target.pathname}${target.search}`;
  }

  reset(): Promise<void> {
    return this.enqueue((): Promise<void> => this.runReset());
  }

  async bind(taskUrl: URL, pageId: string, resourceId?: string): Promise<string | undefined> {
    const { url, route } = parseTaskAddress(taskUrl, this.origin, this.base);
    const key = workTaskKey(route);
    if (!key) {
      return undefined;
    }
    applyBindIdentityParams(url, pageId, resourceId);
    url.searchParams.delete('info');
    const canonical = parseTaskAddress(url, this.origin, this.base);
    const target = `${canonical.url.pathname}${canonical.url.search}`;
    const nextKey = workTaskKey(canonical.route) ?? key;
    return this.enqueue(async (): Promise<string> => {
      if (
        nextKey === key &&
        this.state.tasks.find((task): boolean => task.key === key)?.url === target
      ) {
        return target;
      }
      await this.runProtectedChange((draft): void => {
        applyTaskRebind(draft, key, nextKey, target);
        pruneIdleTasks(draft, this.maxTasks, (task): boolean => this.isTaskBusy(task));
      });
      return target;
    });
  }

  async rememberDirectory(input: URL, scroll = 0, focus: string | null = null): Promise<void> {
    const { url, route } = parseSessionUrl(input, this.origin, this.base);
    if (route.kind !== 'management') {
      throw Error('目录返回目标无效。');
    }
    await this.protect((draft): void => {
      draft.directory = `${url.pathname}${url.search}`;
      draft.scroll = Math.max(0, scroll);
      draft.focus = focus;
    });
  }

  async forgetAsset(asset: { pageId: string; resourceId: string }): Promise<void> {
    await this.protect((draft): void => {
      draft.tasks = draft.tasks.filter((task): boolean => {
        const { route } = parseTaskAddress(task.url, this.origin, this.base);
        return route.resourceId
          ? route.resourceId !== asset.resourceId
          : route.pageId !== asset.pageId;
      });
      if (!draft.tasks.some((task): boolean => task.key === draft.current)) {
        draft.current = null;
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.runtimes.clear();
  }
}

type WorkSession = Pick<
  WorkSessionController,
  | 'snapshot'
  | 'register'
  | 'canMutate'
  | 'subscribe'
  | 'restore'
  | 'reset'
  | 'open'
  | 'bind'
  | 'rememberDirectory'
  | 'forgetAsset'
  | 'dispose'
>;

/** Owns task identity and directory context. Routes are parsed centrally; page content stays in its durable working copy. */
export function createWorkSession(options: WorkSessionOptions): WorkSession {
  const controller = new WorkSessionController(options);
  return {
    snapshot: (): WorkSessionState => controller.snapshot(),
    register: (key: string, read: RuntimeReader): (() => void) => controller.register(key, read),
    canMutate: (asset: { pageId: string; resourceId: string }): boolean =>
      controller.canMutate(asset),
    subscribe: (listener: (value: WorkSessionState) => void): (() => void) =>
      controller.subscribe(listener),
    restore: (): Promise<void> => controller.restore(),
    reset: (): Promise<void> => controller.reset(),
    open: (input: URL, signal?: AbortSignal): Promise<string> => controller.open(input, signal),
    bind: (taskUrl: URL, pageId: string, resourceId?: string): Promise<string | undefined> =>
      controller.bind(taskUrl, pageId, resourceId),
    rememberDirectory: (input: URL, scroll?: number, focus?: string | null): Promise<void> =>
      controller.rememberDirectory(input, scroll, focus),
    forgetAsset: (asset: { pageId: string; resourceId: string }): Promise<void> =>
      controller.forgetAsset(asset),
    dispose: (): void => controller.dispose(),
  };
}
