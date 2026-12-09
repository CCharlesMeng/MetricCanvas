import {createDialogueSessions} from '../dialogue/sessions';
import {createPageInfoPort} from '../page-assets/info';
import type {DataContextPort, PageInfoPort, ReadPanguDeployment} from './contract';
import {platformFilterCandidates} from './filter-candidates';
import {isDisplayInputs} from '@metriccanvas/engine';
import {aiSummary as defaultAiSummary} from '@metriccanvas/engine/ui/ai-summary/yunbao-assistant';
import type {AiSummaryConfig} from '@metriccanvas/engine/ui/types';
import {createWorkSession} from '../workbench/session/work-session';
import {createWorkbenchDqeGateway} from '../workbench/data-gateway';
import {withWorkbenchQueryCache} from '../workbench/workbench-query-cache';
import { getContext } from 'svelte';
import { createInjectedDqeGateway } from '@metriccanvas/application-runtime';
import { createPageAssetServices } from '../page-assets';
import { createPlatformSession } from './session';
import type { PlatformNavigation } from './navigation';
import type { DialogueAdapter } from '../dialogue/port';
import { createPanguDialogueAdapter, panguDialogueAdapter } from '../dialogue/runtime';
import type { AuthoringIntegration } from '../dialogue/authoring-integration';
export const PLATFORM_CONTEXT = Symbol('platform-services');
export function createPlatformServices(session: ReturnType<typeof createPlatformSession>, navigation: PlatformNavigation, options: {
  embedded: boolean; displayInputs?:unknown; filterCandidates?:unknown; dialogueAdapter?: DialogueAdapter; readPanguDeployment?: ReadPanguDeployment; authoring?: AuthoringIntegration; pageInfo?:PageInfoPort; dataContext?:DataContextPort; aiSummary?:AiSummaryConfig;
}) {
  if(options.displayInputs!==undefined&&!isDisplayInputs(options.displayInputs))throw Error('displayInputs必须实现getSnapshot/subscribe');
  const displayInputs=isDisplayInputs(options.displayInputs)?options.displayInputs:undefined;
  const candidates=platformFilterCandidates(options.filterCandidates,session);
  const config=session.readConfig();
  const workSession=createWorkSession({scope:{actorId:config?.operatorId??'',workspaceId:config?.workspaceId??'',pageId:'__platform-work-session__',serviceTarget:JSON.stringify([config?.pageMetadataBaseUrl,config?.dqeEndpoint])},base:navigation.base,origin:location.origin});
  session.onInvalidate(()=>workSession.dispose());
  const assets=createPageAssetServices({readConfig:session.readConfig,fetchImpl:session.fetchImpl});
  const dialogueAdapter=options.dialogueAdapter??(options.readPanguDeployment===undefined
    ?panguDialogueAdapter:createPanguDialogueAdapter(options.readPanguDeployment));
  const dialogueSessions=dialogueAdapter.agent?createDialogueSessions(dialogueAdapter.agent):undefined;
  session.onInvalidate(()=>dialogueSessions?.dispose());
  const workbenchGateway=withWorkbenchQueryCache(
    {...createWorkbenchDqeGateway(session.fetchImpl,session.readConfig),...candidates},
    {
      scopeKey:()=>{
        const current=session.readConfig();
        return current
          ?[current.dqeEndpoint,current.authToken,current.operatorId,current.workspaceId]
          :null;
      },
    },
  );
  session.onInvalidate(()=>workbenchGateway.clear());
  return {workSession,displayInputs,...assets,session,navigation,dialogueSessions,
    pageInfo:options.pageInfo??createPageInfoPort(assets.pageAssets),
    workbenchGateway,
    dataGateway:{...createInjectedDqeGateway(session.fetchImpl,undefined,session.readConfig),...candidates},
    embedded:options.embedded,
    aiSummary:options.aiSummary??defaultAiSummary,
    dialogueAdapter, authoring:options.authoring, dataContext:options.dataContext};
}
export type PlatformServices = ReturnType<typeof createPlatformServices>;
export function usePlatformServices(): PlatformServices {
  const services = getContext<PlatformServices>(PLATFORM_CONTEXT);
  if (!services) throw Error('平台实例尚未初始化。');
  return services;
}
