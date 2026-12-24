<script lang="ts">
  import { untrack } from 'svelte';
  import { ExportViewError } from '@metriccanvas/engine';
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import type { ReportDownloadOptions, RuntimeInput, RuntimeEvent } from './types';

  const {
    initialInput,
    onEvent,
  }: {
    initialInput: RuntimeInput;
    onEvent?: (event: RuntimeEvent) => void;
  } = $props();

  let input = $state.raw(untrack((): RuntimeInput => initialInput));
  // Injected application session identity must survive Svelte's per-root deep proxies.
  let summaryConfig = $state.raw(untrack((): RuntimeInput['aiSummary'] => initialInput.aiSummary));
  let gateway = $state.raw(untrack((): RuntimeInput['dataGateway'] => initialInput.dataGateway));
  let regionMap = $state.raw(untrack((): RuntimeInput['regionMap'] => initialInput.regionMap));
  let facts = $state.raw(untrack((): RuntimeInput['displayInputs'] => initialInput.displayInputs));
  let dictionaries = $state.raw(untrack((): RuntimeInput['displayDictionaries'] => initialInput.displayDictionaries));
  let sortOrders = $state.raw(untrack((): RuntimeInput['sortOrders'] => initialInput.sortOrders));
  let valueSets = $state.raw(untrack((): RuntimeInput['valueSets'] => initialInput.valueSets));
  let exportHandler = $state.raw(untrack((): RuntimeInput['exportHandler'] => initialInput.exportHandler));
  let authHandler = $state.raw(untrack((): RuntimeInput['onAuthRequired'] => initialInput.onAuthRequired));
  let headerSharedState = $state.raw(untrack((): RuntimeInput['headerSharedState'] => initialInput.headerSharedState));
  function readExportPermission(value: RuntimeInput['permissions']): boolean | undefined {
    return value === undefined ? undefined : value?.canExport === true;
  }
  let hostCanExport = $state(untrack((): boolean | undefined => readExportPermission(initialInput.permissions)));
  let locale = $state(untrack((): string | undefined => initialInput.locale));
  let previousInput = untrack((): RuntimeInput => initialInput);
  let runtimeView: ReturnType<typeof RuntimeView> | undefined;

  export async function downloadReport(options?: ReportDownloadOptions): Promise<void> {
    if (!runtimeView) {
      throw new ExportViewError('EXPORT_NOT_READY', '页面实例尚未就绪');
    }
    return runtimeView.downloadReport(options);
  }

  export async function downloadReportPdf(): Promise<void> {
    return downloadReport({ format: 'pdf' });
  }

  const INDEPENDENT_INPUT_KEYS: readonly (keyof RuntimeInput)[] = [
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
  ];
  const independentKeySet = new Set<string>(INDEPENDENT_INPUT_KEYS);

  function sameRenderInput(next: RuntimeInput, previous: RuntimeInput): boolean {
    return Object.keys({ ...previous, ...next })
      .filter((key): boolean => !independentKeySet.has(key))
      .every((key): boolean => next[key as keyof RuntimeInput] === previous[key as keyof RuntimeInput]);
  }

  export function update(next: RuntimeInput): void {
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
      next.permissions !== undefined ||
      previousInput.permissions !== undefined ||
      INDEPENDENT_INPUT_KEYS.some((key): boolean => next[key] !== previousInput[key]);
    const keepSession = hasHostUpdate && sameRenderInput(next, previousInput);
    previousInput = next;
    if (keepSession) {
      return;
    }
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
  dataInspector={input.dataInspector}
  {regionMap}
  aiSummary={summaryConfig}
  initialSearch={input.initialSearch}
  navigation={input.navigation}
  filterEditing={input.filterEditing}
  onevent={onEvent}
  onAuthRequired={authHandler}
/>
