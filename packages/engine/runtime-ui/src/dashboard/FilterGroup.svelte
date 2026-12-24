<svelte:options css="injected" />
<script lang="ts">
  import type { FilterGroupComponent } from '@metriccanvas/page/internal';
  import { useUiMessages } from '../../../widgets/src/internal';
  import type { SourceFilterBinding } from './source-filter-context';
  import FilterConfirmation from '../filters/FilterConfirmation.svelte';
  import DimensionFilter from '../filters/DimensionFilter.svelte';
  import { isCurrencyOptionSet } from '../filters/currency-tabs';
  import HierarchyTreeFilter from '../filters/HierarchyTreeFilter.svelte';

  function selectedLabel(binding: SourceFilterBinding, itemValue: string): string {
    if (binding.candidates.status !== 'ready') {
      return itemValue;
    }
    return (
      binding.candidates.candidates.find(
        (option): boolean => option.value === itemValue && option.level === binding.level,
      )?.label ?? itemValue
    );
  }

  const {
    control,
    source,
    value,
    label,
    emptyLabel,
    required = true,
    exportMode = false,
    disabled = false,
    onchange,
  }: {
    control: FilterGroupComponent['props'];
    source?: SourceFilterBinding;
    value?: string;
    label: string;
    emptyLabel?: string;
    required?: boolean;
    exportMode?: boolean;
    disabled?: boolean;
    onchange: (value: string | undefined) => void;
  } = $props();
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const defaultSelectPlaceholder = $derived(emptyLabel ?? ui.selectPlaceholder);
  const sourceEmptyLabel = $derived(source?.declaration.emptyLabel ?? ui.selectPlaceholder);
  const selectedLabels = $derived(
    source
      ? source.values.map((itemValue): string => selectedLabel(source, itemValue)).join(ui.listSeparator) ||
          sourceEmptyLabel
      : (control.options?.find((option): boolean => option.value === value)?.label ??
          (control.display === 'select' ? defaultSelectPlaceholder : undefined)),
  );
  const currencyButtons = $derived(
    !source && control.display !== 'select' && isCurrencyOptionSet(control.options ?? []),
  );
</script>

<div
  class="filter-group"
  class:right={control.align === 'right'}
  data-filter-group={control.filterId}
  data-mc-view-control
  role={exportMode ? undefined : 'group'}
  aria-label={exportMode ? undefined : label}
>
  {#if exportMode}
    <span data-filter-group-selection>{selectedLabels}</span>
  {:else if source?.declaration.hierarchy}
    <HierarchyTreeFilter
      {label}
      {disabled}
      levels={source.declaration.hierarchy}
      level={source.level ?? source.declaration.defaultLevel ?? source.declaration.hierarchy[0].id}
      values={source.values}
      snapshot={source.candidates}
      required={source.declaration.selection?.required}
      searchable={source.declaration.searchable ?? true}
      emptyLabel={sourceEmptyLabel}
      onchange={({ values, level }): void => source.onchange(values, level)}
      onretry={source.onretry}
    />
  {:else if source}
    <DimensionFilter
      {label}
      {disabled}
      candidates={source.candidates}
      value={source.values}
      display={source.declaration.display === 'tree' ? 'tree' : 'select'}
      selection={source.declaration.selection}
      explicitParents
      treeSelection="independent"
      searchable={source.declaration.searchable ?? true}
      emptyLabel={sourceEmptyLabel}
      pagination={source.pagination}
      showExclusions={!!source.declaration.defaultWhen}
      onchange={source.onchange}
      onretry={source.onretry}
    />
  {:else if control.display === 'select'}
    <DimensionFilter
      {label}
      {disabled}
      candidates={{ status: 'ready', candidates: control.options ?? [] }}
      value={value ? [value] : []}
      selection={{ mode: 'single', required }}
      searchable={false}
      emptyLabel={defaultSelectPlaceholder}
      onchange={(values): void => {
        const next = values[0];
        if (next !== value) {
          onchange(next);
        }
      }}
    />
  {:else if currencyButtons}
    <DimensionFilter
      {label}
      {disabled}
      candidates={{ status: 'ready', candidates: control.options ?? [] }}
      value={value ? [value] : []}
      display="tabs"
      selection={{ mode: 'single', required: true }}
      searchable={false}
      onchange={(values): void => {
        if (values[0] && values[0] !== value) {
          onchange(values[0]);
        }
      }}
    />
  {:else}
    {#each control.options ?? [] as option (option.value)}
      <button
        {disabled}
        type="button"
        data-value={option.value}
        aria-pressed={value === option.value}
        onclick={(): void => {
          if (value !== option.value) {
            onchange(option.value);
          }
        }}
      >
        {option.label}
      </button>
    {/each}
  {/if}
  {#if !exportMode && source?.confirmation}
    <FilterConfirmation
      {disabled}
      required={source.declaration.selection?.required}
      preparing={source.preparing}
      candidates={source.candidates}
      onconfirm={(): void => source.onchange([], source.level)}
      onretry={source.onretry}
    />
  {/if}
</div>

<style>
  .filter-group {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    flex: none;
    min-width: 0;
    max-width: 100%;
    width: 100%;
    margin-bottom: var(--mc-filter-group-margin-bottom, 8px);
    align-self: flex-start;
    color: var(--mc-color-text, #191919);
    font-size: 14px;
    line-height: 20px;
  }
  .right { justify-content: flex-end; }
  .filter-group { --mc-filter-select-width: 160px; }
  button {
    max-width: 100%;
    min-height: 28px;
    padding: 3px 24px;
    margin: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    color: #595959;
    background: #f5f5f5;
    font: inherit;
    line-height: 20px;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  button:disabled { cursor: default; opacity: .6; }
  button:hover { background: #e9e9e9; }
  button[aria-pressed='true'] { color: #fff; background: #191919; }
  button[aria-pressed='true']:hover { background: #333; }
  button:focus-visible { outline: 2px solid #191919; outline-offset: 2px; }
  span { overflow-wrap: anywhere; }
</style>
