<svelte:options css="injected" />
<script lang="ts">
  import { TextSkeleton } from '../../../widgets/src/internal-skeleton';
  import { useUiMessages } from '../../../widgets/src/internal';
  import { Selection, type UiTreeOption, type TreeSelection } from '@metriccanvas/ui';
  import { structuralTree } from './structural-tree';
  import { formatUiMessage, type DimensionSelectionExtension } from '@metriccanvas/page/internal';
  import type { DimensionValuesSnapshot } from '../../../runtime/src';
  import { buildFilterTree, type FilterTreeNode } from './tree';
  import { candidatePaging, type CandidatePageReader, type CandidatePages } from './candidate-paging';
  import { formatCurrencyTabOption, isCurrencyTabsMode } from './currency-tabs';
  const {
    label,
    emptyLabel,
    allSelectedLabel,
    candidates,
    value,
    display = 'select',
    selection,
    searchable = true,
    treeSelection = 'descendants',
    explicitParents = false,
    structural = false,
    treeLevel = '',
    disabled = false,
    showExclusions = false,
    onretry,
    onchange,
    pagination,
  }: {
    label?: string;
    emptyLabel?: string;
    allSelectedLabel?: string;
    candidates: DimensionValuesSnapshot;
    value: string[];
    display?: 'select' | 'tabs' | 'tree' | 'search';
    selection?: NonNullable<DimensionSelectionExtension['selection']>;
    searchable?: boolean;
    treeSelection?: TreeSelection;
    explicitParents?: boolean;
    structural?: boolean;
    treeLevel?: string;
    onretry?: () => void;
    disabled?: boolean;
    onchange: (values: string[]) => void;
    pagination?: CandidatePageReader;
    showExclusions?: boolean;
  } = $props();
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const effectiveEmptyLabel = $derived(emptyLabel ?? ui.all);
  const loading = $derived(candidates.status === 'idle' || candidates.status === 'loading');
  let pages = $state<CandidatePages>({ candidates: [], loading: false, error: false });
  const browser = candidatePaging((next): void => {
    pages = next;
  });
  $effect((): void => {
    browser.configure(pagination && disabled ? { ...pagination, preload: false } : pagination);
  });
  $effect((): () => void => (): void => browser.dispose());
  const hasRows = $derived(pages.candidates.length > 0);
  const complete = $derived(pages.total === pages.candidates.length);
  function loadMoreHandler(): (() => void) | undefined {
    if (pages.total === undefined || complete) {
      return undefined;
    }
    return pages.loading || pages.error ? undefined : browser.more;
  }
  const paging = $derived(
    pagination
      ? {
          onopen: browser.setOpen,
          onsearch: browser.search,
          complete,
          waiting: pagination.waiting,
          onmore: loadMoreHandler(),
          loadingMore: hasRows && pages.loading,
          failed: hasRows && pages.error,
        }
      : undefined,
  );
  const options = $derived.by((): CandidatePages['candidates'] => {
    if (pagination) {
      return pages.candidates;
    }
    return candidates.status === 'ready' ? candidates.candidates : [];
  });
  function toUi(node: FilterTreeNode): UiTreeOption {
    return {
      value: node.value ?? `structure:${node.path}`,
      label: node.label,
      disabled: node.disabled,
      selectable: node.value !== null,
      children: node.children.length ? node.children.map(toUi) : undefined,
    };
  }
  function toStructuralUi(node: import('@metriccanvas/ui').UiTreeNode): UiTreeOption {
    return {
      value: node.value ?? `structure:${node.key}`,
      label: node.label,
      disabled: node.disabled,
      selectable: node.value !== undefined,
      children: node.children?.map(toStructuralUi),
    };
  }
  function commit(next: string[]): void {
    if (selection?.required && next.length === 0) {
      return;
    }
    onchange(next);
  }
  const treeResult = $derived.by(():
    | { options: typeof options; error: boolean }
    | { options: UiTreeOption[]; error: boolean } => {
    if (display !== 'tree') {
      return { options, error: false };
    }
    try {
      return {
        options: structural
          ? structuralTree(options, treeLevel).map(toStructuralUi)
          : buildFilterTree(options, explicitParents).map(toUi),
        error: false,
      };
    } catch {
      return { options: [], error: true };
    }
  });
  const statusText = $derived.by((): string | undefined => {
    if (treeResult.error) {
      return ui.candidatesInvalidHierarchy;
    }
    switch (candidates.status) {
      case 'empty':
        return ui.candidatesEmpty;
      case 'unavailable':
        return ui.candidatesUnavailable;
      case 'denied':
        return ui.candidatesDenied;
      case 'unconfigured':
        return ui.candidatesUnconfigured;
      case 'error':
        return formatUiMessage(ui.candidatesLoadFailedWithCode, candidates.error.code);
      default:
        return undefined;
    }
  });

  const pageStatus = $derived(pages.error && !hasRows ? ui.candidatesLoadFailed : undefined);
  const currencyTabs = $derived(isCurrencyTabsMode(options, display));
