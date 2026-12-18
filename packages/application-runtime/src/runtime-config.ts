import { DEFAULT_DQE_ENDPOINT, DqeGatewayError, createDqeGateway } from '@metriccanvas/engine/dqe';
import type { DqeDevDetail } from '@metriccanvas/engine/dqe';
import type { DimensionValuesGateway } from '@metriccanvas/engine';

export const RUNTIME_CONFIG_SOURCE_KEY = '__METRICCANVAS__';

export const MISSING_RUNTIME_CONFIG_MESSAGE = '集成应用未注入运行配置';

export interface InjectedRuntimeConfig {
  dqeEndpoint: string;
  pageMetadataBaseUrl: string;
  /** 门户提供的鉴权/防 CSRF 凭据；与 authToken 至少提供一个。 */
  cftk?: string;
  authToken?: string;
  operatorId?: string;
  workspaceId?: string;
  /** 列候选完整读取上限，默认1000；超过默认值须显式配置。 */
  columnCandidatesMaxRows?: number;
  finalizationSource?: import('@metriccanvas/engine').FinalizationSourceDefinition;
}

const DEFAULT_RUNTIME_IDENTITY_SCOPE = 'default';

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
 * 每次调用现读注入源，不缓存。缺字段或未注入时返回 null。
 * 只有本模块读写注入源（ADR-0073）。
 */
export type RuntimeConfigSource = () => Partial<InjectedRuntimeConfig> | null | undefined;
const globalConfigSource: RuntimeConfigSource = (): InjectedRuntimeConfig | null | undefined => holder()[RUNTIME_CONFIG_SOURCE_KEY];

export function readRuntimeConfig(
  source: RuntimeConfigSource = globalConfigSource,
): InjectedRuntimeConfig | null {
  const config = readPageAssetsRuntimeConfig(source);
  return config?.dqeEndpoint ? config : null;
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

/** Page asset reads do not require a DQE endpoint, operatorId, or workspaceId. */
export function readPageAssetsRuntimeConfig(
  source: RuntimeConfigSource = globalConfigSource,
): InjectedRuntimeConfig | null {
  const raw = source();
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const pageMetadataBaseUrl = trimmedField(raw, 'pageMetadataBaseUrl');
  const authToken = trimmedField(raw, 'authToken');
  const cftk = trimmedField(raw, 'cftk');
  if (!pageMetadataBaseUrl || (!authToken && !cftk)) {
    return null;
  }
  const operatorId = trimmedField(raw, 'operatorId');
  const workspaceId = trimmedField(raw, 'workspaceId');
  return {
    pageMetadataBaseUrl,
    dqeEndpoint: trimmedField(raw, 'dqeEndpoint') ?? '',
    ...candidateRuntimeConfig(raw),
    ...(authToken ? { authToken } : {}),
    ...(operatorId ? { operatorId } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(cftk ? { cftk } : {}),
  };
}

/** 统一按当前运行配置写入鉴权与可选身份头；未配置的字段不发送。 */
export function applyRuntimeAuthHeaders(
  headers: Headers,
  config: Pick<InjectedRuntimeConfig, 'authToken' | 'operatorId' | 'workspaceId' | 'cftk'>,
  options: { includeWorkspace?: boolean } = {},
): void {
  if (config.authToken) {
    headers.set('X-Auth-Token', config.authToken);
  }
  if (config.operatorId) {
    headers.set('X-Operator-Id', config.operatorId);
  }
  if (options.includeWorkspace !== false && config.workspaceId) {
    headers.set('X-Workspace-Id', config.workspaceId);
  }
  if (config.cftk) {
    headers.set('cftk', config.cftk);
  }
}

/**
 * 为本地草稿、恢复与会话协调提供稳定的作用域标识。
 * 有效配置缺少 operatorId/workspaceId 时使用默认作用域；配置缺失或会话失效时返回空串。
 */
export function resolveRuntimeIdentity(
  config: Pick<InjectedRuntimeConfig, 'operatorId' | 'workspaceId'> | null | undefined,
): { actorId: string; workspaceId: string } {
  if (!config) {
    return { actorId: '', workspaceId: '' };
  }
  return {
    actorId: config.operatorId ?? DEFAULT_RUNTIME_IDENTITY_SCOPE,
    workspaceId: config.workspaceId ?? DEFAULT_RUNTIME_IDENTITY_SCOPE,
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
  const cftk = trimmedField(overrides, 'cftk');
  installRuntimeConfig({
    dqeEndpoint: trimmedField(overrides, 'dqeEndpoint') ?? DEFAULT_DQE_ENDPOINT,
    pageMetadataBaseUrl:
      trimmedField(overrides, 'pageMetadataBaseUrl') ?? '/rest/cdi/cdinl2databuilderservice/v1',
    authToken: trimmedField(overrides, 'authToken') ?? 'local-dev',
    operatorId: trimmedField(overrides, 'operatorId') ?? 'developer-1',
    workspaceId: trimmedField(overrides, 'workspaceId') ?? 'local',
    ...candidateRuntimeConfig(overrides),
    ...(cftk ? { cftk } : {}),
  });
}

function requireDqeRuntimeConfig(source: RuntimeConfigSource): InjectedRuntimeConfig {
  const config = readRuntimeConfig(source);
  if (!config) {
    throw new DqeGatewayError('DQE_CONFIG_ERROR', MISSING_RUNTIME_CONFIG_MESSAGE);
  }
  return config;
}

/**
 * 用注入面构造 DQE 网关。每次请求现读端点、凭据与可选身份头，
 * 不把它们快照进 createDqeGateway 的构造参数。
 */
export function createInjectedDqeGateway(
  fetchImpl: typeof fetch = fetch,
  devDetail?: DqeDevDetail,
  source: RuntimeConfigSource = globalConfigSource,
): import('@metriccanvas/engine').RuntimeDataGateway & DimensionValuesGateway {
  return createDqeGateway({
    credentials: 'include',
    get finalizationSource(): InjectedRuntimeConfig['finalizationSource'] {
      return source()?.finalizationSource;
    },
    get finalizationCacheIdentity(): string[] | undefined {
      const config = readRuntimeConfig(source);
      if (config) {
        return [
          config.dqeEndpoint,
          config.operatorId ?? '',
          config.workspaceId ?? '',
          config.authToken ?? '',
          config.cftk ?? '',
        ];
      }
      return undefined;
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
      applyRuntimeAuthHeaders(headers, config);
      return fetchImpl(config.dqeEndpoint, { ...init, headers });
    }) as typeof fetch,
  });
}
