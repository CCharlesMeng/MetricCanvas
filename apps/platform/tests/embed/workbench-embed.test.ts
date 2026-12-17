import { type Mock, afterEach, describe, expect, it, vi } from 'vitest';
import { mountWorkbench, type WorkbenchEmbedOptions } from '../../src/embed/entry';
import { mountPlatform } from '../../src/lib/integration/mount';
import type { DisplayInputs, RuntimeDataGateway } from '@metriccanvas/engine';
import {
  createPlatformNavigation,
  type PlatformNavigation,
} from '../../src/lib/integration/navigation';
import { createPlatformServices } from '../../src/lib/integration/services';
import { createPlatformSession } from '../../src/lib/integration/session';
import {
  acquireWorkbenchStylesheet,
  resolveDefaultStylesheetUrl,
} from '../../src/embed/stylesheet';

interface MemoryHost {
  container: HTMLElement;
  pushState: Mock;
  replaceState: Mock;
  go: Mock;
  addWindowListener: Mock<
    (
      type: string,
      callback: EventListenerOrEventListenerObject | null,
      options?: AddEventListenerOptions | boolean,
    ) => void
  >;
  location: { href: string; origin: string };
}

function stubMemoryHost(): MemoryHost {
  const origin = 'https://om.host.test';
  const location = { href: `${origin}/om/dashboard`, origin };
  const pushState = vi.fn();
  const replaceState = vi.fn();
  const go = vi.fn();
  const history = { state: { angularNav: 1 }, pushState, replaceState, go };
  const windowTarget = new EventTarget();
  const addWindowListener = vi.spyOn(windowTarget, 'addEventListener');
  const container = new EventTarget();
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  vi.stubGlobal('window', windowTarget);
  return {
    container: container as HTMLElement,
    pushState,
    replaceState,
    go,
    addWindowListener,
    location,
  };
}

function stubNavigation(): PlatformNavigation {
  return {
    base: '/',
    replaceSearch: (): void => {},
    resolve: (path): string => path,
    navigate: async (): Promise<false> => false,
    canLeave: (): true => true,
    current: (): URL => new URL('https://om.host.test/create'),
    checkpoint: (): { href: string; revision: number } => ({
      href: 'https://om.host.test/create',
      revision: 0,
    }),
    subscribe: (): (() => void) => (): void => {},
    registerGuard: (): (() => void) => (): void => {},
    destroy(): void {},
  };
}

function fakeDisplayInputs(label: string): DisplayInputs {
  return {
    getSnapshot: (): {
      contextKey: string;
      permissionRevision: string;
      permissions: Record<string, never>;
      values: Record<string, never>;
    } => ({
      contextKey: label,
      permissionRevision: '1',
      permissions: {},
      values: {},
    }),
    subscribe: (): (() => void) => (): void => {},
  };
}

function fakeGateway(tag: string): RuntimeDataGateway {
  return {
    fetchData: vi.fn(
      async (): Promise<{ rows: Array<{ tag: string }>; totalCount: number }> => ({
        rows: [{ tag }],
        totalCount: 1,
      }),
    ),
    fetchFilterCandidates: vi.fn(
      async (): Promise<{ kind: 'values'; candidates: never[] }> => ({
        kind: 'values' as const,
        candidates: [],
      }),
    ),
    fetchMetricDefinitions: vi.fn(async (): Promise<never[]> => []),
  };
}

