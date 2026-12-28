import {
  type ClassifiedPlatformError,
  classifyPlatformError,
  meaningfulErrorDetail,
  type PlatformErrorKind,
  serverStatusLabel,
  stripInternalErrorPrefix,
} from '../page-assets/error-guidance';
import type { AuthoringSnapshot } from './session/authoring-coordinator';
import type { StableSavePort } from './session/authoring-sync';

const OPERATION_STATUS_LABELS = new Map([
  ['applied', '已应用'],
  ['saved', '已保存'],
  ['waiting', '等待中'],
  ['failed', '失败'],
  ['unknown', '状态未确认'],
  ['text', '文本回复'],
  ['cancelled', '已取消'],
]);

export function formatOperationStatus(status: string): string {
  return OPERATION_STATUS_LABELS.get(status) ?? status;
}

export type NoticeActionKind =
  | 'save'
  | 'retry-sync'
  | 'reload-latest'
  | 'refresh-window'
  | 'go-manage'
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
  stableSaveDelivery?: NonNullable<StableSavePort['delivery']>;
  suppressSavedNotice?: boolean;
}

export type WorkbenchErrorScene = 'load' | 'save' | 'edit';

export interface WorkbenchMessageOptions {
  scene?: WorkbenchErrorScene;
  hasUnsavedWork?: boolean;
}

interface MessageFormatContext {
  scene: WorkbenchErrorScene;
  hasUnsavedWork: boolean;
  fallback: string;
}

export function stripErrorPrefix(raw: string): string {
  return stripInternalErrorPrefix(raw);
}

function isCorruptedLocalRecord(raw: string): boolean {
  return /校验失败|旧版未决/.test(raw);
}

function hasLocalPendingWork(authoring: AuthoringSnapshot): boolean {
  return authoring.dirty || (authoring.sync?.pending ?? 0) > 0;
}

function detailSuffix(info: ClassifiedPlatformError): string {
  const detail = meaningfulErrorDetail(info);
  return detail ? `（${detail}）` : '';
}

const WORKBENCH_MESSAGE_FORMATTERS: Record<
  PlatformErrorKind,
  (info: ClassifiedPlatformError, ctx: MessageFormatContext) => string
