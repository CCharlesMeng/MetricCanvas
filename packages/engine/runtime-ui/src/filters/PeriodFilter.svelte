<svelte:options css="injected" />
<script lang="ts">
  import { untrack } from 'svelte';
  import { DEFAULT_NULL_TEXT, useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import type { PendingPeriodChoice } from './pending-period-mode';
  import { DatePicker } from '@metriccanvas/ui';
  import {
    calendarEndpoint,
    isEnglishLocale,
    localizeEngineErrorMessage,
    timeAvailabilityIssue,
    resolvePeriodSelection,
    periodRangeLabel,
    type PeriodMode,
    type PeriodRange,
    type AppliedPeriodSelection,
  } from '@metriccanvas/page/internal';
  const {
    label,
    precision = 'date',
    value,
    readOnly = false,
    rollingMonth,
    rollingPending = false,
    finalizationMonth,
    monthPending = false,
    initialMode,
    pendingMode,
    periodModes,
    min,
    max,
    blockedRanges = [],
    onchange,
    onpendingmode,
  }: {
    label?: string;
    precision?: 'month' | 'date';
    value: PeriodRange | null;
    readOnly?: boolean;
    rollingMonth?: string;
    rollingPending?: boolean;
    finalizationMonth?: string;
    monthPending?: boolean;
    initialMode?: PeriodMode;
    pendingMode?: PeriodMode;
    periodModes?: PeriodMode[];
    min?: string;
    max?: string;
    blockedRanges?: ReadonlyArray<{ from: string; to: string }>;
    onchange: (value: PeriodRange) => void;
    onpendingmode?: (choice: PendingPeriodChoice) => void;
  } = $props();
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());
  let error = $state('');
  function commit(nextRange: PeriodRange): void {
    const raw =
      timeAvailabilityIssue(
        {
          id: 'period',
          type: 'timeRange',
          min,
          max,
          blockedRanges: [...blockedRanges],
        },
        { type: 'timeRange', ...nextRange },
      ) ?? '';
    error = localizeEngineErrorMessage(raw, locale);
    if (!error) {
      onchange(nextRange);
    }
  }
  const modeLabels = $derived({
    year: ui.periodYear,
    quarter: ui.periodQuarter,
    month: ui.periodMonth,
    last12Months: ui.periodLast12Months,
  } satisfies Record<PeriodMode, string>);
  const allModes: PeriodMode[] = ['year', 'quarter', 'month', 'last12Months'];
  const modes = $derived(
    (periodModes ?? allModes).map((id): { id: PeriodMode; label: string } => ({ id, label: modeLabels[id] })),
  );
  const mode = $derived(
    pendingMode ?? value?.selection?.mode ?? initialMode ?? periodModes?.[0] ?? 'month',
  );
  type CalendarMode = Exclude<PeriodMode, 'last12Months'>;
  let anchor = $state(untrack((): string => anchorOf(value?.selection)));
  // The anchor supplies the initial value for a mode that has not been used yet.
  const rememberedValues: Partial<Record<CalendarMode, string>> = {};
  function anchorOf(selection?: AppliedPeriodSelection): string {
    if (selection?.mode === 'last12Months' && selection.anchor) {
      return selection.anchor;
    }
    if (!selection || selection.mode === 'last12Months') {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
    if (selection.mode === 'month') {
      return selection.value;
    }
    if (selection.mode === 'quarter') {
      return `${selection.value.slice(0, 4)}-${String(((Number(selection.value.slice(6)) - 1) * 3) + 1).padStart(2, '0')}`;
    }
    return `${selection.value}-01`;
  }
  $effect((): void => {
    const selection = value?.selection;
    if (!selection || selection.mode === 'last12Months') {
      return;
    }
    rememberedValues[selection.mode] = selection.value;
    const previous = untrack((): string => anchor);
    if (selection.mode === 'month') {
      anchor = selection.value;
    } else if (selection.mode === 'year') {
      anchor = `${selection.value}-${previous.slice(5, 7)}`;
    } else {
      const quarter = Number(selection.value.slice(6));
      const month = Number(previous.slice(5, 7));
      anchor = `${selection.value.slice(0, 4)}-${String(Math.ceil(month / 3) === quarter ? month : ((quarter - 1) * 3) + 1).padStart(2, '0')}`;
    }
  });
  function initialValueFor(targetMode: CalendarMode): string {
    if (targetMode === 'month') {
      return anchor;
    }
    const year = anchor.slice(0, 4);
    if (targetMode === 'year') {
      return year;
    }
    const quarter = Math.ceil(Number(anchor.slice(5, 7)) / 3);
    return `${year}-Q${quarter}`;
  }
  function modePending(targetMode: PeriodMode): boolean {
    return targetMode === 'month' ? monthPending : targetMode === 'last12Months' && rollingPending;
  }
  function calendarModeValue(targetMode: CalendarMode): string {
    const remembered = rememberedValues[targetMode] ?? initialValueFor(targetMode);
    return targetMode === 'month' && finalizationMonth && remembered > finalizationMonth
      ? finalizationMonth
      : remembered;
  }
  const pickerMax = $derived.by((): string | undefined => {
    if (mode !== 'month' || !finalizationMonth) {
      return max;
    }
    if (!max || calendarEndpoint(finalizationMonth, true) < calendarEndpoint(max, true)) {
      return finalizationMonth;
    }
    return max;
  });
  function select(next: PeriodMode): void {
    if (modePending(next)) {
      if (next !== mode) {
        requestPendingMode(next);
      }
      return;
    }
    const selection =
      next === 'last12Months'
        ? ({ mode: next, anchor: rollingMonth } as const)
        : { mode: next, value: calendarModeValue(next) };
    commit(resolvePeriodSelection(selection, new Date(), precision));
  }
  function requestPendingMode(next: PeriodMode): void {
    if (next === 'month') {
      onpendingmode?.({ mode: next, value: calendarModeValue(next) });
    }
    if (next === 'last12Months') {
      onpendingmode?.({ mode: next });
    }
  }
  const range = $derived(value?.selection?.mode === mode ? value : null);
  const selected = $derived(
    range?.selection?.mode === 'last12Months' ? undefined : range?.selection.value,
  );
  const text = $derived.by((): string => {
    if (mode === 'last12Months') {
      return range ? periodRangeLabel(range, locale) : DEFAULT_NULL_TEXT;
    }
    if (!selected) {
      return DEFAULT_NULL_TEXT;
    }
    if (isEnglishLocale(locale)) {
      return selected.replace('-Q', ' Q');
    }
    return (
      selected.replace('-Q', ` ${ui.periodYear} Q`) + (mode === 'year' ? ` ${ui.periodYear}` : '')
    );
  });
</script>
<div class="period-filter" data-period-filter>
  {#if label}<span class="label">{label}</span>{/if}
  {#if readOnly}
    <span data-filter-display>{text}{mode !== 'last12Months' && range ? ` (${range.from}${ui.rangeTo}${range.to})` : ''}</span>
  {:else}
    {#if modes.length > 1}
    <div class="segments" role="group" aria-label={label ?? ui.periodGranularityLabel}>
      {#each modes as item}<button
        type="button"
        aria-pressed={mode === item.id}
        disabled={!onpendingmode && modePending(item.id)}
        onclick={(): void => select(item.id)}
      >{item.label}</button>{/each}
    </div>
    {/if}
    {#if mode === 'last12Months'}
      <span class="range" data-period-range>{text}</span>
    {:else}
      <div class="picker">
        <DatePicker
          label={label ?? ui.periodLabel}
          precision={mode}
          {min}
          max={pickerMax}
          {blockedRanges}
          disabled={modePending(mode)}
          required
          value={selected ? { from: selected, to: selected } : null}
          onchange={(next): void => {
            if (next) {
              commit(resolvePeriodSelection({ mode, value: next.from }, new Date(), precision));
            }
          }}
        />
      </div>
    {/if}
  {/if}
{#if error}<span role="status">{error}</span>{/if}
</div>
<style>
  .period-filter {display:flex;align-items:center;gap:var(--mc-period-filter-gap,12px);flex-wrap:wrap;min-width:0;max-width:100%;font-size:14px;color:#191919;}
  .label {display:var(--mc-filter-label-display,inline);color:#71717a;white-space:nowrap;}
  .segments {display:flex;max-width:100%;height:32px;border:1px solid #c2c2c2;border-radius:6px;background:#fff;}
  button {height:30px;min-width:42px;padding:0 12px;border:0;border-right:1px solid #e5e5e5;background:#fff;color:#595959;cursor:pointer;font:inherit;white-space:nowrap;}
  button:first-child{border-radius:5px 0 0 5px;}button:last-child{border-right:0;border-radius:0 5px 5px 0;}
  button:hover{color:#1476ff;}button[aria-pressed=true]{color:#1476ff;background:#deecff;}button:focus-visible{outline:2px solid #1476ff;outline-offset:2px;}
  button:disabled{color:#71717a;cursor:wait;}
  .range{display:inline-flex;align-items:center;min-height:32px;white-space:nowrap;}
  .picker{max-width:100%;--mc-date-picker-width:var(--mc-period-picker-width,220px);--mc-filter-label-display:none;}
</style>
