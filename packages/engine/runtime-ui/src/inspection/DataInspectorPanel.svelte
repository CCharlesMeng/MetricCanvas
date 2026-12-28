<svelte:options css="injected" />

<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { isEnglishUiLocale } from '@metriccanvas/ui';
  import type { DataInspection, DataInspector } from '../../../runtime/src';
  import { inspectionMessages } from '../../../runtime/src/internal';
  import { anchor, followPointer, watchBox, keepAboveTools } from './spotlight';
  import InspectionDetails from './InspectionDetails.svelte';
  import { entries, priority, verdict, type Entry, type View } from './entries';

  const {
    reader,
    surface,
    selected,
    locale,
    onclose,
    locate,
    actions,
  }: {
    reader: DataInspector;
    actions?: Snippet<[id?: string]>;
    surface?: HTMLElement;
    selected?: string | null;
    locale?: string;
    onclose: () => void;
    locate?: (component: string, slot: string, id: string, studio: boolean) => void;
  } = $props();
  const ui = $derived(inspectionMessages(isEnglishUiLocale(locale)));
  let data = $state.raw<DataInspection>();
  let view = $state<View>('components');
  let query = $state('');
  let status = $state('everything');
  let purpose = $state('allUses');
  let pinned = $state<string>();
  let follow = $state(false);
  let copied = $state('');
  let fallback = $state('');
  let search: HTMLInputElement;
  let panel: HTMLElement;
  let list: HTMLElement;
  let back = $state.raw<HTMLButtonElement>();
  let frame = $state.raw<HTMLElement>();
  let fromPanel = $state<string>();
  let fromPage = $state<string>();
  let peek = $state<string>();
  let missing = $state<string>();
  let previousButton: HTMLElement | null;
  const active = $derived(peek ?? fromPage ?? fromPanel);
  const all = $derived(
    data ? entries(data, view, ui, Boolean(locate && view === 'components')) : [],
  );
  const counts = ['fail', 'pass', 'attention', 'pendingCheck', 'unbound'] as const;
  function links(row: Entry): string[] {
    if (row.componentId) {
      return [row.componentId];
    }
    return [...(row.related ?? []), ...(row.indirect ?? [])].map((item): string => item.id);
  }
  async function reveal(id: string): Promise<void> {
    const node = surface && anchor(surface, id);
    missing = node ? undefined : id;
    if (!node) {
      return;
    }
    previousButton = document.activeElement as HTMLElement | null;
    peek = id;
    await tick();
    node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    back?.focus({ preventScroll: true });
  }
  async function restore(): Promise<void> {
    peek = undefined;
    await tick();
    previousButton?.focus({ preventScroll: true });
  }
  $effect(() => {
    if (!surface) {
      return;
    }
    const layerOff = keepAboveTools(surface, panel, list);
    const pageOff = followPointer(surface, 'componentId', (id): void => {
      fromPage = id;
      fromPanel = undefined;
    });
    const listOff = followPointer(panel, 'link', (id): void => {
      fromPanel = id;
      fromPage = undefined;
    });
    return (): void => {
      pageOff();
      listOff();
      layerOff();
    };
  });
  $effect(() => {
    if (!surface || !frame || !highlight) {
      return;
    }
    const target = anchor(surface, highlight);
    if (target) {
      return watchBox(target, surface, frame);
    }
    frame.hidden = true;
  });
  $effect(() => {
    if (!fromPage || peek) {
      return;
    }
    const item = list.querySelector('article.linked');
    if (!item) {
      return;
    }
    const rect = item.getBoundingClientRect();
    const parent = list.getBoundingClientRect();
    if (rect.top < parent.top || rect.bottom > parent.bottom) {
      list.scrollTop += rect.top - parent.top;
    }
  });
  const tabs: View[] = ['components', 'sources', 'history'];
  const focused = $derived(view === 'components' ? (pinned ?? (follow ? selected : null)) : null);
  function visible(row: Entry): boolean {
    if (status === 'failed') {
      return ['attention', 'fail'].includes(verdict(row));
    }
    if (counts.some((tone): boolean => tone === status)) {
      return verdict(row) === status;
    }
    if (status === 'zeros') {
      return row.sections.some(
        (section): boolean => section.tone === 'pass' && Boolean(section.zero),
      );
    }
    if (status === 'idle') {
      return row.sections.some((section): boolean => Boolean(section.idle));
    }
    return true;
  }
  function showComponent(id?: string): void {
    pinned = id;
    view = 'components';
    status = 'everything';
    query = '';
    follow = false;
  }
  const initialMessage = $derived.by((): string => {
    if (!data) {
      return ui.unavailable;
    }
    if (view === 'history' && !data.history.length) {
      return ui.noHistory;
    }
    if (view === 'components' && !data.components.length) {
      return ui.noBindings;
    }
    return ui.empty;
  });
  const matches = $derived.by((): Entry[] => {
    const term = query.trim().toLowerCase();
    return all.filter(
      (row): boolean =>
        (!focused || row.componentId === focused) &&
        (view !== 'history' || purpose === 'allUses' || row.purpose === purpose) &&
        (!term || JSON.stringify(row).toLowerCase().includes(term)),
    );
  });
  const rows = $derived.by((): Entry[] => {
    const filtered = matches.filter(visible);
    return view === 'history'
      ? filtered
      : filtered.sort((a, b): number => priority(a) - priority(b));
  });

  const highlight = $derived.by((): string | undefined => {
    const id = active;
    return id && rows.some((row): boolean => links(row).includes(id)) ? id : undefined;
  });

  $effect(() => {
    const refresh = (): void => {
      data = reader.read();
      copied = '';
      fallback = '';
    };
    refresh();
    return reader.subscribe(refresh);
  });
  onMount(() => {
    const previous = document.activeElement;
    const handleEscape = (event: KeyboardEvent): void => {
      if (event.target instanceof Element && event.target.closest('dialog[open]')) {
        return;
      }
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (peek) {
        void restore();
      } else {
        onclose();
      }
    };
    panel.showPopover?.();
    panel.addEventListener('keydown', handleEscape);
    search.focus({ preventScroll: true });
    return (): void => {
      panel.removeEventListener('keydown', handleEscape);
      if (previous instanceof HTMLElement) {
        previous.focus({ preventScroll: true });
      }
    };
  });

  async function copy(text: string): Promise<void> {
    const current = data;
    try {
      await navigator.clipboard.writeText(text);
      if (current === data) {
        copied = text;
      }
    } catch {
      if (current === data) {
        fallback = text;
      }
    }
  }
