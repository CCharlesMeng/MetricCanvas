import type { PageDocument } from '@metriccanvas/page';
import type { PageRevision } from '../../page-assets/contract';
import type { CanvasAuthoringDraft } from '../editing/document-edit';
import type { DraftRef, OperationContext } from './authoring-coordinator';
import type { StorageScope } from './authoring-storage';

export interface DurableSaveCommand {
  context: OperationContext;
  base: DraftRef | null;
  pageId: string;
  document: PageDocument;
  description: string;
  retainDimensionValues: boolean;
  intent?: 'saveDraft' | 'publish';
}

export interface StrongSaved {
  status: 'saved';
  operationId: string;
  ref: DraftRef;
  base: DraftRef | null;
  contentHash: string;
  canonicalization: string;
  revisionNumber: number;
  revision?: PageRevision;
}

export type StrongSaveOutcome =
  | StrongSaved
  | { status: 'pending' | 'unknown'; operationId: string; message?: string }
  | { status: 'rejected'; operationId: string; code: string; message: string; retryable: boolean };

export type OperationLookup =
  StrongSaveOutcome | { status: 'not-applied'; operationId: string; retrySafe: boolean };

/** All methods are proposed service ports. No speculative production URL is installed. */
export interface StableSavePort {
  stableSave: boolean;
  delivery?: 'single';
  save: (command: DurableSaveCommand) => Promise<StrongSaveOutcome>;
  lookup: (context: OperationContext) => Promise<OperationLookup>;
  verifySaved: (command: DurableSaveCommand, saved: StrongSaved) => Promise<boolean>;
}

export const unavailableStableSave: StableSavePort = {
  stableSave: false,
  async save(command): Promise<StrongSaveOutcome> {
    return {
      status: 'rejected',
      operationId: command.context.operationId,
      code: 'CAPABILITY_UNAVAILABLE',
      message: '服务尚未确认稳定幂等保存，工作仅在浏览器保护。',
      retryable: false,
    };
  },
  async lookup(context): Promise<OperationLookup> {
    return { status: 'unknown', operationId: context.operationId };
  },
  async verifySaved(): Promise<false> {
    return false;
  },
};

export interface QueuedOperation {
  operationId: string;
  document: PageDocument;
  description: string;
  retainDimensionValues: boolean;
  intent?: 'saveDraft' | 'publish';
  command?: DurableSaveCommand;
  outcome?: StrongSaveOutcome;
}

export interface DurableAuthoringState {
  format: 1 | 2 | 3;
  localDirty?: boolean;
  scope: StorageScope;
  base: DraftRef | null;
  draft: CanvasAuthoringDraft;
  queue: QueuedOperation[];
  undoDraft?: CanvasAuthoringDraft;
  confirmed?: PageRevision;
}

export interface SyncSnapshot {
  canUndo?: boolean;
  canRedo?: boolean;
  dirty?: boolean;
  pending: number;
  protection: 'pending' | 'protected' | 'failed';
  phase:
    | 'idle'
    | 'saving'
    | 'unavailable'
    | 'unknown'
    | 'rejected'
    | 'storage-failed'
    | 'identity-changed';
  code?: string;
  message: string;
  base: DraftRef | null;
  lastSaved: StrongSaved | null;
}

