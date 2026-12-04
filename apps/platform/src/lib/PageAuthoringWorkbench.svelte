<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import PanguDialogue from './dialogue/PanguDialogue.svelte';
  import type { DialogueMountContext } from './dialogue/port';
  import { createHref } from './integration/routes';
  import { usePlatformServices } from './integration/services';
  import { createAssetManagement } from './page-assets/management';
  import type { DraftRef } from './workbench/authoring-coordinator';
  import type { createAuthoringLanguage } from './workbench/authoring-language';
  import type { createAuthoringLanguageRecovery } from './workbench/authoring-language-recovery';
  import { unavailableHumanConfirmation, unavailablePublicationPort, type createAuthoringPublication } from './workbench/authoring-publication';
  import { unavailableStableSave } from './workbench/authoring-sync';
  import { componentCandidatesFor, editComponent, type ComponentLocator } from './workbench/editing/document-edit';
  import type { createInlineParameterPublication } from './workbench/inline-parameter-publication';
  import Inspector from './workbench/editing/Inspector.svelte';
  import DataSourceStudio from './workbench/data-studio/DataSourceStudio.svelte';
  import type { ComponentDataSlotInfo } from './workbench/data-studio/data-source-studio';
  import MetadataJsonDrawer from './workbench/MetadataJsonDrawer.svelte';
  import type { createParameterInstanceSession } from './workbench/parameter-instance';
  import { propertyControls } from './workbench/editing/property-edit';
  import { editReportDate } from './workbench/editing/report-date-edit';
  import { workbenchPageViewModel } from './workbench/transient-page';
  import WorkbenchCanvasStage from './workbench/WorkbenchCanvasStage.svelte';
  import WorkbenchHeaderBar from './workbench/WorkbenchHeaderBar.svelte';
  import WorkbenchPageManagementDialog from './workbench/WorkbenchPageManagementDialog.svelte';
  import WorkbenchStatusBanners from './workbench/WorkbenchStatusBanners.svelte';
  import {
    applyWorkbenchDocumentEdit, applyWorkbenchPropertyEdit, changeWorkbenchComponentType,
    commitWorkbenchPageTitle, dispatchWorkbenchAuthoringIntent, executeWorkbenchSaveRevision,
    manageWorkbenchPageRecord, moveWorkbenchComponentFromList, readWorkbenchSavedPreview,
    relocateWorkbenchSelection, selectWorkbenchComponentFromList,
    type PageAuthoringWorkbenchProps, type WorkbenchActionState,
  } from './workbench/workbench-actions';
  import {
    buildWorkbenchCoordinator, isDraftTitleBound, mountWorkbenchSession,
    readDisplayTitle, readSelectedColumnCount, readSelectedFieldRows, readSelectedSpan,
    type ParameterInstanceViewState,
  } from './workbench/workbench-session';
  import type { createWorkingCopyAgent } from './workbench/ai-bridge/working-copy-agent';

  const services = usePlatformServices();
  const { pageAuthoringPort, pageSavePort } = services;
  const { resolve } = services.navigation;
  const readRuntimeConfig = services.session.readConfig;

  let {
    taskUrl, active = true, showPageInfo = false, parameterInstancePort, parameterContextRef,
    onParameterInstanceReady, parameterSourcePort, dialogueAdapter = services.dialogueAdapter,
    readSavedDraft, authoringPort = pageAuthoringPort,
    stableSavePort = authoringPort === pageAuthoringPort ? pageSavePort : unavailableStableSave,
    languagePort = services.authoring?.language, onLanguageReady, languageRecoveryPort,
    onLanguageRecoveryReady, publicationPort = unavailablePublicationPort,
    humanConfirmation = unavailableHumanConfirmation,
  }: PageAuthoringWorkbenchProps = $props();

  const coordinator = untrack(() => buildWorkbenchCoordinator({ taskUrl, readRuntimeConfig, authoringPort, readSavedDraft }));
  let cloudAgent = $state<ReturnType<typeof createWorkingCopyAgent> | null>(null);
  let cloudState = $state<ReturnType<ReturnType<typeof createWorkingCopyAgent>['snapshot']> | null>(null);
  let dialogueContext = $state.raw<DialogueMountContext | undefined>();
  let activateTask = $state<(() => void) | null>(null);
  let activated = false;
  let publication = $state<ReturnType<typeof createAuthoringPublication> | null>(null);
  let publicationOpen = $state(false);
  let parameterReview = $state<ReturnType<typeof createInlineParameterPublication> | null>(null);
  let parameterReviewOpen = $state(false);
  let parameterInstance = $state<ReturnType<typeof createParameterInstanceSession> | null>(null);
  let instanceState = $state<ParameterInstanceViewState>({ document: null, error: '', loading: false });
  let publicationBusy = $state(false);
  let language = $state<ReturnType<typeof createAuthoringLanguage> | null>(null);
  let languageState = $state<ReturnType<ReturnType<typeof createAuthoringLanguage>['snapshot']> | null>(null);
  let languageRecovery = $state<ReturnType<typeof createAuthoringLanguageRecovery> | null>(null);
  let recoveryState = $state<ReturnType<ReturnType<typeof createAuthoringLanguageRecovery>['snapshot']> | null>(null);
  let authoring = $state(coordinator.snapshot());

  const currentDraft = $derived(authoring.draft);
  const baseRevisionId = $derived(authoring.ref?.revisionId ?? null);
  const savePending = $derived(
    cloudState?.phase === 'preparing' || authoring.save?.status === 'pending' || authoring.languageLocked || publicationBusy,
  );
  const saveBlocked = $derived(
    authoring.sync?.phase === 'unknown' || authoring.sync?.phase === 'identity-changed' ||
      savePending || authoring.save?.status === 'unknown' ||
      (authoring.save?.status === 'rejected' && authoring.save.code === 'REVISION_CONFLICT'),
  );
  const loading = $derived(authoring.loading);
  const saveNotice = $derived(authoring.save?.status === 'saved' ? `已保存修订 R${authoring.save.revision.revisionNumber}` : '');
  let saveError = $state('');
  let editError = $state('');
  let retainDimensionValues = $state(true);
  let replaceBoundTitle = $state(false);
  const titleIsBound = $derived(isDraftTitleBound(currentDraft));
  let metadataOpen = $state(false);
  let previewOpen = $state(false);
  let historyOpen = $state(false);
  let settingsOpen = $state(untrack(() => taskUrl?.searchParams.get('info') === '1'));
  const recordManager = createAssetManagement(services.pageAssets, undefined, undefined, services.session.readConfig, services.workSession.canMutate);
  let previewRef = $state<DraftRef | null>(null);
  let savedPreviewTitle = $state('');
  let savedPreviewNumber = $state<number | undefined>();
  let savedPreviewStatus = $state<'草稿' | '已发布' | '状态待核实' | undefined>();
  $effect(() => { void previewRef; savedPreviewTitle = ''; savedPreviewNumber = undefined; savedPreviewStatus = undefined; });

  let metadataEntryEl: HTMLButtonElement | null = $state(null);
  let flushingInput = false;
  let workbenchElement: HTMLDivElement;
  let selectedComponent = $state<ComponentLocator | null>(null);
  let dataStudioSlot = $state<ComponentDataSlotInfo | null>(null);
  const dataGateway = services.workbenchGateway;
  $effect(() => {
    void selectedComponent?.componentId;
    if (previewOpen) dataStudioSlot = null;
  });
  let lastStudioComponentId: string | undefined;
  $effect(() => {
    const cid = selectedComponent?.componentId;
    if (cid !== lastStudioComponentId) {
      dataStudioSlot = null;
      lastStudioComponentId = cid;
    }
  });

  const displayTitle = $derived(readDisplayTitle(currentDraft));
  const currentDocument = $derived(currentDraft?.pageDocument ?? null);
  const canvasDocument = $derived(currentDraft?.canvasDocument ?? null);
  const pageModel = $derived(currentDocument ? workbenchPageViewModel(currentDocument) : null);
  const selectedView = $derived(selectedComponent === null ? null : (pageModel?.components.find((c) => c.componentId === selectedComponent?.componentId) ?? null));
  const typeCandidates = $derived(currentDocument && selectedView?.dataSourceId ? componentCandidatesFor(currentDocument, selectedView.dataSourceId) : []);
  const selectedSpan = $derived(readSelectedSpan(canvasDocument, selectedComponent));
  const selectedColumnCount = $derived(readSelectedColumnCount(canvasDocument, selectedComponent));
  const selectedFieldRows = $derived(readSelectedFieldRows(currentDocument, selectedView));

  const actionState: WorkbenchActionState = {
    coordinator, services, recordManager,
    getWorkbenchElement: () => workbenchElement, getCurrentDraft: () => currentDraft,
    getCurrentDocument: () => currentDocument, getCanvasDocument: () => canvasDocument,
    getPageModel: () => pageModel, getSelectedComponent: () => selectedComponent,
    setSelectedComponent: (locator) => { selectedComponent = locator; },
    getSelectedViewDataSourceId: () => selectedView?.dataSourceId ?? null,
    getCloudAgent: () => cloudAgent, getSavePending: () => savePending,
    getSaveBlocked: () => saveBlocked, getFlushingInput: () => flushingInput,
    getPreviewOpen: () => previewOpen, getLoading: () => loading, getPreviewRef: () => previewRef,
    setSaveError: (message) => { saveError = message; }, setEditError: (message) => { editError = message; },
    setSavedPreview: (info) => { savedPreviewTitle = info.title; savedPreviewNumber = info.revisionNumber; savedPreviewStatus = info.status; },
  };

  // Coordinator owns the working copy; UI only projects snapshots and forwards intents.
  onMount(() =>
    mountWorkbenchSession({
      taskUrl, services, coordinator, authoringPort, stableSavePort, dialogueAdapter,
      languagePort, onLanguageReady, languageRecoveryPort, onLanguageRecoveryReady,
      parameterInstancePort, parameterContextRef, onParameterInstanceReady, parameterSourcePort,
      publicationPort, humanConfirmation,
      getActive: () => active, getWorkbenchElement: () => workbenchElement,
      getCurrentDocument: () => currentDocument, getSelectedComponent: () => selectedComponent,
      getPublicationBusy: () => publicationBusy, setFlushingInput: (v) => { flushingInput = v; },
      setAuthoring: (v) => { authoring = v; }, setCloudAgent: (v) => { cloudAgent = v; },
      getCloudAgent: () => cloudAgent, setCloudState: (v) => { cloudState = v; },
      setDialogueContext: (v) => { dialogueContext = v; }, setActivateTask: (v) => { activateTask = v; },
      getActivated: () => activated, setActivated: (v) => { activated = v; },
      setPublication: (v) => { publication = v; }, getPublication: () => publication,
      setPublicationBusy: (v) => { publicationBusy = v; }, setParameterReview: (v) => { parameterReview = v; },
      getParameterReview: () => parameterReview, setParameterInstance: (v) => { parameterInstance = v; },
      getParameterInstance: () => parameterInstance, setInstanceState: (v) => { instanceState = v; },
      setLanguage: (v) => { language = v; }, setLanguageState: (v) => { languageState = v; },
      setLanguageRecovery: (v) => { languageRecovery = v; }, setRecoveryState: (v) => { recoveryState = v; },
      setPreviewOpen: (v) => { previewOpen = v; }, setSaveError: (v) => { saveError = v; },
      getEditError: () => editError, setEditError: (v) => { editError = v; },
      relocateSelection: () => relocateWorkbenchSelection(actionState),
    }),
  );

  $effect(() => { if (!active) activated = false; else if (activateTask) activateTask(); });
  $effect(() => { if (active && showPageInfo) settingsOpen = true; });
  $effect(() => { if (active && language) return services.authoring?.connect?.(language); });
  $effect(() => {
    if (taskUrl && authoring.draft) {
      void services.workSession.bind(taskUrl, String(authoring.draft.pageDocument.id), authoring.ref?.resourceId)
        .then((address) => {
          if (active && address && new URL(address, taskUrl).href !== services.navigation.current().href) {
            void services.navigation.navigate(address, { replaceState: true });
          }
        }).catch((error) => { editError = String(error); });
    }
  });
