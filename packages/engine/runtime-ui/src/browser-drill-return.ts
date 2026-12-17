/** Host-owned drill-through provenance, attached to actual browser entries, never URL inputs. */
export interface DrillReturnContext {
  entryId: string;
  targetPageId: string;
  sourceHref: string;
  sourceEntryKey?: string;
}
interface ReturnEntry {
  key: string;
  index: number;
  url: string | null;
  getState: () => unknown;
}
export interface DrillReturnBrowser {
  location: { href: string };
  navigation?: {
    currentEntry: ReturnEntry | null;
    entries: () => ReturnEntry[];
    updateCurrentEntry: (options: { state: unknown }) => void;
    addEventListener?: (
      type: 'currententrychange',
      listener: () => void,
      options?: { once: boolean },
    ) => void;
    removeEventListener?: (type: 'currententrychange', listener: () => void) => void;
  };
}
type PageIdentity = (url: URL) => string | undefined;
type Visit = ((href: string) => Promise<boolean>) | ((href: string) => Promise<void>);
const stateKey = '__metriccanvasDrillReturn';

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}
function isNonRecordState(value: unknown): boolean {
  if (value === undefined) {
    return false;
  }
  return value === null || typeof value !== 'object' || Array.isArray(value);
}

function decode(value: unknown): DrillReturnContext | undefined {
  const record = object(value);
  if (typeof record.entryId !== 'string' || !record.entryId) {
    return undefined;
  }
  if (typeof record.targetPageId !== 'string' || typeof record.sourceHref !== 'string') {
    return undefined;
  }
  if (typeof record.sourceEntryKey !== 'string' || !record.sourceEntryKey) {
    return undefined;
  }
  return record as unknown as DrillReturnContext;
}
function entryContext(entry: ReturnEntry): DrillReturnContext | undefined {
  return decode(object(entry.getState())[stateKey]);
}

export interface BrowserDrillReturn {
  current: () => DrillReturnContext | undefined;
  navigate: (href: string, sourcePageId?: string, visit?: Visit) => Promise<boolean>;
  back: (visit: Visit) => Promise<boolean>;
  restore: (context?: DrillReturnContext) => void;
  subscribe: (listener: () => void) => () => void;
}

function resolveBrowser(browser?: DrillReturnBrowser): DrillReturnBrowser | undefined {
  return browser ?? (typeof window === 'undefined' ? undefined : window);
}

