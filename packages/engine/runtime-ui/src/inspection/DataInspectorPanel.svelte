<svelte:options css="injected" />
<script lang="ts">
  import { onMount } from 'svelte';
  import { isEnglishUiLocale } from '@metriccanvas/ui';
  import type { DataInspection, DataInspector } from '../../../runtime/src';
  import { inspectionMessages } from '../../../runtime/src/internal';
  import { entries, type Entry, type View } from './entries';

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
  let only = $state(false);
  let follow = $state(true);
  let copied = $state('');
  let fallback = $state('');
  let search: HTMLInputElement;
  const tabs: View[] = ['components', 'sources', 'history'];
  const focused = $derived(follow && view === 'components' ? selected : null);
  const rows = $derived.by((): Entry[] => {
    if (!data) return [];
    const all = entries(data, view, ui);
    const term = query.trim().toLowerCase();
    const filtered = all.filter((row): boolean =>
      (!focused || row.subtitle === focused) &&
      (!only || row.sections.some((section): boolean => section.issue)) &&
      (!term || JSON.stringify(row).toLowerCase().includes(term)));
    return view === 'history' ? filtered : filtered.sort((a, b): number =>
      Number(b.sections.some((part): boolean => part.issue)) - Number(a.sections.some((part): boolean => part.issue)));
  });

  $effect(() => {
    const refresh = (): void => { data = reader.read(); copied = ''; fallback = ''; };
    refresh();
    return reader.subscribe(refresh);
  });
  onMount(() => {
    const previous = document.activeElement;
    search.focus({ preventScroll: true });
    return (): void => {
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
<svelte:window onkeydown={(event): void => { if (event.key === 'Escape' && !event.defaultPrevented) onclose(); }} />
<aside aria-label={ui.title} class="inspection">
  <header>
    <div><strong>{ui.title}</strong><small>{data?.pageId ?? ''} {data?.revisionId ?? ''}</small></div>
    <button type="button" aria-label={ui.close} onclick={onclose}>×</button>
  </header>
  <nav aria-label={ui.title}>
    {#each tabs as tab}
      <button type="button" aria-pressed={tab === view} onclick={(): void => { view = tab; }}>{ui[tab]}</button>
    {/each}
  </nav>
  <div class="tools">
    <input type="search" bind:this={search} bind:value={query} placeholder={ui.search} aria-label={ui.search}/>
    <label><input type="checkbox" bind:checked={only}/>{ui.only}</label>
  </div>
  <div class="count">
    {ui[view]} · {rows.length}
    {#if view === 'components' && selected}
      <button type="button" onclick={(): void => { follow = !follow; }}>{follow ? ui.all : ui.follow}</button>
    {/if}
  </div>
  {#if fallback}<textarea readonly aria-label={ui.copy} value={fallback}></textarea>{/if}
  <div class="list">
    {#each rows as row}
      <article>
        <strong>{row.name}</strong>
        {#if row.subtitle !== row.name}<small>{row.subtitle}</small>{/if}
        {#each row.sections as section}
          {@const summary = [data?.pageId, data?.revisionId, section.id, section.status, ...section.notes].filter(Boolean).join(' · ')}
          <div class="section">
            <div class="line"><span>{section.label}</span><b class:issue={section.issue}>{section.status}</b></div>
            <p>{section.notes.join(' · ')}</p>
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
      <p role="status">{data ? ui.empty : ui.unavailable}</p>
    {/each}
  </div>
</aside>
<style>
  .inspection { position:fixed; inset:12px 12px 12px auto; z-index:1200; width:min(420px, calc(100vw - 24px)); display:flex; flex-direction:column; gap:12px; padding:18px; box-sizing:border-box; background:#fff; border:1px solid #dae1ea; border-radius:14px; box-shadow:0 10px 48px #11233c26; color:#152438; font:14px/1.5 system-ui,sans-serif; text-align:left; overflow-wrap:anywhere }
  header, nav, .tools, .count, .line, .actions { display:flex; align-items:center; gap:10px; justify-content:space-between }
  header strong { font-size:18px }
  small, p, .count { display:block; color:#52657c; font-size:12px; margin:3px 0 }
  .count { display:flex; min-height:24px }
  button, input, textarea { color:inherit; font:inherit; background:white; border:1px solid #cbd6e2; border-radius:6px; padding:6px 10px; min-width:0 }
  button { cursor:pointer; border-color:transparent; color:#175cb5 }
  header button { font-size:22px; line-height:1 }
  nav { gap:3px; padding:3px; background:#f2f5fa; border-radius:8px }
  nav button { flex:1; background:transparent; color:#52657c; padding-inline:2px }
  button:hover, button[aria-pressed=true] { background:#eaf3ff; color:#134fab }
  nav button[aria-pressed=true] { background:white; box-shadow:0 1px 4px #10284f20; font-weight:600 }
  .tools input[type=search] { flex:1 }
  label { display:flex; align-items:center; gap:4px; font-size:13px }
  .list { min-height:0; overflow:auto; overscroll-behavior:contain }
  article { padding:14px 0; border-top:1px solid #e2e9f0 }
  .section { background:#f7f9fc; padding:10px 12px; margin-top:9px; border-radius:8px }
  b { flex-shrink:0; color:#38597b; font-size:12px }
  b.issue { color:#ab3e12 }
  .actions { justify-content:flex-start; flex-wrap:wrap; gap:6px; margin-top:8px }
  .actions button, .count button { font-size:12px; padding:3px 6px }
</style>