> = {
  'server-5xx': (info, ctx): string => {
    const label = serverStatusLabel(info);
    if (ctx.scene === 'load' && !ctx.hasUnsavedWork) {
      return `页面服务暂时异常（${label}），未能加载页面内容。请点击「重新加载」稍后重试；若持续报错请联系系统管理员检查页面资产服务。`;
    }
    if (ctx.scene === 'load') {
      return `页面服务暂时异常（${label}），未能刷新服务器最新内容，当前本地修改仍保留在页面中。请稍后重试；若持续报错请联系系统管理员。`;
    }
    return `页面服务暂时异常（${label}），当前修改尚未保存到服务器，仍保留在页面中。请稍后点击「重试保存」；若持续报错请联系系统管理员。`;
  },
  'config-missing': (): string =>
    '集成门户未注入页面资产服务地址（需提供 pageMetadataBaseUrl），无法连接页面与数据服务。请点击「刷新页面」重试，或联系集成开发检查门户 readConfig 配置。',
  'network-timeout': (_info, ctx): string => {
    if (ctx.scene === 'load' && !ctx.hasUnsavedWork) {
      return '网络连接异常或请求超时，未能读取页面数据。请检查网络连接后点击「重新加载」重试。';
    }
    return '网络连接异常或请求超时，当前修改尚未保存到服务器，仍保留在页面中。请恢复网络连接后点击「重试保存」。';
  },
  forbidden: (info, ctx): string => {
    const suffix = detailSuffix(info);
    if (ctx.scene === 'load') {
      return `当前账号没有该页面的访问权限（403）${suffix}。请联系系统管理员开通页面访问权限，或点击「返回页面管理」打开其他页面。`;
    }
    return `当前账号没有保存或修改该页面的权限（403）${suffix}，当前修改仍保留在页面中。请联系系统管理员开通编辑权限后再保存。`;
  },
  'ambiguous-resource': (): string =>
    '同一页面 ID 关联了多条记录，无法直接确定打开哪一条。请点击「返回页面管理」从列表中选择具体记录打开。',
  conflict: (): string =>
    '该页面已被他人更新（或在其他窗口有新保存），直接覆盖会导致最新内容丢失。请先点击「加载最新版本」同步后，再重新应用你的修改。',
  'revision-not-found': (): string =>
    '所请求的页面版本已过期或不存在。请点击「加载最新版本」获取服务器当前最新内容。',
  'page-not-found': (_info, ctx): string =>
    ctx.scene === 'load'
      ? '未找到该页面记录（页面不存在、已被删除或链接中的页面 ID 有误）。请点击「返回页面管理」重新选择或新建页面。'
      : '服务器端已找不到该页面记录（可能已被删除），当前修改仍保留在页面中。请点击「返回页面管理」核实或新建页面重新保存。',
  'invalid-input': (info): string =>
    `页面配置未通过校验${detailSuffix(info)}，未能完成当前操作。请按提示检查并修正组件或数据源配置后再试。`,
  'capability-unavailable': (info): string => {
    const detail = meaningfulErrorDetail(info);
    return detail
      ? `当前环境暂未开放该功能（${detail}），目前无需重试；如需启用请联系系统管理员配置对应服务。`
      : '当前环境暂未开放该功能，如需启用请联系系统管理员配置对应服务。';
  },
  'response-mismatch': (info, ctx): string => {
    const suffix = detailSuffix(info);
    if (ctx.scene === 'load' && !ctx.hasUnsavedWork) {
      return `页面服务返回的数据格式或标识不符合预期${suffix}，无法正常打开页面。请点击「重新加载」重试；若持续报错请联系系统管理员核对页面资产接口返回结构。`;
    }
    return `页面数据同步校验异常${suffix}，当前修改仍保留在页面中。请点击「重新加载」核对服务器最新内容后再试。`;
  },
  'unsaved-blocker': (): string =>
    '当前页面有未保存的修改，为避免改动丢失已暂停切换或覆盖。请先点击「立即保存」保存草稿后再继续操作。',
  'identity-changed': (_info, ctx): string =>
    ctx.hasUnsavedWork || ctx.scene === 'save'
      ? '检测到当前登录账号或工作空间已变更，为防止串号覆盖数据已暂停保存，原修改保留在原账号本地缓存中。请点击「刷新页面」同步当前账号，或切回原账号继续保存。'
      : '检测到当前登录账号或工作空间已变更。请点击「刷新页面」使用当前账号重新打开页面。',
  'auth-expired': (info, ctx): string => {
    const statusTag = info.status === 401 || info.code === 'DQE_AUTH_REQUIRED' ? '（401）' : '';
    return ctx.hasUnsavedWork || ctx.scene === 'save'
      ? `登录状态已失效${statusTag}，当前修改尚未保存到服务器，仍保留在页面中。请在宿主系统完成重新登录后，点击「刷新页面」继续操作。`
      : `当前登录状态已失效或未通过鉴权${statusTag}，无法读取页面数据。请在宿主系统重新登录（或检查门户鉴权凭据）后，点击「刷新页面」重试。`;
  },
  other: (info, ctx): string => {
    const detail = meaningfulErrorDetail(info);
    if (ctx.scene === 'load' && !ctx.hasUnsavedWork) {
      return detail
        ? `页面加载未成功（${detail}）。请点击「重新加载」重试；若持续报错请联系系统管理员排查。`
        : ctx.fallback;
    }
    return detail || ctx.fallback;
  },
};

export function humanizeWorkbenchMessage(
  raw: string,
  fallback: string,
  options: WorkbenchMessageOptions = {},
): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return fallback;
  }
  const info = classifyPlatformError(trimmed);
  const scene = options.scene ?? 'save';
  const hasUnsavedWork = options.hasUnsavedWork ?? scene === 'save';
  return WORKBENCH_MESSAGE_FORMATTERS[info.kind](info, { scene, hasUnsavedWork, fallback });
}

