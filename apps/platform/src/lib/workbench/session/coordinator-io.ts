import { normalizePageDocument } from '@metriccanvas/page';
import type { PageRevision } from '../../page-assets/contract';
import { emitPlatformDiagnostic } from '../../platform-diagnostics';
import { createCanvasAuthoringDraft, type CanvasAuthoringDraft } from '../editing/document-edit';
import { validateHistoryPage, type RevisionHistoryPage } from './authoring-history';
import { validateAuthoringRecord } from './authoring-recovery';
import type { AuthoringStorage } from './authoring-storage';
import { createAuthoringSync, type DurableAuthoringState, type StableSavePort } from './authoring-sync';
import {
  assertLegacyWorkResolved,
  type AuthoringCoordinatorOptions,
  type AuthoringSnapshot,
  buildLoadStorageScope,
  buildTargetScope,
  classifyFailedSaveOutcome,
  createFreshSyncState,
  createIncomingSyncState,
  type DraftRef,
  hasPendingLocalWork,
  type LocalWorkRecord,
  normalizeStorageIdentity,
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

export interface ResolvedSyncRecord {
  stored: LocalWorkRecord | null;
  restoredVersion?: number;
}

export type DirectSaveStart =
  | { blocked: true; outcome: SaveOutcome | null }
  | {
      blocked: false;
      expected: string;
      pageId: string;
      base: DraftRef | null;
      document: Record<string, unknown>;
      context: OperationContext;
    };

export interface CoordinatorIoHost {
  readonly options: AuthoringCoordinatorOptions;
  readonly state: AuthoringSnapshot;
  readonly syncConfig: SyncConfig | null;
  readonly sync: ReturnType<typeof createAuthoringSync> | null;
  readonly disposed: boolean;
  readonly online: boolean;
  readonly retainDimensionValues: boolean;
  scope: () => string;
  currentScopeMatches: (expected: string) => boolean;
  isLoadReadOutdated: (signal: AbortSignal, expected: string) => boolean;
  restorationBlocked: () => boolean;
  savePermitted: (permit?: symbol) => boolean;
  requireSynchronizedRef: () => DraftRef;
  beginSyncAttach: () => {
    config: SyncConfig;
    expected: string;
    storageScope: DurableAuthoringState['scope'];
  } | null;
  applyStoredSyncRecord: (
    config: SyncConfig,
    expected: string,
    stored: LocalWorkRecord | null,
  ) => { draft: CanvasAuthoringDraft; ref: DraftRef | null } | null;
  completeSyncAttach: (active: ReturnType<typeof createAuthoringSync>) => void;
  failSyncAttach: (config: SyncConfig, expected: string, error: unknown) => void;
  beginLoadRead: (
    pageId: string,
    refreshCurrent: boolean,
  ) => { signal: AbortSignal; expected: string } | null;
  restoreLocalWork: (stored: LocalWorkRecord, restoredVersion?: number) => Promise<void>;
  completeLoadedRevision: (
    revision: PageRevision,
    expectedPageId: string,
    resolved: ResolvedSyncRecord,
    onRefreshApplied?: (scope: string) => void,
  ) => Promise<void>;
  failLoadRead: (signal: AbortSignal, expected: string, cause: unknown) => void;
  finishLoadRead: (signal: AbortSignal) => void;
  beginDirectSave: () => DirectSaveStart;
  settleDirectSave: (expected: string, outcome: SaveOutcome) => SaveOutcome;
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
  prepared?: LocalWorkRecord | ResolvedSyncRecord | null;
  incoming: boolean;
  receipt?: PageRevision;
  undoDraft?: CanvasAuthoringDraft;
  expected: string;
}

function isResolvedSyncRecord(value: unknown): value is ResolvedSyncRecord {
  return Boolean(value && typeof value === 'object' && 'stored' in value);
}

function rawRecordVersion(raw: unknown): number | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const version = (raw as { version?: unknown }).version;
  return typeof version === 'number' && Number.isSafeInteger(version) && version >= 0
    ? version
    : undefined;
}

