import { canonicalizeJson, validate } from '@metriccanvas/page';
import {
  type AuthoringTurnBinding,
  validateAuthoringTurn,
} from '../../../../../../metriccanvas-authoring/contracts/authored/authoring-turn-contract';
import { draftIdOf, type SavedDraft } from '../../dialogue/port';
import { hasRevisionIdentity } from '../../page-assets/revision-identity';
import type { PageRevision } from '../../page-assets/contract';
import type {
  AuthoringSnapshot,
  createAuthoringCoordinator,
  DraftRef,
} from '../session/authoring-coordinator';

/** Internal trusted program port, not a Java/Relay wire contract. No document in run results. */
export interface LanguageContext {
  actorId: string;
  workspaceId: string;
  runId: string;
  operationId: string;
  base: DraftRef | null;
  retainDimensionValues: boolean;
  binding: AuthoringTurnBinding;
}

export interface LanguageOperation {
  id: string;
  status: string;
}

export type LanguageResult =
  | {
      status: 'saved';
      draftId: string;
      operations: LanguageOperation[];
      delivery?: { binding: LanguageContext; draft: SavedDraft };
    }
  | { status: 'text' | 'waiting' | 'failed' | 'not-applied'; operations: LanguageOperation[] }
  | { status: 'unknown' | 'pending'; operations: LanguageOperation[] };

export interface PrepareLanguageRequest {
  actorId: string;
  workspaceId: string;
  requestId: string;
  runId: string;
  turnId: string;
  mode: 'new' | 'existing';
  access: 'read' | 'write';
  pageId: string | null;
  selectedComponentId: string | null;
  latest: PageRevision | null;
  documentJson: string | null;
}

export interface LanguagePort {
  /** Trusted authenticated program channel: registers latest complete document, never model input. */
  prepare?: (request: PrepareLanguageRequest, signal: AbortSignal) => Promise<AuthoringTurnBinding>;
  /** Provider adapter must persist the original command before sending and authenticate each call. */
  run: (context: LanguageContext, prompt: string, signal: AbortSignal) => Promise<LanguageResult>;
  lookup: (context: LanguageContext, signal: AbortSignal) => Promise<LanguageResult>;
  /** Authenticated original integrity check precedes return; binding comes from trusted program output. */
  read: (
    draftId: string,
    signal: AbortSignal,
  ) => Promise<{ binding: LanguageContext; draft: SavedDraft }>;
}

export const unavailableLanguagePort: LanguagePort = {
  run: async (): Promise<never> => {
    throw Error('CAPABILITY_UNAVAILABLE：语言创作服务尚未接通。');
  },
  lookup: async (): Promise<never> => {
    throw Error('CAPABILITY_UNAVAILABLE：原操作查询尚未接通。');
  },
  read: async (): Promise<never> => {
    throw Error('CAPABILITY_UNAVAILABLE：可信草稿关联尚未接通。');
  },
};

export interface LanguageSnapshot {
  phase:
    | 'idle'
    | 'synchronizing'
    | 'running'
    | 'reading'
    | 'saved'
    | 'text'
    | 'waiting'
    | 'failed'
    | 'unknown'
    | 'cancelled'
    | 'recovered';
  message: string;
  operations: LanguageOperation[];
  recovery: SavedDraft['ref'] | null;
}

export type LanguageCoordinator = ReturnType<typeof createAuthoringCoordinator>;
export type LanguageLease = ReturnType<LanguageCoordinator['beginLanguage']>;
export type LanguagePreparation = ReturnType<LanguageCoordinator['beginPreparation']>;

export interface AuthoringLanguageOptions {
  coordinator: LanguageCoordinator;
  port: LanguagePort;
  target: EventTarget;
  id?: () => string;
  identity: () => { actorId: string; workspaceId: string };
  /** Synchronous flush of input captured before the lock. No asynchronous/new edits are admitted. */
  flushPendingInput?: () => void;
  selection?: () => { pageId: string; componentId: string } | null;
}

export async function authoringDocumentHash(document: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalizeJson(document)),
  );
  return Array.from(new Uint8Array(digest), (value): string =>
    value.toString(16).padStart(2, '0'),
  ).join('');
}

export function sameDraftRef(a: DraftRef | null, b: DraftRef | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.pageId === b.pageId && a.revisionId === b.revisionId && a.resourceId === b.resourceId;
}

export function sameLanguageBinding(a: LanguageContext, b: LanguageContext): boolean {
  if (a.actorId !== b.actorId || a.workspaceId !== b.workspaceId || a.runId !== b.runId) {
    return false;
  }
  if (a.operationId !== b.operationId || a.retainDimensionValues !== b.retainDimensionValues) {
    return false;
  }
  return (
    canonicalizeJson(a.binding) === canonicalizeJson(b.binding) && sameDraftRef(a.base, b.base)
  );
}

