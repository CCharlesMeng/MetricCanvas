import { type Mock, afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import {
  createPlatformNavigation,
  type PlatformNavigation,
} from '../../src/lib/integration/navigation';
import type { PlatformServices } from '../../src/lib/integration/services';
import type { PageRevision } from '../../src/lib/page-assets/contract';
import { editPageTitle } from '../../src/lib/workbench/editing/document-edit';
import {
  unavailableHumanConfirmation,
  unavailablePublicationPort,
} from '../../src/lib/workbench/publishing/authoring-publication';
import {
  type AuthoringPort,
  confirmedPageAssetCapabilities,
  createAuthoringCoordinator,
} from '../../src/lib/workbench/session/authoring-coordinator';
import { unavailableStableSave } from '../../src/lib/workbench/session/authoring-sync';
import { DRAFT_SAVED_EVENT, type SavedDraft } from '../../src/lib/dialogue/port';
import { APPLY_PAGE_EVENT } from '../../src/lib/workbench/ai-bridge/apply-page';
import {
  mountWorkbenchSession,
  type WorkbenchMountContext,
} from '../../src/lib/workbench/mount-workbench';
import { flushWorkbenchActiveInput, scrollComponentIntoView } from '../../src/lib/workbench/workbench-dom';
import { CLOUD_NAVIGATION_NOTICE } from '../../src/lib/workbench/workbench-guards';
import {
  commitWorkbenchPageTitle,
  executeWorkbenchSaveRevision,
  manageWorkbenchPageRecord,
} from '../../src/lib/workbench/workbench-actions';
import { WorkbenchStore } from '../../src/lib/workbench/workbench-store.svelte';
import documentFixture from './fixtures/document-edit.json';
import { requireFixtureValue } from '../support/require-fixture-value';

function fixtureRevision(id = 'r1', revisionNumber = 1, isDraft = true): PageRevision {
  const doc = structuredClone(documentFixture) as unknown as PageRevision['document'];
  return {
    pageId: String(doc.id),
    resourceId: 'res-session-1',
    revisionId: id,
    revisionNumber,
    isDraft,
    document: doc,
    baseRevisionId: null,
    contentHash: '',
    dataContextVersion: null,
    createdBy: 'tester',
    createdAt: '2026-12-14T00:00:00Z',
  };
}

interface MemoryObjectStore {
  get: (key: string) => Record<string, unknown>;
  put: (val: unknown, key: string) => void;
}

function stubMemoryIndexedDB(): Map<string, unknown> {
  const store = new Map<string, unknown>();
  const factory = {
    open: (): Record<string, unknown> => {
      const req: Record<string, unknown> = {};
      queueMicrotask((): void => {
        const db = {
          close: (): void => {},
          createObjectStore: (): Record<string, never> => ({}),
          transaction: (): Record<string, unknown> & {
            objectStore: () => MemoryObjectStore;
            abort: () => void;
          } => {
            const tx: Record<string, unknown> = {};
            const objectStore = {
              get: (key: string): Record<string, unknown> => {
                const getReq: Record<string, unknown> = { result: store.get(key) };
                queueMicrotask((): void => {
                  (getReq.onsuccess as (() => void) | undefined)?.();
                  (tx.oncomplete as (() => void) | undefined)?.();
                });
                return getReq;
              },
              put: (val: unknown, key: string): void => {
                store.set(key, structuredClone(val));
              },
            };
            return Object.assign(tx, {
              objectStore: (): MemoryObjectStore => objectStore,
              abort: (): void => (tx.onabort as (() => void) | undefined)?.(),
            });
          },
        };
        req.result = db;
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };
  vi.stubGlobal('indexedDB', factory);
  return store;
}

function createWindowStub(): {
  windowStub: EventTarget & { confirm: Mock<() => boolean> };
  confirm: Mock<() => boolean>;
} {
  stubMemoryIndexedDB();
  const target = new EventTarget();
  const confirm = vi.fn((): boolean => true);
  const stub = Object.assign(target, { confirm });
  vi.stubGlobal('window', stub);
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('navigator', { onLine: true, platform: 'MacIntel', userAgent: 'Mac' });
  return { windowStub: stub, confirm };
}

function createBrowserEnv(
  mode: 'browser' | 'memory',
  path = '/create?task=t-1',
): ReturnType<typeof createWindowStub> & {
  navigation: ReturnType<typeof createPlatformNavigation>;
} {
  stubMemoryIndexedDB();
  const origin = 'https://portal.test';
  const location = { href: new URL(path, origin).href, origin };
  const windowTarget = new EventTarget();
  const confirm = vi.fn((): boolean => true);
  const windowStub = Object.assign(windowTarget, { confirm });
  const container = new EventTarget();
  const entries: Array<{ url: string; state: unknown }> = [{ url: location.href, state: null }];
  let position = 0;
  const history = {
    get state(): unknown {
      return entries[position]?.state ?? null;
    },
    replaceState(state: unknown, _unused: string, target: string | URL): void {
      location.href = new URL(target, location.href).href;
      entries[position] = { state: structuredClone(state), url: location.href };
    },
    pushState(state: unknown, _unused: string, target: string | URL): void {
      location.href = new URL(target, location.href).href;
      entries.splice(position + 1);
      entries.push({ state: structuredClone(state), url: location.href });
      position += 1;
    },
    go: vi.fn(),
  };
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('navigator', { onLine: true, platform: 'MacIntel', userAgent: 'Mac' });
  const navigation = createPlatformNavigation(container as HTMLElement, '/', {
    mode,
    initialPath: mode === 'memory' ? path : undefined,
  });
  return { navigation, windowStub, confirm };
}

interface MountFixture {
  ctx: WorkbenchMountContext;
  store: WorkbenchStore;
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
  port: AuthoringPort;
  revision: PageRevision;
  guards: Array<{
    guard: (destination?: URL) => boolean | Promise<boolean>;
    urgent?: () => boolean;
  }>;
  workSessionUnregister: Mock;
  setActive: (next: boolean) => void;
  triggerInvalidate: () => void;
}

function createMountFixture(options?: {
  navigation?: PlatformNavigation;
  taskUrl?: URL;
  active?: boolean;
  saveRevision?: AuthoringPort['saveRevision'];
  eventTarget?: EventTarget;
  readSavedDraft?: NonNullable<AuthoringPort['readSavedDraft']>;
}): MountFixture {
  const revision = fixtureRevision();
  let saveCount = 0;
  const port: AuthoringPort = {
    capabilities: {
      ...confirmedPageAssetCapabilities,
      exactDraftRead: Boolean(options?.readSavedDraft),
    },
    readSavedDraft: options?.readSavedDraft,
    getLatest: vi.fn(async (): Promise<PageRevision> => revision),
    getRevision: vi.fn(async (): Promise<PageRevision> => revision),
    saveRevision:
      options?.saveRevision ??
      vi.fn(async (): Promise<PageRevision> => {
        saveCount += 1;
        return fixtureRevision(`r${saveCount + 1}`, saveCount + 1, true);
      }),
  };
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    localTaskId: options?.taskUrl?.searchParams.get('task') ?? undefined,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: 'tester',
      workspaceId: 'ws-1',
    }),
    operationId: (): string => `op-${saveCount + 1}`,
  });
  const store = new WorkbenchStore(coordinator);
  const guards: Array<{
    guard: (destination?: URL) => boolean | Promise<boolean>;
    urgent?: () => boolean;
  }> = [];
  const invalidationListeners = new Set<() => void>();
  const workSessionUnregister = vi.fn();

  const navigation: PlatformNavigation = options?.navigation ?? {
    base: '',
    replaceSearch: (): void => {},
    resolve: (path): string => path,
    navigate: async (): Promise<true> => true,
    canLeave: (): true => true,
    current: (): URL => options?.taskUrl ?? new URL('https://portal.test/create?task=t-1'),
    checkpoint: (): { href: string; revision: number } => ({
      href: 'https://portal.test/create?task=t-1',
      revision: 0,
    }),
    subscribe: (): (() => void) => (): void => {},
    registerGuard: (guard, urgent): (() => void) => {
      const entry = { guard, urgent };
      guards.push(entry);
      return (): void => {
        const index = guards.indexOf(entry);
        if (index >= 0) {
          guards.splice(index, 1);
        }
      };
    },
    destroy: (): void => {},
  };

  const services = {
    embedded: false,
    navigation,
    eventTarget: options?.eventTarget ?? new EventTarget(),
    session: {
      readConfig: (): {
        pageMetadataBaseUrl: string;
        dqeEndpoint: string;
        authToken: string;
        operatorId: string;
        workspaceId: string;
      } => ({
        pageMetadataBaseUrl: 'https://portal.test/pages',
        dqeEndpoint: 'https://portal.test/dqe',
        authToken: 'token',
        operatorId: 'tester',
        workspaceId: 'ws-1',
      }),
      onInvalidate: (listener: () => void): (() => boolean) => {
        invalidationListeners.add(listener);
        return (): boolean => invalidationListeners.delete(listener);
      },
    },
    workSession: {
      register: vi.fn((): Mock => workSessionUnregister),
      forgetAsset: vi.fn(async (): Promise<void> => {}),
      snapshot: (): { directory: string } => ({ directory: '/manage' }),
    },
    workbenchGateway: undefined,
  } as unknown as PlatformServices;

  let active = options?.active ?? true;
  const ctx: WorkbenchMountContext = {
    store,
    taskUrl: options?.taskUrl ?? new URL('https://portal.test/create?task=t-1'),
    services,
    authoringPort: port,
    stableSavePort: unavailableStableSave,
    dialogueAdapter: {
      mount: (): (() => void) => (): void => {},
    } as unknown as WorkbenchMountContext['dialogueAdapter'],
    publicationPort: unavailablePublicationPort,
    humanConfirmation: unavailableHumanConfirmation,
    getActive: (): boolean => active,
  };

  return {
    ctx,
    store,
    coordinator,
    port,
    revision,
    guards,
    workSessionUnregister,
    setActive: (next: boolean): void => {
      active = next;
    },
    triggerInvalidate: (): void => {
      for (const listener of invalidationListeners) {
        listener();
      }
    },
  };
}

