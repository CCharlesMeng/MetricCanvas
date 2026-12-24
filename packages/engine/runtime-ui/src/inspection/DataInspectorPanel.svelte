<svelte:options css="injected" />
<script lang="ts">
  import { onMount } from 'svelte';
  import { isEnglishUiLocale } from '@metriccanvas/ui';
  import type { DataInspection, DataInspector } from '../../../runtime/src';
  import { inspectionMessages } from '../../../runtime/src/internal';
  import { entries, priority, type Entry, type View } from './entries';

  const { reader, selected, locale, onclose, locate } : {
    reader: DataInspector;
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
  let follow = $state(true);
  let copied = $state('');
  let fallback = $state('');
  let search: HTMLInputElement;
  let panel: HTMLElement;
  const tabs: View[] = ['components', 'sources', 'history'];
  const focused = $derived(view === 'components' ? pinned ?? (follow ? selected : null) : null);
  function visible(row: Entry): boolean {
    if (view === 'history' && purpose !== 'allUses' && row.purpose !== purpose) return false;
    if (status === 'failed') return row.sections.some((section): boolean => section.issue);
    if (status === 'zeros') return row.sections.some((section): boolean => Boolean(section.zero));
    if (status === 'idle') return row.sections.some((section): boolean => Boolean(section.idle));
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
    if (!data) return ui.unavailable;
    if (view === 'history' && !data.history.length) return ui.noHistory;
    if (view === 'components' && !data.components.length) return ui.noBindings;
    return ui.empty;
  });
  const rows = $derived.by((): Entry[] => {
    if (!data) return [];
    const all = entries(data, view, ui);
    const term = query.trim().toLowerCase();
    const filtered = all.filter((row): boolean =>
      (!focused || row.componentId === focused) &&
      visible(row) &&
      (!term || JSON.stringify(row).toLowerCase().includes(term)));
    return view === 'history' ? filtered : filtered.sort((a, b): number => priority(a) - priority(b));
  });

  $effect(() => {
    const refresh = (): void => { data = reader.read(); copied = ''; fallback = ''; };
    refresh();
    return reader.subscribe(refresh);
  });
  onMount(() => {
    const previous = document.activeElement;
    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onclose();
    };
    panel.addEventListener('keydown', handleEscape);
    search.focus({ preventScroll: true });
    return (): void => {
      panel.removeEventListener('keydown', handleEscape);
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  });

  async function copy(id: string, text: string): Promise<void> {
    const current = data;
    try {
      await navigator.clipboard.writeText(text);
      if (current === data) copied = id;
    } catch {
      if (current === data) fallback = text;
    }
  }
