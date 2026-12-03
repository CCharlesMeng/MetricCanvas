<script lang="ts">
  import RuntimeSurface from './RuntimeSurface.svelte';
  import type { RuntimeViewProps } from './types';

  let {
    document, hostCanExport, exportHandler, displayInputs, displayDictionaries, dataGateway, regionMap, aiSummary, initialSearch, navigation, onevent, onAuthRequired, pageRevisionId, execution, filterEditing, locale
  }: RuntimeViewProps = $props();
</script>

<RuntimeSurface
  {document} {hostCanExport} {exportHandler} {displayInputs} {displayDictionaries} {dataGateway} {regionMap} {aiSummary} {initialSearch} {navigation} {onevent} {onAuthRequired} {pageRevisionId} {execution} {filterEditing} {locale}
/>
