<script lang="ts">
  import CategoryBreakdownColumnsEditor from './CategoryBreakdownColumnsEditor.svelte';
  import ChartSeriesEditor from './ChartSeriesEditor.svelte';
  import CompiledFieldControls from './CompiledFieldControls.svelte';
  import ComponentProperties from './ComponentProperties.svelte';
  import IocHeaderEditor from './IocHeaderEditor.svelte';
  import KeyValueItemsEditor from './KeyValueItemsEditor.svelte';
  import MetricRowsEditor from './MetricRowsEditor.svelte';
  import ReportDateProperties from './ReportDateProperties.svelte';
  import TableColumnsEditor from './TableColumnsEditor.svelte';
  import type { ComponentDataSlotInfo } from '../data-studio/data-source-studio';
  import type { ConditionFilter } from './condition-editor';
  import type { CompiledFieldControl } from './control-compiler';
  import type {
    CanvasAuthoringDraft,
    ComponentLocator,
    DocumentEditResult,
  } from './document-edit';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  import type { ReportDateEdit } from './report-date-edit';

  const {
    componentType,
    dataSourceId,
    dataSlots,
    fieldRows,
    dateDraft,
    selected,
    properties,
    dataControls,
    filters,
    busy = false,
    onOpenDataStudio,
    onApplyDraft,
    onCommitField,
    onPropertyEdit,
    onDateEdit,
    onSelectLocator,
    onMoveChild,
    onDeleteChild,
  }: {
    componentType: string;
    dataSourceId: string | null;
    dataSlots: ComponentDataSlotInfo[];
    fieldRows: Array<{ fieldId: string; label: string; role: string; type: string }>;
    dateDraft: CanvasAuthoringDraft | null;
    selected: ComponentLocator;
    properties: PropertyControl[];
    dataControls: CompiledFieldControl[];
    filters: ConditionFilter[];
    busy?: boolean;
    onOpenDataStudio?: (slot: ComponentDataSlotInfo) => void;
    onApplyDraft?: (result: DocumentEditResult) => void;
    onCommitField: (key: string, value: unknown) => void;
    onPropertyEdit?: (edit: PropertyEdit) => string | void;
    onDateEdit?: (edit: ReportDateEdit) => void;
    onSelectLocator?: (locator: ComponentLocator) => void;
    onMoveChild?: (locator: ComponentLocator, toIndex: number) => void;
    onDeleteChild?: (locator: ComponentLocator) => void;
  } = $props();

  const isSeriesChart = $derived(componentType === 'barChart' || componentType === 'lineChart');
  const isSingleValueChart = $derived(
    componentType === 'pieChart' || componentType === 'gauge' || componentType === 'mapChart',
  );
  const chartValueOnlyControls = $derived(
    properties.filter(
      (p): boolean => p.target.kind === 'chart-value' || p.target.kind === 'chart-empty',
    ),
  );
  const hasDedicatedStructure = $derived(
    componentType === 'table' ||
      componentType === 'metricCard' ||
      componentType === 'iocHeader' ||
      componentType === 'reportHeader' ||
      componentType === 'keyValuePanel' ||
      componentType === 'categoryBreakdown' ||
      isSeriesChart ||
      (isSingleValueChart && chartValueOnlyControls.length > 0) ||
      dataControls.length > 0,
  );
  function splitSharedConsumers(slot: ComponentDataSlotInfo): {
    slotConsumers: ComponentDataSlotInfo['sharedWith'];
    otherReferences: ComponentDataSlotInfo['sharedWith'];
  } {
    const slotConsumers = slot.sharedWith.filter(
      (c): boolean => !c.kind || c.kind === 'component-slot',
    );
    const otherReferences = slot.sharedWith.filter(
      (c): boolean => Boolean(c.kind) && c.kind !== 'component-slot',
    );
    return { slotConsumers, otherReferences };
  }
</script>

