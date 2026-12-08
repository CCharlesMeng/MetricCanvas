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
  if (!result.ok) throw Error(JSON.stringify(result.errors));
  return result.page;
}
const page = parsed(fixture);

describe('page URL input cleanup', () => {
  it('automatically preserves declared inputs and arbitrary unknown host keys by default in original order', () => {
    const before = structuredClone(page);
    expect(
      pageURLSearch(page, '?assistantOpen=true&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b'),
    ).toBe('assistantOpen=true&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b');
    expect(page).toEqual(before);
  });

  it('strips unknown keys when preserveUnknownSearchParams is explicitly false while keeping declared and preserveSearchParams keys', () => {
    const strict = { preserveUnknownSearchParams: false, preserveSearchParams: ['tenant'] } as const;
    expect(
      pageURLSearch(page, '?unused=x&account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b', strict),
    ).toBe('account=A%2BB&active=true&view=detail&tab.views=overview&tenant=a&tenant=b');

    const aliased = structuredClone(page);
    aliased.filters = [
      { id: 'period', type: 'timeRange', label: '期间', urlParams: { from: 'start', to: 'end' } },
      { id: 'department', type: 'dimension', dimension: 'department', label: '部门', urlParams: { value: 'dept' } }
    ];
    expect(
      pageURLSearch(
        aliased,
        'period=bad&start=2026-01-01&end=2026-02-01&department=x&dept=a&dept=b&tab.other=x',
        { preserveUnknownSearchParams: false },
      ),
    ).toBe('start=2026-01-01&end=2026-02-01&dept=a&dept=b');
  });

  it('preserves IOC Region standard and compatibility keys and strips unknown keys only under explicit strict mode', () => {
    const region = parsed(regionFixture);
    expect(
      pageURLSearch(region, 'region-dept=A&rep-office=B&region=C&region.level=office&extra=x', {
        preserveUnknownSearchParams: false,
      }),
    ).toBe('region-dept=A&rep-office=B&region=C&region.level=office');
    expect(
      pageURLSearch(page, 'region-dept=A&rep-office=B&account=A', {
        preserveUnknownSearchParams: false,
      }),
    ).toBe('account=A');
  });

  it('always removes opted-out urlParams:false keys while preserving other declarations and unknown host keys', () => {
    const region = structuredClone(parsed(regionFixture));
    const organization = region.filters?.find(filter => filter.id === 'region');
    if (organization?.type !== 'dimension') throw Error('Missing fixture region');
    organization.urlParams = false;
    region.filters?.push({ id: 'other', type: 'dimension', dimension: 'other', urlParams: { value: 'rep-office' } });
    const search = 'region=A&region.level=office&region-dept=B&rep-office=C&assistantOpen=true&tenant=x';
    expect(pageURLSearch(region, search)).toBe('rep-office=C&assistantOpen=true&tenant=x');
    expect(
      pageURLSearch(region, search, {
        preserveUnknownSearchParams: false,
        preserveSearchParams: ['region', 'region-dept', 'tenant'],
      }),
    ).toBe('rep-office=C&tenant=x');
  });

  it('does not silently repair invalid values or duplicate single-value inputs', () => {
    expect(
      pageURLSearch(page, 'account=&account=B&active=invalid&view=missing&extra=x', {
        preserveUnknownSearchParams: false,
      }),
    ).toBe('account=&account=B&active=invalid&view=missing');
  });

  it('does not rewrite URL on initialization for unknown host keys by default and passes managedKeys on replace', () => {
    const replaceSearch = vi.fn();
    expect(initializeURLSearch(page, '?account=A&assistantOpen=true&drawer=1', { replaceSearch }))
      .toBe('account=A&assistantOpen=true&drawer=1');
    expect(replaceSearch).not.toHaveBeenCalled();

    replaceRuntimeSearch({ replaceSearch }, 'account=A&assistantOpen=true', page);
    expect(replaceSearch).toHaveBeenCalledExactlyOnceWith('account=A&assistantOpen=true', {
      managedKeys: pageManagedURLKeys(page),
    });

    const strictReplace = vi.fn();
    expect(
      initializeURLSearch(page, '?account=A&unknown=x', {
        preserveUnknownSearchParams: false,
        replaceSearch: strictReplace,
      }),
    ).toBe('account=A');
    expect(strictReplace).toHaveBeenCalledExactlyOnceWith('account=A');
    initializeURLSearch(page, '?account=%41', {
      preserveUnknownSearchParams: false,
      replaceSearch: strictReplace,
    });
    expect(strictReplace).toHaveBeenCalledTimes(1);
  });

  it('contains synchronous throws and asynchronous rejections from the host', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      replaceRuntimeSearch({ replaceSearch() { throw Error('sync'); } }, 'account=A');
      replaceRuntimeSearch({ replaceSearch: async () => { throw Error('async'); } }, 'account=A');
      await Promise.resolve();
      expect(warning).toHaveBeenCalledTimes(2);
    } finally { warning.mockRestore(); }
  });

  it('compares URL search semantically across key order and percent-encoding and merges dynamic host keys', () => {
    expect(
      sameURLSearch(
        '?mtime=month:2026-12&region-dept=全球',
        'region-dept=%E5%85%A8%E7%90%83&mtime=month%3A2026-12',
      ),
    ).toBe(true);
    expect(
      samePageURLInput(
        page,
        '?account=A:1',
        '?assistantOpen=true&account=A%3A1&extra=2',
      ),
    ).toBe(true);
    expect(
      samePageURLInput(
        page,
        '?account=A:1',
        '?account=A:2&assistantOpen=true',
      ),
    ).toBe(false);
    expect(
      mergePreservedHostSearch(
        page,
        'account=A&oldHost=1',
        '?account=IGNORED&assistantOpen=true',
      ),
    ).toBe('account=A&assistantOpen=true');
    expect(
      mergePreservedHostSearch(
        page,
        'account=A&tenant=t1',
        '?account=IGNORED&tenant=t2&unlisted=drop',
        { preserveUnknownSearchParams: false, preserveSearchParams: ['tenant'] },
      ),
    ).toBe('account=A&tenant=t2');
    expect(pageWatchedURLKeys(fixture)).toEqual(['account', 'active', 'tab.views', 'view']);
    expect(pageWatchedURLKeys(regionFixture)).toEqual(
      expect.arrayContaining(['region', 'region.level', 'region-dept', 'rep-office']),
    );
    expect(samePageURLInputs(fixture, '?account=A&host=1', '?account=A&host=2&drawer=open')).toBe(true);
    expect(samePageURLInputs(fixture, '?account=A&host=1', '?account=B&host=1')).toBe(false);
    expect(
      sameNavigationShape(
        { replaceSearch: () => {}, navigate: () => true, preserveSearchParams: ['tenant'] },
        { replaceSearch: () => {}, navigate: () => false, preserveSearchParams: ['tenant'] },
      ),
    ).toBe(true);
    expect(
      sameNavigationShape(
        { replaceSearch: () => {}, preserveUnknownSearchParams: false },
        { preserveUnknownSearchParams: false },
      ),
    ).toBe(false);
  });
});
