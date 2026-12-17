<script lang="ts">
  import { Button, Input, Select } from '@metriccanvas/ui';
  import {
    removeDataSourceFilterCondition,
    updateDataSourceSort,
    upsertDataSourceFilterCondition,
    type FilterConditionEdit,
  } from './data-source-mutations';
  import type { DataSourceSummary } from './data-source-types';
  import type { CanvasAuthoringDraft, DocumentEditResult } from '../editing/document-edit';

  const {
    draft,
    summary,
    filterFieldCandidates,
    sortableFields,
    busy = false,
    displayLabel,
    onApplyResult,
  }: {
    draft: CanvasAuthoringDraft;
    summary: DataSourceSummary;
    filterFieldCandidates: readonly string[];
    sortableFields: readonly string[];
    busy?: boolean;
    displayLabel: (queryField: string) => string;
    onApplyResult: (result: DocumentEditResult, successText?: string) => boolean;
  } = $props();

  const OP_OPTIONS: Array<{ value: FilterConditionEdit['operator']; label: string }> = [
    { value: '=', label: '等于' },
    { value: '!=', label: '不等于' },
    { value: 'like', label: '包含' },
  ];

  let addingFilter = $state(false);
  let draftFilterField = $state('');
  let draftFilterOp = $state<FilterConditionEdit['operator']>('=');
  let draftFilterValues = $state('');

  let lastSourceId = '';
  $effect((): void => {
    const currentId = summary.id;
    if (currentId !== lastSourceId) {
      lastSourceId = currentId;
      addingFilter = false;
    }
  });

  function parseFilterValues(raw: string): string[] {
    return raw
      .split(/[、,，]/)
      .map((item): string => item.trim())
      .filter(Boolean);
  }

  function commitNewFilter(): void {
    const result = upsertDataSourceFilterCondition(draft, summary.id, null, {
      fieldName: draftFilterField,
      operator: draftFilterOp,
      values: parseFilterValues(draftFilterValues),
    });
    if (onApplyResult(result, '已添加过滤条件')) {
      addingFilter = false;
      draftFilterField = '';
      draftFilterOp = '=';
      draftFilterValues = '';
    }
  }

  function updateExistingFilter(
    index: number,
    patch: Partial<FilterConditionEdit>,
    current: FilterConditionEdit,
  ): void {
    onApplyResult(
      upsertDataSourceFilterCondition(draft, summary.id, index, {
        fieldName: patch.fieldName ?? current.fieldName,
        operator: patch.operator ?? current.operator,
        values: patch.values ?? current.values,
      }),
    );
  }

  function displayOperator(operator: string): string {
    if (operator === 'in') {
      return '=';
    }
    return operator === 'not in' ? '!=' : operator;
  }
</script>

