import { resetDebugWarningSink, setDebugWarningSink } from '@metriccanvas/data-execution/runtime';
import { describe, expect, it, vi } from 'vitest';
import { parsePage, type Page } from '@metriccanvas/page';
import fixture from '../../../../pages/capabilities/navigation/navigation-url-input-cleanup.json';
import regionFixture from '../../../../pages/capabilities/filters/filters-region-url-and-back-hidden.json';
import {
  initializeURLSearch,
  mergePreservedHostSearch,
  pageManagedURLKeys,
  pageURLSearch,
  pageWatchedURLKeys,
  replaceRuntimeSearch,
  sameNavigationShape,
  samePageURLInput,
  samePageURLInputs,
  sameURLSearch,
} from '../src/url-search';

function parsed(document: unknown): Page {
  const result = parsePage(document);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
}
const page = parsed(fixture);

describe('page URL input cleanup', (): void => {
  it('NAV-URL-01 automatically preserves declared inputs and arbitrary unknown host keys by default in original order', (): void => {
    const before = structuredClone(page);
    expect(
      pageURLSearch(
        page,
        '?assistantOpen=true&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b',
      ),
    ).toBe(
      'assistantOpen=true&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b',
    );
    expect(page).toEqual(before);
  });

  it('keeps unknown host keys alongside declared and aliased keys because no strict cleanup mode exists', (): void => {
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(
      pageURLSearch(
        page,
        '?unused=x&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b',
      ),
    ).toBe('unused=x&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b');

    const aliased = structuredClone(page);
    aliased.filters = [
      { id: 'period', type: 'timeRange', label: '期间', urlParams: { from: 'start', to: 'end' } },
      {
        id: 'department',
        type: 'dimension',
        dimension: 'department',
        label: '部门',
        urlParams: { value: 'dept' },
      },
    ];
    expect(
      pageURLSearch(
        aliased,
        'period=bad&start=2026-01-01&end=2026-02-01&department=x&dept=a&dept=b&tab.other=x',
      ),
    ).toBe('period=bad&start=2026-01-01&end=2026-02-01&department=x&dept=a&dept=b&tab.other=x'); // floor-allow: 用户确认移除严格模式（2026-12-14）
  });

  it('preserves IOC Region standard and compatibility keys together with unknown host keys', (): void => {
    const region = parsed(regionFixture);
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(
      pageURLSearch(region, 'region-dept=A&rep-office=B&region=C&region.level=office&extra=x'),
    ).toBe('region-dept=A&rep-office=B&region=C&region.level=office&extra=x');
    expect(pageURLSearch(page, 'region-dept=A&rep-office=B&account=A')).toBe(
      'region-dept=A&rep-office=B&account=A',
    );
  });

  it('NAV-URL-02 always removes opted-out urlParams:false keys while preserving other declarations and unknown host keys', (): void => {
    const region = structuredClone(parsed(regionFixture));
    const organization = region.filters?.find((filter): boolean => filter.id === 'region');
    if (organization?.type !== 'dimension') {
    throw Error('Missing fixture region');
  }
    organization.urlParams = false;
    region.filters?.push({
      id: 'other',
      type: 'dimension',
      dimension: 'other',
      urlParams: { value: 'rep-office' },
    });
    const search =
      'region=A&region.level=office&region-dept=B&rep-office=C&assistantOpen=true&tenant=x';
    expect(pageURLSearch(region, search)).toBe('rep-office=C&assistantOpen=true&tenant=x');
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(pageURLSearch(region, `${search}&extra=y`)).toBe(
      'rep-office=C&assistantOpen=true&tenant=x&extra=y',
    );
  });

  it('does not silently repair invalid values or duplicate single-value inputs', (): void => {
    expect(pageURLSearch(page, 'account=&account=B&active=invalid&view=missing&extra=x')).toBe(
      'account=&account=B&active=invalid&view=missing&extra=x',
    ); // floor-allow: 用户确认移除严格模式（2026-12-14）
  });

  it('NAV-URL-04 does not rewrite URL on initialization for unknown host keys by default and passes managedKeys on replace', (): void => {
    const replaceSearch = vi.fn();
    expect(
      initializeURLSearch(page, '?account=A&assistantOpen=true&drawer=1', { replaceSearch }),
    ).toBe('account=A&assistantOpen=true&drawer=1');
    expect(replaceSearch).not.toHaveBeenCalled();

    replaceRuntimeSearch({ replaceSearch }, 'account=A&assistantOpen=true', page);
    expect(replaceSearch).toHaveBeenCalledExactlyOnceWith('account=A&assistantOpen=true', {
      managedKeys: pageManagedURLKeys(page),
    });

    const hostReplace = vi.fn();
    // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(initializeURLSearch(page, '?account=A&unknown=x', { replaceSearch: hostReplace })).toBe(
      'account=A&unknown=x',
    );
    expect(hostReplace).not.toHaveBeenCalled();
    initializeURLSearch(page, '?account=%41', { replaceSearch: hostReplace });
    expect(hostReplace).not.toHaveBeenCalled();
  });

  it('NAV-URL-10 contains synchronous throws and asynchronous rejections from the host', async (): Promise<void> => {
    const warning = vi.fn();
    setDebugWarningSink((message, ...details): void => {
      warning(message, ...details);
    });
    try {
      replaceRuntimeSearch(
        {
          replaceSearch(): never {
            throw Error('sync');
          },
        },
        'account=A',
      );
      replaceRuntimeSearch(
        {
          replaceSearch: async (): Promise<never> => {
            throw Error('async');
          },
        },
        'account=A',
      );
      await Promise.resolve();
      expect(warning).toHaveBeenCalledTimes(2);
    } finally {
      resetDebugWarningSink();
    }
  });

  it('compares URL search semantically across key order and percent-encoding and merges dynamic host keys', (): void => {
    expect(
      sameURLSearch(
        '?mtime=month:2026-12&region-dept=全球',
        'region-dept=%E5%85%A8%E7%90%83&mtime=month%3A2026-12',
      ),
    ).toBe(true);
    expect(
      samePageURLInput(page, '?account=A:1', '?assistantOpen=true&account=A%3A1&extra=2'),
    ).toBe(true);
    expect(samePageURLInput(page, '?account=A:1', '?account=A:2&assistantOpen=true')).toBe(false);
    expect(
      mergePreservedHostSearch(page, 'account=A&oldHost=1', '?account=IGNORED&assistantOpen=true'),
    ).toBe('account=A&assistantOpen=true');
    expect(
      mergePreservedHostSearch(
        page,
        'account=A&tenant=t1',
        '?account=IGNORED&tenant=t2&unlisted=drop',
      ),
    ).toBe('account=A&tenant=t2&unlisted=drop'); // floor-allow: 用户确认移除严格模式（2026-12-14）
    expect(pageWatchedURLKeys(fixture)).toEqual(['account', 'active', 'tab.views', 'view']);
    expect(pageWatchedURLKeys(regionFixture)).toEqual(
      expect.arrayContaining(['region', 'region.level', 'region-dept', 'rep-office']),
    );
    expect(samePageURLInputs(fixture, '?account=A&host=1', '?account=A&host=2&drawer=open')).toBe(
      true,
    );
    expect(samePageURLInputs(fixture, '?account=A&host=1', '?account=B&host=1')).toBe(false);
    expect(
      sameNavigationShape(
        { replaceSearch: (): void => {}, navigate: (): true => true },
        { replaceSearch: (): void => {}, navigate: (): false => false },
      ),
    ).toBe(true);
    expect(sameNavigationShape({ replaceSearch: (): void => {} }, {})).toBe(false);
  });
});
