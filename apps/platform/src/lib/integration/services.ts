import { getContext } from 'svelte';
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
import { createPanguDialogueAdapter, panguDialogueAdapter } from '../dialogue/runtime';
import type { AuthoringIntegration } from '../dialogue/authoring-integration';
export const PLATFORM_CONTEXT = Symbol('platform-services');
export function createPlatformServices(
  session: ReturnType<typeof createPlatformSession>,
  navigation: PlatformNavigation,
  options: {
    embedded: boolean;
    container?: HTMLElement;
    eventTarget?: EventTarget;
    displayInputs?: unknown;
    filterCandidates?: unknown;
    runtime?: PlatformRuntimeBindings;
    dialogueAdapter?: DialogueAdapter;
    readPanguDeployment?: ReadPanguDeployment;
    authoring?: AuthoringIntegration;
    pageInfo?: PageInfoPort;
    dataContext?: DataContextPort;
    aiSummary?: AiSummaryConfig;
  },
): PlatformServices {
  if (options.displayInputs !== undefined && !isDisplayInputs(options.displayInputs)) {
    throw Error('displayInputs必须实现getSnapshot/subscribe');
  }
  const legacyDisplayInputs = isDisplayInputs(options.displayInputs) ? options.displayInputs : undefined;
  const candidates = platformFilterCandidates(options.filterCandidates, session);
  const config = session.readConfig();
  const workSession = createWorkSession({
    scope: {
      actorId: config?.operatorId ?? '',
      workspaceId: config?.workspaceId ?? '',
      pageId: '__platform-work-session__',
      serviceTarget: JSON.stringify([config?.pageMetadataBaseUrl, config?.dqeEndpoint]),
    },
    base: navigation.base,
    origin: location.origin,
  });
  session.onInvalidate((): void => workSession.dispose());
  const assets = createPageAssetServices({
    readConfig: session.readConfig,
    fetchImpl: session.fetchImpl,
    isSessionActive: session.isActive,
  });
  const dialogueAdapter =
    options.dialogueAdapter ??
    (options.readPanguDeployment === undefined
      ? panguDialogueAdapter
      : createPanguDialogueAdapter(options.readPanguDeployment));
  const dialogueSessions = dialogueAdapter.agent
    ? createDialogueSessions(dialogueAdapter.agent)
    : undefined;
  session.onInvalidate((): void => dialogueSessions?.dispose());
  const defaultWorkbenchGateway = withWorkbenchQueryCache(
    { ...createWorkbenchDqeGateway(session.fetchImpl, session.readConfig), ...candidates },
    {
      scopeKey: (): string[] | null => {
        const current = session.readConfig();
        return current
          ? [current.dqeEndpoint, current.authToken, current.operatorId, current.workspaceId]
          : null;
      },
    },
  );
  session.onInvalidate((): void => defaultWorkbenchGateway.clear());
  const defaultDataGateway = {
    ...createInjectedDqeGateway(session.fetchImpl, undefined, session.readConfig),
    ...candidates,
  };
  const runtime = createRuntimeBindingsStore(
    {
      dataGateway: defaultDataGateway,
      workbenchGateway: defaultWorkbenchGateway,
      displayInputs: legacyDisplayInputs,
      filterCandidates: candidates,
      aiSummary: options.aiSummary ?? defaultAiSummary,
    },
    options.runtime,
  );
  const eventTarget = options.eventTarget ?? options.container ?? new EventTarget();
  return {
    workSession,
    ...assets,
    session,
    navigation,
    dialogueSessions,
    runtime,
    updateRuntime: runtime.update,
    container: options.container,
    eventTarget,
    pageInfo: options.pageInfo ?? createPageInfoPort(assets.pageAssets),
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
    authoring: options.authoring,
    dataContext: options.dataContext,
  };
}
type RuntimeStore = ReturnType<typeof createRuntimeBindingsStore>;
export type PlatformServices = ReturnType<typeof createPageAssetServices> & {
  session: ReturnType<typeof createPlatformSession>;
  workSession: ReturnType<typeof createWorkSession>;
  navigation: PlatformNavigation;
  dialogueSessions: ReturnType<typeof createDialogueSessions> | undefined;
  runtime: RuntimeStore;
  updateRuntime: RuntimeStore['update'];
  container: HTMLElement | undefined;
  eventTarget: EventTarget;
  pageInfo: PageInfoPort;
  readonly displayInputs: RuntimeStore['displayInputs'];
  readonly dataGateway: RuntimeStore['dataGateway'];
  readonly workbenchGateway: RuntimeStore['workbenchGateway'];
  readonly aiSummary: AiSummaryConfig;
  embedded: boolean;
  dialogueAdapter: DialogueAdapter;
  authoring: AuthoringIntegration | undefined;
  dataContext: DataContextPort | undefined;
};
export function usePlatformServices(): PlatformServices {
  const services = getContext<PlatformServices>(PLATFORM_CONTEXT);
  if (!services) {
    throw Error('平台实例尚未初始化。');
  }
  return services;
}
