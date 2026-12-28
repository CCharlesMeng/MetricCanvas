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
  const trimmedPath = initialPath?.trim() ?? '';
  const raw = trimmedPath.length > 0 ? trimmedPath : CREATE_PATH;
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

class MemoryPlatformNavigationController {
  readonly base: string;
  private readonly container: HTMLElement;
  private url: URL;
  private destroyed = false;
  private revision = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly guards = new Map<LeaveGuard, () => boolean>();
  private readonly listeners = new Set<(next: URL) => void>();

  constructor(container: HTMLElement, routeBase: string, initialPath?: string) {
    this.container = container;
    this.base = normalizeRouteBase(routeBase);
    this.url = resolveInitialMemoryUrl(this.base, resolveOrigin(), initialPath);
    this.container.addEventListener('click', this.onClick);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  canLeave = (destination?: URL): boolean | Promise<boolean> => {
    return runLeaveGuards(this.guards.keys(), destination);
  };

  private publish(next: URL): void {
    this.url = next;
    for (const listener of this.listeners) {
      listener(new URL(this.url));
    }
  }

  private resolveTarget(target: string | URL): URL | null {
    const input = new URL(target, this.url);
    if (input.origin !== this.url.origin) {
      return null;
    }
    if (!isPlatformPath(input.pathname, this.base)) {
      if (typeof target === 'string' && target.startsWith('/')) {
        input.pathname = platformPath(this.base, input.pathname);
      } else {
        return null;
      }
    }
    return navigationTarget(input, this.base);
  }

  navigate = (target: string | URL, options: NavigationOptions = {}): Promise<boolean> => {
    if (this.destroyed || options.signal?.aborted) {
      return Promise.resolve(false);
    }
    if (
      options.from &&
      (options.from.href !== this.url.href || options.from.revision !== this.revision)
    ) {
      return Promise.resolve(false);
    }
    const next = this.resolveTarget(target);
    if (!next) {
      return Promise.resolve(false);
    }
    const intent = ++this.revision;
    const isCurrent = (): boolean => {
      if (this.destroyed || intent !== this.revision || options.signal?.aborted) {
        return false;
      }
      return !options.from || options.from.href === this.url.href;
    };
    const result = this.queue.then(async (): Promise<boolean> => {
      if (!isCurrent() || next.href === this.url.href) {
        return false;
      }
      if ((!options.skipLeaveGuard && !(await this.canLeave(next))) || !isCurrent()) {
        return false;
      }
      this.publish(next);
      return true;
    });
    this.queue = result.catch((): void => {});
    return result;
  };

  private readonly onClick = (event: MouseEvent): void => {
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
    const next = new URL(anchor.href, this.url);
    if (next.origin !== this.url.origin || !isPlatformPath(next.pathname, this.base)) {
      return;
    }
    event.preventDefault();
    void this.navigate(next).catch((): void => {});
  };

  private readonly onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if ([...this.guards.values()].some((dirty): boolean => dirty())) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  resolve = (path: string, params?: { pageId: string }): string =>
    platformPath(this.base, path, params);

  replaceSearch = (search: string): void => {
    if (this.destroyed) {
      return;
    }
    const next = new URL(this.url);
    next.search = search;
    this.url = next;
    this.revision++;
  };

  current = (): URL => new URL(this.url);

  checkpoint = (): { href: string; revision: number } => ({
    href: this.url.href,
    revision: this.revision,
  });

  subscribe = (listener: (next: URL) => void): (() => void) => {
    this.listeners.add(listener);
    listener(new URL(this.url));
    return (): void => {
      this.listeners.delete(listener);
    };
  };

  registerGuard = (guard: LeaveGuard, dirty: () => boolean = (): true => true): (() => void) => {
    this.guards.set(guard, dirty);
    return (): void => {
      this.guards.delete(guard);
    };
  };

  destroy = (): void => {
    this.destroyed = true;
    this.revision++;
    this.container.removeEventListener('click', this.onClick);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    this.listeners.clear();
    this.guards.clear();
  };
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
  const controller = new MemoryPlatformNavigationController(container, routeBase, initialPath);
  return {
    base: controller.base,
    resolve: controller.resolve,
    navigate: controller.navigate,
    canLeave: controller.canLeave,
    replaceSearch: controller.replaceSearch,
    current: controller.current,
    checkpoint: controller.checkpoint,
    subscribe: controller.subscribe,
    registerGuard: controller.registerGuard,
    destroy: controller.destroy,
  };
}
