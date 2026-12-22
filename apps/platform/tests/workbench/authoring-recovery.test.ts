import { afterEach, expect, it, vi } from 'vitest';
import type { OperationLookup } from '../../src/lib/workbench/session/sync-protocol';
import type {
  OperationContext,
  DraftRef,
} from '../../src/lib/workbench/session/coordinator-helpers';
import { type PageDocument, normalizePageDocument } from '@metriccanvas/page';
import {
  createAuthoringSync,
  type DurableAuthoringState,
  type DurableSaveCommand,
  type StableSavePort,
} from '../../src/lib/workbench/session/authoring-sync';
import { validateAuthoringRecord } from '../../src/lib/workbench/session/authoring-recovery';
import {
  type CanvasAuthoringDraft,
  createCanvasAuthoringDraft,
} from '../../src/lib/workbench/editing/document-edit';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
  type AuthoringPort,
} from '../../src/lib/workbench/session/authoring-coordinator';
import {
  AuthoringStorageConflict,
  type AuthoringStorage,
  type StoredRecord,
} from '../../src/lib/workbench/session/authoring-storage';
import { requireFixtureValue } from '../support/require-fixture-value';
const scope = { actorId: 'alice', workspaceId: 'w', pageId: 'p' };
const base = { pageId: 'p', revisionId: 'r1', resourceId: 'resource' };
function draft(title = 'offline'): CanvasAuthoringDraft {
  const result = createCanvasAuthoringDraft({
    schemaVersion: '6.5',
    id: 'p',
    layout: 'report',
    dataSources: {},
    sections: [
      {
        id: 's',
        components: [{ id: 't', type: 'text', layout: { span: 12 }, props: { title, body: '' } }],
      },
    ],
  });
  if (!result.ok) {
    throw Error(result.message);
  }
  return result.draft;
}
interface RecoveryFixture {
  command: DurableSaveCommand;
  value: DurableAuthoringState;
  storage: AuthoringStorage<DurableAuthoringState>;
  port: StableSavePort;
  stored: () => StoredRecord<DurableAuthoringState>;
  overwrite: () => void;
}

function fixture(issued = true): RecoveryFixture {
  const parsed = normalizePageDocument(draft().pageDocument);
  if (!parsed.ok) {
    throw Error('invalid fixture');
  }
  const document = parsed.document;
  const command: DurableSaveCommand = {
    context: {
      actorId: 'alice',
      workspaceId: 'w',
      operationId: 'original',
      origin: { kind: 'manual' },
    },
    base,
    pageId: 'p',
    document,
    description: 'edit',
    retainDimensionValues: false,
  };
  const value: DurableAuthoringState = {
    format: 1,
    scope,
    base,
    draft: draft(),
    queue: [
      {
        operationId: 'original',
        document,
        description: 'edit',
        retainDimensionValues: false,
        ...(issued ? { command } : {}),
      },
    ],
  };
  let stored: StoredRecord<DurableAuthoringState> = { version: 7, value };
  const storage: AuthoringStorage<DurableAuthoringState> = {
    read: vi.fn(async (): Promise<StoredRecord<DurableAuthoringState>> => structuredClone(stored)),
    write: vi.fn<AuthoringStorage<DurableAuthoringState>['write']>(
      async (_scope, version, next): Promise<number> => {
        if (version !== stored.version) {
          throw new AuthoringStorageConflict();
        }
        stored = { version: version + 1, value: structuredClone(next) };
        return stored.version;
      },
    ),
  };
  const receipt = {
    status: 'saved' as const,
    operationId: 'original',
    base,
    ref: { ...base, revisionId: 'r2' },
    contentHash: 'verified-by-port',
    canonicalization: 'test/1',
    revisionNumber: 2,
  };
  const port: StableSavePort = {
    stableSave: true,
    save: vi.fn(async (): Promise<typeof receipt> => receipt),
    lookup: vi.fn(async (): Promise<typeof receipt> => receipt),
    verifySaved: vi.fn(async (): Promise<boolean> => true),
  };
  return {
    command,
    value,
    storage,
    port,
    stored: (): StoredRecord<DurableAuthoringState> => stored,
    overwrite: (): void => {
      stored.version++;
    },
  };
}
const settle = (): Promise<unknown> =>
  new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 15));