</script>
<div class="filter" class:currency-tabs={currencyTabs} data-currency-tabs={currencyTabs ? 'true' : undefined}>
  {#if label}<span class="label">{label}</span>{/if}
  {#if display === 'tabs'}
    <div class="tabs" role="tablist" aria-label={label ?? ui.dimensionFilterLabel}>
      {#if !selection?.required}<button
        type="button"
        role="tab"
        class="tab"
        class:active={!value.length}
        aria-selected={!value.length}
        {disabled}
        onclick={(): void => commit([])}
      >{effectiveEmptyLabel}</button>{/if}
      {#each options as option (option.value)}
        {@const tabDisplay = formatCurrencyTabOption(option, currencyTabs)}
        <button
          type="button"
          role="tab"
          class="tab"
          class:active={value.includes(option.value)}
          aria-selected={value.includes(option.value)}
          title={tabDisplay.title}
          aria-label={tabDisplay.ariaLabel}
          disabled={disabled || option.disabled}
          onclick={(): void => commit([option.value])}
        >{tabDisplay.text}</button>
      {/each}
    </div>
    {#if loading}<TextSkeleton lines={1} />{:else if statusText}<span role={candidates.status === 'error' ? 'alert' : 'status'} data-candidates-status={candidates.status}>{statusText}</span>{/if}
  {:else}
    <div class="dropdown" data-candidates-status={candidates.status}>
      <Selection
        loading={pagination ? pages.loading && !hasRows : loading}
        label={label ?? ui.dimensionFilterLabel}
        options={treeResult.options}
        {value}
        onretry={pagination ? browser.more : onretry}
        {paging}
        {showExclusions}
        tree={display === 'tree'}
        multiple={selection?.mode !== 'single'}
        {searchable}
        treeSelection={structural ? 'independent' : treeSelection}
        {disabled}
        required={selection?.required}
        clearable={!selection?.required}
        placeholder={effectiveEmptyLabel}
        {allSelectedLabel}
        statusText={pagination ? pageStatus : statusText}
        statusError={pagination ? pages.error : treeResult.error || candidates.status === 'error'}
        onchange={commit}
      />
    </div>
  {/if}
</div>
<style>
  .filter{display:flex;align-items:center;gap:8px;font-size:var(--mc-filter-font-size,13px);min-width:0;max-width:100%}
  .label{display:var(--mc-filter-label-display,inline);color:#71717a;white-space:nowrap}
  .dropdown{width:var(--mc-filter-select-width,240px);max-width:100%;min-width:0}
  .tabs{display:flex;background:#f4f4f5;border-radius:8px;padding:2px;gap:2px}
  .tab{border:0;background:transparent;padding:5px 12px;border-radius:6px;font-size:var(--mc-filter-font-size,13px);color:#52525b;cursor:pointer}
  .tab.active{background:#fff;color:#18181b;font-weight:var(--mc-tab-active-font-weight,600);box-shadow:0 1px 2px rgb(0 0 0 / .08)}
  .currency-tabs{gap:6px}
  .currency-tabs > .label{display:inline;color:#71717a}
  .currency-tabs .tabs{align-items:center;height:var(--mc-filter-control-height,33px);box-sizing:border-box;border-radius:7px;padding:2px;gap:2px}
  .currency-tabs .tab{display:inline-flex;align-items:center;justify-content:center;height:100%;min-width:34px;padding:0 10px;border-radius:5px;font-weight:500}
  .currency-tabs .tab.active{background:#fff;color:#1476ff;font-weight:600;box-shadow:0 1px 2px rgb(0 0 0 / .1)}
</style>