<div class="data-tab">
  {#if dataSlots.length > 0}
    <div class="slot-list">
      {#each dataSlots as slot (`${slot.slot}:${slot.dataSourceId}`)}
        {@const { slotConsumers, otherReferences } = splitSharedConsumers(slot)}
        <div class="slot-row">
          <div class="slot-copy">
            <span class="slot-label" title={`数据源：${slot.dataSourceId}`}>{slot.slotLabel}</span>
            {#if slotConsumers.length > 0}
              <span
                class="shared-note"
                title={slotConsumers.map((c): string => c.title).join('、')}
              >共用（{slotConsumers.length + 1}）</span>
            {/if}
            {#if otherReferences.length > 0}
              <span
                class="shared-note"
                title={otherReferences.map((c): string => c.title).join('、')}
              >其他引用（{otherReferences.length}）</span>
            {/if}
          </div>
          {#if onOpenDataStudio}
            <button
              type="button"
              class="slot-action"
              disabled={busy}
              onclick={(): void => onOpenDataStudio?.(slot)}
            >配置数据</button>
          {/if}
        </div>
      {/each}
    </div>
  {:else if dataSourceId}
    <div class="slot-row">
      <span class="slot-label" title={dataSourceId}>已关联页面数据源</span>
    </div>
  {/if}

  {#if componentType === 'iocHeader' && dateDraft && onApplyDraft}
    <IocHeaderEditor
      draft={dateDraft}
      locator={selected}
      section="controls"
      {busy}
      {onApplyDraft}
      {onSelectLocator}
      {onMoveChild}
      {onDeleteChild}
    />
  {/if}

  {#if componentType === 'reportHeader' && dateDraft && onDateEdit}
    <ReportDateProperties draft={dateDraft} locator={selected} {busy} onEdit={onDateEdit} />
  {/if}

  {#if dataControls.length > 0 && dateDraft && onApplyDraft}
    <div class="structure-block">
      <CompiledFieldControls controls={dataControls} {busy} onCommit={onCommitField} />
    </div>
  {/if}

  {#if componentType === 'table' && dateDraft && onApplyDraft}
    <div class="structure-block">
      <TableColumnsEditor draft={dateDraft} locator={selected} {busy} {onApplyDraft} />
    </div>
  {/if}

  {#if componentType === 'keyValuePanel' && dateDraft && onApplyDraft}
    <div class="structure-block">
      <KeyValueItemsEditor
        draft={dateDraft}
        locator={selected}
        {fieldRows}
        {busy}
        {onApplyDraft}
      />
    </div>
  {/if}

  {#if componentType === 'categoryBreakdown' && dateDraft && onApplyDraft}
    <div class="structure-block">
      <CategoryBreakdownColumnsEditor
        draft={dateDraft}
        locator={selected}
        {fieldRows}
        {busy}
        {onApplyDraft}
      />
    </div>
  {/if}

  {#if isSeriesChart && onPropertyEdit}
    <div class="structure-block">
      <ChartSeriesEditor
        {componentType}
        controls={properties}
        draft={dateDraft}
        locator={selected}
        {busy}
        onEdit={onPropertyEdit}
        {onApplyDraft}
      />
    </div>
  {/if}

  {#if isSingleValueChart && chartValueOnlyControls.length > 0 && onPropertyEdit}
    <div class="structure-block">
      <ComponentProperties
        {componentType}
        controls={chartValueOnlyControls}
        {filters}
        {busy}
        hideConditions
        onEdit={onPropertyEdit}
      />
    </div>
  {/if}

  {#if componentType === 'metricCard' && onPropertyEdit}
    <div class="structure-block">
      <MetricRowsEditor
        controls={properties}
        draft={dateDraft}
        locator={selected}
        {busy}
        onEdit={onPropertyEdit}
        {onApplyDraft}
      />
    </div>
  {/if}

  {#if fieldRows.length > 0 && !hasDedicatedStructure}
    <div class="structure-block">
      <div class="field-caption">可用字段（{fieldRows.length}）</div>
      <div class="field-chips">
        {#each fieldRows as row (row.fieldId)}
          <span class="field-chip" class:measure={row.role === 'measure'}>{row.label}</span>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .data-tab {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .slot-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .slot-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 30px;
  }
  .slot-copy {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .slot-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text, #191919);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .shared-note {
    flex: none;
    font-size: 11px;
    color: var(--tv-color-warn-text, #a64d00);
  }
  .slot-action {
    flex: none;
    border: 0;
    background: transparent;
    padding: 4px 2px;
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-bg-active-control, #1476ff);
    cursor: pointer;
  }
  .slot-action:hover:not(:disabled) {
    text-decoration: underline;
  }
  .slot-action:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .structure-block {
    padding-top: 12px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .field-caption {
    margin-bottom: 8px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .field-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .field-chip {
    padding: 2px 7px;
    border-radius: 4px;
    background: rgba(25, 25, 25, 0.045);
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
  }
  .field-chip.measure {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    color: var(--tv-color-bg-active-control, #1476ff);
  }
</style>
