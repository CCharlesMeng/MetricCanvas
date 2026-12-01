<script lang="ts">
  import type { DataGateway } from '@metriccanvas/engine';
  import { Button, Input, Select } from '@metriccanvas/ui';
  import type { DataContextFieldCandidate } from '../integration/contract';
  import { Alert } from '../ui';
  import { findCatalogCandidate, type ResolvedDataCatalog } from './data-source-context';
  import {
    addDimensionToDataSource,
    addMetricToDataSource,
    addObjectFieldToDataSource,
    removeDataSourceFilterCondition,
    removeDimensionFromDataSource,
    removeMetricFromDataSource,
    removeObjectFieldFromDataSource,
    updateDataSourceSort,
    upsertDataSourceFilterCondition,
    type FilterConditionEdit,
  } from './data-source-mutations';
  import type { DataSourceSummary } from './data-source-studio';
  import { verifyCandidateDraftWithGateway } from './data-source-verify';
  import type { CanvasAuthoringDraft, DocumentEditResult } from './document-edit';

  let {
    draft,
    summary,
    catalog,
    dataGateway,
    busy = false,
    onApplyDraft,
    onSwitchToFormula,
    onInspectSource,
  }: {
    draft: CanvasAuthoringDraft;
    summary: DataSourceSummary;
    catalog: ResolvedDataCatalog;
    dataGateway: DataGateway;
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
    onSwitchToFormula: () => void;
    onInspectSource?: (sourceId: string) => void;
  } = $props();

  let manualMetric = $state('');
  let manualDim = $state('');
  let manualObjectField = $state('');
  let verifying = $state(false);
  let feedbackError = $state('');
  let feedbackSuccess = $state('');
  let showFormulaHint = $state(false);

  let addingFilter = $state(false);
  let draftFilterField = $state('');
  let draftFilterOp = $state<FilterConditionEdit['operator']>('=');
  let draftFilterValues = $state('');

  const availableMetrics = $derived(
    catalog.metrics.filter((m) => !summary.metrics.includes(m.queryField)),
  );
  const availableDims = $derived(
    catalog.dimensions.filter((d) => !summary.dimensions.includes(d.queryField)),
  );
  const availableObjectFields = $derived(
    catalog.objectFields.filter((f) => !summary.objectFields.includes(f.queryField)),
  );
  const filterFieldCandidates = $derived(
    summary.kind === 'object'
      ? [...new Set([...summary.objectFields, ...catalog.objectFields.map((f) => f.queryField)])]
      : [...new Set([...summary.dimensions, ...catalog.dimensions.map((d) => d.queryField)])],
  );
  const sortableFields = $derived(
    summary.kind === 'object' ? summary.objectFields : [...summary.metrics, ...summary.dimensions],
  );
  const nonFormulaSteps = $derived(
    summary.computeSteps.filter(
      (step) => step.op !== 'delta' && step.op !== 'ratio' && step.op !== 'sumFields',
    ),
  );

  const OP_OPTIONS: Array<{ value: FilterConditionEdit['operator']; label: string }> = [
    { value: '=', label: '等于' },
    { value: '!=', label: '不等于' },
    { value: 'like', label: '包含' },
  ];

  let lastSourceId = '';
  $effect(() => {
    const currentId = summary.id;
    if (currentId !== lastSourceId) {
      lastSourceId = currentId;
      feedbackError = '';
      feedbackSuccess = '';
      showFormulaHint = false;
      addingFilter = false;
    }
  });

  function applyResult(result: DocumentEditResult, successText?: string): boolean {
    if (!result.ok) {
      feedbackError = result.message;
      feedbackSuccess = '';
      showFormulaHint = false;
      return false;
    }
    feedbackError = '';
    showFormulaHint = false;
    feedbackSuccess = successText ?? '';
    onApplyDraft(result);
    return true;
  }

  function addCatalogItem(kind: 'metric' | 'dimension' | 'objectField', queryField: string) {
    if (!queryField) return;
    const list =
      kind === 'metric'
        ? catalog.metrics
        : kind === 'dimension'
          ? catalog.dimensions
          : catalog.objectFields;
    const candidate = findCatalogCandidate(list, queryField) ?? { queryField };
    const result = buildAddEdit(kind, candidate);
    const label = candidate.label ?? queryField;
    applyResult(result, `已添加「${label}」`);
  }

  function buildAddEdit(
    kind: 'metric' | 'dimension' | 'objectField',
    candidate: DataContextFieldCandidate,
  ): DocumentEditResult {
    if (kind === 'metric') return addMetricToDataSource(draft, summary.id, candidate);
    if (kind === 'dimension') return addDimensionToDataSource(draft, summary.id, candidate);
    return addObjectFieldToDataSource(draft, summary.id, candidate);
  }

  async function submitManualField(
    kind: 'metric' | 'dimension' | 'objectField',
    rawInput: string,
    catalogList: readonly DataContextFieldCandidate[],
    clearInput: () => void,
  ) {
    const queryField = rawInput.trim();
    if (!queryField || verifying || busy) return;

    const fromCatalog = findCatalogCandidate(catalogList, queryField);
    if (fromCatalog) {
      if (applyResult(buildAddEdit(kind, fromCatalog), `已添加「${fromCatalog.label ?? queryField}」`)) {
        clearInput();
      }
      return;
    }

    const candidateResult = buildAddEdit(kind, { queryField });
    if (!candidateResult.ok) {
      feedbackError = candidateResult.message;
      feedbackSuccess = '';
      showFormulaHint = false;
      return;
    }

    verifying = true;
    feedbackError = '';
    feedbackSuccess = '';
    showFormulaHint = false;
    try {
      const controller = new AbortController();
      const verified = await verifyCandidateDraftWithGateway(
        candidateResult.draft,
        summary.id,
        queryField,
        dataGateway,
        controller.signal,
      );
      if (!verified.ok) {
        feedbackError = verified.message;
        showFormulaHint = kind === 'metric';
        return;
      }
      onApplyDraft(candidateResult);
      clearInput();
      feedbackSuccess = `已试跑验真并添加「${queryField}」`;
    } finally {
      verifying = false;
    }
  }

  function parseFilterValues(raw: string): string[] {
    return raw
      .split(/[、,，]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function commitNewFilter() {
    const result = upsertDataSourceFilterCondition(draft, summary.id, null, {
      fieldName: draftFilterField,
      operator: draftFilterOp,
      values: parseFilterValues(draftFilterValues),
    });
    if (applyResult(result, '已添加过滤条件')) {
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
  ) {
    applyResult(
      upsertDataSourceFilterCondition(draft, summary.id, index, {
        fieldName: patch.fieldName ?? current.fieldName,
        operator: patch.operator ?? current.operator,
        values: patch.values ?? current.values,
      }),
    );
  }

  function fieldDisplayLabel(queryField: string): string {
    return summary.fields.find((f) => f.queryField === queryField)?.label ?? queryField;
  }
</script>

<div class="editor-stack" data-testid="data-source-query-editor">
  {#if feedbackError}
    <Alert type="error" compact>
      <div class="feedback-row">
        <span>{feedbackError}</span>
        {#if showFormulaHint}
          <Button onclick={onSwitchToFormula}>去建公式列</Button>
        {/if}
      </div>
    </Alert>
  {:else if feedbackSuccess}
    <Alert type="success" compact>{feedbackSuccess}</Alert>
  {/if}

  {#if summary.kind === 'inline'}
    <div class="group-card">
      <h4>静态数据</h4>
      <span class="muted">共 {summary.fields.length} 列，可在「全部列与预览」调整展示名称。</span>
    </div>
  {:else if summary.kind === 'composite'}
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
                <Button onclick={() => onInspectSource?.(member.sourceId)}>编辑此来源 ›</Button>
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
  {:else if summary.kind === 'metric'}
    <div class="group-card">
      <div class="card-head">
        <h4>分类维度</h4>
        {#if availableDims.length > 0}
          <div class="picker-wrap">
            <Select
              label="添加分类维度"
              value=""
              disabled={busy || verifying}
              options={[
                { value: '', label: '+ 选择维度' },
                ...availableDims.map((d) => ({ value: d.queryField, label: d.label ?? d.queryField })),
              ]}
              onchange={(val) => addCatalogItem('dimension', val)}
            />
          </div>
        {/if}
      </div>
      <div class="chip-row">
        {#if summary.dimensions.length}
          {#each summary.dimensions as dim (dim)}
            <span class="chip">
              <span>{fieldDisplayLabel(dim)}</span>
              <button
                type="button"
                class="chip-remove"
                aria-label={`移除维度 ${dim}`}
                disabled={busy || verifying}
                onclick={() => applyResult(removeDimensionFromDataSource(draft, summary.id, dim))}
              >×</button>
            </span>
          {/each}
        {:else}
          <span class="muted">汇总展示（不分组）</span>
        {/if}
      </div>
      <div class="manual-row">
        <Input
          label="手动输入新维度"
          value={manualDim}
          placeholder="输入目录外维度名称，试跑验真后添加"
          disabled={busy || verifying}
          oninput={(v) => (manualDim = v)}
          oncommit={(v) => (manualDim = v)}
        />
        <Button
          disabled={busy || verifying || !manualDim.trim()}
          onclick={() => submitManualField('dimension', manualDim, catalog.dimensions, () => (manualDim = ''))}
        >{verifying ? '验真中…' : '试跑验真并添加'}</Button>
      </div>
    </div>

    <div class="group-card">
      <div class="card-head">
        <h4>统计指标</h4>
        {#if availableMetrics.length > 0}
          <div class="picker-wrap">
            <Select
              label="添加统计指标"
              value=""
              disabled={busy || verifying}
              options={[
                { value: '', label: '+ 选择指标' },
                ...availableMetrics.map((m) => ({ value: m.queryField, label: m.label ?? m.queryField })),
              ]}
              onchange={(val) => addCatalogItem('metric', val)}
            />
          </div>
        {/if}
      </div>
      <div class="chip-row">
        {#each summary.metrics as metric (metric)}
          <span class="chip primary">
            <span>{fieldDisplayLabel(metric)}</span>
            {#if summary.metrics.length > 1}
              <button
                type="button"
                class="chip-remove"
                aria-label={`移除指标 ${metric}`}
                disabled={busy || verifying}
                onclick={() => applyResult(removeMetricFromDataSource(draft, summary.id, metric))}
              >×</button>
            {/if}
          </span>
        {/each}
      </div>
      <div class="manual-row">
        <Input
          label="手动输入新指标"
          value={manualMetric}
          placeholder="输入目录外指标名称，试跑验真后添加"
          disabled={busy || verifying}
          oninput={(v) => (manualMetric = v)}
          oncommit={(v) => (manualMetric = v)}
        />
        <Button
          variant="primary"
          disabled={busy || verifying || !manualMetric.trim()}
          onclick={() => submitManualField('metric', manualMetric, catalog.metrics, () => (manualMetric = ''))}
        >{verifying ? '验真中…' : '试跑验真并添加'}</Button>
      </div>
    </div>
  {:else}
    <div class="group-card">
      <div class="card-head">
        <h4>明细列</h4>
        {#if availableObjectFields.length > 0}
          <div class="picker-wrap">
            <Select
              label="添加明细列"
              value=""
              disabled={busy || verifying}
              options={[
                { value: '', label: '+ 选择字段' },
                ...availableObjectFields.map((f) => ({ value: f.queryField, label: f.label ?? f.queryField })),
              ]}
              onchange={(val) => addCatalogItem('objectField', val)}
            />
          </div>
        {/if}
      </div>
      <div class="chip-row">
        {#each summary.objectFields as field (field)}
          <span class="chip">
            <span>{fieldDisplayLabel(field)}</span>
            {#if summary.objectFields.length > 1}
              <button
                type="button"
                class="chip-remove"
                aria-label={`移除明细列 ${field}`}
                disabled={busy || verifying}
                onclick={() => applyResult(removeObjectFieldFromDataSource(draft, summary.id, field))}
              >×</button>
            {/if}
          </span>
        {/each}
      </div>
      <div class="manual-row">
        <Input
          label="手动输入新明细列"
          value={manualObjectField}
          placeholder="输入对象表字段名称，试跑验真后添加"
          disabled={busy || verifying}
          oninput={(v) => (manualObjectField = v)}
          oncommit={(v) => (manualObjectField = v)}
        />
        <Button
          variant="primary"
          disabled={busy || verifying || !manualObjectField.trim()}
          onclick={() => submitManualField('objectField', manualObjectField, catalog.objectFields, () => (manualObjectField = ''))}
        >{verifying ? '验真中…' : '试跑验真并添加'}</Button>
      </div>
    </div>
  {/if}

  {#if summary.kind === 'metric' || summary.kind === 'object'}
    <div class="group-card">
      <div class="card-head">
        <h4>固定过滤条件</h4>
        <Button
          disabled={busy}
          onclick={() => {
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
            <Input
              label={`过滤字段 ${item.index + 1}`}
              value={item.fieldName}
              disabled={busy}
              oncommit={(v) => updateExistingFilter(item.index, { fieldName: v }, item)}
            />
            <Select
              label={`过滤关系 ${item.index + 1}`}
              value={item.operator === 'in' ? '=' : item.operator === 'not in' ? '!=' : item.operator}
              disabled={busy}
              options={OP_OPTIONS}
              onchange={(v) =>
                updateExistingFilter(item.index, { operator: v as FilterConditionEdit['operator'] }, item)}
            />
            <Input
              label={`过滤值 ${item.index + 1}`}
              value={item.values.join('、')}
              placeholder="多个值用顿号隔开"
              disabled={busy}
              oncommit={(v) => updateExistingFilter(item.index, { values: parseFilterValues(v) }, item)}
            />
            <button
              type="button"
              class="icon-del"
              aria-label={`删除过滤条件 ${item.fieldName}`}
              disabled={busy}
              onclick={() => applyResult(removeDataSourceFilterCondition(draft, summary.id, item.index))}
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
                options={filterFieldCandidates.map((f) => ({ value: f, label: fieldDisplayLabel(f) }))}
                onchange={(v) => (draftFilterField = v)}
              />
            {:else}
              <Input
                label="新增过滤字段"
                value={draftFilterField}
                placeholder="字段名称"
                disabled={busy}
                oninput={(v) => (draftFilterField = v)}
                oncommit={(v) => (draftFilterField = v)}
              />
            {/if}
            <Select
              label="新增过滤关系"
              value={draftFilterOp}
              disabled={busy}
              options={OP_OPTIONS}
              onchange={(v) => (draftFilterOp = v as FilterConditionEdit['operator'])}
            />
            <Input
              label="新增过滤值"
              value={draftFilterValues}
              placeholder="填写取值（多个用顿号隔开）"
              disabled={busy}
              oninput={(v) => (draftFilterValues = v)}
              oncommit={(v) => (draftFilterValues = v)}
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
              ...sortableFields.map((f) => ({ value: f, label: fieldDisplayLabel(f) })),
            ]}
            onchange={(v) => applyResult(updateDataSourceSort(draft, summary.id, { field: v }))}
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
            onchange={(v) =>
              applyResult(updateDataSourceSort(draft, summary.id, { direction: v === 'asc' ? 'asc' : 'desc' }))}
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
              oncommit={(v) => {
                const trimmed = v.trim();
                applyResult(
                  updateDataSourceSort(draft, summary.id, { limit: trimmed ? Number(trimmed) : null }),
                );
              }}
            />
          </label>
        {/if}
      </div>
    </div>
  {/if}

  {#if nonFormulaSteps.length > 0}
    <div class="group-card">
      <h4>关联数据合并（{nonFormulaSteps.length}）</h4>
      <ul class="step-list">
        {#each nonFormulaSteps as step, idx}
          <li>
            <span class="step-tag">{idx + 1}. {step.label}</span>
            <span class="step-detail">{step.detail}</span>
            {#if onInspectSource && step.sourceId}
              <button
                type="button"
                class="step-link"
                onclick={() => onInspectSource?.(step.sourceId!)}
              >编辑来源 ›</button>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .editor-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .feedback-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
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
  .picker-wrap {
    min-width: 170px;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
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
  .chip.primary {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .chip-remove {
    border: 0;
    background: transparent;
    padding: 0 2px;
    color: inherit;
    opacity: 0.7;
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
  }
  .chip-remove:hover:not(:disabled) {
    opacity: 1;
    color: var(--tv-color-error-icon, #f23030);
  }
  .manual-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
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
  .step-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .step-list li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
  }
  .step-tag {
    flex: none;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .step-detail {
    flex: 1;
    min-width: 0;
  }
  .step-link {
    flex: none;
    border: 0;
    background: transparent;
    padding: 0 4px;
    color: var(--tv-color-bg-active-control, #1476ff);
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
  }
  .step-link:hover {
    text-decoration: underline;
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
