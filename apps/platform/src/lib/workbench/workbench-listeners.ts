import type { PageRevision } from '../page-assets/contract';
import type { WorkbenchLifetime } from './workbench-lifetime';
import {
  type DialogueAdapter,
  DRAFT_SAVED_EVENT,
  listenForSavedDrafts,
} from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import { APPLY_PAGE_EVENT, listenForApplyPage } from './ai-bridge/apply-page';
import { createAuthoringLanguage, type LanguagePort } from './ai-bridge/authoring-language';
import type { TrustedLanguageRecoveryPort } from './ai-bridge/authoring-language-recovery';
import { createWorkingCopyAgent } from './ai-bridge/working-copy-agent';
import type { AuthoringPort } from './session/authoring-coordinator';
import { flushWorkbenchActiveInput } from './workbench-dom';
import { CLOUD_NAVIGATION_NOTICE } from './workbench-guards';
import {
  canAcceptWindowWorkbenchEvent,
  markTargetedWorkbenchEvent,
} from './workbench-instance-scope';
import type { WorkbenchStore } from './workbench-store.svelte';

export interface WorkbenchListenerContext {
  store: WorkbenchStore;
  services: PlatformServices;
  authoringPort: AuthoringPort;
  dialogueAdapter: DialogueAdapter;
  taskUrl?: URL;
  eventTarget?: EventTarget;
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
    ...store.dialogueContext,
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

function resolveInstanceEventTarget(ctx: WorkbenchListenerContext): EventTarget | undefined {
  const candidate = ctx.eventTarget ?? ctx.services.eventTarget;
  return candidate && candidate !== window ? candidate : undefined;
}

function setupSavedDraftListeners(
  ctx: WorkbenchListenerContext,
  { isDisposed, defer }: WorkbenchLifetime,
  captureIdentity: () => string,
): void {
  const { store, dialogueAdapter, languagePort } = ctx;
  if (languagePort || dialogueAdapter.agent) {
    return;
  }
  const { coordinator } = store;
  const baseOptions = {
    read: coordinator.readSavedDraft,
    captureIdentity,
    captureScope: coordinator.scope,
    onpage: (draft: Parameters<typeof coordinator.acceptSavedDraft>[0]): boolean => {
      if (isDisposed() || !ctx.getActive()) {
        return false;
      }
      const accepted = coordinator.acceptSavedDraft(draft);
      if (accepted && !isDisposed()) {
        store.exitPreview();
        store.saveFeedback.acceptPage();
        store.relocateSelection();
      }
      return accepted;
    },
    onerror: (message: string): void => {
      if (!isDisposed() && ctx.getActive()) {
        store.saveFeedback.reportError(message);
      }
    },
  };
  const instanceTarget = resolveInstanceEventTarget(ctx);
  if (instanceTarget) {
    defer(
      listenForSavedDrafts({
        ...baseOptions,
        target: instanceTarget,
        shouldAccept: (event): boolean => {
          if (isDisposed() || !ctx.getActive()) {
            return false;
          }
          markTargetedWorkbenchEvent(event);
          return true;
        },
      }),
    );
  }
  defer(
    listenForSavedDrafts({
      ...baseOptions,
      target: window,
      shouldAccept: (event): boolean =>
        !isDisposed() && canAcceptWindowWorkbenchEvent(ctx.getActive, event, DRAFT_SAVED_EVENT),
    }),
  );
}

async function refreshWorkbenchPage(
  ctx: WorkbenchListenerContext,
  pageId: string,
  isDisposed: () => boolean,
  captureIdentity: () => string,
): Promise<void> {
  const { store } = ctx;
  const identity = captureIdentity();
  let appliedScope: string | undefined;
  await store.coordinator.load(pageId, {
    refreshCurrent: true,
    onRefreshApplied: (scope): void => {
      appliedScope = scope;
    },
  });
  if (isDisposed() || !ctx.getActive() || captureIdentity() !== identity) {
    return;
  }
  if (appliedScope === store.coordinator.scope()) {
    store.exitPreview();
    store.relocateSelection();
  }
}

function setupApplyPageListeners(
  ctx: WorkbenchListenerContext,
  cloudAgent: ReturnType<typeof createWorkingCopyAgent> | null,
  { isDisposed, defer }: WorkbenchLifetime,
  captureIdentity: () => string,
): void {
  const { store, languagePort, languageRecoveryPort } = ctx;
  const { coordinator } = store;
  const baseOptions = {
    captureIdentity,
    onpreview: (previewJson: unknown): Promise<void> | undefined => {
      if (isDisposed() || !ctx.getActive()) {
        return undefined;
      }
      if (cloudAgent) {
        return cloudAgent.applyPreview(previewJson);
      }
      if (languagePort || store.publicationBusy || languageRecoveryPort) {
        store.saveFeedback.reportError('当前受控操作尚未完成，暂不能应用页面通知。');
        return undefined;
      }
      if (coordinator.applyPreview(previewJson) && !isDisposed()) {
        store.exitPreview();
        store.saveFeedback.acceptPage();
        store.editError = '';
        store.relocateSelection();
      }
      return undefined;
    },
    onapply: async (pageId: string): Promise<void> => {
      if (isDisposed() || !ctx.getActive()) {
        return;
      }
      if (cloudAgent) {
        await cloudAgent.applyPage(pageId);
        return;
      }
      if (languagePort || store.publicationBusy || languageRecoveryPort) {
        store.saveFeedback.reportError('当前受控操作尚未完成，暂不能应用页面通知。');
        return;
      }
      store.saveFeedback.dismissError();
      await refreshWorkbenchPage(ctx, pageId, isDisposed, captureIdentity);
    },
    onerror: (message: string): void => {
      if (!isDisposed() && ctx.getActive()) {
        store.saveFeedback.reportError(message);
      }
    },
  };
  const instanceTarget = resolveInstanceEventTarget(ctx);
  if (instanceTarget) {
    defer(
      listenForApplyPage({
        ...baseOptions,
        target: instanceTarget,
        shouldAccept: (event): boolean => {
          if (isDisposed() || !ctx.getActive()) {
            return false;
          }
          markTargetedWorkbenchEvent(event);
          return true;
        },
      }),
    );
  }
  defer(
    listenForApplyPage({
      ...baseOptions,
      target: window,
      shouldAccept: (event): boolean =>
        !isDisposed() && canAcceptWindowWorkbenchEvent(ctx.getActive, event, APPLY_PAGE_EVENT),
    }),
  );
}

export function setupWorkbenchDialogueAndListeners(
  ctx: WorkbenchListenerContext,
  lifetime: WorkbenchLifetime,
  identity: ReadIdentity,
): void {
  const getPageMetadataId = (): string | undefined =>
    ctx.store.coordinator.snapshot().ref?.resourceId ??
    ctx.taskUrl?.searchParams.get('resource') ??
    undefined;
  ctx.store.dialogueContext = {
    ...ctx.store.dialogueContext,
    getPageMetadataId,
  };
  const cloudAgent = setupCloudAgent(ctx, lifetime);
  setupAuthoringLanguage(ctx, lifetime, identity);
  const readConfig = ctx.services.session.readConfig;
  const captureIdentity = (): string => {
    const config = readConfig();
    return JSON.stringify([config?.operatorId, config?.workspaceId]);
  };
  setupSavedDraftListeners(ctx, lifetime, captureIdentity);
  setupApplyPageListeners(ctx, cloudAgent, lifetime, captureIdentity);
}
