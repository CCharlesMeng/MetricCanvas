import { canonicalizeJson } from '@metriccanvas/page';
import { tick } from 'svelte';
import {
  type DialogueAdapter,
  listenForSavedDrafts,
  type ReadSavedDraft,
  unavailableDraftReader,
} from '../dialogue/port';
import { resolvePlatformRoute } from '../integration/routes';
import type { PlatformServices } from '../integration/services';
import { listenForApplyPage } from './ai-bridge/apply-page';
import { createWorkingCopyAgent } from './ai-bridge/working-copy-agent';
import { type AuthoringPort, createAuthoringCoordinator } from './session/authoring-coordinator';
import { createAuthoringLanguage, type LanguagePort } from './ai-bridge/authoring-language';
import {
  createAuthoringLanguageRecovery,
  type TrustedLanguageRecoveryPort,
} from './ai-bridge/authoring-language-recovery';
import {
  createAuthoringPublication,
  type HumanConfirmationPort,
  type PublicationPort,
} from './publishing/authoring-publication';
import type { DurableAuthoringState, StableSavePort } from './session/authoring-sync';
import {
  createInlineParameterPublication,
  type ParameterSourcePort,
} from './publishing/inline-parameter-publication';
import { createParameterInstanceSession, type ParameterInstancePort } from './publishing/parameter-instance';
import { previewParameterPage } from './publishing/preview-parameter-page';
import { createIndexedAuthoringStorage } from './session/authoring-storage';
import {
  isWorkbenchHistoryShortcutBlocked,
  resolveWorkbenchShortcut,
} from './workbench-shortcuts';
import type { WorkbenchStore } from './workbench-store.svelte';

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

export const CLOUD_NAVIGATION_NOTICE = 'AI 正在处理当前页面，请等待本轮完成后再切换。';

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

export function flushWorkbenchActiveInput(
  store: Pick<WorkbenchStore, 'workbenchElement' | 'flushingInput'>,
  options: { trackFlushing?: boolean; blur?: boolean } = {},
) {
  const input = document.activeElement;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
  if (!store.workbenchElement?.contains(input)) return;
  if (options.trackFlushing) store.flushingInput = true;
  try {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (options.blur) input.blur();
  } finally {
    if (options.trackFlushing) store.flushingInput = false;
  }
}

export function scrollComponentIntoView(
  store: Pick<WorkbenchStore, 'workbenchElement' | 'selectedComponent'>,
  componentId: string,
) {
  void tick().then(() => {
    const selected = store.selectedComponent;
    if (selected?.componentId !== componentId) return;
    const cells = store.workbenchElement?.querySelectorAll<HTMLElement>('[data-component]');
    const cell = Array.from(cells ?? []).find(
      (node) => node.getAttribute('data-component') === `${selected.sectionId}/${componentId}`,
    );
    cell?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  });
}

