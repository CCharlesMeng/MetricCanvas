import { describe, it, expect, vi } from 'vitest';
import { createPlatformSession } from '../../src/lib/integration/session';
import { createPageAssetServices } from '../../src/lib/page-assets';
import {
  isPlatformPath,
  normalizeRouteBase,
  platformPath,
} from '../../src/lib/integration/navigation';
const config = {
  pageMetadataBaseUrl: '/java',
  dqeEndpoint: '',
  cftk: 'cftk-1',
};
describe('platform instance boundary', (): void => {
  it('reads live config per request without requiring identity fields or pre-checking auth', async (): Promise<void> => {
    let first: typeof config = { ...config };
    const sentCftk: Array<string | null> = [];
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        sentCftk.push(new Headers(init?.headers).get('cftk'));
        return Response.json({ retCode: 'CBC.0000', total: 0, page_metadata_list: [] });
      },
    );
    const a = createPlatformSession({
      readConfig: (): typeof config => first,
      fetchImpl,
    });
    const b = createPlatformSession({
      readConfig: (): { pageMetadataBaseUrl: string } => ({ pageMetadataBaseUrl: '/java' }),
      fetchImpl,
    });
    const aa = createPageAssetServices({ readConfig: a.readConfig, fetchImpl: a.fetchImpl });
    const bb = createPageAssetServices({ readConfig: b.readConfig, fetchImpl: b.fetchImpl });
    await aa.pageAssets.list({ page: 1, pageSize: 20 });
    first = { ...first, cftk: 'cftk-2' };
    await aa.pageAssets.list({ page: 1, pageSize: 20 });
    await bb.pageAssets.list({ page: 1, pageSize: 20 });
    expect(sentCftk).toEqual(['cftk-1', 'cftk-2', null]);
    expect(a.isActive()).toBe(true);
    a.destroy();
    b.destroy();
  });

  it('sends requests directly without pre-checking config and triggers requestLogin and login-required on 401', async (): Promise<void> => {
    const events = vi.fn();
    const requestLogin = vi.fn();
    const fetchImpl = vi.fn(async (): Promise<Response> => new Response(null, { status: 401 }));
    const session = createPlatformSession({
      readConfig: (): null => null,
      fetchImpl,
      onEvent: events,
      requestLogin,
    });
    expect((await session.fetchImpl('/java')).status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ code: 'login-required' }));
    expect(requestLogin).toHaveBeenCalledTimes(1);
    session.destroy();
  });

  it('aborts in-flight requests and runs dispose listeners once on destroy()', async (): Promise<void> => {
    let finish!: (response: Response) => void;
    let signal: AbortSignal | undefined | null;
    const disposed = vi.fn();
    const session = createPlatformSession({
      readConfig: (): typeof config => config,
      fetchImpl: async (_input, init): Promise<Response> => {
        signal = init?.signal;
        return new Promise((resolve): void => {
          finish = resolve;
        });
      },
    });
    session.onDispose(disposed);
    const pending = session.fetchImpl('/java');
    session.destroy();
    session.destroy();
    expect(session.isActive()).toBe(false);
    expect(session.readConfig()).toBeNull();
    expect(signal?.aborted).toBe(true);
    expect(disposed).toHaveBeenCalledTimes(1);
    finish(Response.json({ ok: true }));
    await expect(pending).rejects.toThrow('旧请求结果不可用');
    await expect(session.fetchImpl('/java')).rejects.toThrow('已卸载');
  });

  it('normalizes path prefixes and encodes opaque page identifiers', (): void => {
    expect(normalizeRouteBase('/metrics/')).toBe('/metrics');
    expect(isPlatformPath('/metrics-other', '/metrics')).toBe(false);
    expect(isPlatformPath('/metrics/manage', '/metrics')).toBe(true);
    expect(platformPath('/metrics', '/manage/pages/[pageId]', { pageId: 'a/b' })).toBe(
      '/metrics/manage/pages/a%2Fb',
    );
    expect((): string => normalizeRouteBase('/metrics/../other')).toThrow();
  });
});
