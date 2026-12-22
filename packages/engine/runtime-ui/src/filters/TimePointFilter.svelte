<svelte:options css="injected" />
<script lang="ts">
  import { DatePicker } from '@metriccanvas/ui';
  import { validateTimePointValue } from '@metriccanvas/page/internal';
  interface Props {
    label?: string;
    required?: boolean;
    max?: string;
    blockedRanges?: ReadonlyArray<{ from: string; to: string }>;
    min?: string;
    disableFuture?: boolean;
    readOnly?: boolean;
    granularity: 'month' | 'date';
    value: string | null;
    onchange: (value: string | null) => void;
  }
  const {
    label,
    min,
    max,
    blockedRanges,
    disableFuture = true,
    granularity,
    value,
    onchange,
    required = false,
    readOnly = false,
  }: Props = $props();
</script>
<div class="time-point">
  <DatePicker
    {label}
    {required}
    {min}
    {max}
    {blockedRanges}
    {disableFuture}
    precision={granularity}
    disabled={readOnly}
    value={value ? { from: value, to: value } : null}
    onchange={(next): void => {
      if (!next || !validateTimePointValue(next.from, granularity, min, disableFuture)) {
        onchange(next?.from ?? null);
      }
    }}
  />
</div>
<style>
  .time-point {
    max-width: 100%;
    --mc-date-picker-width: var(--mc-period-picker-width, 220px);
  }
</style>
