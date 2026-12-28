import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { PageAssetsError } from './contract';

export type PlatformErrorKind =
  | 'server-5xx'
  | 'config-missing'
  | 'network-timeout'
  | 'forbidden'
  | 'ambiguous-resource'
  | 'conflict'
  | 'revision-not-found'
  | 'page-not-found'
  | 'invalid-input'
  | 'capability-unavailable'
  | 'response-mismatch'
  | 'unsaved-blocker'
  | 'identity-changed'
  | 'auth-expired'
  | 'other';

export interface ParsedPlatformError {
  raw: string;
  status?: number;
  code?: string;
  detail: string;
}

export interface ClassifiedPlatformError extends ParsedPlatformError {
  kind: PlatformErrorKind;
}

export type AssetViewErrorScene =
  'directory' | 'reading' | 'info-read' | 'info-save' | 'session-open';

const STRUCTURED_ASSET_PREFIX = /^PageAssetsError\[(?<status>\d+):(?<code>[^\]]*)\]\s*:\s*/;
const STRUCTURED_DQE_PREFIX = /^DqeGatewayError\[(?<code>[^\]]+)\]\s*:\s*/;
const ENGINE_WRAPPER_PREFIX = /^(?:Error|TypeError|PageAssetsError|DqeGatewayError)\s*:\s*/;
const KNOWN_CODE_PREFIX = new RegExp(
  '^(?:RESPONSE_MISMATCH|CAPABILITY_UNAVAILABLE|PAGE_ASSETS_RESPONSE_ERROR|PAGE_ASSETS_HTTP_ERROR|' +
    'DQE_CONFIG_ERROR|DQE_AUTH_REQUIRED|DQE_FORBIDDEN|DQE_TIMEOUT|DQE_TRANSPORT_ERROR|' +
    'CONFIG_UNAVAILABLE|UNAUTHENTICATED|FORBIDDEN|IDENTITY_CHANGED|REVISION_CONFLICT|' +
    'REVISION_NOT_FOUND|PAGE_NOT_FOUND|AMBIGUOUS_RESOURCE|INVALID_REQUEST|INVALID_INPUT)\\s*[:：]\\s*',
);

const GENERIC_HTTP_BOILERPLATE =
  /^(?:页面资产请求失败\s*[:：]\s*HTTP\s*\d+|DQE\s+HTTP\s+请求失败\s*[:：]\s*\d+)$/i;

/**
 * Serializes thrown platform/gateway errors into a string that preserves HTTP
 * status and error code across string-only state boundaries.
 */
export function serializePlatformError(cause: unknown): string {
  if (cause instanceof PageAssetsError) {
    return `PageAssetsError[${cause.status}:${cause.code}]: ${cause.message}`;
  }
  if (cause instanceof DqeGatewayError) {
    return `DqeGatewayError[${cause.code}]: ${cause.message}`;
  }
  if (cause instanceof Error) {
    return `${cause.name}: ${cause.message}`;
  }
  return String(cause);
}

function stripOneErrorPrefix(value: string): string {
  return value
    .replace(STRUCTURED_ASSET_PREFIX, '')
    .replace(STRUCTURED_DQE_PREFIX, '')
    .replace(ENGINE_WRAPPER_PREFIX, '')
    .replace(KNOWN_CODE_PREFIX, '')
    .trim();
}

export function stripInternalErrorPrefix(raw: string): string {
  let current = raw.trim();
  let next = stripOneErrorPrefix(current);
  while (next !== current) {
    current = next;
    next = stripOneErrorPrefix(current);
  }
  return current;
}

function detectExplicitHttpStatus(text: string): number | undefined {
  const match =
    /(?:\bHTTP\s*|\bstatus\s*[:=]?\s*|请求失败\s*[:：]\s*(?:HTTP\s*)?|[(（])(?<status>[45]\d\d)(?:\b|[)）])/i.exec(
      text,
    );
  return match ? Number(match.groups?.status) : undefined;
}

function detectLeadingCode(text: string): string | undefined {
  const withoutWrapper = text.replace(ENGINE_WRAPPER_PREFIX, '').trim();
  const match = /^(?<code>[A-Z][A-Z0-9_]{2,})\s*[:：]/.exec(withoutWrapper);
  return match?.groups?.code;
}

export function parsePlatformError(raw: string): ParsedPlatformError {
  const trimmed = raw.trim();
  const assetMatch = STRUCTURED_ASSET_PREFIX.exec(trimmed);
  if (assetMatch) {
    const code = assetMatch.groups?.code ?? '';
    return {
      raw: trimmed,
      status: Number(assetMatch.groups?.status),
      code: code.length > 0 ? code : undefined,
      detail: stripInternalErrorPrefix(trimmed),
    };
  }
  const dqeMatch = STRUCTURED_DQE_PREFIX.exec(trimmed);
  if (dqeMatch) {
    return {
      raw: trimmed,
      status: detectExplicitHttpStatus(trimmed),
      code: dqeMatch.groups?.code,
      detail: stripInternalErrorPrefix(trimmed),
    };
  }
  return {
    raw: trimmed,
    status: detectExplicitHttpStatus(trimmed),
    code: detectLeadingCode(trimmed),
    detail: stripInternalErrorPrefix(trimmed),
  };
}

