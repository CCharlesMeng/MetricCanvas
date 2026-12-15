import { normalizePageDocument, type PageDocument } from '@metriccanvas/page';
import type { ReadSavedDraft, SavedDraft } from '../../dialogue/port';
import {
  PageAssetsError,
  type PageAssets,
  type PageRevision,
  type SavePageRevision,
} from '../../page-assets/contract';
import { requireRevisionIdentity } from '../../page-assets/revision-identity';
import { serializePlatformError } from '../../page-assets/error-guidance';
import { pageParamDeclarations } from '../../page-bridge';
import { createCanvasAuthoringDraft, type CanvasAuthoringDraft } from '../editing/document-edit';
import type { ListRevisions } from './authoring-history';
import type { StoredRecord } from './authoring-storage';
import type { DurableAuthoringState, StableSavePort, SyncSnapshot } from './authoring-sync';

/** Internal authoring-coordinator/1. Not a provider HTTP DTO or T04 strong Saved receipt. */
export interface DraftRef {
  pageId: string;
  revisionId: string;
  resourceId: string;
}

export interface OperationContext {
  operationId: string;
  actorId: string;
  workspaceId: string;
  origin: { kind: 'manual' };
}

export type SaveOutcome =
  | {
      status: 'saved';
      context: OperationContext;
      ref: DraftRef;
      revision: PageRevision;
      assurance: 'provider-response';
    }
  | { status: 'pending' | 'unknown'; context: OperationContext; message: string }
  | { status: 'rejected'; context: OperationContext; code: string; message: string };

export interface AuthoringCapabilities {
  latestRead?: boolean;
  currentRead: boolean;
  exactRead: boolean;
  exactDraftRead: boolean;
  history: boolean;
  stableSave: boolean;
  operationLookup: boolean;
  candidate: boolean;
  execute: boolean;
}

export interface AuthoringPort {
  capabilities: AuthoringCapabilities;
  assets?: PageAssets;
  readSavedDraft?: ReadSavedDraft;
  listRevisions?: ListRevisions;
  getLatest(pageId: string, signal?: AbortSignal, resourceId?: string): Promise<PageRevision>;
  getRevision(
    pageId: string,
    revisionId: string,
    signal?: AbortSignal,
    resourceId?: string,
  ): Promise<PageRevision>;
  saveRevision(pageId: string, command: SavePageRevision): Promise<PageRevision>;
}

export const confirmedPageAssetCapabilities: AuthoringCapabilities = {
  currentRead: true,
  exactRead: false,
  exactDraftRead: false,
  history: false,
  stableSave: false,
  operationLookup: false,
  candidate: false,
  execute: false,
};

export interface AuthoringSnapshot {
  draft: CanvasAuthoringDraft | null;
  ref: DraftRef | null;
  loading: boolean;
  languageLocked: boolean;
  dirty: boolean;
  save: SaveOutcome | null;
  error: string;
  sync: SyncSnapshot | null;
}

export interface AuthoringCoordinatorOptions {
  port: AuthoringPort;
  operationId?: () => string;
  manualSave?: boolean;
  storageTarget?: () => string;
  localTaskId?: string;
  identity(): { actorId: string; workspaceId: string };
}

export type LocalWorkRecord = StoredRecord<DurableAuthoringState>;

export function refOf(revision: PageRevision): DraftRef {
  requireRevisionIdentity(revision);
  return {
    pageId: revision.pageId,
    revisionId: revision.revisionId,
    resourceId: revision.resourceId,
  };
}

