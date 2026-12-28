import {
  type DialogueAdapter,
  type ReadSavedDraft,
  unavailableDraftReader,
} from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import type { createAuthoringLanguage, LanguagePort } from './ai-bridge/authoring-language';
import { type AuthoringPort, createAuthoringCoordinator } from './session/authoring-coordinator';
import { createIndexedAuthoringStorage } from './session/authoring-storage';
import type { DurableAuthoringState, StableSavePort } from './session/authoring-sync';
import { startWorkbenchAutoSave } from './workbench-autosave';
import { registerWorkbenchGuards } from './workbench-guards';
import { registerWorkbenchInstance } from './workbench-instance-scope';
import { installWorkbench, type WorkbenchLifetime } from './workbench-lifetime';
import { setupWorkbenchDialogueAndListeners } from './workbench-listeners';
import { registerWorkbenchShortcuts } from './workbench-shortcut-bindings';
import type { WorkbenchStore } from './workbench-store.svelte';

interface WorkbenchIdentity {
  actorId: string;
  workspaceId: string;
}

export interface WorkbenchMountContext {
  store: WorkbenchStore;
  taskUrl?: URL;
  eventTarget?: EventTarget;
  services: PlatformServices;
  authoringPort: AuthoringPort;
  stableSavePort: StableSavePort;
  dialogueAdapter: DialogueAdapter;
  languagePort?: LanguagePort;
  onLanguageReady?: (api: ReturnType<typeof createAuthoringLanguage>) => void;
  getActive: () => boolean;
}

export function buildWorkbenchCoordinator(options: {
  taskUrl?: URL;
  readRuntimeConfig: PlatformServices['session']['readConfig'];
  authoringPort: AuthoringPort;
  readSavedDraft?: ReadSavedDraft;
}): ReturnType<typeof createAuthoringCoordinator> {
  const { taskUrl, readRuntimeConfig, authoringPort, readSavedDraft } = options;
  return createAuthoringCoordinator({
    manualSave: true,
    localTaskId:
      taskUrl?.searchParams.get('sessionId') ?? taskUrl?.searchParams.get('task') ?? undefined,
    storageTarget: (): string => {
      const config = readRuntimeConfig();
      return JSON.stringify([config?.pageMetadataBaseUrl, config?.dqeEndpoint]);
    },
    port: {
      ...authoringPort,
      capabilities: {
        ...authoringPort.capabilities,
        exactDraftRead: !!readSavedDraft || authoringPort.capabilities.exactDraftRead,
      },
      readSavedDraft: readSavedDraft ?? authoringPort.readSavedDraft ?? unavailableDraftReader,
    },
    identity: readRuntimeIdentity(readRuntimeConfig),
  });
}

export function readRuntimeIdentity(
  readRuntimeConfig: PlatformServices['session']['readConfig'],
): () => WorkbenchIdentity {
  return (): WorkbenchIdentity => {
    const config = readRuntimeConfig();
    const actorId = config?.operatorId?.trim() ?? '';
    const workspaceId = config?.workspaceId?.trim() ?? '';
    return {
      actorId: actorId.length > 0 ? actorId : 'anonymous',
      workspaceId: workspaceId.length > 0 ? workspaceId : 'default',
    };
  };
}

function canRefreshActiveTask(
  currentPageId: string,
  snapshot: ReturnType<ReturnType<typeof createAuthoringCoordinator>['snapshot']>,
  resourceId?: string,
): boolean {
  const hasTarget = Boolean(currentPageId || resourceId);
  if (!hasTarget || snapshot.loading || snapshot.dirty) {
    return false;
  }
  return !snapshot.languageLocked && !snapshot.sync?.pending;
}

function refreshActiveTaskIfIdle(
  coordinator: ReturnType<typeof createAuthoringCoordinator>,
  taskUrl?: URL,
): void {
  const snapshot = coordinator.snapshot();
  const currentPageId =
    snapshot.ref?.pageId ??
    String(snapshot.draft?.pageDocument.id ?? taskUrl?.searchParams.get('page') ?? '');
  const resourceId = snapshot.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? undefined;
  if (canRefreshActiveTask(currentPageId, snapshot, resourceId)) {
    void coordinator.load(currentPageId, {
      refreshCurrent: !!snapshot.draft,
      resourceId,
    });
  }
}

function setupRecoveryAndSync(
  ctx: WorkbenchMountContext,
  { isDisposed, defer }: WorkbenchLifetime,
): void {
  const { store, services, taskUrl, stableSavePort } = ctx;
  const { coordinator } = store;
  const pageId = (taskUrl ?? services.navigation.current()).searchParams.get('page');
  let syncEnabled = false;
  const enableSync = (): void => {
    if (syncEnabled || isDisposed()) {
      return;
    }
    syncEnabled = true;
    coordinator.enableAutoSync({
      storage: createIndexedAuthoringStorage<DurableAuthoringState>(),
      port: stableSavePort,
    });
  };
  const resume = async (targetPageId: string | null): Promise<void> => {
    if (isDisposed()) {
      return;
    }
    enableSync();
    const targetResourceId =
      (taskUrl ?? services.navigation.current()).searchParams.get('resource') ?? undefined;
    if ((!targetPageId && !targetResourceId) || isDisposed()) {
      return;
    }
    await coordinator.load(targetPageId ?? '', {
      resourceId: targetResourceId,
      localOnly: !ctx.getActive(),
    });
  };
  const resumed = resume(pageId);
  store.activated = ctx.getActive();
  store.activateTask = (): void => {
    if (store.activated || isDisposed()) {
      return;
    }
    store.activated = true;
    void resumed.then((): void => {
      if (!isDisposed()) {
        refreshActiveTaskIfIdle(coordinator, taskUrl);
      }
    });
  };
  defer((): void => {
    store.activateTask = null;
  });
}

function subscribeCoordinatorSnapshot(
  ctx: WorkbenchMountContext,
  lifetime: WorkbenchLifetime,
): void {
  const { store } = ctx;
  lifetime.defer(
    store.coordinator.subscribe((snapshot): void => {
      if (lifetime.isDisposed()) {
        return;
      }
      store.authoring = snapshot;
    }),
  );
}

export function mountWorkbenchSession(ctx: WorkbenchMountContext): () => void {
  return installWorkbench((lifetime): void => {
    const { coordinator } = ctx.store;
    const getContainer = (): HTMLElement | undefined =>
      ctx.store.workbenchElement ?? ctx.services.container ?? undefined;
    lifetime.defer((): void => coordinator.dispose());
    lifetime.defer(
      registerWorkbenchInstance({
        isActive: (): boolean => !lifetime.isDisposed() && ctx.getActive(),
        getContainer,
      }),
    );
    registerWorkbenchGuards(ctx, lifetime);
    setupRecoveryAndSync(ctx, lifetime);
    subscribeCoordinatorSnapshot(ctx, lifetime);
    setupWorkbenchDialogueAndListeners(
      ctx,
      lifetime,
      readRuntimeIdentity(ctx.services.session.readConfig),
    );
    lifetime.defer(
      startWorkbenchAutoSave({
        store: ctx.store,
        stableSavePort: ctx.stableSavePort,
        isDisposed: lifetime.isDisposed,
        getActive: ctx.getActive,
      }),
    );
    lifetime.defer(
      registerWorkbenchShortcuts(
        {
          store: ctx.store,
          getActive: ctx.getActive,
          getContainer,
        },
        lifetime.isDisposed,
      ),
    );
  });
}
