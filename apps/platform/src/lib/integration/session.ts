import { withAbortSignals } from '@metriccanvas/engine';
import { readPageAssetsRuntimeConfig, type RuntimeConfigSource } from '@metriccanvas/application-runtime';

import type { PlatformEvent } from './contract';

interface PlatformSession {
  readConfig: () => ReturnType<typeof readPageAssetsRuntimeConfig>;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  isActive: () => boolean;
  destroy: () => void;
  onInvalidate: (listener: () => void) => () => void;
}

export type { PlatformEvent } from './contract';
/** Credentials are refreshed per request; only identity and service targets bind a session. */
export function createPlatformSession(options: {
  readConfig: RuntimeConfigSource;
  subscribeConfig?: (changed: () => void) => () => void;
  onEvent?: (event: PlatformEvent) => void;
  fetchImpl?: typeof fetch;
}): PlatformSession {
  const lifetime = new AbortController();
  const listeners = new Set<() => void>();
  const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  const bindingKey = (raw: ReturnType<RuntimeConfigSource>): string => {
    if (!raw || typeof raw !== 'object') {
      return 'null';
    }
    const operatorId = trimmed(raw.operatorId);
    const workspaceId = trimmed(raw.workspaceId);
    const pageMetadataBaseUrl = trimmed(raw.pageMetadataBaseUrl);
    if (!operatorId || !workspaceId || !pageMetadataBaseUrl) {
      return 'null';
    }
    return JSON.stringify([operatorId, workspaceId, pageMetadataBaseUrl, trimmed(raw.dqeEndpoint)]);
  };
  const initial = bindingKey(options.readConfig());
  let active = true;
  let unsubscribe: (() => void) | undefined;
  function invalidate(notify = true): void {
    if (!active) {
      return;
    }
    active = false;
    lifetime.abort();
    try {
      unsubscribe?.();
    } finally {
      try {
        for (const listener of listeners) {
          listener();
        }
      } finally {
        listeners.clear();
      }
    }
    if (notify) {
      options.onEvent?.({
        code: 'session-invalidated',
        message: '身份或服务目标已变化，请重新打开平台。',
      });
    }
  }
  function readConfig(): ReturnType<typeof readPageAssetsRuntimeConfig> {
    if (!active) {
      return null;
    }
    const raw = options.readConfig();
    if (bindingKey(raw) !== initial) {
      invalidate();
      return null;
    }
    return readPageAssetsRuntimeConfig((): ReturnType<RuntimeConfigSource> => raw);
  }
  const fetchImpl: typeof fetch = async (input, init): Promise<Response> => {
    if (!readConfig() || !active) {
      throw new Error('平台会话不可用，未发送请求。');
    }
    return withAbortSignals([lifetime.signal, init?.signal], async (signal): Promise<Response> => {
      const response = await (options.fetchImpl ?? fetch)(input, { ...init, signal });
      if (response.status === 401) {
        options.onEvent?.({ code: 'login-required', message: '需要重新登录。' });
      }
      const body = await response.arrayBuffer();
      if (!readConfig() || !active) {
        throw new Error('平台会话已失效，旧请求结果不可用。');
      }
      return new Response([204, 205, 304].includes(response.status) ? null : body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    });
  };
  try {
    unsubscribe = options.subscribeConfig?.((): void => {
      readConfig();
    });
  } catch (error) {
    invalidate(false);
    throw error;
  }
  if (!active) {
    unsubscribe?.();
  }
  return {
    readConfig,
    fetchImpl,
    signal: lifetime.signal,
    isActive: (): boolean => active,
    onInvalidate(listener: () => void): () => void {
      if (!active) {
        listener();
        return (): void => {};
      }
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    destroy: (): void => invalidate(false),
  };
}
