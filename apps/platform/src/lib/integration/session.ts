import { withAbortSignals } from '@metriccanvas/engine';
import { readPageAssetsRuntimeConfig, type RuntimeConfigSource } from '@metriccanvas/application-runtime';

import type { PlatformEvent } from './contract';

interface PlatformSession {
  readConfig: () => ReturnType<typeof readPageAssetsRuntimeConfig>;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  isActive: () => boolean;
  destroy: () => void;
  onDispose: (listener: () => void) => () => void;
  onInvalidate: (listener: () => void) => () => void;
}

export type { PlatformEvent } from './contract';

/** Micro-app unmount lifecycle only; auth state and cftk/Cookie stay portal-owned. */
export function createPlatformSession(options: {
  readConfig: RuntimeConfigSource;
  onEvent?: (event: PlatformEvent) => void;
  requestLogin?: () => void;
  fetchImpl?: typeof fetch;
}): PlatformSession {
  const lifetime = new AbortController();
  const listeners = new Set<() => void>();
  let active = true;

  function dispose(): void {
    if (!active) {
      return;
    }
    active = false;
    lifetime.abort();
    try {
      for (const listener of listeners) {
        listener();
      }
    } finally {
      listeners.clear();
    }
  }

  function readConfig(): ReturnType<typeof readPageAssetsRuntimeConfig> {
    if (!active) {
      return null;
    }
    return readPageAssetsRuntimeConfig(options.readConfig);
  }

  const fetchImpl: typeof fetch = async (input, init): Promise<Response> => {
    if (!active) {
      throw new Error('平台实例已卸载，未发送请求。');
    }
    return withAbortSignals([lifetime.signal, init?.signal], async (signal): Promise<Response> => {
      const response = await (options.fetchImpl ?? fetch)(input, { ...init, signal });
      if (response.status === 401 || response.status === 419) {
        options.onEvent?.({ code: 'login-required', message: '需要重新登录。' });
        options.requestLogin?.();
      }
      if (!active) {
        throw new Error('平台实例已卸载，旧请求结果不可用。');
      }
      return response;
    });
  };

  function onDispose(listener: () => void): () => void {
    if (!active) {
      listener();
      return (): void => {};
    }
    listeners.add(listener);
    return (): void => {
      listeners.delete(listener);
    };
  }

  return {
    readConfig,
    fetchImpl,
    signal: lifetime.signal,
    isActive: (): boolean => active,
    onDispose,
    onInvalidate: onDispose,
    destroy: dispose,
  };
}
