<svelte:options css="injected" />
<script lang="ts">
  import type { Snippet } from 'svelte';
  const {
    title,
    subtitle,
    showTools = false,
    tools,
    trailingAction,
  }: {
    title?: string;
    subtitle?: string;
    showTools?: boolean;
    tools?: Snippet;
    trailingAction?: Snippet;
  } = $props();
</script>
{#if title || subtitle || showTools || trailingAction}
  <div class="table-heading">
    {#if title || subtitle}
      <div class="heading-copy">
        {#if title}<h3 class="mc-data-heading">{title}</h3>{/if}
        {#if subtitle}<div class="subtitle">{subtitle}</div>{/if}
      </div>
    {/if}
    {#if trailingAction}
      <div class="heading-actions">
        {#if showTools && tools}{@render tools()}{/if}
        {@render trailingAction()}
      </div>
    {:else if showTools && tools}
      {@render tools()}
    {/if}
  </div>
{/if}
<style>
  .table-heading {
    display: flex;
    flex-wrap: wrap;
    min-height: var(--mc-table-heading-min-height, 30px);
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: var(--mc-card-title-margin-bottom, 12px);
  }
  .heading-copy {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 4px 16px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .heading-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-inline-start: auto;
  }
  h3 {
    margin: 0;
    color: var(--mc-card-title-color, #121e3b);
    font-family: inherit;
    font-style: normal;
    font-size: var(--mc-card-title-font-size, 20px);
    font-weight: var(--mc-card-title-font-weight, 600);
    line-height: var(--mc-card-title-line-height, 30px);
    letter-spacing: 0;
    text-align: left;
  }
  .subtitle {
    color: #595959;
    font-family: inherit;
    font-size: 12px;
    font-weight: 400;
    line-height: 22px;
  }
</style>
