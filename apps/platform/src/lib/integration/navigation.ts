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
/** Own only prefix URLs in browser mode, or keep navigation in-memory without touching window.history. */
export function createPlatformNavigation(
  container: HTMLElement,
  routeBase: string,
  options?: PlatformNavigationOptions,
): PlatformNavigation {
  if (options?.mode === 'memory') {
    return createMemoryPlatformNavigation(container, routeBase, options.initialPath);
  }
  const base = normalizeRouteBase(routeBase);
  const stateKey = '__metriccanvasNavigation';
  const instance = crypto.randomUUID();
  let index = 0;
  let url = navigationTarget(new URL(location.href), base);
  let destroyed = false;
  let revision = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let restoration:
    | { href: string; index: number; done: () => void; promise: Promise<void> }
    | undefined;
  const guards = new Map<LeaveGuard, () => boolean>();
  const listeners = new Set<(nextUrl: URL) => void>();
  interface NavigationEntry {
    instance: string;
    index: number;
  }
  const state = (): { [stateKey]: NavigationEntry } => ({
    ...history.state,
    [stateKey]: { instance, index },
  });
  preserveNavigationEntry((): void => history.replaceState(state(), '', url));
  const canLeave = (destination?: URL): boolean | Promise<boolean> => runLeaveGuards(guards.keys(), destination);
  function publish(next: URL): void {
    url = next;
    for (const listener of listeners) {
      listener(new URL(url));
    }
  }
  function enqueue(
    action: (current: () => boolean) => Promise<boolean>,
    navOptions: NavigationOptions = {},
  ): Promise<boolean> {
    const intent = ++revision;
    const current = (): boolean => {
      if (destroyed || intent !== revision || navOptions.signal?.aborted) {
        return false;
      }
      return !navOptions.from || navOptions.from.href === url.href;
    };
    const result = queue.then(async (): Promise<boolean> => {
      if (restoration) {
        await restoration.promise;
      }
      if (!current()) {
        return false;
      }
      return action(current);
    });
    queue = result.catch((): void => {});
    return result;
  }
  async function navigate(
    target: string | URL,
    navOptions: NavigationOptions = {},
  ): Promise<boolean> {
    const input = new URL(target, url);
    if (input.origin !== url.origin || !isPlatformPath(input.pathname, base)) {
      return false;
    }
    if (
      destroyed ||
      navOptions.signal?.aborted ||
      isStaleCheckpoint(navOptions.from, url.href, revision)
    ) {
      return false;
    }
    const next = navigationTarget(input, base);
    return enqueue(async (current): Promise<boolean> => {
      // Even a same-address intent supersedes older requests, without re-running guards.
      if (next.href === url.href && location.href === url.href) {
        return false;
      }
      if ((!navOptions.skipLeaveGuard && !(await canLeave(next))) || !current()) {
        return false;
      }
      const entry: NavigationEntry | undefined = history.state?.[stateKey];
      if (entry?.instance === instance) {
        index = entry.index;
      }
      if (!navOptions.replaceState) {
        index++;
      }
      history[navOptions.replaceState ? 'replaceState' : 'pushState'](state(), '', next);
      publish(next);
      return true;
    }, navOptions);
  }
  const click = (event: MouseEvent): void => {
    const next = clickNavigationTarget(event, url, base);
    if (!next) {
      return;
    }
    event.preventDefault();
    void navigate(next).catch((): void => {});
  };
  const pop = (): void => {
    if (destroyed) {
      return;
    }
    const input = new URL(location.href);
    const entry: NavigationEntry | undefined = history.state?.[stateKey];
    if (restoration) {
      const expected =
        input.href === restoration.href &&
        entry?.instance === instance &&
        entry.index === restoration.index;
      restoration.done();
      restoration = undefined;
      if (expected) {
        return;
      }
    }
    if (!isPlatformPath(input.pathname, base)) {
      revision++;
      return;
    }
    const next = navigationTarget(input, base);
    const intent = revision + 1;
    void enqueue(async (current): Promise<boolean> => {
      const sameRoute = next.pathname === url.pathname && samePlatformRoute(next, url, base);
      let allowed = sameRoute;
      if (!sameRoute) {
        try {
          allowed = await canLeave(next);
        } catch {
          /* Failed protection cancels the history move too. */
        }
      }
      if (!current() || location.href !== input.href) {
        return false;
      }
      if (allowed) {
        index = entry?.instance === instance ? entry.index : index;
        // Keep foreign entries foreign; inventing our index would make later history.go offsets wrong.
        preserveNavigationEntry((): void => history.replaceState(history.state, '', next));
        publish(next);
        return true;
      }
      if (entry?.instance === instance && entry.index !== index) {
        let done: () => void = (): void => {};
        const promise = new Promise<void>((resolve): void => {
          done = resolve;
        });
        restoration = { href: url.href, index, done, promise };
        history.go(index - entry.index);
      } else {
        history.replaceState(history.state, '', url);
      }
      return false;
    }).catch((): void => {
      if (!destroyed && intent === revision && location.href === input.href) {
        preserveNavigationEntry((): void => history.replaceState(state(), '', url));
      }
    });
  };
  const unload = (event: BeforeUnloadEvent): void => {
    if ([...guards.values()].some((dirty): boolean => dirty())) {
      event.preventDefault();
      event.returnValue = '';
    }
  };
  container.addEventListener('click', click);
  window.addEventListener('popstate', pop);
  window.addEventListener('beforeunload', unload);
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
      history.replaceState(state(), '', next);
    },
    current: (): URL => new URL(url),
    checkpoint: (): { href: string; revision: number } => ({ href: url.href, revision }),
    subscribe(listener: (nextUrl: URL) => void): () => void {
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
      restoration?.done();
      restoration = undefined;
      container.removeEventListener('click', click);
      window.removeEventListener('popstate', pop);
      window.removeEventListener('beforeunload', unload);
      listeners.clear();
      guards.clear();
    },
  };
}
