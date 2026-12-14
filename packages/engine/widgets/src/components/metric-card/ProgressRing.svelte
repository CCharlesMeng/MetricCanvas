<svelte:options css="injected" />
<script lang="ts">
  import type { ValueFormat } from '@metriccanvas/page/internal';
  import { useRuntimeLocale, useUiMessages } from '../../shared/contexts/locale-context';
  import { formatValue, hasDisplayValue } from '../../shared/formatting/value-format';
  import EChart from '../../shared/charts/EChart.svelte';
  import Skeleton from '../../shared/Skeleton.svelte';
  import { progressRingOption } from './ring-options';

  interface Props {
    value: number | undefined;
    loading?: boolean;
    shimmer: boolean;
    missingText?: string;
    ringPercent?: number;
    label?: string;
    format?: ValueFormat;
  }

  const readLocale = useRuntimeLocale();
  const locale = $derived(readLocale());
  const readUi = useUiMessages();
  let { value, loading = false, shimmer, ringPercent, label, missingText, format = 'percent-adaptive' }: Props = $props();
  const effectiveLabel = $derived(label ?? readUi().completionRate);
  const formatted = $derived(formatValue(value, format, missingText, { displayUnit: '%', locale }));
  const display = $derived(formatted.endsWith('%') || !hasDisplayValue(value) ? formatted : `${formatted}%`);
  const percent = $derived(display.endsWith('%'));
  const option = $derived(progressRingOption(loading ? 0 : (value ?? 0), ringPercent));
</script>

<div class="progress-ring" aria-busy={loading} aria-label={loading ? effectiveLabel : `${effectiveLabel} ${display}`}>
  <div class="ring-dial">
    <div class="chart" aria-hidden="true">
      <EChart {option} updateMode="merge" />
    </div>
    <div class="number">
      {#if loading}
        <Skeleton width="44px" inline {shimmer} />
      {:else}
        <span class="value">{percent ? display.slice(0, -1) : display}</span>
        {#if percent}<span class="percent">%</span>{/if}
      {/if}
    </div>
  </div>
  <span class="label">{effectiveLabel}</span>
</div>

<style>
  .progress-ring {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    width: var(--progress-ring-size, 104px);
    height: auto;
    min-height: var(--progress-ring-height, 105px);
    flex: 0 0 var(--progress-ring-size, 104px);
  }
  .ring-dial {
    position: relative;
    width: var(--progress-ring-chart-size, 92px);
    height: var(--progress-ring-chart-size, 92px);
    display: grid;
    place-items: center;
    flex: none;
  }
  .chart {
    position: absolute;
    inset: 0;
    display: flex;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .number {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: baseline;
    justify-content: center;
    color: #0f1a4d;
  }
  .number .value {
    font-size: var(--progress-ring-value-font-size, 24px);
    font-weight: 300;
    line-height: var(--progress-ring-value-line-height, 24px);
  }
  .number .percent {
    margin-left: 2px;
    font-size: var(--progress-ring-percent-font-size, 11px);
  }
  .label {
    position: static;
    width: 100%;
    color: #777;
    font-size: var(--progress-ring-label-font-size, 12px);
    line-height: var(--progress-ring-label-line-height, 16px);
    text-align: center;
    overflow-wrap: anywhere;
  }
</style>
