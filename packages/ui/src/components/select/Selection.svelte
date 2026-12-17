<svelte:options css="injected" />

<script lang="ts">
  import { tick } from 'svelte';
  import LoadingPlaceholder from '../../shared/LoadingPlaceholder.svelte';
  import Theme from '../../shared/Theme.svelte';
  import { formatUiTemplate, useUiMessages } from '../../shared/messages';
  import { observePopover, popoverPosition } from '../../shared/popover';
  import { createSearchInput } from '../../shared/search-input';
  import type { UiTreeOption } from '../../types';
  import Icon from './SelectionIcon.svelte';
  import {
    selectionNodes,
    flattenNodes,
    filterNodes,
    selectionState,
    toggleSelection,
    withSelectedOptions,
    type SelectionNode,
    type TreeSelection,
  } from './selection';

  const readUi = useUiMessages();
  const ui = $derived(readUi());

  const {
    options,
    value = [],
    label,
    multiple = true,
    tree = false,
    searchable = true,
    treeSelection = 'independent',
    clearable = false,
    disabled = false,
    loading = false,
    placeholder,
    allSelectedLabel,
    statusText,
    statusError = false,
    required = false,
    showExclusions = false,
    onretry,
    onchange,
    paging,
  }: {
    options: UiTreeOption[];
    value?: string[];
    label: string;
    multiple?: boolean;
    tree?: boolean;
    loading?: boolean;
    searchable?: boolean;
    treeSelection?: TreeSelection;
    disabled?: boolean;
    placeholder?: string;
    allSelectedLabel?: string;
    statusText?: string;
    statusError?: boolean;
    clearable?: boolean;
    required?: boolean;
    showExclusions?: boolean;
    onretry?: () => void;
    onchange?: (value: string[]) => void;
    paging?: {
      onopen: (open: boolean) => void;
      onsearch: (term: string) => void;
      onmore?: () => void;
      complete: boolean;
      loadingMore: boolean;
      failed: boolean;
      waiting?: boolean;
    };
  } = $props();
  const effectivePlaceholder = $derived(placeholder ?? ui.selectPlaceholder);

  let trigger: HTMLButtonElement;
  let popup: HTMLDivElement;
  let searchInput = $state<HTMLInputElement>();
  let tagStrip = $state<HTMLDivElement>();
  let open = $state(false);
  let keyword = $state('');
  let pointerWasOpen = false;
  let expanded = $state(new Set<string>());
  let left = $state(0);
  let top = $state(0);
  let width = $state(0);
  const nodes = $derived(selectionNodes(options));
  const flat = $derived(flattenNodes(nodes));
  const matching = $derived(paging ? nodes : filterNodes(nodes, keyword));
  const visible = $derived(showExclusions ? withSelectedOptions(matching, value, keyword) : matching);
  const candidatesReady = $derived(!loading && !statusText);
  const labels = $derived(new Map(flat.map((node): [string, SelectionNode] => [node.value, node])));
  const policy = $derived(tree ? treeSelection : 'independent');
  const selectable = $derived(
    flat.filter(
      (node): boolean =>
        !node.disabled && node.selectable !== false && (policy !== 'leaf' || !node.children?.length),
    ),
  );
  const allSelected = $derived(
    selectable.length > 0 && selectable.every((node): boolean => value.includes(node.value)),
  );
  const allSelectedText = $derived(!open && multiple && allSelected ? allSelectedLabel : undefined);
  const someSelected = $derived(selectable.some((node): boolean => value.includes(node.value)));
  const canClear = $derived(clearable && !required && value.length > 0);
  const searchActive = $derived(searchable && keyword.trim().length > 0);
  const search = createSearchInput((term): void => paging?.onsearch(term));
  $effect((): void => {
    if (!searchable) {
      keyword = '';
    }
  });
  $effect((): void => {
    if (disabled && open) {
      close(false);
    }
  });
  $effect((): (() => void) | undefined => {
    if (open) {
      return observePopover(trigger, place, popup);
    }
    return undefined;
  });
  $effect((): (() => void) | undefined => {
    if (!open || !trigger) {
      return undefined;
    }
    const observer = new MutationObserver((): void => {
      if (trigger.closest('[inert]')) {
        close(false);
      }
    });
    for (let node: HTMLElement | null = trigger; node; node = node.parentElement) {
      observer.observe(node, { attributes: true, attributeFilter: ['inert'] });
    }
    return (): void => observer.disconnect();
  });
  // Reposition after filtering/expanding, without persisting any business selection.
  $effect((): void => {
    visible;
    expanded;
    if (open) {
      tick().then(place);
    }
  });
  $effect((): void => {
    paging?.onopen(open);
  });

  function observeMore(node: HTMLElement, more: () => void): { destroy: () => void } {
    let active = true;
    const observer = new IntersectionObserver(
      (entries): void => {
        if (active && entries.some((entry): boolean => entry.isIntersecting)) {
          more();
        }
      },
      { root: node.parentElement },
    );
    observer.observe(node);
    return {
      destroy: (): void => {
        active = false;
        observer.disconnect();
      },
    };
  }

  function place(): void {
    if (!open) {
      return;
    }
    const rect = popoverPosition(trigger, popup);
    left = rect.left;
    top = rect.top;
    width = rect.width;
    if (!rect.visible) {
      close(false);
    }
  }
  async function show(): Promise<void> {
    if (disabled || popup.matches(':popover-open')) {
      return;
    }
    keyword = '';
    popup.showPopover();
    open = true;
    await tick();
    place();
    await tick();
    if (!popup?.matches(':popover-open')) {
      return;
    }
    if (searchable) {
      searchInput?.focus({ preventScroll: true });
    } else {
      popup
        .querySelector<HTMLElement>('[data-selection-choice]:not(:disabled)')
        ?.focus({ preventScroll: true });
    }
  }
  function rememberTriggerState(): void {
    pointerWasOpen = popup.matches(':popover-open');
  }
  function toggleFromClick(event: MouseEvent): void {
    if (disabled) {
      return;
    }
    // Native light-dismiss may run before click. Decide from the pointer-down state.
    if (event.detail === 0 ? popup.matches(':popover-open') : pointerWasOpen) {
      close();
    } else {
      void show();
    }
  }
  function close(focus = true): void {
    popup?.hidePopover();
    open = false;
    if (focus && !disabled) {
      trigger?.focus();
    }
  }
  function branchOpen(node: SelectionNode): boolean {
    return searchActive || expanded.has(node.value);
  }
  function expand(node: SelectionNode, force?: boolean): void {
    const next = new Set(expanded);
    if (force ?? !next.has(node.value)) {
      next.add(node.value);
    } else {
      next.delete(node.value);
    }
    expanded = next;
  }
  function shouldToggleExpand(node: SelectionNode): boolean {
    if (policy === 'leaf' && node.children?.length && !multiple) {
      return true;
    }
    return (!multiple || policy === 'independent') && node.selectable === false;
  }
  function choose(node: SelectionNode): void {
    if (disabled || node.disabled) {
      return;
    }
    if (shouldToggleExpand(node)) {
      expand(node);
      return;
    }
    const original = tree
      ? (flat.find((candidate): boolean => candidate.value === node.value) ?? node)
      : node;
    const next = toggleSelection(value, original, multiple, policy);
    if (required && next.length === 0) {
      return;
    }
    if (next.join('\0') !== value.join('\0')) {
      onchange?.(next);
    }
    if (!multiple) {
      close();
    }
  }
  function remove(candidate: string): void {
    if (disabled || (required && value.length <= 1)) {
      return;
    }
    onchange?.(value.filter((item): boolean => item !== candidate));
    tick().then((): void => trigger?.focus());
  }
  function clearExclusions(): void {
    onchange?.([]);
    (searchInput ?? popup).focus({ preventScroll: true });
  }
  function scrollTags(event: WheelEvent): void {
    if (!tagStrip || tagStrip.scrollWidth <= tagStrip.clientWidth) {
      return;
    }
    event.preventDefault();
    tagStrip.scrollLeft += event.deltaX || event.deltaY;
  }
  function handlePopupTab(event: KeyboardEvent): boolean {
    if (event.key !== 'Tab') {
      return false;
    }
    if (!showExclusions) {
      close();
    }
    return true;
  }
  function closeExclusionsOnBlur(event: FocusEvent): void {
    if (
      showExclusions &&
      event.relatedTarget instanceof Node &&
      !popup.contains(event.relatedTarget)
    ) {
      close(false);
    }
  }
  function nextChoicePosition(key: string, index: number, count: number): number {
    if (key === 'Home') {
      return 0;
    }
    if (key === 'End') {
      return count - 1;
    }
    if (key === 'ArrowDown') {
      return (index + 1) % count;
    }
    if (key === 'ArrowUp') {
      return index <= 0 ? count - 1 : index - 1;
    }
    return -1;
  }
  function moveTreeFocus(
    event: KeyboardEvent,
    choices: readonly HTMLButtonElement[],
    index: number,
  ): void {
    const target = choices[index];
    const node = flat.find((candidate): boolean => candidate.value === target.dataset.value);
    if (!node) {
      return;
    }
    event.preventDefault();
    if (event.key === 'ArrowRight') {
      if (!node.children?.length) {
        return;
      }
      if (branchOpen(node)) {
        choices[index + 1]?.focus();
      } else {
        expand(node, true);
      }
      return;
    }
    if (node.children?.length && branchOpen(node) && !searchActive) {
      expand(node, false);
      return;
    }
    target
      .closest('[role="group"]')
      ?.parentElement?.querySelector<HTMLButtonElement>(
        ':scope > .mc-ui-tree-node__content [data-selection-choice]',
      )
      ?.focus();
  }
  function isTreeArrowKey(key: string): boolean {
    return key === 'ArrowRight' || key === 'ArrowLeft';
  }
  function isInputTarget(target: EventTarget | null): boolean {
    return Boolean(target && 'tagName' in target && target.tagName === 'INPUT');
  }
  function popupKeys(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (handlePopupTab(event)) {
      return;
    }
    const target = event.target;
    const choices = [
      ...popup.querySelectorAll<HTMLButtonElement>('[data-selection-choice]:not(:disabled)'),
    ];
    const index = choices.findIndex((choice): boolean => choice === target);
    if (tree && isTreeArrowKey(event.key) && index >= 0) {
      moveTreeFocus(event, choices, index);
      return;
    }
    if (isInputTarget(target) && !['ArrowDown', 'ArrowUp'].includes(event.key)) {
      return;
    }
    const position = nextChoicePosition(event.key, index, choices.length);
    if (position >= 0) {
      event.preventDefault();
      choices[position]?.focus();
    }
  }

  function checkboxIcon(checked: boolean, partial: boolean): 'halfselect' | 'checked-sur' | 'check' {
    if (partial) {
      return 'halfselect';
    }
    return checked ? 'checked-sur' : 'check';
  }
