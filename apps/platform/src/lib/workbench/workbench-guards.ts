import type { WorkbenchLifetime } from './workbench-lifetime';
import { resolvePlatformRoute } from '../integration/routes';
import type { PlatformServices } from '../integration/services';
import type { createAuthoringCoordinator } from './session/authoring-coordinator';
import { flushWorkbenchActiveInput } from './workbench-dom';
import type { WorkbenchStore } from './workbench-store.svelte';

export const CLOUD_NAVIGATION_NOTICE = 'AI 正在处理当前页面，请等待本轮完成后再切换。';
export const UNSAVED_LEAVE_CONFIRM_MESSAGE =
  '当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？';

export interface WorkbenchGuardContext {
  store: WorkbenchStore;
  taskUrl?: URL;
  services: PlatformServices;
  getActive?: () => boolean;
}

export function hasUnsavedWorkbenchWork(
  coordinator: ReturnType<typeof createAuthoringCoordinator>,
): boolean {
  const current = coordinator.snapshot();
  return (
    current.dirty ||
    (current.sync?.pending ?? 0) > 0 ||
    current.save?.status === 'pending' ||
    current.save?.status === 'unknown' ||
    current.languageLocked
  );
}

export function canNavigateDuringCloudAgent(ctx: WorkbenchGuardContext, destination: URL): boolean {
  const { store, services, taskUrl } = ctx;
  const state = store.coordinator.snapshot();
  if (!store.cloudAgent || !state.languageLocked) {
    return true;
  }
  const route = resolvePlatformRoute(destination, services.navigation.base).route;
  if (route.kind !== 'create' || route.sessionId !== taskUrl?.searchParams.get('sessionId')) {
    return false;
  }
  if (route.resourceId && state.ref?.resourceId) {
    return route.resourceId === state.ref.resourceId;
  }
  return route.pageId === String(state.draft?.pageDocument.id ?? '');
}

function readWorkSessionStatus(
  store: WorkbenchStore,
  taskUrl?: URL,
): { pageId: string | null; resourceId: string | null; busy: boolean } {
  const value = store.coordinator.snapshot();
  const fallbackPageId = String(value.draft?.pageDocument.id ?? taskUrl?.searchParams.get('page') ?? '');
  return {
    pageId: value.ref?.pageId ?? (fallbackPageId || null),
    resourceId: value.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? null,
    busy:
      !store.removed &&
      (value.loading || value.dirty || value.languageLocked || (value.sync?.pending ?? 0) > 0),
  };
}

function createLeaveGuard(
  ctx: WorkbenchGuardContext,
  isDisposed: () => boolean,
): (destination?: URL) => boolean | Promise<boolean> {
  const { store } = ctx;
  const { coordinator } = store;
  let checking = false;

  async function checkUnsaved(protect: boolean): Promise<boolean> {
    const scope = coordinator.scope();
    checking = true;
    try {
      if (protect) {
        const protectedWork = await coordinator.protect();
        if (store.confirmationsClosed || coordinator.scope() !== scope) {
          return false;
        }
        if (protectedWork) {
          return true;
        }
      }
      const accepted = await store.confirmations.request(store, 'leave', UNSAVED_LEAVE_CONFIRM_MESSAGE);
      return accepted && !store.confirmationsClosed && coordinator.scope() === scope;
    } finally {
      checking = false;
    }
  }

  return (destination): boolean | Promise<boolean> => {
    if (isDisposed() || store.removed) {
      return true;
    }
    if (destination !== undefined && ctx.getActive && !ctx.getActive()) {
      return true;
    }
    if (checking || store.confirmationsClosed || store.confirmations.pending !== null) {
      return false;
    }
    if (destination !== undefined && !canNavigateDuringCloudAgent(ctx, destination)) {
      store.editError = CLOUD_NAVIGATION_NOTICE;
      return false;
    }
    flushWorkbenchActiveInput(store, { blur: 'restore' });
    if (!hasUnsavedWorkbenchWork(coordinator)) {
      return true;
    }
    return checkUnsaved(destination !== undefined);
  };
}

export function registerWorkbenchGuards(
  ctx: WorkbenchGuardContext,
  { isDisposed, defer }: WorkbenchLifetime,
): void {
  const { store, services, taskUrl } = ctx;
  const { coordinator } = store;
  defer((): void => store.closeConfirmations());
  const stopWork = services.workSession.register(
    taskUrl?.href ?? crypto.randomUUID(),
    (): ReturnType<typeof readWorkSessionStatus> => readWorkSessionStatus(store, taskUrl),
  );
  defer(stopWork);
  const stopInvalidation = services.session.onInvalidate((): void => {
    if (!isDisposed()) {
      store.closeConfirmations();
      coordinator.dispose();
    }
  });
  defer(stopInvalidation);
  const stopGuard = services.navigation.registerGuard(
    createLeaveGuard(ctx, isDisposed),
    (): boolean =>
      !isDisposed() &&
      !store.removed &&
      hasUnsavedWorkbenchWork(coordinator) &&
      coordinator.snapshot().sync?.protection !== 'protected',
  );
  defer(stopGuard);
  coordinator.setOnline(navigator.onLine);
  const online = (): void => {
    if (!isDisposed()) {
      coordinator.setOnline(true);
    }
  };
  const offline = (): void => {
    if (!isDisposed()) {
      coordinator.setOnline(false);
    }
  };
  window.addEventListener('online', online);
  defer((): void => window.removeEventListener('online', online));
  window.addEventListener('offline', offline);
  defer((): void => window.removeEventListener('offline', offline));
}
