import { warnRuntimeFallback } from '../../runtime-errors';
import type { AiSummaryGenerationInput } from './input';
import { summaryContent } from '../view/content';
import type { AiSummaryConfig, AiSummarySnapshot } from '../types';

type Subscriber = (snapshot: AiSummarySnapshot) => void;
interface Entry {
  input: AiSummaryGenerationInput;
  state: 'queued' | 'running' | 'complete';
  snapshot: AiSummarySnapshot;
  touched: number;
  listeners: Set<Subscriber>;
}
const pageInvalidators = new WeakMap<AiSummaryTaskSession, (pageId: string) => void>();
export interface AiSummaryTaskSession {
  watch: (input: AiSummaryGenerationInput, listener: Subscriber, retry?: boolean) => () => void;
  dispose: () => void;
}

/** 应用持有；组件取消订阅只释放观察者，不取消生成或删除结果。 */
export function createAiSummaryTaskSession(config: AiSummaryConfig): AiSummaryTaskSession {
  const entries = new Map<string, Entry>();
  const queued = new Map<string, Entry>();
  const lastStarted = new Map<string, number>();
  const throttle = bounded(1000, 0, config.throttleMs);
  const concurrency = bounded(2, 1, config.concurrency);
  const maxEntries = bounded(100, 1, config.maxEntries);
  const ttl = bounded(30 * 60_000, 1, config.ttlMs);
  const running = new Set<Entry>();
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function publish(entry: Entry, snapshot: AiSummarySnapshot): void {
    entry.snapshot = snapshot;
    for (const listener of entry.listeners) {
      notifySummarySubscriber(listener, snapshot);
    }
  }

  function prune(): void {
    const completed = [...entries.values()]
      .filter((entry): boolean => entry.state === 'complete')
      .sort((a, b): number => a.touched - b.touched);
    const now = Date.now();
    for (const [index, entry] of completed.entries()) {
      if (entry.listeners.size) {
        continue;
      }
      if (now - entry.touched > ttl || completed.length - index > maxEntries) {
        entries.delete(entry.input.key);
      }
    }
    const owners = new Set([...entries.values()].map((entry): string => entry.input.owner));
    for (const owner of lastStarted.keys()) {
      if (!owners.has(owner)) {
        lastStarted.delete(owner);
      }
    }
  }

  function complete(entry: Entry, snapshot: AiSummarySnapshot): void {
    if (disposed || entries.get(entry.input.key) !== entry) {
      return;
    }
    entry.state = 'complete';
    entry.touched = Date.now();
    publish(entry, snapshot);
    prune();
  }

  async function generate(entry: Entry): Promise<void> {
    let snapshot: AiSummarySnapshot;
    try {
      const text = await config.generate(
        entry.input.question,
        structuredClone(entry.input.contextInfo),
      );
      snapshot = summaryContent(text);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'AI 总结生成失败';
      snapshot = { status: 'error', error: { message } };
    }
    try {
      complete(entry, snapshot);
    } finally {
      running.delete(entry);
      schedule();
    }
  }

  function start(entry: Entry): void {
    queued.delete(entry.input.owner);
    entry.state = 'running';
    lastStarted.set(entry.input.owner, Date.now());
    running.add(entry);
    void generate(entry);
  }

  function pump(): void {
    timer = undefined;
    if (disposed || running.size >= concurrency) {
      return;
    }
    let delay = Infinity;
    for (const entry of queued.values()) {
      const remaining = (lastStarted.get(entry.input.owner) ?? -Infinity) + throttle - Date.now();
      if (remaining > 0) {
        delay = Math.min(delay, remaining);
        continue;
      }
      start(entry);
      if (running.size >= concurrency) {
        return;
      }
    }
    if (Number.isFinite(delay)) {
      timer = setTimeout(pump, delay);
    }
  }

  function schedule(): void {
    if (disposed) {
      return;
    }
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(pump, 0);
  }

  function supersedeQueued(owner: string, key: string): void {
    const previous = queued.get(owner);
    if (!previous || previous.input.key === key) {
      return;
    }
    queued.delete(owner);
    entries.delete(previous.input.key);
    publish(previous, { status: 'empty' });
  }

  function enqueue(entry: Entry): void {
    supersedeQueued(entry.input.owner, entry.input.key);
    queued.set(entry.input.owner, entry);
    schedule();
  }

  function find(input: AiSummaryGenerationInput, retry: boolean): Entry {
    prune();
    const cached = entries.get(input.key);
    if (cached != null && (!retry || cached.state !== 'complete')) {
      return cached;
    }
    const snapshot = initialSnapshot(retry, input.initialBody);
    const entry: Entry = {
      input: structuredClone(input),
      state: snapshot.status === 'ready' ? 'complete' : 'queued',
      snapshot,
      touched: Date.now(),
      listeners: new Set(),
    };
    entries.set(input.key, entry);
    if (entry.state === 'queued') {
      enqueue(entry);
    }
    return entry;
  }

  function forgetPage(pageId: string): void {
    for (const [key, entry] of entries) {
      if (entry.input.contextInfo.pageId !== pageId) {
        continue;
      }
      entries.delete(key);
      running.delete(entry);
      if (queued.get(entry.input.owner) === entry) {
        queued.delete(entry.input.owner);
      }
      lastStarted.delete(entry.input.owner);
      entry.listeners.clear();
    }
    schedule();
  }

  const session: AiSummaryTaskSession = {
    watch(input, listener, retry = false): () => void {
      if (disposed) {
        notifySummarySubscriber(listener, { status: 'error', error: { message: 'AI 总结会话已关闭' } });
        return (): void => {};
      }
      supersedeQueued(input.owner, input.key);
      const entry = find(input, retry);
      entry.touched = Date.now();
      entry.listeners.add(listener);
      notifySummarySubscriber(listener, entry.snapshot);
      return (): void => {
        entry.listeners.delete(listener);
        prune();
      };
    },
    dispose(): void {
      disposed = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      for (const entry of entries.values()) {
        entry.listeners.clear();
      }
      entries.clear();
      queued.clear();
      lastStarted.clear();
      running.clear();
    },
  };
  pageInvalidators.set(session, forgetPage);
  return session;
}