</script>

<svelte:head><title>MetricCanvas 页面搭建工作台</title></svelte:head>

<div bind:this={workbenchElement} class="workbench" class:reading={previewOpen} data-testid="workbench">
  <WorkbenchHeaderBar
    {previewOpen} {previewRef} {savedPreviewTitle} {savedPreviewNumber} {savedPreviewStatus}
    {displayTitle} {authoring} {currentDraft} hasCurrentDocument={!!currentDocument}
    {pageModel} {titleIsBound} {replaceBoundTitle} {savePending} {saveBlocked} {loading}
    {baseRevisionId} {settingsOpen} bind:metadataEntryEl
    onExitPreview={() => { previewOpen = false; previewRef = null; }}
    onChangePreviewSource={(v) => { previewRef = v === 'saved' && authoring.ref ? { ...authoring.ref } : null; }}
    onNavigateBack={() => services.navigation.navigate(services.workSession.snapshot().directory)}
    onSavePageTitle={(v) => commitWorkbenchPageTitle(actionState, v)}
    onReplaceBoundTitle={() => { replaceBoundTitle = true; }}
    onTogglePreview={() => { previewRef = null; previewOpen = !previewOpen; }}
    onUndo={async () => { try { await coordinator.undo(); editError = ''; } catch (e) { editError = String(e); } }}
    onOpenMetadata={() => { metadataOpen = true; }}
    onOpenSettings={() => { settingsOpen = true; }}
    onSaveRevision={() => executeWorkbenchSaveRevision(actionState)}
  />

  <aside class="chat" aria-label="分析会话" data-testid="workbench-track">
    {#if active}<PanguDialogue adapter={dialogueAdapter} context={dialogueContext} />{/if}
  </aside>

  <main class="canvas" aria-label="页面画布" data-testid="workbench-track">
    {#if settingsOpen && !previewOpen}
      <WorkbenchPageManagementDialog
        open={settingsOpen} onClose={() => { settingsOpen = false; }}
        onNewPage={() => services.navigation.navigate(createHref(services.navigation.base, { newTask: true }))}
        hasParameterReview={!!parameterReview} onToggleParameterReview={() => { parameterReviewOpen = !parameterReviewOpen; }}
        hasCloudAgent={!!cloudAgent} onCloudPublish={() => cloudAgent?.start('请发布当前页面元数据。', 'publish')}
        publicationAvailable={publicationPort.available} onTogglePublication={() => { publicationOpen = !publicationOpen; }}
        onDirectPublish={async () => {
          if (!window.confirm('发布当前页面？后续保存编辑会将当前记录改为草稿。')) return;
          try { await coordinator.publish(); } catch (error) { saveError = String(error); }
        }}
        hasAssetsPort={!!authoringPort.assets} onToggleHistory={() => { historyOpen = !historyOpen; }}
        {authoring} {pageModel} stableSaveDelivery={stableSavePort.delivery}
        bind:retainDimensionValues
        onToggleRetainDimensionValues={(checked) => coordinator.setRetainDimensionValues(checked)}
        onRetrySync={() => coordinator.retrySync()} {savePending} {saveBlocked} {loading} {historyOpen}
        onManagePageRecord={(action, version) => manageWorkbenchPageRecord(actionState, action, version)}
        listHistory={coordinator.listHistory} restoreRevision={coordinator.restoreRevision}
      />
    {/if}

    <WorkbenchStatusBanners
      {recoveryState} {languageRecovery} {languageState} {language} {cloudState} {authoring}
      {saveNotice} {saveError} {editError} manageHref={resolve('/manage')}
      onCheckRecovery={() => languageRecovery?.check((taskUrl ?? services.navigation.current()).searchParams.get('page'))}
      onPreviewRecovery={(ref) => { previewRef = ref; previewOpen = true; }}
    />

    <WorkbenchCanvasStage
      {active} {previewOpen} {previewRef} {parameterReviewOpen} {parameterReview}
      {publicationOpen} {publication} {currentDocument} {currentDraft} {selectedComponent}
      {savePending} {loading} hasCloudAgent={!!cloudAgent} {instanceState} {dataGateway}
      aiSummary={services.aiSummary}
      displayInputs={services.displayInputs}
      readSavedPreview={(p, r, s) => readWorkbenchSavedPreview(actionState, p, r, s)}
      onCloseParameterInstance={() => parameterInstance?.close()}
      onAuthoringIntent={(intent) => dispatchWorkbenchAuthoringIntent(actionState, intent)}
    />
  </main>

  <aside class="inspector-track" aria-label="检查器" data-testid="workbench-track" data-contract-critical>
    <Inspector
      {pageModel} selected={selectedComponent} {selectedView} {selectedSpan} {selectedColumnCount}
      onClearSelection={() => { selectedComponent = null; }} dateDraft={currentDraft}
      onApplyDraft={(result) => {
        if ((!savePending || flushingInput) && currentDraft) {
          applyWorkbenchDocumentEdit(actionState, result);
        }
      }}
      onOpenDataStudio={(slot) => { dataStudioSlot = slot; }}
      onDateEdit={(edit) => {
        if (currentDraft && !previewOpen && !loading && (currentDraft.pageDocument.layout === 'dashboard' || selectedComponent)) {
          applyWorkbenchDocumentEdit(actionState, editReportDate(currentDraft, currentDraft.pageDocument.layout === 'dashboard' ? null : selectedComponent, edit));
        }
      }}
      properties={propertyControls(currentDraft, selectedComponent)}
      onPropertyEdit={(edit) => applyWorkbenchPropertyEdit(actionState, edit)}
      candidates={typeCandidates} fieldRows={selectedFieldRows} busy={savePending || previewOpen || loading}
      onSelectType={(type) => changeWorkbenchComponentType(actionState, type)}
      onSelectComponent={(id) => selectWorkbenchComponentFromList(actionState, id)}
      onMoveComponent={(intent) => moveWorkbenchComponentFromList(actionState, intent)}
      onEdit={(edit) => {
        if ((!savePending || flushingInput) && currentDraft && selectedComponent) {
          applyWorkbenchDocumentEdit(actionState, editComponent(currentDraft, selectedComponent, edit));
        }
      }}
    />
  </aside>

  {#if dataStudioSlot && currentDraft && selectedComponent && selectedView}
    <DataSourceStudio
      open={true}
      draft={currentDraft}
      locator={selectedComponent}
      componentTitle={selectedView.title ?? selectedView.componentLabel}
      slot={dataStudioSlot.slot}
      dataSourceId={dataStudioSlot.dataSourceId}
      {dataGateway}
      dataContextPort={services.dataContext}
      busy={savePending || previewOpen || loading}
      onClose={() => { dataStudioSlot = null; }}
      onApplyDraft={(result) => {
        if ((!savePending || flushingInput) && currentDraft) {
          applyWorkbenchDocumentEdit(actionState, result);
        }
      }}
      onRebound={(newId) => {
        if (dataStudioSlot) dataStudioSlot = { ...dataStudioSlot, dataSourceId: newId, sharedWith: [] };
      }}
    />
  {/if}

  {#if metadataOpen && currentDocument && pageModel}
    <MetadataJsonDrawer
      document={currentDocument} pageId={pageModel.pageId} transient={pageModel.transient}
      onclose={() => { metadataOpen = false; void tick().then(() => metadataEntryEl?.focus()); }}
    />
  {/if}
</div>

<style>
  .workbench {
    display: grid;
    grid-template-columns: var(--analysis-rail-w) minmax(0, 1fr) var(--inspector-rail-w);
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
    min-height: 0;
    min-width: 0;
    background: var(--bg);
    overflow: hidden;
  }
  .workbench.reading { grid-template-columns: minmax(0, 1fr); }
  .workbench.reading .chat, .workbench.reading .inspector-track { display: none; }
  .workbench.reading .canvas { grid-column: 1; }
  .chat {
    grid-column: 1; grid-row: 2; display: flex; flex-direction: column;
    min-width: 0; min-height: 0; color: var(--text); background: var(--surface); border-right: 1px solid var(--line);
  }
  .canvas {
    grid-column: 2; grid-row: 2; display: flex; flex-direction: column;
    min-width: 0; min-height: 0; overflow: hidden; background: var(--bg);
  }
  .inspector-track {
    grid-column: 3; grid-row: 2; min-width: 0; min-height: 0; overflow: hidden;
    background: var(--surface); border-left: 1px solid var(--line);
  }
  .inspector-track :global(.inspector) { width: 100%; height: 100%; }
  @container platform (max-width: 760px) {
    .workbench { grid-template-columns: minmax(0, 1fr); }
    .chat, .inspector-track { display: none; }
    .canvas { grid-column: 1; }
  }
</style>
