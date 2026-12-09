<script lang="ts">
  import { tick } from 'svelte';
  import { ExportViewError } from '../../runtime/src';
  import RuntimeSurface from './RuntimeSurface.svelte';
  import type { RuntimeViewProps } from './types';

  let {
    document, hostCanExport, exportHandler, displayInputs, displayDictionaries, sortOrders, dataGateway, regionMap, aiSummary, initialSearch, navigation, onevent, onAuthRequired, pageRevisionId, execution, filterEditing, locale, headerSharedState
  }: RuntimeViewProps = $props();

  let surface: ReturnType<typeof RuntimeSurface> | undefined;

  export async function downloadReportPdf(): Promise<void> {
    await tick();
    if (!surface) throw new ExportViewError('EXPORT_NOT_READY', '页面实例尚未就绪');
    return surface.downloadReportPdf();
  }
</script>

<RuntimeSurface
  bind:this={surface}
  {document} {hostCanExport} {exportHandler} {displayInputs} {displayDictionaries} {sortOrders} {dataGateway} {regionMap} {aiSummary} {initialSearch} {navigation} {onevent} {onAuthRequired} {pageRevisionId} {execution} {filterEditing} {locale} {headerSharedState}
/>
