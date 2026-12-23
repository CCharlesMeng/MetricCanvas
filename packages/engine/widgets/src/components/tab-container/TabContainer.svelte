<svelte:options css="injected" />
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { resolveActiveTab, type TabLabel } from './tabs';

  /**
   * Tab 容器(纯呈现):只负责页签铬和当前内容槽。
   * 子组件由统一运行时分发,本组件不认识表格或数据槽。
   */
  interface Props {
    title?: string;
    variant?: 'compact' | 'analysisStack';
    tabs: ReadonlyArray<TabLabel & { contentCount?: number }>;
    defaultTab?: string;
    initialTab?: string;
    activeTab?: string;
    onselect?: (id: string) => void;
    children: Snippet<[string]>;
  }

  const { title, variant, tabs, defaultTab, initialTab, activeTab, onselect, children }: Props =
    $props();
  let selected = $state<string | undefined>(untrack((): string | undefined => initialTab));
  const activeId = $derived(resolveActiveTab(tabs, activeTab ?? selected, defaultTab));
  const visited = $state<Record<string, boolean>>({});
  $effect((): void => {
    if (activeId && !visited[activeId]) {
      visited[activeId] = true;
    }
  });
</script>

<div
  class:compact={variant === 'compact'}
  class:analysis-stack={variant === 'analysisStack'}
  class="tab-container"
