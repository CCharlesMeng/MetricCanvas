<svelte:options css="injected" />
<script lang="ts">
  import { setContext, type Snippet } from 'svelte';
  import type { MetricDefinitionsGateway } from '../../../runtime/src';
  import { useRuntimeLocale } from '../../../widgets/src/internal';
  import MetricDefinitionPopover from './MetricDefinitionPopover.svelte';
  import {
    createMetricDefinitionTip,
    METRIC_DEFINITION_TIPS,
    type MetricDefinitionTips,
    type MetricDefinitionTipState,
  } from './session';

  interface Props {
    fetchDefinitions?: MetricDefinitionsGateway['fetchMetricDefinitions'];
    tabs: Readonly<Record<string, string>>;
    children: Snippet;
  }
  const { fetchDefinitions, tabs, children }: Props = $props();
  const readLocale = useRuntimeLocale();
  let active = $state.raw<MetricDefinitionTipState>();
  let panel = $state<HTMLElement>();
  const panelId = $props.id();
  const tip = createMetricDefinitionTip(
    (next): MetricDefinitionTipState | undefined => (active = next),
    (): string => readLocale(),
  );
  let closeTimer: ReturnType<typeof setTimeout> | undefined;

  function close(): void {
    clearTimeout(closeTimer);
    tip.close();
  }

  function closeWhenOutside(): void {
    if (!active || active.anchor.matches(':hover') || panel?.matches(':hover')) {
      return;
    }
    const root = panel?.getRootNode() as Document | ShadowRoot | undefined;
    if (active.keyboard && panel?.contains(root?.activeElement ?? null)) {
      return;
    }
    close();
  }

  function leave(event: PointerEvent | FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node && (active?.anchor.contains(next) || panel?.contains(next))) {
      return;
    }
    clearTimeout(closeTimer);
    // The anchor and top-layer panel have a small visual gap.
    closeTimer = setTimeout(closeWhenOutside, 160);
  }

  setContext<MetricDefinitionTips>(METRIC_DEFINITION_TIPS, {
    available: (): boolean => fetchDefinitions !== undefined,
    expanded: (anchor): boolean => active !== undefined && active.anchor === anchor,
    open(target): void {
      clearTimeout(closeTimer);
      if (target.text !== undefined || fetchDefinitions) {
        tip.open(target, fetchDefinitions);
      }
    },
    leave,
    remove(anchor): void {
      if (active?.anchor === anchor) {
        close();
      }
    },
    panelId,
  });

  $effect((): void => tip.setFetch(fetchDefinitions));

  $effect((): () => void => {
    tabs;
    readLocale();
    return close;
  });
</script>

{@render children()}

{#if active}
  <MetricDefinitionPopover state={active} {panelId} bind:panel
    onenter={(): void => clearTimeout(closeTimer)} onleave={leave} onclose={close} onretry={tip.retry} />
{/if}
