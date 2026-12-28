<script lang="ts">
  import { createDataInspector } from '@metriccanvas/engine';
  import {
    captureBody,
    fullEnabled,
    type RepairContext,
    type RepairPlan,
  } from './workbench/ai-bridge/repair-turn';
  import DiagnosticAction from './DiagnosticAction.svelte';
  import {
    activeTargetComponentId,
    locatorOfAnyComponent,
  } from './workbench/editing/child-locator';
  import { componentDataSlots } from './workbench/data-studio/data-source-studio';
  import type { AuthoringIntegration } from './dialogue/authoring-integration';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import PanguDialogue from './dialogue/PanguDialogue.svelte';
  import { createHref } from './integration/routes';
  import { usePlatformServices } from './integration/services';
  import { createAssetManagement } from './page-assets/management';
  import {
    unavailableHumanConfirmation,
    unavailablePublicationPort,
  } from './workbench/publishing/authoring-publication';
  import { unavailableStableSave } from './workbench/session/authoring-sync';
  import DataSourceStudio from './workbench/data-studio/DataSourceStudio.svelte';
  import Inspector from './workbench/editing/Inspector.svelte';
  import MetadataJsonDrawer from './workbench/MetadataJsonDrawer.svelte';
  import WorkbenchCanvasStage from './workbench/WorkbenchCanvasStage.svelte';
  import WorkbenchHeaderBar from './workbench/WorkbenchHeaderBar.svelte';
  import WorkbenchPageManagementDialog from './workbench/WorkbenchPageManagementDialog.svelte';
  import WorkbenchStatusBanners from './workbench/WorkbenchStatusBanners.svelte';
  import {
    applyWorkbenchComponentEdit,
    applyWorkbenchDraftResult,
    applyWorkbenchPropertyEdit,
    applyWorkbenchReportDateEdit,
    changeWorkbenchComponentType,
    commitWorkbenchPageTitle,
    deleteWorkbenchChild,
    directPublishWorkbench,
    dispatchWorkbenchAuthoringIntent,
    executeWorkbenchSaveRevision,
    handleWorkbenchNoticeAction,
    manageWorkbenchPageRecord,
    moveWorkbenchChild,
    moveWorkbenchComponentFromList,
    readWorkbenchSavedPreview,
    redoWorkbenchEdit,
    selectWorkbenchComponentFromList,
    selectWorkbenchLocator,
    undoWorkbenchEdit,
    type PageAuthoringWorkbenchProps,
  } from './workbench/workbench-actions';
  import { locatorKey } from './workbench/editing/child-locator';
  import { createInspectorTelemetryTracker } from './workbench/editing/inspector-telemetry';
  import type { PropertyEdit } from './workbench/editing/property-edit';
  import { buildWorkbenchCoordinator, mountWorkbenchSession } from './workbench/mount-workbench';
  import { getWorkbenchConfirmations } from './workbench/workbench-confirmations.svelte';
  import {
    isNarrowWorkbenchWidth,
    readMetaTitle,
    WorkbenchStore,
  } from './workbench/workbench-store.svelte';

  const services = usePlatformServices();
  let diagnosticSurface = $state.raw<HTMLElement>();
  const { pageAuthoringPort, pageSavePort } = services;
  const { resolve } = services.navigation;
  const readRuntimeConfig = services.session.readConfig;
  const dataGateway = $derived(services.runtime.workbenchGateway);

  const {
    taskUrl,
    active = true,
    showPageInfo = false,
    onBusyChange,
    parameterInstancePort,
    parameterContextRef,
    onParameterInstanceReady,
    parameterSourcePort,
    dialogueAdapter = services.dialogueAdapter,
    readSavedDraft,
    authoringPort = pageAuthoringPort,
    stableSavePort = authoringPort === pageAuthoringPort ? pageSavePort : unavailableStableSave,
    languagePort = services.authoring?.language,
    onLanguageReady,
    languageRecoveryPort,
    onLanguageRecoveryReady,
    publicationPort = unavailablePublicationPort,
    humanConfirmation = unavailableHumanConfirmation,
  }: PageAuthoringWorkbenchProps = $props();

  const coordinator = untrack((): ReturnType<typeof buildWorkbenchCoordinator> =>
    buildWorkbenchCoordinator({
      taskUrl,
      readRuntimeConfig,
      authoringPort,
      readSavedDraft,
    }),
  );
  const store = new WorkbenchStore(coordinator, {
    confirmations: getWorkbenchConfirmations(),
    settingsOpen: untrack((): boolean => taskUrl?.searchParams.get('info') === '1'),
  });
  const inspectorScope = $derived(
    store.previewOpen ? (store.previewRef ?? 'preview') : (store.authoring.ref?.pageId ?? 'edit'),
  );
  const dataInspector = $derived.by(() => {
    void inspectorScope;
    const port = dialogueAdapter.agent;
    const allow = !store.previewOpen && taskUrl?.searchParams.get('sessionId') && fullEnabled(port);
    const limit = port?.maxChatRequestBytes ?? 0;
    return active && (services.runtime.canInspectData ?? !services.embedded) === true
      ? createDataInspector(
          allow
            ? (token, request, response): void => {
                if (store.cloudAgent && fullEnabled(port)) {
                  captureBody(token, request, response, limit);
                }
              }
            : undefined,
        )
      : undefined;
  });
  let repairProgress = $state('');
  function repairContext(): RepairContext | undefined {
    const port = dialogueAdapter.agent;
    const sessionId = store.dialogueContext?.sessionId;
    const isInteractiveWorkbench =
      active && !store.previewOpen && !store.instanceState.document && !store.loading;
    const isModalIdle = !store.publicationOpen && !store.parameterReviewOpen;
    if (!isInteractiveWorkbench || !isModalIdle) {
      return undefined;
    }
    if (!port?.supportsDataRepair || !sessionId || !store.cloudAgent) {
      return undefined;
    }
    if (!store.currentDocument || !dataInspector) {
      return undefined;
    }
    return {
      port,
      reader: dataInspector,
      document: store.currentDocument as unknown as RepairContext['document'],
      sessionId,
    };
  }
  async function sendRepair(plan: RepairPlan, ids: string[]): Promise<void> {
    const agent = store.cloudAgent;
    if (!agent || store.saveBlocked || !plan.current()) {
      return;
    }
    store.chatCollapsed = false;
    if (isNarrowViewport()) {
      store.mobilePanel = 'chat';
    }
    const prefix = `${ids.join('、')} · `;
    repairProgress = `${prefix}正在排查，仅修改当前工作副本`;
    await agent.startDataRepair(plan);
    const result = agent.snapshot();
    if (result.phase === 'completed') {
      repairProgress = `${prefix}对话已结束，请按原条件复验。`;
    } else {
      repairProgress = `${prefix}${result.phase === 'unknown' ? '结果待核实，请先查看对话。' : result.message}`;
    }
  }
  $effect(() => {
    void inspectorScope;
    repairProgress = '';
  });
  const inspectorTelemetry = createInspectorTelemetryTracker(services.inspectorTelemetry);
  const recordManager = createAssetManagement(
    services.pageAssets,
    undefined,
    undefined,
    services.session.readConfig,
    services.workSession.canMutate,
  );

  // Coordinator owns the working copy; UI only projects snapshots and forwards intents.
  onMount((): (() => void) =>
    mountWorkbenchSession({
      store,
      taskUrl,
      services,
      authoringPort,
      stableSavePort,
      dialogueAdapter,
      languagePort,
      onLanguageReady,
      languageRecoveryPort,
      onLanguageRecoveryReady,
      parameterInstancePort,
      parameterContextRef,
      onParameterInstanceReady,
      parameterSourcePort,
      publicationPort,
      humanConfirmation,
      getActive: (): boolean => active,
    }),
  );

  $effect((): void => {
    void store.selectedComponent?.componentId;
    if (store.previewOpen) {
      store.dataStudioSlot = null;
    }
  });
  let lastStudioSelectionKey = '';
  $effect((): void => {
    const key = locatorKey(store.selectedComponent);
    if (key !== lastStudioSelectionKey) {
      store.dataStudioSlot = null;
      lastStudioSelectionKey = key;
    }
  });
  let lastTelemetrySessionKey = '';
  $effect((): void => {
    const componentType = store.selectedView?.componentType ?? '';
    const open =
      !store.previewOpen && (!store.inspectorCollapsed || store.mobilePanel === 'inspector');
    const key =
      open && componentType ? `${locatorKey(store.selectedComponent)}:${componentType}` : '';
    if (key === lastTelemetrySessionKey) {
      return;
    }
    if (key && componentType) {
      inspectorTelemetry.recordPanelOpen(componentType);
      lastTelemetrySessionKey = key;
      return;
    }
    if (lastTelemetrySessionKey) {
      inspectorTelemetry.recordPanelClose();
    }
    lastTelemetrySessionKey = key;
  });
  $effect((): void => {
    if (!active) {
      store.activated = false;
      return;
    }
    if (store.activateTask) {
      store.activateTask();
    }
  });
  $effect((): void => {
    onBusyChange?.(store.hasBackgroundWork);
  });
  onDestroy((): void => {
    onBusyChange?.(false);
  });
  $effect((): void => {
    if (active && showPageInfo) {
      store.settingsOpen = true;
    }
  });
  $effect((): ReturnType<NonNullable<AuthoringIntegration['connect']>> => {
    if (active && store.language) {
      return services.authoring?.connect?.(store.language);
    }
    return undefined;
  });
  $effect((): (() => void) => {
    let current = true;
    if (taskUrl && store.authoring.draft) {
      void services.workSession
        .bind(
          taskUrl,
          String(store.authoring.draft.pageDocument.id),
          store.authoring.ref?.resourceId,
        )
        .then((address): void => {
          if (!current || !active || !address) {
            return;
          }
          if (new URL(address, taskUrl).href !== services.navigation.current().href) {
            void services.navigation.navigate(address, {
              replaceState: true,
              skipLeaveGuard: true,
            });
          }
        })
        .catch((error: unknown): void => {
          if (current) {
            store.editError = error instanceof Error ? error.message : String(error);
          }
        });
    }
    return (): void => {
      current = false;
    };
  });
  const publishDisabled = $derived.by((): boolean => {
    if (store.cloudAgent) {
      return store.saveBlocked;
    }
    if (publicationPort.available) {
      return !store.authoring.ref || store.authoring.languageLocked;
    }
    return (
      !store.authoring.ref ||
      store.authoring.dirty ||
      store.saveBlocked ||
      store.authoring.sync?.phase === 'saving'
    );
  });
  const publishTooltip = $derived.by((): string => {
    if (!store.authoring.ref && !store.cloudAgent) {
      return '请先保存草稿后再发布';
    }
    if (store.authoring.dirty && !store.cloudAgent && !publicationPort.available) {
      return '请先保存草稿后再发布';
    }
    return '发布页面';
  });
  function triggerTopbarPublish(): void {
    if (store.cloudAgent) {
      void store.cloudAgent.start('请发布当前页面元数据。', 'publish');
    } else if (publicationPort.available) {
      store.publicationOpen = !store.publicationOpen;
    } else {
      void directPublishWorkbench(store);
    }
  }
  function isNarrowViewport(): boolean {
    return isNarrowWorkbenchWidth(store.workbenchElement?.clientWidth);
  }
  function handleToggleChatPanel(): void {
    if (isNarrowViewport()) {
      store.toggleMobilePanel('chat');
    } else {
      store.toggleChatPanel();
    }
  }
  let resizingChat = $state(false);
  let resizeStartX = 0;
  let resizeStartWidth = 0;

  function beginChatResize(event: PointerEvent): void {
    if (event.button !== 0 || isNarrowViewport() || store.chatCollapsed) {
      return;
    }
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    resizingChat = true;
    resizeStartX = event.clientX;
    resizeStartWidth = store.chatWidth;
    event.preventDefault();
  }

  function moveChatResize(event: PointerEvent): void {
    if (!resizingChat) {
      return;
    }
    store.setChatWidth(resizeStartWidth + (event.clientX - resizeStartX));
  }

  function endChatResize(event: PointerEvent): void {
    if (!resizingChat) {
      return;
    }
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }
    resizingChat = false;
  }

  function handleChatResizeKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      store.setChatWidth(store.chatWidth + 20);
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      store.setChatWidth(store.chatWidth - 20);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      store.resetChatWidth();
    }
  }

  const CHART_VALUE_TELEMETRY_KEYS: Readonly<Record<string, string>> = {
    binding: 'valueField',
    value: 'value',
    format: 'format',
    unit: 'unit',
    currency: 'currency',
    source: 'valueField',
  };

  function propertyEditFieldKey(edit: PropertyEdit): string {
    switch (edit.kind) {
      case 'property':
        return edit.name;
      case 'chart-empty':
        return 'emptyBehavior';
      case 'chart-series-add':
      case 'series-label':
        return 'series';
      case 'chart-value':
        return edit.scope === 'series'
          ? 'series'
          : (CHART_VALUE_TELEMETRY_KEYS[edit.key] ?? edit.key);
      case 'metric-row':
        return edit.rows;
      case 'table-column':
        return 'columns';
      case 'table-pinned':
        return 'pinnedTop';
      case 'report-export':
        return 'exportButtons';
      case 'metric-before':
        return 'layout.before';
      case 'presentation':
        return edit.field;
    }
  }

  function handlePropertyEdit(edit: PropertyEdit): string | undefined {
    const componentType = store.selectedView?.componentType;
    const error = applyWorkbenchPropertyEdit(store, edit);
    if (!error && componentType) {
      inspectorTelemetry.recordFieldEdit(componentType, propertyEditFieldKey(edit));
    }
    return error;
  }

  function handleComponentEdit(edit: { title?: string; span?: number }): void {
    const componentType = store.selectedView?.componentType;
    applyWorkbenchComponentEdit(store, edit);
    if (!componentType || store.editError) {
      return;
    }
    let fieldKey = 'layout.span';
    if (edit.title !== undefined) {
      fieldKey = componentType === 'iocHeader' ? 'identity' : 'title';
    }
    inspectorTelemetry.recordFieldEdit(componentType, fieldKey);
  }

  async function handleWorkbenchUndo(): Promise<void> {
    await undoWorkbenchEdit(store);
    if (!store.editError) {
      inspectorTelemetry.recordUndo();
    }
  }

  const dialogueContextWithTelemetry = $derived.by((): typeof store.dialogueContext => {
    const ctx = store.dialogueContext;
    if (!ctx?.submit) {
      return ctx;
    }
    const submit = ctx.submit;
    return {
      ...ctx,
      submit: (question: string): Promise<void> => {
        inspectorTelemetry.recordEscape('ai');
        return submit(question);
      },
    };
  });

  async function locateData(
    component: string,
    slot: string,
    id: string,
    studio: boolean,
  ): Promise<void> {
    const draft = store.currentDraft;
    if (!draft || store.previewOpen) {
      return;
    }
    if (store.loading || store.savePending) {
      return;
    }
    const locator = locatorOfAnyComponent(draft.canvasDocument, component);
    const target = componentDataSlots(draft, locator).find(
      (s): boolean => s.slot === slot && s.dataSourceId === id,
    );
    if (!locator || !target) {
      return;
    }
    selectWorkbenchLocator(store, locator);
    if (isNarrowViewport()) {
      store.mobilePanel = 'inspector';
    } else {
      store.inspectorCollapsed = false;
    }
    await tick();
    const stillSameSelection =
      store.currentDraft === draft &&
      !store.previewOpen &&
      locatorKey(store.selectedComponent) === locatorKey(locator);
    if (studio && stillSameSelection) {
      store.dataStudioSlot = target;
    }
  }

  function handleToggleInspectorPanel(): void {
    if (isNarrowViewport()) {
      store.toggleMobilePanel('inspector');
    } else {
      store.toggleInspectorPanel();
    }
  }
