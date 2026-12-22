import { type Mock, afterEach, describe, expect, it, vi } from 'vitest';
import { createPlatformServices } from '../../src/lib/integration/services';
import { createPlatformSession } from '../../src/lib/integration/session';
import type { PlatformNavigation } from '../../src/lib/integration/navigation';
import { bootstrapStandaloneDialogue, createDefaultDialogueAdapter } from '../../src/lib/dialogue';
import type { DialogueAdapter } from '../../src/lib/dialogue/port';
import type { ReadPanguDeployment } from '../../src/lib/integration/contract';
import { connectPortal } from '../../src/microfrontend/portal-config';

// The service factory only reads base; navigation itself is outside this SDK boundary.
function navigation(): PlatformNavigation {
  return {
    base: '/metrics',
    replaceSearch: (): void => {},
    resolve: (path): string => `/metrics${path}`,
    navigate: async (): Promise<false> => false,
    canLeave: (): true => true,
    current: (): URL => new URL('https://platform.test/metrics'),
    checkpoint: (): { href: string; revision: number } => ({
      href: 'https://platform.test/metrics',
      revision: 0,
    }),
    subscribe: (): (() => void) => (): void => {},
    registerGuard: (): (() => void) => (): void => {},
    destroy(): void {},
  };
}

afterEach((): void => {
  vi.unstubAllGlobals();
});

describe('platform dialogue assembly', (): void => {
  function services(
    dialogueAdapter?: DialogueAdapter,
    readPanguDeployment?: ReadPanguDeployment,
  ): ReturnType<typeof createPlatformServices> {
    vi.stubGlobal('location', { origin: 'https://platform.test' });
    const session = createPlatformSession({ readConfig: (): null => null });
    return createPlatformServices(session, navigation(), {
      embedded: true,
      dialogueAdapter,
      readPanguDeployment,
    });
  }

  it('mounts the configured SDK when the portal omits an adapter, and releases only its instance', async (): Promise<void> => {
    const destroy = vi.fn();
    const renderChat = vi.fn();
    const instance = vi.fn((): { renderChat: Mock; destroy: Mock } => ({ renderChat, destroy }));
    vi.stubGlobal('window', {
      __METRICCANVAS_PANGU__: { resourceUrl: '/sdk.js', version: '1' },
      location: { href: 'https://platform.test/metrics' },
      pangu: { instance },
    });
    const script = { src: 'https://platform.test/sdk.js?v=1' };
    vi.stubGlobal('document', { scripts: [script] });
    const host = { id: 'portal-container', isConnected: true } as HTMLElement;
    const platform = services();
    const stop = await platform.dialogueAdapter.mount(host);
    expect(instance).toHaveBeenCalledExactlyOnceWith(host.id);
    expect(renderChat).toHaveBeenCalledWith(
      `#${host.id}`,
      expect.objectContaining({ instanceId: host.id }),
    );
    stop();
    stop();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(host.id).toBe('portal-container');
    expect(document.scripts[0]).toBe(script);
    platform.session.destroy();
  });

  it('uses an injected adapter without requiring platform SDK configuration', async (): Promise<void> => {
    vi.stubGlobal('window', {});
    const stop = vi.fn();
    const adapter = { mount: vi.fn(async (): Promise<Mock> => stop) };
    const read = vi.fn((): never => {
      throw Error('must not read default SDK config');
    });
    const platform = services(adapter, read);
    const host = {} as HTMLElement;
    const cleanup = await platform.dialogueAdapter.mount(host);
    expect(adapter.mount).toHaveBeenCalledExactlyOnceWith(host);
    cleanup();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    platform.session.destroy();
  });

  it('carries an external deployment reader through connectPortal into the default SDK', async (): Promise<void> => {
    const instance = vi.fn((): { renderChat: Mock; destroy: Mock } => ({
      renderChat: vi.fn(),
      destroy: vi.fn(),
    }));
    vi.stubGlobal('window', {
      location: { href: 'https://platform.test/metrics' },
      pangu: { instance },
    });
    vi.stubGlobal('document', { scripts: [{ src: 'https://platform.test/sdk.js?v=1' }] });
    vi.stubGlobal('location', { origin: 'https://platform.test' });
    const read = vi.fn((): { resourceUrl: string; version: string } => ({
      resourceUrl: '/sdk.js',
      version: '1',
    }));
    const connection = await connectPortal(
      { appList: [], roleList: [] },
      {
        contractVersion: '1',
        connect: (): {
          props: {
            routeBase: string;
            readConfig: () => null;
            configChanges: 'reload';
            readPanguDeployment: Mock<() => { resourceUrl: string; version: string }>;
          };
        } => ({
          props: {
            routeBase: '/metrics',
            readConfig: (): null => null,
            configChanges: 'reload',
            readPanguDeployment: read,
          },
        }),
      },
    );
    const session = createPlatformSession(connection.props);
    const platform = createPlatformServices(session, navigation(), {
      ...connection.props,
      embedded: true,
    });
    expect(read).not.toHaveBeenCalled();
    (await platform.dialogueAdapter.mount({ id: '', isConnected: true } as HTMLElement))();
    expect(read).toHaveBeenCalledTimes(1);
    expect(instance).toHaveBeenCalledTimes(1);
    session.destroy();
    await connection.disconnect();
  });

  it('starts without SDK configuration and reports the missing deployment only when dialogue mounts', async (): Promise<void> => {
    vi.stubGlobal('window', {});
    const platform = services();
    await expect(platform.dialogueAdapter.mount({} as HTMLElement)).rejects.toThrow(
      '未配置盘古静态资源地址和版本号',
    );
    platform.session.destroy();
  });
});

