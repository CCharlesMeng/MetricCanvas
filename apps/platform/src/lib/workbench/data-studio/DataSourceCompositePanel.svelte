<script lang="ts">
  import { Button } from '@metriccanvas/ui';
  import type { DataSourceSummary } from './data-source-types';

  const {
    summary,
    onInspectSource,
  }: {
    summary: DataSourceSummary;
    onInspectSource?: (sourceId: string) => void;
  } = $props();
</script>

<div class="group-card">
  <h4>组成数据来源（{summary.compositeMembers.length}）</h4>
  <div class="member-list">
    {#each summary.compositeMembers as member (member.memberKey)}
      <div class="member-card">
        <div class="member-head">
          <div class="member-title">
            <span class="role-badge" class:primary={member.roleLabel === '主表'}>{member.roleLabel}</span>
            <b>{member.kindLabel}</b>
            {#if member.joinKey}
              <span class="muted">按「{member.joinKey}」对齐</span>
            {/if}
          </div>
          {#if onInspectSource && member.sourceId}
            <Button onclick={(): void => onInspectSource?.(member.sourceId)}>编辑此来源 ›</Button>
          {/if}
        </div>
        {#if member.objectType}
          <div class="muted">所属对象：{member.objectType}</div>
        {/if}
        {#if member.columnLabels.length > 0}
          <div class="chip-row">
            {#each member.columnLabels as colLabel}
              <span class="chip">{colLabel}</span>
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </div>
</div>

{#if summary.compositeOrdering || summary.compositePageSize}
  <div class="group-card">
    <h4>排序与分页</h4>
    <div class="composite-meta">
      {#if summary.compositeOrdering}
        <span>默认排序：<b>{summary.compositeOrdering}</b></span>
      {/if}
      {#if summary.compositePageSize}
        <span>每页条数：<b>{summary.compositePageSize} 条</b></span>
      {/if}
    </div>
  </div>
{/if}

<style>
  .group-card {
    padding: 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .member-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .member-card {
    padding: 10px 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    background: var(--tv-color-bg, #fafafa);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .member-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .member-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .role-badge {
    padding: 2px 7px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-warn-bg-light, #ffebd1);
    color: #a64d00;
    font-weight: 600;
    font-size: 11px;
  }
  .role-badge.primary {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text, #191919);
  }
  .composite-meta {
    display: flex;
    gap: 18px;
    flex-wrap: wrap;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .composite-meta b {
    color: var(--tv-color-text, #191919);
  }
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
