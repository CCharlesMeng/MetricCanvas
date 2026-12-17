import type { RuntimeNavigation } from '@metriccanvas/engine/ui';
import { projectNavigationInputs, type NavigationInputContract } from '@metriccanvas/engine';
import { preserveNavigationEntry } from '@metriccanvas/engine/ui/navigation';
import { platformPath } from './routes';
import { emitPlatformDiagnostic } from '../platform-diagnostics';
import type { PlatformServices } from './services';
/** Page reading passes explicit URL inputs only; no view-state storage or restoration. */
export function createReadingRuntimeNavigation(
  services: Pick<PlatformServices, 'navigation' | 'pageAssets'>,
): RuntimeNavigation {
  const { navigation, pageAssets } = services;
  function target(href: string): { url: URL; pageId: string } | undefined {
    const url = new URL(href, navigation.current());
    if (url.origin !== navigation.current().origin) {
      return undefined;
    }
    const canonical = /^\/pages\/(?<pageId>[^/]+)$/.exec(url.pathname);
    const prefix = platformPath(navigation.base, '/manage/pages/');
    const id =
      canonical?.groups?.pageId ??
      (url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : undefined);
    if (!id || id.includes('/')) {
      return undefined;
    }
    const pageId = decodeURIComponent(id);
    if (!pageId.trim()) {
      return undefined;
    }
    return { url, pageId };
  }
  function resolveHref(href: string): string {
    const found = target(href);
    if (!found) {
      return href;
    }
    const { url, pageId } = found;
    url.pathname = platformPath(navigation.base, '/manage/pages/[pageId]', { pageId });
    return url.href;
  }
  return {
    resolveHref,
    async resolveTargetInputs(href, { signal }): Promise<NavigationInputContract | undefined> {
      const found = target(href);
      if (!found) {
        return undefined;
      }
      const ref = await pageAssets.resolve(found.pageId, signal);
      const revision = await pageAssets.read(ref, signal);
      if (signal.aborted || revision.pageId !== found.pageId) {
        return undefined;
      }
      const projection = projectNavigationInputs(revision.document);
      return projection.pageId === found.pageId ? projection : undefined;
    },
    navigate({ href, replace }): boolean {
      if (!target(href)) {
        return false;
      }
      void navigation
        .navigate(resolveHref(href), { replaceState: replace })
        .catch((error: unknown): void =>
          emitPlatformDiagnostic('warn', '[MetricCanvas][NAVIGATION_ERROR]', error),
        );
      return true;
    },
    replaceSearch(search, context): void {
      const next = new URLSearchParams(search);
      const current = navigation.current().searchParams;
      const managed = new Set(context?.managedKeys ?? []);
      for (const key of new Set(current.keys())) {
        if (managed.has(key) || next.has(key)) {
          continue;
        }
        for (const value of current.getAll(key)) {
          next.append(key, value);
        }
      }
      const resource = current.get('resource');
      if (resource) {
        next.set('resource', resource);
      }
      preserveNavigationEntry((): void => navigation.replaceSearch(next.toString()));
    },
  };
}
