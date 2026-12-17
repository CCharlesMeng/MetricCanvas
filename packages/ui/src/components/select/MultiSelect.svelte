<svelte:options css="injected" />
<script lang="ts">
  import LoadingPlaceholder from '../../shared/LoadingPlaceholder.svelte';
  import { detailsPopover } from '../../shared/details-popover';
  import { formatUiTemplate, useUiMessages } from '../../shared/messages';
  import type { UiOption } from '../../types';
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const {
    label,
    value,
    options,
    disabled = false,
    loading = false,
    error,
    searchable = false,
    required = false,
    onchange,
  }: {
    label: string;
    value: string[];
    options: readonly UiOption[];
    disabled?: boolean;
    loading?: boolean;
    error?: string;
    searchable?: boolean;
    required?: boolean;
    onchange: (values: string[]) => void;
  } = $props();
  let keyword = $state('');
  const filtered = $derived(
    options.filter(
      (option): boolean =>
        !searchable ||
        `${option.label} ${option.value}`.toLowerCase().includes(keyword.toLowerCase()),
    ),
  );
  const summary = $derived(
    value.length
      ? value.map((v): string => options.find((o): boolean => o.value === v)?.label ?? v).join(ui.listSeparator)
      : ui.all,
  );
  function toggle(option: UiOption): void {
    if (disabled || loading || option.disabled) {
      return;
    }
    const next = value.includes(option.value)
      ? value.filter((v): boolean => v !== option.value)
      : [...value, option.value];
    if (required && next.length !== 1) {
      return;
    }
    onchange(next);
  }
</script>
<details
  use:detailsPopover
  class="multi"
  inert={disabled || undefined}
>
  <summary
    aria-label={label}
    aria-disabled={disabled || loading}
  >{summary}<span aria-hidden="true">▾</span></summary>
  <div popover="auto" class="options" role="group" aria-label={label}>
    {#if searchable}
      <input
        type="search"
        aria-label={formatUiTemplate(ui.searchPrefix, formatUiTemplate(ui.candidatesSuffix, label))}
        placeholder={ui.filterCandidatesPlaceholder}
        bind:value={keyword}
        disabled={disabled || loading}
      />
    {/if}
    {#if loading}<LoadingPlaceholder />{/if}
    {#if error}<span role="alert">{error}</span>{/if}
    {#each filtered as option(option.value)}
      <label>
        <input
          type="checkbox"
          checked={value.includes(option.value)}
          disabled={disabled || loading || option.disabled}
          onchange={(): void => toggle(option)}
        />{option.label}</label>
    {/each}
    {#if !required}
      <button
        type="button"
        disabled={disabled || loading}
        onclick={(): void => onchange([])}
      >{ui.clearFilter}</button><button
        type="button"
        disabled={disabled || loading}
        onclick={(): void => onchange(options.filter((o): boolean => !o.disabled).map((o): string => o.value))}
      >{ui.selectAll}</button>
    {/if}
  </div>
</details>
<style>
.multi{position:relative;min-width:var(--mc-filter-control-min-width,160px);max-width:100%}summary{list-style:none;cursor:pointer;border:1px solid var(--mc-filter-control-border-color,#d9d9d9);border-radius:var(--mc-filter-control-radius,4px);min-height:var(--mc-filter-control-height,32px);box-sizing:border-box;padding:6px 12px;display:flex;gap:12px;align-items:center;justify-content:space-between;max-width:320px;overflow-wrap:anywhere}summary::-webkit-details-marker{display:none}.options{position:fixed;inset:auto;margin:0;z-index:10;left:0;min-width:min(var(--mc-popover-anchor-width,160px),calc(100vw - 16px));max-width:min(320px,calc(100vw - 64px));box-sizing:border-box;background:#fff;border:1px solid #d9d9d9;border-radius:4px;padding:8px;box-shadow:0 8px 24px rgb(0 0 0 / .1);max-height:280px;overflow:auto;display:flex;flex-direction:column;gap:6px}.options label{display:flex;gap:8px;align-items:center}.options button{border:0;background:transparent;color:#1476ff;text-align:left;padding:6px}.options input[type=search]{min-width:0;max-width:100%;box-sizing:border-box}summary:focus-visible{outline:2px solid #1476ff;outline-offset:2px}
.options[popover]:not(:popover-open){display:none}
</style>
