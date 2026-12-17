<svelte:options css="injected" />
<script lang="ts">
  import type { TableColumn } from '@metriccanvas/page/internal';
  import {
    ownEntry,
    currentTimeValue,
    isEnglishLocale,
    localizeDisplayUnit,
    localizeEngineErrorMessage,
  } from '@metriccanvas/page/internal';
  import { detailsPopover as tableFilterPopover } from '@metriccanvas/ui';
  import type { NamedDataSlots } from '../../../shared/component-data';
  import { resolveField } from '../../../shared/component-data';
  import { useRuntimeLocale, useUiMessages } from '../../../shared/contexts/locale-context';
  import TextSkeleton from '../../../shared/TextSkeleton.svelte';
  import ColumnCandidateOptions from './ColumnCandidateOptions.svelte';
  import SelectAllOptions from './SelectAllOptions.svelte';
  import TableControlIcon from '../layout/TableControlIcon.svelte';
  import type { TableFilterOptionStatus, TableHeaderFilterSource } from '../model/table-types';
  import {
    placeholderOptionsLast,
    type TableColumnCandidates,
    type TableViewState,
  } from '../model/view-state';

  interface Props extends TableHeaderFilterSource {
    column: TableColumn;
    field: string;
    data: NamedDataSlots;
    view: TableViewState;
    reportCompact: boolean;
    osTheme: boolean;
  }

  const {
    column,
    field,
    data,
    view,
    reportCompact,
    osTheme,
    columnCandidates,
    filterOptions,
    filterOptionsStatus,
    oncandidateopen,
    oncandidatesearch,
    oncandidatemore,
    oncandidateretry,
    onheaderfilter,
  }: Props = $props();

  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());

  let enumSearch = $state('');
  let dateMaximum = $state(currentTimeValue('date'));
  let dateError = $state('');

  const filterMode = $derived(column.filterable?.mode);
  const showSelectAll = $derived(
    column.filterable?.mode === 'select' && Boolean(column.filterable.showSelectAll),
  );
  const showSearch = $derived(
    column.filterable?.mode === 'select' &&
      (column.filterable.showSearch ?? (!column.enumValues && view.legacyCandidateSearch === true)),
  );
  const filter = $derived(ownEntry(view.headerFilters, field));
  const optionsForField = $derived(ownEntry(filterOptions, field) ?? []);
  const candidates = $derived(ownEntry(columnCandidates, field));
  const selected = $derived(filter?.mode === 'select' ? filter.values : []);
  const allSelected = $derived(filter?.mode === 'select' && filter.all === true);
  const active = $derived(filter !== undefined);
  const status = $derived(ownEntry(filterOptionsStatus, field));

  function filteredEnumOptions(): NonNullable<TableColumn['enumValues']> {
    const term = showSearch ? enumSearch.trim().toLowerCase() : '';
    return placeholderOptionsLast(
      (column.enumValues ?? []).filter((option): boolean => option.label.toLowerCase().includes(term)),
      (option): string => option.label,
    );
  }

  function hasAllRemoteCandidates(snapshot?: TableColumnCandidates): snapshot is TableColumnCandidates {
    if (!snapshot || !['ready', 'empty'].includes(snapshot.status)) {
      return false;
    }
    return !snapshot.search && snapshot.totalCount === snapshot.candidates.length;
  }

  function completeFilterValues(): ReadonlyArray<string | number> | undefined {
    if (column.enumValues) {
      return column.enumValues.map((option): string | number => option.value);
    }
    if (!columnCandidates) {
      return !status || status === 'ready' ? optionsForField : undefined;
    }
    const snapshot = candidates;
    if (!hasAllRemoteCandidates(snapshot)) {
      return undefined;
    }
    return snapshot.candidates.map((candidate): string | number => candidate.value);
  }

  function isCompleteSelection(values: ReadonlyArray<string | number>): boolean {
    if (column.filterable?.mode !== 'select' || !column.filterable.showSelectAll || !values.length) {
      return false;
    }
    const options = completeFilterValues();
    return Boolean(options?.length && options.every((value): boolean => values.includes(value)));
  }

  function setFilterValues(values: Array<string | number>, all = false): void {
    if (all) {
      onheaderfilter?.(field, { mode: 'select', values, all: true });
      return;
    }
    onheaderfilter?.(field, values.length > 0 ? { mode: 'select', values } : null);
  }

  function toggleFilterValue(option: string | number): void {
    const current = allSelected ? completeFilterValues() : selected;
    if (!current) {
      return;
    }
    const next = current.includes(option)
      ? current.filter((value): boolean => value !== option)
      : [...current, option];
    setFilterValues(next, isCompleteSelection(next));
  }

  function dateRange(): { from: string; to: string } {
    return filter?.mode === 'dateRange' ? filter : { from: '', to: '' };
  }

  /** 每次端点变更都上抛草稿,由壳回显并决定何时重查;两端清空即清除。 */
  function emitDateRange(from: string, to: string): void {
    dateMaximum = currentTimeValue('date');
    dateError =
      from > dateMaximum || to > dateMaximum
        ? localizeEngineErrorMessage(`日期不得晚于 ${dateMaximum}`, locale)
        : '';
    if (dateError) {
      return;
    }
    onheaderfilter?.(field, from || to ? { mode: 'dateRange', from, to } : null);
  }

  function rangeUnit(): string {
    const definition = resolveField(column.field, data).definition;
    if (definition?.type === 'money') {
      const currency = definition.currency === 'USD' ? 'USD' : 'CNY';
      if (isEnglishLocale(locale)) {
        return currency;
      }
      return currency === 'USD' ? '美元' : '元';
    }
    if (definition?.role === 'detail') {
      return ui.numericFallbackUnit;
    }
    const rawUnit = definition?.unit;
    if (!rawUnit) {
      return ui.numericFallbackUnit;
    }
    return localizeDisplayUnit(rawUnit, locale) || ui.numericFallbackUnit;
  }

  function numberRange(): { from: string; to: string } {
    return filter?.mode === 'numberRange' ? filter : { from: '', to: '' };
  }

  function emitNumberRange(from: string, to: string): void {
    onheaderfilter?.(field, from || to ? { mode: 'numberRange', from, to } : null);
  }

  function emptyStatusMessage(optionStatus?: TableFilterOptionStatus): string {
    const map: Record<string, string> = {
      denied: ui.candidatesDenied,
      unconfigured: ui.candidatesUnconfigured,
      unavailable: ui.candidatesUnavailable,
      error: ui.candidatesLoadFailed,
    };
    return (optionStatus && map[optionStatus]) || ui.candidatesEmpty;
  }
