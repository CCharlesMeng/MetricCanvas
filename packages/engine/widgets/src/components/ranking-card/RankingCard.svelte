<svelte:options css="injected" />
<script lang="ts">
  import { getContext } from 'svelte';
  import Skeleton from '../../shared/Skeleton.svelte';
  import {
    formatRowChangeValue,
    formatRowFieldValue,
  } from '../../shared/formatting/field-presentation';
  import { STATIC_EXPORT_CONTEXT } from '../../shared/contexts/widget-contexts';
  const staticExport = Boolean(getContext(STATIC_EXPORT_CONTEXT));
  import { ownEntry, formatUiMessage, type RankingCardProps, type Row } from '@metriccanvas/page/internal';
  import type { MainDataSlots } from '../../shared/component-data';
  import { fieldLabel, resolveField, slotRows } from '../../shared/component-data';
  import { useUiMessages } from '../../shared/contexts/locale-context';
  import { valuePolarity } from '../../shared/formatting/value-format';
  const readUi = useUiMessages();
  const ui = $derived(readUi());

  interface Props {
    /** 已由统一运行时确定顺序的 main 数据槽；组件不排序、不取数。 */
    data: MainDataSlots;
    props: RankingCardProps;
    onrowclick?: (row: Row) => void;
  }

  const { data, props, onrowclick }: Props = $props();
  const loading = $derived(!staticExport && data.main.sourceStatus === 'loading');
  const rows = $derived(slotRows(data.main));

  const name = $derived(resolveField(props.nameField, data));
  const value = $derived(resolveField(props.valueField, data));
  const change = $derived(props.changeField ? resolveField(props.changeField, data) : undefined);
</script>

{#if props.title}<h3>{props.title}</h3>{/if}
<ol class:static-export={staticExport}
  class="ranking-card">
  {#if loading}
    {#each Array.from({ length: 3 }) as _row}
      <li class="ranking-item" aria-hidden="true">
        <span class="rank">
          <Skeleton width="18px" />
        </span><span class="name">
          <Skeleton />
        </span><span class="ranking-value">
          <Skeleton width="48px" />
        </span>
      </li>
    {/each}
  {:else}
  {#each rows as row, index (index)}
    {@const changePolarity = valuePolarity(change ? ownEntry(row, change.field) : undefined)}
    <li class="ranking-item">
      <span
        aria-label={formatUiMessage(ui.rankAria, index + 1)}
        class:top-three={index < 3}
        class="rank"
      >
        {index + 1}
      </span>
      {#if onrowclick}
        <button class="name" type="button" onclick={(): void => onrowclick?.(row)}>
          {formatRowFieldValue(row, name, { displayDictionaries: data.main.displayDictionaries })}
        </button>
      {:else}
        <span class="name">{formatRowFieldValue(row, name, { displayDictionaries: data.main.displayDictionaries })}</span>
      {/if}
      <span class="ranking-value">
        {formatRowFieldValue(row, value, { displayDictionaries: data.main.displayDictionaries })}
      </span>
      {#if change && props.changeField}
        <span
          class:negative={changePolarity === 'negative'}
          class:positive={changePolarity === 'positive'}
          class="change"
        >
          <span class="change-label">{fieldLabel(props.changeField, data)}</span>
          {formatRowChangeValue(row, change, false, undefined, data.main.displayDictionaries)}
        </span>
      {/if}
    </li>
  {:else}
    <li class="empty">{ui.emptyData}</li>
  {/each}
  {/if}
</ol>

<style>
  h3 {
    margin: 0 0 var(--mc-card-title-margin-bottom, 6px);
    color: var(--mc-card-title-color, #18181b);
    font-size: var(--mc-card-title-font-size, 13px);
    font-weight: var(--mc-card-title-font-weight, 500);
    line-height: var(--mc-card-title-line-height, inherit);
  }
  .ranking-card {
    width: 100%;
    min-width: 0;
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow: auto;
    list-style: none;
  }
  .ranking-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 0;
    border-bottom: 1px solid rgb(0 0 0 / 0.06);
  }
  .ranking-item:last-child {
    border-bottom: 0;
  }
  .rank {
    display: inline-flex;
    flex: 0 0 24px;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: #bfbfbf;
    color: #fff;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .rank.top-three {
    background: #5b72ea;
  }
  .name {
    flex: 1;
    min-width: 0;
    color: #191919;
    font-size: 14px;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  button.name {
    padding: 0;
    border: 0;
    background: transparent;
    text-align: left;
    cursor: pointer;
    text-decoration: underline;
  }
  .ranking-value {
    color: #191919;
    font-size: 14px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .change {
    display: inline-flex;
    gap: 4px;
    color: #71717a;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .change-label {
    color: #8a91a5;
  }
  .positive {
    color: var(--mc-color-positive, #52c41a);
  }
  .negative {
    color: var(--mc-color-negative, #f5222d);
  }
  .empty {
    padding: 24px 0;
    color: #71717a;
    text-align: center;
  }
  .ranking-card.static-export { height:auto!important; max-height:none!important; overflow:visible!important; }
</style>
