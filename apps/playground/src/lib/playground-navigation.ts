import { type NavigationInputContract, projectNavigationInputs } from '@metriccanvas/engine';
import type { RuntimeNavigation } from '@metriccanvas/engine/ui';
import type { BrowserDrillReturn } from '@metriccanvas/engine/ui';

interface PreviewPages {
  has: (pageId: string) => boolean;
  load: (pageId: string) => Promise<unknown>;
}

interface PreviewNavigationOptions {
  returns?: BrowserDrillReturn;
  rememberSource?: boolean;
  routeBase?: string;
  baseURL: () => string;
  visit: (href: string, replace?: true) => void | Promise<void>;
  onReturnChange?: () => void;
  onNavigationError?: (error: unknown) => void;
}

function emitNavigationError(error: unknown, onError?: (error: unknown) => void): void {
  if (onError) {
    onError(error);
    return;
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('metriccanvas:navigation-error', {
        detail: {
          code: 'NAVIGATION_ERROR',
          message: error instanceof Error ? error.message : String(error),
        },
      }),
    );
  }
}

type LocalTarget =
  | { kind: 'native'; href: string }
  | { kind: 'page'; href: string; pageId: string }
  | { kind: 'missing'; href: string };

/** Development-only routing: a URL's final path segment must exactly match a page filename/ID. */
export function resolvePlaygroundTarget(
  href: string,
  baseURL: string,
  pages: PreviewPages,
  routeBase = '/pages',
): LocalTarget {
  const url = new URL(href, baseURL);
  if (href.startsWith('#') || !['http:', 'https:'].includes(url.protocol)) {
    return { kind: 'native', href };
  }
  const segment = url.pathname.split('/').filter(Boolean).at(-1) ?? '';
  let pageId: string;
  try {
    pageId = decodeURIComponent(segment);
  } catch {
    return missingTarget(url);
  }
  if (!pages.has(pageId)) {
    return missingTarget(url);
  }
  return {
    kind: 'page',
    pageId,
    href: `${routeBase}/${encodeURIComponent(pageId)}${url.search}${url.hash}`,
  };
}

function missingTarget(url: URL): LocalTarget {
  return { kind: 'missing', href: `/navigation-target?href=${encodeURIComponent(url.href)}` };
}

export function createPlaygroundNavigation(
  pages: PreviewPages,
  options: PreviewNavigationOptions,
): RuntimeNavigation {
  const routeBase = options.routeBase ?? '/pages';
  return {
    resolveHref(href): string {
      return resolvePlaygroundTarget(href, options.baseURL(), pages, routeBase).href;
    },
    async resolveTargetInputs(href, { signal }): Promise<NavigationInputContract | undefined> {
      const target = resolvePlaygroundTarget(href, options.baseURL(), pages, routeBase);
      if (target.kind !== 'page' || signal.aborted) {
        return undefined;
      }
      const document = await pages.load(target.pageId);
      if (signal.aborted) {
        return undefined;
      }
      return projectNavigationInputs(document);
    },
    navigate(target): boolean {
      if (target.href.startsWith('#')) {
        return false;
      }
      const base = new URL(options.baseURL());
      const url = new URL(target.href, base);
      if (url.origin !== base.origin) {
        return false;
      }
      const match = /^\/pages\/(?:[^/]+)$/.exec(url.pathname);
      if (!match && url.pathname !== '/navigation-target') {
        return false;
      }
      const href = `${url.pathname}${url.search}${url.hash}`;
      if (target.replace) {
        void options.visit(href, true);
        return true;
      }
      if (options.returns && options.rememberSource && match) {
        void options.returns
          .navigate(href, target.sourcePageId, async (value): Promise<void> => {
            await options.visit(value);
          })
          .then(options.onReturnChange)
          .catch((error: unknown): void => emitNavigationError(error, options.onNavigationError));
      } else {
        void options.visit(href);
      }
      return true;
    },
  };
}
