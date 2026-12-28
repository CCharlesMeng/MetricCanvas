import { canonicalizeJson } from '@metriccanvas/page';
import {
  type DialogueAdapter,
  type ReadSavedDraft,
  unavailableDraftReader,
} from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import type { createAuthoringLanguage, LanguagePort } from './ai-bridge/authoring-language';
import {
  createAuthoringLanguageRecovery,
  type TrustedLanguageRecoveryPort,
} from './ai-bridge/authoring-language-recovery';
import {
  createAuthoringPublication,
  type HumanConfirmationPort,
  type PublicationPort,
} from './publishing/authoring-publication';
import {
  createInlineParameterPublication,
  type ParameterSourcePort,
  type VerifiedParameterSource,
} from './publishing/inline-parameter-publication';
import {
  createParameterInstanceSession,
  type ParameterInstancePort,
} from './publishing/parameter-instance';
import { previewParameterPage } from './publishing/preview-parameter-page';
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
  languageRecoveryPort?: TrustedLanguageRecoveryPort;
  onLanguageRecoveryReady?: (api: ReturnType<typeof createAuthoringLanguageRecovery>) => void;
  parameterInstancePort?: ParameterInstancePort;
  parameterContextRef?: () => string;
  onParameterInstanceReady?: (api: ReturnType<typeof createParameterInstanceSession>) => void;
  parameterSourcePort?: ParameterSourcePort;
  publicationPort: PublicationPort;
  humanConfirmation: HumanConfirmationPort;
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
  const {
    store,
    services,
    taskUrl,
    stableSavePort,
    languageRecoveryPort,
    onLanguageRecoveryReady,
  } = ctx;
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
  if (languageRecoveryPort) {
    const recovery = createAuthoringLanguageRecovery({
      coordinator,
      port: languageRecoveryPort,
      identity: readRuntimeIdentity(services.session.readConfig),
      currentPageId: (): string | null =>
        (taskUrl ?? services.navigation.current()).searchParams.get('page'),
      resume,
      protectSaved: enableSync,
    });
    defer((): void => recovery.dispose());
    store.languageRecovery = recovery;
    const unsubscribeRecovery = recovery.subscribe((value): void => {
      if (!isDisposed()) {
        store.recoveryState = value;
      }
    });
    defer(unsubscribeRecovery);
    void recovery.check(pageId);
    onLanguageRecoveryReady?.(recovery);
    return;
  }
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

function setupParameterInstance(
  ctx: WorkbenchMountContext,
  { isDisposed, defer }: WorkbenchLifetime,
): void {
  const { store, services, parameterInstancePort, parameterContextRef, onParameterInstanceReady } =
    ctx;
  if (!parameterInstancePort || !parameterContextRef) {
    return;
  }
  const { coordinator } = store;
  const readConfig = services.session.readConfig;
  const api = createParameterInstanceSession({
    port: parameterInstancePort,
    scope: (): {
      contextRef: string;
      actorId: string;
      workspaceId: string;
      pageId: string;
      sourceKey: string;
    } => {
      const config = readConfig();
      const snapshot = coordinator.snapshot();
      const instancePageId = snapshot.ref?.pageId ?? snapshot.draft?.pageDocument.id;
      return {
        contextRef: parameterContextRef(),
        actorId: config?.operatorId ?? '',
        workspaceId: config?.workspaceId ?? '',
        pageId: typeof instancePageId === 'string' ? instancePageId : '',
        sourceKey: canonicalizeJson({
          scope: coordinator.scope(),
          ref: snapshot.ref,
          draft: snapshot.draft?.pageDocument,
        }),
      };
    },
  });
  defer((): void => api.dispose());
  store.parameterInstance = api;
  defer(
    api.subscribe((value): void => {
      if (!isDisposed()) {
        store.instanceState = value;
      }
    }),
  );
  onParameterInstanceReady?.(api);
}

function setupPublication(
  ctx: WorkbenchMountContext,
  { isDisposed, defer }: WorkbenchLifetime,
): void {
  const { store, services, publicationPort, humanConfirmation } = ctx;
  if (!publicationPort.available) {
    return;
  }
  const { coordinator } = store;
  const pub = createAuthoringPublication({
    port: publicationPort,
    human: humanConfirmation,
    scope: coordinator.scope,
    synchronizedRef: coordinator.requireSynchronizedRef,
    identity: readRuntimeIdentity(services.session.readConfig),
  });
  defer((): void => pub.dispose());
  store.publication = pub;
  defer(
    pub.subscribe((value): void => {
      if (!isDisposed()) {
        store.publicationBusy = value.phase === 'busy' || value.phase === 'unknown';
      }
    }),
  );
}

function setupParameterReview(ctx: WorkbenchMountContext, { defer }: WorkbenchLifetime): void {
  const { store, services, parameterSourcePort } = ctx;
  if (!parameterSourcePort) {
    return;
  }
  const { coordinator } = store;
  const dataGateway = services.workbenchGateway;
  const review = createInlineParameterPublication({
    readVerifiedSource: (baseline): Promise<VerifiedParameterSource> =>
      parameterSourcePort.readVerifiedSource(baseline),
    sourceKey: (): string =>
      canonicalizeJson({
        ref: coordinator.requireSynchronizedRef(),
        scope: coordinator.scope(),
      }),
    preview: (document, signal): Promise<unknown> => {
      if (!dataGateway) {
        throw Error('查询网关尚未接入');
      }
      return previewParameterPage(document, dataGateway, signal);
    },
    save: async (document, key, selected): Promise<{ status: 'queued' }> => {
      await coordinator.publishTemplate(document, key, selected);
      return { status: 'queued' };
    },
  });
  defer((): void => review.dispose());
  store.parameterReview = review;
}

function setupInstanceAndPublication(
  ctx: WorkbenchMountContext,
  lifetime: WorkbenchLifetime,
): void {
  setupParameterInstance(ctx, lifetime);
  setupPublication(ctx, lifetime);
  setupParameterReview(ctx, lifetime);
  const { store } = ctx;
  lifetime.defer(
    store.coordinator.subscribe((snapshot): void => {
      if (lifetime.isDisposed()) {
        return;
      }
      store.authoring = snapshot;
      store.publication?.invalidate();
      store.parameterReview?.invalidate();
      store.parameterInstance?.invalidate();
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
    setupInstanceAndPublication(ctx, lifetime);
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
