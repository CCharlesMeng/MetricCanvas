import { type Mock, expect, it, vi } from 'vitest';
import {
  createBrowserDrillReturn,
  preserveNavigationEntry,
  type DrillReturnBrowser,
} from '../src/browser-drill-return';
import { requiredFixture } from '../../runtime/tests/required-fixture';

interface Entry {
  key: string;
  index: number;
  url: string;
  getState: () => unknown;
  state?: unknown;
}

interface DrillFixture {
  rows: Entry[];
  location: { href: string };
  navigation: {
    currentEntry: Entry | null;
    entries: () => Entry[];
    updateCurrentEntry: (input: { state: unknown }) => void;
  };
  browser: DrillReturnBrowser;
  visit: Mock<(href: string) => Promise<void>>;
  tracker: ReturnType<typeof createBrowserDrillReturn>;
}

function fixture(): DrillFixture {
  let serial = 0;
  const rows: Entry[] = [];
  const location = { href: 'https://test/pages/list?region=north' };
  const navigation = {
    currentEntry: null as Entry | null,
    entries: (): Entry[] => rows,
    updateCurrentEntry({ state }: { state: unknown }): void {
      requiredFixture(navigation.currentEntry, 'current entry').state = state;
    },
  };
  const browser: DrillReturnBrowser = { location, navigation };
  const visit = vi.fn(async (href: string): Promise<void> => {
    location.href = new URL(href, location.href).href;
    const row = {
      key: String(++serial),
      index: rows.length,
      url: location.href,
      getState: (): unknown => row.state,
      state: undefined as unknown,
    };
    rows.push(row);
    navigation.currentEntry = row;
  });
  const tracker = createBrowserDrillReturn(
    (url): string | undefined => /^\/pages\/(?<pageId>[^/]+)$/.exec(url.pathname)?.groups?.pageId,
    browser,
  );
  return {
    rows,
    location,
    navigation,
    browser,
    visit,
    tracker,
  };
}
it('returns the source URL after same-detail edits and refresh; preserves unrelated entry state', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  await f.tracker.navigate('/pages/detail?project=1', 'list', f.visit);
  const source = f.tracker.current();
  expect(source?.sourceHref).toBe('https://test/pages/list?region=north');
  await f.visit('/pages/detail?project=2');
  expect(f.tracker.current()?.entryId).toBe(source?.entryId);
  const remount = createBrowserDrillReturn(
    (url): string | undefined => url.pathname.split('/').at(-1),
    f.browser,
  );
  expect(remount.current()?.entryId).toBe(source?.entryId);
  preserveNavigationEntry((): void => {
    requiredFixture(f.navigation.currentEntry, 'current entry').state = undefined;
  }, f.browser);
  expect(f.tracker.current()?.entryId).toBe(source?.entryId);
  await f.tracker.back(f.visit);
  expect(f.location.href).toBe('https://test/pages/list?region=north');
  expect(f.tracker.current()).toBeUndefined();
});
it('does not resurrect old sources across unrelated pages, external gaps, new tabs or URL input', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  await f.tracker.navigate('/pages/detail', 'list', f.visit);
  await f.visit('/outside');
  await f.visit('/pages/detail?from=list');
  expect(f.tracker.current()).toBeUndefined();
  f.rows.splice(0, f.rows.length - 1);
  requiredFixture(f.rows[0], 'first entry').index = 0;
  expect(f.tracker.current()).toBeUndefined();
  const tab = fixture();
  await tab.visit('/pages/detail');
  expect(tab.tracker.current()).toBeUndefined();
});
it('nested drill-through returns to the immediate source and retains its own return provenance', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  await f.tracker.navigate('/pages/detail', 'list', f.visit);
  await f.tracker.navigate('/pages/subdetail', 'detail', f.visit);
  await f.tracker.back(f.visit);
  expect(f.location.href).toBe('https://test/pages/detail');
  expect(f.tracker.current()?.sourceHref).toBe('https://test/pages/list?region=north');
  await f.tracker.back(f.visit);
  expect(f.location.href).toContain('/pages/list?region=north');
});
it('failed, cancelled, mismatched and stale navigations never commit provenance', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  await expect(
    f.tracker.navigate('/pages/detail', 'list', async (): Promise<never> => {
      throw Error('failed');
    }),
  ).rejects.toThrow('failed');
  expect(await f.tracker.navigate('/pages/detail', 'list', async (): Promise<false> => false)).toBe(
    false,
  );
  await f.tracker.navigate('/pages/detail', 'draft', f.visit);
  expect(f.tracker.current()).toBeUndefined();
  await f.visit('/pages/list');
  let finish!: () => void;
  const pending = f.tracker.navigate('/pages/detail', 'list', async (): Promise<void> => {
    await new Promise<void>((r): typeof r => (finish = r));
  });
  await f.tracker.navigate('/pages/other', 'list', f.visit);
  finish();
  expect(await pending).toBe(false);
  expect(f.tracker.current()?.targetPageId).toBe('other');
});
it('fails closed when history is opaque, unavailable or malformed', async (): Promise<void> => {
  expect(createBrowserDrillReturn((): string => 'detail', undefined).current()).toBeUndefined();
  const f = fixture();
  await f.visit('/pages/detail');
  requiredFixture(f.navigation.currentEntry, 'current entry').state = {
    __metriccanvasDrillReturn: { entryId: 'bad', targetPageId: 'detail', sourceHref: ':::' },
  };
  expect(f.tracker.current()).toBeUndefined();
  f.navigation.entries = (): never => {
    throw Error('unavailable');
  };
  expect(f.tracker.current()).toBeUndefined();
});
it('a corrupted current record cannot resurrect an older same-detail source', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  await f.tracker.navigate('/pages/detail?project=1', 'list', f.visit);
  await f.visit('/pages/detail?project=2');
  requiredFixture(f.navigation.currentEntry, 'current entry').state = {
    __metriccanvasDrillReturn: { entryId: 'broken' },
  };
  expect(f.tracker.current()).toBeUndefined();
});
it('cancelling a deeper drill preserves the current valid return source', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  await f.tracker.navigate('/pages/detail', 'list', f.visit);
  const original = f.tracker.current();
  expect(
    await f.tracker.navigate('/pages/subdetail', 'detail', async (): Promise<false> => false),
  ).toBe(false);
  expect(f.tracker.current()).toEqual(original);
});
it('entry subscribers invalidate asynchronously and stop after disposal', async (): Promise<void> => {
  const f = fixture();
  const events = new EventTarget();
  const changed = vi.fn();
  f.browser.navigation = {
    ...f.navigation,
    addEventListener: (type, listener): void => events.addEventListener(type, listener),
    removeEventListener: (type, listener): void => events.removeEventListener(type, listener),
  };
  const stop = f.tracker.subscribe(changed);
  events.dispatchEvent(new Event('currententrychange'));
  expect(changed).not.toHaveBeenCalled();
  stop();
  await Promise.resolve();
  expect(changed).not.toHaveBeenCalled();
  const off = f.tracker.subscribe(changed);
  events.dispatchEvent(new Event('currententrychange'));
  await Promise.resolve();
  expect(changed).toHaveBeenCalledOnce();
  off();
});

it('does not overwrite opaque application entry state', async (): Promise<void> => {
  const f = fixture();
  await f.visit(f.location.href);
  requiredFixture(f.navigation.currentEntry, 'current entry').state = 42;
  await f.tracker.navigate('/pages/detail', 'list', async (href): Promise<void> => {
    await f.visit(href);
    requiredFixture(f.navigation.currentEntry, 'current entry').state = 'application-owned';
  });
  expect(requiredFixture(f.navigation.currentEntry, 'current entry').state).toBe(
    'application-owned',
  );
  expect(f.tracker.current()).toBeUndefined();
});