>
  {#if title}<h3>{title}</h3>{/if}
  <div class="tab-list" role="tablist" data-mc-view-control>
    {#each tabs as tab (tab.id)}
      <button
        type="button"
        role="tab"
        data-tab-id={tab.id}
        aria-selected={tab.id === activeId}
        class:active={tab.id === activeId}
        onclick={(): void => { selected = tab.id; onselect?.(tab.id); }}
      >
        {tab.label}
      </button>
    {/each}
  </div>
  {#each tabs as tab (tab.id)}
    {#if tab.id === activeId || visited[tab.id]}
      <div hidden={tab.id !== activeId} data-tab-panel={tab.id}
        class:multiple-content={(tab.contentCount ?? 1) > 1} class="tab-panel" role="tabpanel">
        {@render children(tab.id)}
      </div>
    {/if}
  {/each}
</div>

<style>
  .tab-panel[hidden] { display: none !important; }
  .tab-container {
    box-sizing: border-box;
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 320px;
    flex: 1;
    flex-direction: column;
    background: var(--mc-color-surface, #fff);
    border-radius: 16px;
  }
  .tab-container.compact {
    height: 524px;
    min-height: 524px;
    flex: none;
  }
  .tab-container.analysis-stack {
    box-sizing: border-box;
    width: 100%;
    min-height: 0;
    flex: none;
    padding: 14px 24px;
    background: #fff;
    border-radius: 16px;
  }
  h3 {
    margin: 0;
    padding: 16px 20px 0;
    color: var(--mc-card-title-color, #121e3b);
    font-size: var(--mc-card-title-font-size, 16px);
    font-weight: var(--mc-card-title-font-weight, 600);
    /* 缺省 inherit 而不是 normal:原来这里没有声明,行高走的是继承值。 */
    line-height: var(--mc-card-title-line-height, inherit);
  }
  /* 页签轨与页签铬两档形态取值不同:报表形态是「整条底边着色」的下划线页签,
     看板形态是「短指示条」页签。指示条走背景图而不是伪元素,报表形态下
     背景图为 none、尺寸为 0,不生成任何可见或占位的东西。 */
  .tab-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 10px 20px 0;
    padding: 0;
    border-bottom: 1px solid var(--mc-tab-track-color, #e4e4e7);
  }
  .compact .tab-list {
    box-sizing: border-box;
    width: auto;
    /* Include the 28px buttons, track border and native horizontal scrollbar. */
    min-height: 29px;
    flex: none;
    flex-wrap: nowrap;
    gap: 4px;
    padding: 0;
    margin: 14px 18px 0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .analysis-stack .tab-list {
    flex: none;
    flex-wrap: nowrap;
    gap: 0;
    padding: 0;
    margin: 0 0 16px;
    border-bottom: 0;
    box-shadow: inset 0 -2px #f0f0f0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  button {
    flex-shrink: 0;
    padding: 6px 12px;
    color: #595959;
    background: transparent;
    border: 0;
    border-bottom: 2px solid transparent;
    cursor: pointer;
    font: inherit;
    font-size: var(--mc-tab-font-size, 13px);
  }
  .compact button {
    height: 28px;
    padding: 0 12px;
    line-height: 22px;
  }
  .analysis-stack button {
    padding: 10px 24px;
    margin-bottom: 0;
    font-size: 16px;
    font-weight: 400;
    line-height: 24px;
  }
  button.active {
    color: var(--mc-tab-active-color, #08359e);
    border-bottom-color: var(--mc-tab-active-underline-color, #08359e);
    font-weight: var(--mc-tab-active-font-weight, 600);
    /* 指示条整条走 background 简写:缺省 transparent 与上面那条 background
       逐字等价,报表形态的计算样式一个都不变。 */
    background: var(--mc-tab-indicator, transparent);
  }
  .tab-panel {
    --mc-metric-card-border: var(--mc-white-card-border, 0);
    --mc-metric-card-padding: var(--mc-white-card-padding, 0);
    --mc-metric-card-radius: var(--mc-white-card-radius, 0);
    --mc-metric-panel-border-width: var(--mc-white-metric-panel-border-width, 1px);
    --mc-metric-panel-border-color: var(--mc-white-card-border-color, var(--mc-color-report-content-frame, #d4d5ff));
    --mc-table-padding-top: 0px;
    --mc-table-padding-inline: 0px;
    box-sizing: border-box;
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 0;
    container: mc-component-box / inline-size;
    flex: 1;
    flex-direction: column;
    padding: 16px 20px 16px;
  }
  .compact .tab-panel {
    height: 464px;
    flex: none;
    padding: 16px 18px 0;
  }
  /* Multiple children keep their intrinsic height; the page owns outer scrolling.
     A compact card must also grow so the next section stays below its content. */
  .compact:has(> .tab-panel.multiple-content:not([hidden])) {
    height: auto;
  }
  .tab-panel.multiple-content {
    height: auto;
    overflow: visible;
  }
  /* Runtime table hosts use flex:1 for single-content cards. In a vertical
     multi-content panel each table must reserve its own intrinsic height. */
  .tab-panel.multiple-content > :global(.widget-content:has(> .table-widget)) {
    flex: none;
  }
  .multiple-content :global(.table-widget) {
    flex: none;
  }
  .analysis-stack .tab-panel {
    display: flex;
    flex: none;
    gap: 0;
    padding: 0;
  }
  .analysis-stack :global(.table-widget) {
    width: 100%;
    min-width: 0;
    flex: none;
    padding: 0 0 8px;
    background: transparent;
    border-radius: 0;
  }
  .analysis-stack :global(.table-widget + .table-widget) {
    padding-top: 12px;
    border-top: 1px dashed #dcdbdb;
    margin-top: 20px;
  }
  .analysis-stack :global(.table-heading) {
    margin-bottom: 12px;
  }
  .analysis-stack :global(.table-heading h3) {
    color: #191919;
    font-size: 16px;
    font-weight: 500;
    line-height: 24px;
  }
  .analysis-stack :global(.scroll) {
    max-height: 610px;
    flex: none;
    overflow: auto;
  }
  .analysis-stack :global(.table-widget:nth-child(3) .scroll) {
    max-height: 710px;
  }
  .analysis-stack :global(.table-widget > .scroll > table) {
    min-width: 1200px;
    table-layout: fixed;
  }
  .analysis-stack :global(.pager) {
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 0;
    margin-top: 0;
  }
</style>