async function loadAndWaitForSync(fixture: ReturnType<typeof createMountFixture>): Promise<void> {
  await fixture.coordinator.load(fixture.revision.pageId);
  await vi.waitFor((): void => {
    expect(fixture.coordinator.snapshot().sync).not.toBeNull();
  });
}

function makeDirtyDraft(store: WorkbenchStore): void {
  const edited = editPageTitle(
    requireFixtureValue(store.currentDraft, '当前工作副本'),
    '已修改标题',
  );
  if (!edited.ok) {
    throw new Error(edited.message);
  }
  store.coordinator.replaceDraft(edited.draft);
}

function dispatchKeydown(
  target: EventTarget,
  init: { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean },
): KeyboardEvent & {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
} {
  const event = new Event('keydown', { cancelable: true }) as KeyboardEvent & {
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    isComposing: boolean;
  };
  Object.assign(event, {
    key: init.key,
    metaKey: Boolean(init.metaKey),
    ctrlKey: Boolean(init.ctrlKey),
    shiftKey: Boolean(init.shiftKey),
    altKey: false,
    isComposing: false,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach((): void => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('恢复草稿必须指定正整数版本，校验失败不得启动写入或重新加载页面', async (): Promise<void> => {
  const { store, coordinator, ctx, revision, port } = createMountFixture();
  await coordinator.load(revision.pageId);
  const recordManager = {
    restore: vi.fn().mockResolvedValue({ status: 'confirmed', value: revision }),
    remove: vi.fn(),
  };
  const context = { store, services: ctx.services, recordManager };
  const before = coordinator.snapshot();
  for (const version of [undefined, 0, -1, 1.5, Number.NaN]) {
    await expect(manageWorkbenchPageRecord(context, 'restore', version)).rejects.toThrow(
      '必须选择草稿版本',
    );
  }
  expect(recordManager.restore).not.toHaveBeenCalled();
  expect(recordManager.remove).not.toHaveBeenCalled();
  expect(port.getLatest).toHaveBeenCalledTimes(1);
  expect(coordinator.snapshot()).toEqual(before);
  await manageWorkbenchPageRecord(context, 'restore', 2);
  expect(recordManager.restore).toHaveBeenCalledExactlyOnceWith(before.ref, 2);
  expect(port.getLatest).toHaveBeenCalledTimes(2);
  coordinator.dispose();
});

it('工作台存在未保存修改时仍可直接删除当前记录，且返回目录时不触发离开确认', async (): Promise<void> => {
  const { navigation } = createBrowserEnv('memory');
  const fixture = createMountFixture({ navigation });
  const cleanup = mountWorkbenchSession(fixture.ctx);
  try {
    await fixture.coordinator.load(fixture.revision.pageId);
    const current = requireFixtureValue(fixture.coordinator.snapshot().draft, '草稿');
    const edited = editPageTitle(current, '未保存标题');
    if (!edited.ok) {
      throw Error(edited.message);
    }
    expect(fixture.coordinator.replaceDraft(edited.draft)).toBe(true);
    expect(fixture.coordinator.snapshot().dirty).toBe(true);

    const recordManager = {
      restore: vi.fn(),
      remove: vi.fn().mockResolvedValue({ status: 'confirmed', value: undefined }),
    };
    const forgetAsset = vi.spyOn(fixture.ctx.services.workSession, 'forgetAsset');
    await manageWorkbenchPageRecord(
      { store: fixture.store, services: fixture.ctx.services, recordManager },
      'remove',
    );

    expect(recordManager.remove).toHaveBeenCalledExactlyOnceWith(fixture.coordinator.snapshot().ref);
    expect(forgetAsset).toHaveBeenCalledWith(fixture.coordinator.snapshot().ref);
    expect(fixture.store.removed).toBe(true);
    expect(fixture.store.confirmations.pending).toBeNull();
    expect(navigation.current().pathname).toBe('/manage');
  } finally {
    cleanup();
    navigation.destroy();
  }
});

async function answerLeave(store: WorkbenchStore, accepted: boolean): Promise<void> {
  await vi.waitFor((): void => {
    expect(store.confirmations.pending?.kind).toBe('leave');
  });
  const request = requireFixtureValue(store.confirmations.pending, '离开确认');
  expect(request.message).toBe('当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？');
  request.answer(accepted);
  expect(store.confirmations.pending).toBeNull();
}

describe('workbench-session 挂载、离开保护与对称清理', (): void => {
  it('未保存修改离开保护使用工作台对话框：无目标与保护失败时遵循确认/取消，保护成功时不弹窗', async (): Promise<void> => {
    const { confirm: nativeConfirm } = createWindowStub();
    const fixture = createMountFixture();
    const cleanup = mountWorkbenchSession(fixture.ctx);
    await loadAndWaitForSync(fixture);

    const guard = fixture.guards[0].guard;
    const confirm = vi.spyOn(fixture.store.confirmations, 'request');
    expect(guard(undefined)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();

    makeDirtyDraft(fixture.store);
    const cancelled = guard(undefined);
    await answerLeave(fixture.store, false);
    expect(await cancelled).toBe(false);
    await vi.waitFor((): void => {
      expect(fixture.coordinator.snapshot().dirty).toBe(true);
      expect(fixture.store.displayTitle).toBe('已修改标题');
    });
    expect(confirm).toHaveBeenCalledWith(
      fixture.store,
      'leave',
      '当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？',
    );

    const accepted = guard(undefined);
    await answerLeave(fixture.store, true);
    expect(await accepted).toBe(true);

    const protectSpy = vi.spyOn(fixture.coordinator, 'protect');
    protectSpy.mockResolvedValueOnce(true);
    expect(await guard(new URL('https://portal.test/manage'))).toBe(true);
    expect(protectSpy).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(2);

    protectSpy.mockResolvedValueOnce(false);
    const stay = guard(new URL('https://portal.test/manage'));
    await answerLeave(fixture.store, false);
    expect(await stay).toBe(false);
    expect(protectSpy).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledTimes(3);

    protectSpy.mockResolvedValueOnce(false);
    const leave = guard(new URL('https://portal.test/manage'));
    await answerLeave(fixture.store, true);
    expect(await leave).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(nativeConfirm).not.toHaveBeenCalled();

    cleanup();
  });

  it('SDK 内存路由与独立平台浏览器路由下，离开保护行为一致', async (): Promise<void> => {
    for (const mode of ['memory', 'browser'] as const) {
      const env = createBrowserEnv(mode, '/create?task=t-1');
      const fixture = createMountFixture({ navigation: env.navigation });
      const cleanup = mountWorkbenchSession(fixture.ctx);
      await loadAndWaitForSync(fixture);

      expect(env.navigation.canLeave()).toBe(true);

      makeDirtyDraft(fixture.store);
      vi.spyOn(fixture.coordinator, 'protect').mockResolvedValue(false);
      const external = env.navigation.canLeave();
      await answerLeave(fixture.store, false);
      expect(await external).toBe(false);
      const stay = env.navigation.navigate('/manage');
      await answerLeave(fixture.store, false);
      expect(await stay).toBe(false);
      expect(env.navigation.current().pathname).toBe('/create');

      const leave = env.navigation.navigate('/manage');
      await answerLeave(fixture.store, true);
      expect(await leave).toBe(true);
      expect(env.confirm).not.toHaveBeenCalled();
      expect(env.navigation.current().pathname).toBe('/manage');

      cleanup();
      env.navigation.destroy();
    }
  });

  it('离开确认拒绝重入，卸载或身份失效后旧请求不能操作新工作台', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    for (const invalidate of [false, true]) {
      const fixture = createMountFixture();
      const cleanup = mountWorkbenchSession(fixture.ctx);
      await loadAndWaitForSync(fixture);
      makeDirtyDraft(fixture.store);
      const { guard } = fixture.guards[0];
      const leaving = guard();
      const pending = requireFixtureValue(fixture.store.confirmations.pending, '离开确认');
      expect(guard()).toBe(false);
      expect(guard(new URL('https://portal.test/manage'))).toBe(false);
      expect(fixture.store.confirmations.pending).toBe(pending);
      const save = vi.spyOn(fixture.coordinator, 'save');
      dispatchKeydown(windowStub, { key: 's', metaKey: true });
      expect(save).not.toHaveBeenCalled();
      if (invalidate) {
        fixture.triggerInvalidate();
      } else {
        cleanup();
      }
      expect(await leaving).toBe(false);
      expect(fixture.store.confirmations.pending).toBeNull();
      pending.answer(true);
      cleanup();
      expect(fixture.guards).toHaveLength(0);
    }
  });

  it('保护尚未完成时销毁工作台，拒绝晚到的导航和确认框', async (): Promise<void> => {
    createWindowStub();
    const fixture = createMountFixture();
    const cleanup = mountWorkbenchSession(fixture.ctx);
    await loadAndWaitForSync(fixture);
    makeDirtyDraft(fixture.store);
    vi.spyOn(fixture.coordinator, 'protect').mockResolvedValue(false);
    const { guard } = fixture.guards[0];
    const leaving = guard(new URL('https://portal.test/manage'));
    expect(guard()).toBe(false);
    cleanup();
    expect(await leaving).toBe(false);
    expect(fixture.store.confirmations.pending).toBeNull();
  });

  it('云端代理锁定期间阻止跳离其他页面并提示，允许同一会话页地址同步', async (): Promise<void> => {
    createWindowStub();
    const fixture = createMountFixture({
      taskUrl: new URL('https://portal.test/create?sessionId=s-1'),
    });
    const cleanup = mountWorkbenchSession(fixture.ctx);
    await fixture.coordinator.load(fixture.revision.pageId);

    fixture.store.cloudAgent = {
      start: vi.fn(),
      applyPreview: vi.fn(),
      applyPage: vi.fn(),
      subscribe: (): (() => void) => (): void => {},
      dispose: vi.fn(),
    } as unknown as WorkbenchStore['cloudAgent'];
    const snapshot = fixture.coordinator.snapshot();
    vi.spyOn(fixture.coordinator, 'snapshot').mockReturnValue({
      ...snapshot,
      languageLocked: true,
    });

    const guard = fixture.guards[0].guard;
    expect(await guard(new URL('https://portal.test/manage'))).toBe(false);
    expect(fixture.store.editError).toBe(CLOUD_NAVIGATION_NOTICE);

    fixture.store.editError = '';
    expect(
      await guard(
        new URL(`https://portal.test/create?sessionId=s-1&page=${fixture.revision.pageId}`),
      ),
    ).toBe(true);
    expect(fixture.store.editError).toBe('');

    cleanup();
  });

  it('导航守卫注册中断时撤销已登记的工作会话和身份监听', (): void => {
    createWindowStub();
    const fixture = createMountFixture();
    const failure = new Error('navigation unavailable');
    const dispose = vi.spyOn(fixture.coordinator, 'dispose');
    vi.spyOn(fixture.ctx.services.navigation, 'registerGuard').mockImplementation((): never => {
      throw failure;
    });
    expect((): (() => void) => mountWorkbenchSession(fixture.ctx)).toThrow(failure);
    expect(fixture.workSessionUnregister).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    fixture.triggerInvalidate();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('参数实例交接失败时先清理实例，再移除守卫并释放工作副本', (): void => {
    const { windowStub } = createWindowStub();
    const fixture = createMountFixture();
    const failure = new Error('instance unavailable');
    const order: string[] = [];
    const setOnline = vi.spyOn(fixture.coordinator, 'setOnline');
    const dispose = fixture.coordinator.dispose;
    vi.spyOn(fixture.coordinator, 'dispose').mockImplementation((): void => {
      order.push('coordinator');
      dispose();
    });
    fixture.workSessionUnregister.mockImplementation((): number => order.push('work'));
    fixture.ctx.parameterInstancePort = { read: vi.fn() };
    fixture.ctx.parameterContextRef = (): string => 'context';
    fixture.ctx.onParameterInstanceReady = (api): never => {
      const close = api.dispose;
      vi.spyOn(api, 'dispose').mockImplementation((): void => {
        order.push('instance');
        close();
      });
      throw failure;
    };
    expect((): (() => void) => mountWorkbenchSession(fixture.ctx)).toThrow(failure);
    expect(order).toEqual(['instance', 'work', 'coordinator']);
    expect(fixture.guards).toHaveLength(0);
    expect(fixture.store.activateTask).toBeNull();
    setOnline.mockClear();
    windowStub.dispatchEvent(new Event('offline'));
    expect(setOnline).not.toHaveBeenCalled();
  });

  it('单个清理动作抛错仍释放协调器，重复卸载不再执行', (): void => {
    createWindowStub();
    const fixture = createMountFixture();
    const failure = new Error('unregister failed');
    const dispose = vi.spyOn(fixture.coordinator, 'dispose');
    fixture.workSessionUnregister.mockImplementation((): never => {
      throw failure;
    });
    const cleanup = mountWorkbenchSession(fixture.ctx);
    expect(cleanup).toThrow(failure);
    cleanup();
    expect(fixture.workSessionUnregister).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('安装和回收同时失败时按发生顺序保留原错误', (): void => {
    createWindowStub();
    const fixture = createMountFixture();
    const installError = new Error('guard unavailable');
    const cleanupError = new Error('unregister failed');
    const dispose = vi.spyOn(fixture.coordinator, 'dispose');
    vi.spyOn(fixture.ctx.services.navigation, 'registerGuard').mockImplementation((): never => {
      throw installError;
    });
    fixture.workSessionUnregister.mockImplementation((): never => {
      throw cleanupError;
    });
    const mount = (): void => {
      mountWorkbenchSession(fixture.ctx);
    };
    expect(mount).toThrow(expect.objectContaining({ errors: [installError, cleanupError] }));
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('快捷键保存失败晚于新页面通知时，不覆盖较新的错误', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    const target = new EventTarget();
    const fixture = createMountFixture({ eventTarget: target });
    const cleanup = mountWorkbenchSession(fixture.ctx);
    try {
      await loadAndWaitForSync(fixture);
      makeDirtyDraft(fixture.store);
      let fail!: () => void;
      const save = vi.spyOn(fixture.coordinator, 'save').mockImplementationOnce(
        (): Promise<null> => new Promise((_resolve, reject): void => {
          fail = (): void => reject(new Error('更早的快捷键保存失败'));
        }),
      );
      dispatchKeydown(windowStub, { key: 's', metaKey: true });
      expect(save).toHaveBeenCalledOnce();
      target.dispatchEvent(new CustomEvent(APPLY_PAGE_EVENT, { detail: {} }));
      expect(fixture.store.saveError).toContain('应用通知无效');
      fail();
      await new Promise<void>((resolve): void => { queueMicrotask(resolve); });
      expect(fixture.store.saveError).toContain('应用通知无效');
    } finally {
      cleanup();
    }
  });

  it('重挂后按 Cmd+S 只保存一次，且卸载后所有监听与异步回调不再写入状态', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    let resolveLateSave: (() => void) | undefined;
    const firstFixture = createMountFixture();
    const firstSaveSpy = vi.spyOn(firstFixture.coordinator, 'save').mockImplementation(
      (): Promise<null> =>
        new Promise<null>((resolve): void => {
          resolveLateSave = (): void => resolve(null);
        }),
    );
    const cleanupFirst = mountWorkbenchSession(firstFixture.ctx);
    await firstFixture.coordinator.load(firstFixture.revision.pageId);
    makeDirtyDraft(firstFixture.store);

    // 触发一次未完成的异步保存后立即卸载
    dispatchKeydown(windowStub, { key: 's', metaKey: true });
    cleanupFirst();
    // 幂等清理不报错
    cleanupFirst();

    // 晚到异步保存完成后不再写回已卸载 store
    resolveLateSave?.();
    await Promise.resolve();
    expect(firstFixture.store.saveError).toBe('');
    expect(firstFixture.workSessionUnregister).toHaveBeenCalledTimes(1);

    // 卸载后再派发键盘与网络事件不再触发第一次会话
    dispatchKeydown(windowStub, { key: 's', metaKey: true });
    windowStub.dispatchEvent(new Event('offline'));
    expect(firstSaveSpy).toHaveBeenCalledTimes(1);

    // 重挂新会话后按 Cmd+S 只保存一次
    const secondFixture = createMountFixture();
    const secondSaveSpy = vi.spyOn(secondFixture.coordinator, 'save').mockResolvedValue(null);
    const cleanupSecond = mountWorkbenchSession(secondFixture.ctx);
    await secondFixture.coordinator.load(secondFixture.revision.pageId);
    makeDirtyDraft(secondFixture.store);

    dispatchKeydown(windowStub, { key: 's', metaKey: true });
    await vi.waitFor((): void => {
      expect(secondSaveSpy).toHaveBeenCalledTimes(1);
    });
    expect(firstSaveSpy).toHaveBeenCalledTimes(1);

    cleanupSecond();
  });

  it('页面刷新失败、过期或工作台失活时保留预览，仅成功刷新结束预览', async (): Promise<void> => {
    createWindowStub();
    const target = new EventTarget();
    const fixture = createMountFixture({ eventTarget: target });
    const { store, revision, coordinator, port } = fixture;
    const cleanup = mountWorkbenchSession(fixture.ctx);
    try {
      await loadAndWaitForSync(fixture);
      const ref = requireFixtureValue(store.authoring.ref, '当前修订');
      store.openRecoveryPreview(ref);
      const refresh = async (pageId: string): Promise<void> => {
        target.dispatchEvent(new CustomEvent(APPLY_PAGE_EVENT, { detail: { pageId } }));
        await Promise.resolve();
        await requests.mock.results.at(-1)?.value;
      };
      const load = coordinator.load;
      const requests = vi.spyOn(coordinator, 'load');
      await refresh('foreign');
      expect(store.previewOpen).toBe(true);
      vi.mocked(port.getLatest).mockRejectedValueOnce(new Error('读取失败'));
      await refresh(ref.pageId);
      expect(store.previewRef).toEqual(ref);
      expect(store.authoring.error).toContain('读取失败');
      vi.mocked(port.getLatest).mockImplementationOnce(async (): Promise<PageRevision> => {
        fixture.setActive(false);
        return revision;
      });
      await refresh(ref.pageId);
      expect(store.previewOpen).toBe(true);
      expect(fixture.ctx.getActive()).toBe(false);
      fixture.setActive(true);
      // A second load supersedes a completed refresh before its listener resumes.
      requests.mockImplementationOnce(async (pageId, options): Promise<void> => {
        await load(pageId, options);
        await load(pageId, { refreshCurrent: true });
      });
      await refresh(ref.pageId);
      expect(port.getLatest).toHaveBeenCalledTimes(5);
      expect(store.previewOpen).toBe(true);
      await refresh(ref.pageId);
      expect(store.previewOpen).toBe(false);
      expect(store.previewRef).toBeNull();
    } finally {
      cleanup();
    }
  });

  it('快捷键支持撤销、重做与 Escape 关闭面板/清除选区，且卸载后不响应', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    const fixture = createMountFixture();
    const cleanup = mountWorkbenchSession(fixture.ctx);
    await fixture.coordinator.load(fixture.revision.pageId);

    const firstComp = requireFixtureValue(fixture.store.pageModel, '当前页面模型').components[0];
    fixture.store.selectedComponent = { sectionId: 'main', componentId: firstComp.componentId };
    fixture.store.mobilePanel = 'inspector';

    const escPanel = dispatchKeydown(windowStub, { key: 'Escape' });
    expect(escPanel.defaultPrevented).toBe(true);
    expect(fixture.store.mobilePanel).toBeNull();
    expect(fixture.store.selectedComponent?.componentId).toBe(firstComp.componentId);

    const escSelect = dispatchKeydown(windowStub, { key: 'Escape' });
    expect(escSelect.defaultPrevented).toBe(true);
    expect(fixture.store.selectedComponent).toBeNull();

    const undoSpy = vi.spyOn(fixture.coordinator, 'undo').mockResolvedValue(undefined);
    const redoSpy = vi.spyOn(fixture.coordinator, 'redo').mockResolvedValue(undefined);
    fixture.store.authoring = {
      ...fixture.store.authoring,
      sync: {
        phase: 'idle',
        pending: 0,
        protection: 'protected',
        message: '',
        base: fixture.store.authoring.ref,
        lastSaved: null,
        canUndo: true,
        canRedo: true,
        dirty: true,
      },
    };

    const undoEvent = dispatchKeydown(windowStub, { key: 'z', metaKey: true });
    expect(undoEvent.defaultPrevented).toBe(true);
    expect(undoSpy).toHaveBeenCalledTimes(1);

    const redoEvent = dispatchKeydown(windowStub, { key: 'z', metaKey: true, shiftKey: true });
    expect(redoEvent.defaultPrevented).toBe(true);
    expect(redoSpy).toHaveBeenCalledTimes(1);

    cleanup();
    dispatchKeydown(windowStub, { key: 'z', metaKey: true });
    expect(undoSpy).toHaveBeenCalledTimes(1);
  });

  it('DOM 焦点刷新与组件滚动辅助仅作用于当前工作台容器内的有效节点', async (): Promise<void> => {
    class FakeInput extends EventTarget {
      blur = vi.fn();
    }
    vi.stubGlobal('HTMLInputElement', FakeInput);
    vi.stubGlobal('HTMLTextAreaElement', class FakeTextArea extends EventTarget {});

    const insideInput = new FakeInput();
    const changeSpy = vi.fn();
    insideInput.addEventListener('change', changeSpy);

    const scrollIntoView = vi.fn();
    const cell = {
      getAttribute: (name: string): 'main/c1' | null =>
        name === 'data-component' ? 'main/c1' : null,
      scrollIntoView,
    };
    const workbenchElement = {
      contains: (node: unknown): boolean => node === insideInput,
      querySelectorAll: (): Array<{
        getAttribute: (name: string) => 'main/c1' | null;
        scrollIntoView: Mock;
      }> => [cell],
    } as unknown as HTMLDivElement;

    vi.stubGlobal('document', { activeElement: insideInput });
    const storeLike = {
      workbenchElement,
      flushingInput: false,
      selectedComponent: { sectionId: 'main', componentId: 'c1' },
    };

    flushWorkbenchActiveInput(storeLike, { trackFlushing: true, blur: true });
    expect(changeSpy).toHaveBeenCalledTimes(1);
    expect(insideInput.blur).toHaveBeenCalledTimes(1);
    expect(storeLike.flushingInput).toBe(false);

    scrollComponentIntoView(storeLike, 'c1');
    await tick();
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'center',
      inline: 'nearest',
      behavior: 'instant',
    });

    // 选区切换后跳过旧目标滚动
    scrollIntoView.mockClear();
    scrollComponentIntoView(storeLike, 'c2');
    await tick();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('同窗双实例并存时定向预览隔离另一实例，拒绝模糊 window 广播并按容器焦点隔离快捷键', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    const targetA = new EventTarget();
    const targetB = new EventTarget();
    const fixtureA = createMountFixture({
      taskUrl: new URL('https://portal.test/create?task=t-a'),
      eventTarget: targetA,
    });
    const fixtureB = createMountFixture({
      taskUrl: new URL('https://portal.test/create?task=t-b'),
      eventTarget: targetB,
    });

    const nodeInsideA = { id: 'node-a' };
    const nodeInsideB = { id: 'node-b' };
    fixtureA.store.workbenchElement = {
      contains: (node: unknown): boolean => node === nodeInsideA,
    } as unknown as HTMLDivElement;
    fixtureB.store.workbenchElement = {
      contains: (node: unknown): boolean => node === nodeInsideB,
    } as unknown as HTMLDivElement;

    const cleanupA = mountWorkbenchSession(fixtureA.ctx);
    const cleanupB = mountWorkbenchSession(fixtureB.ctx);
    try {
      await loadAndWaitForSync(fixtureA);
      await loadAndWaitForSync(fixtureB);

      const docBOriginal = structuredClone(fixtureB.store.currentDocument);
      const previewDocA = structuredClone(fixtureA.revision.document);
      previewDocA.meta = { title: '仅实例 A 预览标题' };

      fixtureA.store.openRecoveryPreview(requireFixtureValue(fixtureA.store.authoring.ref, '实例 A'));
      fixtureB.store.setPreviewSource('saved');
      // 1. Targeted apply-page on instance A updates A only; B working copy, dirty and saves stay untouched.
      targetA.dispatchEvent(
        new CustomEvent(APPLY_PAGE_EVENT, { detail: { previewJson: previewDocA } }),
      );
      await vi.waitFor((): void => {
        expect(fixtureA.store.displayTitle).toBe('仅实例 A 预览标题');
        expect(fixtureA.store.loading).toBe(false);
        expect(fixtureA.store.authoring.sync).not.toBeNull();
      });
      expect(fixtureB.store.currentDocument).toEqual(docBOriginal);
      expect(fixtureB.store.authoring.dirty).toBe(false);
      expect(fixtureA.store.previewOpen).toBe(false);
      expect(fixtureA.store.previewRef).toBeNull();
      expect(fixtureB.store.previewRef).toEqual(fixtureB.store.authoring.ref);
      expect(fixtureB.port.saveRevision).not.toHaveBeenCalled();

      // 2. Ambiguous window broadcast with 2 active instances is refused with console.warn.
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation((): void => {});
      const broadcastDoc = structuredClone(fixtureB.revision.document);
      broadcastDoc.meta = { title: '模糊广播标题' };
      windowStub.dispatchEvent(
        new CustomEvent(APPLY_PAGE_EVENT, { detail: { previewJson: broadcastDoc } }),
      );
      await Promise.resolve();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(fixtureA.store.displayTitle).toBe('仅实例 A 预览标题');
      expect(fixtureB.store.currentDocument).toEqual(docBOriginal);
      expect(fixtureB.store.authoring.dirty).toBe(false);

      // 3. Shortcut Cmd+S runs only for the instance whose container holds focus.
      makeDirtyDraft(fixtureA.store);
      makeDirtyDraft(fixtureB.store);
      const saveA = vi.spyOn(fixtureA.coordinator, 'save').mockResolvedValue(null);
      const saveB = vi.spyOn(fixtureB.coordinator, 'save').mockResolvedValue(null);

      vi.stubGlobal('document', { activeElement: null });
      dispatchKeydown(windowStub, { key: 's', metaKey: true });
      await Promise.resolve();
      expect(saveA).not.toHaveBeenCalled();
      expect(saveB).not.toHaveBeenCalled();

      vi.stubGlobal('document', { activeElement: nodeInsideA });
      dispatchKeydown(windowStub, { key: 's', metaKey: true });
      await vi.waitFor((): void => {
        expect(saveA).toHaveBeenCalledTimes(1);
      });
      expect(saveB).not.toHaveBeenCalled();
    } finally {
      cleanupA();
      cleanupB();
    }
  });

  it('单实例多任务下后台隐藏工作台不接收草稿事件，也不触发后台 30s 自动保存', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    const draftDoc = structuredClone(documentFixture) as unknown as SavedDraft['document'];
    draftDoc.meta = { title: '草稿事件新标题' };
    const savedDraft: SavedDraft = {
      draftId: 'draft-active-1',
      ref: { pageId: String(draftDoc.id), resourceId: 'res-session-1', revisionId: 'r9' },
      document: draftDoc,
      revisionNumber: 9,
      isDraft: true,
    };
    const readActive = vi.fn(async (): Promise<SavedDraft> => savedDraft);
    const readHidden = vi.fn(async (): Promise<SavedDraft> => savedDraft);

    const activeTask = createMountFixture({
      taskUrl: new URL('https://portal.test/create?task=t-active'),
      active: true,
      readSavedDraft: readActive,
    });
    const hiddenTask = createMountFixture({
      taskUrl: new URL('https://portal.test/create?task=t-hidden'),
      active: false,
      readSavedDraft: readHidden,
    });

    vi.useFakeTimers();
    const cleanupActive = mountWorkbenchSession(activeTask.ctx);
    const cleanupHidden = mountWorkbenchSession(hiddenTask.ctx);
    try {
      await activeTask.coordinator.load(activeTask.revision.pageId);
      await hiddenTask.coordinator.load(hiddenTask.revision.pageId);
      await vi.advanceTimersByTimeAsync(10);

      activeTask.store.openRecoveryPreview(requireFixtureValue(activeTask.store.authoring.ref, '活动页面'));
      hiddenTask.store.setPreviewSource('saved');
      // Make hidden task dirty; dispatch saved-draft event on window -> only active task reads & accepts it.
      makeDirtyDraft(hiddenTask.store);
      windowStub.dispatchEvent(
        new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId: 'draft-active-1' } }),
      );
      await vi.advanceTimersByTimeAsync(10);
      expect(readActive).toHaveBeenCalledTimes(1);
      expect(readHidden).not.toHaveBeenCalled();
      expect(activeTask.store.previewOpen).toBe(false);
      expect(activeTask.store.previewRef).toBeNull();
      expect(hiddenTask.store.previewRef).not.toBeNull();
      expect(activeTask.store.displayTitle).toBe('草稿事件新标题');
      expect(hiddenTask.store.saveError).toBe('');
      expect(hiddenTask.store.displayTitle).toBe('已修改标题');

      // Advance 30s: hidden task must not auto-save even though dirty.
      const hiddenSaveSpy = vi.spyOn(hiddenTask.coordinator, 'save');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(hiddenSaveSpy).not.toHaveBeenCalled();
      expect(hiddenTask.port.saveRevision).not.toHaveBeenCalled();
    } finally {
      cleanupActive();
      cleanupHidden();
      vi.useRealTimers();
    }
  });

  it('向 dialogueContext 注入 getPageMetadataId，并在启用 cloudAgent 时保留既有字段', async (): Promise<void> => {
    createWindowStub();
    const plainTask = createMountFixture({
      taskUrl: new URL('https://portal.test/create?task=t-plain&resource=res-plain'),
    });
    const cleanupPlain = mountWorkbenchSession(plainTask.ctx);
    try {
      expect(plainTask.store.dialogueContext?.sessionId).toBeUndefined();
      expect(plainTask.store.dialogueContext?.getPageMetadataId?.()).toBe('res-plain');
    } finally {
      cleanupPlain();
    }

    const taskUrl = new URL('https://portal.test/create?resource=res-from-url&sessionId=sess-1');
    const mounted = createMountFixture({ taskUrl });
    mounted.ctx.dialogueAdapter = {
      mount: vi.fn(async (): Promise<() => void> => (): void => {}),
      agent: {
        openSession: vi.fn(async (): Promise<{ sessionId: string }> => ({ sessionId: 'sess-1' })),
        send: vi.fn(async () => ({ requestId: 'req-1', status: 'completed' as const })),
      },
    };
    const cleanup = mountWorkbenchSession(mounted.ctx);
    try {
      expect(mounted.store.dialogueContext?.sessionId).toBe('sess-1');
      expect(typeof mounted.store.dialogueContext?.submit).toBe('function');
      expect(mounted.store.dialogueContext?.getPageMetadataId?.()).toBe('res-from-url');

      await vi.waitFor((): void => {
        expect(mounted.store.dialogueContext?.getPageMetadataId?.()).toBe('res-session-1');
      });
    } finally {
      cleanup();
    }
  });

  it('打开设置并展开页面历史后关闭设置，保存与撤销快捷键均正常响应而不受隐藏面板阻塞', async (): Promise<void> => {
    const { windowStub } = createWindowStub();
    const fixture = createMountFixture();
    const cleanup = mountWorkbenchSession(fixture.ctx);
    try {
      await loadAndWaitForSync(fixture);
      makeDirtyDraft(fixture.store);
      await vi.waitFor((): void => {
        expect(fixture.store.authoring.dirty).toBe(true);
        expect(fixture.store.authoring.sync?.canUndo).toBe(true);
      });

      const saveSpy = vi.spyOn(fixture.coordinator, 'save');
      const undoSpy = vi.spyOn(fixture.coordinator, 'undo');

      // 1. 打开设置并展开内嵌页面历史：弹窗打开期间阻塞工作台快捷键
      fixture.store.settingsOpen = true;
      fixture.store.historyOpen = true;
      dispatchKeydown(windowStub, { key: 's', metaKey: true });
      dispatchKeydown(windowStub, { key: 'z', metaKey: true });
      expect(saveSpy).not.toHaveBeenCalled();
      expect(undoSpy).not.toHaveBeenCalled();

      // 2. 关闭设置弹窗：内嵌 historyOpen 自动复位，触发保存与撤销快捷键均正常响应
      fixture.store.settingsOpen = false;
      expect(fixture.store.historyOpen).toBe(false);

      const undoEvent = dispatchKeydown(windowStub, { key: 'z', metaKey: true });
      expect(undoEvent.defaultPrevented).toBe(true);
      await vi.waitFor((): void => {
        expect(undoSpy).toHaveBeenCalledTimes(1);
        expect(fixture.store.displayTitle).toBe('ask-transient-0badc0de');
      });

      makeDirtyDraft(fixture.store);
      await vi.waitFor((): void => {
        expect(fixture.store.displayTitle).toBe('已修改标题');
        expect(fixture.store.authoring.dirty).toBe(true);
      });

      const saveEvent = dispatchKeydown(windowStub, { key: 's', metaKey: true });
      expect(saveEvent.defaultPrevented).toBe(true);
      await vi.waitFor((): void => {
        expect(saveSpy).toHaveBeenCalledTimes(1);
      });
    } finally {
      cleanup();
    }
  });

  it.each(['local', 'cloud'] as const)(
    '%s 模式下快捷键保存：无修改时不触发请求，聚焦输入框有未失焦修改时先刷入工作副本再保存且重入不重复保存',
    async (mode): Promise<void> => {
      const { windowStub } = createWindowStub();
      class FakeInput extends EventTarget {}
      vi.stubGlobal('HTMLInputElement', FakeInput);
      vi.stubGlobal('HTMLTextAreaElement', class FakeTextArea extends EventTarget {});

      const taskUrl =
        mode === 'cloud'
          ? new URL('https://portal.test/create?task=t-save&sessionId=sess-save')
          : new URL('https://portal.test/create?task=t-save');
      const fixture = createMountFixture({ taskUrl });
      const titlesAtLocalSave: string[] = [];
      const localSaveSpy = vi
        .spyOn(fixture.coordinator, 'save')
        .mockImplementation(async (): Promise<null> => {
          titlesAtLocalSave.push(fixture.store.displayTitle);
          return null;
        });
      const cloudSend = vi.fn(
        async (request: { requestId: string; intent: string; input: { documentJson: string | null } }) => ({
          requestId: request.requestId,
          status: 'completed' as const,
        }),
      );
      if (mode === 'cloud') {
        fixture.ctx.dialogueAdapter = {
          mount: vi.fn(async (): Promise<() => void> => (): void => {}),
          agent: {
            openSession: vi.fn(async (): Promise<{ sessionId: string }> => ({
              sessionId: 'sess-save',
            })),
            send: cloudSend,
          },
        };
      }

      const focusedInput = new FakeInput();
      fixture.store.workbenchElement = {
        contains: (node: unknown): boolean => node === focusedInput,
      } as unknown as HTMLDivElement;

      const cleanup = mountWorkbenchSession(fixture.ctx);
      try {
        await loadAndWaitForSync(fixture);
        expect(fixture.store.authoring.dirty).toBe(false);

        // 1. dirty === false 且无未失焦输入修改时，Cmd+S 不触发保存或 cloudAgent.start
        vi.stubGlobal('document', { activeElement: null });
        dispatchKeydown(windowStub, { key: 's', metaKey: true });
        await Promise.resolve();
        expect(localSaveSpy).not.toHaveBeenCalled();
        expect(cloudSend).not.toHaveBeenCalled();

        // 2. 聚焦输入框有未失焦修改，且 change 事件处理器同步重入调用 flush 与 save 时，仅刷入并保存一次
        vi.stubGlobal('document', { activeElement: focusedInput });
        let commitCalls = 0;
        focusedInput.addEventListener('change', (): void => {
          commitCalls += 1;
          commitWorkbenchPageTitle(fixture.store, `快捷键刷入标题-${mode}`);
          flushWorkbenchActiveInput(fixture.store, { trackFlushing: true });
          void executeWorkbenchSaveRevision(fixture.store, { requireDirty: true });
        });

        const saveKey = dispatchKeydown(windowStub, { key: 's', metaKey: true });
        expect(saveKey.defaultPrevented).toBe(true);

        if (mode === 'cloud') {
          await vi.waitFor((): void => {
            expect(cloudSend).toHaveBeenCalledTimes(1);
          });
          expect(cloudSend.mock.calls[0]?.[0]?.intent).toBe('confirm-save');
          expect(cloudSend.mock.calls[0]?.[0]?.input.documentJson).toContain(
            '快捷键刷入标题-cloud',
          );
          expect(localSaveSpy).not.toHaveBeenCalled();
        } else {
          await vi.waitFor((): void => {
            expect(localSaveSpy).toHaveBeenCalledTimes(1);
          });
          expect(commitCalls).toBe(1);
          expect(titlesAtLocalSave).toEqual(['快捷键刷入标题-local']);
        }
        expect(fixture.store.displayTitle).toBe(`快捷键刷入标题-${mode}`);
      } finally {
        cleanup();
      }
    },
  );
});