afterEach((): void => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('memory navigation mode for embedded workbench', (): void => {
  it('initializes virtual routes without touching window.history or subscribing to popstate', async (): Promise<void> => {
    const host = stubMemoryHost();
    const navigation = createPlatformNavigation(host.container, '/', {
      mode: 'memory',
      initialPath: '/create?page=ioc-overview&resource=res-1',
    });

    expect(navigation.current().pathname).toBe('/create');
    expect(navigation.current().searchParams.get('page')).toBe('ioc-overview');
    expect(navigation.current().searchParams.get('resource')).toBe('res-1');
    expect(host.pushState).not.toHaveBeenCalled();
    expect(host.replaceState).not.toHaveBeenCalled();
    expect(host.go).not.toHaveBeenCalled();
    expect(host.addWindowListener).not.toHaveBeenCalledWith('popstate', expect.anything());

    expect(await navigation.navigate('/manage')).toBe(true);
    expect(navigation.current().pathname).toBe('/manage');
    expect(host.pushState).not.toHaveBeenCalled();
    expect(host.replaceState).not.toHaveBeenCalled();
    expect(host.location.href).toBe('https://om.host.test/om/dashboard');

    navigation.replaceSearch('page=2&state=published');
    expect(navigation.current().searchParams.get('page')).toBe('2');
    expect(host.replaceState).not.toHaveBeenCalled();
    navigation.destroy();
  });

  it('enforces async leave guards and blocks navigation when denied', async (): Promise<void> => {
    const host = stubMemoryHost();
    const navigation = createPlatformNavigation(host.container, '/', { mode: 'memory' });
    let allowed = false;
    const unregister = navigation.registerGuard(async (): Promise<boolean> => allowed);

    expect(await navigation.canLeave()).toBe(false);
    expect(await navigation.navigate('/manage')).toBe(false);
    expect(navigation.current().pathname).toBe('/create');

    allowed = true;
    expect(await navigation.canLeave()).toBe(true);
    expect(await navigation.navigate('/manage')).toBe(true);
    expect(navigation.current().pathname).toBe('/manage');

    unregister();
    navigation.destroy();
  });
});

describe('host runtime bindings and hot updates', (): void => {
  it('prefers host-injected dataGateway and full embed bindings without requiring dqeEndpoint', (): void => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    const session = createPlatformSession({
      readConfig: (): {
        pageMetadataBaseUrl: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } => ({
        pageMetadataBaseUrl: 'https://om.host.test/pages',
        authToken: 'token-1',
        operatorId: 'user-1',
        workspaceId: 'ws-1',
      }),
    });
    const omGatewayA = fakeGateway('app-a');
    const omGatewayB = fakeGateway('app-b');
    const omDisplayInputsA = fakeDisplayInputs('app-a');
    const omDisplayInputsB = fakeDisplayInputs('app-b');
    const omRegionMap = { resolveViewport: vi.fn(async (): Promise<undefined> => undefined) };
    const omDictionaries = {
      'region-dept-short': (value: string | number): string => String(value).replace(/地区部$/, ''),
    };
    const omExportHandler = vi.fn(
      async (): Promise<{ status: 'submitted' }> => ({ status: 'submitted' as const }),
    );
    const omAuthHandler = vi.fn();
    const omAiSummary = { generate: vi.fn(async (): Promise<string> => 'summary') };

    const services = createPlatformServices(session, stubNavigation(), {
      embedded: true,
      runtime: {
        dataGateway: omGatewayA,
        displayInputs: omDisplayInputsA,
        displayDictionaries: omDictionaries,
        regionMap: omRegionMap,
        permissions: { canExport: true },
        exportHandler: omExportHandler,
        aiSummary: omAiSummary,
        onAuthRequired: omAuthHandler,
        locale: 'zh-CN',
      },
    });

    expect(services.dataGateway).toBe(omGatewayA);
    expect(services.workbenchGateway).toBe(omGatewayA);
    expect(services.displayInputs).toBe(omDisplayInputsA);
    expect(services.runtime.displayDictionaries).toBe(omDictionaries);
    expect(services.runtime.regionMap).toBe(omRegionMap);
    expect(services.runtime.hostCanExport).toBe(true);
    expect(services.runtime.exportHandler).toBe(omExportHandler);
    expect(services.runtime.aiSummary).toBe(omAiSummary);
    expect(services.runtime.onAuthRequired).toBe(omAuthHandler);
    expect(services.runtime.locale).toBe('zh-CN');

    services.updateRuntime({
      dataGateway: omGatewayB,
      displayInputs: omDisplayInputsB,
      permissions: { canExport: false },
      locale: 'en-US',
    });

    expect(services.dataGateway).toBe(omGatewayB);
    expect(services.workbenchGateway).toBe(omGatewayB);
    expect(services.displayInputs).toBe(omDisplayInputsB);
    expect(services.runtime.hostCanExport).toBe(false);
    expect(services.runtime.locale).toBe('en-US');
    expect(services.runtime.regionMap).toBeUndefined();
    expect(services.runtime.displayDictionaries).toBeUndefined();
    session.destroy();
  });

  it('rejects invalid host runtime bindings fail-closed', (): void => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    const session = createPlatformSession({ readConfig: (): null => null });
    expect(
      (): ReturnType<typeof createPlatformServices> =>
        createPlatformServices(session, stubNavigation(), {
          embedded: true,
          runtime: { dataGateway: { notFetchData: true } },
        }),
    ).toThrow('runtime.dataGateway必须实现fetchData');
    expect(
      (): ReturnType<typeof createPlatformServices> =>
        createPlatformServices(session, stubNavigation(), {
          embedded: true,
          runtime: { exportHandler: 'not-a-function' },
        }),
    ).toThrow('runtime.exportHandler必须是函数');
    session.destroy();
  });

  it('treats omitted permissions as undefined and non-true permission payloads as false', (): void => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    const session = createPlatformSession({ readConfig: (): null => null });
    const services = createPlatformServices(session, stubNavigation(), { embedded: true });
    expect(services.runtime.hostCanExport).toBeUndefined();
    services.updateRuntime({ permissions: {} });
    expect(services.runtime.hostCanExport).toBe(false);
    services.updateRuntime({ permissions: { canExport: true } });
    expect(services.runtime.hostCanExport).toBe(true);
    session.destroy();
  });

  it(
    'preserves class-instance dataGateway prototype methods, this binding, private fields and abort signals when merged with filterCandidates',
    async (): Promise<void> => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    class ClassBasedGateway implements RuntimeDataGateway {
      readonly #secretPrefix: string;
      readonly tag: string;
      lastAborted = false;

      constructor(prefix: string, tag: string) {
        this.#secretPrefix = prefix;
        this.tag = tag;
      }

      async fetchData(
        _query: Parameters<RuntimeDataGateway['fetchData']>[0],
        _ctx?: NonNullable<Parameters<RuntimeDataGateway['fetchData']>[1]>,
        signal?: AbortSignal,
      ): Promise<{ rows: Array<{ value: string }>; totalCount: number }> {
        this.lastAborted = Boolean(signal?.aborted);
        return { rows: [{ value: `${this.#secretPrefix}:${this.tag}` }], totalCount: 1 };
      }

      async fetchMetricDefinitions(codes: string[]): Promise<never[]> {
        void this.#secretPrefix;
        void codes;
        return [];
      }
    }

    const session = createPlatformSession({
      readConfig: (): {
        pageMetadataBaseUrl: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } => ({
        pageMetadataBaseUrl: 'https://om.host.test/pages',
        authToken: 'token-1',
        operatorId: 'user-1',
        workspaceId: 'ws-1',
      }),
    });
    const classGateway = new ClassBasedGateway('om-secret', 'prod');
    const fetchFilterCandidates = vi.fn(
      async (): Promise<{ kind: 'values'; candidates: Array<{ value: string; label: string }> }> => ({
        kind: 'values',
        candidates: [{ value: 'cn', label: '中国区' }],
      }),
    );

    const services = createPlatformServices(session, stubNavigation(), {
      embedded: true,
      filterCandidates: { fetchFilterCandidates },
      runtime: { dataGateway: classGateway },
    });

    expect(services.dataGateway).toBeInstanceOf(ClassBasedGateway);
    const controller = new AbortController();
    controller.abort();
    const data = await services.dataGateway.fetchData(
      {} as Parameters<RuntimeDataGateway['fetchData']>[0],
      undefined,
      controller.signal,
    );
    expect(data).toEqual({ rows: [{ value: 'om-secret:prod' }], totalCount: 1 });
    expect(classGateway.lastAborted).toBe(true);
    expect(await services.dataGateway.fetchMetricDefinitions?.(['m1'])).toEqual([]);

    const candidates = await services.dataGateway.fetchFilterCandidates?.(
      {
        filterId: 'region',
        dimension: 'region',
        constraints: { dimensions: {}, times: {} },
      },
      { signal: new AbortController().signal },
    );
    expect(candidates).toEqual({
      kind: 'values',
      candidates: [{ value: 'cn', label: '中国区' }],
    });
    expect(fetchFilterCandidates).toHaveBeenCalledTimes(1);
    session.destroy();
  });
});