const ACTION_BY_KIND: Partial<
  Record<PlatformErrorKind, (scene: WorkbenchErrorScene) => NoticeAction | undefined>
> = {
  'server-5xx': (scene): NoticeAction =>
    scene === 'load'
      ? { label: '重新加载', kind: 'reload-latest', primary: true }
      : { label: '重试保存', kind: 'save', primary: true },
  'config-missing': (): NoticeAction => ({
    label: '刷新页面',
    kind: 'refresh-window',
    primary: true,
  }),
  'network-timeout': (scene): NoticeAction =>
    scene === 'load'
      ? { label: '重新加载', kind: 'reload-latest', primary: true }
      : { label: '重试保存', kind: 'save', primary: true },
  forbidden: (scene): NoticeAction | undefined =>
    scene === 'load' ? { label: '返回页面管理', kind: 'go-manage', primary: true } : undefined,
  'ambiguous-resource': (): NoticeAction => ({
    label: '返回页面管理',
    kind: 'go-manage',
    primary: true,
  }),
  conflict: (): NoticeAction => ({ label: '加载最新版本', kind: 'reload-latest', primary: true }),
  'revision-not-found': (): NoticeAction => ({
    label: '加载最新版本',
    kind: 'reload-latest',
    primary: true,
  }),
  'page-not-found': (): NoticeAction => ({
    label: '返回页面管理',
    kind: 'go-manage',
    primary: true,
  }),
  'response-mismatch': (): NoticeAction => ({
    label: '重新加载',
    kind: 'reload-latest',
    primary: true,
  }),
  'unsaved-blocker': (): NoticeAction => ({ label: '立即保存', kind: 'save', primary: true }),
  'identity-changed': (): NoticeAction => ({
    label: '刷新页面',
    kind: 'refresh-window',
    primary: true,
  }),
  'auth-expired': (): NoticeAction => ({
    label: '刷新页面',
    kind: 'refresh-window',
    primary: true,
  }),
  other: (scene): NoticeAction | undefined =>
    scene === 'load' ? { label: '重新加载', kind: 'reload-latest', primary: true } : undefined,
};

function actionForError(
  raw: string,
  scene: WorkbenchErrorScene,
  fallback?: NoticeAction,
): NoticeAction | undefined {
  const info = classifyPlatformError(raw);
  const resolver = ACTION_BY_KIND[info.kind];
  return resolver?.(scene) ?? fallback;
}

function unknownSaveReason(rawMessage: string): string {
  const info = classifyPlatformError(rawMessage);
  if (info.kind === 'server-5xx') {
    return `页面服务返回 ${serverStatusLabel(info)}`;
  }
  if (info.kind === 'network-timeout') {
    return '网络中断或请求超时';
  }
  const detail = meaningfulErrorDetail(info);
  if (info.kind === 'response-mismatch') {
    return detail ? `服务响应异常：${detail}` : '服务响应格式不符合预期';
  }
  return detail || '网络中断或服务响应未确认';
}

function unknownSaveMessage(rawMessage: string, canLookup: boolean): string {
  const reason = unknownSaveReason(rawMessage);
  return canLookup
    ? `保存结果未确认（${reason}），为避免重复提交已暂停写入。请先点击「检查保存状态」核实服务器是否已保存成功。`
    : `保存结果未确认（${reason}），当前修改仍保留在页面中。可点击「重试保存」再次提交，或点击「刷新核对」查看服务器最新内容。`;
}