</script>

<svelte:head>
  {#if !services.embedded}<title>MetricCanvas 页面搭建工作台</title>{/if}
</svelte:head>

<div
  bind:this={store.workbenchElement}
  class="workbench"
  class:reading={store.previewOpen}
  class:chat-collapsed={store.chatCollapsed}
  class:inspector-collapsed={store.inspectorCollapsed}
  class:resizing-chat={resizingChat}
  class:mobile-chat={store.mobilePanel === 'chat'}
  class:mobile-inspector={store.mobilePanel === 'inspector'}
  style:--analysis-rail-w={`${store.chatWidth}px`}
  data-testid="workbench"
>
  {#snippet diagnostics()}
    {#if active && dataInspector && store.currentDocument && !store.parameterReviewOpen && !store.publicationOpen}
      <DiagnosticAction
        surface={diagnosticSurface}
        reader={dataInspector}
        register={services.runtime.onDataInspector}
        locale={services.runtime.locale}
        repair={store.previewOpen || store.instanceState.document ? undefined : repairContext}
        send={sendRepair}
        progress={repairProgress}
        busy={store.saveBlocked || store.loading}
        selected={store.previewOpen ? null : activeTargetComponentId(store.selectedComponent)}
        locate={store.previewOpen || store.instanceState.document ? undefined : locateData}
      />
    {/if}
  {/snippet}
  <WorkbenchHeaderBar
    {diagnostics}
    previewOpen={store.previewOpen}
    previewRef={store.previewRef}
    savedPreviewTitle={store.savedPreviewTitle}
    savedPreviewNumber={store.savedPreviewNumber}
    savedPreviewStatus={store.savedPreviewStatus}
    displayTitle={store.displayTitle}
    authoring={store.authoring}
    currentDraft={store.currentDraft}
    hasCurrentDocument={!!store.currentDocument}
    pageModel={store.pageModel}
    titleIsBound={store.titleIsBound}
    replaceBoundTitle={store.replaceBoundTitle}
    savePending={store.savePending}
    saveBlocked={store.saveBlocked}
    loading={store.loading}
    settingsOpen={store.settingsOpen}
    chatCollapsed={store.chatCollapsed}
    inspectorCollapsed={store.inspectorCollapsed}
    autoSavedLabel={store.autoSavedLabel}
    {publishDisabled}
    {publishTooltip}
    onExitPreview={(): void => store.exitPreview()}
    onChangePreviewSource={(v): void => store.setPreviewSource(v)}
    onNavigateBack={(): Promise<boolean> =>
      services.navigation.navigate(services.workSession.snapshot().directory)}
    onSavePageTitle={(v): void => commitWorkbenchPageTitle(store, v)}
    onReplaceBoundTitle={(): void => {
      store.replaceBoundTitle = true;
    }}
    onTogglePreview={(): void => store.togglePreview()}
    onToggleChatPanel={handleToggleChatPanel}
    onToggleInspectorPanel={handleToggleInspectorPanel}
    onUndo={handleWorkbenchUndo}
    onRedo={(): Promise<void> => redoWorkbenchEdit(store)}
    onOpenSettings={(): void => {
      store.settingsOpen = true;
    }}
    onSaveRevision={(): Promise<void> => executeWorkbenchSaveRevision(store)}
    onPublish={triggerTopbarPublish}
  />

  {#if store.mobilePanel && !store.previewOpen}
    <button
      type="button"
      class="mobile-drawer-backdrop"
      aria-label="关闭侧边面板"
      onclick={(): void => store.closeMobilePanel()}
    ></button>
  {/if}

  <aside class="chat" aria-label="分析会话" data-testid="workbench-track">
    {#if active}<PanguDialogue
        adapter={dialogueAdapter}
        context={dialogueContextWithTelemetry}
        onCollapse={(): void => {
          store.chatCollapsed = true;
          store.closeMobilePanel();
        }}
      />{/if}
    {#if !store.chatCollapsed && !store.previewOpen}
      <button
        type="button"
        class="chat-resizer"
        aria-label="调整对话栏宽度"
        title="拖动调整对话栏宽度，双击重置"
        data-testid="chat-resizer"
        onpointerdown={beginChatResize}
        onpointermove={moveChatResize}
        onpointerup={endChatResize}
        onpointercancel={endChatResize}
        ondblclick={(): void => store.resetChatWidth()}
        onkeydown={handleChatResizeKey}
      ></button>
    {/if}
  </aside>

  <main
    bind:this={diagnosticSurface}
    class="canvas"
    aria-label="页面画布"
    data-testid="workbench-track"
  >
    {#if store.settingsOpen && !store.previewOpen}
      <WorkbenchPageManagementDialog
        open={store.settingsOpen}
        onClose={(): void => {
          store.settingsOpen = false;
        }}
        onNewPage={(): Promise<boolean> =>
          services.navigation.navigate(createHref(services.navigation.base, { newTask: true }))}
        hasParameterReview={!!store.parameterReview}
        onToggleParameterReview={(): void => {
          store.parameterReviewOpen = !store.parameterReviewOpen;
        }}
        hasCloudAgent={!!store.cloudAgent}
        onCloudPublish={(): Promise<void> | undefined =>
          store.cloudAgent?.start('请发布当前页面元数据。', 'publish')}
        publicationAvailable={publicationPort.available}
        onTogglePublication={(): void => {
          store.publicationOpen = !store.publicationOpen;
        }}
        onDirectPublish={(): Promise<void> => directPublishWorkbench(store)}
        hasAssetsPort={!!authoringPort.assets}
        hasHistoryCapability={authoringPort.capabilities.history}
        onToggleHistory={(): void => {
          store.historyOpen = !store.historyOpen;
        }}
        authoring={store.authoring}
        pageModel={store.pageModel}
        stableSaveDelivery={stableSavePort.delivery}
        bind:retainDimensionValues={store.retainDimensionValues}
        onToggleRetainDimensionValues={(checked): void =>
          coordinator.setRetainDimensionValues(checked)}
        onRetrySync={(): Promise<void> => coordinator.retrySync()}
        savePending={store.savePending}
        saveBlocked={store.saveBlocked}
        loading={store.loading}
        historyOpen={store.historyOpen}
        hasCurrentDocument={!!store.currentDocument}
        onOpenMetadata={(): void => {
          store.settingsOpen = false;
          store.metadataOpen = true;
          inspectorTelemetry.recordEscape('json');
        }}
        onManagePageRecord={(action, version): Promise<void> =>
          manageWorkbenchPageRecord({ store, services, recordManager }, action, version)}
        listHistory={coordinator.listHistory}
        restoreRevision={coordinator.restoreRevision}
      />
    {/if}

    <WorkbenchStatusBanners
      recoveryState={store.recoveryState}
      languageRecovery={store.languageRecovery}
      languageState={store.languageState}
      language={store.language}
      cloudState={store.cloudState}
      authoring={store.authoring}
      stableSaveDelivery={stableSavePort.delivery}
      saveNotice={store.saveNotice}
      saveError={store.saveError}
      editError={store.editError}
      suppressSavedNotice={store.silentAutoSave}
      manageHref={resolve('/manage')}
      onCheckRecovery={(): Promise<void> | undefined =>
        store.languageRecovery?.check(
          (taskUrl ?? services.navigation.current()).searchParams.get('page'),
        )}
      onPreviewRecovery={(ref): void => store.openRecoveryPreview(ref)}
      onNoticeAction={(kind): void =>
        void handleWorkbenchNoticeAction(
          store,
          kind,
          (taskUrl ?? services.navigation.current()).searchParams.get('page'),
          (): Promise<boolean> =>
            services.navigation.navigate(services.workSession.snapshot().directory),
          (taskUrl ?? services.navigation.current()).searchParams.get('resource'),
        )}
    />

    <WorkbenchCanvasStage
      {dataInspector}
      {active}
      previewOpen={store.previewOpen}
      previewRef={store.previewRef}
      parameterReviewOpen={store.parameterReviewOpen}
      parameterReview={store.parameterReview}
      publicationOpen={store.publicationOpen}
      publication={store.publication}
      currentDocument={store.currentDocument}
      currentDraft={store.currentDraft}
      selectedComponent={store.selectedComponent}
      savePending={store.savePending}
      loading={store.loading}
      hasCloudAgent={!!store.cloudAgent}
      allowDelete={(store.pageModel?.components.length ?? 0) > 1}
      instanceState={store.instanceState}
      {dataGateway}
      runtime={services.runtime}
      aiSummary={services.runtime.aiSummary}
      displayInputs={services.runtime.displayInputs}
      readSavedPreview={(p, r, s): ReturnType<typeof readWorkbenchSavedPreview> =>
        readWorkbenchSavedPreview(store, p, r, s)}
      onCloseParameterInstance={(): void => store.parameterInstance?.close()}
      onAuthoringIntent={(intent): void => dispatchWorkbenchAuthoringIntent(store, intent)}
    />
  </main>

  <aside
    class="inspector-track"
    aria-label="检查器"
    data-testid="workbench-track"
    data-contract-critical
  >
    <Inspector
      pageModel={store.pageModel}
      selected={store.selectedComponent}
      selectedView={store.selectedView}
      selectedSpan={store.selectedSpan}
      selectedColumnCount={store.selectedColumnCount}
      pageTitle={readMetaTitle(store.currentDraft)}
      pageDisplayTitle={store.displayTitle}
      pageTitleIsBound={store.titleIsBound}
      onEditPageTitle={(value): void => commitWorkbenchPageTitle(store, value)}
      onClearSelection={(): void => {
        store.selectedComponent = null;
      }}
      dateDraft={store.currentDraft}
      onApplyDraft={(result): void => applyWorkbenchDraftResult(store, result)}
      onRecordFieldEdit={(componentType, fieldKey): void =>
        inspectorTelemetry.recordFieldEdit(componentType, fieldKey)}
      onOpenDataStudio={(slot): void => {
        store.dataStudioSlot = slot;
      }}
      onDateEdit={(edit): void => applyWorkbenchReportDateEdit(store, edit)}
      properties={store.inspectorProperties}
      onPropertyEdit={handlePropertyEdit}
      candidates={store.typeCandidates}
      fieldRows={store.selectedFieldRows}
      busy={store.savePending || store.previewOpen || store.loading}
      onSelectType={(type): void => changeWorkbenchComponentType(store, type)}
      onSelectComponent={(id): void => selectWorkbenchComponentFromList(store, id)}
      onSelectLocator={(locator): void => selectWorkbenchLocator(store, locator)}
      onMoveComponent={(intent): void => moveWorkbenchComponentFromList(store, intent)}
      onMoveChild={(locator, toIndex): void => moveWorkbenchChild(store, locator, toIndex)}
      onDeleteChild={(locator): void => deleteWorkbenchChild(store, locator)}
      onEdit={handleComponentEdit}
    />
  </aside>

  {#if store.dataStudioSlot && store.currentDraft && store.selectedComponent && store.selectedView}
    <DataSourceStudio
      open={true}
      draft={store.currentDraft}
      locator={store.selectedComponent}
      componentTitle={store.selectedView.title ?? store.selectedView.componentLabel}
      slot={store.dataStudioSlot.slot}
      dataSourceId={store.dataStudioSlot.dataSourceId}
      {dataGateway}
      {dataInspector}
      dataContextPort={services.dataContext ?? undefined}
      busy={store.savePending || store.previewOpen || store.loading}
      onClose={(): void => {
        store.dataStudioSlot = null;
      }}
      onApplyDraft={(result): void => applyWorkbenchDraftResult(store, result)}
      onRebound={(newId): void => store.rebindDataStudioSlot(newId)}
    />
  {/if}

  {#if store.metadataOpen && store.currentDocument && store.pageModel}
    <MetadataJsonDrawer
      document={store.currentDocument}
      pageId={store.pageModel.pageId}
      transient={store.pageModel.transient}
      onclose={(): void => {
        store.metadataOpen = false;
        void tick().then((): void => store.metadataEntryEl?.focus());
      }}
    />
  {/if}
</div>

<style>
  .workbench {
    position: relative;
    display: grid;
    grid-template-columns: var(--analysis-rail-w) minmax(0, 1fr) var(--inspector-rail-w);
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
    min-height: 0;
    min-width: 0;
    background: var(--bg);
    overflow: hidden;
  }
  .workbench.reading {
    grid-template-columns: minmax(0, 1fr);
  }
  .workbench.reading .chat,
  .workbench.reading .inspector-track {
    display: none;
  }
  .workbench.reading .canvas {
    grid-column: 1;
  }
  .workbench.chat-collapsed:not(.reading) {
    grid-template-columns: 0px minmax(0, 1fr) var(--inspector-rail-w);
  }
  .workbench.chat-collapsed:not(.reading) .chat {
    display: none;
  }
  .workbench.inspector-collapsed:not(.reading) {
    grid-template-columns: var(--analysis-rail-w) minmax(0, 1fr) 0px;
  }
  .workbench.inspector-collapsed:not(.reading) .inspector-track {
    display: none;
  }
  .workbench.chat-collapsed.inspector-collapsed:not(.reading) {
    grid-template-columns: 0px minmax(0, 1fr) 0px;
  }
  .chat {
    position: relative;
    grid-column: 1;
    grid-row: 2;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    color: var(--text);
    background: var(--surface);
    border-right: 1px solid var(--line);
  }
  .chat-resizer {
    position: absolute;
    top: 0;
    right: -8px;
    bottom: 0;
    width: 16px;
    padding: 0;
    border: 0;
    background: transparent;
    z-index: 23;
    cursor: col-resize;
    touch-action: none;
  }
  .chat-resizer::before {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    width: 4px;
    height: 36px;
    border-radius: 999px;
    background: var(--border, #dbdbdb);
    transform: translate(-50%, -50%);
    opacity: 0.85;
    transition:
      background 0.15s ease,
      height 0.15s ease,
      opacity 0.15s ease;
  }
  .chat-resizer::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 2px;
    transform: translateX(-50%);
    background: transparent;
    transition: background 0.15s ease;
  }
  .chat-resizer:hover::after,
  .chat-resizer:focus-visible::after,
  .workbench.resizing-chat .chat-resizer::after {
    background: var(--info, #1476ff);
  }
  .chat-resizer:hover::before,
  .chat-resizer:focus-visible::before,
  .workbench.resizing-chat .chat-resizer::before {
    height: 48px;
    background: var(--info, #1476ff);
    opacity: 1;
  }
  .chat-resizer:focus-visible {
    outline: none;
  }
  .workbench.resizing-chat {
    user-select: none;
    cursor: col-resize;
  }
  .workbench.resizing-chat .chat > :not(.chat-resizer),
  .workbench.resizing-chat .canvas {
    pointer-events: none;
  }
  .canvas {
    grid-column: 2;
    grid-row: 2;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--bg);
  }
  .inspector-track {
    grid-column: 3;
    grid-row: 2;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--surface);
    border-left: 1px solid var(--line);
  }
  .inspector-track :global(.inspector) {
    width: 100%;
    height: 100%;
  }
  .mobile-drawer-backdrop {
    display: none;
  }
  @container platform (max-width: 760px) {
    .workbench {
      grid-template-columns: minmax(0, 1fr);
    }
    .chat,
    .inspector-track {
      display: none;
    }
    .chat-resizer {
      display: none;
    }
    .canvas {
      grid-column: 1;
    }
    .mobile-drawer-backdrop {
      display: block;
      position: absolute;
      inset: var(--contextbar-h) 0 0 0;
      z-index: 24;
      border: 0;
      padding: 0;
      background: rgba(0, 0, 0, 0.24);
      cursor: pointer;
    }
    .workbench.mobile-chat:not(.reading) .chat {
      display: flex;
      position: absolute;
      inset: var(--contextbar-h) auto 0 0;
      z-index: 25;
      width: min(360px, 90%);
      box-shadow: 4px 0 20px rgba(0, 0, 0, 0.14);
    }
    .workbench.mobile-inspector:not(.reading) .inspector-track {
      display: block;
      position: absolute;
      inset: var(--contextbar-h) 0 0 auto;
      z-index: 25;
      width: min(320px, 90%);
      box-shadow: -4px 0 20px rgba(0, 0, 0, 0.14);
    }
  }
</style>
