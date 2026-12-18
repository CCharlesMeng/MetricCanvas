import { type Mock, describe, it, expect, vi } from 'vitest';
import { createPlatformSession } from '../../src/lib/integration/session';
import { createPageAssetServices } from '../../src/lib/page-assets';
import {
  isPlatformPath,
  normalizeRouteBase,
  platformPath,
} from '../../src/lib/integration/navigation';
import { requireFixtureValue } from '../support/require-fixture-value';
const config = {
  pageMetadataBaseUrl: '/java',
  dqeEndpoint: '',
  authToken: 'token-1',
  operatorId: 'a',
  workspaceId: 'w',
};
describe('platform instance boundary', (): void => {
  it('refreshes credentials per request and isolates separate readers without requiring DQE', async (): Promise<void> => {
    let first = { ...config };
    const headers: string[] = [];
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        headers.push(
          requireFixtureValue(new Headers(init?.headers).get('X-Auth-Token'), '鉴权请求头'),
        );
        return Response.json({ retCode: 'CBC.0000', total: 0, page_metadata_list: [] });
      },
    );
    const a = createPlatformSession({
      readConfig: (): {
        pageMetadataBaseUrl: string;
        dqeEndpoint: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } => first,
      fetchImpl,
    });
    const b = createPlatformSession({
      readConfig: (): {
        authToken: string;
        pageMetadataBaseUrl: string;
        dqeEndpoint: string;
        operatorId: string;
        workspaceId: string;
      } => ({ ...config, authToken: 'token-b' }),
      fetchImpl,
    });
    const aa = createPageAssetServices({ readConfig: a.readConfig, fetchImpl: a.fetchImpl });
    const bb = createPageAssetServices({ readConfig: b.readConfig, fetchImpl: b.fetchImpl });
    await aa.pageAssets.list({ page: 1, pageSize: 20 });
    first = { ...first, authToken: 'token-2' };
    await aa.pageAssets.list({ page: 1, pageSize: 20 });
    await bb.pageAssets.list({ page: 1, pageSize: 20 });
    expect(headers).toEqual(['token-1', 'token-2', 'token-b']);
    expect(a.isActive()).toBe(true);
    a.destroy();
    b.destroy();
  });
  it.each(['operatorId', 'workspaceId', 'pageMetadataBaseUrl', 'dqeEndpoint'] as const)(
    'invalidates on %s before any new send and unsubscribes once',
    async (field): Promise<void> => {
      let current = { ...config };
      let changed = (): void => {};
      const off = vi.fn();
      const event = vi.fn();
      const fetchImpl = vi.fn();
      const session = createPlatformSession({
        readConfig: (): {
          pageMetadataBaseUrl: string;
          dqeEndpoint: string;
          authToken: string;
          operatorId: string;
          workspaceId: string;
        } => current,
        fetchImpl,
        onEvent: event,
        subscribeConfig: (fn): Mock => {
          changed = fn;
          return off;
        },
      });
      current = { ...current, [field]: 'changed' };
      changed();
      await expect(session.fetchImpl('/test')).rejects.toThrow('会话不可用');
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(event).toHaveBeenCalledWith(expect.objectContaining({ code: 'session-invalidated' }));
      session.destroy();
      session.destroy();
      expect(off).toHaveBeenCalledTimes(1);
    },
  );
  it('aborts an outstanding request and never accepts a late response after logout', async (): Promise<void> => {
    let current: typeof config | null = { ...config };
    let finish!: (response: Response) => void;
    let signal: AbortSignal | undefined | null;
    const session = createPlatformSession({
      readConfig: (): {
        pageMetadataBaseUrl: string;
        dqeEndpoint: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } | null => current,
      fetchImpl: async (_input, init): Promise<Response> => {
        signal = init?.signal;
        return new Promise((resolve): void => {
          finish = resolve;
        });
      },
    });
    const pending = session.fetchImpl('/java');
    current = null;
    expect(session.readConfig()).toBeNull();
    expect(signal?.aborted).toBe(true);
    finish(Response.json({ ok: true }));
    await expect(pending).rejects.toThrow('旧请求结果不可用');
  });
  it('does not interpret token refresh as an identity change and reports 401 without retry', async (): Promise<void> => {
    const events = vi.fn();
    const fetchImpl = vi.fn(async (): Promise<Response> => new Response(null, { status: 401 }));
    const session = createPlatformSession({
      readConfig: (): {
        pageMetadataBaseUrl: string;
        dqeEndpoint: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } => config,
      fetchImpl,
      onEvent: events,
    });
    expect((await session.fetchImpl('/java')).status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ code: 'login-required' }));
    session.destroy();
  });
  it('does not invalidate the session when authToken is momentarily empty and classifies missing config vs invalidated session', async (): Promise<void> => {
    let current = { ...config };
    const fetchImpl = vi.fn();
    const events = vi.fn();
    const session = createPlatformSession({
      readConfig: (): typeof config => current,
      fetchImpl,
      onEvent: events,
    });
    const services = createPageAssetServices({
      readConfig: session.readConfig,
      fetchImpl: session.fetchImpl,
      isSessionActive: session.isActive,
    });
    const doc = {
      schemaVersion: '6.5',
      layout: 'report',
      id: 'p1',
      dataSources: {},
      sections: [],
    } as unknown as Parameters<typeof services.pageAssets.save>[0]['document'];
    current = { ...current, authToken: '' };
    expect(session.readConfig()).toBeNull();
    expect(session.isActive()).toBe(true);
    expect(events).not.toHaveBeenCalled();
    await expect(
      services.pageAssets.save({
        target: { kind: 'existing', revisionId: 'r1', asset: { pageId: 'p1', resourceId: 'm1' } },
        document: doc,
        intent: 'saveDraft',
      }),
    ).resolves.toMatchObject({ status: 'rejected', code: 'CONFIG_UNAVAILABLE' });
    current = { ...current, authToken: 'token-3' };
    expect(session.readConfig()?.authToken).toBe('token-3');
    expect(session.isActive()).toBe(true);
    current = { ...current, operatorId: 'b' };
    await expect(
      services.pageAssets.save({
        target: { kind: 'existing', revisionId: 'r1', asset: { pageId: 'p1', resourceId: 'm1' } },
        document: doc,
        intent: 'saveDraft',
      }),
    ).resolves.toMatchObject({ status: 'rejected', code: 'IDENTITY_CHANGED' });
    expect(session.isActive()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('allows cftk-only config without operatorId or workspaceId and sends only cftk on Java requests', async (): Promise<void> => {
    const captured: Headers[] = [];
    const session = createPlatformSession({
      readConfig: () => ({
        pageMetadataBaseUrl: '/java',
        cftk: 'om-cftk-1',
      }),
      fetchImpl: async (_input, init): Promise<Response> => {
        captured.push(new Headers(init?.headers));
        return Response.json({ retCode: 'CBC.0000', total: 0, page_metadata_list: [] });
      },
    });
    const services = createPageAssetServices({
      readConfig: session.readConfig,
      fetchImpl: session.fetchImpl,
      isSessionActive: session.isActive,
    });
    await services.pageAssets.list({ page: 1, pageSize: 20 });
    expect(session.isActive()).toBe(true);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.get('cftk')).toBe('om-cftk-1');
    expect(captured[0]?.has('X-Auth-Token')).toBe(false);
    expect(captured[0]?.has('X-Operator-Id')).toBe(false);
    session.destroy();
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
