import { readFileSync } from 'node:fs';
import { assert, it, expect, vi } from 'vitest';
import { createReadingRuntimeNavigation } from '../src/lib/integration/reading-navigation';
import type { PlatformServices } from '../src/lib/integration/services';
it('translates canonical reading URLs, projects actual target inputs and preserves repeated explicit values', async (): Promise<void> => {
  const document: { id: string } = JSON.parse(
    readFileSync(
      'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-navigation-detail-demo.json',
      'utf8',
    ),
  );
  const navigate = vi.fn(async (): Promise<boolean> => true);
  const replaceSearch = vi.fn();
  const services = {
    navigation: {
      base: '/metrics',
      current: (): URL => new URL('https://portal.test/metrics/manage/pages/source?resource=r1'),
      navigate,
      replaceSearch,
    },
    pageAssets: {
      resolve: vi.fn(async (): Promise<{ pageId: string; resourceId: string }> => ({
        pageId: document.id,
        resourceId: 'target-r',
      })),
      read: vi.fn(async (): Promise<{ pageId: string; document: typeof document }> => ({
        pageId: document.id,
        document,
      })),
    },
  } as unknown as Pick<PlatformServices, 'navigation' | 'pageAssets'>;
  const adapter = createReadingRuntimeNavigation(services);
  const href =
    '/pages/' +
    document.id +
    '?project-id=P&project-name=N&origin=O&regions=north&regions=south#title';
  expect(adapter.back).toBeUndefined();
  expect(adapter.returnContext).toBeUndefined();
  assert.isDefined(adapter.resolveHref);
  expect(adapter.resolveHref(href)).toBe(
    'https://portal.test/metrics/manage/pages/' +
      document.id +
      '?project-id=P&project-name=N&origin=O&regions=north&regions=south#title',
  );
  const controller = new AbortController();
  assert.isDefined(adapter.resolveTargetInputs);
  const contract = await adapter.resolveTargetInputs(href, { signal: controller.signal });
  expect(contract?.pageId).toBe(document.id);
  assert.isDefined(contract);
  expect(Object.keys(contract)).toEqual(['pageId', 'iocRegion', 'params', 'filters']);
  expect(contract?.iocRegion).toBe(true);
  assert.isDefined(adapter.navigate);
  expect(adapter.navigate({ href })).toBe(true);
  expect(navigate).toHaveBeenCalledOnce();
  assert.isDefined(adapter.replaceSearch);
  adapter.replaceSearch('month=2026-09');
  expect(replaceSearch).toHaveBeenCalledWith('month=2026-09&resource=r1');
  const hostServices = {
    navigation: {
      base: '/metrics',
      current: (): URL =>
        new URL(
          'https://portal.test/metrics/manage/pages/source?resource=r1&hostDrawer=open&month=2026-08',
        ),
      navigate,
      replaceSearch,
    },
    pageAssets: services.pageAssets,
  } as unknown as Pick<PlatformServices, 'navigation' | 'pageAssets'>;
  const hostAdapter = createReadingRuntimeNavigation(hostServices);
  assert.isDefined(hostAdapter.replaceSearch);
  hostAdapter.replaceSearch('month=2026-10', { managedKeys: ['month'] });
  expect(replaceSearch).toHaveBeenLastCalledWith('month=2026-10&resource=r1&hostDrawer=open');
  controller.abort();
  expect(await adapter.resolveTargetInputs(href, { signal: controller.signal })).toBeUndefined();
  expect(adapter.navigate({ href: 'https://external.test/pages/x' })).toBe(false);
});
