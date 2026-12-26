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

class AiSummarySessionController {
  private readonly entries = new Map<string, Entry>();
  private readonly queued = new Map<string, Entry>();
  private readonly lastStarted = new Map<string, number>();
  private readonly running = new Set<Entry>();
  private readonly throttle: number;
  private readonly concurrency: number;
  private readonly maxEntries: number;
  private readonly ttl: number;
  private disposed = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly config: AiSummaryConfig) {
    this.throttle = bounded(1000, 0, config.throttleMs);
    this.concurrency = bounded(2, 1, config.concurrency);
    this.maxEntries = bounded(100, 1, config.maxEntries);
    this.ttl = bounded(30 * 60_000, 1, config.ttlMs);
  }

  private publish(entry: Entry, snapshot: AiSummarySnapshot): void {
    entry.snapshot = snapshot;
    for (const listener of entry.listeners) {
      notifySummarySubscriber(listener, snapshot);
    }
  }

  private prune(): void {
    const completed = [...this.entries.values()]
      .filter((entry): boolean => entry.state === 'complete')
      .sort((a, b): number => a.touched - b.touched);
    const now = Date.now();
    for (const [index, entry] of completed.entries()) {
      if (entry.listeners.size) {
        continue;
      }
      if (now - entry.touched > this.ttl || completed.length - index > this.maxEntries) {
        this.entries.delete(entry.input.key);
      }
    }
    const owners = new Set([...this.entries.values()].map((entry): string => entry.input.owner));
    for (const owner of this.lastStarted.keys()) {
      if (!owners.has(owner)) {
        this.lastStarted.delete(owner);
      }
    }
  }

  private complete(entry: Entry, snapshot: AiSummarySnapshot): void {
    if (this.disposed || this.entries.get(entry.input.key) !== entry) {
      return;
    }
    entry.state = 'complete';
    entry.touched = Date.now();
    this.publish(entry, snapshot);
    this.prune();
  }

  private async generate(entry: Entry): Promise<void> {
    let snapshot: AiSummarySnapshot;
    try {
      const text = await this.config.generate(
        entry.input.question,
        structuredClone(entry.input.contextInfo),
      );
      snapshot = summaryContent(text);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'AI 总结生成失败';
      snapshot = { status: 'error', error: { message } };
    }
    try {
      this.complete(entry, snapshot);
    } finally {
      this.running.delete(entry);
      this.schedule();
    }
  }

  private start(entry: Entry): void {
    this.queued.delete(entry.input.owner);
    entry.state = 'running';
    this.lastStarted.set(entry.input.owner, Date.now());
    this.running.add(entry);
    void this.generate(entry);
  }

  private pump(): void {
    this.timer = undefined;
    if (this.disposed || this.running.size >= this.concurrency) {
      return;
    }
    let delay = Infinity;
    for (const entry of this.queued.values()) {
      const remaining =
        (this.lastStarted.get(entry.input.owner) ?? -Infinity) + this.throttle - Date.now();
      if (remaining > 0) {
        delay = Math.min(delay, remaining);
        continue;
      }
      this.start(entry);
      if (this.running.size >= this.concurrency) {
        return;
      }
    }
    if (Number.isFinite(delay)) {
      this.timer = setTimeout((): void => this.pump(), delay);
    }
  }

  private schedule(): void {
    if (this.disposed) {
      return;
    }
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout((): void => this.pump(), 0);
  }

  private supersedeQueued(owner: string, key: string): void {
    const previous = this.queued.get(owner);
    if (!previous || previous.input.key === key) {
      return;
    }
    this.queued.delete(owner);
    this.entries.delete(previous.input.key);
    this.publish(previous, { status: 'empty' });
  }

  private enqueue(entry: Entry): void {
    this.supersedeQueued(entry.input.owner, entry.input.key);
    this.queued.set(entry.input.owner, entry);
    this.schedule();
  }

  private find(input: AiSummaryGenerationInput, retry: boolean): Entry {
    this.prune();
    const cached = this.entries.get(input.key);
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
    this.entries.set(input.key, entry);
    if (entry.state === 'queued') {
      this.enqueue(entry);
    }
    return entry;
  }

  forgetPage(pageId: string): void {
    for (const [key, entry] of this.entries) {
      if (entry.input.contextInfo.pageId !== pageId) {
        continue;
      }
      this.entries.delete(key);
      this.running.delete(entry);
      if (this.queued.get(entry.input.owner) === entry) {
        this.queued.delete(entry.input.owner);
      }
      this.lastStarted.delete(entry.input.owner);
      entry.listeners.clear();
    }
    this.schedule();
  }

  watch(input: AiSummaryGenerationInput, listener: Subscriber, retry = false): () => void {
    if (this.disposed) {
      notifySummarySubscriber(listener, {
        status: 'error',
        error: { message: 'AI 总结会话已关闭' },
      });
      return (): void => {};
    }
    this.supersedeQueued(input.owner, input.key);
    const entry = this.find(input, retry);
    entry.touched = Date.now();
    entry.listeners.add(listener);
    notifySummarySubscriber(listener, entry.snapshot);
    return (): void => {
      entry.listeners.delete(listener);
      this.prune();
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    for (const entry of this.entries.values()) {
      entry.listeners.clear();
    }
    this.entries.clear();
    this.queued.clear();
    this.lastStarted.clear();
    this.running.clear();
  }
}

/** 应用持有；组件取消订阅只释放观察者，不取消生成或删除结果。 */
export function createAiSummaryTaskSession(config: AiSummaryConfig): AiSummaryTaskSession {
  const controller = new AiSummarySessionController(config);
  const session: AiSummaryTaskSession = {
    watch: (input, listener, retry = false): (() => void) =>
      controller.watch(input, listener, retry),
    dispose: (): void => controller.dispose(),
  };
  pageInvalidators.set(session, (pageId): void => controller.forgetPage(pageId));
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
