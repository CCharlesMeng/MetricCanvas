<svelte:options css="injected" />
<script lang="ts">
  import { debugWarn } from '@metriccanvas/data-execution/runtime';
  import type { Snippet } from 'svelte';
  import type { DataSnapshot } from '@metriccanvas/page/internal';
  import { displayDataSnapshot } from './widget-host-state';

  interface Props {
    snapshot: DataSnapshot;
    componentId?: string;
    notices?: string[];
    retained?: boolean;
    ready: Snippet<[Extract<DataSnapshot, { status: 'ready' }>]>;
  }

  const { snapshot, componentId, ready, notices = [], retained = false }: Props = $props();
  const renderable = $derived(displayDataSnapshot(snapshot));

  $effect((): void => {
    if (notices.length) {
      debugWarn('[MetricCanvas][DATA_NOTICE]', ...notices);
    }
  });
</script>

<div class="widget-content" data-component-id={componentId} aria-busy={snapshot.status === 'loading'} inert={retained} data-retained={retained || undefined}>
  {@render ready(renderable)}
</div>

<style>
  .widget-content {
    position: relative;
    display: flex;
    flex: 1;
    width: 100%;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
  }
</style>