describe('workbench embed stylesheet acquisition', (): void => {
  it('resolves sibling stylesheet relative to module URL and skips loading when disabled', async (): Promise<void> => {
    expect(
      resolveDefaultStylesheetUrl('https://cdn.example/workbench/v1/metriccanvas-workbench.es.js'),
    ).toBe('https://cdn.example/workbench/v1/metriccanvas-workbench.css');
    const release = await acquireWorkbenchStylesheet(
      false,
      'https://cdn.example/workbench/v1/metriccanvas-workbench.es.js',
      true,
    );
    release();
  });

  it('deduplicates and reference-counts injected stylesheet links across concurrent mounts', async (): Promise<void> => {
    const links: Array<{
      rel: string;
      href: string;
      dataset: Record<string, string>;
      sheet: object | null;
      removed: boolean;
      addEventListener: ReturnType<typeof vi.fn>;
      removeEventListener: ReturnType<typeof vi.fn>;
      remove: () => void;
    }> = [];
    vi.stubGlobal('document', {
      baseURI: 'https://om.host.test/app/',
      querySelectorAll: (): typeof links => links,
      createElement: (): (typeof links)[number] & { sheet: object } => {
        const link = {
          rel: '',
          href: '',
          dataset: {} as Record<string, string>,
          sheet: {},
          removed: false,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          remove(): void {
            link.removed = true;
            const index = links.indexOf(link);
            if (index >= 0) {
              links.splice(index, 1);
            }
          },
        };
        return link;
      },
      head: {
        appendChild(link: (typeof links)[number]): (typeof links)[number] {
          links.push(link);
          return link;
        },
      },
    });

    const url = 'https://cdn.example/workbench/metriccanvas-workbench.css';
    const releaseA = await acquireWorkbenchStylesheet(
      url,
      'https://cdn.example/workbench/entry.js',
      true,
    );
    const releaseB = await acquireWorkbenchStylesheet(
      url,
      'https://cdn.example/workbench/entry.js',
      true,
    );
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe(url);

    releaseA();
    expect(links).toHaveLength(1);

    releaseB();
    expect(links).toHaveLength(0);
  });
});

