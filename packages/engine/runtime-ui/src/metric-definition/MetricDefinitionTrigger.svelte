<svelte:options css="injected" />
<script lang="ts">
  import { useRuntimeLocale } from '../../../widgets/src/internal';
  import { metricDefinitionMessagesFor } from './messages';
  import type { MetricDefinitionTips } from './session';

  const readLocale = useRuntimeLocale();
  const text = $derived(metricDefinitionMessagesFor(readLocale()));

  const { title, code, text: staticText, tips }: {
    title: string;
    code?: string;
    text?: string;
    tips: MetricDefinitionTips;
  } = $props();
  let anchor = $state<HTMLButtonElement>();

  $effect((): () => void => {
    const target = anchor;
    return (): void => {
      if (target) {
        tips.remove(target);
      }
    };
  });

  function open(node: HTMLButtonElement, keyboard: boolean): void {
    if (staticText !== undefined) {
      tips.open({ anchor: node, title, text: staticText, keyboard });
      return;
    }
    if (code !== undefined) {
      tips.open({ anchor: node, title, code, keyboard });
    }
  }
</script>

{#key `${staticText !== undefined ? `s:${staticText}` : `c:${code ?? ''}`}\u0000${title}`}
  <button
    bind:this={anchor}
    class="metric-definition-trigger"
    type="button"
    data-metric-definition-trigger
    data-mc-view-control
    aria-label={text.trigger(title)}
    aria-haspopup="dialog"
    aria-controls={tips.expanded(anchor) ? tips.panelId : undefined}
    aria-expanded={tips.expanded(anchor)}
    onpointerenter={(event): void => {
      if (event.pointerType === 'mouse') {
        open(event.currentTarget, false);
      }
    }}
    onpointerleave={tips.leave}
    onclick={(event): void => open(event.currentTarget, event.detail === 0)}
  ><span aria-hidden="true">?</span></button>
{/key}

<style>
  .metric-definition-trigger {
    display: inline-grid;
    place-items: center;
    flex: none;
    min-height: 20px;
    font: inherit;
    padding: 0;
    border: 0;
    background: transparent;
    color: #575d6c;
    cursor: pointer;
  }
  .metric-definition-trigger:hover, .metric-definition-trigger[aria-expanded="true"] {
    color: var(--mc-color-primary, #2459bd);
  }
  .metric-definition-trigger:focus-visible {
    outline: 2px solid var(--mc-color-primary, #2459bd);
    outline-offset: 2px;
  }
  .metric-definition-trigger span {
    box-sizing: border-box;
    display: grid;
    place-items: center;
    width: 1.3em;
    height: 1.3em;
    border: 2px solid currentColor;
    border-radius: 50%;
    font-weight: 600;
    line-height: 1;
  }
</style>
