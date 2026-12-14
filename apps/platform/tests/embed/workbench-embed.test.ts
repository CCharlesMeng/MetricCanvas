import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DisplayInputs, RuntimeDataGateway } from '@metriccanvas/engine';
import { createPlatformNavigation, type PlatformNavigation } from '../../src/lib/integration/navigation';
import { createPlatformServices } from '../../src/lib/integration/services';
import { createPlatformSession } from '../../src/lib/integration/session';
import { acquireWorkbenchStylesheet, resolveDefaultStylesheetUrl } from '../../src/embed/stylesheet';

function stubMemoryHost() {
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
  return { container: container as HTMLElement, pushState, replaceState, go, addWindowListener, location };
}

function stubNavigation(): PlatformNavigation {
  return {
    base: '/',
    replaceSearch: () => {},
    resolve: (path) => path,
    navigate: async () => false,
    canLeave: () => true,
    current: () => new URL('https://om.host.test/create'),
    checkpoint: () => ({ href: 'https://om.host.test/create', revision: 0 }),
    subscribe: () => () => {},
    registerGuard: () => () => {},
    destroy() {},
  };
}

function fakeDisplayInputs(label: string): DisplayInputs {
  return {
    getSnapshot: () => ({ contextKey: label, permissionRevision: '1', permissions: {}, values: {} }),
    subscribe: () => () => {},
  };
}

function fakeGateway(tag: string): RuntimeDataGateway {
  return {
    fetchData: vi.fn(async () => ({ rows: [{ tag }], totalCount: 1 })),
    fetchFilterCandidates: vi.fn(async () => ({ kind: 'values' as const, candidates: [] })),
    fetchMetricDefinitions: vi.fn(async () => []),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('memory navigation mode for embedded workbench', () => {
  it('initializes virtual routes without touching window.history or subscribing to popstate', async () => {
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

  it('enforces async leave guards and blocks navigation when denied', async () => {
    const host = stubMemoryHost();
    const navigation = createPlatformNavigation(host.container, '/', { mode: 'memory' });
    let allowed = false;
    const unregister = navigation.registerGuard(async () => allowed);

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

describe('host runtime bindings and hot updates', () => {
  it('prefers host-injected dataGateway and full embed bindings without requiring dqeEndpoint', () => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    const session = createPlatformSession({
      readConfig: () => ({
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
    const omRegionMap = { resolveViewport: vi.fn(async () => undefined) };
    const omDictionaries = { 'region-dept-short': (value: string | number) => String(value).replace(/地区部$/, '') };
    const omExportHandler = vi.fn(async () => ({ status: 'submitted' as const }));
    const omAuthHandler = vi.fn();
    const omAiSummary = { generate: vi.fn(async () => 'summary') };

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

  it('rejects invalid host runtime bindings fail-closed', () => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    const session = createPlatformSession({ readConfig: () => null });
    expect(() =>
      createPlatformServices(session, stubNavigation(), {
        embedded: true,
        runtime: { dataGateway: { notFetchData: true } },
      }),
    ).toThrow('runtime.dataGateway必须实现fetchData');
    expect(() =>
      createPlatformServices(session, stubNavigation(), {
        embedded: true,
        runtime: { exportHandler: 'not-a-function' },
      }),
    ).toThrow('runtime.exportHandler必须是函数');
    session.destroy();
  });

  it('treats omitted permissions as undefined and non-true permission payloads as false', () => {
    vi.stubGlobal('location', { origin: 'https://om.host.test' });
    const session = createPlatformSession({ readConfig: () => null });
    const services = createPlatformServices(session, stubNavigation(), { embedded: true });
    expect(services.runtime.hostCanExport).toBeUndefined();
    services.updateRuntime({ permissions: {} });
    expect(services.runtime.hostCanExport).toBe(false);
    services.updateRuntime({ permissions: { canExport: true } });
    expect(services.runtime.hostCanExport).toBe(true);
    session.destroy();
  });
});

describe('workbench embed stylesheet acquisition', () => {
  it('resolves sibling stylesheet relative to module URL and skips loading when disabled', async () => {
    expect(resolveDefaultStylesheetUrl('https://cdn.example/workbench/v1/metriccanvas-workbench.es.js')).toBe(
      'https://cdn.example/workbench/v1/metriccanvas-workbench.css',
    );
    const release = await acquireWorkbenchStylesheet(
      false,
      'https://cdn.example/workbench/v1/metriccanvas-workbench.es.js',
      true,
    );
    release();
  });

  it('deduplicates and reference-counts injected stylesheet links across concurrent mounts', async () => {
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
      querySelectorAll: () => links,
      createElement: () => {
        const link = {
          rel: '',
          href: '',
          dataset: {} as Record<string, string>,
          sheet: {},
          removed: false,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          remove() {
            link.removed = true;
            const index = links.indexOf(link);
            if (index >= 0) links.splice(index, 1);
          },
        };
        return link;
      },
      head: {
        appendChild(link: (typeof links)[number]) {
          links.push(link);
          return link;
        },
      },
    });

    const url = 'https://cdn.example/workbench/metriccanvas-workbench.css';
    const releaseA = await acquireWorkbenchStylesheet(url, 'https://cdn.example/workbench/entry.js', true);
    const releaseB = await acquireWorkbenchStylesheet(url, 'https://cdn.example/workbench/entry.js', true);
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe(url);

    releaseA();
    expect(links).toHaveLength(1);

    releaseB();
    expect(links).toHaveLength(0);
  });
});
