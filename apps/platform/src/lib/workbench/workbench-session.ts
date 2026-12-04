import { tick } from 'svelte';
import { canonicalizeJson, type PageDocument } from '@metriccanvas/page';
import { listenForSavedDrafts, unavailableDraftReader, type DialogueAdapter, type DialogueMountContext, type ReadSavedDraft } from '../dialogue/port';
import type { PlatformServices } from '../integration/services';
import { resolvePlatformRoute } from '../integration/routes';
import { listenForApplyPage } from './ai-bridge/apply-page';
import { createAuthoringCoordinator, type AuthoringPort, type AuthoringSnapshot } from './authoring-coordinator';
import { createAuthoringLanguage, type LanguagePort, type LanguageSnapshot } from './authoring-language';
import { createAuthoringLanguageRecovery, type LanguageRecoverySnapshot, type TrustedLanguageRecoveryPort } from './authoring-language-recovery';
import { createAuthoringPublication, type HumanConfirmationPort, type PublicationPort } from './authoring-publication';
import { createIndexedAuthoringStorage } from './session/authoring-storage';
import type { DurableAuthoringState, StableSavePort } from './authoring-sync';
import { type ComponentLocator, type CanvasAuthoringDraft } from './editing/document-edit';
import { createInlineParameterPublication, type ParameterSourcePort } from './inline-parameter-publication';
import { createParameterInstanceSession, type ParameterInstancePort } from './parameter-instance';
import { previewParameterPage } from './publishing/preview-parameter-page';
import type { PageComponentView } from './transient-page';
import { createWorkingCopyAgent, type WorkingAgentState } from './ai-bridge/working-copy-agent';

export const CLOUD_NAVIGATION_NOTICE = '云宝正在处理当前页面，暂不能切换页面或会话。';

export interface SelectedFieldRow {
  fieldId: string;
  label: string;
  role: string;
  type: string;
}

export interface ParameterInstanceViewState {
  document: PageDocument | null;
  error: string;
  loading: boolean;
}

