import { emitPlatformDiagnostic } from '../platform-diagnostics';

export interface WorkbenchInstanceScope {
  isActive: () => boolean;
  getContainer: () => HTMLElement | undefined;
}

const activeInstances = new Set<WorkbenchInstanceScope>();
const targetedEvents = new WeakSet<Event>();
const warnedAmbiguousEvents = new WeakSet<Event>();

export function registerWorkbenchInstance(scope: WorkbenchInstanceScope): () => void {
  activeInstances.add(scope);
  return (): void => {
    activeInstances.delete(scope);
  };
}

export function countActiveWorkbenchInstances(): number {
  let count = 0;
  for (const instance of activeInstances) {
    if (instance.isActive()) {
      count += 1;
    }
  }
  return count;
}

export function markTargetedWorkbenchEvent(event: Event): void {
  targetedEvents.add(event);
}

export function isTargetedWorkbenchEvent(event: Event): boolean {
  return targetedEvents.has(event);
}

/**
 * Global window notifications remain 100% compatible for single-instance hosts.
 * When multiple active workbench instances coexist in the same window, refuse
 * ambiguous broadcasts to prevent cross-instance state corruption.
 */
export function canAcceptWindowWorkbenchEvent(
  isActive: () => boolean,
  event: Event,
  eventName: string,
): boolean {
  if (!isActive() || targetedEvents.has(event)) {
    return false;
  }
  const activeCount = countActiveWorkbenchInstances();
  if (activeCount <= 1) {
    return true;
  }
  if (!warnedAmbiguousEvents.has(event)) {
    warnedAmbiguousEvents.add(event);
    emitPlatformDiagnostic('warn', '[MetricCanvas][AMBIGUOUS_WORKBENCH_EVENT]', {
      event: eventName,
      activeInstances: activeCount,
      message:
        '当前窗口存在多个活跃工作台实例，已拒绝无明确目标实例的 window 广播通知；请改用实例句柄或容器定向分发。',
    });
  }
  return false;
}

function containerContainsNode(node: unknown, container?: HTMLElement): boolean {
  if (!container || typeof container.contains !== 'function') {
    return false;
  }
  if (!node || typeof node !== 'object') {
    return false;
  }
  try {
    return container.contains(node as Node);
  } catch {
    return false;
  }
}

/**
 * Keyboard shortcuts run when the workbench is active and either its container
 * holds the event target / focused element, or it is the sole active instance.
 */
export function canHandleWorkbenchShortcut(
  scope: WorkbenchInstanceScope,
  event: KeyboardEvent,
): boolean {
  if (!scope.isActive()) {
    return false;
  }
  const container = scope.getContainer();
  const activeElement = typeof document !== 'undefined' ? document.activeElement : null;
  if (
    containerContainsNode(event.target, container) ||
    containerContainsNode(activeElement, container)
  ) {
    return true;
  }
  return countActiveWorkbenchInstances() <= 1;
}
