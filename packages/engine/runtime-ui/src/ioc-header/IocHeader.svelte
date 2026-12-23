<svelte:options css="injected" />
<script lang="ts">
  import { debugWarn } from '@metriccanvas/data-execution/runtime';
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import type { ResolvedIocHeader } from './model';
  import type { ResolvedHeaderFilterRow } from './filter-groups';
  import type { TextBlockLink } from '../../../widgets/src';
  import { useUiMessages } from '../../../widgets/src/internal';
  import { headerBackAction, type BrowserReturn } from './back';
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const {
    model,
    titleLink,
    filterIds,
    overflowIds = [],
    filterRows,
    controls,
    returnContext,
    onback,
    readOnly = false,
    note,
    staticView = false,
  }: {
    titleLink?: TextBlockLink;
    model: ResolvedIocHeader;
    filterIds: string[];
    overflowIds?: string[];
    controls: Snippet<[string, boolean]>;
    filterRows?: ResolvedHeaderFilterRow[];
    returnContext?: { entryId: string; label?: string; back?: () => void };
    onback?: () => void;
    readOnly?: boolean;
    note?: string;
    staticView?: boolean;
  } = $props();
  let browser = $state<BrowserReturn>();
  onMount((): void => {
    browser = window;
  });
  const backAction = $derived(headerBackAction(model, onback, browser));
  $effect((): void => {
    if (note && !staticView) {
      debugWarn('[MetricCanvas][IOC_HEADER_NOTICE]', note);
    }
  });
  const withRows = $derived(filterRows !== undefined);
  const flow = $derived(model.layout === 'inline' && model.collapse !== 'firstRow' && !withRows);
  const uid = $props.id();
  const displayedIds = $derived(staticView ? [...filterIds, ...overflowIds] : filterIds);
  const showBack = $derived(!staticView && !!backAction);
  const showTitleTip = $derived(
    !!model.description && !staticView && model.description.presentation === 'tooltip',
  );
  const hasIdentity = $derived(
    !!(
      model.title ||
      model.code ||
      model.tags.length ||
      model.description ||
      model.facts.length ||
      showBack
    ),
  );
  let expanded = $state(false);
  let overflowing = $state(false);
  let firstHeight = $state(0);
  let hiddenIds = $state<string[]>([]);
  let filters = $state<HTMLDivElement>();
  $effect((): (() => void) | undefined => {
    displayedIds;
    if (!filters) {
      return undefined;
    }
    const element = filters;
    let active = true;
    const measure = (): void => {
      if (!active) {
        return;
      }
      const nodes = Array.from(element.children) as HTMLElement[];
      const first = nodes[0]?.getBoundingClientRect().top ?? 0;
      const hidden = nodes.filter((node): boolean => node.getBoundingClientRect().top > first + 2);
      hiddenIds = hidden
        .map((node): string | undefined => node.dataset.iocFilter)
        .filter((id): id is string => id !== undefined);
      overflowing = hidden.length > 0;
      firstHeight = Math.max(
        0,
        ...nodes
          .filter((node): boolean => !hidden.includes(node))
          .map((node): number => node.getBoundingClientRect().bottom - first),
      );
    };
    let frame = 0;
    const observer = new ResizeObserver((): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(element);
    for (const node of element.children) {
      observer.observe(node);
    }
    void element.ownerDocument.fonts?.ready.then(measure);
    measure();
    return (): void => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });
  const collapsed = $derived(
    !staticView && model.collapse === 'firstRow' && overflowing && !expanded,
  );
  function activateTitleLink(event: KeyboardEvent): void {
    if (!titleLink?.href && event.key === 'Enter') {
      event.preventDefault();
      (event.currentTarget as HTMLAnchorElement).click();
    }
  }
  function toggle(): void {
    if (expanded && filters) {
      for (const details of filters.querySelectorAll('details[open]')) {
        details.removeAttribute('open');
      }
      const active = (filters.getRootNode() as Document | ShadowRoot).activeElement;
      if (active && filters.contains(active)) {
        (active as HTMLElement).blur();
      }
    }
    expanded = !expanded;
  }
</script>
{#if model.title || model.code || model.tags.length || model.description || model.facts.length || displayedIds.length || overflowIds.length || filterRows?.length || showBack}
<header
  data-ioc-header
  data-dashboard-toolbar={model.layout === 'inline' ? true : undefined}
  data-density={model.density}
  class:flow={flow}
  class:with-rows={withRows}
  class:inline={model.layout === 'inline'}
  class:identityless={!hasIdentity}
  class:static-view={staticView}
  class:compact={model.density === 'compact'}
>
  <div class="header-main">
    {#if hasIdentity}
      <div class="identity">
        <div class="heading">
          {#if showBack}<button
            data-dashboard-back
            class="back"
            type="button"
            aria-label={model.legacyBack ? ui.back : (returnContext?.label ?? ui.backToPrevious)}
            onclick={backAction}
          >{flow ? '<' : '←'}</button>{/if}
          {#if model.title}<h1 data-ioc-title class:has-tip={showTitleTip}>{#if titleLink && !staticView && !titleLink.disabled}<a
            href={titleLink.href}
            role={titleLink.href ? undefined : 'link'}
            aria-disabled={titleLink.href ? undefined : true}
            tabindex={titleLink.href ? undefined : 0}
            onkeydown={activateTitleLink}
            onclick={titleLink.onclick}
          >{model.title}</a>{:else}<span aria-disabled={titleLink?.disabled || undefined}>{model.title}</span>{/if}</h1>{/if}
          {#if showTitleTip && model.description}<details class="description title-tip" data-ioc-title-tip data-mc-view-control><summary aria-label={ui.viewPageDescription}>{ui.info}</summary><p>{model.description.text}</p></details>{/if}
          {#each model.tags as tag (tag.id)}<span data-ioc-tag={tag.id} data-tone={tag.tone} class="tag">{tag.text}</span>{/each}
        </div>
        {#if model.code}<div class="code" data-ioc-code><span>{model.code.label}{ui.colon}</span><span>{model.code.value}</span></div>{/if}
        {#if model.description && !showTitleTip}
          <p class="description">{model.description.text}</p>
        {/if}
        {#if model.facts.length}<dl>{#each model.facts as fact (fact.id)}<div data-ioc-fact={fact.id}><dt>{fact.label}{ui.colon}</dt><dd>{fact.value}</dd></div>{/each}</dl>{/if}
      </div>
    {/if}
    {#if displayedIds.length || overflowIds.length}
      <div class="filter-region">
        <div
          data-dashboard-primary-filters
          id={uid}
          bind:this={filters}
          class="filters"
          class:collapsed
          style:max-height={collapsed ? `${firstHeight}px` : undefined}
        >
          {#each displayedIds as id (id)}
            {@const hidden=collapsed && hiddenIds.includes(id)}
            <div
              data-ioc-filter={id}
              class="filter"
              class:concealed={hidden}
              inert={hidden}
              aria-hidden={hidden || undefined}
            >
              {@render controls(id, readOnly || staticView)}
            </div>
          {/each}
        </div>
        {#if !staticView && overflowIds.length}
          <details data-dashboard-filter-overflow data-mc-view-control class="filter-overflow">
            <summary><span>{ui.moreFilters}</span><span data-dashboard-filter-count class="filter-count">{overflowIds.length}</span><span class="overflow-arrow" aria-hidden="true">▾</span></summary>
            <div data-dashboard-overflow-panel class="overflow-panel">
              {#each overflowIds as id (id)}<div data-ioc-filter={id} class="filter">{@render controls(id, readOnly)}</div>{/each}
            </div>
          </details>
        {/if}
        {#if !staticView && model.collapse === 'firstRow' && overflowing}<button
          class="toggle"
          type="button"
          data-mc-view-control
          aria-expanded={expanded}
          aria-controls={uid}
          onclick={toggle}
        >{expanded ? ui.collapseFilters : ui.expandFilters}</button>{/if}
      </div>
    {/if}
  </div>
  {#each filterRows ?? [] as row (row.key)}
    <div class="filter-row" data-ioc-filter-row role="group" aria-label={row.title}>
      {#if row.title}<div class="filter-row-title">{row.title}</div>{/if}
      <div class="filters row-controls">
        {#each row.filterIds as id (id)}
          <div data-ioc-filter={id} class="filter">{@render controls(id, readOnly || staticView)}</div>
        {/each}
      </div>
    </div>
  {/each}
</header>
{/if}
<style>
  header{margin-bottom:16px;background:#fff;color:#191919;padding:22px 32px;min-height:77px;min-width:0;max-width:100%;box-sizing:border-box;font-size:14px;--mc-filter-control-height:33px;}
  header { box-shadow: rgba(0, 0, 0, 0.2) 0px 3px 5px 0px; }
  .identity{margin-bottom:16px;min-width:0;}.heading{display:flex;gap:0;align-items:center;flex-wrap:wrap;min-width:0;}
  h1{font-size:24px;line-height:33px;font-weight:700;margin:0 40px 0 0;overflow-wrap:anywhere;max-width:100%;}
  h1.has-tip{margin-right:8px;}
  h1 a{color:inherit;font:inherit;text-decoration:none;}h1 a:hover{text-decoration:underline;}h1 a:focus-visible{outline:2px solid #1476ff;outline-offset:2px;}
  .back{border:0;background:transparent;font-size:20px;font-weight:400;width:20px;min-height:32px;margin:0 4px 0 0;padding:0;cursor:pointer;flex:none;}
  .tag{margin-right:12px;padding:3px 8px;background:#f4f4f5;color:#52525b;border-radius:4px;overflow-wrap:anywhere;max-width:100%;}
  [data-tone=info]{background:#e8f1ff;color:#1476ff;}[data-tone=success]{background:#eef8e8;color:#397b16;}[data-tone=warning]{background:#fff5df;color:#905800;}[data-tone=danger]{background:#fff0f0;color:#b91c1c;}
  .code,.description,dl{margin:8px 0 0;color:#71717a;overflow-wrap:anywhere;}.code{display:flex;flex-wrap:wrap;gap:4px;}
  .title-tip{position:relative;flex:none;margin:0 16px 0 0;display:inline-flex;align-items:center;}
  .title-tip summary{cursor:pointer;color:#71717a;font-size:13px;line-height:20px;list-style:none;padding:2px 6px;border-radius:4px;}
  .title-tip summary::-webkit-details-marker{display:none;}
  .title-tip summary:hover,.title-tip summary:focus-visible{color:#1476ff;background:#eef3ff;outline:none;}
  .title-tip p{position:absolute;top:calc(100% + 6px);left:0;z-index:70;min-width:220px;max-width:min(420px,calc(100cqi - 48px));margin:0;padding:8px 12px;background:#fff;color:#52525b;border:1px solid var(--mc-color-border,#e4e4e7);border-radius:6px;box-shadow:0 8px 24px rgb(15 23 42 / .14);font-size:13px;line-height:20px;}
  dl{display:flex;flex-wrap:wrap;gap:8px 24px;}dl>div{display:flex;flex-wrap:wrap;}dt,dd{margin:0;}
  .filter-region{display:flex;align-items:flex-start;gap:16px;min-width:0;}.filters{position:relative;display:flex;flex-wrap:wrap;align-items:flex-start;gap:5px 16px;min-width:0;flex:1;}
  .filter{min-width:0;max-width:100%;}.concealed{visibility:hidden;}.collapsed{overflow:visible;}
  .toggle{border:0;background:transparent;color:#1476ff;font:inherit;cursor:pointer;min-height:32px;flex:none;padding:0;}
  button:focus-visible{outline:2px solid #1476ff;outline-offset:2px;}
  .filter {
    --mc-filter-bar-padding: 0;
    --mc-filter-bar-margin: 0;
    --mc-filter-bar-border: 0;
    --mc-filter-bar-background: transparent;
    --mc-filter-bar-gap: 0;
    --mc-filter-label-display: inline;
    --mc-filter-select-width: 160px;
    --mc-selection-popup-width: max-content;
    --mc-selection-popup-content-min-width: 0px;
    --mc-selection-popup-search-width: 0px;
    --mc-selection-option-overflow: hidden;
    --mc-period-picker-width: var(--mc-filter-select-width);
    --mc-period-filter-gap: 16px;
  }

  header.inline{display:flex;flex-wrap:wrap;align-items:center;gap:12px 0;background:var(--mc-color-surface,#fff);}
  .inline .identity,.inline .heading{display:contents;}
  .inline h1{margin-right:16px;white-space:normal;color:var(--mc-page-title-color,#191919);max-width:100%;}
  .inline h1.has-tip{margin-right:8px;}
  .inline .code,.inline .description:not(.title-tip),.inline dl{flex-basis:100%;}
  .inline .filter-region{flex:1 1 240px;flex-wrap:wrap;align-items:center;}.inline .filters{gap:16px;align-items:center;}
  .inline:not(.flow) .filter-region{flex-basis:max-content;}
  .inline .filter{--mc-filter-label-display:none;}
  .header-main{display:contents;}
  header.with-rows{display:grid;grid-template-columns:fit-content(100%);row-gap:12px;}
  .with-rows .header-main{display:block;min-width:0;}
  .inline.with-rows .header-main{display:flex;flex-wrap:wrap;align-items:center;gap:12px 0;}
  .inline.with-rows .filter-region{flex-basis:240px;}
  .filter-row{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:8px 16px;min-width:0;}
  .filter-row-title {
    max-width: 100%;
    color: #595959;
    font-family: Helvetica, Arial, PingFangSC-Regular, 'Hiragino Sans GB', 'Microsoft YaHei', 微软雅黑, 'Microsoft JhengHei';
    font-size: 14px;
    font-weight: 400;
    line-height: 22px;
    overflow-wrap: anywhere;
  }
  .filter-row .row-controls{flex:0 1 auto;justify-content:flex-end;align-items:center;}
  .filter-overflow{position:relative;z-index:70;flex:none;margin-left:auto;}
  .filter-overflow summary{display:inline-flex;box-sizing:border-box;height:var(--mc-filter-control-height,34px);align-items:center;gap:6px;padding:0 12px;color:#191919;background:#fff;border:1px solid var(--mc-filter-control-border-color,#c2c2c2);border-radius:var(--mc-filter-control-radius,6px);cursor:pointer;font-size:var(--mc-filter-font-size,14px);list-style:none;white-space:nowrap;}
  .filter-overflow summary::-webkit-details-marker{display:none;}
  .filter-overflow summary:focus-visible{outline:2px solid var(--mc-color-primary,#08359e);outline-offset:2px;}
  .filter-count{display:inline-flex;min-width:18px;height:18px;align-items:center;justify-content:center;padding:0 4px;color:var(--mc-color-primary,#08359e);background:#eef3ff;border-radius:9px;font-size:12px;line-height:18px;}
  .overflow-arrow{color:#8c8c8c;}.filter-overflow[open] .overflow-arrow{transform:rotate(180deg);}
  .overflow-panel{position:absolute;top:calc(100% + 10px);right:0;box-sizing:border-box;width:min(760px,calc(100cqi - 48px));max-width:calc(100cqi - 48px);display:flex;flex-wrap:wrap;gap:16px;padding:16px;background:#fff;border:1px solid var(--mc-color-border,#e4e4e7);border-radius:8px;box-shadow:0 12px 32px rgb(15 23 42 / .16);}
  .overflow-panel .filter{--mc-filter-bar-flex:0 1 auto;--mc-filter-bar-wrap:wrap;}
  .flow .filter-region,.flow .filters{display:contents;}
  .flow .filter{margin-right:16px;}
  .filter :global([data-period-filter] .segments){height:33px;box-sizing:border-box;}
  .filter :global([data-period-filter] .segments button){height:31px;}
</style>
