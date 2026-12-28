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
  getTaskUrl?: () => URL | undefined;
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

function resolveMountTaskUrl(ctx: WorkbenchMountContext): URL {
  return ctx.getTaskUrl?.() ?? ctx.taskUrl ?? ctx.services.navigation.current();
}

function setupRecoveryAndSync(ctx: WorkbenchMountContext, { isDisposed }: WorkbenchLifetime): void {
  const { store, stableSavePort } = ctx;
  const { coordinator } = store;
  const initialUrl = resolveMountTaskUrl(ctx);
  const targetPageId = initialUrl.searchParams.get('page');
  const targetResourceId = initialUrl.searchParams.get('resource') ?? undefined;
  coordinator.enableAutoSync({
    storage: createIndexedAuthoringStorage<DurableAuthoringState>(),
    port: stableSavePort,
  });
  if ((targetPageId || targetResourceId) && !isDisposed()) {
    void coordinator.load(targetPageId ?? '', {
      resourceId: targetResourceId,
    });
  }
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
