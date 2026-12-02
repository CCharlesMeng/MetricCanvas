<svelte:options css="injected" />
<script lang="ts">
  import { isEnglishLocale, tableSearchOption, type TableProps } from '@metriccanvas/page/internal';
  import { Button, Select, createSearchInput } from '@metriccanvas/ui';
  import { getContext } from 'svelte';
  import { TABLE_EXPORT_ALLOWED } from '../../shared/contexts/widget-contexts';
  import { useRuntimeLocale, useUiMessages } from '../../shared/contexts/locale-context';
  import TableControlIcon from './layout/TableControlIcon.svelte';
  const hostAllowsExport = getContext<(() => boolean) | undefined>(TABLE_EXPORT_ALLOWED);
  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const en = $derived(isEnglishLocale(readLocale()));
  const ui = $derived(readUi());
  let { toolbar, draft = '', option, busy = false, canExport = true, searchEnabled = true, error, ondraft, onsearch, onoption, onexport, oncancel }: {
    toolbar: TableProps['toolbar']; draft?: string; busy?: boolean; canExport?: boolean; searchEnabled?: boolean; error?: string;
    ondraft?: (query: string) => void; onsearch?: (query: string) => void;
    option?: string; onoption?: (value: string) => void;
    onexport?: () => void; oncancel?: () => void;
  } = $props();
  const selected = $derived(tableSearchOption(toolbar?.search, option));
  const searchOptions = $derived(toolbar?.search && 'options' in toolbar.search ? toolbar.search.options : []);
  const showOptionSelector = $derived(searchOptions.length > 1);
  const placeholder = $derived(selected?.placeholder ?? (toolbar?.search && 'fields' in toolbar.search ? toolbar.search.placeholder : undefined) ?? (en ? 'Search table' : '搜索表格'));
  let lastInputDraft = $state<string | undefined>(undefined);
  const search = createSearchInput(
    query => onsearch?.(query),
    query => { lastInputDraft = query; ondraft?.(query); },
  );
  let previousOption = $state<string | undefined>(undefined);
  $effect(() => {
    const nextOption = selected?.value;
    const nextDraft = draft;
    if ((previousOption !== undefined && nextOption !== previousOption) || (lastInputDraft !== undefined && nextDraft !== lastInputDraft)) {
      search.cancel();
      lastInputDraft = undefined;
    }
    previousOption = nextOption;
  });
</script>

<div class="tools" data-table-toolbar>
  {#if toolbar?.search}
    <div class="search-group" class:with-options={showOptionSelector}>
    {#if showOptionSelector}
      <div class="search-option"><Select disabled={!searchEnabled} label={en ? 'Table search field' : '表格搜索字段'} value={selected?.value}
        options={searchOptions.map(item => ({ value: item.value, label: item.label }))}
        onchange={value => { search.cancel(); onoption?.(value); }} /></div>
    {/if}
    <div class="search">
      <input disabled={!searchEnabled} type="search" aria-label={en ? 'Search table' : '表格搜索'} {placeholder}
        value={draft} use:search.attach={searchEnabled} />
      {#if draft}<button disabled={!searchEnabled} class="clear" type="button" aria-label={en ? 'Clear table search' : '清空表格搜索'} title={ui.clearSelection} onclick={() => search.set('')}><TableControlIcon name="clear" /></button>{/if}
      <span class="search-icon" aria-hidden="true"><TableControlIcon name="search" /></span>
    </div>
    </div>
  {/if}
  {#if toolbar?.export && hostAllowsExport?.() !== false}
    <Button disabled={!canExport || !onexport} loading={busy} onclick={onexport}>{busy ? (en ? ui.exporting : '正在导出…') : (en ? 'Export' : '导出')}</Button>
    {#if busy && oncancel}<Button onclick={oncancel}>{en ? 'Cancel Export' : '取消导出'}</Button>{/if}
  {/if}
</div>
{#if error}<div class="error" role="alert">{error}</div>{/if}

<style>
  .tools { display:flex; align-items:center; flex-wrap:wrap; justify-content:flex-end; gap:8px; margin-left:auto; min-width:0; max-width:100%; font-family:Helvetica,Arial,PingFangSC-Regular,'Hiragino Sans GB','Microsoft YaHei',微软雅黑,'Microsoft JhengHei'; }
  .search-group { display:flex; flex-wrap:wrap; align-items:center; gap:8px; max-width:100%; min-width:0; }
  .search-group.with-options { width:376px; }
  .search-option { width:128px; min-width:0; flex:none; }
  .with-options .search { flex:1 1 180px; min-width:0; }
  .search { box-sizing:border-box; display:flex; align-items:center; width:240px; max-width:100%; height:32px; border:1px solid #c2c2c2; border-radius:6px; background:#fff; transition:border-color .4s; }
  .search:hover, .search:focus-within { border-color:#191919; }
  input { flex:1; box-sizing:border-box; height:100%; width:0; min-width:0; padding:0 0 0 12px; border:0; outline:none; background:transparent; color:#191919; font:inherit; font-size:14px; line-height:1; }
  input::placeholder { color:#808080; opacity:1; }
  input::-webkit-search-cancel-button { display:none; }
  .search button { position:relative; display:flex; align-items:center; justify-content:center; flex:none; box-sizing:border-box; height:30px; width:28px; padding:0; border:0; background:transparent; color:#808080; cursor:pointer; }
  .search button:hover { color:#191919; }
  .search button:focus-visible { outline:1px solid #191919; outline-offset:-2px; border-radius:4px; }
  .search-icon { display:flex; align-items:center; flex:none; width:28px; color:#808080; }
  .search .clear { margin-right:-3px; }
  .clear::after { content:''; position:absolute; right:7px; top:50%; transform:translateY(-50%); height:16px; width:1px; background:#dbdbdb; }
  .clear :global(svg) { position:absolute; right:12px; }
  .error { width:100%; font-size:13px; color:var(--mc-color-danger,#b91c1c); overflow-wrap:anywhere; }
</style>
