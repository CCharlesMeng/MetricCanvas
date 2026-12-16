import { describe, expect, it, vi } from 'vitest';
import { browserNavigation, browserSearchURL, sameBrowserURL } from '../src/browser-navigation/adapter';

describe('default Embed address replacement', (): void => {
  it('keeps the path and ordinary anchor, including encoded and repeated values', (): void => {
    expect(
      browserSearchURL(
        'https://example.test/base/page?extra=x#section',
        'account=A%2BB&dept=a&dept=b',
      ).href,
    ).toBe('https://example.test/base/page?account=A%2BB&dept=a&dept=b#section');
  });

  it.each(['#/', '#!/'])(
    'cleans both query areas and keeps accepted key ownership for %s',
    (prefix): void => {
      const url = browserSearchURL(
        `https://example.test/shell?tenant=T&account=outer&junk=x${prefix}detail?account=inner&junk=y#section`,
        'tenant=T&account=inner&dept=a&dept=b',
      );
      expect(url.search).toBe('?tenant=T');
      expect(url.hash).toBe(`${prefix}detail?account=inner&dept=a&dept=b#section`);
      expect(browserSearchURL(url.href, 'tenant=T&account=inner&dept=a&dept=b').href).toBe(
        url.href,
      );
    },
  );

  it('NAV-URL-09 places new keys in a hash route without an existing query and removes empty question marks', (): void => {
    expect(browserSearchURL('https://example.test/#/detail', 'account=A').hash).toBe(
      '#/detail?account=A',
    );
    expect(browserSearchURL('https://example.test/?extra=x#/detail?extra=y#section', '').href).toBe(
      'https://example.test/#/detail#section',
    );
  });

  it('lets a host override replaceSearch without losing its other callbacks', (): void => {
    const replaceSearch = vi.fn();
    const back = vi.fn();
    const navigate = vi.fn();
    const navigation = browserNavigation({ replaceSearch, back, navigate }, windowFixture());
    expect(navigation.replaceSearch).toBe(replaceSearch);
    expect(navigation.back).toBe(back);
    expect(navigation.navigate).toBe(navigate); // floor-allow: 用户确认移除严格模式（2026-12-14）
  });

  it('retains history state, replaces once and does not synthesize browser events', (): void => {
    const browser = windowFixture();
    const navigation = browserNavigation(undefined, browser);
    navigation.replaceSearch?.('account=A');
    expect(browser.history.replaceState).toHaveBeenCalledExactlyOnceWith({ navigationId: 7 }, '', 'https://example.test/page?account=A#section');
    navigation.replaceSearch?.('account=A');
    expect(browser.history.replaceState).toHaveBeenCalledTimes(1);
  });

  it('NAV-URL-08 skips replaceState by default when only key order or percent-encoding differs (such as : vs %3A)', (): void => {
    const browser = windowFixture(
      'https://example.test/page?mtime=month:2026-12&region-dept=%E5%85%A8%E7%90%83&assistantOpen=true',
    );
    const navigation = browserNavigation(undefined, browser);
    expect(
      sameBrowserURL(
        'https://example.test/page?mtime=month:2026-12&region-dept=%E5%85%A8%E7%90%83&assistantOpen=true',
        'https://example.test/page?region-dept=%E5%85%A8%E7%90%83&mtime=month%3A2026-12&assistantOpen=true',
      ),
    ).toBe(true);
    navigation.replaceSearch?.('region-dept=%E5%85%A8%E7%90%83&mtime=month%3A2026-12', {
      managedKeys: ['mtime', 'region-dept'],
    });
    expect(browser.history.replaceState).not.toHaveBeenCalled();
  });

  it('automatically preserves live host query keys added after mount in both normal and hash routes by default', (): void => {
    const browser = windowFixture(
      'https://example.test/page?mtime=month:2026-12&region-dept=CN&assistantOpen=true',
    );
    const navigation = browserNavigation(undefined, browser);
    navigation.replaceSearch?.('mtime=month%3A2026-11', {
      managedKeys: ['mtime', 'region-dept'],
    });
    expect(browser.location.href).toBe('https://example.test/page?mtime=month%3A2026-11&assistantOpen=true');

    const hashUrl = browserSearchURL(
      'https://example.test/shell?portal=1#/detail?mtime=month:2026-12&region-dept=CN&assistantOpen=true#sec',
      'mtime=month%3A2026-11',
      { managedKeys: ['mtime', 'region-dept'] },
    );
    expect(hashUrl.search).toBe('?portal=1');
    expect(hashUrl.hash).toBe('#/detail?mtime=month%3A2026-11&assistantOpen=true#sec');
  });
});

function windowFixture(href = 'https://example.test/page?account=A&extra=x#section'): Window {
  const location = { href };
  return {
    location,
    history: {
      state: { navigationId: 7 },
      replaceState: vi.fn<History['replaceState']>((_state: unknown, _title, next): void => {
        location.href = String(next);
      }),
    },
  } as unknown as Window;
}

describe('live host ownership during managed writes', (): void => {
  it('keeps only live external values, clears disabled keys and retains the order of repeated parameters', (): void => {
    const url = browserSearchURL(
      'https://example.test/path?tenant=live&region=old&new=one&tenant=other&disabled=1#anchor',
      'tenant=stale&removed=yes&region=CN&region=EU',
      { managedKeys: ['region', 'disabled'] },
    );
    expect(url.pathname).toBe('/path');
    expect(url.hash).toBe('#anchor');
    expect([...url.searchParams]).toEqual([
      ['region', 'CN'], ['region', 'EU'], ['tenant', 'live'], ['new', 'one'], ['tenant', 'other'],
    ]);
  });

  it('keeps live hash values for collisions, preserves layer ownership and drops deleted keys', (): void => {
    const url = browserSearchURL(
      'https://example.test/path?tenant=outer&region=CN&portal=live#!/detail?tenant=a&tenant=b&tab=v#section',
      'portal=old&tenant=old&gone=1&region=EU&tab=u&extraTab=x',
      { managedKeys: ['region', 'tab', 'extraTab'] },
    );
    expect(url.search).toBe('?region=EU&portal=live');
    expect(url.hash).toBe('#!/detail?tab=u&extraTab=x&tenant=a&tenant=b#section');
  });

  it('distinguishes explicitly empty ownership from whole-query replacement', (): void => {
    const href = 'https://example.test/path?host=live#anchor';
    expect(browserSearchURL(href, 'host=old&gone=1', { managedKeys: [] }).href).toBe(href);
    expect(browserSearchURL(href, 'host=old&gone=1').search).toBe('?host=old&gone=1');
  });
});
