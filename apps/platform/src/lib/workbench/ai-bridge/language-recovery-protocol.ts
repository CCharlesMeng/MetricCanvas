import { canonicalizeJson, validate } from '@metriccanvas/page';
import type { SavedDraft } from '../../dialogue/port';
import type {
  AuthoringSnapshot,
  createAuthoringCoordinator,
  DraftRef,
} from '../session/authoring-coordinator';

export interface RecoveryIdentity {
  actorId: string;
  workspaceId: string;
}

export interface RecoverySummary extends RecoveryIdentity {
  formatVersion: '1.0';
  recoveryRef: string;
  pageId: string;
  operationId: string;
  status:
    | 'unknown'
    | 'pending'
    | 'not-applied'
    | 'rejected'
    | 'unchanged'
    | 'saved-unverified'
    | 'saved';
  cancelRequested: boolean;
  ref: DraftRef | null;
  previewState: 'not-requested' | 'failed' | 'ready';
}

export interface TrustedLanguageRecoveryPort {
  loadPending: (
    scope: RecoveryIdentity & { pageId: string | null },
    signal: AbortSignal,
  ) => Promise<RecoverySummary | null>;
  recover: (recoveryRef: string, attemptId: string, signal: AbortSignal) => Promise<RecoverySummary>;
  cancel: (recoveryRef: string, signal: AbortSignal) => Promise<RecoverySummary>;
  retryOriginal: (
    recoveryRef: string,
    attemptId: string,
    signal: AbortSignal,
  ) => Promise<RecoverySummary>;
  readVerified: (recoveryRef: string, ref: DraftRef, signal: AbortSignal) => Promise<SavedDraft>;
}

export interface LanguageRecoverySnapshot {
  phase: 'idle' | 'checking' | 'pending' | 'busy' | 'error' | 'ready' | 'opened';
  message: string;
  summary: RecoverySummary | null;
  locked: boolean;
  busy: boolean;
}

export type RecoveryCoordinator = ReturnType<typeof createAuthoringCoordinator>;

export interface AuthoringLanguageRecoveryOptions {
  coordinator: RecoveryCoordinator;
  port: TrustedLanguageRecoveryPort;
  id?: () => string;
  identity: () => RecoveryIdentity;
  resume: (pageId: string | null) => Promise<void>;
  protectSaved?: () => void;
  currentPageId?: () => string | null;
}

export function sameCanonicalJson(a: unknown, b: unknown): boolean {
  return canonicalizeJson(a) === canonicalizeJson(b);
}

export function isRecoveryText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
}

export function isTerminalRecovery(value: RecoverySummary): boolean {
  return ['not-applied', 'rejected', 'unchanged'].includes(value.status);
}

export function formatRecoveryError(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error ?? '');
  if (detail.startsWith('RESPONSE_MISMATCH') || /(?:页面|修订)身份不匹配/.test(detail)) {
    return 'RESPONSE_MISMATCH：恢复结果与当前页面标识不一致，已保持当前页面锁定。请刷新页面或返回页面管理重新核对。';
  }
  if (/存在冲突|队列与已保存修订不同/.test(detail)) {
    return '本地未保存内容与待恢复版本存在冲突，已保留本地内容与恢复锁。请先核对或取消未完成操作。';
  }
  if (/尚未完成同步|当前轮次|未保存修改/.test(detail)) {
    return '本地工作尚未完成同步，已保留内容与恢复锁。请先完成当前同步后再重试恢复。';
  }
  if (
    /(?:登录|账号|用户|会话|当前|^)身份(?:已变化|失效|不可用)|IDENTITY_CHANGED|UNAUTHENTICATED/.test(
      detail,
    )
  ) {
    return '检测到当前登录账号或工作空间已变化，请刷新页面重新打开后再处理恢复操作。';
  }
  return '恢复请求未能完成，当前页面保持锁定以防数据覆盖。请点击「再次检查恢复」或「查询原操作」重试。';
}

function matchesRecoveryIdentity(
  value: RecoverySummary,
  expected: (RecoveryIdentity & { pageId: string | null }) | null,
): boolean {
  if (!value || !expected || value.formatVersion !== '1.0') {
    return false;
  }
  const fields = [
    value.actorId,
    value.workspaceId,
    value.pageId,
    value.operationId,
    value.recoveryRef,
  ];
  if (!fields.every(isRecoveryText)) {
    return false;
  }
  return (
    value.actorId === expected.actorId &&
    value.workspaceId === expected.workspaceId &&
    (expected.pageId === null || value.pageId === expected.pageId)
  );
}