export function canonicalSyncValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalSyncValue).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .sort(([a], [b]): 1 | 0 | -1 => {
        if (a < b) {
          return -1;
        }
        if (a > b) {
          return 1;
        }
        return 0;
      })
      .map(([key, child]): string => `${JSON.stringify(key)}:${canonicalSyncValue(child)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sameSyncValue(a: unknown, b: unknown): boolean {
  return canonicalSyncValue(a) === canonicalSyncValue(b);
}

export function syncErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface NormalizeDurableStateOptions {
  manualSave?: boolean;
  delivery?: NonNullable<StableSavePort['delivery']>;
  restoredVersion?: number;
}

function reconcileRestoredQueue(
  state: DurableAuthoringState,
  options: NormalizeDurableStateOptions,
): void {
  if (!options.restoredVersion || state.queue.length === 0) {
    return;
  }
  const singleManual = options.delivery === 'single' && options.manualSave === true;
  if (singleManual) {
    // Single-delivery manual saves restore the draft as unsaved local work instead of locking.
    state.queue = [];
    state.localDirty = true;
    return;
  }
  // A durable command may have crossed the network even when no outcome was stored.
  if (state.queue[0]?.command && !state.queue[0].outcome) {
    state.queue[0].outcome = {
      status: 'unknown',
      operationId: state.queue[0].operationId,
      message: '恢复的原操作等待核实。',
    };
  }
}

export function normalizeInitialDurableState(
  initial: DurableAuthoringState,
  options: NormalizeDurableStateOptions = {},
): DurableAuthoringState {
  const { manualSave, delivery } = options;
  const state = structuredClone(initial);
  const blockedLegacyManual = !!manualSave && state.format !== 3 && state.queue.length > 0;
  const blockedLegacySingle = delivery === 'single' && state.format === 1 && state.queue.length > 0;
  if (blockedLegacyManual || blockedLegacySingle) {
    throw Error('旧版未决工作已保留，不能自动重放，请先人工核实。');
  }
  if (manualSave) {
    state.format = 3;
    state.localDirty ??= false;
  }
  if (!manualSave && delivery === 'single') {
    state.format = 2;
  }
  reconcileRestoredQueue(state, options);
  return state;
}

export function createInitialSyncStatus(
  state: DurableAuthoringState,
  durable: boolean,
): SyncSnapshot {
  const restoredOutcome = state.queue[0]?.outcome;
  return {
    pending: state.queue.length,
    protection: durable ? 'protected' : 'pending',
    phase: restoredOutcome?.status === 'rejected' ? 'rejected' : 'idle',
    ...(restoredOutcome?.status === 'rejected' ? { code: restoredOutcome.code } : {}),
    message:
      restoredOutcome && restoredOutcome.status !== 'saved' ? (restoredOutcome.message ?? '') : '',
    base: state.base,
    lastSaved: null,
  };
}

export function buildSaveCommand(
  state: DurableAuthoringState,
  operation: QueuedOperation,
): DurableSaveCommand {
  return {
    context: {
      operationId: operation.operationId,
      actorId: state.scope.actorId,
      workspaceId: state.scope.workspaceId,
      origin: { kind: 'manual' },
    },
    base: structuredClone(state.base),
    pageId: state.scope.pageId,
    document: operation.document,
    description: operation.description,
    retainDimensionValues: operation.retainDimensionValues,
    ...(operation.intent ? { intent: operation.intent } : {}),
  };
}

const VALID_OUTCOME_STATUSES = new Set(['saved', 'pending', 'unknown', 'rejected']);

export function isValidOutcomeEnvelope(
  command: DurableSaveCommand,
  outcome: StrongSaveOutcome,
): boolean {
  return (
    !!outcome &&
    typeof outcome === 'object' &&
    VALID_OUTCOME_STATUSES.has(outcome.status) &&
    outcome.operationId === command.context.operationId
  );
}

function hasNonEmptyStrings(values: readonly unknown[]): boolean {
  return values.every((value): boolean => typeof value === 'string' && value.length > 0);
}

export function savedReceiptMatches(
  command: DurableSaveCommand,
  outcome: StrongSaved,
  delivery: StableSavePort['delivery'],
): boolean {
  if (!outcome.ref || typeof outcome.ref !== 'object') {
    return false;
  }
  if (!sameSyncValue(outcome.base, command.base) || outcome.ref.pageId !== command.pageId) {
    return false;
  }
  const minRevision = delivery === 'single' ? 0 : 1;
  if (!Number.isInteger(outcome.revisionNumber) || outcome.revisionNumber < minRevision) {
    return false;
  }
  const requiredFields =
    delivery === 'single'
      ? [outcome.ref.revisionId, outcome.ref.resourceId]
      : [
          outcome.ref.revisionId,
          outcome.ref.resourceId,
          outcome.contentHash,
          outcome.canonicalization,
        ];
  if (!hasNonEmptyStrings(requiredFields)) {
    return false;
  }
  if (!command.base) {
    return true;
  }
  if (outcome.ref.resourceId !== command.base.resourceId) {
    return false;
  }
  return delivery === 'single' || outcome.ref.revisionId !== command.base.revisionId;
}

/** Persist only the declared receipt fields, never arbitrary transport metadata. */
export function projectDeclaredReceipt(
  command: DurableSaveCommand,
  outcome: StrongSaveOutcome,
): StrongSaveOutcome {
  if (outcome.status === 'saved') {
    return {
      status: 'saved',
      operationId: outcome.operationId,
      ref: {
        pageId: outcome.ref.pageId,
        revisionId: outcome.ref.revisionId,
        resourceId: outcome.ref.resourceId,
      },
      base: command.base,
      contentHash: outcome.contentHash,
      canonicalization: outcome.canonicalization,
      revisionNumber: outcome.revisionNumber,
      ...(outcome.revision ? { revision: outcome.revision } : {}),
    };
  }
  if (outcome.status === 'rejected') {
    return {
      status: 'rejected',
      operationId: outcome.operationId,
      code: outcome.code,
      message: outcome.message,
      retryable: outcome.retryable === true,
    };
  }
  return {
    status: outcome.status,
    operationId: outcome.operationId,
    message: outcome.message,
  };
}

export function matchesOperationLookup(result: OperationLookup, operationId: string): boolean {
  return !!result && typeof result === 'object' && result.operationId === operationId;
}