function validateOrSkipRecord(
  raw: LocalWorkRecord | null,
  storageScope: DurableAuthoringState['scope'],
): ResolvedSyncRecord {
  if (raw === null) {
    return { stored: null };
  }
  try {
    const stored = validateAuthoringRecord(raw, storageScope);
    return { stored, restoredVersion: stored.version };
  } catch (error) {
    emitPlatformDiagnostic(
      'warn',
      '[MetricCanvas][workbench-sync] 本地创作记录已损坏或不兼容，已跳过恢复并沿用存储版本号：',
      error,
    );
    return { stored: null, restoredVersion: rawRecordVersion(raw) };
  }
}

async function resolveSyncRecord(
  host: CoordinatorIoHost,
  input: SyncRecordInput,
): Promise<ResolvedSyncRecord | 'stale'> {
  const { config, storageScope, prepared, incoming, receipt, undoDraft, expected } = input;
  const resolved = isResolvedSyncRecord(prepared)
    ? prepared
    : validateOrSkipRecord(
        prepared === undefined ? await config.storage.read(storageScope) : prepared,
        storageScope,
      );
  const draft = host.state.draft;
  if (!host.currentScopeMatches(expected) || host.syncConfig !== config || !draft) {
    return 'stale';
  }
  const { stored } = resolved;
  if (!incoming || !stored || stored.value.queue.length > 0) {
    return resolved;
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
  return { stored: { version, value }, restoredVersion: version };
}

export async function runCoordinatorAttachSync(
  host: CoordinatorIoHost,
  prepared?: LocalWorkRecord | ResolvedSyncRecord | null,
  incoming = false,
  receipt?: PageRevision,
  undoDraft?: CanvasAuthoringDraft,
): Promise<void> {
  const started = host.beginSyncAttach();
  if (!started) {
    return;
  }
  const { config, expected, storageScope } = started;
  try {
    const resolved = await resolveSyncRecord(host, {
      config,
      storageScope,
      prepared,
      incoming,
      receipt,
      undoDraft,
      expected,
    });
    if (resolved === 'stale') {
      return;
    }
    const adopted = host.applyStoredSyncRecord(config, expected, resolved.stored);
    if (!adopted) {
      return;
    }
    const initial =
      resolved.stored?.value ??
      createFreshSyncState({
        format: resolveDurableFormat(config.port.delivery, host.options.manualSave),
        manualSave: host.options.manualSave,
        storageScope,
        ref: adopted.ref,
        draft: adopted.draft,
        receipt,
        undoDraft,
      });
    const active = createAuthoringSync({
      initial,
      ...config,
      manualSave: host.options.manualSave,
      identity: host.options.identity,
      restoredVersion: resolved.restoredVersion,
      online: host.online,
    });
    host.completeSyncAttach(active);
  } catch (error) {
    host.failSyncAttach(config, expected, error);
  }
}

function checkedLoadRecord(
  raw: LocalWorkRecord | null,
  storageScope: DurableAuthoringState['scope'],
  refresh: boolean,
): ResolvedSyncRecord {
  const resolved = validateOrSkipRecord(raw, storageScope);
  if (refresh && resolved.stored && hasPendingLocalWork(resolved.stored)) {
    throw new Error('本地仍有未同步修改，保留当前页面。');
  }
  return resolved;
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
): Promise<ResolvedSyncRecord | 'stale'> {
  const { storage, pageId, resourceId, refreshCurrent, signal, expected } = input;
  const identity = normalizeStorageIdentity(host.options.identity());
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
  if (host.isLoadReadOutdated(signal, expected)) {
    return 'stale';
  }
  return checkedLoadRecord(raw, storageScope, refreshCurrent);
}

async function restoreLocalDraftIfPresent(
  host: CoordinatorIoHost,
  input: {
    pageId: string;
    resourceId?: string;
    refreshCurrent: boolean;
    localOnly?: boolean;
    signal: AbortSignal;
    expected: string;
  },
): Promise<{ status: 'stale' | 'restored' } | { status: 'continue'; resolved: ResolvedSyncRecord }> {
  if (!host.syncConfig) {
    return { status: 'continue', resolved: { stored: null } };
  }
  const loaded = await readStoredWorkForLoad(host, {
    storage: host.syncConfig.storage,
    pageId: input.pageId,
    resourceId: input.resourceId,
    refreshCurrent: input.refreshCurrent,
    signal: input.signal,
    expected: input.expected,
  });
  if (loaded === 'stale') {
    return { status: 'stale' };
  }
  if (shouldRestoreLocal(host, loaded.stored, input.refreshCurrent, input.localOnly)) {
    await host.restoreLocalWork(loaded.stored, loaded.restoredVersion);
    return { status: 'restored' };
  }
  return { status: 'continue', resolved: loaded };
}

export interface CoordinatorLoadOptions {
  refreshCurrent?: boolean;
  resourceId?: string;
  localOnly?: boolean;
  onRefreshApplied?: (scope: string) => void;
}

async function loadByResourceOnly(
  host: CoordinatorIoHost,
  resourceId: string,
  optionsForLoad: CoordinatorLoadOptions,
  signal: AbortSignal,
  expected: string,
): Promise<void> {
  if (optionsForLoad.localOnly) {
    return;
  }
  const remoteRevision = await host.options.port.getLatest('', signal, resourceId);
  if (host.isLoadReadOutdated(signal, expected)) {
    return;
  }
  const effectivePageId = remoteRevision.pageId;
  const local = await restoreLocalDraftIfPresent(host, {
    pageId: effectivePageId,
    resourceId,
    refreshCurrent: optionsForLoad.refreshCurrent === true,
    localOnly: false,
    signal,
    expected,
  });
  if (local.status !== 'continue') {
    return;
  }
  const revision = preferConfirmedRevision(local.resolved.stored, remoteRevision);
  await host.completeLoadedRevision(
    revision,
    effectivePageId,
    local.resolved,
    optionsForLoad.refreshCurrent === true ? optionsForLoad.onRefreshApplied : undefined,
  );
}

async function executeLoadBody(
  host: CoordinatorIoHost,
  pageId: string,
  optionsForLoad: CoordinatorLoadOptions,
  signal: AbortSignal,
  expected: string,
): Promise<void> {
  if (!pageId && optionsForLoad.resourceId) {
    await loadByResourceOnly(host, optionsForLoad.resourceId, optionsForLoad, signal, expected);
    return;
  }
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
  if (host.isLoadReadOutdated(signal, expected)) {
    return;
  }
  let resolved: ResolvedSyncRecord = { stored: null };
  if (host.syncConfig) {
    const local = await restoreLocalDraftIfPresent(host, {
      pageId,
      resourceId,
      refreshCurrent,
      localOnly: optionsForLoad.localOnly,
      signal,
      expected,
    });
    if (local.status !== 'continue') {
      return;
    }
    resolved = local.resolved;
  }
  if (resolveError !== undefined) {
    throw resolveError;
  }
  if (optionsForLoad.localOnly) {
    return;
  }
  const revision = preferConfirmedRevision(
    resolved.stored,
    await host.options.port.getLatest(pageId, signal, resourceId),
  );
  if (host.isLoadReadOutdated(signal, expected)) {
    return;
  }
  await host.completeLoadedRevision(
    revision,
    pageId,
    resolved,
    refreshCurrent ? optionsForLoad.onRefreshApplied : undefined,
  );
}

export async function runCoordinatorLoad(
  host: CoordinatorIoHost,
  pageId: string,
  optionsForLoad: CoordinatorLoadOptions = {},
): Promise<void> {
  const started = host.beginLoadRead(pageId, optionsForLoad.refreshCurrent === true);
  if (!started) {
    return;
  }
  const { signal, expected } = started;
  try {
    await executeLoadBody(host, pageId, optionsForLoad, signal, expected);
  } catch (cause) {
    host.failLoadRead(signal, expected, cause);
  } finally {
    host.finishLoadRead(signal);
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
  if (host.disposed || !host.state.ref) {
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
  const started = host.beginDirectSave();
  if (started.blocked) {
    return started.outcome;
  }
  const outcome = await executeDirectSave(
    host,
    started.pageId,
    started.base,
    started.document,
    started.context,
  );
  return host.settleDirectSave(started.expected, outcome);
}
