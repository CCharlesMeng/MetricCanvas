<svelte:options css="injected" />
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { attachHeaderFrame, watchHeaderVisibility } from './sticky-frame';
  const { sticky = false, children }: { sticky?: boolean; children: Snippet } = $props();
  // Memoize getter-backed props from ComponentRenderer's plan before reading inside $effect.
  const stickyEnabled = $derived(sticky);
  let anchor: HTMLDivElement;
  let content: HTMLDivElement;
  let visible = $state(true);
  $effect((): (() => void) | undefined => {
    if (anchor) {
      return watchHeaderVisibility(anchor, (value): void => {
        visible = value;
      });
    }
    return undefined;
  });
  $effect((): (() => void) | undefined => {
    if (stickyEnabled && anchor && content) {
      return attachHeaderFrame(anchor, content);
    }
    return undefined;
  });
</script>
<div data-ioc-header-anchor bind:this={anchor}><div data-ioc-header-frame bind:this={content}>{#if visible}{@render children()}{/if}</div></div>
<style>
  [data-ioc-header-anchor],[data-ioc-header-frame]{display:flow-root;min-width:0;}
  [data-ioc-header-frame]:global([data-ioc-floating]) {
    position: relative;
    z-index: 66;
  }
</style>
