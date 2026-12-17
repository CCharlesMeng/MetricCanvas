import { normalizePageDocument } from '@metriccanvas/page';
import type { PageRevision } from '../../page-assets/contract';
import { serializePlatformError } from '../../page-assets/error-guidance';
import { MISSING_RUNTIME_CONFIG_MESSAGE } from '../../runtime-config';
import { emitPlatformDiagnostic } from '../../platform-diagnostics';
import { createCanvasAuthoringDraft, type CanvasAuthoringDraft } from '../editing/document-edit';
import { validateHistoryPage, type RevisionHistoryPage } from './authoring-history';
import { validateAuthoringRecord } from './authoring-recovery';
import type { AuthoringStorage } from './authoring-storage';
import { createAuthoringSync, type DurableAuthoringState, type StableSavePort } from './authoring-sync';
import {
  assertLegacyWorkResolved,
  assertSyncIdentity,
  type AuthoringCoordinatorOptions,
  type AuthoringSnapshot,
  buildLoadStorageScope,
  buildSyncStorageScope,
  buildTargetScope,
  classifyFailedSaveOutcome,
  coordinatorErrorMessage,
  createFreshSyncState,
  createIncomingSyncState,
  type DraftRef,
  hasPendingLocalWork,
  type LocalWorkRecord,
  type OperationContext,
  preferConfirmedRevision,
  refOf,
  resolveDurableFormat,
  sameCanonicalJson,
  type SaveOutcome,
  validateAcceptedSaveRevision,
} from './coordinator-helpers';

export interface SyncConfig {
  storage: AuthoringStorage<DurableAuthoringState>;
  port: StableSavePort;
}

export interface CoordinatorIoHost {
  readonly options: AuthoringCoordinatorOptions;
  readonly state: AuthoringSnapshot;
  readonly syncConfig: SyncConfig | null;
  readonly sync: ReturnType<typeof createAuthoringSync> | null;
  readonly owner: string | null;
  readonly disposed: boolean;
  readonly online: boolean;
  readonly retainDimensionValues: boolean;
  readonly activeReadSignal?: AbortSignal;
  identityKey: () => string;
  scope: () => string;
  currentScopeMatches: (expected: string) => boolean;
  workBlocked: () => boolean;
  restorationBlocked: () => boolean;
  savePermitted: (permit?: symbol) => boolean;
  saveBlockedByReceipt: () => boolean;
  setOwnerToCurrentIdentity: () => void;
  patchState: (patch: Partial<AuthoringSnapshot>) => void;
  emit: () => void;
  change: (draft: CanvasAuthoringDraft) => void;
  startNewRead: () => AbortSignal;
  advanceEpochAndAbortRead: () => void;
  adoptLoadedRevision: (revision: PageRevision, pageId: string) => void;
  disposeActiveSync: () => void;
  bindSyncInstance: (active: ReturnType<typeof createAuthoringSync>) => void;
  attachSync: (
    prepared?: LocalWorkRecord | null,
    incoming?: boolean,
    receipt?: PageRevision,
    undoDraft?: CanvasAuthoringDraft,
  ) => Promise<void>;
  requireSynchronizedRef: () => DraftRef;
  replaceDraft: (
    draft: CanvasAuthoringDraft,
    description?: string,
    forceOperation?: boolean,
    clearHistory?: boolean,
  ) => boolean;
}

interface SyncRecordInput {
  config: SyncConfig;
  storageScope: DurableAuthoringState['scope'];
  prepared?: LocalWorkRecord | null;
  incoming: boolean;
  receipt?: PageRevision;
  undoDraft?: CanvasAuthoringDraft;
  expected: string;
}