function notifySummarySubscriber(listener: Subscriber, snapshot: AiSummarySnapshot): void {
  try {
    listener(snapshot);
  } catch (cause) {
    warnRuntimeFallback('AI_SUMMARY_SUBSCRIBER', 'AI 总结订阅方回调抛出异常（已隔离）', cause);
  }
}

function initialSnapshot(retry: boolean, body?: string): AiSummarySnapshot {
  if (!body || retry) {
    return { status: 'loading' };
  }
  try {
    return summaryContent(body);
  } catch {
    return { status: 'loading' };
  }
}

function bounded(fallback: number, minimum: number, value?: number): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.max(minimum, Math.floor(value))
    : fallback;
}

const applicationSessions = new WeakMap<AiSummaryConfig, AiSummaryTaskSession>();
interface OptionalSummaryConfig {
  config?: AiSummaryConfig;
}
/** Authentication termination discards this page's cross-mount results and late work. */
export function invalidateAiSummaryPage(
  config: OptionalSummaryConfig['config'],
  pageId: string,
): void {
  if (!config) {
    return;
  }
  const session = applicationSessions.get(config);
  if (session) {
    pageInvalidators.get(session)?.(pageId);
  }
}
/** 以注入对象为应用会话身份；同一对象跨报表与挂载复用，身份变化应创建新对象。 */
export function aiSummaryTaskSession(config: AiSummaryConfig): AiSummaryTaskSession {
  let session = applicationSessions.get(config);
  if (!session) {
    session = createAiSummaryTaskSession(config);
    applicationSessions.set(config, session);
  }
  return session;
}