export interface WorkbenchMountContext {
  taskUrl?: URL;
  services: PlatformServices;
  coordinator: ReturnType<typeof createAuthoringCoordinator>;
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
  getWorkbenchElement: () => HTMLDivElement | undefined;
  getCurrentDocument: () => CanvasAuthoringDraft['pageDocument'] | null;
  getSelectedComponent: () => ComponentLocator | null;
  getPublicationBusy: () => boolean;
  setFlushingInput: (value: boolean) => void;
  setAuthoring: (snapshot: AuthoringSnapshot) => void;
  setCloudAgent: (agent: ReturnType<typeof createWorkingCopyAgent> | null) => void;
  getCloudAgent: () => ReturnType<typeof createWorkingCopyAgent> | null;
  setCloudState: (state: WorkingAgentState | null) => void;
  setDialogueContext: (context: DialogueMountContext | undefined) => void;
  setActivateTask: (activate: (() => void) | null) => void;
  getActivated: () => boolean;
  setActivated: (value: boolean) => void;
  setPublication: (api: ReturnType<typeof createAuthoringPublication> | null) => void;
  getPublication: () => ReturnType<typeof createAuthoringPublication> | null;
  setPublicationBusy: (busy: boolean) => void;
  setParameterReview: (api: ReturnType<typeof createInlineParameterPublication> | null) => void;
  getParameterReview: () => ReturnType<typeof createInlineParameterPublication> | null;
  setParameterInstance: (api: ReturnType<typeof createParameterInstanceSession> | null) => void;
  getParameterInstance: () => ReturnType<typeof createParameterInstanceSession> | null;
  setInstanceState: (state: ParameterInstanceViewState) => void;
  setLanguage: (api: ReturnType<typeof createAuthoringLanguage> | null) => void;
  setLanguageState: (state: LanguageSnapshot | null) => void;
  setLanguageRecovery: (api: ReturnType<typeof createAuthoringLanguageRecovery> | null) => void;
  setRecoveryState: (state: LanguageRecoverySnapshot | null) => void;
  setPreviewOpen: (open: boolean) => void;
  setSaveError: (message: string) => void;
  getEditError: () => string;
  setEditError: (message: string) => void;
  relocateSelection: () => void;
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
    localTaskId: taskUrl?.searchParams.get('sessionId') ?? taskUrl?.searchParams.get('task') ?? undefined,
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

export function readDisplayTitle(draft: CanvasAuthoringDraft | null): string {
  const meta = draft?.pageDocument.meta;
  return meta && typeof meta === 'object' && 'title' in meta && typeof meta.title === 'string'
    ? meta.title
    : String(draft?.pageDocument.id ?? '新建页面');
}

export function readMetaTitle(draft: CanvasAuthoringDraft | null): string {
  const meta = draft?.pageDocument.meta;
  return meta && typeof meta === 'object' && 'title' in meta && typeof meta.title === 'string'
    ? meta.title
    : '';
}

export function isDraftTitleBound(draft: CanvasAuthoringDraft | null): boolean {
  const meta = draft?.pageDocument.meta;
  return !!meta && typeof meta === 'object' && 'title' in meta && typeof meta.title === 'object' && meta.title !== null;
}

export function readSelectedSpan(
  canvasDocument: Record<string, unknown> | null,
  selectedComponent: ComponentLocator | null,
): number | null {
  if (!canvasDocument || !selectedComponent) return null;
  const sections = Array.isArray(canvasDocument.sections)
    ? (canvasDocument.sections as Array<Record<string, unknown>>)
    : [];
  for (const section of sections) {
    if (section.id !== selectedComponent.sectionId) continue;
    const components = Array.isArray(section.components)
      ? (section.components as Array<Record<string, unknown>>)
      : [];
    const component = components.find((candidate) => candidate.id === selectedComponent.componentId);
    const layout = component?.layout;
    if (typeof layout === 'object' && layout !== null) {
      const span = (layout as { span?: unknown }).span;
      return typeof span === 'number' ? span : null;
    }
  }
  return null;
}

export function readSelectedColumnCount(
  canvasDocument: Record<string, unknown> | null,
  selectedComponent: ComponentLocator | null,
): number {
  if (!canvasDocument || !selectedComponent) return 12;
  const sections = Array.isArray(canvasDocument.sections)
    ? (canvasDocument.sections as Array<Record<string, unknown>>)
    : [];
  const section = sections.find((candidate) => candidate.id === selectedComponent.sectionId);
  return Array.isArray(section?.columnTracks) ? section.columnTracks.length : 12;
}

export function readSelectedFieldRows(
  currentDocument: CanvasAuthoringDraft['pageDocument'] | null,
  selectedView: PageComponentView | null,
): SelectedFieldRow[] {
  if (!currentDocument || !selectedView?.dataSourceId) return [];
  const dataSources = currentDocument.dataSources;
  if (typeof dataSources !== 'object' || dataSources === null) return [];
  const dataSource = (dataSources as Record<string, unknown>)[selectedView.dataSourceId];
  if (typeof dataSource !== 'object' || dataSource === null) return [];
  const fields = (dataSource as { fields?: unknown }).fields;
  if (typeof fields !== 'object' || fields === null) return [];
  return Object.entries(fields as Record<string, Record<string, unknown>>).map(([fieldId, field]) => ({
    fieldId,
    label: typeof field.label === 'string' ? field.label : fieldId,
    role: typeof field.role === 'string' ? field.role : '',
    type: typeof field.type === 'string' ? field.type : '',
  }));
}

export function flushWorkbenchActiveInput(
  workbenchElement: HTMLDivElement | undefined,
  options: { setFlushing?: (value: boolean) => void; blur?: boolean } = {},
) {
  const input = document.activeElement;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
  if (!workbenchElement?.contains(input)) return;
  options.setFlushing?.(true);
  try {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (options.blur) input.blur();
  } finally {
    options.setFlushing?.(false);
  }
}

export function scrollComponentIntoView(
  workbenchElement: HTMLDivElement | undefined,
  getSelectedComponent: () => ComponentLocator | null,
  componentId: string,
) {
  void tick().then(() => {
    const selected = getSelectedComponent();
    if (selected?.componentId !== componentId) return;
    const cells = workbenchElement?.querySelectorAll<HTMLElement>('[data-component]');
    const cell = Array.from(cells ?? []).find(
      (node) => node.getAttribute('data-component') === `${selected.sectionId}/${componentId}`,
    );
    cell?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  });
}

function hasUnsavedWorkbenchWork(coordinator: ReturnType<typeof createAuthoringCoordinator>): boolean {
  const current = coordinator.snapshot();
  return (
    current.dirty ||
    (current.sync?.pending ?? 0) > 0 ||
    current.save?.status === 'pending' ||
    current.save?.status === 'unknown' ||
    current.languageLocked
  );
}

function canNavigateDuringCloudAgent(
  ctx: WorkbenchMountContext,
  destination: URL,
): boolean {
  const state = ctx.coordinator.snapshot();
  if (!ctx.getCloudAgent() || !state.languageLocked) return true;
  const route = resolvePlatformRoute(destination, ctx.services.navigation.base).route;
  return (
    route.kind === 'create' &&
    route.sessionId === ctx.taskUrl?.searchParams.get('sessionId') &&
    route.pageId === String(state.draft?.pageDocument.id ?? '')
  );
}

function registerNavigationAndSessionGuards(ctx: WorkbenchMountContext): () => void {
  const { services, coordinator, taskUrl } = ctx;
  const stopWork = services.workSession.register(taskUrl?.href ?? crypto.randomUUID(), () => {
    const value = coordinator.snapshot();
    return {
      pageId: value.ref?.pageId ?? (String(value.draft?.pageDocument.id ?? taskUrl?.searchParams.get('page') ?? '') || null),
      resourceId: value.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? null,
      busy: value.loading || value.dirty || value.languageLocked || (value.sync?.pending ?? 0) > 0,
    };
  });
  const stopInvalidation = services.session.onInvalidate(() => coordinator.dispose());
  const stopGuard = services.navigation.registerGuard(
    (destination) => {
      if (!destination) {
        return !hasUnsavedWorkbenchWork(coordinator) || window.confirm('当前工作尚未确认保存，仍要离开？原恢复记录将保留。');
      }
      if (!canNavigateDuringCloudAgent(ctx, destination)) {
        ctx.setEditError(CLOUD_NAVIGATION_NOTICE);
        return false;
      }
      return (async () => {
        flushWorkbenchActiveInput(ctx.getWorkbenchElement(), { blur: true });
        const protectedWork = await coordinator.protect();
        if (!protectedWork) {
          ctx.setEditError('浏览器保护尚未成功，不能离开当前工作。');
          return false;
        }
        return true;
      })();
    },
    () => hasUnsavedWorkbenchWork(coordinator) && coordinator.snapshot().sync?.protection !== 'protected',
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
  const { services, coordinator, taskUrl, stableSavePort, languageRecoveryPort, onLanguageRecoveryReady } = ctx;
  const pageId = (taskUrl ?? services.navigation.current()).searchParams.get('page');
  let syncEnabled = false;
  const enableSync = () => {
    if (syncEnabled) return;
    syncEnabled = true;
    coordinator.enableAutoSync({ storage: createIndexedAuthoringStorage<DurableAuthoringState>(), port: stableSavePort });
  };
  const resume = async (targetPageId: string | null) => {
    enableSync();
    if (!targetPageId) return;
    await coordinator.load(targetPageId, {
      resourceId: (taskUrl ?? services.navigation.current()).searchParams.get('resource') ?? undefined,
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
    ctx.setLanguageRecovery(recovery);
    recovery.subscribe((value) => ctx.setRecoveryState(value));
    void recovery.check(pageId);
    onLanguageRecoveryReady?.(recovery);
    return () => recovery.dispose();
  }
  const resumed = resume(pageId);
  ctx.setActivated(ctx.getActive());
  ctx.setActivateTask(() => {
    if (ctx.getActivated()) return;
    ctx.setActivated(true);
    void resumed.then(() => {
      const snapshot = coordinator.snapshot();
      const currentPageId = snapshot.ref?.pageId ?? String(snapshot.draft?.pageDocument.id ?? taskUrl?.searchParams.get('page') ?? '');
      if (currentPageId && !snapshot.loading && !snapshot.dirty && !snapshot.languageLocked && !snapshot.sync?.pending) {
        void coordinator.load(currentPageId, {
          refreshCurrent: !!snapshot.draft,
          resourceId: snapshot.ref?.resourceId ?? taskUrl?.searchParams.get('resource') ?? undefined,
        });
      }
    });
  });
  return () => {};
}

function setupInstanceAndPublication(ctx: WorkbenchMountContext): () => void {
  const { services, coordinator, parameterInstancePort, parameterContextRef, onParameterInstanceReady, parameterSourcePort, publicationPort, humanConfirmation } = ctx;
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
          sourceKey: canonicalizeJson({ scope: coordinator.scope(), ref: snapshot.ref, draft: snapshot.draft?.pageDocument }),
        };
      },
    });
    ctx.setParameterInstance(api);
    api.subscribe((value) => ctx.setInstanceState(value));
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
    ctx.setPublication(pub);
    pub.subscribe((value) => ctx.setPublicationBusy(value.phase === 'busy' || value.phase === 'unknown'));
  }
  if (parameterSourcePort) {
    ctx.setParameterReview(
      createInlineParameterPublication({
        readVerifiedSource: (baseline) => parameterSourcePort.readVerifiedSource(baseline),
        sourceKey: () => canonicalizeJson({ ref: coordinator.requireSynchronizedRef(), scope: coordinator.scope() }),
        preview: (document, signal) => {
          if (!dataGateway) throw Error('查询网关尚未接入');
          return previewParameterPage(document, dataGateway, signal);
        },
        save: async (document, key, selected) => {
          await coordinator.publishTemplate(document, key, selected);
          return { status: 'queued' };
        },
      }),
    );
  }
  const unsubscribe = coordinator.subscribe((snapshot) => {
    ctx.setAuthoring(snapshot);
    ctx.getPublication()?.invalidate();
    ctx.getParameterReview()?.invalidate();
    ctx.getParameterInstance()?.invalidate();
  });
  return () => {
    ctx.getPublication()?.dispose();
    ctx.getParameterReview()?.dispose();
    ctx.getParameterInstance()?.dispose();
    unsubscribe();
  };
}