function buildSyncFailureNotice(
  sync: NonNullable<AuthoringSnapshot['sync']>,
  stableSaveDelivery?: NonNullable<StableSavePort['delivery']>,
): WorkbenchNotice | null {
  if (sync.protection === 'failed') {
    if (isCorruptedLocalRecord(sync.message)) {
      return {
        id: 'sync-corrupted',
        type: 'warning',
        role: 'alert',
        message:
          '检测到本地浏览器缓存的草稿记录校验失败，已保留原记录未覆盖。请点击「加载最新版本」从服务器重新载入后再编辑。',
        action: { label: '加载最新版本', kind: 'reload-latest', primary: true },
        secondaryAction: { label: '刷新页面', kind: 'refresh-window' },
      };
    }
    if (sync.pending === 0) {
      return null;
    }
    const detail = meaningfulErrorDetail(classifyPlatformError(sync.message));
    return {
      id: 'sync-storage-failed',
      type: 'warning',
      role: 'alert',
      message: detail
        ? `本地浏览器草稿保护失败（${detail}），本次保存尚未提交到服务器，当前修改仍保留在页面中。请点击「重试保存」或刷新页面后重试。`
        : '本地浏览器草稿保护失败，本次保存尚未提交到服务器，当前修改仍保留在页面中。请点击「重试保存」或刷新页面后重试。',
      action: { label: '重试保存', kind: 'retry-sync', primary: true },
      secondaryAction: { label: '刷新页面', kind: 'refresh-window' },
    };
  }
  if (sync.phase === 'identity-changed') {
    return {
      id: 'sync-identity-changed',
      type: 'error',
      role: 'alert',
      message:
        '检测到当前登录账号或工作空间已变更，为避免串号覆盖数据已暂停保存，原修改保留在原账号本地缓存中。请点击「刷新页面」重新打开，或切回原账号继续保存。',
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
      message: unknownSaveMessage(sync.message, canLookup),
      action: canLookup
        ? { label: '检查保存状态', kind: 'retry-sync', primary: true }
        : { label: '重试保存', kind: 'save', primary: true },
      ...(canLookup ? {} : { secondaryAction: { label: '刷新核对', kind: 'refresh-window' } }),
    };
  }
  if (sync.phase === 'rejected') {
    const raw = sync.code ? `${sync.code}：${sync.message}` : sync.message;
    return {
      id: 'sync-rejected',
      type: 'error',
      role: 'alert',
      message: humanizeWorkbenchMessage(
        raw,
        '保存未成功，当前修改仍保留在页面中，请点击「重试保存」再试。',
        { scene: 'save', hasUnsavedWork: true },
      ),
      action: actionForError(raw, 'save', {
        label: '重试保存',
        kind: 'save',
        primary: true,
      }),
    };
  }
  return null;
}