function hasUnsavedWorkbenchWork(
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

function canNavigateDuringCloudAgent(ctx: WorkbenchMountContext, destination: URL): boolean {
  const { store, services, taskUrl } = ctx;
  const state = store.coordinator.snapshot();
  if (!store.cloudAgent || !state.languageLocked) return true;
  const route = resolvePlatformRoute(destination, services.navigation.base).route;
  return (
    route.kind === 'create' &&
    route.sessionId === taskUrl?.searchParams.get('sessionId') &&
    route.pageId === String(state.draft?.pageDocument.id ?? '')
  );
}

function registerNavigationAndSessionGuards(ctx: WorkbenchMountContext): () => void {
  const { store, services, taskUrl } = ctx;
  const { coordinator } = store;
  const stopWork = services.workSession.register(taskUrl?.href ?? crypto.randomUUID(), () => {
    const value = coordinator.snapshot();
    return {
      pageId:
        value.ref?.pageId ??
        (String(value.draft?.pageDocument.id ?? taskUrl?.searchParams.get('page') ?? '') || null),
      resourceId: value.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? null,
      busy: value.loading || value.dirty || value.languageLocked || (value.sync?.pending ?? 0) > 0,
    };
  });
  const stopInvalidation = services.session.onInvalidate(() => coordinator.dispose());
  const stopGuard = services.navigation.registerGuard(
    (destination) => {
      if (!destination) {
        return (
          !hasUnsavedWorkbenchWork(coordinator) ||
          window.confirm('当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？')
        );
      }
      if (!canNavigateDuringCloudAgent(ctx, destination)) {
        store.editError = CLOUD_NAVIGATION_NOTICE;
        return false;
      }
      flushWorkbenchActiveInput(store, { blur: true });
      if (!hasUnsavedWorkbenchWork(coordinator)) return true;
      return (async () => {
        const protectedWork = await coordinator.protect();
        if (protectedWork) return true;
        return window.confirm('当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？');
      })();
    },
    () =>
      hasUnsavedWorkbenchWork(coordinator) &&
      coordinator.snapshot().sync?.protection !== 'protected',
  );
  coordinator.setOnline(navigator.onLine);
  const online = () => coordinator.setOnline(true);
  const offline = () => coordinator.setOnline(false);
  window.addEventListener('online', online);
  window.addEventListener('offline', offline);
  return () => {
    stopWork();
    stopGuard();
    stopInvalidation();
    window.removeEventListener('online', online);
    window.removeEventListener('offline', offline);
  };
}

function setupRecoveryAndSync(ctx: WorkbenchMountContext): () => void {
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
    if (syncEnabled) return;
    syncEnabled = true;
    coordinator.enableAutoSync({
      storage: createIndexedAuthoringStorage<DurableAuthoringState>(),
      port: stableSavePort,
    });
  };
  const resume = async (targetPageId: string | null) => {
    enableSync();
    if (!targetPageId) return;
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
    recovery.subscribe((value) => {
      store.recoveryState = value;
    });
    void recovery.check(pageId);
    onLanguageRecoveryReady?.(recovery);
    return () => recovery.dispose();
  }
  const resumed = resume(pageId);
  store.activated = ctx.getActive();
  store.activateTask = () => {
    if (store.activated) return;
    store.activated = true;
    void resumed.then(() => {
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
          resourceId:
            snapshot.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? undefined,
        });
      }
    });
  };
  return () => {};
}

function setupInstanceAndPublication(ctx: WorkbenchMountContext): () => void {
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
    api.subscribe((value) => {
      store.instanceState = value;
    });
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
    pub.subscribe((value) => {
      store.publicationBusy = value.phase === 'busy' || value.phase === 'unknown';
    });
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
  const unsubscribe = coordinator.subscribe((snapshot) => {
    store.authoring = snapshot;
    store.publication?.invalidate();
    store.parameterReview?.invalidate();
    store.parameterInstance?.invalidate();
  });
  return () => {
    store.publication?.dispose();
    store.parameterReview?.dispose();
    store.parameterInstance?.dispose();
    unsubscribe();
  };
}

