interface StylesheetEntry {
  link: HTMLLinkElement;
  refs: number;
  owned: boolean;
  ready: Promise<void>;
}

const activeStylesheets = new Map<string, StylesheetEntry>();

function waitForLink(link: HTMLLinkElement, href: string): Promise<void> {
  if (link.sheet) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject): void => {
    const cleanup = (): void => {
      link.removeEventListener('load', onLoad);
      link.removeEventListener('error', onError);
    };
    const onLoad = (): void => {
      cleanup();
      resolve();
    };
    const onError = (): void => {
      cleanup();
      reject(new Error(`无法加载 MetricCanvas 工作台样式表：${href}`));
    };
    link.addEventListener('load', onLoad);
    link.addEventListener('error', onError);
  });
}

function findExistingStylesheet(href: string): HTMLLinkElement | null {
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
    if (link.href === href) {
      return link;
    }
  }
  return null;
}

export function resolveDefaultStylesheetUrl(moduleUrl: string): string {
  return new URL('./metriccanvas-workbench.css', moduleUrl).href;
}

/**
 * Loads and reference-counts the workbench stylesheet for remote ESM/global embedding.
 * Releases the injected `<link>` only when the last mounted workbench referencing it is destroyed.
 */
export async function acquireWorkbenchStylesheet(
  stylesheetUrl: string | false | undefined,
  moduleUrl: string,
  autoLoad: boolean,
): Promise<() => void> {
  if (stylesheetUrl === false || typeof document === 'undefined') {
    return (): void => {};
  }
  let href: string | null;
  if (typeof stylesheetUrl === 'string') {
    href = new URL(stylesheetUrl, document.baseURI).href;
  } else if (autoLoad) {
    href = resolveDefaultStylesheetUrl(moduleUrl);
  } else {
    href = null;
  }
  if (!href) {
    return (): void => {};
  }

  let entry = activeStylesheets.get(href);
  if (!entry) {
    const existing = findExistingStylesheet(href);
    const link = existing ?? document.createElement('link');
    const owned = !existing;
    if (owned) {
      link.rel = 'stylesheet';
      link.href = href;
      link.dataset.metriccanvasWorkbenchCss = href;
      document.head.appendChild(link);
    }
    const ready = waitForLink(link, href).catch((error: unknown): never => {
      if (owned) {
        link.remove();
      }
      activeStylesheets.delete(href);
      throw error;
    });
    entry = { link, refs: 0, owned, ready };
    activeStylesheets.set(href, entry);
  }

  entry.refs += 1;
  try {
    await entry.ready;
  } catch (error) {
    entry.refs = Math.max(0, entry.refs - 1);
    throw error;
  }

  let released = false;
  return (): void => {
    if (released) {
      return;
    }
    released = true;
    const current = activeStylesheets.get(href);
    if (!current) {
      return;
    }
    current.refs = Math.max(0, current.refs - 1);
    if (current.refs === 0) {
      activeStylesheets.delete(href);
      if (current.owned) {
        current.link.remove();
      }
    }
  };
}
