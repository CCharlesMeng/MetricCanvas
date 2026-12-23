<script lang="ts">
  export interface SegmentedOption {
    value: string;
    label: string;
  }

  const {
    label,
    value,
    options,
    allowClear = false,
    clearLabel = '默认',
    disabled = false,
    fieldBinding,
    onchange,
  }: {
    label: string;
    value: string;
    options: SegmentedOption[];
    allowClear?: boolean;
    clearLabel?: string;
    disabled?: boolean;
    fieldBinding?: string;
    onchange: (value: string) => void;
  } = $props();

  const segments = $derived.by((): SegmentedOption[] => {
    if (!allowClear || options.some((option): boolean => option.value === '')) {
      return options;
    }
    return [{ value: '', label: clearLabel }, ...options];
  });

  function selectOption(nextValue: string): void {
    if (disabled) {
      return;
    }
    onchange(nextValue);
  }
</script>

<div
  class="segmented-control"
  role="group"
  aria-label={label}
  data-field-binding={fieldBinding}
>
  {#each segments as option (option.value)}
    <button
      type="button"
      class:active={value === option.value}
      aria-pressed={value === option.value}
      {disabled}
      onclick={(): void => selectOption(option.value)}
    >{option.label}</button>
  {/each}
</div>

<style>
  .segmented-control {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: #f2f3f5;
  }
  .segmented-control button {
    height: 26px;
    padding: 0 6px;
    border: 0;
    border-radius: 4.5px;
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .segmented-control button:hover:not(:disabled):not(.active) {
    color: var(--tv-color-text, #191919);
  }
  .segmented-control button.active {
    background: var(--surface, #ffffff);
    color: var(--tv-color-text, #191919);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .segmented-control button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
