import type { AuthoringSnapshot } from './session/authoring-coordinator';
import type { StableSavePort } from './session/authoring-sync';

export type NoticeActionKind =
  | 'save'
  | 'retry-sync'
  | 'reload-latest'
  | 'refresh-window'
  | 'dismiss-edit'
  | 'dismiss-save';

export interface NoticeAction {
  label: string;
  kind: NoticeActionKind;
  primary?: boolean;
}

export interface WorkbenchNotice {
  id: string;
  type: 'error' | 'warning' | 'info' | 'success';
  role: 'alert' | 'status';
  testId?: string;
  message: string;
  action?: NoticeAction;
  secondaryAction?: NoticeAction;
}

export interface WorkbenchNoticeInput {
  authoring: AuthoringSnapshot;
  saveNotice: string;
  saveError: string;
  editError: string;
  stableSaveDelivery?: StableSavePort['delivery'];
}

const INTERNAL_PREFIX_PATTERN =
  /^(?:(?:Error|PageAssetsError|DqeGatewayError)\s*:\s*)+|^(?:RESPONSE_MISMATCH|CAPABILITY_UNAVAILABLE|PAGE_ASSETS_RESPONSE_ERROR|DQE_CONFIG_ERROR|DQE_AUTH_REQUIRED|UNAUTHENTICATED|IDENTITY_CHANGED|REVISION_CONFLICT)\s*[:：]\s*/;

export function stripErrorPrefix(raw: string): string {
  let current = raw.trim();
  while (INTERNAL_PREFIX_PATTERN.test(current)) {
    current = current.replace(INTERNAL_PREFIX_PATTERN, '').trim();
  }
  return current;
}

function isAuthOrIdentityIssue(raw: string): boolean {
  return /UNAUTHENTICATED|DQE_AUTH_REQUIRED|IDENTITY_CHANGED|身份失效|身份已变化|身份不可用|需要登录|401/.test(raw);
}

function isConflictIssue(raw: string): boolean {
  return /REVISION_CONFLICT|页面已发生变化|已被他人更新|版本冲突/.test(raw);
}

function isUnsavedBlocker(raw: string): boolean {
  return /未保存修改|尚未完成同步|等待当前工作保护|尚未明确保存/.test(raw);
}

function isCorruptedLocalRecord(raw: string): boolean {
  return /校验失败|旧版未决/.test(raw);
}

export function humanizeWorkbenchMessage(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (isConflictIssue(trimmed)) {
    return '页面已被他人更新，无法直接覆盖。请先加载最新版本后再继续编辑。';
  }
  if (isAuthOrIdentityIssue(trimmed)) {
    return '登录状态已失效或账号已变更，当前修改尚未保存到服务器。请刷新页面重新登录。';
  }
  if (/RESPONSE_MISMATCH|PAGE_ASSETS_RESPONSE_ERROR|回执不匹配|页面资产返回/.test(trimmed)) {
    return '页面数据同步异常，当前修改仍保留在页面中。请重新加载核对后再试。';
  }
  if (/CAPABILITY_UNAVAILABLE/.test(trimmed)) {
    return '当前环境暂未开放该功能，如需使用请联系管理员配置。';
  }
  if (isUnsavedBlocker(trimmed)) {
    return '当前有未保存的修改，请先保存草稿后再继续操作。';
  }
  const cleaned = stripErrorPrefix(trimmed);
  return cleaned || fallback;
}

function actionForError(raw: string, fallback?: NoticeAction): NoticeAction | undefined {
  if (isConflictIssue(raw)) return { label: '加载最新版本', kind: 'reload-latest', primary: true };
  if (isAuthOrIdentityIssue(raw)) return { label: '刷新页面', kind: 'refresh-window', primary: true };
  if (isUnsavedBlocker(raw)) return { label: '立即保存', kind: 'save', primary: true };
  if (/RESPONSE_MISMATCH|PAGE_ASSETS_RESPONSE_ERROR|读取失败|加载/.test(raw)) {
    return { label: '重新加载', kind: 'reload-latest', primary: true };
  }
  return fallback;
}