async function resolveSyncRecord(
  host: CoordinatorIoHost,
  input: SyncRecordInput,
): Promise<LocalWorkRecord | null | 'stale'> {
  const { config, storageScope, prepared, incoming, receipt, undoDraft, expected } = input;
  const raw = prepared === undefined ? await config.storage.read(storageScope) : prepared;
  const draft = host.state.draft;
  if (!host.currentScopeMatches(expected) || host.syncConfig !== config || !draft) {
    return 'stale';
  }
  const stored = raw === null ? null : validateAuthoringRecord(raw, storageScope);
  if (!incoming || !stored || stored.value.queue.length > 0) {
    return stored;
  }
  const value = createIncomingSyncState({
    format: resolveDurableFormat(config.port.delivery, host.options.manualSave),
    manualSave: host.options.manualSave,
    storageScope,
    ref: host.state.ref,
    draft,
    stored,
    receipt,
    undoDraft,
  });
  const version = await config.storage.write(storageScope, stored.version, structuredClone(value));
  if (!host.currentScopeMatches(expected)) {
    return 'stale';
  }
  return { version, value };
}

export async function runCoordinatorAttachSync(
  host: CoordinatorIoHost,
  prepared?: LocalWorkRecord | null,
  incoming = false,
  receipt?: PageRevision,
  undoDraft?: CanvasAuthoringDraft,
): Promise<void> {
  const config = host.syncConfig;
  if (!config || !host.state.draft) {
    return;
  }
  host.disposeActiveSync();
  const identity = host.options.identity();
  const expected = host.scope();
  const storageScope = buildSyncStorageScope({
    identity,
    targetScope: buildTargetScope(host.options.storageTarget, host.options.localTaskId),
    pageId: String(host.state.draft.pageDocument.id),
    resourceId: host.state.ref?.resourceId,
    hasAssets: !!host.options.port.assets,
    localTaskId: host.options.localTaskId,
  });
  host.patchState({ loading: true, sync: null });
  host.emit();
  try {
    assertSyncIdentity(identity);
    const stored = await resolveSyncRecord(host, {
      config,
      storageScope,
      prepared,
      incoming,
      receipt,
      undoDraft,
      expected,
    });
    if (stored === 'stale' || host.syncConfig !== config) {
      return;
    }
    if (!host.currentScopeMatches(expected) || !host.state.draft) {
      return;
    }
    if (stored) {
      host.patchState({
        draft: stored.value.draft,
        ref: stored.value.base,
        dirty: hasPendingLocalWork(stored),
      });
    }
    const initial =
      stored?.value ??
      createFreshSyncState({
        format: resolveDurableFormat(config.port.delivery, host.options.manualSave),
        manualSave: host.options.manualSave,
        storageScope,
        ref: host.state.ref,
        draft: host.state.draft,
        receipt,
        undoDraft,
      });
    const active = createAuthoringSync({
      initial,
      ...config,
      manualSave: host.options.manualSave,
      identity: host.options.identity,
      restoredVersion: stored?.version,
      online: host.online,
    });
    host.bindSyncInstance(active);
    host.patchState({ loading: false });
    host.emit();
    active.start();
  } catch (error) {
    if (host.syncConfig === config && host.currentScopeMatches(expected)) {
      emitPlatformDiagnostic(
        'warn',
        '[MetricCanvas][workbench-sync] 本地草稿保护未就绪，已降级为内存编辑：',
        error,
      );
      host.patchState({
        loading: false,
        sync: {
          pending: 0,
          protection: 'failed',
          phase: 'storage-failed',
          message: coordinatorErrorMessage(error),
          base: host.state.ref,
          lastSaved: null,
        },
      });
      host.emit();
    }
  }
}

function refreshBlockedReason(
  host: CoordinatorIoHost,
  pageId: string,
  refresh: boolean,
): string | undefined {
  if (!refresh) {
    return undefined;
  }
  if (host.owner !== null && host.owner !== host.identityKey()) {
    return '身份已变化，保留当前页面。';
  }
  if (host.state.ref && host.state.ref.pageId !== pageId) {
    return '通知属于其他页面，保留当前页面。';
  }
  if (host.state.dirty) {
    return '当前页面有未保存修改，保留当前页面。';
  }
  if (host.state.loading) {
    return '当前页面正在加载，请等待加载完成后再应用更新。';
  }
  if (host.workBlocked()) {
    return '当前操作尚未结束，请稍后再应用更新。';
  }
  if (!host.options.port.capabilities.currentRead) {
    return 'CAPABILITY_UNAVAILABLE：当前页面读取未接通。';
  }
  return undefined;
}

