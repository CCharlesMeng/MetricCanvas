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
} from './publishing/inline-parameter-publication';
import { createParameterInstanceSession, type ParameterInstancePort } from './publishing/parameter-instance';
import { previewParameterPage } from './publishing/preview-parameter-page';
import { type AuthoringPort, createAuthoringCoordinator } from './session/authoring-coordinator';
import { createIndexedAuthoringStorage } from './session/authoring-storage';
import type { DurableAuthoringState, StableSavePort } from './session/authoring-sync';
import { registerWorkbenchGuards } from './workbench-guards';
import { setupWorkbenchDialogueAndListeners } from './workbench-listeners';
import { registerWorkbenchShortcuts } from './workbench-shortcut-bindings';
import type { WorkbenchStore } from './workbench-store.svelte';

export { flushWorkbenchActiveInput, scrollComponentIntoView } from './workbench-dom';
export { CLOUD_NAVIGATION_NOTICE } from './workbench-guards';
export {
  isDraftTitleBound,
  type ParameterInstanceViewState,
  readDisplayTitle,
  readMetaTitle,
  readSelectedColumnCount,
  readSelectedFieldRows,
  readSelectedSpan,
  type SelectedFieldRow,
} from './workbench-store.svelte';

export interface WorkbenchMountContext {
  store: WorkbenchStore;
  taskUrl?: URL;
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
}) {
  const { taskUrl, readRuntimeConfig, authoringPort, readSavedDraft } = options;
  return createAuthoringCoordinator({
    manualSave: true,
    localTaskId:
      taskUrl?.searchParams.get('sessionId') ?? taskUrl?.searchParams.get('task') ?? undefined,
    storageTarget: () => {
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

export function readRuntimeIdentity(readRuntimeConfig: PlatformServices['session']['readConfig']) {
  return () => {
    const config = readRuntimeConfig();
    return { actorId: config?.operatorId ?? '', workspaceId: config?.workspaceId ?? '' };
  };
}

function refreshActiveTaskIfIdle(
  coordinator: ReturnType<typeof createAuthoringCoordinator>,
  taskUrl?: URL,
): void {
  const snapshot = coordinator.snapshot();
  const currentPageId =
    snapshot.ref?.pageId ??
    String(snapshot.draft?.pageDocument.id ?? taskUrl?.searchParams.get('page') ?? '');
  if (
    currentPageId &&
    !snapshot.loading &&
    !snapshot.dirty &&
    !snapshot.languageLocked &&
    !snapshot.sync?.pending
  ) {
    void coordinator.load(currentPageId, {
      refreshCurrent: !!snapshot.draft,
      resourceId: snapshot.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? undefined,
    });
  }
}

function setupRecoveryAndSync(ctx: WorkbenchMountContext, isDisposed: () => boolean): () => void {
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
  const enableSync = () => {
    if (syncEnabled || isDisposed()) return;
    syncEnabled = true;
    coordinator.enableAutoSync({
      storage: createIndexedAuthoringStorage<DurableAuthoringState>(),
      port: stableSavePort,
    });
  };
  const resume = async (targetPageId: string | null) => {
    if (isDisposed()) return;
    enableSync();
    if (!targetPageId || isDisposed()) return;
    await coordinator.load(targetPageId, {
      resourceId:
        (taskUrl ?? services.navigation.current()).searchParams.get('resource') ?? undefined,
      localOnly: !ctx.getActive(),
    });
  };
  if (languageRecoveryPort) {
    const recovery = createAuthoringLanguageRecovery({
      coordinator,
      port: languageRecoveryPort,
      identity: readRuntimeIdentity(services.session.readConfig),
      currentPageId: () => (taskUrl ?? services.navigation.current()).searchParams.get('page'),
      resume,
      protectSaved: enableSync,
    });
    store.languageRecovery = recovery;
    const unsubscribeRecovery = recovery.subscribe((value) => {
      if (!isDisposed()) store.recoveryState = value;
    });
    void recovery.check(pageId);
    onLanguageRecoveryReady?.(recovery);
    return () => {
      unsubscribeRecovery();
      recovery.dispose();
    };
  }
  const resumed = resume(pageId);
  store.activated = ctx.getActive();
  store.activateTask = () => {
    if (store.activated || isDisposed()) return;
    store.activated = true;
    void resumed.then(() => {
      if (!isDisposed()) refreshActiveTaskIfIdle(coordinator, taskUrl);
    });
  };
  return () => {
    store.activateTask = null;
  };
}

function setupInstanceAndPublication(
  ctx: WorkbenchMountContext,
  isDisposed: () => boolean,
): () => void {
  const {
    store,
    services,
    parameterInstancePort,
    parameterContextRef,
    onParameterInstanceReady,
    parameterSourcePort,
    publicationPort,
    humanConfirmation,
  } = ctx;
  const { coordinator } = store;
  const readConfig = services.session.readConfig;
  const dataGateway = services.workbenchGateway;
  const unsubscribes: Array<() => void> = [];

  if (parameterInstancePort && parameterContextRef) {
    const api = createParameterInstanceSession({
      port: parameterInstancePort,
      scope: () => {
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
    store.parameterInstance = api;
    unsubscribes.push(
      api.subscribe((value) => {
        if (!isDisposed()) store.instanceState = value;
      }),
    );
    onParameterInstanceReady?.(api);
  }
  if (publicationPort.available) {
    const pub = createAuthoringPublication({
      port: publicationPort,
      human: humanConfirmation,
      scope: coordinator.scope,
      synchronizedRef: coordinator.requireSynchronizedRef,
      identity: readRuntimeIdentity(readConfig),
    });
    store.publication = pub;
    unsubscribes.push(
      pub.subscribe((value) => {
        if (!isDisposed()) store.publicationBusy = value.phase === 'busy' || value.phase === 'unknown';
      }),
    );
  }
  if (parameterSourcePort) {
    store.parameterReview = createInlineParameterPublication({
      readVerifiedSource: (baseline) => parameterSourcePort.readVerifiedSource(baseline),
      sourceKey: () =>
        canonicalizeJson({
          ref: coordinator.requireSynchronizedRef(),
          scope: coordinator.scope(),
        }),
      preview: (document, signal) => {
        if (!dataGateway) throw Error('查询网关尚未接入');
        return previewParameterPage(document, dataGateway, signal);
      },
      save: async (document, key, selected) => {
        await coordinator.publishTemplate(document, key, selected);
        return { status: 'queued' };
      },
    });
  }
  unsubscribes.push(
    coordinator.subscribe((snapshot) => {
      if (isDisposed()) return;
      store.authoring = snapshot;
      store.publication?.invalidate();
      store.parameterReview?.invalidate();
      store.parameterInstance?.invalidate();
    }),
  );
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    store.publication?.dispose();
    store.parameterReview?.dispose();
    store.parameterInstance?.dispose();
  };
}

export function mountWorkbenchSession(ctx: WorkbenchMountContext): () => void {
  let disposed = false;
  const isDisposed = () => disposed;
  const cleanups = [
    registerWorkbenchGuards(ctx, isDisposed),
    setupRecoveryAndSync(ctx, isDisposed),
    setupInstanceAndPublication(ctx, isDisposed),
    setupWorkbenchDialogueAndListeners(ctx, isDisposed),
    registerWorkbenchShortcuts(ctx, isDisposed),
  ];
  return () => {
    if (disposed) return;
    disposed = true;
    for (let index = cleanups.length - 1; index >= 0; index -= 1) {
      cleanups[index]!();
    }
    ctx.store.coordinator.dispose();
  };
}