function buildSyncNotice(
  authoring: AuthoringSnapshot,
  stableSaveDelivery?: NonNullable<StableSavePort['delivery']>,
  suppressSavedNotice = false,
): WorkbenchNotice | null {
  const sync = authoring.sync;
  if (!sync) {
    return null;
  }
  const failure = buildSyncFailureNotice(sync, stableSaveDelivery);
  if (failure) {
    return failure;
  }
  if (sync.pending > 0 && sync.phase !== 'saving') {
    if (sync.phase === 'idle' && sync.protection === 'pending') {
      return null;
    }
    const unavailable = sync.phase === 'unavailable';
    return {
      id: 'sync-pending',
      type: unavailable ? 'warning' : 'info',
      role: 'status',
      message: unavailable
        ? '自动保存服务暂不可用，当前修改仍保留在页面中。请稍后点击「重试保存」手动提交。'
        : '网络连接暂不可用，当前修改已暂存在本地浏览器中，恢复联网后可点击「重试保存」提交。',
      action: { label: '重试保存', kind: 'retry-sync', primary: true },
    };
  }
  if (!authoring.dirty && sync.lastSaved) {
    const published = sync.lastSaved.revision?.isDraft === false;
    if (!published && suppressSavedNotice) {
      return null;
    }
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
  suppressSavedNotice = false,
): WorkbenchNotice | null {
  const save = authoring.save;
  if (save?.status === 'unknown' && !hasSyncNotice) {
    return {
      id: 'direct-save-unknown',
      type: 'warning',
      role: 'status',
      testId: 'authoring-save-state',
      message: unknownSaveMessage(save.message, false),
      action: { label: '刷新核对', kind: 'refresh-window', primary: true },
    };
  }
  if (save?.status === 'rejected') {
    const raw = `${save.code}：${save.message}`;
    return {
      id: 'direct-save-rejected',
      type: 'error',
      role: 'alert',
      message: humanizeWorkbenchMessage(
        raw,
        '保存未成功，当前修改仍保留在页面中，请点击「重试保存」再试。',
        { scene: 'save', hasUnsavedWork: true },
      ),
      action: actionForError(raw, 'save', { label: '重试保存', kind: 'save', primary: true }),
    };
  }
  if (saveNotice && !hasSyncNotice && !suppressSavedNotice) {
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

function buildLoadErrorNotice(authoring: AuthoringSnapshot): WorkbenchNotice | null {
  if (!authoring.error) {
    return null;
  }
  const hasUnsavedWork = hasLocalPendingWork(authoring);
  const primaryAction = actionForError(authoring.error, 'load');
  const secondaryAction =
    primaryAction?.kind === 'go-manage'
      ? { label: '重新加载', kind: 'reload-latest' as const }
      : undefined;
  return {
    id: 'load-error',
    type: 'error',
    role: 'alert',
    message: humanizeWorkbenchMessage(
      authoring.error,
      '页面加载未成功，请点击「重新加载」稍后重试。',
      {
        scene: 'load',
        hasUnsavedWork,
      },
    ),
    action: primaryAction,
    secondaryAction,
  };
}

function buildSaveErrorNotice(saveError: string): WorkbenchNotice | null {
  if (!saveError) {
    return null;
  }
  const primaryAction = actionForError(saveError, 'save');
  return {
    id: 'operation-error',
    type: 'error',
    role: 'alert',
    message: humanizeWorkbenchMessage(saveError, '保存或页面应用操作未成功，请按提示检查后重试。', {
      scene: 'save',
      hasUnsavedWork: true,
    }),
    action: primaryAction ?? { label: '知道了', kind: 'dismiss-save' },
    secondaryAction: primaryAction ? { label: '知道了', kind: 'dismiss-save' } : undefined,
  };
}

function buildEditErrorNotice(editError: string, hasUnsavedWork: boolean): WorkbenchNotice | null {
  if (!editError) {
    return null;
  }
  const primaryAction = actionForError(editError, 'edit');
  return {
    id: 'edit-error',
    type: 'error',
    role: 'alert',
    message: humanizeWorkbenchMessage(editError, '当前画布编辑未能完成，请调整配置后重试。', {
      scene: 'edit',
      hasUnsavedWork,
    }),
    action: primaryAction ?? { label: '知道了', kind: 'dismiss-edit' },
    secondaryAction: primaryAction ? { label: '知道了', kind: 'dismiss-edit' } : undefined,
  };
}

export function buildWorkbenchNotices(input: WorkbenchNoticeInput): WorkbenchNotice[] {
  const notices: WorkbenchNotice[] = [];
  const suppressSaved = input.suppressSavedNotice === true;
  const syncNotice = buildSyncNotice(input.authoring, input.stableSaveDelivery, suppressSaved);
  if (syncNotice) {
    notices.push(syncNotice);
  }
  const directSaveNotice = buildDirectSaveNotice(
    input.authoring,
    input.saveNotice,
    syncNotice !== null,
    suppressSaved,
  );
  if (directSaveNotice) {
    notices.push(directSaveNotice);
  }
  const loadNotice = buildLoadErrorNotice(input.authoring);
  if (loadNotice) {
    notices.push(loadNotice);
  }
  const saveNotice = buildSaveErrorNotice(input.saveError);
  if (saveNotice) {
    notices.push(saveNotice);
  }
  const editNotice = buildEditErrorNotice(input.editError, hasLocalPendingWork(input.authoring));
  if (editNotice) {
    notices.push(editNotice);
  }
  return notices;
}