</script>
<aside bind:this={panel} aria-label={ui.title} class="inspection">
  <header>
    <div><strong>{ui.title}</strong><small>{locate ? ui.editing : ui.reading} · {data?.pageId ?? ''} {data?.revisionId ?? ''}</small></div>
    <button type="button" aria-label={ui.close} onclick={onclose}>×</button>
  </header>
  <nav aria-label={ui.title}>
    {#each tabs as tab}
      <button type="button" aria-pressed={tab === view} onclick={(): void => { view = tab; }}>{ui[tab]}</button>
    {/each}
  </nav>
  <div class="tools">
    <input type="search" bind:this={search} bind:value={query} placeholder={ui.search} aria-label={ui.search}/>
    <select aria-label={ui.filter} bind:value={status}>
      <option value="everything">{ui.everything}</option>
      <option value="failed">{ui.failed}</option>
      <option value="zeros">{ui.zeros}</option>
      <option value="idle">{ui.idle}</option>
    </select>
  </div>
  <div class="count">
    {ui[view]} · {rows.length}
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
        <button type="button" onclick={(): void => showComponent(selected ?? undefined)}>{ui.lock}</button>
      {/if}
      {#if focused}
        <button type="button" onclick={(): void => showComponent()}>{ui.all}</button>
      {:else if selected}
        <button type="button" onclick={(): void => { follow = true; }}>{ui.follow}</button>
      {/if}
    {/if}
  </div>
  {#if view === 'history' && data?.dropped}<small>{ui.dropped} · {data.dropped}</small>{/if}
  {#if fallback}<textarea readonly aria-label={ui.copy} value={fallback}></textarea>{/if}
  <div class="list">
    {#each rows as row}
      <article>
        <strong>{row.name}</strong>
        {#if row.sections.some((part) => part.issue) && row.sections.some((part) => !part.issue)}
          <b class="issue">{ui.partial}</b>
        {/if}
        {#if row.subtitle !== row.name}<small>{row.subtitle}</small>{/if}
        {#each row.related ?? [] as component}
          <button class="reference" type="button" onclick={(): void => showComponent(component.id)}>{component.title} · {component.id}</button>
        {/each}
        {#each row.indirect ?? [] as component}
          <button class="reference" type="button" onclick={(): void => showComponent(component.id)}>{ui.affected} · {component.title} · {component.id}</button>
        {/each}
        {#each row.sections as section}
          {@const summary = [data?.pageId, data?.revisionId, section.id, section.status, ...section.notes].filter(Boolean).join(' · ')}
          <div class="section">
            <div class="line"><span>{section.label}</span><b class:issue={section.issue}>{#if section.issue}<span aria-hidden="true">⚠ </span>{/if}{section.status}</b></div>
            <p>{section.notes.slice(0, 3).join(' · ')}</p>
            {#if section.notes.length > 3}
              <details>
                <summary>{ui.more}</summary>
                {#each section.notes.slice(3) as note}<p>{note}</p>{/each}
              </details>
            {/if}
            <div class="actions">
              <button type="button" onclick={(): Promise<void> => copy(summary, summary)}>{copied === summary ? ui.copied : ui.copy}</button>
              {#if locate && section.component && section.slot}
                {#each [false, true] as studio}
                  <button type="button" onclick={(): void => locate?.(section.component!, section.slot!, section.id, studio)}>{studio ? ui.edit : ui.open}</button>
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
  .inspection { position:fixed; inset:12px 12px 12px auto; z-index:1200; width:min(420px, calc(100vw - 24px)); display:flex; flex-direction:column; gap:12px; padding:18px; box-sizing:border-box; background:#fff; border:1px solid #dae1ea; border-radius:14px; box-shadow:0 10px 48px #11233c26; color:#152438; font:14px/1.5 system-ui,sans-serif; text-align:left; overflow-wrap:anywhere }
  header, nav, .tools, .count, .line, .actions { display:flex; align-items:center; gap:10px; justify-content:space-between }
  header strong { font-size:18px }
  small, p, .count { display:block; color:#52657c; font-size:12px; margin:3px 0 }
  .count { display:flex; min-height:24px }
  summary { color:#175cb5; font-size:12px; cursor:pointer; margin:6px 0 }
  .reference { font-size:12px; padding:3px 0; overflow-wrap:anywhere }
  select { max-width:48%; font-size:12px }
  button, input, select, textarea { color:inherit; font:inherit; background:white; border:1px solid #cbd6e2; border-radius:6px; padding:6px 10px; min-width:0 }
  button { cursor:pointer; border-color:transparent; color:#175cb5 }
  header button { font-size:22px; line-height:1 }
  nav { gap:3px; padding:3px; background:#f2f5fa; border-radius:8px }
  nav button { flex:1; background:transparent; color:#52657c; padding-inline:2px }
  button:hover, button[aria-pressed=true] { background:#eaf3ff; color:#134fab }
  nav button[aria-pressed=true] { background:white; box-shadow:0 1px 4px #10284f20; font-weight:600 }
  .tools input[type=search] { flex:1 }
  .count { flex-wrap:wrap }
  .list { min-height:0; overflow:auto; overscroll-behavior:contain }
  article { padding:14px 0; border-top:1px solid #e2e9f0 }
  .section { background:#f7f9fc; padding:10px 12px; margin-top:9px; border-radius:8px }
  b { flex-shrink:0; color:#38597b; font-size:12px }
  b.issue { color:#ab3e12 }
  .issue span { margin-right:4px }
  .actions { justify-content:flex-start; flex-wrap:wrap; gap:6px; margin-top:8px }
  .actions button, .count button { font-size:12px; padding:3px 6px }
</style>