function outdatedLoad(host: CoordinatorIoHost, signal: AbortSignal, expected: string): boolean {
  return host.disposed || signal.aborted || host.scope() !== expected;
}

function checkedLoadRecord(
  raw: LocalWorkRecord | null,
  storageScope: DurableAuthoringState['scope'],
  refresh: boolean,
): LocalWorkRecord | null {
  const stored = raw === null ? null : validateAuthoringRecord(raw, storageScope);
  if (refresh && stored && hasPendingLocalWork(stored)) {
    throw new Error('本地仍有未同步修改，保留当前页面。');
  }
  return stored;
}

function shouldRestoreLocal(
  host: CoordinatorIoHost,
  stored: LocalWorkRecord | null,
  refresh: boolean,
  localOnly?: boolean,
): stored is LocalWorkRecord {
  if (!stored || refresh) {
    return false;
  }
  return !host.options.port.assets || !!localOnly || hasPendingLocalWork(stored);
}

async function readStoredWorkForLoad(
  host: CoordinatorIoHost,
  input: {
    storage: SyncConfig['storage'];
    pageId: string;
    resourceId?: string;
    refreshCurrent: boolean;
    signal: AbortSignal;
    expected: string;
  },
): Promise<LocalWorkRecord | null | 'stale'> {
  const { storage, pageId, resourceId, refreshCurrent, signal, expected } = input;
  const identity = host.options.identity();
  if (!identity.actorId || !identity.workspaceId) {
    return null;
  }
  const storageScope = buildLoadStorageScope({
    identity,
    targetScope: buildTargetScope(host.options.storageTarget, host.options.localTaskId),
    pageId,
    resourceId,
    localTaskId: host.options.localTaskId,
  });
  if (resourceId && !host.options.storageTarget) {
    const legacy = await storage.read({ ...identity, pageId });
    assertLegacyWorkResolved(legacy);
  }
  const raw = await storage.read(storageScope);
  if (outdatedLoad(host, signal, expected)) {
    return 'stale';
  }
  return checkedLoadRecord(raw, storageScope, refreshCurrent);
}

async function executeLoadBody(
  host: CoordinatorIoHost,
  pageId: string,
  optionsForLoad: { refreshCurrent?: boolean; resourceId?: string; localOnly?: boolean },
  signal: AbortSignal,
  expected: string,
): Promise<void> {
  const refreshCurrent = optionsForLoad.refreshCurrent === true;
  const assets = host.options.port.assets;
  let resourceId = optionsForLoad.resourceId;
  let resolveError: unknown;
  if (resourceId === undefined && assets && !host.options.localTaskId) {
    try {
      resourceId = (await assets.resolve(pageId, signal)).resourceId;
    } catch (cause) {
      resolveError = cause;
    }
  }
  if (outdatedLoad(host, signal, expected)) {
    return;
  }
  let stored: LocalWorkRecord | null = null;
  if (host.syncConfig) {
    const loaded = await readStoredWorkForLoad(host, {
      storage: host.syncConfig.storage,
      pageId,
      resourceId,
      refreshCurrent,
      signal,
      expected,
    });
    if (loaded === 'stale') {
      return;
    }
    stored = loaded;
    if (shouldRestoreLocal(host, stored, refreshCurrent, optionsForLoad.localOnly)) {
      host.setOwnerToCurrentIdentity();
      host.change(stored.value.draft);
      host.patchState({ ref: stored.value.base, dirty: hasPendingLocalWork(stored), save: null });
      await host.attachSync(stored);
      return;
    }
  }
  if (resolveError !== undefined) {
    throw resolveError;
  }
  if (optionsForLoad.localOnly) {
    return;
  }
  const revision = preferConfirmedRevision(
    stored,
    await host.options.port.getLatest(pageId, signal, resourceId),
  );
  if (outdatedLoad(host, signal, expected)) {
    return;
  }
  host.adoptLoadedRevision(revision, pageId);
  await host.attachSync(stored, true);
  host.emit();
}