// 入口必须先校验宿主，再向 Svelte 挂载层交付规范化后的配置。
vi.mock('../../src/lib/integration/mount', (): object => ({
  mountPlatform: vi.fn(async (): Promise<object> => ({ destroy: vi.fn() })),
}));

describe('工作台 SDK 宿主接线', (): void => {
  class Host {}
  const readConfig = (): null => null;

  it('非浏览器环境、无匹配、重复或非 HTML 节点均不可作为目标', async (): Promise<void> => {
    vi.mocked(mountPlatform).mockClear();
    vi.stubGlobal('document', undefined);
    await expect(mountWorkbench('#host', { readConfig })).rejects.toThrow('浏览器环境');
    const querySelectorAll = vi
      .fn()
      .mockReturnValueOnce([])
      .mockReturnValueOnce([new Host(), new Host()])
      .mockReturnValueOnce([{}]);
    vi.stubGlobal('document', { querySelectorAll });
    vi.stubGlobal('HTMLElement', Host);
    await expect(mountWorkbench('#host', { readConfig })).rejects.toThrow('找不到工作台挂载目标');
    await expect(mountWorkbench('#host', { readConfig })).rejects.toThrow('必须唯一');
    await expect(mountWorkbench('#host', { readConfig })).rejects.toThrow('不是 HTMLElement');
    await expect(mountWorkbench({} as HTMLElement, { readConfig })).rejects.toThrow(
      'HTMLElement 或 CSS',
    );
    expect(mountPlatform).not.toHaveBeenCalled();
  });

  it.each([
    [null, '配置对象'],
    [{}, 'readConfig'],
    [{ readConfig, routingMode: 'invalid' }, 'routingMode'],
    [{ readConfig, subscribeConfig: false }, '配置订阅'],
    [{ readConfig, readPanguDeployment: false }, '盘古配置读取入口'],
    [{ readConfig, configChanges: 'invalid' }, '配置变化策略'],
  ] as const)('拒绝无效宿主参数（%s）', async (options, reason): Promise<void> => {
    vi.mocked(mountPlatform).mockClear();
    vi.stubGlobal('document', {});
    vi.stubGlobal('HTMLElement', Host);
    const element = new Host() as HTMLElement;
    await expect(mountWorkbench(element, options as WorkbenchEmbedOptions)).rejects.toThrow(reason);
    expect(mountPlatform).not.toHaveBeenCalled();
  });

  it('选择器命中后使用内存导航，根据订阅入口区分刷新策略，保留显式策略', async (): Promise<void> => {
    const host = new Host();
    const subscribeConfig = vi.fn();
    vi.stubGlobal('document', { querySelectorAll: (): Host[] => [host] });
    vi.stubGlobal('HTMLElement', Host);
    const scenarios = [
      [{}, 'reload'],
      [{ subscribeConfig }, 'subscribe'],
      [{ subscribeConfig, configChanges: 'reload' }, 'reload'],
    ] as const;
    for (const [changes, configChanges] of scenarios) {
      const handle = await mountWorkbench('#host', {
        readConfig,
        stylesheetUrl: false,
        ...changes,
      });
      expect(mountPlatform).toHaveBeenLastCalledWith(
        host,
        expect.objectContaining({
          readConfig,
          routingMode: 'memory',
          configChanges,
        }),
        true,
      );
      await handle.destroy();
    }
  });
});
