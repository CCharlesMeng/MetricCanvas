import { DEFAULT_DQE_ENDPOINT, DqeGatewayError, createDqeGateway } from '@metriccanvas/engine/dqe';
import type { DqeDevDetail } from '@metriccanvas/engine/dqe';
import type { DimensionValuesGateway } from '@metriccanvas/engine';

export const RUNTIME_CONFIG_SOURCE_KEY = '__METRICCANVAS__';

export const MISSING_RUNTIME_CONFIG_MESSAGE = '集成应用未注入运行配置';

export interface InjectedRuntimeConfig {
  dqeEndpoint: string;
  pageMetadataBaseUrl: string;
  /** 页面元数据与 DQE 请求的附加凭据，由集成门户提供；未配置时不发送。 */
  cftk?: string;
  authToken?: string;
  operatorId?: string;
  workspaceId?: string;
  env?: string;
  userNo?: string;
  userId?: string;
  userName?: string;
  /** 列候选完整读取上限，默认1000；超过默认值须显式配置。 */
  columnCandidatesMaxRows?: number;
  finalizationSource?: import('@metriccanvas/engine').FinalizationSourceDefinition;
}

export interface InjectedDqeGatewayOptions {
  requestLogin?: () => void;
}

const DQE_REQUIRED_FIELDS = ['dqeEndpoint'] as const;
const OPTIONAL_STRING_FIELDS = [
  'authToken',
  'operatorId',
  'workspaceId',
  'cftk',
  'env',
  'userNo',
  'userId',
  'userName',
] as const;
const AUTH_FAILURE_CODES = new Set(['UNAUTHENTICATED', 'DQE_AUTH_REQUIRED', 'AUTH_REQUIRED']);

type OptionalStringField = (typeof OPTIONAL_STRING_FIELDS)[number];

type SourceHolder = typeof globalThis & {
  [RUNTIME_CONFIG_SOURCE_KEY]?: InjectedRuntimeConfig | null;
};

function holder(): SourceHolder {
  return globalThis as SourceHolder;
}