export async function runCoordinatorLoad(
  host: CoordinatorIoHost,
  pageId: string,
  optionsForLoad: { refreshCurrent?: boolean; resourceId?: string; localOnly?: boolean } = {},
): Promise<void> {
  const blocked = refreshBlockedReason(host, pageId, optionsForLoad.refreshCurrent === true);
  if (blocked) {
    host.patchState({ error: blocked });
    host.emit();
    return;
  }
  if (host.workBlocked()) {
    return;
  }
  const signal = host.startNewRead();
  const expected = host.scope();
  host.patchState({ loading: true, error: '' });
  host.emit();
  try {
    await executeLoadBody(host, pageId, optionsForLoad, signal, expected);
  } catch (cause) {
    if (!outdatedLoad(host, signal, expected)) {
      host.patchState({ error: serializePlatformError(cause) });
    }
  } finally {
    if (!host.disposed && host.activeReadSignal === signal) {
      host.patchState({ loading: false });
      host.emit();
    }
  }
}

export async function runCoordinatorPreview(
  host: CoordinatorIoHost,
  ref: DraftRef,
  signal?: AbortSignal,
): Promise<PageRevision> {
  const revision = await host.options.port.getRevision(ref.pageId, ref.revisionId, signal, ref.resourceId);
  if (!sameCanonicalJson(refOf(revision), ref) || revision.document.id !== ref.pageId) {
    throw new Error('RESPONSE_MISMATCH：预览引用不匹配。');
  }
  const parsed = normalizePageDocument(revision.document);
  if (!parsed.ok) {
    throw new Error('预览页面校验失败。');
  }
  return { ...revision, document: parsed.document };
}

export async function runCoordinatorListHistory(
  host: CoordinatorIoHost,
  cursor: string | null = null,
  expectedSnapshot?: DraftRef,
  signal?: AbortSignal,
): Promise<RevisionHistoryPage> {
  if (host.disposed || !host.state.ref || host.owner !== host.identityKey()) {
    throw Error('当前工作副本不能读取历史。');
  }
  if (!host.options.port.capabilities.history || !host.options.port.listRevisions) {
    throw Error('当前生命周期端口尚未开放页面历史，不能用对话历史代替。');
  }
  if (cursor !== null && !expectedSnapshot) {
    throw Error('历史后续分页必须携带原快照。');
  }
  const pageId = host.state.ref.pageId;
  const expected = host.scope();
  const result = await host.options.port.listRevisions(pageId, cursor, 20, signal);
  if (host.disposed || signal?.aborted || host.scope() !== expected) {
    throw Error('历史读取范围已变化。');
  }
  const valid = validateHistoryPage(result, pageId, expectedSnapshot);
  if (valid.snapshot.resourceId !== host.state.ref?.resourceId) {
    throw Error('历史快照资源不属于当前页面。');
  }
  return valid;
}

export async function runCoordinatorRestoreRevision(
  host: CoordinatorIoHost,
  ref: DraftRef,
  signal?: AbortSignal,
): Promise<void> {
  if (!host.options.port.capabilities.exactRead) {
    throw Error('当前生命周期端口尚未开放历史精确读取。');
  }
  if (!host.sync || host.restorationBlocked()) {
    throw Error('当前工作副本不能恢复历史。');
  }
  const before = host.scope();
  if ((host.state.sync?.pending ?? 0) > 0) {
    await host.sync.retry();
  }
  if (host.disposed || host.scope() !== before) {
    throw Error('历史恢复范围已变化。');
  }
  const current = host.requireSynchronizedRef();
  if (current.pageId !== ref.pageId || current.resourceId !== ref.resourceId) {
    throw Error('历史修订引用不属于当前页面资源。');
  }
  const revision = await runCoordinatorPreview(host, ref, signal);
  if (host.disposed || signal?.aborted || host.scope() !== before) {
    throw Error('历史恢复期间工作副本已变化。');
  }
  host.requireSynchronizedRef();
  const parsed = createCanvasAuthoringDraft({ ...revision.document });
  if (!parsed.ok) {
    throw Error(parsed.message);
  }
  if (!host.replaceDraft(parsed.draft, `恢复历史修订 ${ref.revisionId}`, true, true)) {
    throw Error('当前工作副本不能恢复历史。');
  }
}