interface ClassificationRule {
  kind: PlatformErrorKind;
  matches: (info: ParsedPlatformError) => boolean;
}

const CLASSIFICATION_RULES: readonly ClassificationRule[] = [
  {
    kind: 'server-5xx',
    matches: (info): boolean =>
      (info.status !== undefined && info.status >= 500 && info.status < 600) ||
      /(?:\bHTTP\s*|请求失败\s*[:：]\s*)5\d\d\b/i.test(info.raw),
  },
  {
    kind: 'config-missing',
    matches: (info): boolean =>
      info.code === 'DQE_CONFIG_ERROR' ||
      info.code === 'CONFIG_UNAVAILABLE' ||
      /集成应用未注入运行配置/.test(info.raw),
  },
  {
    kind: 'network-timeout',
    matches: (info): boolean =>
      info.code === 'DQE_TIMEOUT' ||
      (info.code === 'DQE_TRANSPORT_ERROR' && info.status === undefined) ||
      /Failed to fetch|NetworkError|Load failed|ERR_NETWORK|请求超时|超过\s*\d+ms\s*未返回|请求不可达/i.test(
        info.raw,
      ),
  },
  {
    kind: 'forbidden',
    matches: (info): boolean =>
      info.status === 403 ||
      info.code === 'FORBIDDEN' ||
      info.code === 'DQE_FORBIDDEN' ||
      /(?:\bHTTP\s*|\bstatus\s*[:=]?\s*|[(（])403(?:\b|[)）])|没有(?:执行该查询|访问|修改|保存|操作).*权限|无权限/i.test(
        info.raw,
      ),
  },
  {
    kind: 'ambiguous-resource',
    matches: (info): boolean =>
      info.code === 'AMBIGUOUS_RESOURCE' || /同一页面有多个资源/.test(info.raw),
  },
  {
    kind: 'conflict',
    matches: (info): boolean =>
      info.code === 'REVISION_CONFLICT' ||
      info.status === 409 ||
      /\bREVISION_CONFLICT\b|页面已发生变化|已被他人更新|版本冲突/.test(info.raw),
  },
  {
    kind: 'revision-not-found',
    matches: (info): boolean =>
      info.code === 'REVISION_NOT_FOUND' || /此修订不再是当前修订|无法读取历史修订/.test(info.raw),
  },
  {
    kind: 'page-not-found',
    matches: (info): boolean =>
      info.code === 'PAGE_NOT_FOUND' || info.status === 404 || /页面不存在/.test(info.raw),
  },
  {
    kind: 'invalid-input',
    matches: (info): boolean =>
      info.code === 'INVALID_REQUEST' ||
      info.code === 'INVALID_INPUT' ||
      info.status === 400 ||
      /页面(?:文档)?校验(?:未通过|失败)|previewJson 必须是有效的页面文档/.test(info.raw),
  },
  {
    kind: 'capability-unavailable',
    matches: (info): boolean =>
      info.code === 'CAPABILITY_UNAVAILABLE' || /\bCAPABILITY_UNAVAILABLE\b/.test(info.raw),
  },
  {
    kind: 'response-mismatch',
    matches: (info): boolean =>
      info.code === 'RESPONSE_MISMATCH' ||
      info.code === 'PAGE_ASSETS_RESPONSE_ERROR' ||
      /\b(?:RESPONSE_MISMATCH|PAGE_ASSETS_RESPONSE_ERROR)\b|回执不匹配|回执与提交内容|(?:页面|修订)身份不匹配|页面资产(?:返回|响应)/.test(
        info.raw,
      ),
  },
  {
    kind: 'unsaved-blocker',
    matches: (info): boolean =>
      /未保存修改|尚未完成同步|等待当前工作保护|尚未明确保存|本地仍有未同步修改/.test(info.raw),
  },
  {
    kind: 'identity-changed',
    matches: (info): boolean =>
      info.code === 'IDENTITY_CHANGED' ||
      /\bIDENTITY_CHANGED\b|账号已变更|工作空间已变更/.test(info.raw) ||
      (!/(?:页面|修订)身份/.test(info.raw) && /身份已变化/.test(info.raw)),
  },
  {
    kind: 'auth-expired',
    matches: (info): boolean =>
      info.status === 401 ||
      info.code === 'UNAUTHENTICATED' ||
      info.code === 'DQE_AUTH_REQUIRED' ||
      /\b(?:UNAUTHENTICATED|DQE_AUTH_REQUIRED)\b|登录状态已失效|需要(?:重新)?登录|身份(?:已)?失效|(?:\bHTTP\s*|\bstatus\s*[:=]?\s*|[(（])401(?:\b|[)）])/i.test(
        info.raw,
      ),
  },
];