/** Unsupported/opaque history fails closed; hosts may supply their own validated returnContext instead. */
export function createBrowserDrillReturn(
  pageIdentity: PageIdentity,
  browser?: DrillReturnBrowser,
): BrowserDrillReturn {
  const activeBrowser = resolveBrowser(browser);
  let revision = 0;
  function identity(href: string): string | undefined {
    if (!activeBrowser) {
      return undefined;
    }
    const url = new URL(href, activeBrowser.location.href);
    if (url.origin !== new URL(activeBrowser.location.href).origin) {
      return undefined;
    }
    return pageIdentity(url);
  }
  function valid(context: DrillReturnContext, pageId: string): boolean {
    const source = new URL(context.sourceHref);
    const entry = activeBrowser?.navigation
      ?.entries()
      .find((value): boolean => value.key === context.sourceEntryKey);
    return (
      context.targetPageId === pageId &&
      !!entry &&
      !!identity(source.href) &&
      identity(source.href) !== pageId
    );
  }
  function write(context?: DrillReturnContext): void {
    const navigation = activeBrowser?.navigation;
    if (!navigation?.currentEntry) {
      return;
    }
    const previous = navigation.currentEntry.getState();
    if (isNonRecordState(previous)) {
      return;
    }
    const state = { ...object(previous) };
    if (context && entryContext(navigation.currentEntry)?.entryId === context.entryId) {
      return;
    }
    if (!context && !(stateKey in state)) {
      return;
    }
    delete state[stateKey];
    if (context) {
      state[stateKey] = context;
    }
    navigation.updateCurrentEntry({ state });
  }
  function find(): DrillReturnContext | undefined {
    const navigation = activeBrowser?.navigation;
    if (!navigation?.currentEntry || !activeBrowser) {
      return undefined;
    }
    const pageId = identity(activeBrowser.location.href);
    if (!pageId) {
      return undefined;
    }
    const entries = navigation.entries();
    for (let index = navigation.currentEntry.index; index >= 0; index--) {
      const entry = entries[index];
      if (!entry?.url || identity(entry.url) !== pageId) {
        return undefined;
      }
      const context = entryContext(entry);
      if (stateKey in object(entry.getState())) {
        return context && valid(context, pageId) ? context : undefined;
      }
    }
    return undefined;
  }
  function current(): DrillReturnContext | undefined {
    try {
      return find();
    } catch {
      return undefined;
    }
  }
  function capture(href: string, sourcePageId?: string): DrillReturnContext | undefined {
    if (!activeBrowser?.navigation || !sourcePageId) {
      return undefined;
    }
    const targetPageId = identity(href);
    if (
      !targetPageId ||
      targetPageId === sourcePageId ||
      identity(activeBrowser.location.href) !== sourcePageId
    ) {
      return undefined;
    }
    restore(current());
    return {
      entryId: crypto.randomUUID(),
      targetPageId,
      sourceHref: activeBrowser.location.href,
      sourceEntryKey: activeBrowser.navigation.currentEntry?.key,
    };
  }
  function restore(context?: DrillReturnContext): void {
    try {
      write(context);
    } catch { /* Unavailable history never creates return eligibility. */ }
  }
  async function navigate(href: string, sourcePageId?: string, visit?: Visit): Promise<boolean> {
    if (!visit) {
      return false;
    }
    const intent = ++revision;
    let context: DrillReturnContext | undefined;
    try {
      context = capture(href, sourcePageId);
    } catch { /* Navigation remains available without provenance. */ }
    const allowed = await visit(href);
    if (allowed === false || intent !== revision) {
      return false;
    }
    if (
      activeBrowser &&
      new URL(href, activeBrowser.location.href).href === activeBrowser.location.href
    ) {
      restore(context);
    }
    return true;
  }
  function parent(context: DrillReturnContext): DrillReturnContext | undefined {
    const entry = activeBrowser?.navigation
      ?.entries()
      .find((value): boolean => value.key === context.sourceEntryKey);
    return entry ? entryContext(entry) : undefined;
  }
  async function back(visit: Visit): Promise<boolean> {
    const context = current();
    if (!context) {
      return false;
    }
    const inherited = parent(context);
    const intent = ++revision;
    const allowed = await visit(context.sourceHref);
    if (allowed === false || intent !== revision) {
      return false;
    }
    if (activeBrowser?.location.href === context.sourceHref) {
      restore(inherited);
    }
    return true;
  }
  function subscribe(listener: () => void): () => void {
    const navigation = activeBrowser?.navigation;
    let active = true;
    const notify = (): void =>
      queueMicrotask((): void => {
        if (active) {
          listener();
        }
      });
    navigation?.addEventListener?.('currententrychange', notify);
    return (): void => {
      active = false;
      navigation?.removeEventListener?.('currententrychange', notify);
    };
  }
  return {
    current,
    navigate,
    back,
    restore,
    subscribe,
  };
}
/** history.replaceState replaces Navigation API state too; retain unrelated entry-owned data. */
export function preserveNavigationEntry(
  action: () => void,
  browser?: DrillReturnBrowser,
): void {
  const activeBrowser = resolveBrowser(browser);
  const navigation = activeBrowser?.navigation;
  let state: unknown;
  try {
    state = navigation?.currentEntry?.getState();
  } catch { /* Opaque history. */ }
  action();
  if (state !== undefined) {
    try {
      navigation?.updateCurrentEntry({ state });
    } catch { /* Navigation itself still succeeds. */ }
  }
}
