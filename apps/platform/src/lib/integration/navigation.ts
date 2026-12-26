import { preserveNavigationEntry } from '@metriccanvas/engine/ui/navigation';
import type { PlatformRoutingMode } from './contract';
import {
  createMemoryPlatformNavigation,
  runLeaveGuards,
  type LeaveGuard,
  type NavigationOptions,
  type PlatformNavigation,
} from './memory-navigation';
import {
  isPlatformPath,
  navigationTarget,
  normalizeRouteBase,
  platformPath,
  samePlatformRoute,
} from './routes';
export { isPlatformPath, normalizeRouteBase, platformPath } from './routes';
export type { LeaveGuard, NavigationOptions, PlatformNavigation } from './memory-navigation';
export interface PlatformNavigationOptions {
  mode?: PlatformRoutingMode;
  initialPath?: string;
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

function opensExternalTarget(anchor: HTMLAnchorElement): boolean {
  return anchor.hasAttribute('download') || (Boolean(anchor.target) && anchor.target !== '_self');
}

function isStaleCheckpoint(
  from: NavigationOptions['from'],
  currentHref: string,
  currentRevision: number,
): boolean {
  if (!from) {
    return false;
  }
  return from.href !== currentHref || from.revision !== currentRevision;
}

function clickNavigationTarget(event: MouseEvent, currentUrl: URL, base: string): URL | undefined {
  if (!isPlainPrimaryClick(event)) {
    return undefined;
  }
  const anchor = (event.target as Element)?.closest<HTMLAnchorElement>('a[href]');
  if (anchor?.closest('[data-runtime-navigation]')) {
    return undefined;
  }
  if (!anchor || opensExternalTarget(anchor)) {
    return undefined;
  }
  const next = new URL(anchor.href, currentUrl);
  return next.origin === currentUrl.origin && isPlatformPath(next.pathname, base)
    ? next
    : undefined;
}
interface NavigationEntry {
  instance: string;
  index: number;
}

interface PendingRestoration {
  href: string;
  index: number;
  done: () => void;
  promise: Promise<void>;
}

const NAVIGATION_STATE_KEY = '__metriccanvasNavigation';

class BrowserPlatformNavigationController {
  readonly base: string;
  private readonly container: HTMLElement;
  private readonly instance = crypto.randomUUID();
  private index = 0;
  private url: URL;
  private destroyed = false;
  private revision = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private restoration?: PendingRestoration;
  private readonly guards = new Map<LeaveGuard, () => boolean>();
  private readonly listeners = new Set<(nextUrl: URL) => void>();

