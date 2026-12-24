import { markWorkbenchCacheHit } from '@metriccanvas/engine';
import type { DataGateway, DataGatewayResult, QueryDiagnosticContext } from '@metriccanvas/engine';
import { canonicalizeJson } from '@metriccanvas/page';

const DEFAULT_TTL_MS = 15_000;
const DEFAULT_MAX_ENTRIES = 64;

export interface WorkbenchQueryCacheOptions {
  /** 缓存有效期（毫秒），默认 15_000。 */
  ttlMs?: number;
  /** 最大缓存条目数（LRU 淘汰），默认 64。 */
  maxEntries?: number;
  /** 可选时钟注入（便于单测控制 TTL 过期）。 */
  now?: () => number;
  /** 可选会话作用域键（如端点与身份摘要），随配置变更自动隔离缓存。 */
  scopeKey?: () => unknown;
}

export type CachedWorkbenchGateway<T extends DataGateway> = Omit<T, 'fetchData'> & {
  fetchData: DataGateway['fetchData'];
  clear: () => void;
};

interface CacheEntry {
  result: DataGatewayResult;
  expiresAt: number;
}

function buildQueryCacheKey(
  query: Parameters<DataGateway['fetchData']>[0],
  diagnosticContext?: QueryDiagnosticContext,
  scopeKey?: () => unknown,
): string {
  return canonicalizeJson({
    scope: scopeKey ? (scopeKey() ?? null) : null,
    locale: diagnosticContext?.locale ?? null,
    query,
  });
}

function evictOverflow(cache: Map<string, CacheEntry>, maxEntries: number): void {
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    cache.delete(oldest);
  }
}

/**
 * 工作台会话级轻量查询缓存包装器：
 * 仅用于 `services.workbenchGateway`，让 DataSource Studio 试跑/验真成功后回写画布时，
 * 同签名查询可直接命中短时缓存，避免二次打后端；绝不缓存错误、取消或鉴权失败结果。
 */
export function withWorkbenchQueryCache<T extends DataGateway>(
  gateway: T,
  options: WorkbenchQueryCacheOptions = {},
): CachedWorkbenchGateway<T> {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  const cache = new Map<string, CacheEntry>();
  let generation = 0;

  function readCached(key: string): DataGatewayResult | undefined {
    const entry = cache.get(key);
    if (!entry) {
      return undefined;
    }
    if (now() >= entry.expiresAt) {
      cache.delete(key);
      return undefined;
    }
    cache.delete(key);
    cache.set(key, entry);
    return structuredClone(entry.result);
  }

  function writeCached(key: string, result: DataGatewayResult): void {
    if (ttlMs <= 0 || maxEntries <= 0) {
      return;
    }
    cache.delete(key);
    cache.set(key, {
      result: structuredClone(result),
      expiresAt: now() + ttlMs,
    });
    evictOverflow(cache, maxEntries);
  }

  return {
    ...gateway,
    clear(): void {
      generation += 1;
      cache.clear();
    },
    async fetchData(query, diagnosticContext, signal): Promise<DataGatewayResult> {
      if (signal?.aborted) {
        return gateway.fetchData(query, diagnosticContext, signal);
      }
      const key = buildQueryCacheKey(query, diagnosticContext, options.scopeKey);
      const cached = readCached(key);
      if (cached) {
        markWorkbenchCacheHit(diagnosticContext);
        return cached;
      }

      const requestGeneration = generation;
      const result = await gateway.fetchData(query, diagnosticContext, signal);
      if (requestGeneration === generation && !signal?.aborted) {
        writeCached(key, result);
      }
      return result;
    },
  };
}