it('shares the trusted candidate port with reading and workbench preview gateways', async (): Promise<void> => {
  vi.stubGlobal('location', { origin: 'https://platform.test' });
  const session = createPlatformSession({
    readConfig: (): {
      operatorId: string;
      workspaceId: string;
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
    } => ({
      operatorId: 'actor',
      workspaceId: 'workspace',
      dqeEndpoint: 'https://platform.test/dqe',
      pageMetadataBaseUrl: 'https://platform.test/pages',
      authToken: 'token',
    }),
  });
  const fetchFilterCandidates = vi.fn(
    async (): Promise<{ kind: 'unconfigured' }> => ({ kind: 'unconfigured' as const }),
  );
  const services = createPlatformServices(session, navigation(), {
    embedded: true,
    filterCandidates: { fetchFilterCandidates },
  });
  const request = {
    filterId: 'model',
    dimension: 'model',
    constraints: { dimensions: {}, times: {} },
  };
  const signal = new AbortController().signal;
  if (
    !services.dataGateway.fetchFilterCandidates ||
    !services.workbenchGateway.fetchFilterCandidates
  ) {
    throw Error('阅读与工作台预览均须提供维度候选查询');
  }
  await services.dataGateway.fetchFilterCandidates(request, { signal });
  await services.workbenchGateway.fetchFilterCandidates(request, { signal });
  expect(fetchFilterCandidates).toHaveBeenCalledTimes(2);
  session.destroy();
});

it('wires requestLogin into default gateways and pageAssets, and exposes standalone bootstrap defaults', async (): Promise<void> => {
  vi.stubGlobal('location', { origin: 'https://platform.test' });
  expect(bootstrapStandaloneDialogue()).toEqual({});
  expect(typeof createDefaultDialogueAdapter().mount).toBe('function');

  const requestLogin = vi.fn();
  const session = createPlatformSession({
    readConfig: (): { dqeEndpoint: string; pageMetadataBaseUrl: string } => ({
      dqeEndpoint: 'https://platform.test/dqe',
      pageMetadataBaseUrl: 'https://platform.test/pages',
    }),
    fetchImpl: async (): Promise<Response> =>
      Response.json({ retCode: 'UNAUTHENTICATED', retDesc: 'expired' }),
  });
  const platform = createPlatformServices(session, navigation(), {
    embedded: true,
    requestLogin,
  });
  await expect(platform.pageAssets.list({ page: 1, pageSize: 10 })).rejects.toMatchObject({
    code: 'UNAUTHENTICATED',
  });
  expect(requestLogin).toHaveBeenCalledTimes(1);

  await expect(
    platform.dataGateway.fetchData({
      language: 'dqe',
      body: {
        dsl_list: [
          { output_metrics: ['m'], output_dims: [], filter: { dims: [], metrics: [] }, order: {} },
        ],
      },
      fieldMappings: { m: { queryField: 'm', type: 'number', role: 'measure' } },
      filterValues: [],
    }),
  ).rejects.toMatchObject({ code: 'DQE_ENVELOPE_ERROR' });
  expect(requestLogin).toHaveBeenCalledTimes(2);
  session.destroy();
});

it('invokes requestLogin exactly once per HTTP 401 request across pageAssets and dataGateway', async (): Promise<void> => {
  vi.stubGlobal('location', { origin: 'https://platform.test' });
  const requestLogin = vi.fn();
  const events = vi.fn();
  const session = createPlatformSession({
    readConfig: (): { dqeEndpoint: string; pageMetadataBaseUrl: string } => ({
      dqeEndpoint: 'https://platform.test/dqe',
      pageMetadataBaseUrl: 'https://platform.test/pages',
    }),
    onEvent: events,
    fetchImpl: async (): Promise<Response> => new Response(null, { status: 401 }),
  });
  const platform = createPlatformServices(session, navigation(), {
    embedded: true,
    requestLogin,
  });

  await expect(platform.pageAssets.list({ page: 1, pageSize: 10 })).rejects.toMatchObject({
    code: 'DQE_AUTH_REQUIRED',
  });
  expect(requestLogin).toHaveBeenCalledTimes(1);

  await expect(
    platform.dataGateway.fetchData({
      language: 'dqe',
      body: {
        dsl_list: [
          { output_metrics: ['m'], output_dims: [], filter: { dims: [], metrics: [] }, order: {} },
        ],
      },
      fieldMappings: { m: { queryField: 'm', type: 'number', role: 'measure' } },
      filterValues: [],
    }),
  ).rejects.toMatchObject({ code: 'DQE_AUTH_REQUIRED' });
  expect(requestLogin).toHaveBeenCalledTimes(2);
  expect(events).toHaveBeenCalledTimes(2);
  session.destroy();
});
