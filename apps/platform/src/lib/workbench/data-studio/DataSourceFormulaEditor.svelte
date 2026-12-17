<script lang="ts">
  import { Alert, Button, Input, Select } from '@metriccanvas/ui';
  import {
    addFormulaColumn,
    removeFormulaColumn,
    type FormulaColumnInput,
    type FormulaOp,
  } from './data-source-mutations';
  import type { DataSourceSummary } from './data-source-studio';
  import type { CanvasAuthoringDraft, DocumentEditResult } from '../editing/document-edit';

  const {
    draft,
    summary,
    busy = false,
    onApplyDraft,
  }: {
    draft: CanvasAuthoringDraft;
    summary: DataSourceSummary;
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
  } = $props();

  const numericFields = $derived(
    summary.fields.filter(
      (f): boolean => f.role === 'measure' && (f.type === 'number' || f.type === 'money'),
    ),
  );

  let op = $state<FormulaOp>('delta');
  let leftFieldId = $state('');
  let rightFieldId = $state('');
  let label = $state('');
  let format = $state<NonNullable<FormulaColumnInput['format']>>('points');
  let errorText = $state('');
  let successText = $state('');

  const OP_OPTIONS: Array<{ value: FormulaOp; label: string }> = [
    { value: 'delta', label: '差值（A − B）' },
    { value: 'ratio', label: '占比（A ÷ B）' },
    { value: 'sumFields', label: '求和（A + B）' },
  ];

  const FORMAT_OPTIONS: Array<{ value: NonNullable<FormulaColumnInput['format']>; label: string }> = [
    { value: 'percent', label: '百分比（38.4%）' },
    { value: 'points', label: '百分点（+1.8%）' },
    { value: 'number', label: '小数（14.2）' },
    { value: 'integer', label: '整数（128）' },
  ];

  let lastSourceId = '';
  $effect((): void => {
    const currentId = summary.id;
    if (currentId !== lastSourceId) {
      lastSourceId = currentId;
      errorText = '';
      successText = '';
    }
    if (!numericFields.some((f): boolean => f.fieldId === leftFieldId)) {
      leftFieldId = numericFields[0]?.fieldId ?? '';
    }
    if (!numericFields.some((f): boolean => f.fieldId === rightFieldId)) {
      rightFieldId = numericFields[1]?.fieldId ?? numericFields[0]?.fieldId ?? '';
    }
  });

  function handleOpChange(nextOp: string): void {
    const typed = nextOp === 'ratio' || nextOp === 'sumFields' ? nextOp : 'delta';
    op = typed;
    if (typed === 'ratio') {
      format = 'percent';
    } else if (typed === 'delta') {
      format = 'points';
    } else {
      format = 'number';
    }
  }

  function submitFormula(): void {
    if (busy || !label.trim()) {
      return;
    }
    if (!leftFieldId || !rightFieldId) {
      return;
    }
    const result = addFormulaColumn(draft, summary.id, {
      op,
      leftFieldId,
      rightFieldId,
      label: label.trim(),
      format,
    });
    if (!result.ok) {
      errorText = result.message;
      successText = '';
      return;
    }
    errorText = '';
    successText = `已新增公式列「${label.trim()}」`;
    label = '';
    onApplyDraft(result);
  }

  function deleteFormula(computeIndex: number, outputLabel: string): void {
    const result = removeFormulaColumn(draft, summary.id, computeIndex);
    if (!result.ok) {
      errorText = result.message;
      successText = '';
      return;
    }
    errorText = '';
    successText = `已移除公式列「${outputLabel}」`;
    onApplyDraft(result);
  }
</script>

<div class="formula-panel" data-testid="data-source-formula-editor">
  {#if errorText}
    <Alert type="error" compact>{errorText}</Alert>
  {:else if successText}
    <Alert type="success" compact>{successText}</Alert>
  {/if}

  <div class="builder-card">
    <h4>新增公式列</h4>
    {#if numericFields.length < 1}
      <span class="muted">当前数据源暂无可参与计算的数值指标，请先在「数据内容」中添加指标。</span>
    {:else}
      <div class="builder-grid">
        <label class="field">
          <span>计算方式</span>
          <Select
            label="公式计算方式"
            value={op}
            disabled={busy}
            options={OP_OPTIONS}
            onchange={handleOpChange}
          />
        </label>
        <label class="field">
          <span>显示格式</span>
          <Select
            label="公式显示格式"
            value={format}
            disabled={busy}
            options={FORMAT_OPTIONS}
            onchange={(v): NonNullable<FormulaColumnInput['format']> => (format = v as NonNullable<FormulaColumnInput['format']>)}
          />
        </label>
      </div>

      <div class="builder-grid">
        <label class="field">
          <span>字段 A</span>
          <Select
            label="公式字段 A"
            value={leftFieldId}
            disabled={busy}
            options={numericFields.map((f): { value: string; label: string } => ({ value: f.fieldId, label: f.label }))}
            onchange={(v): string => (leftFieldId = v)}
          />
        </label>
        <label class="field">
          <span>字段 B</span>
          <Select
            label="公式字段 B"
            value={rightFieldId}
            disabled={busy}
            options={numericFields.map((f): { value: string; label: string } => ({ value: f.fieldId, label: f.label }))}
            onchange={(v): string => (rightFieldId = v)}
          />
        </label>
      </div>

      <div class="submit-row">
        <Input
          label="公式列名称"
          value={label}
          placeholder="填写新列名称，例如：毛利偏差、完成率"
          disabled={busy}
          oninput={(v): string => (label = v)}
          oncommit={(v): string => (label = v)}
        />
        <Button
          variant="primary"
          disabled={busy || !label.trim() || !leftFieldId || !rightFieldId}
          onclick={submitFormula}
        >+ 添加公式列</Button>
      </div>
    {/if}
  </div>

  <div class="list-card">
    <h4>已有公式列（{summary.formulaItems.length}）</h4>
    {#if summary.formulaItems.length === 0}
      <span class="muted">暂未配置公式列</span>
    {:else}
      <ul class="formula-list">
        {#each summary.formulaItems as item (`${item.computeIndex}:${item.outputFieldId}`)}
          <li>
            <div class="formula-copy">
              <div class="formula-title">
                <b>{item.outputLabel}</b>
                <span class="op-pill">{item.opLabel}</span>
              </div>
              <span class="muted">{item.expressionText}</span>
            </div>
            <button
              type="button"
              class="del-btn"
              disabled={busy}
              aria-label={`删除公式列 ${item.outputLabel}`}
              onclick={(): void => deleteFormula(item.computeIndex, item.outputLabel)}
            >删除</button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .formula-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .builder-card,
  .list-card {
    padding: 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .builder-card {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    border-color: #cfe3ff;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .builder-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .submit-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
  }
  .formula-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .formula-list li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 10px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
  }
  .formula-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .formula-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .op-pill {
    padding: 1px 6px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-success-bg-light, #e6f2d5);
    color: #2e6600;
    font-size: 11px;
  }
  .del-btn {
    border: 0;
    background: transparent;
    color: var(--tv-color-error-icon, #f23030);
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
    padding: 4px 6px;
  }
  .del-btn:hover:not(:disabled) {
    text-decoration: underline;
  }
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