function setupDialogueAndWindowListeners(ctx: WorkbenchMountContext): () => void {
  const {
    store,
    services,
    authoringPort,
    dialogueAdapter,
    taskUrl,
    languagePort,
    onLanguageReady,
    languageRecoveryPort,
  } = ctx;
  const { coordinator } = store;
  const readConfig = services.session.readConfig;
  const cloudPort = dialogueAdapter.agent;
  const cloudSessionId = taskUrl?.searchParams.get('sessionId');
  let cloudAgent: ReturnType<typeof createWorkingCopyAgent> | null = null;
  let language: ReturnType<typeof createAuthoringLanguage> | null = null;

  if (cloudPort && cloudSessionId) {
    cloudAgent = createWorkingCopyAgent({
      coordinator,
      port: cloudPort,
      sessionId: cloudSessionId,
      flushInput: () => flushWorkbenchActiveInput(store, { trackFlushing: true }),
      beforeStart: async () => flushWorkbenchActiveInput(store, { trackFlushing: true }),
      readPage: (pageId, signal) => authoringPort.getLatest(pageId, signal),
    });
    store.cloudAgent = cloudAgent;
    cloudAgent.subscribe((value) => {
      store.cloudState = value;
      if (
        (value.phase === 'completed' || value.phase === 'failed') &&
        store.editError === CLOUD_NAVIGATION_NOTICE
      ) {
        store.editError = '';
      }
    });
    store.dialogueContext = {
      sessionId: cloudSessionId,
      submit: (question) =>
        cloudAgent!.start(question, coordinator.snapshot().draft ? 'adjust' : 'create'),
    };
  }
  if (languagePort && !cloudPort) {
    language = createAuthoringLanguage({
      coordinator,
      port: languagePort,
      target: window,
      selection: () => {
        const doc = store.currentDocument;
        const selected = store.selectedComponent;
        return doc && selected
          ? { pageId: String(doc.id), componentId: selected.componentId }
          : null;
      },
      flushPendingInput: () =>
        flushWorkbenchActiveInput(store, { trackFlushing: true, blur: true }),
      identity: readRuntimeIdentity(readConfig),
    });
    store.language = language;
    language.subscribe((value) => {
      store.languageState = value;
    });
    onLanguageReady?.(language);
  }
  const captureIdentity = () => {
    const config = readConfig();
    return JSON.stringify([config?.operatorId, config?.workspaceId]);
  };
  const stopSaved =
    languagePort || cloudPort
      ? () => {}
      : listenForSavedDrafts({
          target: window,
          read: coordinator.readSavedDraft,
          captureIdentity,
          captureScope: coordinator.scope,
          onpage: (draft) => {
            const accepted = coordinator.acceptSavedDraft(draft);
            if (accepted) {
              store.previewOpen = false;
              store.saveError = '';
              store.relocateSelection();
            }
            return accepted;
          },
          onerror: (message) => {
            store.saveError = message;
          },
        });
  const stopApplyPage = listenForApplyPage({
    target: window,
    captureIdentity,
    onpreview: (previewJson) => {
      if (!ctx.getActive()) return;
      if (cloudAgent) return cloudAgent.applyPreview(previewJson);
      if (languagePort || store.publicationBusy || languageRecoveryPort) {
        store.saveError = '当前受控操作尚未完成，暂不能应用页面通知。';
        return;
      }
      if (coordinator.applyPreview(previewJson)) {
        store.previewOpen = false;
        store.saveError = '';
        store.editError = '';
        store.relocateSelection();
      }
    },
    onapply: async (pageId) => {
      if (!ctx.getActive()) return;
      if (cloudAgent) {
        await cloudAgent.applyPage(pageId);
        return;
      }
      if (languagePort || store.publicationBusy || languageRecoveryPort) {
        store.saveError = '当前受控操作尚未完成，暂不能应用页面通知。';
        return;
      }
      store.saveError = '';
      await coordinator.load(pageId, { refreshCurrent: true });
      if (!coordinator.snapshot().error) {
        store.previewOpen = false;
        store.relocateSelection();
      }
    },
    onerror: (message) => {
      store.saveError = message;
    },
  });
  return () => {
    stopApplyPage();
    stopSaved();
    cloudAgent?.dispose();
    language?.dispose();
  };
}

async function runHistoryShortcutAction(store: WorkbenchStore, action: 'undo' | 'redo'): Promise<void> {
  try {
    if (action === 'undo') await store.coordinator.undo();
    else await store.coordinator.redo();
    store.relocateSelection();
    store.editError = '';
  } catch (error) {
    store.editError = error instanceof Error ? error.message : String(error);
  }
}

async function runSaveShortcutAction(store: WorkbenchStore): Promise<void> {
  if (store.cloudAgent) {
    await store.cloudAgent.start('确认保存当前页面元数据。', 'confirm-save');
    return;
  }
  if (!store.currentDocument || !store.pageModel || store.saveBlocked) return;
  flushWorkbenchActiveInput(store);
  if (!store.authoring.dirty || store.authoring.sync?.phase === 'saving') return;
  store.saveError = '';
  try {
    await store.coordinator.save();
  } catch (error) {
    store.saveError = error instanceof Error ? error.message : String(error);
  }
}

function registerHistoryShortcuts(ctx: WorkbenchMountContext): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const action = resolveWorkbenchShortcut(
      event,
      isWorkbenchHistoryShortcutBlocked(ctx.store, ctx.getActive()),
    );
    if (!action) return;
    if (action === 'save') {
      event.preventDefault();
      void runSaveShortcutAction(ctx.store);
      return;
    }
    if (action === 'deselect') {
      if (ctx.store.mobilePanel) {
        event.preventDefault();
        ctx.store.closeMobilePanel();
      } else if (ctx.store.selectedComponent) {
        event.preventDefault();
        ctx.store.selectedComponent = null;
      }
      return;
    }
    const sync = ctx.store.authoring.sync;
    if (action === 'undo' && !sync?.canUndo) return;
    if (action === 'redo' && !sync?.canRedo) return;
    event.preventDefault();
    void runHistoryShortcutAction(ctx.store, action);
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

export function mountWorkbenchSession(ctx: WorkbenchMountContext): () => void {
  const cleanups = [
    registerNavigationAndSessionGuards(ctx),
    setupRecoveryAndSync(ctx),
    setupInstanceAndPublication(ctx),
    setupDialogueAndWindowListeners(ctx),
    registerHistoryShortcuts(ctx),
  ];
  return () => {
    for (const cleanup of cleanups) cleanup();
    ctx.store.coordinator.dispose();
  };
}