const cleanups: Array<() => void> = [];
afterEach((): void => {
  cleanups.splice(0).forEach((cleanup): void => cleanup());
  vi.useRealTimers();
});
function start(
  f: ReturnType<typeof fixture>,
  extra: Partial<Parameters<typeof createAuthoringSync>[0]> = {},
): ReturnType<typeof createAuthoringSync> {
  const sync = createAuthoringSync({
    initial: validateAuthoringRecord(f.stored(), scope).value,
    restoredVersion: 7,
    storage: f.storage,
    port: f.port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    retryDelays: [],
    ...extra,
  });
  cleanups.push((): void => sync.dispose());
  sync.start();
  return sync;
}
it('reopening an issued command without outcome queries the original key and never repeats save', async (): Promise<void> => {
  const f = fixture();
  const sync = start(f);
  await settle();
  expect(f.port.lookup).toHaveBeenCalledWith(f.command.context);
  expect(f.port.save).not.toHaveBeenCalled();
  expect(sync.snapshot()).toMatchObject({
    pending: 0,
    protection: 'protected',
    base: { revisionId: 'r2' },
  });
  expect(f.stored().version).toBe(8);
});
it('offline recovery keeps editing; reconnect sends unissued work with original operation and frozen choice', async (): Promise<void> => {
  const f = fixture(false);
  const sync = start(f, { online: false });
  await sync.enqueue(draft('later'), 'later', true);
  expect(f.port.save).not.toHaveBeenCalled();
  expect(sync.snapshot().pending).toBe(2);
  f.port.save = vi.fn<StableSavePort['save']>(
    async (
      command,
    ): Promise<{
      status: 'rejected';
      operationId: string;
      code: string;
      message: string;
      retryable: false;
    }> => ({
      status: 'rejected',
      operationId: command.context.operationId,
      code: 'REVISION_CONFLICT',
      message: 'conflict',
      retryable: false,
    }),
  );
  sync.setOnline(true);
  await settle();
  expect(f.port.save).toHaveBeenCalledTimes(1);
  expect(vi.mocked(f.port.save).mock.calls[0][0]).toMatchObject({
    context: { operationId: 'original' },
    retainDimensionValues: false,
    base,
  });
  expect(sync.snapshot()).toMatchObject({ pending: 2, phase: 'rejected' });
});
it('recovery resends an issued command only after authoritative not-applied and preserves all fields', async (): Promise<void> => {
  const f = fixture();
  f.port.lookup = vi.fn<StableSavePort['lookup']>(
    async (): Promise<{ status: 'not-applied'; operationId: string; retrySafe: true }> => ({
      status: 'not-applied',
      operationId: 'original',
      retrySafe: true,
    }),
  );
  start(f);
  await settle();
  expect(f.port.save).toHaveBeenCalledExactlyOnceWith(f.command);
});
it('rejects damaged, future, cross-identity and injected operational fields without writing', (): void => {
  const f = fixture();
  function issuedCommand(record: ReturnType<typeof f.stored>): DurableSaveCommand {
    const command = record.value.queue[0].command;
    if (!command) {
      throw new Error('缺少已发出的保存命令');
    }
    return command;
  }
  const changes: Array<(record: ReturnType<typeof f.stored>) => void> = [
    (r): DurableAuthoringState & { format: number } => Object.assign(r.value, { format: 999 }),
    (r): string => (r.value.scope.actorId = 'bob'),
    (r): string => (r.value.draft.pageDocument.schemaVersion = '6.999'),
    (r): OperationContext & { token: string } =>
      Object.assign(issuedCommand(r).context, { token: 'credential' }),
    (r): { revisionId: string; pageId: string; resourceId: string } =>
      (issuedCommand(r).base = { ...base, revisionId: 'other' }),
    (r): string => (r.value.queue[0].operationId = 'different'),
    (r): never[] => (r.value.draft.authoringSections = []),
  ];
  for (const change of changes) {
    const raw = structuredClone(f.stored());
    change(raw);
    expect((): StoredRecord<DurableAuthoringState> => validateAuthoringRecord(raw, scope)).toThrow(
      /原记录已保留/,
    );
  }
  expect(f.storage.write).not.toHaveBeenCalled();
});
it('只恢复具有明确数字格式和保存意图的本地工作副本', (): void => {
  const original = fixture(false).stored();
  for (const format of [true, '1', [2]]) {
    const raw = { ...original, value: { ...original.value, format } };
    expect((): StoredRecord<DurableAuthoringState> => validateAuthoringRecord(raw, scope)).toThrow(
      /原记录已保留/,
    );
  }
  const operation = { ...original.value.queue[0], intent: ['publish'] };
  const malformed = { ...original, value: { ...original.value, queue: [operation] } };
  expect((): StoredRecord<DurableAuthoringState> => validateAuthoringRecord(malformed, scope)).toThrow(
    /原记录已保留/,
  );
});

