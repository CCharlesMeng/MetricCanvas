<svelte:options css="injected" />
<script lang="ts">
  import { localizeEngineErrorMessage } from '@metriccanvas/page/internal';
  import { createSearchInput } from '@metriccanvas/ui';
  import { useRuntimeLocale, useUiMessages } from '../../../shared/contexts/locale-context';
  import TextSkeleton from '../../../shared/TextSkeleton.svelte';
  import SelectAllOptions from './SelectAllOptions.svelte';
  import { placeholderOptionsLast, type TableColumnCandidates } from '../model/view-state';
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());
  const {
    field,
    snapshot,
    selected,
    all = false,
    showSelectAll = false,
    showSearch = false,
    onchange,
    onselectall,
    onsearch,
    onmore,
    onretry,
  }: {
    field: string;
    snapshot?: TableColumnCandidates;
    selected: Array<string | number>;
    onchange: (value: string | number) => void;
    showSelectAll?: boolean;
    showSearch?: boolean;
    all?: boolean;
    onselectall: (values: Array<string | number>, all: boolean) => void;
    onsearch?: (field: string, query: string) => void;
    onmore?: (field: string) => void;
    onretry?: (field: string) => void;
  } = $props();
  const key = (value: string | number): string => JSON.stringify([typeof value, value]);
  const complete = $derived(
    (snapshot?.status === 'ready' || snapshot?.status === 'empty') &&
      !snapshot.search &&
      snapshot.totalCount === snapshot.candidates.length,
  );
  const missing = $derived(
    all ? [] : selected.filter((value): boolean => !snapshot?.candidates.some((c): boolean => c.value === value)),
  );
  type CandidateOption = TableColumnCandidates['candidates'][number] & { missing: boolean };
  const options = $derived(
    placeholderOptionsLast(
      [
        ...missing.map((value): CandidateOption => ({ value, label: String(value), missing: true })),
        ...(snapshot?.candidates ?? []).map((candidate): CandidateOption => ({ ...candidate, missing: false })),
      ],
      (candidate): string => candidate.label,
    ),
  );
  const limited = $derived(
    snapshot?.status === 'error' && snapshot.error?.code === 'DQE_CANDIDATE_LIMIT_EXCEEDED',
  );
  let searchDraft = $state<string>();
  const search = createSearchInput(
    (query): void => {
      onsearch?.(field, query);
      searchDraft = undefined;
    },
    (query): void => {
      searchDraft = query;
    },
    (): string => {
      searchDraft = undefined;
      return snapshot?.search ?? '';
    },
  );
  let list = $state<HTMLDivElement>();
  function continueCandidates(): void {
    if (
      !list ||
      snapshot?.status !== 'ready' ||
      snapshot.candidates.length >= (snapshot.totalCount ?? 0)
    ) {
      return;
    }
    if (list.scrollTop > 0 && list.scrollHeight - list.clientHeight - list.scrollTop <= 1) {
      onmore?.(field);
    }
  }
  $effect(continueCandidates);
</script>
<div class="candidates">
  {#if showSearch}
    <input type="search" aria-label={ui.searchFilterCandidatesAria} placeholder={ui.searchOptionsPlaceholder} disabled={limited}
      value={searchDraft ?? snapshot?.search ?? ''} use:search.attach={!limited} />
  {/if}
  {#if showSelectAll && !snapshot?.search && !searchDraft?.trim()}
    <SelectAllOptions values={snapshot?.candidates.map((candidate): string | number => candidate.value) ?? []} {selected} {all}
      disabled={!complete && !all} onchange={onselectall} />
  {/if}
  {#key snapshot?.search}
  <div class="list" bind:this={list} onscroll={continueCandidates}>
    {#each options as candidate (key(candidate.value))}
      <label class="candidate candidate-option" class:selected={candidate.missing}>
        <input
          type="checkbox"
          checked={candidate.missing || all || selected.includes(candidate.value)}
          disabled={all && !complete}
          onchange={(): void => onchange(candidate.value)}
        />
        <span>
          {candidate.label}{#if candidate.missing}
            {' '}<small>
              {ui.selectedTag}{#if complete || (snapshot?.status === 'empty' && !snapshot.search)}
                {ui.selectedNoMatchSuffix}
              {/if}
            </small>
          {/if}
        </span>
      </label>
    {/each}
  </div>
  {/key}
  {#if snapshot?.status === 'loading'}
    {#if snapshot.candidates.length}
      <span role="status">{ui.candidatesLoadingMore}</span>
    {:else}
      <TextSkeleton />
    {/if}
  {:else if snapshot?.status === 'unavailable'}
    <span role="status">{ui.candidatesUnavailable}</span>
  {:else if snapshot?.status === 'error'}
    {#if limited}
      <span role="status">{localizeEngineErrorMessage(snapshot.error?.message ?? '', locale)}</span>
    {:else}
      <span role="status">{snapshot.candidates.length ? ui.candidatesLoadIncomplete : ui.candidatesLoadFailed}</span>
      <button type="button" onclick={(): void => onretry?.(field)}>{ui.retry}</button>
    {/if}
  {:else if snapshot?.status === 'empty'}
    <span role="status">{ui.candidatesEmpty}</span>
  {:else if !snapshot}
    <TextSkeleton />
  {/if}
</div>
<style>
  .candidates { min-width: 0; min-height: 0; display: flex; flex-direction: column; flex: 0 1 auto; gap: 8px; font-weight: normal; }
  .candidates > * { flex-shrink: 0; }
  input[type="search"] {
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
  .list { min-height: 0; max-height: 240px; flex: 0 1 auto; overflow: auto; }
  .candidate { display: flex; align-items: center; gap: 8px; padding: 6px 2px; }
  .candidate span { overflow-wrap: anywhere; white-space: normal; min-width: 0; }
  .candidate input { flex: 0 0 auto; }
  .selected { border-bottom: 1px solid #eee; }
  small, [role="status"] { color: #666; font-size: 12px; }
  button { padding: 6px 10px; border: 1px solid #ddd; background: #fff; border-radius: 4px; cursor: pointer; }
</style>
