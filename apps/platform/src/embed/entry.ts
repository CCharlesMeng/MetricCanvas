import type { AuthoringIntegration } from '../lib/dialogue/authoring-integration';
import type {
  PlatformPortalProps,
  PlatformRuntimeBindings,
  WorkbenchEmbedHandle,
  WorkbenchEmbedOptions,
} from '../lib/integration/contract';
import { mountPlatform } from '../lib/integration/mount';
import { normalizeRouteBase } from '../lib/integration/navigation';
import { acquireWorkbenchStylesheet } from './stylesheet';

export type {
  DataContextFieldCandidate,
  DataContextPort,
  DataContextSnapshot,
  DialogueAgentPort,
  DialogueMountContext,
  DialoguePageInput,
  DialoguePageRequest,
  PageInfoChanges,
  PageInfoPort,
  PageInfoRecord,
  PageInfoTarget,
  PanguDeployment,
  PlatformDialogueAdapter,
  PlatformEvent,
  PlatformJsonValue,
  PlatformRoutingMode,
  PlatformRuntimeBindings,
  PlatformRuntimeConfig,
  ReadPanguDeployment,
  WorkbenchEmbedHandle,
  WorkbenchEmbedOptions,
} from '../lib/integration/contract';

type EmbedOptions = WorkbenchEmbedOptions<AuthoringIntegration>;

const mountedContainers = new WeakMap<HTMLElement, WorkbenchEmbedHandle>();
const mountingContainers = new WeakSet<HTMLElement>();

function resolveTarget(target: string | HTMLElement): HTMLElement {
  if (typeof document === 'undefined') {
    throw Error('MetricCanvas 工作台只能在浏览器环境中挂载。');
  }
  if (typeof target !== 'string') {
    if (!(target instanceof HTMLElement)) {
      throw Error('挂载目标必须是 HTMLElement 或 CSS 选择器。');
    }
    return target;
  }
  const matches = document.querySelectorAll(target);
  if (matches.length === 0) {
    throw Error(`找不到工作台挂载目标：${target}`);
  }
  if (matches.length > 1) {
    throw Error(`工作台挂载目标必须唯一，匹配了 ${matches.length} 个元素：${target}`);
  }
  const element = matches[0];
  if (!(element instanceof HTMLElement)) {
    throw Error(`挂载目标不是 HTMLElement：${target}`);
  }
  return element;
}

function assertOptionalFunctions(options: EmbedOptions): void {
  if (options.subscribeConfig !== undefined && typeof options.subscribeConfig !== 'function') {
    throw Error('无效的配置订阅。');
  }
  if (options.readPanguDeployment !== undefined && typeof options.readPanguDeployment !== 'function') {
    throw Error('盘古配置读取入口必须是函数。');
  }
}

function resolveConfigChanges(options: EmbedOptions): 'subscribe' | 'reload' {
  const { configChanges } = options;
  if (configChanges !== undefined && configChanges !== 'subscribe' && configChanges !== 'reload') {
    throw Error('无效的配置变化策略。');
  }
  return configChanges ?? (options.subscribeConfig ? 'subscribe' : 'reload');
}

function normalizeEmbedProps(options: EmbedOptions): PlatformPortalProps<AuthoringIntegration> {
  if (!options || typeof options !== 'object') {
    throw Error('mountWorkbench 需要配置对象。');
  }
  if (typeof options.readConfig !== 'function') {
    throw Error('工作台需要 readConfig。');
  }
  const routingMode = options.routingMode ?? 'memory';
  if (routingMode !== 'memory' && routingMode !== 'browser') {
    throw Error('无效的 routingMode，仅支持 memory 或 browser。');
  }
  assertOptionalFunctions(options);
  return {
    ...options,
    routeBase: normalizeRouteBase(options.routeBase ?? '/') || '/',
    routingMode,
    configChanges: resolveConfigChanges(options),
    initialPath: options.initialPath,
  };
}

/**
 * Mounts the full MetricCanvas authoring & management workbench directly into a host container
 * as a remote JS SDK (no nested micro-frontend, default in-memory routing, full `@metriccanvas/embed` runtime bindings).
 */
export async function mountWorkbench(
  target: string | HTMLElement,
  options: EmbedOptions,
): Promise<WorkbenchEmbedHandle> {
  const container = resolveTarget(target);
  if (mountedContainers.has(container) || mountingContainers.has(container)) {
    throw Error('该容器已挂载 MetricCanvas 工作台，请先调用 destroy() 后再重新挂载。');
  }

  const props = normalizeEmbedProps(options);
  mountingContainers.add(container);
  let releaseStylesheet: () => void = (): void => {};
  let instance: Awaited<ReturnType<typeof mountPlatform>>;
  try {
    releaseStylesheet = await acquireWorkbenchStylesheet(
      options.stylesheetUrl ?? null,
      import.meta.url,
      Boolean(import.meta.env?.PROD),
    );
    instance = await mountPlatform(container, props, true);
  } catch (error) {
    releaseStylesheet();
    throw error;
  } finally {
    mountingContainers.delete(container);
  }

  let destroyed = false;
  let teardownPromise: Promise<void> | undefined;

  const handle: WorkbenchEmbedHandle = {
    updateRuntime(next: PlatformRuntimeBindings): void {
      if (destroyed) {
        throw Error('MetricCanvas 工作台实例已销毁，不能再更新运行绑定。');
      }
      instance.updateRuntime(next);
    },
    navigate(destination: string, navOptions?: { replaceState?: boolean }): Promise<boolean> {
      if (destroyed) {
        return Promise.reject(Error('MetricCanvas 工作台实例已销毁，不能再导航。'));
      }
      return instance.navigation.navigate(destination, navOptions);
    },
    canLeave(): boolean | Promise<boolean> {
      if (destroyed) {
        return true;
      }
      return instance.navigation.canLeave();
    },
    applyPage(detail: { pageId: string } | { previewJson: unknown }): void {
      if (destroyed) {
        throw Error('MetricCanvas 工作台实例已销毁，不能再应用页面通知。');
      }
      instance.applyPage(detail);
    },
    notifySavedDraft(draftId: string): void {
      if (destroyed) {
        throw Error('MetricCanvas 工作台实例已销毁，不能再接收草稿通知。');
      }
      instance.notifySavedDraft(draftId);
    },
    destroy(): Promise<void> {
      if (teardownPromise) {
        return teardownPromise;
      }
      destroyed = true;
      mountedContainers.delete(container);
      teardownPromise = (async (): Promise<void> => {
        try {
          await instance.destroy();
        } finally {
          releaseStylesheet();
        }
      })();
      return teardownPromise;
    },
  };

  mountedContainers.set(container, handle);
  return handle;
}