function isValidRecoveryState(value: RecoverySummary): boolean {
  const validStatus = [
    'unknown',
    'pending',
    'not-applied',
    'rejected',
    'unchanged',
    'saved-unverified',
    'saved',
  ].includes(value.status);
  const validPreview = ['not-requested', 'failed', 'ready'].includes(value.previewState);
  return validStatus && typeof value.cancelRequested === 'boolean' && validPreview;
}

function isValidRecoveryRef(value: RecoverySummary): boolean {
  const ref = value.ref;
  if (ref !== null) {
    const hasExpectedKeys = Object.keys(ref).sort().join() === 'pageId,resourceId,revisionId';
    if (!hasExpectedKeys || !Object.values(ref).every(isRecoveryText) || ref.pageId !== value.pageId) {
      return false;
    }
  }
  return !(['saved', 'saved-unverified'].includes(value.status) && ref === null);
}

function hasRecoveryStatusRegressed(previous: RecoverySummary, next: RecoverySummary): boolean {
  if (previous.cancelRequested && !next.cancelRequested) {
    return true;
  }
  if (previous.status === 'saved' && next.status !== 'saved') {
    return true;
  }
  return (
    previous.status === 'saved-unverified' && !['saved-unverified', 'saved'].includes(next.status)
  );
}

function assertRecoveryProgress(previous: RecoverySummary | null, next: RecoverySummary): void {
  if (!previous) {
    return;
  }
  const identityChanged =
    previous.recoveryRef !== next.recoveryRef ||
    previous.operationId !== next.operationId ||
    (previous.ref !== null && !sameCanonicalJson(previous.ref, next.ref));
  if (identityChanged || hasRecoveryStatusRegressed(previous, next)) {
    throw Error('RESPONSE_MISMATCH：恢复操作或精确修订已变化，保持锁定。');
  }
}

export function validateRecoverySummary(
  value: RecoverySummary,
  expected: (RecoveryIdentity & { pageId: string | null }) | null,
  previous: RecoverySummary | null,
): asserts expected is RecoveryIdentity & { pageId: string | null } {
  if (
    !matchesRecoveryIdentity(value, expected) ||
    !isValidRecoveryState(value) ||
    !isValidRecoveryRef(value)
  ) {
    throw Error('RESPONSE_MISMATCH：恢复结果范围或格式不匹配，保持当前页面锁定。');
  }
  assertRecoveryProgress(previous, value);
}

export function recoverySummaryMessage(summary: RecoverySummary): string {
  if (summary.status === 'saved') {
    return '已核实保存结果，可打开已保存修订。';
  }
  if (summary.status === 'saved-unverified') {
    return '服务已保存，精确读取尚未核实；请继续查询恢复。';
  }
  if (summary.cancelRequested) {
    return '已记录取消；原操作结果仍需核实。';
  }
  return '检测到未决语言操作，请先查询恢复。';
}

export function assertVerifiedSavedDraft(draft: SavedDraft, summary: RecoverySummary): void {
  if (!isRecoveryText(draft.draftId) || !sameCanonicalJson(draft.ref, summary.ref)) {
    throw Error('RESPONSE_MISMATCH：已保存修订读取不匹配。');
  }
  if (validate(draft.document).length > 0 || draft.document.id !== summary.pageId) {
    throw Error('RESPONSE_MISMATCH：已保存修订读取不匹配。');
  }
}

export function protectionFailureMessage(value: AuthoringSnapshot): string | null {
  if (
    value.sync?.protection === 'protected' &&
    value.sync.pending > 0 &&
    value.sync.phase === 'idle'
  ) {
    return '本地队列仍待同步，已保留原内容与恢复锁。';
  }
  const failedPhase = ['unknown', 'rejected', 'unavailable', 'identity-changed'].includes(
    value.sync?.phase ?? '',
  );
  if (value.sync?.protection === 'failed' || failedPhase) {
    return '本地工作尚未完成同步，已保留原队列，请先处理同步冲突。';
  }
  return null;
}

export function isProtectionSettled(value: AuthoringSnapshot): boolean {
  return (
    !value.loading &&
    (!value.sync || (value.sync.protection === 'protected' && value.sync.pending === 0))
  );
}
