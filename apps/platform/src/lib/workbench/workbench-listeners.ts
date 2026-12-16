import type { PageRevision } from '../page-assets/contract';
import type { WorkbenchLifetime } from './workbench-lifetime';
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

function setupCloudAgent(
  ctx: WorkbenchListenerContext,
  { isDisposed, defer }: WorkbenchLifetime,
): ReturnType<typeof createWorkingCopyAgent> | null {
  const { store, authoringPort, dialogueAdapter, taskUrl } = ctx;
  const cloudPort = dialogueAdapter.agent;
  const cloudSessionId = taskUrl?.searchParams.get('sessionId');
  if (!cloudPort || !cloudSessionId) {
    return null;
  }
  const cloudAgent = createWorkingCopyAgent({
    coordinator: store.coordinator,
    port: cloudPort,
    sessionId: cloudSessionId,
    flushInput: (): void => flushWorkbenchActiveInput(store, { trackFlushing: true }),
    beforeStart: async (): Promise<void> => flushWorkbenchActiveInput(store, { trackFlushing: true }),
    readPage: (pageId, signal): Promise<PageRevision> => authoringPort.getLatest(pageId, signal),
  });
  defer((): void => cloudAgent.dispose());
  store.cloudAgent = cloudAgent;
  const unsubscribe = cloudAgent.subscribe((value): void => {
    if (isDisposed()) {
      return;
    }
    store.cloudState = value;
    if (
      (value.phase === 'completed' || value.phase === 'failed') &&
      store.editError === CLOUD_NAVIGATION_NOTICE
    ) {
      store.editError = '';
    }
  });
  defer(unsubscribe);
  store.dialogueContext = {
    sessionId: cloudSessionId,
    submit: (question): Promise<void> =>
      cloudAgent.start(question, store.coordinator.snapshot().draft ? 'adjust' : 'create'),
  };
  return cloudAgent;
}

type ReadIdentity = () => { actorId: string; workspaceId: string };

function setupAuthoringLanguage(
  ctx: WorkbenchListenerContext,
  { isDisposed, defer }: WorkbenchLifetime,
  identity: ReadIdentity,
): void {
  const { store, dialogueAdapter, languagePort, onLanguageReady } = ctx;
  if (!languagePort || dialogueAdapter.agent) {
    return;
  }
  const language = createAuthoringLanguage({
    coordinator: store.coordinator,
    port: languagePort,
    target: window,
    selection: (): { pageId: string; componentId: string } | null => {
      const doc = store.currentDocument;
      const selected = store.selectedComponent;
      return doc && selected ? { pageId: String(doc.id), componentId: selected.componentId } : null;
    },
    flushPendingInput: (): void => flushWorkbenchActiveInput(store, { trackFlushing: true, blur: true }),
    identity,
  });
  defer((): void => language.dispose());
  store.language = language;
  const unsubscribe = language.subscribe((value): void => {
    if (isDisposed()) {
      return;
    }
    store.languageState = value;
  });
  defer(unsubscribe);
  onLanguageReady?.(language);
}

function setupExternalPageListeners(
  ctx: WorkbenchListenerContext,
  cloudAgent: ReturnType<typeof createWorkingCopyAgent> | null,
  { isDisposed, defer }: WorkbenchLifetime,
): void {
  const { store, services, dialogueAdapter, languagePort, languageRecoveryPort } = ctx;
  const { coordinator } = store;
  const readConfig = services.session.readConfig;
  const captureIdentity = (): string => {
    const config = readConfig();
    return JSON.stringify([config?.operatorId, config?.workspaceId]);
  };
  const stopSaved =
    languagePort || dialogueAdapter.agent
      ? (): void => {}
      : listenForSavedDrafts({
          target: window,
          read: coordinator.readSavedDraft,
          captureIdentity,
          captureScope: coordinator.scope,
          onpage: (draft): boolean => {
            if (isDisposed()) {
              return false;
            }
            const accepted = coordinator.acceptSavedDraft(draft);
            if (accepted && !isDisposed()) {
              store.previewOpen = false;
              store.saveError = '';
              store.relocateSelection();
            }
            return accepted;
          },
          onerror: (message): void => {
            if (!isDisposed()) {
              store.saveError = message;
            }
          },
        });
  defer(stopSaved);
  const stopApplyPage = listenForApplyPage({
    target: window,
    captureIdentity,
    onpreview: (previewJson): Promise<void> | undefined => {
      if (isDisposed() || !ctx.getActive()) {
        return undefined;
      }
      if (cloudAgent) {
        return cloudAgent.applyPreview(previewJson);
      }
      if (languagePort || store.publicationBusy || languageRecoveryPort) {
        store.saveError = '当前受控操作尚未完成，暂不能应用页面通知。';
        return undefined;
      }
      if (coordinator.applyPreview(previewJson) && !isDisposed()) {
        store.previewOpen = false;
        store.saveError = '';
        store.editError = '';
        store.relocateSelection();
      }
    },
    onapply: async (pageId): Promise<void> => {
      if (isDisposed() || !ctx.getActive()) {
        return;
      }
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
    onerror: (message): void => {
      if (!isDisposed()) {
        store.saveError = message;
      }
    },
  });
  defer(stopApplyPage);
}

export function setupWorkbenchDialogueAndListeners(
  ctx: WorkbenchListenerContext,
  lifetime: WorkbenchLifetime,
  identity: ReadIdentity,
): void {
  const cloudAgent = setupCloudAgent(ctx, lifetime);
  setupAuthoringLanguage(ctx, lifetime, identity);
  setupExternalPageListeners(ctx, cloudAgent, lifetime);
}