</script>

<details
  class="filter"
  data-mc-view-control
  data-os-theme={osTheme ? '' : undefined}
  use:tableFilterPopover
  ontoggle={(event): void => {
    if (filterMode === 'select' && !column.enumValues) {
      oncandidateopen?.(field, event.currentTarget.open);
    }
  }}
>
  <summary class:active title={ui.tableHeaderFilterTitle}>
    {#if reportCompact}▼{:else}<TableControlIcon name="filter" />{/if}
  </summary>
  <div class="menu" class:select-menu={filterMode === 'select'} popover="auto">
    {#if filterMode === 'select'}
      {#if column.enumValues}
        {#if showSearch}
          <input
            class="enum-search"
            type="search"
            aria-label={ui.searchFilterCandidatesAria}
            placeholder={ui.searchOptionsPlaceholder}
            bind:value={enumSearch}
          />
        {/if}
        {#if showSelectAll && !(showSearch && enumSearch.trim())}
          <SelectAllOptions
            values={column.enumValues.map((option): string | number => option.value)}
            {selected}
            all={allSelected}
            onchange={(values, all): void => setFilterValues(values, all)}
          />
        {/if}
        <div class="option-list">
          {#each filteredEnumOptions() as option (JSON.stringify([typeof option.value, option.value]))}
            <label class="option">
              <input type="checkbox" checked={selected.includes(option.value)} onchange={(): void => toggleFilterValue(option.value)} />
              <span>{option.label}</span>
            </label>
          {:else}
            <span class="hint">{ui.candidatesEmpty}</span>
          {/each}
        </div>
      {:else if columnCandidates}
        <ColumnCandidateOptions
          {field}
          snapshot={candidates}
          {showSelectAll}
          {showSearch}
          all={allSelected}
          {selected}
          onchange={(value): void => toggleFilterValue(value)}
          onselectall={(values, all): void => setFilterValues(values, all)}
          onsearch={oncandidatesearch}
          onmore={oncandidatemore}
          onretry={oncandidateretry}
        />
      {:else}
        {#if showSelectAll}
          <SelectAllOptions
            values={optionsForField}
            {selected}
            all={allSelected}
            disabled={!allSelected && status !== undefined && !['ready', 'empty'].includes(status)}
            onchange={(values, all): void => setFilterValues(values, all)}
          />
        {/if}
        <div class="option-list">
          {#each placeholderOptionsLast(optionsForField, String) as option (option)}
            <label class="option">
              <input
                type="checkbox"
                checked={allSelected || selected.includes(option)}
                disabled={allSelected && !completeFilterValues()}
                onchange={(): void => toggleFilterValue(option)}
              />
              <span>{option}</span>
            </label>
          {:else}
            {#if !status || ['idle', 'loading'].includes(status)}
              <TextSkeleton />
            {:else}
              <span class="hint">{emptyStatusMessage(status)}</span>
            {/if}
          {/each}
        </div>
      {/if}
    {:else if filterMode === 'dateRange'}
      {@const range = dateRange()}
      <div class="range">
        <input
          type="date"
          max={dateMaximum}
          onfocus={(): void => {
            dateMaximum = currentTimeValue('date');
            dateError = '';
          }}
          value={range.from}
          onchange={(event): void => emitDateRange(event.currentTarget.value, range.to)}
        />
        <span class="sep">{ui.rangeToShort}</span>
        <input
          type="date"
          max={dateMaximum}
          onfocus={(): void => {
            dateMaximum = currentTimeValue('date');
            dateError = '';
          }}
          value={range.to}
          onchange={(event): void => emitDateRange(range.from, event.currentTarget.value)}
        />
      </div>
      {#if dateError}<span class="hint" role="status">{dateError}</span>{/if}
    {:else if filterMode === 'numberRange'}
      {@const range = numberRange()}
      <div class="range">
        <input
          type="text"
          inputmode="decimal"
          aria-label={ui.minValueAria}
          placeholder={ui.minPlaceholder}
          value={range.from}
          onchange={(event): void => emitNumberRange(event.currentTarget.value, range.to)}
        />
        <span class="sep">{ui.rangeToShort}</span>
        <input
          type="text"
          inputmode="decimal"
          aria-label={ui.maxValueAria}
          placeholder={ui.maxPlaceholder}
          value={range.to}
          onchange={(event): void => emitNumberRange(range.from, event.currentTarget.value)}
        />
      </div>
      <span class="hint">{ui.originalUnitPrefix}{rangeUnit()}</span>
    {/if}
  </div>
</details>

<style>
  .filter {
    position: relative;
  }
  .filter summary {
    list-style: none;
    cursor: pointer;
    color: #a1a1aa;
    font-size: 9px;
    padding: 2px 4px;
    border-radius: 4px;
    user-select: none;
  }
  .filter summary::-webkit-details-marker {
    display: none;
  }
  .filter summary.active {
    color: #191919;
  }
  .filter summary:hover {
    background: #f4f4f5;
  }
  .menu {
    position: fixed;
    z-index: 10;
    inset: auto;
    margin: 0;
    min-width: 160px;
    max-width: calc(100vw - 16px);
    max-height: 240px;
    overflow: auto;
    background: #fff;
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.1);
    padding: 6px;
    display: flex;
    flex-direction: column;
    font-weight: 400;
  }
  .menu[popover]:not(:popover-open) {
    display: none;
  }
  .menu.select-menu {
    overflow: hidden;
    box-sizing: border-box;
    width: max-content;
    min-width: min(160px, calc(100vw - 16px));
    max-width: min(360px, calc(100vw - 16px));
  }
  .option-list {
    min-height: 0;
    flex: 0 1 auto;
    overflow: auto;
  }
  .select-menu > :global(.candidate-option) {
    flex-shrink: 0;
  }
  .select-menu .option {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .enum-search {
    flex-shrink: 0;
    width: 0;
    min-width: 100%;
    box-sizing: border-box;
    height: 32px;
    padding: 0 8px;
    border: 1px solid #c2c2c2;
    border-radius: 6px;
    color: #191919;
    font: inherit;
  }
  .option {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
  }
  .option:hover {
    background: #f4f4f5;
  }
  .hint {
    padding: 6px 8px;
    color: #a1a1aa;
  }
  .range {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
  }
  .range input {
    padding: 4px 6px;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    font-size: 12px;
    font-family: inherit;
  }
  .sep {
    color: #a1a1aa;
  }
  .filter[data-os-theme] summary {
    --table-control-icon-size: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 0 0 4px;
    color: #999;
    border-radius: 0;
  }
  .filter[data-os-theme] summary:hover {
    color: #191919;
    background: transparent;
  }
  .filter[data-os-theme] summary.active {
    color: #191919;
  }
  .filter[data-os-theme] .menu {
    box-sizing: border-box;
    padding: 4px 8px 8px;
    border: 0;
    border-radius: 6px;
    box-shadow: 0 2px 12px #0003;
    color: #191919;
    font-size: 14px;
    line-height: 21px;
  }
  .filter[data-os-theme] .menu:not(.select-menu) {
    min-width: min(270px, calc(100vw - 16px));
  }
  .filter[data-os-theme] .option,
  .filter[data-os-theme] :global(.candidate-option) {
    box-sizing: border-box;
    min-height: 28px;
    padding: 0 8px;
    border-radius: 0;
  }
  .filter[data-os-theme] .option:hover,
  .filter[data-os-theme] :global(.candidate-option:hover) {
    background: #f5f5f5;
  }
  .filter[data-os-theme] .option input,
  .filter[data-os-theme] :global(.candidate-option input) {
    appearance: none;
    flex: none;
    box-sizing: border-box;
    width: 16px;
    height: 16px;
    margin: 0;
    border: 1px solid #c2c2c2;
    border-radius: 4px;
    background: #fff;
  }
  .filter[data-os-theme] .option input:hover,
  .filter[data-os-theme] :global(.candidate-option input:hover) {
    border-color: #191919;
  }
  .filter[data-os-theme] .option input:checked,
  .filter[data-os-theme] :global(.candidate-option input:checked) {
    border-color: #1476ff;
    background: #1476ff;
    position: relative;
  }
  .filter[data-os-theme] .option input:checked::after,
  .filter[data-os-theme] :global(.candidate-option input:checked::after) {
    content: '';
    position: absolute;
    width: 7px;
    height: 4px;
    left: 3px;
    top: 3px;
    border-left: 1px solid #fff;
    border-bottom: 1px solid #fff;
    transform: rotate(-45deg);
  }
  .filter[data-os-theme] :global(.candidate-option input:indeterminate) {
    border-color: #1476ff;
    background: #1476ff;
    position: relative;
  }
  .filter[data-os-theme] :global(.candidate-option input:indeterminate::after) {
    content: '';
    position: absolute;
    width: 8px;
    height: 1px;
    left: 3px;
    top: 6px;
    background: #fff;
  }
  .filter[data-os-theme] :global(.candidate-option input:disabled) {
    opacity: .5;
    cursor: not-allowed;
  }
  .filter[data-os-theme] .option input:focus-visible,
  .filter[data-os-theme] :global(.candidate-option input:focus-visible) {
    outline: 2px solid #191919;
    outline-offset: 2px;
  }
  .filter[data-os-theme] .range {
    min-width: 0;
    padding: 8px 0;
  }
  .filter[data-os-theme] .range input {
    box-sizing: border-box;
    min-width: 0;
    width: 0;
    flex: 1;
    height: 32px;
    padding: 0 8px;
    border: 1px solid #c2c2c2;
    border-radius: 6px;
    color: #191919;
    font: inherit;
  }
  .filter[data-os-theme] .range input:hover,
  .filter[data-os-theme] .range input:focus {
    border-color: #191919;
    outline: none;
  }
</style>