function buildSyncFailureNotice(
  sync: NonNullable<AuthoringSnapshot['sync']>,
  stableSaveDelivery?: StableSavePort['delivery'],
): WorkbenchNotice | null {
  if (sync.protection === 'failed') {
    if (!isCorruptedLocalRecord(sync.message)) return null;
    return {
      id: 'sync-corrupted',
      type: 'warning',
      role: 'alert',
      message: '检测到本地缓存草稿校验失败，已保留原记录未覆盖。请加载服务器最新版本继续编辑。',
      action: { label: '加载最新版本', kind: 'reload-latest', primary: true },
      secondaryAction: { label: '刷新页面', kind: 'refresh-window' },
    };
  }
  if (sync.phase === 'identity-changed') {
    return {
      id: 'sync-identity-changed',
      type: 'error',
      role: 'alert',
      message: '当前登录账号或工作空间已变更，为避免覆盖数据已暂停保存。请刷新页面重新打开。',
      action: { label: '刷新页面', kind: 'refresh-window', primary: true },
    };
  }
  if (sync.phase === 'unknown') {
    const canLookup = stableSaveDelivery !== 'single';
    return {
      id: 'sync-unknown',
      type: 'warning',
      role: 'status',
      testId: 'authoring-save-state',
      message: canLookup
        ? '保存结果未确认，请先检查是否已保存成功，避免重复提交。'
        : '保存结果未确认，当前修改仍保留在页面中，请刷新核对后再继续。',
      action: canLookup
        ? { label: '检查保存状态', kind: 'retry-sync', primary: true }
        : { label: '刷新核对', kind: 'refresh-window', primary: true },
    };
  }
  if (sync.phase === 'rejected') {
    return {
      id: 'sync-rejected',
      type: 'error',
      role: 'alert',
      message: humanizeWorkbenchMessage(sync.message, '保存未成功，当前修改仍保留在页面中，请重试。'),
      action: actionForError(sync.message, { label: '重试保存', kind: 'save', primary: true }),
    };
  }
  return null;
}

function buildSyncNotice(
  authoring: AuthoringSnapshot,
  stableSaveDelivery?: StableSavePort['delivery'],
): WorkbenchNotice | null {
  const sync = authoring.sync;
  if (!sync) return null;
  const failure = buildSyncFailureNotice(sync, stableSaveDelivery);
  if (failure) return failure;
  if (sync.pending > 0 && sync.phase !== 'saving') {
    const unavailable = sync.phase === 'unavailable';
    return {
      id: 'sync-pending',
      type: unavailable ? 'warning' : 'info',
      role: 'status',
      message: unavailable
        ? '保存服务暂不可用，当前修改仍保留在页面中，请稍后重试。'
        : '网络暂不可用，当前修改已暂存，恢复联网后可点击重试。',
      action: { label: '重试保存', kind: 'retry-sync', primary: true },
    };
  }
  if (!authoring.dirty && sync.lastSaved) {
    const published = sync.lastSaved.revision?.isDraft === false;
    return {
      id: published ? 'sync-published' : 'sync-saved',
      type: 'success',
      role: 'status',
      testId: 'authoring-save-state',
      message: published ? '当前页面已发布。' : '草稿已保存。',
    };
  }
  return null;
}

function buildDirectSaveNotice(
  authoring: AuthoringSnapshot,
  saveNotice: string,
  hasSyncNotice: boolean,
): WorkbenchNotice | null {
  const save = authoring.save;
  if (save?.status === 'unknown' && !hasSyncNotice) {
    return {
      id: 'direct-save-unknown',
      type: 'warning',
      role: 'status',
      testId: 'authoring-save-state',
      message: '保存结果未确认，当前修改仍保留在页面中，请刷新核对后再继续。',
      action: { label: '刷新核对', kind: 'refresh-window', primary: true },
    };
  }
  if (save?.status === 'rejected') {
    const raw = `${save.code}：${save.message}`;
    return {
      id: 'direct-save-rejected',
      type: 'error',
      role: 'alert',
      message: humanizeWorkbenchMessage(raw, '保存未成功，当前修改仍保留在页面中，请重试。'),
      action: actionForError(raw, { label: '重试保存', kind: 'save', primary: true }),
    };
  }
  if (saveNotice && !hasSyncNotice) {
    return {
      id: 'direct-save-success',
      type: 'success',
      role: 'status',
      testId: 'authoring-save-state',
      message: saveNotice,
    };
  }
  return null;
}

export function buildWorkbenchNotices(input: WorkbenchNoticeInput): WorkbenchNotice[] {
  const notices: WorkbenchNotice[] = [];
  const syncNotice = buildSyncNotice(input.authoring, input.stableSaveDelivery);
  if (syncNotice) notices.push(syncNotice);
  const directSaveNotice = buildDirectSaveNotice(input.authoring, input.saveNotice, syncNotice !== null);
  if (directSaveNotice) notices.push(directSaveNotice);
  const rawOperationError = input.saveError || input.authoring.error;
  if (rawOperationError) {
    const primaryAction = actionForError(rawOperationError);
    notices.push({
      id: 'operation-error',
      type: 'error',
      role: 'alert',
      message: humanizeWorkbenchMessage(rawOperationError, '操作未成功，请稍后重试。'),
      action: primaryAction ?? (input.saveError ? { label: '知道了', kind: 'dismiss-save' } : undefined),
      secondaryAction:
        primaryAction && input.saveError ? { label: '知道了', kind: 'dismiss-save' } : undefined,
    });
  }
  if (input.editError) {
    const primaryAction = actionForError(input.editError);
    notices.push({
      id: 'edit-error',
      type: 'error',
      role: 'alert',
      message: humanizeWorkbenchMessage(input.editError, '当前操作未能完成，请调整后重试。'),
      action: primaryAction ?? { label: '知道了', kind: 'dismiss-edit' },
      secondaryAction: primaryAction ? { label: '知道了', kind: 'dismiss-edit' } : undefined,
    });
  }
  return notices;
}
