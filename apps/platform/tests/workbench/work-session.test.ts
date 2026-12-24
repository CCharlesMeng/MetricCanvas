import { describe, it, expect, vi } from 'vitest';
import {
  createWorkSession,
  selectMountedWorkTasks,
  type WorkSessionState,
} from '../../src/lib/integration/work-session';
import {
  AuthoringStorageConflict,
  type AuthoringStorage,
  type StorageScope,
} from '../../src/lib/workbench/session/authoring-storage';
import { setPlatformDiagnosticSink } from '../../src/lib/platform-diagnostics';
import { requireFixtureValue } from '../support/require-fixture-value';
const scope: StorageScope = {
  actorId: 'a',
  workspaceId: 'w',
  pageId: '__session__',
  serviceTarget: 'https://assets-a',
};
function storage(): AuthoringStorage<WorkSessionState> {
  const records = new Map<string, { version: number; value: WorkSessionState }>();
  const port: AuthoringStorage<WorkSessionState> = {
    async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
      return structuredClone(records.get(JSON.stringify(key)) ?? null);
    },
    async write(key, version, value): Promise<number> {
      const id = JSON.stringify(key);
      if ((records.get(id)?.version ?? 0) !== version) {
        throw Error('conflict');
      }
      records.set(id, { version: version + 1, value: structuredClone(value) });
      return version + 1;
    },
  };
  return port;
}
const url = (path: string): URL => new URL(path, 'https://portal.test');
describe('instance work session', (): void => {
  it('information deep links reuse a task without persisting the panel intent into its identity', async (): Promise<void> => {
    const session = createWorkSession({
      scope,
      storage: storage(),
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    await session.open(url('/create?resource=r'));
    expect(await session.open(url('/create?resource=r&info=1'))).toBe(
      '/create?info=1&resource=r',
    );
    expect(session.snapshot().tasks).toHaveLength(1);
    expect(session.snapshot().tasks[0].url).toBe('/create?resource=r');
    expect(await session.open(url('/create'))).toBe('/create?resource=r');
  });
  it('forgetting a deleted record removes its task and pointer while preserving another task of the same page with a distinct resource', async (): Promise<void> => {
    const port = storage();
    const session = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    await session.open(url('/create?task=keep-task&resource=keep'));
    await session.open(url('/create?resource=deleted'));
    await session.forgetAsset({ pageId: 'p', resourceId: 'deleted' });
    expect(session.snapshot()).toMatchObject({
      current: null,
      tasks: [{ url: '/create?resource=keep&task=keep-task' }],
    });
    const reopened = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await reopened.restore();
    expect(reopened.snapshot()).toEqual(session.snapshot());
    expect(await reopened.open(url('/create'))).toBe('/create');
  });
  it('keys resource-based tasks by resourceId while preserving separate tasks and directory context', async (): Promise<void> => {
    const port = storage();
    const session = createWorkSession({
      scope,
      storage: port,
      base: '/mc',
      origin: 'https://portal.test',
    });
    await session.restore();
    await session.open(url('/mc/create?page=p1&resource=r1'));
    await session.open(url('/mc/create?resource=r1'));
    expect(session.snapshot().tasks).toEqual([
      { key: 'resource:r1', url: '/mc/create?resource=r1' },
    ]);
    await session.open(url('/mc/create?resource=r3'));
    await session.rememberDirectory(url('/mc/manage?state=draft&page=3'), 250, 'r3');
    expect(session.snapshot().tasks).toHaveLength(2);
    const restored = createWorkSession({
      scope,
      storage: port,
      base: '/mc',
      origin: 'https://portal.test',
    });
    await restored.restore();
    expect(await restored.open(url('/mc/create'))).toBe('/mc/create?resource=r3');
    expect(restored.snapshot()).toMatchObject({
      directory: '/mc/manage?page=3&state=draft',
      scroll: 250,
      focus: 'r3',
    });
  });
  it('new tasks have local identities; binding a document does not create a second task', async (): Promise<void> => {
    const session = createWorkSession({
      scope,
      storage: storage(),
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    const target = await session.open(url('/create?new=1'));
    expect(target).toContain('task=');
    await session.bind(url(target), 'local-page');
    await session.open(url(session.snapshot().tasks[0].url));
    expect(session.snapshot().tasks).toHaveLength(1);
  });
  it('different service targets cannot recover each other and failed protection cannot move the pointer', async (): Promise<void> => {
    const port = storage();
    const one = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await one.restore();
    await one.open(url('/create?page=p&resource=r'));
    const two = createWorkSession({
      scope: { ...scope, serviceTarget: 'https://assets-b' },
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await two.restore();
    expect(two.snapshot().tasks).toHaveLength(0);
    const failed = createWorkSession({
      scope,
      storage: {
        read: port.read,
        async write(): Promise<never> {
          throw Error('quota');
        },
      },
      base: '',
      origin: 'https://portal.test',
    });
    await failed.restore();
    const before = failed.snapshot();
    await expect(failed.open(url('/create?page=other&resource=another'))).rejects.toThrow('quota');
    expect(failed.snapshot()).toEqual(before);
  });
});

describe('route recovery and redirect convergence', (): void => {
  it('migrates old URLs and legacy [pageId, resourceId] keys into resource task keys without losing current pointer or directory context', async (): Promise<void> => {
    const port = storage();
    const legacyKey = JSON.stringify(['p', 'r']);
    const migratedKey = 'resource:r';
    await port.write(scope, 0, {
      format: 1,
      current: legacyKey,
      tasks: [{ key: legacyKey, url: '/mc/?page=p&resource=r' }],
      directory: '/mc/manage/?state=draft&page=3',
      scroll: 250,
      focus: 'r',
    });
    const session = createWorkSession({
      scope,
      storage: port,
      base: '/mc',
      origin: 'https://portal.test',
    });
    await session.restore();
    expect(session.snapshot()).toEqual({
      format: 1,
      current: migratedKey,
      tasks: [{ key: migratedKey, url: '/mc/create?resource=r' }],
      directory: '/mc/manage?page=3&state=draft',
      scroll: 250,
      focus: 'r',
    });
    const stored = await port.read(scope);
    await session.restore();
    expect(await port.read(scope)).toEqual(stored);
  });
  it('rejects mutually redirecting task identities and preserves the original record', async (): Promise<void> => {
    const port = storage();
    const one = JSON.stringify(['p', 'r1']);
    const two = JSON.stringify(['p', 'r2']);
    const record: WorkSessionState = {
      format: 1,
      current: one,
      tasks: [
        { key: one, url: '/?page=p&resource=r2' },
        { key: two, url: '/?page=p&resource=r1' },
      ],
      directory: '/manage',
      scroll: 0,
      focus: null,
    };
    await port.write(scope, 0, record);
    const stored = await port.read(scope);
    const session = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await expect(session.restore()).rejects.toThrow('原记录已保留');
    expect(await port.read(scope)).toEqual(stored);
  });
  it('accepts new non-identity query values instead of redirecting to historic values', async (): Promise<void> => {
    const session = createWorkSession({
      scope,
      storage: storage(),
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    await session.open(url('/create?resource=r&filter=old'));
    const input = '/create?filter=new&resource=r';
    expect(await session.open(url(input))).toBe(input);
    expect(await session.open(url(input))).toBe(input);
  });
  it('consumes new intent and preserves later resource binding when the original task deep link is revisited', async (): Promise<void> => {
    const session = createWorkSession({
      scope,
      storage: storage(),
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    const task = await session.open(url('/create?new=1'));
    expect(task).not.toContain('new=');
    await session.bind(url(task), 'p', 'r');
    const canonical = await session.open(url(task));
    expect(url(canonical).searchParams.get('page')).toBeNull();
    expect(url(canonical).searchParams.get('resource')).toBe('r');
    expect(await session.open(url(canonical))).toBe(canonical);
    expect(session.snapshot().tasks).toHaveLength(1);
  });
  it('does not open or persist an already-cancelled task request', async (): Promise<void> => {
    const port = storage();
    const session = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    const controller = new AbortController();
    controller.abort();
    await expect(session.open(url('/create?new=1'), controller.signal)).rejects.toThrow();
    expect(session.snapshot().tasks).toHaveLength(0);
    expect(await port.read(scope)).toBeNull();
  });
  it('normalizes a trailing-slash directory before remembering its scroll and focus', async (): Promise<void> => {
    const session = createWorkSession({
      scope,
      storage: storage(),
      base: '/mc',
      origin: 'https://portal.test',
    });
    await session.restore();
    await session.rememberDirectory(url('/mc/manage/?page=2'), 100, 'r');
    expect(session.snapshot()).toMatchObject({
      directory: '/mc/manage?page=2',
      scroll: 100,
      focus: 'r',
    });
  });

  it('accepts applying a different page on an existing local task without stale resource mismatch', async (): Promise<void> => {
    const port = storage();
    const session = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    const task = await session.open(url('/create?new=1'));
    const boundA = await session.bind(url(task), 'page-a', 'res-a');
    expect(boundA).not.toContain('page=');
    expect(boundA).toContain('resource=res-a');

    // Applying a brand new preview page clears stale resourceId and allows reopening cleanly.
    const resolvedBoundA = requireFixtureValue(boundA, 'boundA URL');
    const boundB = await session.bind(url(resolvedBoundA), 'page-b');
    expect(boundB).toContain('page=page-b');
    expect(boundB).not.toContain('resource=');
    const resolvedBoundB = requireFixtureValue(boundB, 'boundB URL');
    expect(await session.open(url(resolvedBoundB))).toBe(resolvedBoundB);

    // Even if an incoming URL arrives with a newer pageId before bind completes, open accepts it.
    const nextUrl = url(resolvedBoundA);
    nextUrl.searchParams.set('page', 'page-c');
    nextUrl.searchParams.delete('resource');
    const openedC = await session.open(nextUrl);
    expect(url(openedC).searchParams.get('page')).toBe('page-c');
    expect(url(openedC).searchParams.get('resource')).toBeNull();
  });

  it('binding a page-identity task to a different page does not corrupt stored task keys', async (): Promise<void> => {
    const port = storage();
    const session = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await session.restore();
    const first = await session.open(url('/create?page=page-a&resource=res-a'));
    const next = await session.bind(url(first), 'page-b');
    expect(next).toBe('/create?page=page-b');

    const reopened = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
    });
    await expect(reopened.restore()).resolves.toBeUndefined();
    expect(reopened.snapshot().current).toBe(JSON.stringify('page-b'));
  });

  it('retries automatically on AuthoringStorageConflict from another tab during rememberDirectory', async (): Promise<void> => {
    const records = new Map<string, { version: number; value: WorkSessionState }>();
    const port: AuthoringStorage<WorkSessionState> = {
      async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
        return structuredClone(records.get(JSON.stringify(key)) ?? null);
      },
      async write(key, version, value): Promise<number> {
        const id = JSON.stringify(key);
        if ((records.get(id)?.version ?? 0) !== version) {
          throw new AuthoringStorageConflict();
        }
        records.set(id, { version: version + 1, value: structuredClone(value) });
        return version + 1;
      },
    };
    const tabA = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    const tabB = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    await tabA.restore();
    await tabB.restore();
    await tabA.open(url('/create?page=p1&resource=r1'));
    // tabB still holds version 0 while storage is at version 1; rememberDirectory should reconcile & succeed.
    await expect(tabB.rememberDirectory(url('/manage?page=2'), 120, 'r1')).resolves.toBeUndefined();
    expect(tabB.snapshot().directory).toBe('/manage?page=2');
  });

  it('reset clears a corrupted stored record so the user can recover', async (): Promise<void> => {
    const port = storage();
    await port.write(scope, 0, {
      format: 1,
      current: 'broken',
      tasks: [{ key: 'broken', url: '/create?page=p1&resource=r1' }],
      directory: '/manage',
      scroll: 0,
      focus: null,
    });
    const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    await expect(session.restore()).rejects.toThrow('原记录已保留');
    await session.reset();
    expect(session.snapshot().tasks).toEqual([]);
    const reopened = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    await expect(reopened.restore()).resolves.toBeUndefined();
  });

  it('写盘成功后即使信号已取消或观察者抛错也不回滚内存状态，且不阻断其他观察者', async (): Promise<void> => {
    const records = new Map<string, { version: number; value: WorkSessionState }>();
    const abortController = new AbortController();
    const port: AuthoringStorage<WorkSessionState> = {
      async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
        return structuredClone(records.get(JSON.stringify(key)) ?? null);
      },
      async write(key, version, value): Promise<number> {
        records.set(JSON.stringify(key), { version: version + 1, value: structuredClone(value) });
        // Abort after storage write has already committed.
        abortController.abort();
        return version + 1;
      },
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation((): void => {});
    const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    await session.restore();

    let callCount = 0;
    const observed: Array<string | null> = [];
    session.subscribe((): void => {
      callCount += 1;
      if (callCount > 1) {
        throw new Error('observer boom');
      }
    });
    session.subscribe((value): void => {
      observed.push(value.current);
    });

    await expect(
      session.open(url('/create?resource=res-1'), abortController.signal),
    ).resolves.toBe('/create?resource=res-1');
    const expectedKey = 'resource:res-1';
    expect(session.snapshot().current).toBe(expectedKey);
    expect(observed.at(-1)).toBe(expectedKey);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('写盘成功后观察者与默认诊断通道同时抛错时仍成功提交且不阻断后续观察者', async (): Promise<void> => {
    const records = new Map<string, { version: number; value: WorkSessionState }>();
    let writeCalls = 0;
    const abortController = new AbortController();
    const port: AuthoringStorage<WorkSessionState> = {
      async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
        return structuredClone(records.get(JSON.stringify(key)) ?? null);
      },
      async write(key, version, value): Promise<number> {
        writeCalls += 1;
        records.set(JSON.stringify(key), { version: version + 1, value: structuredClone(value) });
        abortController.abort();
        return version + 1;
      },
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation((): void => {
      throw new Error('diagnostic failure');
    });
    try {
      const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
      await session.restore();

      let callCount = 0;
      const observed: Array<string | null> = [];
      session.subscribe((): void => {
        callCount += 1;
        if (callCount > 1) {
          throw new Error('observer boom');
        }
      });
      session.subscribe((value): void => {
        observed.push(value.current);
      });

      await expect(
        session.open(url('/create?resource=res-1'), abortController.signal),
      ).resolves.toBe('/create?resource=res-1');
      const expectedKey = 'resource:res-1';
      expect(writeCalls).toBe(1);
      expect(session.snapshot().current).toBe(expectedKey);
      expect(records.get(JSON.stringify(scope))?.version).toBe(1);
      expect(records.get(JSON.stringify(scope))?.value.current).toBe(expectedKey);
      expect(observed.at(-1)).toBe(expectedKey);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('写盘成功后观察者与自定义诊断 sink 同时抛错时仍隔离异常，且不吞掉真实写盘失败', async (): Promise<void> => {
    const records = new Map<string, { version: number; value: WorkSessionState }>();
    let writeCalls = 0;
    let failWrite = false;
    const port: AuthoringStorage<WorkSessionState> = {
      async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
        return structuredClone(records.get(JSON.stringify(key)) ?? null);
      },
      async write(key, version, value): Promise<number> {
        writeCalls += 1;
        if (failWrite) {
          throw new Error('storage write failure');
        }
        records.set(JSON.stringify(key), { version: version + 1, value: structuredClone(value) });
        return version + 1;
      },
    };
    const sinkSpy = vi.fn((): void => {
      throw new Error('sink failure');
    });
    setPlatformDiagnosticSink(sinkSpy);
    try {
      const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
      await session.restore();

      let callCount = 0;
      const observed: Array<string | null> = [];
      session.subscribe((): void => {
        callCount += 1;
        if (callCount > 1) {
          throw new Error('observer boom');
        }
      });
      session.subscribe((value): void => {
        observed.push(value.current);
      });

      await expect(
        session.open(url('/create?resource=res-2')),
      ).resolves.toBe('/create?resource=res-2');
      const expectedKey = 'resource:res-2';
      expect(writeCalls).toBe(1);
      expect(session.snapshot().current).toBe(expectedKey);
      expect(records.get(JSON.stringify(scope))?.version).toBe(1);
      expect(records.get(JSON.stringify(scope))?.value.current).toBe(expectedKey);
      expect(observed.at(-1)).toBe(expectedKey);
      expect(sinkSpy).toHaveBeenCalledTimes(1);

      // Real storage write failure must still reject and never be swallowed.
      failWrite = true;
      await expect(session.open(url('/create?page=failed-write&resource=res-3'))).rejects.toThrow(
        'storage write failure',
      );
      expect(session.snapshot().current).toBe(expectedKey);
    } finally {
      setPlatformDiagnosticSink(null);
    }
  });

  it('并发冲突重试遇到损坏存储记录时直接抛错中止，绝不覆盖损坏记录', async (): Promise<void> => {
    const corrupted: WorkSessionState = {
      format: 1,
      current: 'corrupted-key',
      tasks: [{ key: 'corrupted-key', url: '/create?page=p1&resource=r1' }],
      directory: '/manage',
      scroll: 0,
      focus: null,
    };
    let stored = { version: 5, value: structuredClone(corrupted) };
    let writeCalls = 0;
    const port: AuthoringStorage<WorkSessionState> = {
      async read(): Promise<{ version: number; value: WorkSessionState } | null> {
        return structuredClone(stored);
      },
      async write(_key, expected, value): Promise<number> {
        writeCalls += 1;
        if (expected !== stored.version) {
          throw new AuthoringStorageConflict();
        }
        stored = { version: expected + 1, value: structuredClone(value) };
        return stored.version;
      },
    };
    const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    await expect(session.open(url('/create?page=p2&resource=r2'))).rejects.toThrow('原记录已保留');
    expect(writeCalls).toBe(1);
    expect(stored).toEqual({ version: 5, value: corrupted });
    expect(session.snapshot().tasks).toEqual([]);
  });

  it('换页重绑时清理旧任务键且不残留幽灵任务，open 冲突重试每次从不可变初始 URL 克隆', async (): Promise<void> => {
    const records = new Map<string, { version: number; value: WorkSessionState }>();
    let failOnce = false;
    const port: AuthoringStorage<WorkSessionState> = {
      async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
        return structuredClone(records.get(JSON.stringify(key)) ?? null);
      },
      async write(key, version, value): Promise<number> {
        const id = JSON.stringify(key);
        if (failOnce) {
          failOnce = false;
          // Simulate concurrent tab updating the same local task to a different page before conflict retry.
          const current = records.get(id);
          if (current) {
            const mutated = structuredClone(current.value);
            mutated.tasks[0].url = '/create?page=page-fresh&resource=res-fresh&task=t-1';
            records.set(id, { version: current.version + 1, value: mutated });
          }
          throw new AuthoringStorageConflict();
        }
        if ((records.get(id)?.version ?? 0) !== version) {
          throw new AuthoringStorageConflict();
        }
        records.set(id, { version: version + 1, value: structuredClone(value) });
        return version + 1;
      },
    };
    const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    await session.restore();

    // 1. Rebinding a page-identity task removes old key from tasks (no ghost workbench).
    const first = await session.open(url('/create?page=page-a&resource=res-a'));
    await session.bind(url(first), 'page-b');
    expect(session.snapshot().tasks).toEqual([
      { key: JSON.stringify('page-b'), url: '/create?page=page-b' },
    ]);

    // 2. open() retry clones from immutable initial URL instead of carrying attempt 0 mutations.
    await session.reset();
    await session.open(url('/create?task=t-1&page=page-old&resource=res-old'));
    failOnce = true;
    const reopened = await session.open(url('/create?task=t-1'));
    expect(url(reopened).searchParams.get('page')).toBeNull();
    expect(url(reopened).searchParams.get('resource')).toBe('res-fresh');
  });

  it('serializes concurrent bind() calls so subscribers observe the rebound URL before bind resolves', async (): Promise<void> => {
    let releaseSecondWrite: () => void = (): void => {};
    let writes = 0;
    const records = new Map<string, { version: number; value: WorkSessionState }>();
    const port: AuthoringStorage<WorkSessionState> = {
      async read(key): Promise<{ version: number; value: WorkSessionState } | null> {
        const record = records.get(JSON.stringify(key));
        return record ? { version: record.version, value: structuredClone(record.value) } : null;
      },
      async write(key, version, value): Promise<number> {
        writes += 1;
        if (writes === 2) {
          await new Promise<void>((resolve): void => {
            releaseSecondWrite = resolve;
          });
        }
        const id = JSON.stringify(key);
        if ((records.get(id)?.version ?? 0) !== version) {
          throw new AuthoringStorageConflict();
        }
        records.set(id, { version: version + 1, value: structuredClone(value) });
        return version + 1;
      },
    };
    const session = createWorkSession({ scope, storage: port, base: '', origin: 'https://portal.test' });
    let observed = session.snapshot();
    session.subscribe((value): void => {
      observed = value;
    });
    await session.restore();
    const opened = await session.open(url('/create?task=t-race'));

    let secondResolved = false;
    const firstBind = session.bind(url(opened), 'window-preview');
    const secondBind = session.bind(url(opened), 'window-preview').then((address): string | undefined => {
      secondResolved = true;
      return address;
    });
    await Promise.resolve();
    await Promise.resolve();
    // Uncommitted bind must neither leak to snapshot() nor allow a concurrent bind() to short-circuit.
    expect(session.snapshot().tasks[0]?.url).toBe('/create?task=t-race');
    expect(secondResolved).toBe(false);

    releaseSecondWrite();
    const [firstAddress, secondAddress] = await Promise.all([firstBind, secondBind]);
    expect(firstAddress).toBe('/create?page=window-preview&task=t-race');
    expect(secondAddress).toBe('/create?page=window-preview&task=t-race');
    expect(observed.tasks[0]?.url).toBe('/create?page=window-preview&task=t-race');
    expect(writes).toBe(2);
  });

  it('evicts oldest idle tasks above maxTasks while preserving current and busy tasks, and prunes oversized records on restore', async (): Promise<void> => {
    const port = storage();
    const session = createWorkSession({
      scope,
      storage: port,
      base: '',
      origin: 'https://portal.test',
      maxTasks: 2,
    });
    await session.restore();
    await session.open(url('/create?resource=r1'));
    const unregisterBusy = session.register(url('/create?resource=r1').href, () => ({
      pageId: 'p1',
      resourceId: 'r1',
      busy: true,
    }));
    await session.open(url('/create?resource=r2'));
    await session.open(url('/create?resource=r3'));
    // r1 is busy, r3 is current -> r2 (oldest idle) is evicted while r1 & r3 remain.
    expect(session.snapshot().tasks.map((t): string => t.key)).toEqual([
      'resource:r1',
      'resource:r3',
    ]);

    // Reopening r1 refreshes its recency; once idle, opening r4 evicts r3 (older idle).
    unregisterBusy();
    await session.open(url('/create?resource=r1'));
    await session.open(url('/create?resource=r4'));
    expect(session.snapshot().tasks.map((t): string => t.key)).toEqual([
      'resource:r1',
      'resource:r4',
    ]);

    // Oversized persisted records are trimmed on restore while retaining current and newest tasks.
    const oversizedPort = storage();
    await oversizedPort.write(scope, 0, {
      format: 1,
      current: 'resource:r1',
      tasks: [
        { key: 'resource:r1', url: '/create?resource=r1' },
        { key: 'resource:r2', url: '/create?resource=r2' },
        { key: 'resource:r3', url: '/create?resource=r3' },
        { key: 'resource:r4', url: '/create?resource=r4' },
      ],
      directory: '/manage',
      scroll: 0,
      focus: null,
    });
    const restored = createWorkSession({
      scope,
      storage: oversizedPort,
      base: '',
      origin: 'https://portal.test',
      maxTasks: 2,
    });
    await restored.restore();
    expect(restored.snapshot().tasks.map((t): string => t.key)).toEqual([
      'resource:r1',
      'resource:r4',
    ]);
    expect(restored.snapshot().current).toBe('resource:r1');
  });

  it('selectMountedWorkTasks mounts only the active create task plus busy background tasks', (): void => {
    const tasks = [
      { key: 'resource:r1', url: '/create?resource=r1' },
      { key: 'resource:r2', url: '/create?resource=r2' },
      { key: 'resource:r3', url: '/create?resource=r3' },
    ];
    expect(
      selectMountedWorkTasks({
        tasks,
        current: 'resource:r2',
        creating: true,
        busyKeys: new Set(),
      }).map((t): string => t.key),
    ).toEqual(['resource:r2']);

    // Leaving /create unmounts clean tasks while keeping dirty/busy background tasks mounted.
    expect(
      selectMountedWorkTasks({
        tasks,
        current: 'resource:r2',
        creating: false,
        busyKeys: new Set(),
      }),
    ).toEqual([]);
    expect(
      selectMountedWorkTasks({
        tasks,
        current: 'resource:r2',
        creating: false,
        busyKeys: new Set(['resource:r1']),
      }).map((t): string => t.key),
    ).toEqual(['resource:r1']);
  });
});
