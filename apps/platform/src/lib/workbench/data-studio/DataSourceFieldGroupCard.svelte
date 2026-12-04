<script lang="ts">
  import { Button, Input, Select } from '@metriccanvas/ui';
  import type { DataContextFieldCandidate } from '../../integration/contract';

  let {
    title,
    selectLabel,
    selectPlaceholder,
    manualLabel,
    manualPlaceholder,
    removeLabelPrefix,
    emptyText = '',
    primaryChip = false,
    primaryButton = false,
    minRemaining = 0,
    items,
    available,
    manualValue = $bindable(''),
    disabled = false,
    verifying = false,
    displayLabel,
    onAddCatalog,
    onRemove,
    onSubmitManual,
  }: {
    title: string;
    selectLabel: string;
    selectPlaceholder: string;
    manualLabel: string;
    manualPlaceholder: string;
    removeLabelPrefix: string;
    emptyText?: string;
    primaryChip?: boolean;
    primaryButton?: boolean;
    minRemaining?: number;
    items: readonly string[];
    available: readonly DataContextFieldCandidate[];
    manualValue: string;
    disabled?: boolean;
    verifying?: boolean;
    displayLabel: (queryField: string) => string;
    onAddCatalog: (queryField: string) => void;
    onRemove: (queryField: string) => void;
    onSubmitManual: () => void;
  } = $props();
</script>

<div class="group-card">
  <div class="card-head">
    <h4>{title}</h4>
    {#if available.length > 0}
      <div class="picker-wrap">
        <Select
          label={selectLabel}
          value=""
          disabled={disabled || verifying}
          options={[
            { value: '', label: selectPlaceholder },
            ...available.map((item) => ({ value: item.queryField, label: item.label ?? item.queryField })),
          ]}
          onchange={onAddCatalog}
        />
      </div>
    {/if}
  </div>
  <div class="chip-row">
    {#if items.length}
      {#each items as item (item)}
        <span class="chip" class:primary={primaryChip}>
          <span>{displayLabel(item)}</span>
          {#if items.length > minRemaining}
            <button
              type="button"
              class="chip-remove"
              aria-label={`${removeLabelPrefix} ${item}`}
              disabled={disabled || verifying}
              onclick={() => onRemove(item)}
            >×</button>
          {/if}
        </span>
      {/each}
    {:else if emptyText}
      <span class="muted">{emptyText}</span>
    {/if}
  </div>
  <div class="manual-row">
    <Input
      label={manualLabel}
      value={manualValue}
      placeholder={manualPlaceholder}
      disabled={disabled || verifying}
      oninput={(v) => (manualValue = v)}
      oncommit={(v) => (manualValue = v)}
    />
    <Button
      variant={primaryButton ? 'primary' : undefined}
      disabled={disabled || verifying || !manualValue.trim()}
      onclick={onSubmitManual}
    >{verifying ? '验真中…' : '试跑验真并添加'}</Button>
  </div>
</div>

<style>
  .group-card {
    padding: 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .picker-wrap {
    min-width: 170px;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text, #191919);
  }
  .chip.primary {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .chip-remove {
    border: 0;
    background: transparent;
    padding: 0 2px;
    color: inherit;
    opacity: 0.7;
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
  }
  .chip-remove:hover:not(:disabled) {
    opacity: 1;
    color: var(--tv-color-error-icon, #f23030);
  }
  .manual-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
  }
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