it('restores empty authoring sections without changing the formal page or frozen version', (): void => {
  const f = fixture();
  const raw = structuredClone(f.stored());
  (raw.value.draft.canvasDocument.sections as unknown[]).push({ id: 'empty', components: [] });
  raw.value.draft.authoringSections.push({ id: 'empty', componentIds: [] });
  const restored = validateAuthoringRecord(raw, scope);
  expect(restored.value.draft.authoringSections).toHaveLength(2);
  expect(restored.value.draft.pageDocument.sections).toHaveLength(1);
  expect(restored.value.queue[0].command?.document.schemaVersion).toBe('6.5');
});
it.each(['AUTH_REQUIRED', 'VALIDATION_FAILED', 'REVISION_CONFLICT'])(
  'restored %s stays paused and keeps content',
  async (code): Promise<void> => {
    const f = fixture();
    f.value.queue[0].outcome = {
      status: 'rejected',
      operationId: 'original',
      code,
      message: code,
      retryable: true,
    };
    const sync = start(f);
    await sync.retry();
    sync.setOnline(false);
    sync.setOnline(true);
    await settle();
    expect(f.port.lookup).not.toHaveBeenCalled();
    expect(f.port.save).not.toHaveBeenCalled();
    expect(sync.snapshot().pending).toBe(1);
  },
);
it('unknown lookup retries with bounded backoff and stops at the configured budget', async (): Promise<void> => {
  vi.useFakeTimers();
  const f = fixture();
  f.port.lookup = vi.fn<StableSavePort['lookup']>(
    async (): Promise<{ status: 'unknown'; operationId: string }> => ({
      status: 'unknown',
      operationId: 'original',
    }),
  );
  const sync = start(f, { retryDelays: [10, 20, 40] });
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.port.lookup).toHaveBeenCalledTimes(4);
  expect(f.port.save).not.toHaveBeenCalled();
  expect(sync.snapshot().pending).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.port.lookup).toHaveBeenCalledTimes(4);
});
it('a conflicting storage version cannot overwrite another window or send work', async (): Promise<void> => {
  const f = fixture(false);
  const sync = start(f, { online: false });
  f.overwrite();
  const before = structuredClone(f.stored());
  await sync.enqueue(draft('new memory'), 'new', true);
  sync.setOnline(true);
  await settle();
  expect(sync.snapshot().protection).toBe('failed');
  expect(f.stored()).toEqual(before);
  expect(f.port.save).not.toHaveBeenCalled();
});
it('coordinator restores local work before any remote read and scopes each user separately', async (): Promise<void> => {
  const f = fixture(false);
  f.port.stableSave = false;
  let actorId = 'alice';
  f.storage.read = vi.fn<typeof f.storage.read>(
    async (requested): Promise<StoredRecord<DurableAuthoringState> | null> =>
      requested.actorId === 'alice' ? structuredClone(f.stored()) : null,
  );
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(async (): Promise<never> => {
      throw Error('offline');
    }),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId, workspaceId: 'w' }),
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  expect(port.getLatest).not.toHaveBeenCalled();
  expect(JSON.stringify(coordinator.snapshot().draft)).toContain('offline');
  expect((): DraftRef => coordinator.requireSynchronizedRef()).toThrow(/尚未完成同步/);
  await expect(coordinator.readSavedDraft('another', new AbortController().signal)).rejects.toThrow(
    /保存结果未确定/,
  );
  actorId = 'bob';
  const second = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId, workspaceId: 'w' }),
  });
  cleanups.push((): void => second.dispose());
  second.enableAutoSync({ storage: f.storage, port: f.port });
  await second.load('p');
  expect(second.snapshot().draft).toBeNull();
  expect(f.storage.read).toHaveBeenLastCalledWith({
    actorId: 'bob',
    workspaceId: 'w',
    pageId: 'p',
  });
});
it('a delayed local read cannot restore content after dispose', async (): Promise<void> => {
  const f = fixture();
  let resolve!: (value: StoredRecord<DurableAuthoringState>) => void;
  f.storage.read = (): Promise<StoredRecord<DurableAuthoringState> | null> =>
    new Promise((done): void => {
      resolve = done;
    });
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'alice', workspaceId: 'w' }),
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  const loading = coordinator.load('p');
  coordinator.dispose();
  resolve(f.stored());
  await loading;
  expect(coordinator.snapshot().draft).toBeNull();
  expect(port.getLatest).not.toHaveBeenCalled();
  expect(f.port.lookup).not.toHaveBeenCalled();
});
it('skips a corrupted local record during load while preserving its storage version for subsequent writes', async (): Promise<void> => {
  const f = fixture(false);
  const corrupt = structuredClone(f.stored());
  corrupt.version = 7;
  (corrupt.value as unknown as Record<string, unknown>).format = 999;
  let currentVersion = 7;
  const writes: Array<{ expectedVersion: number; value: DurableAuthoringState }> = [];
  const storage: AuthoringStorage<DurableAuthoringState> = {
    read: vi.fn(async (): Promise<StoredRecord<DurableAuthoringState>> => structuredClone(corrupt)),
    write: vi.fn(async (_scope, expectedVersion, value): Promise<number> => {
      if (expectedVersion !== currentVersion) {
        throw new AuthoringStorageConflict();
      }
      currentVersion = expectedVersion + 1;
      writes.push({ expectedVersion, value: structuredClone(value) });
      return currentVersion;
    }),
  };
  const remoteRevision = {
    ...base,
    revisionId: 'r-remote',
    revisionNumber: 3,
    document: f.command.document,
    baseRevisionId: null,
    contentHash: '',
    dataContextVersion: null,
    createdBy: '',
    createdAt: '',
  };
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(async (): Promise<typeof remoteRevision> => remoteRevision),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const warn = vi.spyOn(console, 'warn').mockImplementation((): void => {});
  try {
    const coordinator = createAuthoringCoordinator({
      manualSave: true,
      port,
      identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
    });
    cleanups.push((): void => coordinator.dispose());
    coordinator.enableAutoSync({ storage, port: f.port });
    await coordinator.load('p');
    await settle();
    expect(coordinator.snapshot().error).toBe('');
    expect(coordinator.snapshot().ref?.revisionId).toBe('r-remote');
    expect(coordinator.replaceDraft(draft('edited-after-corrupt'))).toBe(true);
    await settle();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.expectedVersion).toBe(7);
    expect(coordinator.snapshot().sync?.protection).toBe('protected');
  } finally {
    warn.mockRestore();
  }
});
it('failed local read preserves visible edits without claiming protection or overwriting unknown records', async (): Promise<void> => {
  const f = fixture();
  f.storage.read = vi.fn(async (): Promise<never> => {
    throw Error('denied');
  });
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  expect(
    coordinator.acceptSavedDraft({ draftId: 'draft', ref: base, document: f.command.document }),
  ).toBe(true);
  await settle();
  expect(coordinator.replaceDraft(draft('memory only'))).toBe(true);
  expect(coordinator.snapshot().sync?.protection).toBe('failed');
  expect((): DraftRef => coordinator.requireSynchronizedRef()).toThrow();
  expect(f.storage.write).not.toHaveBeenCalled();
  expect(f.port.save).not.toHaveBeenCalled();
});
it('a fully protected recovered revision opens the shared synchronized-content gate', async (): Promise<void> => {
  const f = fixture();
  f.value.queue = [];
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  expect(coordinator.requireSynchronizedRef()).toEqual(base);
  expect(f.port.save).not.toHaveBeenCalled();
});
it('a new accepted exact draft replaces an already synchronized local record using its CAS version', async (): Promise<void> => {
  const f = fixture();
  f.value.queue = [];
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  const newer = normalizePageDocument(draft('new exact draft').pageDocument);
  if (!newer.ok) {
    throw Error('fixture');
  }
  coordinator.acceptSavedDraft({
    draftId: 'new',
    ref: { ...base, revisionId: 'r3' },
    document: newer.document,
  });
  await settle();
  expect(coordinator.requireSynchronizedRef().revisionId).toBe('r3');
  expect(JSON.stringify(f.stored().value.draft)).toContain('new exact draft');
  expect(f.stored().version).toBe(8);
});
it('unmount cancels scheduled retries and ignores an in-flight recovered result without deleting the command', async (): Promise<void> => {
  vi.useFakeTimers();
  const f = fixture();
  f.port.lookup = vi.fn<StableSavePort['lookup']>(
    async (): Promise<{ status: 'unknown'; operationId: string }> => ({
      status: 'unknown',
      operationId: 'original',
    }),
  );
  const sync = start(f, { retryDelays: [10, 20] });
  await vi.advanceTimersByTimeAsync(0);
  sync.dispose();
  await vi.advanceTimersByTimeAsync(100);
  expect(f.port.lookup).toHaveBeenCalledTimes(1);
  const second = fixture();
  let resolve!: (value: Awaited<ReturnType<StableSavePort['lookup']>>) => void;
  second.port.lookup = vi.fn<StableSavePort['lookup']>(
    (): Promise<OperationLookup> =>
      new Promise((done): void => {
        resolve = done;
      }),
  );
  const other = start(second);
  await vi.advanceTimersByTimeAsync(0);
  other.dispose();
  resolve(await second.port.save(second.command));
  await vi.advanceTimersByTimeAsync(0);
  expect(second.storage.write).not.toHaveBeenCalled();
  expect(second.stored().value.queue[0].command).toEqual(second.command);
});
it('opening a fresh remote revision protects its initial copy before opening the synchronized gate', async (): Promise<void> => {
  const f = fixture();
  f.storage.read = vi.fn(async (): Promise<null> => null);
  f.storage.write = vi.fn<typeof f.storage.write>(
    async (_scope, version): Promise<number> => version + 1,
  );
  const port: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  coordinator.acceptSavedDraft({ draftId: 'new', ref: base, document: f.command.document });
  await settle();
  expect(coordinator.requireSynchronizedRef()).toEqual(base);
  expect(f.storage.write).toHaveBeenCalledTimes(1);
  expect(f.port.save).not.toHaveBeenCalled();
});
it('language reads and receipts wait for initial protection while an empty canvas can receive creation', async (): Promise<void> => {
  const f = fixture();
  f.storage.read = vi.fn(async (): Promise<null> => null);
  let protect!: (version: number) => void;
  f.storage.write = vi.fn(
    (): Promise<number> =>
      new Promise<number>((resolve): void => {
        protect = resolve;
      }),
  );
  const savedDraft = { draftId: 'new', ref: base, document: f.command.document };
  const port: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, exactDraftRead: true },
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
    readSavedDraft: vi.fn(
      async (): Promise<{
        draftId: string;
        ref: { pageId: string; revisionId: string; resourceId: string };
        document: PageDocument;
      }> => savedDraft,
    ),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string; pageId: string } => scope,
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await expect(coordinator.readSavedDraft('new', new AbortController().signal)).resolves.toEqual(
    savedDraft,
  );
  expect(coordinator.acceptSavedDraft(savedDraft)).toBe(true);
  await settle();
  vi.mocked(requireFixtureValue(port.readSavedDraft, '已保存工作副本读取接口')).mockClear();
  expect(coordinator.snapshot()).toMatchObject({
    loading: false,
    sync: { pending: 0, protection: 'pending' },
  });
  await expect(coordinator.readSavedDraft('new', new AbortController().signal)).rejects.toThrow();
  expect(port.readSavedDraft).not.toHaveBeenCalled();
  expect(coordinator.acceptSavedDraft(savedDraft)).toBe(false);
  expect((): DraftRef => coordinator.requireSynchronizedRef()).toThrow();
  protect(1);
  await settle();
  await expect(coordinator.readSavedDraft('new', new AbortController().signal)).resolves.toEqual(
    savedDraft,
  );
  expect(coordinator.requireSynchronizedRef()).toEqual(base);
  coordinator.dispose();
  expect((): DraftRef => coordinator.requireSynchronizedRef()).toThrow();
  await expect(coordinator.readSavedDraft('new', new AbortController().signal)).rejects.toThrow();
  expect(coordinator.acceptSavedDraft(savedDraft)).toBe(false);
});
it('a disposed coordinator with an empty protected queue cannot read or accept language results', async (): Promise<void> => {
  const f = fixture();
  f.value.queue = [];
  const savedDraft = { draftId: 'new', ref: base, document: f.command.document };
  const port: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, exactDraftRead: true },
    getLatest: vi.fn(),
    getRevision: vi.fn(),
    saveRevision: vi.fn(),
    readSavedDraft: vi.fn(
      async (): Promise<{
        draftId: string;
        ref: { pageId: string; revisionId: string; resourceId: string };
        document: PageDocument;
      }> => savedDraft,
    ),
  };
  const coordinator = createAuthoringCoordinator({
    port,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'alice', workspaceId: 'w' }),
  });
  cleanups.push((): void => coordinator.dispose());
  coordinator.enableAutoSync({ storage: f.storage, port: f.port });
  await coordinator.load('p');
  coordinator.dispose();
  await expect(coordinator.readSavedDraft('new', new AbortController().signal)).rejects.toThrow();
  expect(port.readSavedDraft).not.toHaveBeenCalled();
  expect(coordinator.acceptSavedDraft(savedDraft)).toBe(false);
  expect((): DraftRef => coordinator.requireSynchronizedRef()).toThrow();
  expect(f.storage.write).not.toHaveBeenCalled();
});

it('validateAuthoringRecord accepts single-delivery confirmed revisionNumber 0 and rejects negative values', (): void => {
  const f = fixture(false);
  f.value.queue = [];
  f.value.confirmed = {
    pageId: 'p',
    resourceId: 'resource',
    revisionId: 'r0',
    revisionNumber: 0,
    document: f.command.document,
  };
  const valid = validateAuthoringRecord({ version: 1, value: f.value }, scope);
  expect(valid.value.confirmed?.revisionNumber).toBe(0);

  const negative = structuredClone(f.value);
  negative.confirmed = { ...f.value.confirmed, revisionNumber: -1 };
  expect((): StoredRecord<DurableAuthoringState> =>
    validateAuthoringRecord({ version: 1, value: negative }, scope),
  ).toThrow();
});
