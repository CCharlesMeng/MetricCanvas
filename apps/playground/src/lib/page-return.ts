import {
  createBrowserDrillReturn,
  type DrillReturnBrowser,
} from '@metriccanvas/engine/ui/navigation';

/** Page identity is independent of query parameters; provenance belongs to browser entries. */
export function playgroundPageIdentity(url: URL): string | undefined {
  const match = /^\/pages\/(?<pageId>[^/]+)$/.exec(url.pathname);
  const pageId = match?.groups?.pageId;
  if (!pageId) {
    return undefined;
  }
  try {
    return decodeURIComponent(pageId);
  } catch {
    return undefined;
  }
}
export function createPlaygroundPageReturn(): ReturnType<typeof createBrowserDrillReturn> {
  return createBrowserDrillReturn(playgroundPageIdentity);
}

/** SvelteKit's initial SPA replace happens after hooks.init and replaces Navigation API state. */
export function preserveInitialPageReturn(): void {
  const browser: DrillReturnBrowser = window;
  const returns = createPlaygroundPageReturn();
  const context = returns.current();
  const navigation = browser.navigation;
  const key = navigation?.currentEntry?.key;
  if (!context || !key) {
    return;
  }
  returns.restore(context);
  navigation?.addEventListener?.(
    'currententrychange',
    (): void => {
      if (
        navigation.currentEntry?.key === key &&
        playgroundPageIdentity(new URL(location.href)) === context.targetPageId
      ) {
        returns.restore(context);
      }
    },
    { once: true },
  );
}
