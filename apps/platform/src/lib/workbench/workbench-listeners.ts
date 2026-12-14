import { type DialogueAdapter, listenForSavedDrafts } from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import { listenForApplyPage } from './ai-bridge/apply-page';
import { createAuthoringLanguage, type LanguagePort } from './ai-bridge/authoring-language';
import type { TrustedLanguageRecoveryPort } from './ai-bridge/authoring-language-recovery';
import { createWorkingCopyAgent } from './ai-bridge/working-copy-agent';
import type { AuthoringPort } from './session/authoring-coordinator';
import { flushWorkbenchActiveInput } from './workbench-dom';
import { CLOUD_NAVIGATION_NOTICE } from './workbench-guards';
import type { WorkbenchStore } from './workbench-store.svelte';

export interface WorkbenchListenerContext {
  store: WorkbenchStore;
  services: PlatformServices;
  authoringPort: AuthoringPort;
  dialogueAdapter: DialogueAdapter;
  taskUrl?: URL;
  languagePort?: LanguagePort;
  onLanguageReady?: (api: ReturnType<typeof createAuthoringLanguage>) => void;
  languageRecoveryPort?: TrustedLanguageRecoveryPort;
  getActive: () => boolean;
}

function readRuntimeIdentity(readRuntimeConfig: PlatformServices['session']['readConfig']) {
  return () => {
    const config = readRuntimeConfig();
    return { actorId: config?.operatorId ?? '', workspaceId: config?.workspaceId ?? '' };
  };
}

function setupCloudAgent(
  ctx: WorkbenchListenerContext,
  isDisposed: () => boolean,
): { agent: ReturnType<typeof createWorkingCopyAgent> | null; cleanup: () => void } {
  const { store, authoringPort, dialogueAdapter, taskUrl } = ctx;
  const cloudPort = dialogueAdapter.agent;
  const cloudSessionId = taskUrl?.searchParams.get('sessionId');
  if (!cloudPort || !cloudSessionId) {
    return { agent: null, cleanup: () => {} };
  }
  const cloudAgent = createWorkingCopyAgent({
    coordinator: store.coordinator,
    port: cloudPort,
    sessionId: cloudSessionId,
    flushInput: () => flushWorkbenchActiveInput(store, { trackFlushing: true }),
    beforeStart: async () => flushWorkbenchActiveInput(store, { trackFlushing: true }),
    readPage: (pageId, signal) => authoringPort.getLatest(pageId, signal),
  });
  store.cloudAgent = cloudAgent;
  const unsubscribe = cloudAgent.subscribe((value) => {
    if (isDisposed()) return;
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
      cloudAgent.start(question, store.coordinator.snapshot().draft ? 'adjust' : 'create'),
  };
  return {
    agent: cloudAgent,
    cleanup: () => {
      unsubscribe();
      cloudAgent.dispose();
    },
  };
}

function setupAuthoringLanguage(
  ctx: WorkbenchListenerContext,
  isDisposed: () => boolean,
): () => void {
  const { store, services, dialogueAdapter, languagePort, onLanguageReady } = ctx;
  if (!languagePort || dialogueAdapter.agent) return () => {};
  const language = createAuthoringLanguage({
    coordinator: store.coordinator,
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
    identity: readRuntimeIdentity(services.session.readConfig),
  });
  store.language = language;
  const unsubscribe = language.subscribe((value) => {
    if (isDisposed()) return;
    store.languageState = value;
  });
  onLanguageReady?.(language);
  return () => {
    unsubscribe();
    language.dispose();
  };
}

function setupExternalPageListeners(
  ctx: WorkbenchListenerContext,
  cloudAgent: ReturnType<typeof createWorkingCopyAgent> | null,
  isDisposed: () => boolean,
): () => void {
  const { store, services, dialogueAdapter, languagePort, languageRecoveryPort } = ctx;
  const { coordinator } = store;
  const readConfig = services.session.readConfig;
  const captureIdentity = () => {
    const config = readConfig();
    return JSON.stringify([config?.operatorId, config?.workspaceId]);
  };
  const stopSaved =
    languagePort || dialogueAdapter.agent
      ? () => {}
      : listenForSavedDrafts({
          target: window,
          read: coordinator.readSavedDraft,
          captureIdentity,
          captureScope: coordinator.scope,
          onpage: (draft) => {
            if (isDisposed()) return false;
            const accepted = coordinator.acceptSavedDraft(draft);
            if (accepted && !isDisposed()) {
              store.previewOpen = false;
              store.saveError = '';
              store.relocateSelection();
            }
            return accepted;
          },
          onerror: (message) => {
            if (!isDisposed()) store.saveError = message;
          },
        });
  const stopApplyPage = listenForApplyPage({
    target: window,
    captureIdentity,
    onpreview: (previewJson) => {
      if (isDisposed() || !ctx.getActive()) return;
      if (cloudAgent) return cloudAgent.applyPreview(previewJson);
      if (languagePort || store.publicationBusy || languageRecoveryPort) {
        store.saveError = '当前受控操作尚未完成，暂不能应用页面通知。';
        return;
      }
      if (coordinator.applyPreview(previewJson) && !isDisposed()) {
        store.previewOpen = false;
        store.saveError = '';
        store.editError = '';
        store.relocateSelection();
      }
    },
    onapply: async (pageId) => {
      if (isDisposed() || !ctx.getActive()) return;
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
      if (!isDisposed() && !coordinator.snapshot().error) {
        store.previewOpen = false;
        store.relocateSelection();
      }
    },
    onerror: (message) => {
      if (!isDisposed()) store.saveError = message;
    },
  });
  return () => {
    stopApplyPage();
    stopSaved();
  };
}

export function setupWorkbenchDialogueAndListeners(
  ctx: WorkbenchListenerContext,
  isDisposed: () => boolean,
): () => void {
  const cloud = setupCloudAgent(ctx, isDisposed);
  const stopLanguage = setupAuthoringLanguage(ctx, isDisposed);
  const stopExternal = setupExternalPageListeners(ctx, cloud.agent, isDisposed);
  return () => {
    stopExternal();
    stopLanguage();
    cloud.cleanup();
  };
}
