<script lang="ts">
  import type { DataGateway } from '@metriccanvas/engine';
  import { Alert, Button } from '@metriccanvas/ui';
  import type { DataContextFieldCandidate } from '../../integration/contract';
  import { findCatalogCandidate, type ResolvedDataCatalog } from './data-source-context';
  import {
    addDimensionToDataSource,
    addMetricToDataSource,
    addObjectFieldToDataSource,
    removeDimensionFromDataSource,
    removeMetricFromDataSource,
    removeObjectFieldFromDataSource,
  } from './data-source-mutations';
  import DataSourceCompositePanel from './DataSourceCompositePanel.svelte';
  import DataSourceFieldGroupCard from './DataSourceFieldGroupCard.svelte';
  import DataSourceFilterSortPanel from './DataSourceFilterSortPanel.svelte';
  import type { DataSourceSummary } from './data-source-types';
  import { verifyCandidateDraftWithGateway } from './data-source-verify';
  import type { CanvasAuthoringDraft, DocumentEditResult } from '../editing/document-edit';

  const {
    draft,
    summary,
    catalog,
    dataGateway,
    dataInspector,
    busy = false,
    onApplyDraft,
    onSwitchToFormula,
    onInspectSource,
  }: {
    draft: CanvasAuthoringDraft;
    summary: DataSourceSummary;
    catalog: ResolvedDataCatalog;
    dataGateway: DataGateway;
    dataInspector?: import('@metriccanvas/engine').DataInspector;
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

  const availableMetrics = $derived(
    catalog.metrics.filter((m): boolean => !summary.metrics.includes(m.queryField)),
  );
  const availableDims = $derived(
    catalog.dimensions.filter((d): boolean => !summary.dimensions.includes(d.queryField)),
  );
  const availableObjectFields = $derived(
    catalog.objectFields.filter((f): boolean => !summary.objectFields.includes(f.queryField)),
  );
  const filterFieldCandidates = $derived(
    summary.kind === 'object'
      ? [
          ...new Set([
            ...summary.objectFields,
            ...catalog.objectFields.map((f): string => f.queryField),
          ]),
        ]
      : [...new Set([...summary.dimensions, ...catalog.dimensions.map((d): string => d.queryField)])],
  );
  const sortableFields = $derived(
    summary.kind === 'object' ? summary.objectFields : [...summary.metrics, ...summary.dimensions],
  );
  const nonFormulaSteps = $derived(
    summary.computeSteps.filter(
      (step): boolean => step.op !== 'delta' && step.op !== 'ratio' && step.op !== 'sumFields',
    ),
  );

  let verificationSignal: AbortSignal | undefined;
  $effect((): (() => void) => {
    // 候选携带整份工作副本，编辑上下文变化后不能再写回。
    void draft;
    void summary.id;
    void dataGateway;
    const controller = new AbortController();
    verificationSignal = controller.signal;
    verifying = false;
    return (): void => controller.abort();
  });

  let lastSourceId = '';
  $effect((): void => {
    const currentId = summary.id;
    if (currentId !== lastSourceId) {
      lastSourceId = currentId;
      feedbackError = '';
      feedbackSuccess = '';
      showFormulaHint = false;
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

  function buildAddEdit(
    kind: 'metric' | 'dimension' | 'objectField',
    candidate: DataContextFieldCandidate,
  ): DocumentEditResult {
    if (kind === 'metric') {
      return addMetricToDataSource(draft, summary.id, candidate);
    }
    if (kind === 'dimension') {
      return addDimensionToDataSource(draft, summary.id, candidate);
    }
    return addObjectFieldToDataSource(draft, summary.id, candidate);
  }

  function addCatalogItem(kind: 'metric' | 'dimension' | 'objectField', queryField: string): void {
    if (!queryField) {
      return;
    }
    let list: readonly DataContextFieldCandidate[];
    if (kind === 'metric') {
      list = catalog.metrics;
    } else if (kind === 'dimension') {
      list = catalog.dimensions;
    } else {
      list = catalog.objectFields;
    }
    const candidate = findCatalogCandidate(list, queryField) ?? { queryField };
    applyResult(buildAddEdit(kind, candidate), `已添加「${candidate.label ?? queryField}」`);
  }

  async function submitManualField(
    kind: 'metric' | 'dimension' | 'objectField',
    rawInput: string,
    catalogList: readonly DataContextFieldCandidate[],
    clearInput: () => void,
  ): Promise<void> {
    const queryField = rawInput.trim();
    if (!queryField || verifying || busy) {
      return;
    }

    const fromCatalog = findCatalogCandidate(catalogList, queryField);
    if (fromCatalog) {
      if (
        applyResult(buildAddEdit(kind, fromCatalog), `已添加「${fromCatalog.label ?? queryField}」`)
      ) {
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

    const signal = verificationSignal;
    if (!signal || signal.aborted) {
      return;
    }
    verifying = true;
    feedbackError = '';
    feedbackSuccess = '';
    showFormulaHint = false;
    try {
      const verified = await verifyCandidateDraftWithGateway(
        candidateResult.draft,
        summary.id,
        queryField,
        dataGateway,
        signal,
        dataInspector,
      );
      if (signal.aborted) {
        return;
      }
      if (!verified.ok) {
        feedbackError = verified.message;
        showFormulaHint = kind === 'metric' && verified.suggestFormula !== false;
        return;
      }
      onApplyDraft(candidateResult);
      clearInput();
      feedbackSuccess = `已试跑验真并添加「${queryField}」`;
    } finally {
      if (!signal.aborted) {
        verifying = false;
      }
    }
  }

  function fieldDisplayLabel(queryField: string): string {
    return summary.fields.find((f): boolean => f.queryField === queryField)?.label ?? queryField;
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
    <DataSourceCompositePanel {summary} {onInspectSource} />
  {:else if summary.kind === 'metric'}
    <DataSourceFieldGroupCard
      title="分类维度"
      selectLabel="添加分类维度"
      selectPlaceholder="+ 选择维度"
      manualLabel="手动输入新维度"
      manualPlaceholder="输入目录外维度名称，试跑验真后添加"
      removeLabelPrefix="移除维度"
      emptyText="汇总展示（不分组）"
      items={summary.dimensions}
      available={availableDims}
      bind:manualValue={manualDim}
      disabled={busy}
      {verifying}
      displayLabel={fieldDisplayLabel}
      onAddCatalog={(val): void => addCatalogItem('dimension', val)}
      onRemove={(dim): boolean => applyResult(removeDimensionFromDataSource(draft, summary.id, dim))}
      onSubmitManual={(): Promise<void> => submitManualField('dimension', manualDim, catalog.dimensions, (): string => (manualDim = ''))}
    />
    <DataSourceFieldGroupCard
      title="统计指标"
      selectLabel="添加统计指标"
      selectPlaceholder="+ 选择指标"
      manualLabel="手动输入新指标"
      manualPlaceholder="输入目录外指标名称，试跑验真后添加"
      removeLabelPrefix="移除指标"
      primaryChip
      primaryButton
      minRemaining={1}
      items={summary.metrics}
      available={availableMetrics}
      bind:manualValue={manualMetric}
      disabled={busy}
      {verifying}
      displayLabel={fieldDisplayLabel}
      onAddCatalog={(val): void => addCatalogItem('metric', val)}
      onRemove={(metric): boolean => applyResult(removeMetricFromDataSource(draft, summary.id, metric))}
      onSubmitManual={(): Promise<void> => submitManualField('metric', manualMetric, catalog.metrics, (): string => (manualMetric = ''))}
    />
  {:else}
    <DataSourceFieldGroupCard
      title="明细列"
      selectLabel="添加明细列"
      selectPlaceholder="+ 选择字段"
      manualLabel="手动输入新明细列"
      manualPlaceholder="输入对象表字段名称，试跑验真后添加"
      removeLabelPrefix="移除明细列"
      primaryButton
      minRemaining={1}
      items={summary.objectFields}
      available={availableObjectFields}
      bind:manualValue={manualObjectField}
      disabled={busy}
      {verifying}
      displayLabel={fieldDisplayLabel}
      onAddCatalog={(val): void => addCatalogItem('objectField', val)}
      onRemove={(field): boolean => applyResult(removeObjectFieldFromDataSource(draft, summary.id, field))}
      onSubmitManual={(): Promise<void> => submitManualField('objectField', manualObjectField, catalog.objectFields, (): string => (manualObjectField = ''))}
    />
  {/if}

  {#if summary.kind === 'metric' || summary.kind === 'object'}
    <DataSourceFilterSortPanel
      {draft}
      {summary}
      {filterFieldCandidates}
      {sortableFields}
      {busy}
      displayLabel={fieldDisplayLabel}
      onApplyResult={applyResult}
    />
  {/if}

  {#if nonFormulaSteps.length > 0}
    <div class="group-card">
      <h4>关联数据合并（{nonFormulaSteps.length}）</h4>
      <ul class="step-list">
        {#each nonFormulaSteps.entries() as [idx, step]}
          <li>
            <span class="step-tag">{idx + 1}. {step.label}</span>
            <span class="step-detail">{step.detail}</span>
            {#if onInspectSource && step.sourceId}
              {@const sourceId = step.sourceId}
              <button
                type="button"
                class="step-link"
                onclick={(): void => onInspectSource?.(sourceId)}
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
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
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
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
