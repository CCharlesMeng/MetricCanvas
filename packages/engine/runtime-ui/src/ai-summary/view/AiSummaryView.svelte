<svelte:options css="injected" />
<script lang="ts">
  import { Button } from '@metriccanvas/ui';
  import { localizeEngineErrorMessage } from '@metriccanvas/page/internal';
  import { getContext } from 'svelte';
  import { TextBlock } from '../../../../widgets/src';
  import { STATIC_EXPORT_CONTEXT, useRuntimeLocale, useUiMessages } from '../../../../widgets/src/internal';
  import { ReportSummary } from '../../../../widgets/src/internal-summary';
  const staticExport = Boolean(getContext(STATIC_EXPORT_CONTEXT));
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());
  import type { AiSummarySnapshot } from '../types';

  let { props, data, onretry }: {
    props: { title?: string; variant?: 'reportInline' };
    data: AiSummarySnapshot;
    onretry: () => void;
  } = $props();

  const loading = $derived(!staticExport && data.status === 'loading');
  const body = $derived(summaryBody(data));
  const format = $derived(data.status === 'ready' ? data.format : undefined);

  function summaryBody(snapshot: AiSummarySnapshot): string {
    switch (snapshot.status) {
      case 'ready': return snapshot.text;
      case 'loading': return '';
      case 'empty': return ui.aiSummaryEmptyHint;
      case 'error': return localizeEngineErrorMessage(snapshot.error.message, locale);
    }
  }
</script>

<div class="ai-summary" aria-live="polite" aria-busy={loading} role={data.status === 'error' ? 'alert' : undefined} data-summary-format={format ?? 'text'}>
  {#if props.variant === 'reportInline'}
    <TextBlock {loading} props={{ title: props.title, variant: 'reportInline', body, bodyFormat: format === 'semanticHtml' ? format : undefined }} />
    {#if data.status === 'error'}<Button onclick={onretry}>{ui.retry}</Button>{/if}
  {:else}
    <ReportSummary {loading} title={props.title} {body} {format}>
      {#snippet actions()}
        {#if data.status === 'error'}<Button onclick={onretry}>{ui.retry}</Button>{/if}
      {/snippet}
    </ReportSummary>
  {/if}
</div>

<style>
  .ai-summary { position: relative; width: 100%; min-width: 0; min-height: 112px; }
</style>
