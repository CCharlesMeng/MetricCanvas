<script lang="ts">
  import { ExportViewError } from '@metriccanvas/engine';
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import { untrack } from 'svelte';
  import type {
    ReportDownloadOptions,
    RuntimeInput,
    RuntimeEvent
  } from './types';

  let {
    initialInput,
    onEvent
  }: {
    initialInput: RuntimeInput;
    onEvent?: (event: RuntimeEvent) => void;
  } = $props();

  let input = $state.raw(untrack(() => initialInput));
  // Injected application session identity must survive Svelte's per-root deep proxies.
  let summaryConfig = $state.raw(untrack(() => initialInput.aiSummary));
  let gateway = $state.raw(untrack(() => initialInput.dataGateway));
  let regionMap = $state.raw(untrack(() => initialInput.regionMap));
  let facts = $state.raw(untrack(() => initialInput.displayInputs));
  let dictionaries = $state.raw(untrack(() => initialInput.displayDictionaries));
  let sortOrders = $state.raw(untrack(() => initialInput.sortOrders));
  let valueSets = $state.raw(untrack(() => initialInput.valueSets));
  let exportHandler = $state.raw(untrack(() => initialInput.exportHandler));
  let authHandler = $state.raw(untrack(() => initialInput.onAuthRequired));
  let headerSharedState = $state.raw(untrack(() => initialInput.headerSharedState));
  function readExportPermission(value: RuntimeInput['permissions']) {
    return value === undefined ? undefined : value?.canExport === true;
  }
  let hostCanExport = $state(untrack(() => readExportPermission(initialInput.permissions)));
  let locale = $state(untrack(() => initialInput.locale));
  let previousInput = untrack(() => initialInput);
  let runtimeView: ReturnType<typeof RuntimeView> | undefined;

  export async function downloadReport(options?: ReportDownloadOptions): Promise<void> {
    if (!runtimeView) throw new ExportViewError('EXPORT_NOT_READY', '页面实例尚未就绪');
    return runtimeView.downloadReport(options);
  }

  export async function downloadReportPdf(): Promise<void> {
    return downloadReport({ format: 'pdf' });
  }

  const INDEPENDENT_INPUT_KEYS = new Set([
    'onAuthRequired',
    'permissions',
    'exportHandler',
    'locale',
    'displayDictionaries',
    'sortOrders',
    'valueSets',
    'regionMap',
    'aiSummary',
    'displayInputs',
    'headerSharedState',
  ]);

  function sameRenderInput(next: RuntimeInput, previous: RuntimeInput): boolean {
    return Object.keys({ ...previous, ...next })
      .filter((key) => !INDEPENDENT_INPUT_KEYS.has(key))
      .every((key) => next[key as keyof RuntimeInput] === previous[key as keyof RuntimeInput]);
  }

  export function update(next: RuntimeInput) {
    hostCanExport = readExportPermission(next.permissions);
    authHandler = next.onAuthRequired;
    exportHandler = next.exportHandler;
    locale = next.locale;
    dictionaries = next.displayDictionaries;
    sortOrders = next.sortOrders;
    valueSets = next.valueSets;
    summaryConfig = next.aiSummary;
    regionMap = next.regionMap;
    facts = next.displayInputs;
    headerSharedState = next.headerSharedState;
    // Host-side reactive inputs have independent state. Updating only these
    // must preserve the mounted session, open dialogs, filters and in-flight reads.
    const hasHostUpdate =
      next.permissions !== undefined || previousInput.permissions !== undefined ||
      next.onAuthRequired !== previousInput.onAuthRequired || next.exportHandler !== previousInput.exportHandler ||
      next.locale !== previousInput.locale || next.displayDictionaries !== previousInput.displayDictionaries ||
      next.sortOrders !== previousInput.sortOrders ||
      next.valueSets !== previousInput.valueSets ||
      next.regionMap !== previousInput.regionMap || next.aiSummary !== previousInput.aiSummary ||
      next.displayInputs !== previousInput.displayInputs || next.headerSharedState !== previousInput.headerSharedState;
    const keepSession = hasHostUpdate && sameRenderInput(next, previousInput);
    previousInput = next;
    if (keepSession) return;
    gateway = next.dataGateway;
    input = next;
  }
</script>

<RuntimeView
  bind:this={runtimeView}
  {hostCanExport}
  {exportHandler}
  {locale}
  {headerSharedState}
  displayInputs={facts}
  displayDictionaries={dictionaries}
  {sortOrders}
  {valueSets}
  document={input.document}
  execution={input.execution}
  dataGateway={gateway}
  {regionMap}
  aiSummary={summaryConfig}
  initialSearch={input.initialSearch}
  navigation={input.navigation}
  filterEditing={input.filterEditing}
  onevent={onEvent}
  onAuthRequired={authHandler}
/>
