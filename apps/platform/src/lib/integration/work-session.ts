import { platformPath, resolvePlatformRoute } from './routes';
import { emitPlatformDiagnostic } from '../platform-diagnostics';

export interface WorkSessionState {
  currentUrl: string | null;
  directory: string;
  scroll: number;
  focus: string | null;
}

export interface WorkSessionOptions {
  base: string;
  origin: string;
}

function createEmptySessionState(base: string): WorkSessionState {
  return {
    currentUrl: null,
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

class WorkSessionController {
  private readonly base: string;
  private readonly origin: string;
  private readonly listeners = new Set<(value: WorkSessionState) => void>();
  private disposed = false;
  private state: WorkSessionState;

  constructor(options: WorkSessionOptions) {
    this.base = options.base;
    this.origin = options.origin;
    this.state = createEmptySessionState(options.base);
  }

  snapshot(): WorkSessionState {
    return { ...this.state };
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

  subscribe(listener: (value: WorkSessionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  rememberCreate(input: URL): void {
    if (this.disposed) {
      return;
    }
    const { url, route } = parseSessionUrl(input, this.origin, this.base);
    if (route.kind !== 'create' || route.newTask) {
      return;
    }
    const hasIdentity = Boolean(
      route.resourceId ?? route.pageId ?? route.taskId ?? route.sessionId,
    );
    if (!hasIdentity) {
      return;
    }
    url.searchParams.delete('info');
    url.searchParams.sort();
    const nextUrl = `${url.pathname}${url.search}`;
    if (this.state.currentUrl === nextUrl) {
      return;
    }
    this.state = { ...this.state, currentUrl: nextUrl };
    this.emit();
  }

  rememberDirectory(input: URL, scroll = 0, focus: string | null = null): void {
    if (this.disposed) {
      return;
    }
    const { url, route } = parseSessionUrl(input, this.origin, this.base);
    if (route.kind !== 'management') {
      throw Error('目录返回目标无效。');
    }
    this.state = {
      ...this.state,
      directory: `${url.pathname}${url.search}`,
      scroll: Math.max(0, scroll),
      focus,
    };
    this.emit();
  }

  forgetAsset(asset: { pageId: string; resourceId: string }): void {
    if (this.disposed || !this.state.currentUrl) {
      return;
    }
    const { route } = parseSessionUrl(this.state.currentUrl, this.origin, this.base);
    if (route.kind !== 'create') {
      return;
    }
    const matches = route.resourceId
      ? route.resourceId === asset.resourceId
      : route.pageId === asset.pageId;
    if (!matches) {
      return;
    }
    this.state = { ...this.state, currentUrl: null };
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}

export type WorkSession = Pick<
  WorkSessionController,
  'snapshot' | 'subscribe' | 'rememberCreate' | 'rememberDirectory' | 'forgetAsset' | 'dispose'
>;

/** Pure in-memory navigation memory for the last /create URL and /manage directory position. */
export function createWorkSession(options: WorkSessionOptions): WorkSession {
  const controller = new WorkSessionController(options);
  return {
    snapshot: (): WorkSessionState => controller.snapshot(),
    subscribe: (listener: (value: WorkSessionState) => void): (() => void) =>
      controller.subscribe(listener),
    rememberCreate: (input: URL): void => controller.rememberCreate(input),
    rememberDirectory: (input: URL, scroll?: number, focus?: string | null): void =>
      controller.rememberDirectory(input, scroll, focus),
    forgetAsset: (asset: { pageId: string; resourceId: string }): void =>
      controller.forgetAsset(asset),
    dispose: (): void => controller.dispose(),
  };
}
