import { getContext } from 'svelte';
import {
  type EngineUiMessages,
  engineUiMessages,
  normalizeLocale,
} from '@metriccanvas/page/internal';

export const RUNTIME_LOCALE_CONTEXT = Symbol('metriccanvas-runtime-locale');
export type RuntimeLocaleReader = () => string;

const DEFAULT_READER: RuntimeLocaleReader = (): string => 'zh-CN';

/**
 * 读取当前统一运行时实例的响应式语种；在独立测试或脱离 Svelte 组件树调用时安全回退 zh-CN。
 */
export function useRuntimeLocale(): RuntimeLocaleReader {
  try {
    return getContext<RuntimeLocaleReader | undefined>(RUNTIME_LOCALE_CONTEXT) ?? DEFAULT_READER;
  } catch {
    return DEFAULT_READER;
  }
}

/**
 * 优先使用调用方显式传入的 locale（如纯函数单测或导出快照冻结），
 * 省略时自动读取当前 Svelte 实例上下文中的响应式语种。
 */
export function currentWidgetLocale(explicit?: string): string {
  if (explicit !== undefined) {
    return normalizeLocale(explicit);
  }
  return normalizeLocale(useRuntimeLocale()());
}

export function useUiMessages(): () => EngineUiMessages {
  const readLocale = useRuntimeLocale();
  return (): EngineUiMessages => engineUiMessages(readLocale());
}
