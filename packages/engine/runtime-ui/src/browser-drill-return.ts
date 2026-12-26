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

class BrowserDrillReturnController implements BrowserDrillReturn {
  private readonly activeBrowser?: DrillReturnBrowser;
  private revision = 0;

  constructor(
    private readonly pageIdentity: PageIdentity,
    browser?: DrillReturnBrowser,
  ) {
    this.activeBrowser = resolveBrowser(browser);
  }

  private identity(href: string): string | undefined {
    if (!this.activeBrowser) {
      return undefined;
    }
    const url = new URL(href, this.activeBrowser.location.href);
    if (url.origin !== new URL(this.activeBrowser.location.href).origin) {
      return undefined;
    }
    return this.pageIdentity(url);
  }

  private valid(context: DrillReturnContext, pageId: string): boolean {
    const source = new URL(context.sourceHref);
    const entry = this.activeBrowser?.navigation
      ?.entries()
      .find((value): boolean => value.key === context.sourceEntryKey);
    return (
      context.targetPageId === pageId &&
      !!entry &&
      !!this.identity(source.href) &&
      this.identity(source.href) !== pageId
    );
  }

  private write(context?: DrillReturnContext): void {
    const navigation = this.activeBrowser?.navigation;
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

  private find(): DrillReturnContext | undefined {
    const navigation = this.activeBrowser?.navigation;
    if (!navigation?.currentEntry || !this.activeBrowser) {
      return undefined;
    }
    const pageId = this.identity(this.activeBrowser.location.href);
    if (!pageId) {
      return undefined;
    }
    const entries = navigation.entries();
    for (let index = navigation.currentEntry.index; index >= 0; index--) {
      const entry = entries[index];
      if (!entry?.url || this.identity(entry.url) !== pageId) {
        return undefined;
      }
      const context = entryContext(entry);
      if (stateKey in object(entry.getState())) {
        return context && this.valid(context, pageId) ? context : undefined;
      }
    }
    return undefined;
  }

  current(): DrillReturnContext | undefined {
    try {
      return this.find();
    } catch {
      return undefined;
    }
  }

  private capture(href: string, sourcePageId?: string): DrillReturnContext | undefined {
    if (!this.activeBrowser?.navigation || !sourcePageId) {
      return undefined;
    }
    const targetPageId = this.identity(href);
    if (
      !targetPageId ||
      targetPageId === sourcePageId ||
      this.identity(this.activeBrowser.location.href) !== sourcePageId
    ) {
      return undefined;
    }
    this.restore(this.current());
    return {
      entryId: crypto.randomUUID(),
      targetPageId,
      sourceHref: this.activeBrowser.location.href,
      sourceEntryKey: this.activeBrowser.navigation.currentEntry?.key,
    };
  }

  restore(context?: DrillReturnContext): void {
    try {
      this.write(context);
    } catch {
      /* Unavailable history never creates return eligibility. */
    }
  }

  async navigate(href: string, sourcePageId?: string, visit?: Visit): Promise<boolean> {
    if (!visit) {
      return false;
    }
    const intent = ++this.revision;
    let context: DrillReturnContext | undefined;
    try {
      context = this.capture(href, sourcePageId);
    } catch {
      /* Navigation remains available without provenance. */
    }
    const allowed = await visit(href);
    if (allowed === false || intent !== this.revision) {
      return false;
    }
    if (
      this.activeBrowser &&
      new URL(href, this.activeBrowser.location.href).href === this.activeBrowser.location.href
    ) {
      this.restore(context);
    }
    return true;
  }

  private parent(context: DrillReturnContext): DrillReturnContext | undefined {
    const entry = this.activeBrowser?.navigation
      ?.entries()
      .find((value): boolean => value.key === context.sourceEntryKey);
    return entry ? entryContext(entry) : undefined;
  }

  async back(visit: Visit): Promise<boolean> {
    const context = this.current();
    if (!context) {
      return false;
    }
    const inherited = this.parent(context);
    const intent = ++this.revision;
    const allowed = await visit(context.sourceHref);
    if (allowed === false || intent !== this.revision) {
      return false;
    }
    if (this.activeBrowser?.location.href === context.sourceHref) {
      this.restore(inherited);
    }
    return true;
  }

  subscribe(listener: () => void): () => void {
    const navigation = this.activeBrowser?.navigation;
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
}

/** Unsupported/opaque history fails closed; hosts may supply their own validated returnContext instead. */
export function createBrowserDrillReturn(
  pageIdentity: PageIdentity,
  browser?: DrillReturnBrowser,
): BrowserDrillReturn {
  const controller = new BrowserDrillReturnController(pageIdentity, browser);
  return {
    current: (): DrillReturnContext | undefined => controller.current(),
    navigate: (href, sourcePageId, visit): Promise<boolean> =>
      controller.navigate(href, sourcePageId, visit),
    back: (visit): Promise<boolean> => controller.back(visit),
    restore: (context): void => controller.restore(context),
    subscribe: (listener): (() => void) => controller.subscribe(listener),
  };
}
/** history.replaceState replaces Navigation API state too; retain unrelated entry-owned data. */
export function preserveNavigationEntry(action: () => void, browser?: DrillReturnBrowser): void {
  const activeBrowser = resolveBrowser(browser);
  const navigation = activeBrowser?.navigation;
  let state: unknown;
  try {
    state = navigation?.currentEntry?.getState();
  } catch {
    /* Opaque history. */
  }
  action();
  if (state !== undefined) {
    try {
      navigation?.updateCurrentEntry({ state });
    } catch {
      /* Navigation itself still succeeds. */
    }
  }
}
