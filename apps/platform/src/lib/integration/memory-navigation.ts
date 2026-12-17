import {
  CREATE_PATH,
  isPlatformPath,
  navigationTarget,
  normalizeRouteBase,
  platformPath,
} from './routes';

export type LeaveGuard = (destination?: URL) => boolean | Promise<boolean>;
export interface NavigationOptions {
  replaceState?: boolean;
  skipLeaveGuard?: boolean;
  signal?: AbortSignal;
  from?: { href: string; revision: number };
}

export interface PlatformNavigation {
  base: string;
  resolve: (path: string, params?: { pageId: string }) => string;
  navigate: (target: string | URL, options?: NavigationOptions) => Promise<boolean>;
  canLeave: (destination?: URL) => boolean | Promise<boolean>;
  replaceSearch: (search: string) => void;
  current: () => URL;
  checkpoint: () => { href: string; revision: number };
  subscribe: (listener: (url: URL) => void) => () => void;
  registerGuard: (guard: LeaveGuard, dirty?: () => boolean) => () => void;
  destroy: () => void;
}

function resolveOrigin(): string {
  if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
    return location.origin;
  }
  return 'https://metriccanvas.local';
}

function resolveInitialMemoryUrl(base: string, origin: string, initialPath?: string): URL {
  const raw = initialPath?.trim() || CREATE_PATH;
  const candidate = new URL(raw, origin);
  if (candidate.origin !== origin) {
    throw Error('initialPath 必须是站内相对路径。');
  }
  if (!isPlatformPath(candidate.pathname, base)) {
    const normalized = candidate.pathname.startsWith('/')
      ? candidate.pathname
      : `/${candidate.pathname}`;
    candidate.pathname = platformPath(base, normalized);
  }
  return navigationTarget(candidate, base);
}

export function runLeaveGuards(
  guards: Iterable<LeaveGuard>,
  destination?: URL,
): boolean | Promise<boolean> {
  const checks = [...guards];
  function check(position: number): boolean | Promise<boolean> {
    if (position === checks.length) {
      return true;
    }
    const result = checks[position](destination);
    return typeof result === 'boolean'
      ? result && check(position + 1)
      : result.then((allowed): boolean | Promise<boolean> => allowed && check(position + 1));
  }
  return check(0);
}

function hasModifierKey(event: MouseEvent): boolean {
  if (event.metaKey || event.ctrlKey) {
    return true;
  }
  return event.shiftKey || event.altKey;
}

function isPlainPrimaryClick(event: MouseEvent): boolean {
  return !event.defaultPrevented && event.button === 0 && !hasModifierKey(event);
}

/**
 * In-memory navigation for embedded workbench instances.
 * Never mutates `window.history` or subscribes to `popstate`, avoiding collisions with host routers (e.g. Angular Router).
 */
export function createMemoryPlatformNavigation(
  container: HTMLElement,
  routeBase: string,
  initialPath?: string,
): PlatformNavigation {
  const base = normalizeRouteBase(routeBase);
  const origin = resolveOrigin();
  let url = resolveInitialMemoryUrl(base, origin, initialPath);
  let destroyed = false;
  let revision = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const guards = new Map<LeaveGuard, () => boolean>();
  const listeners = new Set<(next: URL) => void>();

  function canLeave(destination?: URL): boolean | Promise<boolean> {
    return runLeaveGuards(guards.keys(), destination);
  }

  function publish(next: URL): void {
    url = next;
    for (const listener of listeners) {
      listener(new URL(url));
    }
  }

  function resolveTarget(target: string | URL): URL | null {
    const input = new URL(target, url);
    if (input.origin !== url.origin) {
      return null;
    }
    if (!isPlatformPath(input.pathname, base)) {
      if (typeof target === 'string' && target.startsWith('/')) {
        input.pathname = platformPath(base, input.pathname);
      } else {
        return null;
      }
    }
    return navigationTarget(input, base);
  }

  function navigate(target: string | URL, options: NavigationOptions = {}): Promise<boolean> {
    if (destroyed || options.signal?.aborted) {
      return Promise.resolve(false);
    }
    if (options.from && (options.from.href !== url.href || options.from.revision !== revision)) {
      return Promise.resolve(false);
    }
    const next = resolveTarget(target);
    if (!next) {
      return Promise.resolve(false);
    }
    const intent = ++revision;
    const isCurrent = (): boolean => {
      if (destroyed || intent !== revision || options.signal?.aborted) {
        return false;
      }
      return !options.from || options.from.href === url.href;
    };
    const result = queue.then(async (): Promise<boolean> => {
      if (!isCurrent()) {
        return false;
      }
      if (next.href === url.href) {
        return false;
      }
      if ((!options.skipLeaveGuard && !(await canLeave(next))) || !isCurrent()) {
        return false;
      }
      publish(next);
      return true;
    });
    queue = result.catch((): void => {});
    return result;
  }

  const onClick = (event: MouseEvent): void => {
    if (!isPlainPrimaryClick(event)) {
      return;
    }
    const anchor = (event.target as Element)?.closest<HTMLAnchorElement>('a[href]');
    if (!anchor || anchor.closest('[data-runtime-navigation]')) {
      return;
    }
    if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) {
      return;
    }
    const next = new URL(anchor.href, url);
    if (next.origin !== url.origin || !isPlatformPath(next.pathname, base)) {
      return;
    }
    event.preventDefault();
    void navigate(next).catch((): void => {});
  };

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if ([...guards.values()].some((dirty): boolean => dirty())) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  container.addEventListener('click', onClick);
  window.addEventListener('beforeunload', onBeforeUnload);

  return {
    base,
    resolve: (path: string, params?: { pageId: string }): string => platformPath(base, path, params),
    navigate,
    canLeave,
    replaceSearch(search: string): void {
      if (destroyed) {
        return;
      }
      const next = new URL(url);
      next.search = search;
      url = next;
      revision++;
    },
    current: (): URL => new URL(url),
    checkpoint: (): { href: string; revision: number } => ({ href: url.href, revision }),
    subscribe(listener: (next: URL) => void): () => void {
      listeners.add(listener);
      listener(new URL(url));
      return (): void => {
        listeners.delete(listener);
      };
    },
    registerGuard(guard: LeaveGuard, dirty: () => boolean = (): true => true): () => void {
      guards.set(guard, dirty);
      return (): void => {
        guards.delete(guard);
      };
    },
    destroy(): void {
      destroyed = true;
      revision++;
      container.removeEventListener('click', onClick);
      window.removeEventListener('beforeunload', onBeforeUnload);
      listeners.clear();
      guards.clear();
    },
  };
}
