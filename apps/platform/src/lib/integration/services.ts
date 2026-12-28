import { getContext } from 'svelte';
import { createPlatformToast, type PlatformToast } from '../toast/toast-store.svelte';
import { createDialogueSessions } from '../dialogue/sessions';
import { createPageInfoPort } from '../page-assets/info';
import type {
  DataContextPort,
  PageInfoPort,
  PlatformRuntimeBindings,
  ReadPanguDeployment,
} from './contract';
import { platformFilterCandidates } from './filter-candidates';
import { createRuntimeBindingsStore } from './runtime-bindings.svelte';
import { isDisplayInputs } from '@metriccanvas/engine';
import { aiSummary as defaultAiSummary } from '@metriccanvas/engine/ui/ai-summary/yunbao-assistant';
import type { AiSummaryConfig } from '@metriccanvas/engine/ui/types';
import { createWorkSession } from './work-session';
import { createWorkbenchDqeGateway } from '../workbench/data-gateway';
import { withWorkbenchQueryCache } from '../workbench/workbench-query-cache';
import { createInjectedDqeGateway } from '@metriccanvas/application-runtime';
import { createPageAssetServices } from '../page-assets';
import type { createPlatformSession } from './session';
import type { PlatformNavigation } from './navigation';
import type { DialogueAdapter } from '../dialogue/port';
import { createDefaultDialogueAdapter } from '../dialogue';
import type { AuthoringIntegration } from '../dialogue/authoring-integration';
import type { InspectorTelemetryPort } from '../workbench/editing/inspector-telemetry';
export const PLATFORM_CONTEXT = Symbol('platform-services');

function resolveDialogueServices(
  session: ReturnType<typeof createPlatformSession>,
  dialogueAdapterOption?: DialogueAdapter,
  readPanguDeployment?: ReadPanguDeployment,
  requestLogin?: () => void,
): {
  dialogueAdapter: DialogueAdapter;
  dialogueSessions: ReturnType<typeof createDialogueSessions> | null;
} {
  const dialogueAdapter =
    dialogueAdapterOption ?? createDefaultDialogueAdapter({ readPanguDeployment, requestLogin });
  const dialogueSessions = dialogueAdapter.agent
    ? createDialogueSessions(dialogueAdapter.agent)
    : null;
  session.onInvalidate((): void => dialogueSessions?.dispose());
  return { dialogueAdapter, dialogueSessions };
}

interface PlatformServicesOptions {
  embedded: boolean;
  container?: HTMLElement;
  eventTarget?: EventTarget;
  requestLogin?: () => void;
  displayInputs?: unknown;
  filterCandidates?: unknown;
  runtime?: PlatformRuntimeBindings;
  dialogueAdapter?: DialogueAdapter;
  readPanguDeployment?: ReadPanguDeployment;
  authoring?: AuthoringIntegration;
  pageInfo?: PageInfoPort;
  dataContext?: DataContextPort;
  aiSummary?: AiSummaryConfig;
  inspectorTelemetry?: InspectorTelemetryPort;
}

function createPlatformWorkSession(
  session: ReturnType<typeof createPlatformSession>,
  navigation: PlatformNavigation,
): ReturnType<typeof createWorkSession> {
  const config = session.readConfig();
  const actorId = config?.operatorId?.trim() ?? '';
  const workspaceId = config?.workspaceId?.trim() ?? '';
  const workSession = createWorkSession({
    scope: {
      actorId: actorId.length > 0 ? actorId : 'anonymous',
      workspaceId: workspaceId.length > 0 ? workspaceId : 'default',
      pageId: '__platform-work-session__',
      serviceTarget: JSON.stringify([config?.pageMetadataBaseUrl, config?.dqeEndpoint]),
    },
    base: navigation.base,
    origin: location.origin,
  });
  session.onInvalidate((): void => workSession.dispose());
  return workSession;
}