function setupDialogueAndWindowListeners(ctx: WorkbenchMountContext): () => void {
  const { services, coordinator, authoringPort, dialogueAdapter, taskUrl, languagePort, onLanguageReady, languageRecoveryPort } = ctx;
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
      flushInput: () => flushWorkbenchActiveInput(ctx.getWorkbenchElement(), { setFlushing: ctx.setFlushingInput }),
      beforeStart: async () => flushWorkbenchActiveInput(ctx.getWorkbenchElement(), { setFlushing: ctx.setFlushingInput }),
      readPage: (pageId, signal) => authoringPort.getLatest(pageId, signal),
    });
    ctx.setCloudAgent(cloudAgent);
    cloudAgent.subscribe((value) => {
      ctx.setCloudState(value);
      if ((value.phase === 'completed' || value.phase === 'failed') && ctx.getEditError() === CLOUD_NAVIGATION_NOTICE) {
        ctx.setEditError('');
      }
    });
    ctx.setDialogueContext({
      sessionId: cloudSessionId,
      submit: (question) => cloudAgent!.start(question, coordinator.snapshot().draft ? 'adjust' : 'create'),
    });
  }
  if (languagePort && !cloudPort) {
    language = createAuthoringLanguage({
      coordinator,
      port: languagePort,
      target: window,
      selection: () => {
        const doc = ctx.getCurrentDocument();
        const selected = ctx.getSelectedComponent();
        return doc && selected ? { pageId: String(doc.id), componentId: selected.componentId } : null;
      },
      flushPendingInput: () =>
        flushWorkbenchActiveInput(ctx.getWorkbenchElement(), { setFlushing: ctx.setFlushingInput, blur: true }),
      identity: readRuntimeIdentity(readConfig),
    });
    ctx.setLanguage(language);
    language.subscribe((value) => ctx.setLanguageState(value));
    onLanguageReady?.(language);
  }
  const captureIdentity = () => {
    const config = readConfig();
    return JSON.stringify([config?.operatorId, config?.workspaceId]);
  };
  const stopSaved = languagePort || cloudPort
    ? () => {}
    : listenForSavedDrafts({
        target: window,
        read: coordinator.readSavedDraft,
        captureIdentity,
        captureScope: coordinator.scope,
        onpage: (draft) => {
          const accepted = coordinator.acceptSavedDraft(draft);
          if (accepted) {
            ctx.setPreviewOpen(false);
            ctx.setSaveError('');
            ctx.relocateSelection();
          }
          return accepted;
        },
        onerror: (message) => ctx.setSaveError(message),
      });
  const stopApplyPage = listenForApplyPage({
    target: window,
    captureIdentity,
    onpreview: (previewJson) => {
      if (!ctx.getActive()) return;
      if (cloudAgent) return cloudAgent.applyPreview(previewJson);
      if (languagePort || ctx.getPublicationBusy() || languageRecoveryPort) {
        ctx.setSaveError('当前受控操作尚未完成，暂不能应用页面通知。');
        return;
      }
      if (coordinator.applyPreview(previewJson)) {
        ctx.setPreviewOpen(false);
        ctx.setSaveError('');
        ctx.setEditError('');
        ctx.relocateSelection();
      }
    },
    onapply: async (pageId) => {
      if (!ctx.getActive()) return;
      if (cloudAgent) {
        await cloudAgent.applyPage(pageId);
        return;
      }
      if (languagePort || ctx.getPublicationBusy() || languageRecoveryPort) {
        ctx.setSaveError('当前受控操作尚未完成，暂不能应用页面通知。');
        return;
      }
      ctx.setSaveError('');
      await coordinator.load(pageId, { refreshCurrent: true });
      if (!coordinator.snapshot().error) {
        ctx.setPreviewOpen(false);
        ctx.relocateSelection();
      }
    },
    onerror: (message) => ctx.setSaveError(message),
  });
  return () => {
    stopApplyPage();
    stopSaved();
    cloudAgent?.dispose();
    language?.dispose();
  };
}

export function mountWorkbenchSession(ctx: WorkbenchMountContext): () => void {
  const cleanups = [
    registerNavigationAndSessionGuards(ctx),
    setupRecoveryAndSync(ctx),
    setupInstanceAndPublication(ctx),
    setupDialogueAndWindowListeners(ctx),
  ];
  return () => {
    for (const cleanup of cleanups) cleanup();
    ctx.coordinator.dispose();
  };
}