async function executeDirectSave(
  host: CoordinatorIoHost,
  pageId: string,
  base: DraftRef | null,
  document: Record<string, unknown>,
  context: OperationContext,
): Promise<SaveOutcome> {
  try {
    const revision = await host.options.port.saveRevision(pageId, {
      document,
      baseRevisionId: base?.revisionId ?? null,
      resourceId: base?.resourceId,
      idempotencyKey: context.operationId,
      pageIdConfirmed: true,
    });
    return validateAcceptedSaveRevision(revision, pageId, base, document, context);
  } catch (cause) {
    return classifyFailedSaveOutcome(cause, context);
  }
}

function missingSaveIdentityOutcome(
  context: OperationContext,
  isSessionActive?: () => boolean,
): SaveOutcome {
  const invalidated = isSessionActive?.() === false;
  return {
    status: 'rejected',
    context,
    code: invalidated ? 'IDENTITY_CHANGED' : 'CONFIG_UNAVAILABLE',
    message: invalidated ? '身份或服务目标已变化，请重新打开页面后保存。' : MISSING_RUNTIME_CONFIG_MESSAGE,
  };
}

export async function runCoordinatorSave(
  host: CoordinatorIoHost,
  preparationPermit?: symbol,
): Promise<SaveOutcome | null> {
  if (!host.savePermitted(preparationPermit) || !host.state.draft) {
    return null;
  }
  if (host.sync) {
    if (host.options.manualSave) {
      await host.sync.commit(host.retainDimensionValues);
    } else {
      await host.sync.retry();
    }
    return null;
  }
  if (host.saveBlockedByReceipt()) {
    return host.state.save;
  }
  const identity = host.options.identity();
  const context: OperationContext = {
    ...identity,
    origin: { kind: 'manual' },
    operationId: host.options.operationId?.() ?? crypto.randomUUID(),
  };
  if (!identity.actorId || !identity.workspaceId) {
    const missingOutcome = missingSaveIdentityOutcome(context, host.options.isSessionActive);
    host.patchState({ save: missingOutcome });
    host.emit();
    return missingOutcome;
  }
  if (host.owner !== host.identityKey()) {
    const identityOutcome: SaveOutcome = {
      status: 'rejected',
      context,
      code: 'IDENTITY_CHANGED',
      message: '身份已变化，请重新打开页面后保存。',
    };
    host.patchState({ save: identityOutcome });
    host.emit();
    return identityOutcome;
  }
  const document = structuredClone(host.state.draft.pageDocument);
  const pageId = String(document.id);
  const base = host.state.ref ? structuredClone(host.state.ref) : null;
  host.advanceEpochAndAbortRead();
  const expected = host.scope();
  host.patchState({
    loading: false,
    error: '',
    save: { status: 'pending', context, message: '保存中…' },
  });
  host.emit();
  let outcome = await executeDirectSave(host, pageId, base, document, context);
  if (!host.disposed) {
    if (host.scope() !== expected) {
      outcome = { status: 'unknown', context, message: '身份或工作副本已变化，保存结果需核实。' };
    }
    host.patchState({
      save: outcome,
      ...(outcome.status === 'saved' ? { ref: outcome.ref, dirty: false } : {}),
    });
    host.emit();
  }
  return outcome;
}
