import { preserveNavigationEntry } from '@metriccanvas/engine/ui/navigation';
import type { RuntimeNavigation, RuntimeReplaceSearchContext } from '@metriccanvas/engine/ui';

const HASH_ROUTE_PATTERN = /^(?<path>#!?\/[^?#]*)(?:\?(?<query>[^#]*))?(?<fragment>#.*)?$/;

interface ParsedHashRoute {
  path: string;
  query: string;
  fragment: string;
}

function parseHashRoute(hash: string): ParsedHashRoute | null {
  const match = HASH_ROUTE_PATTERN.exec(hash);
  if (!match?.groups) {
    return null;
  }
  return {
    path: match.groups.path ?? '',
    query: match.groups.query ?? '',
    fragment: match.groups.fragment ?? '',
  };
}

export interface BrowserSearchURLOptions {
  managedKeys?: readonly string[];
}

function sameSearchParams(left: string, right: string): boolean {
  const leftParams = new URLSearchParams(left);
  const rightParams = new URLSearchParams(right);
  const leftKeys = new Set(leftParams.keys());
  const rightKeys = new Set(rightParams.keys());
  if (leftKeys.size !== rightKeys.size) {
    return false;
  }
  for (const key of leftKeys) {
    const leftValues = leftParams.getAll(key);
    const rightValues = rightParams.getAll(key);
    if (leftValues.length !== rightValues.length) {
      return false;
    }
    if (leftValues.some((value, index): boolean => value !== rightValues[index])) {
      return false;
    }
  }
  return true;
}

/** Semantic URL comparison that ignores pure percent-encoding differences (e.g. `:` vs `%3A`). */
export function sameBrowserURL(leftHref: string, rightHref: string): boolean {
  if (leftHref === rightHref) {
    return true;
  }
  const left = new URL(leftHref);
  const right = new URL(rightHref);
  if (left.origin !== right.origin || left.pathname !== right.pathname) {
    return false;
  }
  if (!sameSearchParams(left.search, right.search)) {
    return false;
  }
  const leftRoute = parseHashRoute(left.hash);
  const rightRoute = parseHashRoute(right.hash);
  if (!leftRoute || !rightRoute) {
    return left.hash === right.hash;
  }
  return (
    leftRoute.path === rightRoute.path &&
    leftRoute.fragment === rightRoute.fragment &&
    sameSearchParams(leftRoute.query, rightRoute.query)
  );
}

function appendUnknownParams(
  target: URLSearchParams,
  source: URLSearchParams,
  managed: ReadonlySet<string>,
  shadowed?: ReadonlySet<string>,
): void {
  for (const [key, value] of source) {
    if (!managed.has(key) && !shadowed?.has(key)) {
      target.append(key, value);
    }
  }
}

/** Preserve where accepted keys lived; new keys belong to the active hash route, when present. */
export function browserSearchURL(
  href: string,
  search: string,
  options?: BrowserSearchURLOptions,
): URL {
  const url = new URL(href);
  const route = parseHashRoute(url.hash);
  const managed = options?.managedKeys === undefined ? undefined : new Set(options.managedKeys);
  const incoming = new URLSearchParams(search);
  // The session contains a historical copy of host parameters. Only page-owned keys can be written.
  if (managed) {
    for (const key of new Set(incoming.keys())) {
      if (!managed.has(key)) {
        incoming.delete(key);
      }
    }
  }
  if (!route) {
    if (managed) {
      appendUnknownParams(incoming, url.searchParams, managed);
    }
    url.search = managed ? incoming.toString() : search;
    return url;
  }
  const outerKeys = new Set(url.searchParams.keys());
  const routeParams = new URLSearchParams(route.query);
  const routeKeys = new Set(routeParams.keys());
  const outer = new URLSearchParams();
  const inner = new URLSearchParams();
  for (const [key, value] of incoming) {
    (outerKeys.has(key) && !routeKeys.has(key) ? outer : inner).append(key, value);
  }
  if (managed) {
    // The hash route owns the complete group when both layers contain the same key.
    appendUnknownParams(outer, url.searchParams, managed, routeKeys);
    appendUnknownParams(inner, routeParams, managed);
  }
  url.search = outer.toString();
  const query = inner.toString();
  url.hash = `${route.path}${query ? `?${query}` : ''}${route.fragment}`;
  return url;
}

/** Embed supplies browser behavior only for the optional address-writing seam. */
export function browserNavigation(
  browser: Window,
  navigation?: RuntimeNavigation,
): RuntimeNavigation {
  return {
    ...navigation,
    replaceSearch:
      navigation?.replaceSearch ??
      ((search: string, context?: RuntimeReplaceSearchContext): void => {
        const next = browserSearchURL(browser.location.href, search, {
          managedKeys: context?.managedKeys,
        });
        if (!sameBrowserURL(next.href, browser.location.href)) {
          preserveNavigationEntry(
            (): void => browser.history.replaceState(browser.history.state, '', next.href),
            browser,
          );
        }
      }),
  };
}