function createDefaultRuntimeStore(
  session: ReturnType<typeof createPlatformSession>,
  options: PlatformServicesOptions,
): RuntimeStore {
  if (options.displayInputs !== undefined && !isDisplayInputs(options.displayInputs)) {
    throw Error('displayInputs必须实现getSnapshot/subscribe');
  }
  const legacyDisplayInputs = isDisplayInputs(options.displayInputs)
    ? options.displayInputs
    : undefined;
  const candidates = platformFilterCandidates(options.filterCandidates, session);
  const defaultWorkbenchGateway = withWorkbenchQueryCache(
    {
      ...createWorkbenchDqeGateway(session.fetchImpl, session.readConfig, {
        requestLogin: options.requestLogin,
      }),
      ...candidates,
    },
    {
      scopeKey: (): string[] | null => {
        const current = session.readConfig();
        return current?.dqeEndpoint ? [current.dqeEndpoint] : null;
      },
    },
  );
  session.onInvalidate((): void => defaultWorkbenchGateway.clear());
  const defaultDataGateway = {
    ...createInjectedDqeGateway(session.fetchImpl, undefined, session.readConfig, {
      requestLogin: options.requestLogin,
    }),
    ...candidates,
  };
  return createRuntimeBindingsStore(
    {
      dataGateway: defaultDataGateway,
      workbenchGateway: defaultWorkbenchGateway,
      displayInputs: legacyDisplayInputs,
      filterCandidates: candidates,
      aiSummary: options.aiSummary ?? defaultAiSummary,
    },
    options.runtime,
  );
}

export function createPlatformServices(
  session: ReturnType<typeof createPlatformSession>,
  navigation: PlatformNavigation,
  options: PlatformServicesOptions,
): PlatformServices {
  const runtime = createDefaultRuntimeStore(session, options);
  const workSession = createPlatformWorkSession(session, navigation);
  const assets = createPageAssetServices({
    readConfig: session.readConfig,
    fetchImpl: session.fetchImpl,
    requestLogin: options.requestLogin,
  });
  const { dialogueAdapter, dialogueSessions } = resolveDialogueServices(
    session,
    options.dialogueAdapter,
    options.readPanguDeployment,
    options.requestLogin,
  );
  const eventTarget = options.eventTarget ?? options.container ?? new EventTarget();
  const toast = createPlatformToast();
  session.onInvalidate((): void => toast.clear());
  return {
    toast,
    workSession,
    ...assets,
    session,
    navigation,
    dialogueSessions,
    runtime,
    updateRuntime: runtime.update,
    container: options.container ?? null,
    eventTarget,
    pageInfo: options.pageInfo ?? createPageInfoPort(assets.pageAssets),
    hasCustomPageInfo: Boolean(options.pageInfo),
    get displayInputs(): PlatformServices['displayInputs'] {
      return runtime.displayInputs;
    },
    get workbenchGateway(): PlatformServices['workbenchGateway'] {
      return runtime.workbenchGateway;
    },
    get dataGateway(): PlatformServices['dataGateway'] {
      return runtime.dataGateway;
    },
    get aiSummary(): AiSummaryConfig {
      return runtime.aiSummary;
    },
    embedded: options.embedded,
    dialogueAdapter,
    authoring: options.authoring ?? null,
    dataContext: options.dataContext ?? null,
    ...(options.inspectorTelemetry ? { inspectorTelemetry: options.inspectorTelemetry } : {}),
  };
}
type RuntimeStore = ReturnType<typeof createRuntimeBindingsStore>;
export type PlatformServices = ReturnType<typeof createPageAssetServices> & {
  toast: PlatformToast;
  session: ReturnType<typeof createPlatformSession>;
  workSession: ReturnType<typeof createWorkSession>;
  navigation: PlatformNavigation;
  dialogueSessions: ReturnType<typeof createDialogueSessions> | null;
  runtime: RuntimeStore;
  updateRuntime: RuntimeStore['update'];
  container: HTMLElement | null;
  eventTarget: EventTarget;
  pageInfo: PageInfoPort;
  hasCustomPageInfo: boolean;
  readonly displayInputs: RuntimeStore['displayInputs'];
  readonly dataGateway: RuntimeStore['dataGateway'];
  readonly workbenchGateway: RuntimeStore['workbenchGateway'];
  readonly aiSummary: AiSummaryConfig;
  embedded: boolean;
  dialogueAdapter: DialogueAdapter;
  authoring: AuthoringIntegration | null;
  dataContext: DataContextPort | null;
  inspectorTelemetry?: InspectorTelemetryPort;
};
export function usePlatformServices(): PlatformServices {
  const services = getContext<PlatformServices>(PLATFORM_CONTEXT);
  if (!services) {
    throw Error('平台实例尚未初始化。');
  }
  return services;
}