</script>

<Theme>
  <div
    class="mc-selection mc-ui-select"
    class:is-disabled={disabled}
    class:has-clear={canClear && !showExclusions}
    class:is-open={open}
    onwheel={scrollTags}
  >
    <div class="mc-ui-input selection-input" class:is-disabled={disabled}>
      <button
        bind:this={trigger}
        type="button"
        class="mc-ui-input__inner selection-trigger"
        {disabled}
        aria-label={label}
        aria-haspopup={tree ? 'tree' : 'listbox'}
        aria-expanded={open}
        onpointerdown={rememberTriggerState}
        onclick={toggleFromClick}
        onkeydown={(event): void => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            show();
          }
        }}
      >
        <span data-filter-display class:placeholder={!value.length}
          >{allSelectedText ??
            (multiple && value.length
              ? ''
              : (labels.get(value[0])?.label ?? value[0] ?? effectivePlaceholder))}</span
        >
      </button>
      <span class="mc-ui-input__suffix selection-arrow"
        ><span class="mc-ui-input__suffix-inner"><Icon name="chevron-down" /></span></span
      >
    </div>
    {#if canClear && !showExclusions}<button
        type="button"
        class="selection-clear"
        aria-label={formatUiTemplate(ui.clearSelectionLabel, label)}
        {disabled}
        onclick={(): void => {
          if (!disabled) {
            onchange?.([]);
          }
        }}><Icon name="close" /></button
      >{/if}
    {#if multiple && value.length && !allSelectedText}
      <div
        bind:this={tagStrip}
        class="selection-tags mc-ui-select__tags"
        role="group"
        aria-label={formatUiTemplate(ui.selectedTagsSuffix, label)}
      >
        <span class="tag-track"
          >{#each value as candidate (candidate)}<span class="tag-item">
              <span
                class="mc-ui-tag mc-ui-tag--light"
                class:is-disabled={disabled}
                title={labels.get(candidate)?.path ?? candidate}
              >
                <button
                  type="button"
                  class="mc-ui-tag__text tag-label"
                  aria-label={formatUiTemplate(ui.openPrefix, label, labels.get(candidate)?.path ?? candidate)}
                  {disabled}
                  onpointerdown={rememberTriggerState}
                  onclick={toggleFromClick}>{labels.get(candidate)?.label ?? candidate}</button
                >
                <button
                  type="button"
                  class="mc-ui-tag__close"
                  aria-label={formatUiTemplate(ui.removePrefix, label, labels.get(candidate)?.path ?? candidate)}
                  disabled={disabled || (required && value.length <= 1)}
                  onclick={(): void => remove(candidate)}><Icon name="close" /></button
                >
              </span>
            </span>{/each}</span
        >
      </div>
    {/if}
  </div>
  <div
    bind:this={popup}
    aria-busy={loading}
    popover="auto"
    class="mc-ui-select-dropdown selection-popup"
    role="dialog"
    aria-label={formatUiTemplate(ui.candidatesSuffix, label)}
    tabindex="-1"
    style:left="{left}px"
    style:top="{top}px"
    style:--mc-selection-anchor-width="{width}px"
    style:--mc-selection-default-content-min-width="{searchable || tree || multiple ? 240 : 0}px"
    ontoggle={(event): void => {
      open = event.currentTarget.matches(':popover-open');
    }}
    onkeydown={popupKeys}
    onfocusout={closeExclusionsOnBlur}
  >
    {#if searchable}<div class="mc-ui-input mc-ui-input-underline mc-ui-select-dropdown__search">
        <span class="mc-ui-input__prefix"><Icon name="search" /></span>
        <input
          bind:this={searchInput}
          class="mc-ui-input__inner"
          type="text"
          aria-label={formatUiTemplate(ui.searchPrefix, label)}
          placeholder={showExclusions ? ui.searchShort : ui.searchPlaceholder}
          bind:value={keyword}
          use:search.attach={!!paging && !disabled}
        />
      </div>{/if}
    {#if showExclusions}
      <div class="selection-heading">
        <p class="selection-status">{label}</p>
        <div class="selection-actions">
          {#if onretry && (statusError || paging?.failed)}
            <button
              type="button"
              class="clear-exclusions retry-exclusions"
              aria-label={ui.retry}
              {disabled}
              onclick={onretry}><span aria-hidden="true">↻</span></button
            >
          {/if}
          {#if canClear}<button
              type="button"
              class="clear-exclusions"
              aria-label={formatUiTemplate(ui.clearSelectionLabel, label)}
              {disabled}
              onclick={clearExclusions}>{ui.clear}</button
            >{/if}
        </div>
      </div>
    {/if}
    {#if loading}
      {#if showExclusions}
        <p class="selection-status selection-visually-hidden" role="status"
          >{value.length ? ui.loadingCandidatesWithSelected : ui.loadingCandidates}</p
        >
      {:else}
        <LoadingPlaceholder />
      {/if}
    {:else if statusText}<p
        class="selection-status"
        class:selection-visually-hidden={showExclusions}
        role={statusError ? 'alert' : 'status'}>{statusText}</p
      >{#if !showExclusions && statusError && onretry}<button
          type="button"
          class="mc-ui-option mc-ui-select-dropdown__item choice"
          onclick={onretry}>{ui.retry}</button
        >{/if}
    {:else if !paging?.waiting && (!paging || paging.complete || matching.length > 0) && (!visible.length || (showExclusions && !matching.length))}
      <p class="selection-status" class:selection-visually-hidden={showExclusions} role="status"
        >{#if searchActive}{ui.noMatchingOptions}{:else if showExclusions}{ui.noAddableOptions}{:else}{ui.noOptions}{/if}</p
      >
    {/if}
    {#if visible.length && (candidatesReady || showExclusions)}
      {#if tree}
        <div
          class="mc-ui-tree mc-ui-tree--show-line selection-tree"
          role="tree"
          aria-label={formatUiTemplate(ui.optionsSuffix, label)}
          aria-multiselectable={multiple}
        >
          {#each visible as node (node.value)}{@render treeRow(node, 1)}{/each}
        </div>
      {:else}
        <div
          role="listbox"
          class:paged={!!paging}
          aria-label={formatUiTemplate(ui.optionsSuffix, label)}
          aria-multiselectable={multiple}
        >
          {#if candidatesReady && matching.length && multiple && !required && !searchActive && (!paging || paging.complete)}<button
              type="button"
              class="mc-ui-option mc-ui-select-dropdown__item choice"
              role="option"
              aria-selected={allSelected}
              data-selection-choice
              onclick={(): void =>
                onchange?.(
                  allSelected
                    ? value.filter((item): boolean => !selectable.some((node): boolean => node.value === item))
                    : [...new Set([...value, ...selectable.map((node): string => node.value)])],
                )}
            >
              {@render checkbox(allSelected, someSelected && !allSelected)}<span
                class:selection-visually-hidden={showExclusions}>{ui.selectAll}</span
              >
            </button>{/if}
          {#each visible as node (node.value)}<button
              type="button"
              class="mc-ui-option mc-ui-select-dropdown__item choice"
              class:selected={value.includes(node.value)}
              class:is-disabled={node.disabled}
              role="option"
              aria-selected={value.includes(node.value)}
              disabled={node.disabled}
              data-selection-choice
              data-value={node.value}
              title={node.value}
              onclick={(): void => choose(node)}
            >
              {#if multiple}{@render checkbox(value.includes(node.value), false)}{/if}<span title={node.label}
                >{node.label}</span
              >
            </button>{/each}
          {#if open && paging?.onmore}<div
              class="selection-more"
              aria-hidden="true"
              use:observeMore={paging.onmore}
            ></div>{/if}
          {#if paging?.loadingMore}<div
              class="selection-status"
              class:selection-visually-hidden={showExclusions}
              role="status">{ui.loadingMore}</div
            >{/if}
        </div>
      {/if}
    {/if}
    {#if paging?.failed}<p class="selection-status" class:selection-visually-hidden={showExclusions} role="alert"
        >{ui.loadMoreFailed}</p
      >{#if !showExclusions}<button
          type="button"
          class="mc-ui-option mc-ui-select-dropdown__item choice"
          onclick={onretry}>{ui.retry}</button
        >{/if}{/if}
  </div>
</Theme>

{#snippet checkbox(checked: boolean, partial: boolean)}
  <span
    class="selection-check mc-ui-checkbox__input"
    class:is-checked={checked}
    class:is-indeterminate={partial}
    aria-hidden="true"><Icon name={checkboxIcon(checked, partial)} /></span
  >
{/snippet}
{#snippet treeRow(node: SelectionNode, depth: number)}
  {@const state = multiple
    ? selectionState(flat.find((candidate): boolean => candidate.value === node.value) ?? node, value, policy)
    : { checked: value.includes(node.value), partial: false, targets: [node.value] }}
  {@const canChoose =
    !node.disabled &&
    (multiple
      ? state.targets.length > 0
      : node.selectable !== false && (policy !== 'leaf' || !node.children?.length))}
  {@const checkedState = state.partial ? 'mixed' : state.checked}
  <div
    class="mc-ui-tree-node"
    class:is-expanded={branchOpen(node)}
    role="treeitem"
    aria-level={depth}
    aria-selected={state.checked}
    aria-checked={multiple ? checkedState : undefined}
    aria-expanded={node.children?.length ? branchOpen(node) : undefined}
  >
    <div class="mc-ui-tree-node__content">
      <button
        type="button"
        class="mc-ui-tree-node__expand-icon expand"
        class:is-leaf={!node.children?.length}
        tabindex="-1"
        aria-label={formatUiTemplate(branchOpen(node) ? ui.collapseLabel : ui.expandLabel, node.label)}
        aria-hidden={!node.children?.length}
        disabled={!node.children?.length}
        onclick={(): void => expand(node)}><Icon name={branchOpen(node) ? 'expand' : 'put-away'} /></button
      >
      <button
        type="button"
        class="tree-choice choice"
        class:is-disabled={!canChoose}
        data-selection-choice
        data-value={node.value}
        disabled={node.disabled}
        aria-label={node.label}
        title={node.path}
        onclick={(): void => choose(node)}
      >
        {#if multiple}{@render checkbox(state.checked, state.partial)}{/if}<span
          class="mc-ui-tree-node__label"
          class:selected={state.checked}>{node.label}</span
        >
      </button>
    </div>
    {#if node.children?.length && branchOpen(node)}<div class="mc-ui-tree-node__children" role="group"
        >{#each node.children as child (child.value)}{@render treeRow(child, depth + 1)}{/each}</div
      >{/if}
  </div>
{/snippet}

<style>
  .mc-selection{vertical-align:top;position:relative;width:100%;min-width:0;height:var(--tv-Select-height,32px)}
  .mc-selection .selection-input{display:flex;align-items:center;height:var(--tv-Select-height,32px)}
  .selection-trigger{width:100%;text-align:left;padding-right:var(--tv-size-height-md,32px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .selection-trigger span{overflow:hidden;text-overflow:ellipsis;display:block}.placeholder{color:var(--tv-color-text-placeholder,#808080)}
  .mc-ui-input__suffix{pointer-events:none}.mc-ui-input__suffix-inner{display:flex;align-items:center;height:100%}
  /* The clear button shares this slot, so the visibility swap must be immediate. */
  .mc-selection .selection-input .selection-arrow{color:var(--tv-Select-icon-color,#808080);transition:none}
  .mc-selection .selection-input .selection-arrow :global(*){pointer-events:none}
  .mc-selection .selection-input .selection-arrow :global(svg){color:var(--tv-Select-icon-color,#808080);fill:currentColor;transition:transform .3s}
  .mc-selection.is-disabled .selection-arrow :global(svg){color:var(--tv-Select-icon-color-disabled,#c2c2c2)}.is-open .selection-arrow :global(svg){transform:rotate(180deg)}
  .mc-selection .selection-tags.mc-ui-select__tags {
    position: absolute;
    left: var(--tv-space-md,8px);
    right: var(--tv-size-height-md,32px);
    top: 0!important;
    height: var(--tv-Select-height,32px);
    max-width: none!important;
    transform: none!important;
    margin: 0;
    padding: 0;
    display: flex;
    align-items: center;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    flex-wrap: nowrap;
    pointer-events: none
  }
  .selection-clear {
    position: absolute;
    right: var(--tv-Input-suffix-right,12px);
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    width: var(--tv-icon-size,16px);
    height: var(--tv-icon-size,16px);
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
    color: var(--tv-color-icon,#808080);
    visibility: hidden;
    z-index: 2
  }
  .mc-selection.has-clear:not(.is-disabled):hover .selection-clear,.mc-selection.has-clear:not(.is-disabled):focus-within .selection-clear{visibility:visible}
  .mc-selection.has-clear:not(.is-disabled):hover .selection-arrow,.mc-selection.has-clear:not(.is-disabled):focus-within .selection-arrow{visibility:hidden}
  .mc-selection .selection-tags .tag-track{display:flex;flex-wrap:nowrap;width:max-content;align-items:center;gap:var(--tv-space-sm,4px)}.tag-item{display:inline-flex;flex:none}
  .mc-ui-tag{flex:none;white-space:nowrap;margin:0!important}
  .tag-label {
    pointer-events: auto;
    appearance: none;
    border: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: inherit;
    cursor: pointer;
    white-space: nowrap;
    text-align: left
  }
  .tag-label:focus-visible{outline:2px solid var(--tv-color-text-active,#1476ff);outline-offset:-2px}
  .mc-ui-tag__close {
    pointer-events: auto;
    display: inline-flex;
    border: 0;
    padding: 0;
    background: transparent;
    align-items: center;
    cursor: pointer;
    color: var(--tv-Tag-close-icon-color,#808080)
  }
  .mc-ui-tag__close:hover{color:var(--tv-Tag-close-icon-color-hover,#191919)}
  .mc-ui-tag__close:disabled{color:var(--tv-Tag-close-icon-color-disabled,#c2c2c2)}
  .mc-ui-tag__close:disabled,.tag-label:disabled{cursor:not-allowed}
  .selection-popup.mc-ui-select-dropdown[popover] {
    position: fixed;
    inset: auto;
    margin: 0;
    border: 0;
    padding: var(--tv-SelectDropdown-padding, 8px 0);
    width: var(--mc-selection-popup-width, auto);
    min-width: max(var(--mc-selection-anchor-width), var(--mc-selection-popup-content-min-width, var(--mc-selection-default-content-min-width)));
    max-width: calc(100vw - 16px);
    max-height: min(360px, 70vh);
    overflow: hidden;
    font-size: var(--tv-SelectDropdown-font-size, 14px);
  }
  .selection-popup[popover]:popover-open{display:flex;flex-direction:column}
  .selection-popup>.mc-ui-select-dropdown__search,.selection-status,.selection-heading{flex:none}
  .selection-heading{display:flex;align-items:center;justify-content:space-between}
  .selection-actions{display:flex;align-items:center}
  .clear-exclusions{margin-inline-end:8px;padding:6px 8px;border:0;background:none;color:var(--tv-color-text-weaken,#808080);font:inherit;cursor:pointer}
  .clear-exclusions:hover{color:var(--tv-color-text,#191919)}
  .retry-exclusions{font-size:var(--tv-icon-size,16px)}
  .selection-popup.mc-ui-select-dropdown[popover] > .mc-ui-select-dropdown__search {
    /* A zero preferred width lets the options size the panel before the search fills it. */
    width: var(--mc-selection-popup-search-width, var(--tv-SelectDropdown-search-width));
    min-width: var(--tv-SelectDropdown-search-width);
  }
  .selection-popup>[role="tree"],.selection-popup>[role="listbox"]{min-height:0;overflow:auto;flex:0 1 auto}
  .selection-popup>[role="listbox"].paged{max-height:240px}
  .selection-more{height:1px}
  .mc-ui-input__prefix{position:absolute;left:0;top:0;height:var(--tv-Select-height,32px);display:flex;align-items:center;color:var(--tv-color-icon,#808080)}
  .selection-status {
    margin: 0;
    padding: var(--tv-space-md,8px) var(--tv-space-xl,16px);
    color: var(--tv-color-text-weaken,#808080);
    font-size: var(--tv-font-size-default,14px)
  }
  .selection-visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  .choice{font:inherit;border:0;background:transparent;text-align:left;cursor:pointer;display:flex;align-items:center;gap:var(--tv-space-md,8px);min-width:0}
  .selection-popup .choice.mc-ui-option {
    display: flex;
    align-items: center;
    gap: var(--tv-space-md,8px);
    box-sizing: border-box;
    width: 100%;
    padding: var(--tv-Option-padding,0px 16px)
  }
  .selection-popup .choice.mc-ui-option > span:last-child {
    overflow: var(--mc-selection-option-overflow, visible);
    text-overflow: ellipsis;
  }
  .selection-popup .choice.mc-ui-option .selection-check :global(svg){margin-right:0}
  .choice:focus-visible{outline:2px solid var(--tv-color-text-active,#1476ff);outline-offset:-2px;background:var(--tv-color-bg-hover,#f5f5f5)}
  .selection-check{display:inline-flex;flex:none;color:var(--tv-color-border,#c2c2c2)}
  .selection-check.is-checked,.selection-check.is-indeterminate{color:var(--tv-color-text-active,#1476ff)}
  .selection-popup.mc-ui-select-dropdown .selection-tree.mc-ui-tree{padding:0 var(--tv-space-xl,16px)}.mc-ui-tree-node__content{display:flex;align-items:center;height:var(--tv-Tree-node-content-height,32px);position:relative}
  .expand {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--tv-Tree-node-showline-icon-size,16px);
    height: var(--tv-Tree-node-showline-icon-size,16px);
    padding: 0;
    margin-right: var(--tv-space-md,8px);
    border: 0;
    background: transparent;
    color: var(--tv-color-icon,#808080);
    cursor: pointer;
    flex: none;
    z-index: 1
  }
  .expand.is-leaf{visibility:hidden}.tree-choice{height:var(--tv-Tree-node-content-height,32px);flex:1;padding:0;white-space:nowrap}.tree-choice.is-disabled{color:var(--tv-color-text-disabled,#c2c2c2)}
  .mc-ui-tree-node__children {
    margin-left: calc(var(--tv-Tree-node-indent,16px) + var(--tv-Tree-node-guide-line-width,8px));
    position: relative;
    overflow: visible!important
  }
  .mc-ui-tree-node__children:before {
    content: '';
    position: absolute;
    left: calc(-1 * var(--tv-Tree-node-indent,16px));
    top: 0;
    bottom: calc(var(--tv-Tree-node-content-height,32px) / 2);
    border-left: 1px solid var(--tv-Tree-node-guide-line-border-color,#f0f0f0)
  }
  .mc-ui-tree-node__children>.mc-ui-tree-node>.mc-ui-tree-node__content:before {
    content: '';
    position: absolute;
    left: calc(-1 * var(--tv-Tree-node-indent,16px));
    top: calc(var(--tv-Tree-node-content-height,32px) / 2);
    width: var(--tv-Tree-node-indent,16px);
    border-top: 1px solid var(--tv-Tree-node-guide-line-border-color,#f0f0f0)
  }
  .mc-ui-tree-node__label.selected{color:var(--tv-color-text-active,#1476ff)}
</style>
