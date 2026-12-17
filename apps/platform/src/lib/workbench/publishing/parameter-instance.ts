import { type PageDocument, resolvePageParams } from '@metriccanvas/page';

type ParameterInstanceSession = Pick<
  ParameterInstanceController,
  'subscribe' | 'open' | 'invalidate' | 'close' | 'dispose'
>;

export interface ParameterInstanceRecord {
  ref: string;
  kind: 'instance';
  expiresAt: number;
  binding: { contextRef: string; actorId: string; workspaceId: string; pageId: string };
  payload: { document: PageDocument };
}

export interface ParameterInstancePort {
  /** Host rechecks current identity, turn, record integrity and expiry before returning. */
  read: (contextRef: string, instanceRef: string, signal: AbortSignal) => Promise<ParameterInstanceRecord>;
}

export interface ParameterInstanceScope {
  contextRef: string;
  actorId: string;
  workspaceId: string;
  pageId: string;
  sourceKey: string;
}

export interface ParameterInstanceState {
  document: PageDocument | null;
  error: string;
  loading: boolean;
}

export interface ParameterInstanceSessionOptions {
  port: ParameterInstancePort;
  clock?: () => number;
  scope: () => ParameterInstanceScope;
}

const BINDING_KEYS = ['contextRef', 'actorId', 'workspaceId', 'pageId'] as const;

function hasCompleteScope(scope: ParameterInstanceScope): boolean {
  return Boolean(scope.contextRef && scope.actorId && scope.workspaceId && scope.pageId);
}

function isValidInstanceRecord(
  record: ParameterInstanceRecord,
  instanceRef: string,
  scope: ParameterInstanceScope,
  nowSeconds: number,
): boolean {
  const validMeta =
    record.ref === instanceRef &&
    record.kind === 'instance' &&
    Number.isFinite(record.expiresAt) &&
    record.expiresAt > nowSeconds;
  const bindingMatched = BINDING_KEYS.every((key): boolean => record.binding[key] === scope[key]);
  return validMeta && bindingMatched && record.payload.document.id === scope.pageId;
}

class ParameterInstanceController {
  private readonly options: ParameterInstanceSessionOptions;
  private readonly clock: () => number;
  private readonly listeners = new Set<(value: ParameterInstanceState) => void>();
  private generation = 0;
  private key = '';
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private state: ParameterInstanceState = { document: null, error: '', loading: false };

  constructor(options: ParameterInstanceSessionOptions) {
    this.options = options;
    this.clock = options.clock ?? ((): number => Date.now() / 1000);
  }

  private emit(next: ParameterInstanceState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private clear(): void {
    this.generation++;
    this.controller?.abort();
    clearTimeout(this.timer ?? undefined);
  }

  private scopeKey(): string {
    return JSON.stringify(this.options.scope());
  }

  subscribe(listener: (value: ParameterInstanceState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  async open(instanceRef: string): Promise<void> {
    this.clear();
    const turn = this.generation;
    this.controller = new AbortController();
    this.emit({ document: null, error: '', loading: true });
    try {
      const scope = this.options.scope();
      this.key = this.scopeKey();
      if (!hasCompleteScope(scope)) {
        throw Error('运行上下文不可用');
      }
      const record = await this.options.port.read(scope.contextRef, instanceRef, this.controller.signal);
      if (turn !== this.generation) {
        return;
      }
      if (
        this.key !== this.scopeKey() ||
        !isValidInstanceRecord(record, instanceRef, scope, this.clock())
      ) {
        throw Error('运行产物已失效或与当前页面不匹配');
      }
      const result = resolvePageParams(record.payload.document);
      if (!result.ok) {
        throw Error('运行产物参数不完整或非法');
      }
      this.emit({ document: result.document, error: '', loading: false });
      const ttlMs = Math.min(2147483647, (record.expiresAt - this.clock()) * 1000);
      this.timer = setTimeout((): void => {
        this.clear();
        this.emit({ document: null, error: '运行产物已过期，请重新赋值运行', loading: false });
      }, ttlMs);
    } catch {
      if (turn === this.generation) {
        this.emit({
          document: null,
          error: '无法打开运行产物，请核对当前上下文或重新赋值',
          loading: false,
        });
      }
    }
  }

  invalidate(): void {
    if (!this.key) {
      return;
    }
    try {
      if (this.key === this.scopeKey()) {
        return;
      }
    } catch {
      /* unavailable scope invalidates */
    }
    this.clear();
    this.emit({ document: null, error: '来源已改变，请重新赋值运行', loading: false });
  }

  close(): void {
    this.clear();
    this.key = '';
    this.emit({ document: null, error: '', loading: false });
  }

  dispose(): void {
    this.clear();
    this.listeners.clear();
  }
}

/** Temporary presentation only: deliberately has no coordinator/save dependency. */
export function createParameterInstanceSession(
  options: ParameterInstanceSessionOptions,
): ParameterInstanceSession {
  const controller = new ParameterInstanceController(options);
  return {
    subscribe: (listener: (value: ParameterInstanceState) => void): (() => void) =>
      controller.subscribe(listener),
    open: (instanceRef: string): Promise<void> => controller.open(instanceRef),
    invalidate: (): void => controller.invalidate(),
    close: (): void => controller.close(),
    dispose: (): void => controller.dispose(),
  };
}