function trimmedField(
  source: Partial<InjectedRuntimeConfig>,
  field: keyof InjectedRuntimeConfig,
): string | undefined {
  const value = source[field];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 每次调用现读注入源，不缓存。缺必需端点或未注入时返回 null。
 * 只有本模块读写注入源（ADR-0073）。
 */
export type RuntimeConfigSource = () => Partial<InjectedRuntimeConfig> | null | undefined;
const globalConfigSource: RuntimeConfigSource = (): InjectedRuntimeConfig | null | undefined => holder()[RUNTIME_CONFIG_SOURCE_KEY];

function optionalStringFields(
  source: Partial<InjectedRuntimeConfig>,
): Partial<Pick<InjectedRuntimeConfig, OptionalStringField>> {
  const result: Partial<Pick<InjectedRuntimeConfig, OptionalStringField>> = {};
  for (const field of OPTIONAL_STRING_FIELDS) {
    const value = trimmedField(source, field);
    if (value !== undefined) {
      result[field] = value;
    }
  }
  return result;
}

function candidateRuntimeConfig(
  source: Partial<InjectedRuntimeConfig>,
): Pick<InjectedRuntimeConfig, 'columnCandidatesMaxRows' | 'finalizationSource'> {
  const { columnCandidatesMaxRows, finalizationSource } = source;
  return {
    ...(columnCandidatesMaxRows === undefined ? {} : { columnCandidatesMaxRows }),
    ...(finalizationSource === undefined ? {} : { finalizationSource }),
  };
}

export function readRuntimeConfig(
  source: RuntimeConfigSource = globalConfigSource,
): InjectedRuntimeConfig | null {
  const raw = source();
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const dqeEndpoint = trimmedField(raw, 'dqeEndpoint');
  if (!dqeEndpoint) {
    return null;
  }
  return {
    dqeEndpoint,
    pageMetadataBaseUrl: trimmedField(raw, 'pageMetadataBaseUrl') ?? '',
    ...optionalStringFields(raw),
    ...candidateRuntimeConfig(raw),
  };
}

/** Page asset reads only require a non-empty pageMetadataBaseUrl. */
export function readPageAssetsRuntimeConfig(
  source: RuntimeConfigSource = globalConfigSource,
): InjectedRuntimeConfig | null {
  const raw = source();
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const pageMetadataBaseUrl = trimmedField(raw, 'pageMetadataBaseUrl');
  if (!pageMetadataBaseUrl) {
    return null;
  }
  return {
    pageMetadataBaseUrl,
    dqeEndpoint: trimmedField(raw, 'dqeEndpoint') ?? '',
    ...optionalStringFields(raw),
    ...candidateRuntimeConfig(raw),
  };
}

/** 读取页面元数据基址；静态平台不再提供同源 Node 回退。 */
export function readPageMetadataBaseUrl(): string | null {
  const raw = holder()[RUNTIME_CONFIG_SOURCE_KEY];
  return raw && typeof raw === 'object' ? (trimmedField(raw, 'pageMetadataBaseUrl') ?? null) : null;
}

/** 测试与本地开发入口写入注入源；生产由集成门户在加载前设置。 */
export function installRuntimeConfig(config: InjectedRuntimeConfig | null): void {
  if (config === null) {
    delete holder()[RUNTIME_CONFIG_SOURCE_KEY];
    return;
  }
  holder()[RUNTIME_CONFIG_SOURCE_KEY] = { ...config };
}

/** 仅应由本地开发入口在 DEV 下调用；已有注入时不覆盖。 */
export function installLocalDevRuntimeConfig(overrides: Partial<InjectedRuntimeConfig> = {}): void {
  if (holder()[RUNTIME_CONFIG_SOURCE_KEY]) {
    return;
  }
  const optional = optionalStringFields(overrides);
  installRuntimeConfig({
    dqeEndpoint: trimmedField(overrides, 'dqeEndpoint') ?? DEFAULT_DQE_ENDPOINT,
    pageMetadataBaseUrl:
      trimmedField(overrides, 'pageMetadataBaseUrl') ?? '/rest/cdi/cdinl2databuilderservice/v1',
    authToken: optional.authToken ?? 'local-dev',
    operatorId: optional.operatorId ?? 'developer-1',
    workspaceId: optional.workspaceId ?? 'local',
    ...optional,
    ...candidateRuntimeConfig(overrides),
  });
}

function requireDqeRuntimeConfig(
  source: RuntimeConfigSource,
): Pick<InjectedRuntimeConfig, (typeof DQE_REQUIRED_FIELDS)[number]> & Pick<InjectedRuntimeConfig, 'cftk'> {
  const config = readRuntimeConfig(source);
  if (!config) {
    throw new DqeGatewayError('DQE_CONFIG_ERROR', MISSING_RUNTIME_CONFIG_MESSAGE);
  }
  return config;
}

function hasAuthFailureCode(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  const code = typeof record.code === 'string' ? record.code : undefined;
  const retCode = typeof record.retCode === 'string' ? record.retCode : undefined;
  return (
    (code !== undefined && AUTH_FAILURE_CODES.has(code)) ||
    (retCode !== undefined && AUTH_FAILURE_CODES.has(retCode))
  );
}

async function notifyLoginIfAuthFailed(response: Response, requestLogin?: () => void): Promise<void> {
  if (!requestLogin) {
    return;
  }
  if (response.status === 401 || response.status === 419) {
    requestLogin();
    return;
  }
  if (typeof response.clone !== 'function') {
    return;
  }
  const payload = await response
    .clone()
    .json()
    .catch((): null => null);
  if (hasAuthFailureCode(payload)) {
    requestLogin();
  }
}

/**
 * 用注入面构造 DQE 网关。每次请求现读端点与当前 cftk，
 * 不做前端鉴权预检，鉴权失效时触发 requestLogin 回调。
 */
export function createInjectedDqeGateway(
  fetchImpl: typeof fetch = fetch,
  devDetail?: DqeDevDetail,
  source: RuntimeConfigSource = globalConfigSource,
  options?: InjectedDqeGatewayOptions,
): import('@metriccanvas/engine').RuntimeDataGateway & DimensionValuesGateway {
  return createDqeGateway({
    get finalizationSource(): InjectedRuntimeConfig['finalizationSource'] {
      return source()?.finalizationSource;
    },
    get finalizationCacheIdentity(): string[] | undefined {
      const config = readRuntimeConfig(source);
      return config ? [config.dqeEndpoint] : undefined;
    },
    get columnCandidates(): { mode: 'fullQuery'; maxRows?: number } {
      const maxRows = source()?.columnCandidatesMaxRows;
      return maxRows === undefined
        ? { mode: 'fullQuery' as const }
        : { mode: 'fullQuery' as const, maxRows };
    },
    devDetail,
    fetchImpl: (async (_input, init): Promise<Response> => {
      const config = requireDqeRuntimeConfig(source);
      const headers = new Headers(init?.headers);
      if (config.cftk) {
        headers.set('cftk', config.cftk);
      }
      const response = await fetchImpl(config.dqeEndpoint, {
        ...init,
        credentials: 'include',
        headers,
      });
      await notifyLoginIfAuthFailed(response, options?.requestLogin);
      return response;
    }) as typeof fetch,
  });
}