export function formatLanguageError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function resolveSelectedComponentId(
  latest: PageRevision | null,
  selection?: { pageId: string; componentId: string } | null,
): string | null {
  if (!latest || selection?.pageId !== latest.pageId) {
    return null;
  }
  const exists = latest.document.sections.some((section): boolean =>
    section.components.some((component): boolean => component.id === selection.componentId),
  );
  return exists ? selection.componentId : null;
}

export function buildPrepareLanguageRequest(
  identity: { actorId: string; workspaceId: string },
  nextId: () => string,
  {
    mode,
    latest,
    access,
    selectedComponentId,
  }: Pick<PrepareLanguageRequest, 'mode' | 'latest' | 'access' | 'selectedComponentId'>,
): PrepareLanguageRequest {
  return {
    ...identity,
    requestId: nextId(),
    runId: nextId(),
    turnId: nextId(),
    mode,
    access,
    pageId: latest?.pageId ?? null,
    latest,
    documentJson: latest ? canonicalizeJson(latest.document) : null,
    selectedComponentId,
  };
}

function matchesPreparedRequest(
  binding: AuthoringTurnBinding,
  request: PrepareLanguageRequest,
  hash: string | null,
  selected: string | null,
): boolean {
  const keys = [
    'actorId',
    'workspaceId',
    'requestId',
    'runId',
    'turnId',
    'mode',
    'access',
  ] as const;
  const allMatched = keys.every((key): boolean => binding[key] === request[key]);
  return allMatched && binding.documentSha256 === hash && binding.selectedComponentId === selected;
}

function matchesPreparedSource(
  binding: AuthoringTurnBinding,
  latest: PageRevision | null,
): boolean {
  if (!latest) {
    return binding.baseRef === null && binding.documentSha256 === null;
  }
  return (
    hasRevisionIdentity(latest) &&
    binding.pageId === latest.pageId &&
    sameDraftRef(binding.baseRef, latest)
  );
}

export function assertPreparedContext(
  binding: AuthoringTurnBinding,
  request: PrepareLanguageRequest,
  latest: PageRevision | null,
  hash: string | null,
  selected: string | null,
): void {
  const bindingActive =
    validateAuthoringTurn(binding) &&
    binding.status === 'active' &&
    binding.capabilityVersion === '1.0';
  if (!bindingActive) {
    throw Error('RESPONSE_MISMATCH：本轮上下文绑定不匹配。');
  }
  if (
    !matchesPreparedRequest(binding, request, hash, selected) ||
    !matchesPreparedSource(binding, latest)
  ) {
    throw Error('RESPONSE_MISMATCH：本轮上下文绑定不匹配。');
  }
}

function hasValidDeliveryRef(draft: SavedDraft, context: LanguageContext): boolean {
  if (!draft.ref || draft.ref.pageId !== context.binding.pageId) {
    return false;
  }
  const ids = [draft.ref.pageId, draft.ref.revisionId, draft.ref.resourceId];
  if (!ids.every((value): string | null => draftIdOf({ draftId: value }))) {
    return false;
  }
  if (!context.base) {
    return true;
  }
  return (
    draft.ref.pageId === context.base.pageId &&
    draft.ref.resourceId === context.base.resourceId &&
    draft.ref.revisionId !== context.base.revisionId
  );
}

export function validateLanguageDelivery(
  context: LanguageContext,
  draftId: string,
  result: { binding: LanguageContext; draft: SavedDraft },
): SavedDraft {
  const identityMismatch =
    !sameLanguageBinding(result.binding, context) ||
    result.draft.draftId !== draftId ||
    !hasValidDeliveryRef(result.draft, context);
  if (identityMismatch) {
    throw Error('RESPONSE_MISMATCH：通知不属于当前可信操作，保留当前页面。');
  }
  if (
    validate(result.draft.document).length > 0 ||
    result.draft.document.id !== result.draft.ref.pageId
  ) {
    throw Error('RESPONSE_MISMATCH：通知不属于当前可信操作，保留当前页面。');
  }
  return result.draft;
}

export function syncWaitFailure(state: AuthoringSnapshot): string | null {
  const failedPhase = ['unavailable', 'rejected', 'unknown', 'identity-changed'].includes(
    state.sync?.phase ?? '',
  );
  const failedSave = state.save?.status === 'rejected' || state.save?.status === 'unknown';
  if (state.sync?.protection === 'failed' || failedPhase || failedSave) {
    const message = state.sync?.message ?? '';
    return message.length > 0 ? message : '同步失败，保留当前工作。';
  }
  return null;
}

export function isSyncWaitSettled(state: AuthoringSnapshot): boolean {
  if (state.loading || state.dirty || state.save?.status === 'pending') {
    return false;
  }
  return !state.sync || (state.sync.protection === 'protected' && state.sync.pending === 0);
}