  constructor(container: HTMLElement, routeBase: string) {
    this.container = container;
    this.base = normalizeRouteBase(routeBase);
    this.url = navigationTarget(new URL(location.href), this.base);
    preserveNavigationEntry((): void => history.replaceState(this.state(), '', this.url));
    this.container.addEventListener('click', this.onClick);
    window.addEventListener('popstate', this.onPopState);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  private state(): { [NAVIGATION_STATE_KEY]: NavigationEntry } {
    return {
      ...history.state,
      [NAVIGATION_STATE_KEY]: { instance: this.instance, index: this.index },
    };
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

  private enqueue(
    action: (current: () => boolean) => Promise<boolean>,
    navOptions: NavigationOptions = {},
  ): Promise<boolean> {
    const intent = ++this.revision;
    const current = (): boolean => {
      if (this.destroyed || intent !== this.revision || navOptions.signal?.aborted) {
        return false;
      }
      return !navOptions.from || navOptions.from.href === this.url.href;
    };
    const result = this.queue.then(async (): Promise<boolean> => {
      if (this.restoration) {
        await this.restoration.promise;
      }
      if (!current()) {
        return false;
      }
      return action(current);
    });
    this.queue = result.catch((): void => {});
    return result;
  }

  navigate = async (target: string | URL, navOptions: NavigationOptions = {}): Promise<boolean> => {
    const input = new URL(target, this.url);
    if (input.origin !== this.url.origin || !isPlatformPath(input.pathname, this.base)) {
      return false;
    }
    if (
      this.destroyed ||
      navOptions.signal?.aborted ||
      isStaleCheckpoint(navOptions.from, this.url.href, this.revision)
    ) {
      return false;
    }
    const next = navigationTarget(input, this.base);
    return this.enqueue(async (current): Promise<boolean> => {
      // Even a same-address intent supersedes older requests, without re-running guards.
      if (next.href === this.url.href && location.href === this.url.href) {
        return false;
      }
      if ((!navOptions.skipLeaveGuard && !(await this.canLeave(next))) || !current()) {
        return false;
      }
      const entry: NavigationEntry | undefined = history.state?.[NAVIGATION_STATE_KEY];
      if (entry?.instance === this.instance) {
        this.index = entry.index;
      }
      if (!navOptions.replaceState) {
        this.index++;
      }
      history[navOptions.replaceState ? 'replaceState' : 'pushState'](this.state(), '', next);
      this.publish(next);
      return true;
    }, navOptions);
  };

  private readonly onClick = (event: MouseEvent): void => {
    const next = clickNavigationTarget(event, this.url, this.base);
    if (!next) {
      return;
    }
    event.preventDefault();
    void this.navigate(next).catch((): void => {});
  };

  private settleRestoration(input: URL, entry?: NavigationEntry): boolean {
    if (!this.restoration) {
      return false;
    }
    const expected =
      input.href === this.restoration.href &&
      entry?.instance === this.instance &&
      entry.index === this.restoration.index;
    this.restoration.done();
    this.restoration = undefined;
    return expected;
  }

  private async runPopTransition(
    input: URL,
    next: URL,
    current: () => boolean,
    entry?: NavigationEntry,
  ): Promise<boolean> {
    const sameRoute =
      next.pathname === this.url.pathname && samePlatformRoute(next, this.url, this.base);
    let allowed = sameRoute;
    if (!sameRoute) {
      try {
        allowed = await this.canLeave(next);
      } catch {
        /* Failed protection cancels the history move too. */
      }
    }
    if (!current() || location.href !== input.href) {
      return false;
    }
    if (allowed) {
      this.index = entry?.instance === this.instance ? entry.index : this.index;
      // Keep foreign entries foreign; inventing our index would make later history.go offsets wrong.
      preserveNavigationEntry((): void => history.replaceState(history.state, '', next));
      this.publish(next);
      return true;
    }
    this.revertPoppedHistory(entry);
    return false;
  }

  private revertPoppedHistory(entry?: NavigationEntry): void {
    if (entry?.instance === this.instance && entry.index !== this.index) {
      let done: () => void = (): void => {};
      const promise = new Promise<void>((resolve): void => {
        done = resolve;
      });
      this.restoration = { href: this.url.href, index: this.index, done, promise };
      history.go(this.index - entry.index);
      return;
    }
    history.replaceState(history.state, '', this.url);
  }

  private readonly onPopState = (): void => {
    if (this.destroyed) {
      return;
    }
    const input = new URL(location.href);
    const entry: NavigationEntry | undefined = history.state?.[NAVIGATION_STATE_KEY];
    if (this.settleRestoration(input, entry)) {
      return;
    }
    if (!isPlatformPath(input.pathname, this.base)) {
      this.revision++;
      return;
    }
    const next = navigationTarget(input, this.base);
    const intent = this.revision + 1;
    void this.enqueue(
      (current): Promise<boolean> => this.runPopTransition(input, next, current, entry),
    ).catch((): void => {
      if (!this.destroyed && intent === this.revision && location.href === input.href) {
        preserveNavigationEntry((): void => history.replaceState(this.state(), '', this.url));
      }
    });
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
    history.replaceState(this.state(), '', next);
  };

  current = (): URL => new URL(this.url);

  checkpoint = (): { href: string; revision: number } => ({
    href: this.url.href,
    revision: this.revision,
  });

  subscribe = (listener: (nextUrl: URL) => void): (() => void) => {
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
    this.restoration?.done();
    this.restoration = undefined;
    this.container.removeEventListener('click', this.onClick);
    window.removeEventListener('popstate', this.onPopState);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    this.listeners.clear();
    this.guards.clear();
  };
}

/** Own only prefix URLs in browser mode, or keep navigation in-memory without touching window.history. */
export function createPlatformNavigation(
  container: HTMLElement,
  routeBase: string,
  options?: PlatformNavigationOptions,
): PlatformNavigation {
  if (options?.mode === 'memory') {
    return createMemoryPlatformNavigation(container, routeBase, options.initialPath);
  }
  const controller = new BrowserPlatformNavigationController(container, routeBase);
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