</script>

{#if surface && highlight}
  <div
    bind:this={frame}
    hidden
    class="frame"
    data-inspector-highlight={highlight}
    aria-hidden="true"
  ></div>
{/if}
<aside
  popover="manual"
  class:compact={peek}
  bind:this={panel}
  aria-label={ui.title}
  class="inspection"
>
  {#if peek}
    <button type="button" bind:this={back} onclick={restore}>← {ui.backPanel}</button>
  {/if}
  <header>
    <div>
      <strong>{ui.title}</strong><small>
        {locate ? ui.editing : ui.reading} · {data?.pageId ?? ''}
        {data?.revisionId ?? ''}
      </small>
    </div>
    <button type="button" aria-label={ui.close} onclick={onclose}>×</button>
  </header>
  <nav aria-label={ui.title}>
    {#each tabs as tab}
      <button
        type="button"
        aria-pressed={tab === view}
        onclick={(): void => {
          view = tab;
        }}
      >
        {ui[tab]}
      </button>
    {/each}
  </nav>
  <div class="tools">
    <input
      type="search"
      bind:this={search}
      bind:value={query}
      placeholder={ui.search}
      aria-label={ui.search}
    />
    <select aria-label={ui.filter} bind:value={status}>
      <option value="everything">{ui.everything}</option>
      {#each counts as tone}<option value={tone}>{ui[tone]}</option>{/each}
      <option value="failed">{ui.failed}</option>
      <option value="zeros">{ui.zeros}</option>
      <option value="idle">{ui.idle}</option>
    </select>
  </div>
  <div class="count">
    <div class="totals">
      <strong>{rows.length} / {all.length}</strong>
      {#each counts as tone}
        {@const n = matches.filter((row) => verdict(row) === tone).length}
        {#if n}
          <button
            type="button"
            data-tone={tone}
            aria-pressed={status === tone}
            onclick={(): void => {
              status = status === tone ? 'everything' : tone;
            }}
          >
            {ui[tone]}
            {n}
          </button>
        {/if}
      {/each}
    </div>
    {#if view === 'history'}
      <select aria-label={ui.purpose} bind:value={purpose}>
        <option value="allUses">{ui.allUses}</option>
        <option value="screen">{ui.screen}</option>
        <option value="candidate">{ui.candidate}</option>
        <option value="preview">{ui.preview}</option>
        <option value="export">{ui.export}</option>
      </select>
    {:else if view === 'components'}
      {#if selected && follow && !pinned}
        <button type="button" onclick={(): void => showComponent(selected ?? undefined)}>
          {ui.lock}
        </button>
      {/if}
      {#if focused}
        <button type="button" onclick={(): void => showComponent()}>{ui.all}</button>
      {:else if selected}
        <button
          type="button"
          onclick={(): void => {
            follow = true;
          }}
        >
          {ui.follow}
        </button>
      {/if}
    {/if}
  </div>
  {#if view === 'history' && data?.dropped}<small>{ui.dropped} · {data.dropped}</small>{/if}
  {#if fallback}<textarea readonly aria-label={ui.copy} value={fallback}></textarea>{/if}
  {#if surface}<small>{ui.highlightHint}</small>{/if}
  {#if view !== 'history'}{@render actions?.()}{/if}
  <div class="list" bind:this={list}>
    {#each rows as row (row.componentId ?? (view === 'sources' ? row.name : row))}
      {@const ids = links(row)}
      {@const id = ids.length === 1 ? ids[0] : undefined}
      <article data-link={id} class:linked={active && ids.includes(active)}>
        <div class="line">
          <strong>
            {row.name}{#if selected && row.componentId === selected}<span class="picked">
                {ui.selected}
              </span>{/if}
          </strong>
          {#if surface && id}<button
              class="find"
              type="button"
              onclick={(): Promise<void> => reveal(id)}
            >
              {ui.locatePage} ↗
            </button>{/if}
        </div>
        {#if missing && ids.includes(missing)}<small role="status">{ui.hidden}</small>{/if}
        {#if view !== 'components' && row.subtitle && row.subtitle !== row.name}<small>
            {row.subtitle}
          </small>{/if}
        {#if view === 'sources' || ids.length > 1}
          {#each [...(row.related ?? []), ...(row.indirect ?? [])] as component}
            <button
              class="reference"
              data-link={component.id}
              type="button"
              onclick={(): void => showComponent(component.id)}
            >
              {row.indirect?.includes(component) ? `${ui.affected} · ` : ''}{component.title}
            </button>
          {/each}
        {/if}
        {#if !row.sections.length}
          <div class="section">
            <b data-tone="unbound">{ui.unbound}</b>
            <p>{ui.unboundHint}</p>
            <small>{[row.subtitle, row.componentId].filter(Boolean).join(' · ')}</small>
          </div>
        {/if}
        {#each row.sections as section}
          {@const summary = [
            [ui.title, data?.pageId, data?.revisionId].filter(Boolean).join(' · '),
            [section.component, section.slot, section.id].filter(Boolean).join(' · '),
            [ui[section.tone], section.finding].join(' · '),
            ...[...section.query, ...section.details].map((item) => item.join(' · ')),
            ...section.notes,
          ].join('\n')}
          <div class="section">
            {#if row.sections.length > 1}<small>{section.slot} · {section.id}</small>{/if}
            <div class="finding">
              <b data-tone={section.tone}>
                {section.tone === 'pass' ? '✓ ' : ''}{section.tone === 'fail' ? '× ' : ''}{ui[
                  section.tone
                ]}
              </b>
              <span>{section.finding}</span>
            </div>
            {#if section.action && section.action !== ui.noChange}
              <p><strong>{ui.next}</strong>　{section.action}</p>
            {/if}
            {#if view !== 'history'}{@render actions?.(section.id)}{/if}
            <InspectionDetails {section} {ui} subtitle={row.subtitle} />
            <div class="actions">
              <button type="button" onclick={(): Promise<void> => copy(summary)}>
                {copied === summary ? ui.copied : section.copyLabel}
              </button>
              {#if locate && section.component && section.slot}
                {@const targetComponent = section.component}
                {@const targetSlot = section.slot}
                {#each [false, true] as studio}
                  <button
                    type="button"
                    onclick={(): void => locate?.(targetComponent, targetSlot, section.id, studio)}
                  >
                    {studio ? ui.edit : ui.open}
                  </button>
                {/each}
              {/if}
            </div>
          </div>
        {/each}
      </article>
    {:else}
      <p role="status">{initialMessage}</p>
    {/each}
  </div>
</aside>

<style>
  .picked {
    margin-left: 8px;
    padding: 2px 5px;
    font-size: 11px;
    font-weight: 500;
    color: #175cb5;
    background: #eaf3ff;
    border-radius: 4px;
  }
  .totals strong {
    color: #52657c;
    font-size: 12px;
  }
  .inspection {
    position: fixed;
    margin: 0;
    height: auto;
    overflow: hidden;
    inset: 12px 12px 12px auto;
    z-index: 1200;
    width: min(464px, calc(100vw - 24px));
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    box-sizing: border-box;
    background: #fff;
    border: 1px solid #dae1ea;
    border-radius: 14px;
    box-shadow: 0 10px 48px #11233c26;
    color: #152438;
    font:
      14px/1.5 system-ui,
      sans-serif;
    text-align: left;
    overflow-wrap: anywhere;
  }
  header,
  nav,
  .tools,
  .count,
  .line,
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
    justify-content: space-between;
  }
  header strong {
    font-size: 18px;
  }
  small,
  p {
    display: block;
    color: #52657c;
    font-size: 12px;
    margin: 3px 0;
  }
  .count {
    display: flex;
    min-height: 24px;
  }
  .reference {
    font-size: 12px;
    padding: 3px 0;
    overflow-wrap: anywhere;
  }
  select {
    max-width: 48%;
    font-size: 12px;
  }
  button,
  input,
  select,
  textarea {
    color: inherit;
    font: inherit;
    background: white;
    border: 1px solid #cbd6e2;
    border-radius: 6px;
    padding: 6px 10px;
    min-width: 0;
  }
  button {
    cursor: pointer;
    border-color: transparent;
    color: #175cb5;
  }
  header button {
    font-size: 22px;
    line-height: 1;
  }
  nav {
    gap: 3px;
    padding: 3px;
    background: #f2f5fa;
    border-radius: 8px;
  }
  nav button {
    flex: 1;
    background: transparent;
    color: #52657c;
    padding-inline: 2px;
  }
  button:hover,
  button[aria-pressed='true'] {
    background: #eaf3ff;
    color: #134fab;
  }
  nav button[aria-pressed='true'] {
    background: white;
    box-shadow: 0 1px 4px #10284f20;
    font-weight: 600;
  }
  .tools input[type='search'] {
    flex: 1;
  }
  .count {
    flex-wrap: wrap;
  }
  .list {
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }
  article {
    padding: 10px;
    margin-bottom: 10px;
    border: 1px solid #dce4ee;
    border-radius: 10px;
  }
  .linked {
    border-color: #2973cb;
    box-shadow: inset 0 0 0 1px #2973cb;
  }
  .inspection.compact {
    inset: auto 12px 12px auto;
    width: auto;
    padding: 6px;
  }
  .compact > :not(button) {
    display: none;
  }
  .frame {
    position: fixed;
    z-index: 1199;
    pointer-events: none;
    box-shadow: inset 0 0 0 3px #2878d9;
    border-radius: 8px;
    background: #2878d90a;
  }
  .find {
    flex-shrink: 0;
    font-size: 12px;
    padding: 3px 6px;
  }
  .totals,
  .finding {
    display: flex;
    align-items: baseline;
    gap: 7px;
  }
  .totals {
    flex-wrap: wrap;
  }
  .totals [aria-pressed='true'] {
    outline: 1px solid currentColor;
  }
  .finding {
    font-weight: 550;
  }
  .section p {
    margin: 7px 0;
    font-size: 13px;
    line-height: 1.65;
  }
  [data-tone] {
    display: inline-block;
    font-size: 12px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 5px;
    flex-shrink: 0;
    color: #475569;
    background: #e6eaf0;
  }
  [data-tone='pass'] {
    color: #087443;
    background: #e0f5e8;
  }
  [data-tone='fail'] {
    color: #b42318;
    background: #ffe8e5;
  }
  [data-tone='attention'] {
    color: #884702;
    background: #ffefcb;
  }
  .actions button {
    border-color: #d4dfed;
  }
  @media (max-width: 480px) {
    .inspection {
      padding: 10px;
    }
    .tools select {
      max-width: 40%;
    }
  }
  .section {
    background: #f7f9fc;
    padding: 10px 12px;
    margin-top: 9px;
    border-radius: 8px;
  }
  .actions {
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
  }
  .actions button,
  .count button {
    font-size: 12px;
    padding: 3px 6px;
  }
</style>