export function coordinatorErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .sort(([a], [b]): number => a.localeCompare(b))
      .map(([key, item]): string => `${JSON.stringify(key)}:${stableSerialize(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function identityScopeKey(identity: { actorId: string; workspaceId: string }): string {
  return JSON.stringify([identity.actorId, identity.workspaceId]);
}

export function buildTargetScope(
  storageTarget?: () => string,
  localTaskId?: string,
): { serviceTarget?: string; taskId?: string } {
  return {
    ...(storageTarget ? { serviceTarget: storageTarget() } : {}),
    ...(localTaskId ? { taskId: localTaskId } : {}),
  };
}

export function resolveDurableFormat(
  manualSave: boolean | undefined,
  delivery: StableSavePort['delivery'],
): 1 | 2 | 3 {
  if (manualSave) {
    return 3;
  }
  return delivery === 'single' ? 2 : 1;
}

export function buildSyncStorageScope(params: {
  identity: { actorId: string; workspaceId: string };
  targetScope: { serviceTarget?: string; taskId?: string };
  pageId: string;
  resourceId: string | undefined;
  hasAssets: boolean;
  localTaskId: string | undefined;
}): DurableAuthoringState['scope'] {
  const includeResource = params.hasAssets && !params.localTaskId && !!params.resourceId;
  return {
    ...params.identity,
    ...params.targetScope,
    pageId: params.pageId,
    ...(includeResource ? { resourceId: params.resourceId } : {}),
  };
}

export function buildLoadStorageScope(params: {
  identity: { actorId: string; workspaceId: string };
  targetScope: { serviceTarget?: string; taskId?: string };
  pageId: string;
  resourceId: string | undefined;
  localTaskId: string | undefined;
}): DurableAuthoringState['scope'] {
  const storageScope: DurableAuthoringState['scope'] = {
    ...params.identity,
    ...params.targetScope,
    pageId: params.pageId,
    ...(params.resourceId && !params.localTaskId ? { resourceId: params.resourceId } : {}),
  };
  if (!storageScope.actorId || !storageScope.workspaceId) {
    throw new Error('身份失效，请重新登录后打开页面。');
  }
  return storageScope;
}

export function assertSyncIdentity(identity: { actorId: string; workspaceId: string }): void {
  if (!identity.actorId || !identity.workspaceId) {
    throw new Error('身份失效，原记录已保留，请重新登录后打开页面。');
  }
}

export function createFreshSyncState(params: {
  format: 1 | 2 | 3;
  manualSave?: boolean;
  storageScope: DurableAuthoringState['scope'];
  ref: DraftRef | null;
  draft: CanvasAuthoringDraft;
  receipt?: PageRevision;
  undoDraft?: CanvasAuthoringDraft;
}): DurableAuthoringState {
  return {
    format: params.format,
    ...(params.manualSave ? { localDirty: false } : {}),
    scope: params.storageScope,
    base: params.ref,
    draft: params.draft,
    queue: [],
    ...(params.undoDraft ? { undoDraft: structuredClone(params.undoDraft) } : {}),
    ...(params.receipt ? { confirmed: params.receipt } : {}),
  };
}

export function createIncomingSyncState(params: {
  format: 1 | 2 | 3;
  manualSave?: boolean;
  storageScope: DurableAuthoringState['scope'];
  ref: DraftRef | null;
  draft: CanvasAuthoringDraft;
  stored: LocalWorkRecord;
  receipt?: PageRevision;
  undoDraft?: CanvasAuthoringDraft;
}): DurableAuthoringState {
  let confirmed: { confirmed?: PageRevision };
  if (params.receipt) {
    confirmed = { confirmed: params.receipt };
  } else if (params.stored.value.confirmed?.revisionId === params.ref?.revisionId) {
    confirmed = { confirmed: params.stored.value.confirmed };
  } else {
    confirmed = {};
  }
  return {
    format: params.format,
    ...(params.manualSave ? { localDirty: false } : {}),
    scope: params.storageScope,
    base: params.ref,
    draft: params.draft,
    queue: [],
    ...(params.undoDraft ? { undoDraft: structuredClone(params.undoDraft) } : {}),
    ...confirmed,
  };
}

export function samePagePreviousDraft(
  currentDraft: CanvasAuthoringDraft | null,
  nextDraft: CanvasAuthoringDraft,
  newPage: boolean,
): CanvasAuthoringDraft | undefined {
  if (newPage || !currentDraft) {
    return undefined;
  }
  if (currentDraft.pageDocument.id !== nextDraft.pageDocument.id) {
    return undefined;
  }
  if (stableSerialize(currentDraft.pageDocument) === stableSerialize(nextDraft.pageDocument)) {
    return undefined;
  }
  return structuredClone(currentDraft);
}

export function hasPendingLocalWork(stored: LocalWorkRecord): boolean {
  return stored.value.queue.length > 0 || !!stored.value.localDirty;
}

export function assertLegacyWorkResolved(legacy: LocalWorkRecord | null): void {
  if (legacy?.value.queue.length) {
    throw Error('旧版未决工作已保留，请先人工核实，不能在新入口重放。');
  }
}

export function preferConfirmedRevision(
  stored: LocalWorkRecord | null,
  revision: PageRevision,
): PageRevision {
  const confirmed = stored?.value.confirmed;
  if (
    confirmed &&
    confirmed.resourceId === revision.resourceId &&
    confirmed.revisionNumber > revision.revisionNumber
  ) {
    return confirmed;
  }
  return revision;
}

export function isIncompatibleSavedDraft(
  draft: SavedDraft,
  newPage: boolean,
  currentRef: DraftRef | null,
  currentDraft: CanvasAuthoringDraft | null,
): boolean {
  if (draft.document.id !== draft.ref.pageId) {
    return true;
  }
  if (newPage) {
    return false;
  }
  if (currentRef?.resourceId && currentRef.resourceId !== draft.ref.resourceId) {
    return true;
  }
  return !!currentDraft && currentDraft.pageDocument.id !== draft.ref.pageId;
}

export function validateAcceptedSaveRevision(
  revision: PageRevision,
  pageId: string,
  base: DraftRef | null,
  document: Record<string, unknown>,
  context: OperationContext,
): SaveOutcome {
  const ref = refOf(revision);
  const parsed = normalizePageDocument(revision.document);
  const resourceMismatch = !!base && ref.resourceId !== base.resourceId;
  if (
    ref.pageId !== pageId ||
    resourceMismatch ||
    !parsed.ok ||
    stableSerialize(parsed.document) !== stableSerialize(document)
  ) {
    throw new Error('RESPONSE_MISMATCH：保存回执与提交内容不匹配，结果未确定。');
  }
  return {
    status: 'saved',
    context,
    ref,
    revision,
    assurance: 'provider-response',
  };
}

export function classifyFailedSaveOutcome(cause: unknown, context: OperationContext): SaveOutcome {
  const error = cause as { code?: string; message?: string };
  const isAssetReject =
    cause instanceof PageAssetsError && cause.code !== 'PAGE_ASSETS_RESPONSE_ERROR' && cause.status < 500;
  const isDqeReject = error.code === 'DQE_CONFIG_ERROR' || error.code === 'DQE_AUTH_REQUIRED';
  if (isAssetReject || isDqeReject) {
    return {
      status: 'rejected',
      context,
      code: error.code ?? 'REJECTED',
      message: error.message ?? String(cause),
    };
  }
  return { status: 'unknown', context, message: serializePlatformError(cause) };
}

export function parsePreviewDraftInput(previewJson: unknown): CanvasAuthoringDraft {
  const document: unknown = typeof previewJson === 'string' ? JSON.parse(previewJson) : previewJson;
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('previewJson 必须是有效的页面文档。');
  }
  const parsed = createCanvasAuthoringDraft(document as Record<string, unknown>);
  if (!parsed.ok) {
    throw new Error(parsed.message);
  }
  return parsed.draft;
}

export function assertValidTemplatePublication(
  document: PageDocument,
  selectedIds: readonly string[],
): void {
  const declarations = pageParamDeclarations(document.params);
  const hasUnknownParam = selectedIds.some(
    (id): boolean => !declarations.some((param): boolean => param.id === id),
  );
  const hasConcreteParam = declarations.some(
    (param): boolean =>
      selectedIds.includes(param.id) && (param.value !== undefined || param.default !== undefined),
  );
  const hasInitialRows =
    selectedIds.length > 0 &&
    Object.values(document.dataSources).some(
      (ds): false | Extract<PageDocument['dataSources'][string]['source'], { type: 'query' }>['initial'] =>
        ds.source.type === 'query' && ds.source.initial,
    );
  if (hasUnknownParam || hasConcreteParam || hasInitialRows) {
    throw Error('模板不得保存所选参数实际值或旧初始行');
  }
}