export function classifyPlatformError(raw: string): ClassifiedPlatformError {
  const parsed = parsePlatformError(raw);
  for (const rule of CLASSIFICATION_RULES) {
    if (rule.matches(parsed)) {
      return { ...parsed, kind: rule.kind };
    }
  }
  return { ...parsed, kind: 'other' };
}

export function meaningfulErrorDetail(info: ParsedPlatformError): string {
  if (!info.detail || GENERIC_HTTP_BOILERPLATE.test(info.detail)) {
    return '';
  }
  return info.detail;
}

export function serverStatusLabel(info: ParsedPlatformError): string {
  const statusText = info.status ? `HTTP ${info.status}` : '服务端异常';
  const detail = meaningfulErrorDetail(info);
  return detail ? `${statusText}：${detail}` : statusText;
}

const SCENE_ACTION_LABELS: Record<AssetViewErrorScene, { target: string; retry: string }> = {
  directory: { target: '加载页面列表', retry: '点击「重试」或「刷新」' },
  reading: { target: '读取页面内容', retry: '点击「重试」' },
  'info-read': { target: '读取页面信息', retry: '刷新页面重试' },
  'info-save': { target: '保存页面信息', retry: '点击「保存信息」重试' },
  'session-open': { target: '打开页面工作区', retry: '刷新页面重试' },
};

const ASSET_VIEW_FORMATTERS: Partial<
  Record<PlatformErrorKind, (info: ClassifiedPlatformError, scene: AssetViewErrorScene) => string>
> = {
  'server-5xx': (info, scene): string => {
    const labels = SCENE_ACTION_LABELS[scene];
    return `页面服务暂时异常（${serverStatusLabel(info)}），未能${labels.target}。请稍后${labels.retry}；若持续报错请联系系统管理员检查页面资产服务。`;
  },
  'config-missing': (): string =>
    '集成门户未注入页面资产服务地址（需提供 pageMetadataBaseUrl），无法访问页面服务。请刷新页面重试，或联系集成开发检查门户 readConfig 配置。',
  'network-timeout': (_info, scene): string => {
    const labels = SCENE_ACTION_LABELS[scene];
    return `网络连接异常或请求超时，未能${labels.target}。请检查网络连接后${labels.retry}。`;
  },
  'auth-expired': (info): string =>
    info.status === 401 || info.code === 'DQE_AUTH_REQUIRED'
      ? '需要登录后才能访问页面资产(401)，请在宿主系统重新登录后刷新页面重试。'
      : '需要登录后才能访问页面资产，请在宿主系统重新登录后刷新页面重试。',
  'identity-changed': (): string =>
    '检测到当前登录账号或工作空间已变更，请刷新页面使用当前账号重新打开。',
  forbidden: (info, scene): string => {
    const detail = meaningfulErrorDetail(info);
    const suffix = detail ? `（${detail}）` : '';
    return `当前账号没有${SCENE_ACTION_LABELS[scene].target}的权限（403）${suffix}。请联系系统管理员开通对应权限后再试。`;
  },
  'page-not-found': (info): string => {
    const detail = meaningfulErrorDetail(info) || '页面不存在';
    return `${detail}（可能已被删除或链接中的页面 ID 有误），请返回「页面管理」重新选择页面。`;
  },
  'revision-not-found': (): string =>
    '所请求的页面版本已过期或不存在，请返回「页面管理」重新打开最新版本。',
  'ambiguous-resource': (): string =>
    '同一页面 ID 关联了多条记录，请返回「页面管理」列表选择具体的页面记录打开。',
  conflict: (): string => '页面已被他人或其他窗口更新，请先返回重新读取最新内容后再修改。',
  'capability-unavailable': (info): string => {
    const detail = meaningfulErrorDetail(info);
    return detail
      ? `当前环境暂未开放该功能（${detail}），如需启用请联系系统管理员配置。`
      : '当前环境暂未开放该功能，如需启用请联系系统管理员配置。';
  },
  'response-mismatch': (info, scene): string => {
    const detail = meaningfulErrorDetail(info);
    const suffix = detail ? `（${detail}）` : '';
    return `页面服务返回的数据格式不符合预期${suffix}，未能${SCENE_ACTION_LABELS[scene].target}。请稍后重试；若持续报错请联系系统管理员核对接口返回结构。`;
  },
};

export function formatAssetViewError(cause: unknown, scene: AssetViewErrorScene): string {
  const serialized = typeof cause === 'string' ? cause : serializePlatformError(cause);
  const info = classifyPlatformError(serialized);
  const formatter = ASSET_VIEW_FORMATTERS[info.kind];
  if (formatter) {
    return formatter(info, scene);
  }
  return info.detail || `未能${SCENE_ACTION_LABELS[scene].target}，请稍后重试。`;
}