<div class="group-card">
  <div class="card-head">
    <h4>固定过滤条件</h4>
    <Button
      disabled={busy}
      onclick={(): void => {
        addingFilter = !addingFilter;
        if (addingFilter && !draftFilterField) {
          draftFilterField = filterFieldCandidates[0] ?? '';
        }
      }}
    >{addingFilter ? '取消' : '+ 添加条件'}</Button>
  </div>

  {#if summary.filterItems.length === 0 && !addingFilter}
    <span class="muted">暂无固定过滤条件</span>
  {/if}

  {#each summary.filterItems as item (item.index)}
    {#if item.isParamRef}
      <div class="readonly-cond">{item.summary}</div>
    {:else}
      <div class="filter-edit-row">
        {#if filterFieldCandidates.length > 0}
          <Select
            label={`过滤字段 ${item.index + 1}`}
            value={item.fieldName}
            disabled={busy}
            options={[
              ...(filterFieldCandidates.includes(item.fieldName)
                ? []
                : [{ value: item.fieldName, label: displayLabel(item.fieldName) }]),
              ...filterFieldCandidates.map((f): { value: string; label: string } => ({ value: f, label: displayLabel(f) })),
            ]}
            onchange={(v): void => updateExistingFilter(item.index, { fieldName: v }, item)}
          />
        {:else}
          <Input
            label={`过滤字段 ${item.index + 1}`}
            value={item.fieldName}
            disabled={busy}
            oncommit={(v): void => updateExistingFilter(item.index, { fieldName: v }, item)}
          />
        {/if}
        <Select
          label={`过滤关系 ${item.index + 1}`}
          value={displayOperator(item.operator)}
          disabled={busy}
          options={OP_OPTIONS}
          onchange={(v): void =>
            updateExistingFilter(item.index, { operator: v as FilterConditionEdit['operator'] }, item)}
        />
        <Input
          label={`过滤值 ${item.index + 1}`}
          value={item.values.join('、')}
          placeholder="多个值用顿号隔开"
          disabled={busy}
          oncommit={(v): void => updateExistingFilter(item.index, { values: parseFilterValues(v) }, item)}
        />
        <button
          type="button"
          class="icon-del"
          aria-label={`删除过滤条件 ${item.fieldName}`}
          disabled={busy}
          onclick={(): boolean => onApplyResult(removeDataSourceFilterCondition(draft, summary.id, item.index))}
        >×</button>
      </div>
    {/if}
  {/each}

  {#if addingFilter}
    <div class="filter-add-box">
      <div class="filter-edit-row">
        {#if filterFieldCandidates.length > 0}
          <Select
            label="新增过滤字段"
            value={draftFilterField}
            disabled={busy}
            options={filterFieldCandidates.map((f): { value: string; label: string } => ({ value: f, label: displayLabel(f) }))}
            onchange={(v): string => (draftFilterField = v)}
          />
        {:else}
          <Input
            label="新增过滤字段"
            value={draftFilterField}
            placeholder="字段名称"
            disabled={busy}
            oninput={(v): string => (draftFilterField = v)}
            oncommit={(v): string => (draftFilterField = v)}
          />
        {/if}
        <Select
          label="新增过滤关系"
          value={draftFilterOp}
          disabled={busy}
          options={OP_OPTIONS}
          onchange={(v): typeof draftFilterOp => (draftFilterOp = v as FilterConditionEdit['operator'])}
        />
        <Input
          label="新增过滤值"
          value={draftFilterValues}
          placeholder="填写取值（多个用顿号隔开）"
          disabled={busy}
          oninput={(v): string => (draftFilterValues = v)}
          oncommit={(v): string => (draftFilterValues = v)}
        />
        <Button variant="primary" disabled={busy || !draftFilterField.trim() || !draftFilterValues.trim()} onclick={commitNewFilter}>确认</Button>
      </div>
    </div>
  {/if}
</div>

<div class="group-card">
  <h4>{summary.supportsLimit ? '排序与条数' : '默认排序'}</h4>
  <div class="sort-grid" class:two-col={!summary.supportsLimit}>
    <label class="field">
      <span>排序列</span>
      <Select
        label="排序列"
        value={summary.sortConfig.field}
        disabled={busy}
        options={[
          { value: '', label: '不排序' },
          ...sortableFields.map((f): { value: string; label: string } => ({ value: f, label: displayLabel(f) })),
        ]}
        onchange={(v): boolean => onApplyResult(updateDataSourceSort(draft, summary.id, { field: v }))}
      />
    </label>
    <label class="field">
      <span>排序方向</span>
      <Select
        label="排序方向"
        value={summary.sortConfig.direction}
        disabled={busy || !summary.sortConfig.field}
        options={[
          { value: 'desc', label: '从高到低' },
          { value: 'asc', label: '从低到高' },
        ]}
        onchange={(v): boolean =>
          onApplyResult(updateDataSourceSort(draft, summary.id, { direction: v === 'asc' ? 'asc' : 'desc' }))}
      />
    </label>
    {#if summary.supportsLimit}
      <label class="field">
        <span>最多返回条数</span>
        <Input
          label="最多返回条数"
          type="number"
          value={summary.sortConfig.limit ? String(summary.sortConfig.limit) : ''}
          placeholder="不限"
          disabled={busy}
          oncommit={(v): void => {
            const trimmed = v.trim();
            onApplyResult(
              updateDataSourceSort(draft, summary.id, { limit: trimmed ? Number(trimmed) : null }),
            );
          }}
        />
      </label>
    {/if}
  </div>
</div>

<style>
  .group-card {
    padding: 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .filter-edit-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 92px minmax(0, 1.2fr) auto;
    gap: 8px;
    align-items: center;
  }
  .filter-add-box {
    padding: 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
  }
  .readonly-cond {
    padding: 6px 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .icon-del {
    width: 26px;
    height: 26px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-sm, 4px);
    background: #fff;
    color: var(--tv-color-text-weaken, #808080);
    cursor: pointer;
  }
  .icon-del:hover:not(:disabled) {
    color: var(--tv-color-error-icon, #f23030);
    border-color: var(--tv-color-error-icon, #f23030);
  }
  .sort-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 0.9fr);
    gap: 10px;
  }
  .sort-grid.two-col {
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
