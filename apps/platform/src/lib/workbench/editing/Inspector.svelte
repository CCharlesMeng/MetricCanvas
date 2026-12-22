<script lang="ts">
  import { Select } from '@metriccanvas/ui';
  import type { AuthoringIntent } from '@metriccanvas/metric-canvas/types';
  import { componentDataSlots, type ComponentDataSlotInfo } from '../data-studio/data-source-studio';
  import type { PageComponentView, WorkbenchPageViewModel } from '../transient-page';
  import ComponentProperties from './ComponentProperties.svelte';
  import InspectorDataTab from './InspectorDataTab.svelte';
  import InspectorStyleTab from './InspectorStyleTab.svelte';
  import ReportDateProperties from './ReportDateProperties.svelte';
  import {
    editorSpecOf,
    hasDynamicComponentTitle,
    hasLegacyRootHeader,
  } from './component-editor-registry';
  import { componentListMove } from './component-list-order';
  import type { ComponentCandidate } from './component-selection';
  import type { ConditionFilter } from './condition-editor';
  import {
    readCanvasComponentProps,
    type CanvasAuthoringDraft,
    type ComponentLocator,
    type DocumentEditResult,
  } from './document-edit';
  import { presentationControls, type PropertyControl, type PropertyEdit } from './property-edit';
  import type { ReportDateEdit } from './report-date-edit';
  import {
    applySchemaScalarEdit,
    inspectComponentSchema,
    migrateLegacyHeaderInDraft,
    projectInspectorScalars,
  } from './schema-editor';

  /**
   * 检查器（A+B+C 极简双栏分页设计）：
   * - 顶部紧凑范围切换（组件配置 / 页面属性），选中组件后就地编辑标题；
   * - 极简双分页「样式 · 数据（页头为控件）」，零手风琴嵌套，复杂子项单层钻取；
   * - 20 类组件能力与隐藏字段由 `COMPONENT_EDITOR_REGISTRY` 编译期穷尽驱动。
   */
  const {
    pageModel,
    selected,
    selectedView,
    selectedSpan = null,
    selectedColumnCount = 12,
    candidates,
    fieldRows,
    busy = false,
    onSelectType,
    onSelectComponent,
    onMoveComponent,
    onEdit,
    properties = [],
    onPropertyEdit,
    dateDraft,
    onDateEdit,
    onClearSelection,
    onApplyDraft,
    onOpenDataStudio,
  }: {
    onClearSelection?: () => void;
    onApplyDraft?: (result: DocumentEditResult) => void;
    onOpenDataStudio?: (slot: ComponentDataSlotInfo) => void;
    dateDraft?: CanvasAuthoringDraft | null;
    onDateEdit?: (edit: ReportDateEdit) => void;
    pageModel: WorkbenchPageViewModel | null;
    selected: ComponentLocator | null;
    selectedView: PageComponentView | null;
    selectedSpan?: number | null;
    selectedColumnCount?: number;
    candidates: ComponentCandidate[];
    fieldRows: Array<{ fieldId: string; label: string; role: string; type: string }>;
    busy?: boolean;
    onSelectType: (type: ComponentCandidate['type']) => void;
    onSelectComponent: (componentId: string) => void;
    onMoveComponent?: (intent: Extract<AuthoringIntent, { type: 'move_component' }>) => void;
    onEdit: (edit: { title?: string; span?: number }) => void;
    properties?: PropertyControl[];
    onPropertyEdit?: (edit: PropertyEdit) => string | void;
  } = $props();

  let scope = $state<'component' | 'page'>('component');
  let activeTab = $state<'style' | 'data'>('style');
  let titleDraft = $state('');
  let previousSelection: string | undefined;

  $effect((): void => {
    const componentId = selected?.componentId;
    if (componentId && componentId !== previousSelection) {
      scope = 'component';
      activeTab = 'style';
    }
    previousSelection = componentId;
  });

  $effect((): void => {
    titleDraft = selectedView?.title ?? '';
  });

  const filters = $derived((dateDraft?.pageDocument.filters ?? []) as ConditionFilter[]);
  const dataSlots = $derived(componentDataSlots(dateDraft ?? null, selected));
  const selectedRawProps = $derived(
    dateDraft && selected ? readCanvasComponentProps(dateDraft, selected) : null,
  );
  const spec = $derived(selectedView ? editorSpecOf(selectedView.componentType) : null);
  const showTitleInput = $derived(spec ? spec.titleAccess !== 'none' : true);
  const dynamicTitle = $derived(
    selectedView ? hasDynamicComponentTitle(selectedView.componentType, selectedRawProps) : false,
  );
  const schemaInspection = $derived(
    selectedView ? inspectComponentSchema(selectedView.componentType, selectedRawProps) : null,
  );
  const coveredSchemaKeys = $derived.by((): Set<string> => {
    const keys = new Set(properties.map((p): string => p.id));
    if (keys.has('chart-empty')) {
      keys.add('emptyBehavior');
    }
    return keys;
  });
  const extraSchemaScalars = $derived(
    selectedView
      ? projectInspectorScalars(selectedView.componentType, selectedRawProps, coveredSchemaKeys)
      : [],
  );
  const conditionControls = $derived(
    properties.filter((p): boolean => p.target.kind === 'presentation'),
  );
  const dataTabLabel = $derived.by((): '数据' | '控件' | null => {
    if (!selectedView) {
      return null;
    }
    if (spec?.dataTabLabel) {
      return spec.dataTabLabel;
    }
    return dataSlots.length > 0 || selectedView.dataSourceId ? '数据' : null;
  });
  const legacyHeaderDetected = $derived(hasLegacyRootHeader(dateDraft?.canvasDocument ?? null));

  $effect((): void => {
    if (activeTab === 'data' && dataTabLabel === null) {
      activeTab = 'style';
    }
  });

  let draggingId = $state<string | null>(null);
  let dropTarget = $state<{ componentId: string; after: boolean } | null>(null);
  let orderList = $state<HTMLUListElement | null>(null);
  let dragSession: { componentId: string; pointerId: number; x: number; y: number } | null = null;
  let suppressClick = false;
  $effect((): void => {
    if (busy) {
      clearListDrag();
    }
  });

  function clearListDrag(): void {
    dragSession = null;
    draggingId = null;
    dropTarget = null;
  }

  function startListDrag(event: PointerEvent, componentId: string): void {
    suppressClick = false;
    if (busy || !onMoveComponent || !dateDraft || event.button !== 0) {
      return;
    }
    dragSession = { componentId, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  interface ListDropIntent {
    intent: Extract<AuthoringIntent, { type: 'move_component' }>;
    target: { componentId: string; after: boolean };
  }

  function listDropIntent(event: PointerEvent): ListDropIntent | null {
    if (busy || !draggingId || !dateDraft) {
      return null;
    }
    const element = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest('[data-order-component]');
    if (!(element instanceof HTMLElement) || !orderList?.contains(element)) {
      return null;
    }
    const componentId = element.dataset.orderComponent;
    if (componentId === undefined) {
      return null;
    }
    const bounds = element.getBoundingClientRect();
    const after = event.clientY >= bounds.top + bounds.height / 2;
    const intent = componentListMove(dateDraft.authoringSections, draggingId, componentId, after);
    return intent ? { intent, target: { componentId, after } } : null;
  }

  function overListItem(event: PointerEvent): void {
    if (!dragSession || event.pointerId !== dragSession.pointerId) {
      return;
    }
    if (!draggingId && Math.hypot(event.clientX - dragSession.x, event.clientY - dragSession.y) < 6) {
      return;
    }
    draggingId = dragSession.componentId;
    suppressClick = true;
    event.preventDefault();
    dropTarget = listDropIntent(event)?.target ?? null;
    scrollListEdge(event);
  }

  function scrollListEdge(event: PointerEvent): void {
    const container = orderList?.closest('.inspector-content');
    if (!(container instanceof HTMLElement)) {
      return;
    }
    const bounds = container.getBoundingClientRect();
    if (event.clientY < bounds.top + 40) {
      container.scrollTop -= 16;
      return;
    }
    if (event.clientY > bounds.bottom - 40) {
      container.scrollTop += 16;
    }
  }

  function dropListItem(event: PointerEvent): void {
    if (!dragSession || event.pointerId !== dragSession.pointerId) {
      return;
    }
    const drop = listDropIntent(event);
    clearListDrag();
    if (drop) {
      onMoveComponent?.(drop.intent);
    }
  }

  function selectListItem(event: MouseEvent, componentId: string): void {
    if (suppressClick && event.detail > 0) {
      return;
    }
    onSelectComponent(componentId);
  }

  function commitInlineTitle(): void {
    if (busy || !selectedView || !showTitleInput) {
      return;
    }
    const current = selectedView.title ?? '';
    if (titleDraft !== current) {
      onEdit({ title: titleDraft });
    }
  }

  function handleTitleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitInlineTitle();
      (event.currentTarget as HTMLInputElement).blur();
    } else if (event.key === 'Escape') {
      titleDraft = selectedView?.title ?? '';
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function commitSchemaScalar(key: string, value: unknown): void {
    if (!dateDraft || !selected || !onApplyDraft) {
      return;
    }
    onApplyDraft(applySchemaScalarEdit(dateDraft, selected, key, value));
  }

  function handleMigrateLegacyHeader(): void {
    if (!dateDraft || !onApplyDraft || busy) {
      return;
    }
    onApplyDraft(migrateLegacyHeaderInDraft(dateDraft));
  }
</script>

<aside class="inspector">
  <header class="inspector-top">
    <div class="scope-bar">
      <div class="scope-seg" role="group" aria-label="配置范围">
        <button
          type="button"
          class:active={scope === 'component'}
          aria-pressed={scope === 'component'}
          onclick={(): void => {
            scope = 'component';
          }}
        >组件配置</button>
        <button
          type="button"
          class:active={scope === 'page'}
          aria-pressed={scope === 'page'}
          onclick={(): void => {
            scope = 'page';
          }}
        >页面属性</button>
      </div>
      {#if scope === 'component' && selected && pageModel}
        <button type="button" class="outline-back" disabled={busy} onclick={onClearSelection}>
          全部组件
        </button>
      {:else if pageModel}
        <span class="count-pill">{pageModel.components.length}</span>
      {/if}
    </div>

    {#if scope === 'component' && selected && selectedView && pageModel}
      <div class="component-head">
        <div class="type-switch-row">
          <span class="type-tag">{selectedView.componentLabel}</span>
          <div class="compact-switch">
            <Select
              label="切换组件"
              value={selected.componentId}
              disabled={busy}
              options={pageModel.components.map((component): { value: string; label: string } => ({
                value: component.componentId,
                label: component.title ?? component.componentLabel,
              }))}
              onchange={onSelectComponent}
            />
          </div>
        </div>

        {#if showTitleInput}
          <div class="inline-title-wrap">
            <input
              type="text"
              class="inline-title"
              aria-label="组件标题"
              placeholder={dynamicTitle ? '已绑定动态标题（输入将转为固定标题）' : '留空使用默认标题'}
              disabled={busy}
              bind:value={titleDraft}
              onblur={commitInlineTitle}
              onkeydown={handleTitleKeydown}
            />
            {#if dynamicTitle}
              <span class="dynamic-note">当前标题包含动态引用</span>
            {/if}
          </div>
        {/if}

        {#if dataTabLabel}
          <div class="view-tabs" role="tablist" aria-label="组件配置分页">
            <button
              type="button"
              role="tab"
              class:active={activeTab === 'style'}
              aria-selected={activeTab === 'style'}
              onclick={(): void => {
                activeTab = 'style';
              }}
            >样式</button>
            <button
              type="button"
              role="tab"
              class:active={activeTab === 'data'}
              aria-selected={activeTab === 'data'}
              onclick={(): void => {
                activeTab = 'data';
              }}
            >{dataTabLabel}</button>
          </div>
        {/if}
      </div>
    {/if}
  </header>

  <div class="inspector-content">
    {#if scope === 'page'}
      <div class="panel">
        {#if legacyHeaderDetected && onApplyDraft}
          <div class="legacy-banner">
            <b>检测到旧版根级页头</b>
            <p>当前页头声明在文档根级，画布中无法直接选中编辑。迁移为规范页头组件后即可可视化配置标题与控件。</p>
            <button
              type="button"
              class="migrate-btn"
              disabled={busy}
              onclick={handleMigrateLegacyHeader}
            >一键迁移为可编辑页头</button>
          </div>
        {/if}
        {#if dateDraft && onPropertyEdit}
          <ComponentProperties
            controls={presentationControls(dateDraft)}
            {filters}
            {busy}
            onEdit={onPropertyEdit}
          />
        {/if}
        {#if dateDraft?.pageDocument.layout === 'dashboard' && onDateEdit}
          <ReportDateProperties draft={dateDraft} locator={null} {busy} onEdit={onDateEdit} />
        {:else if !legacyHeaderDetected}
          <div class="empty-state">
            <b>页面属性</b>
            <p>页面标题可在顶部修改，保存后生效。</p>
          </div>
        {/if}
      </div>
    {:else if !pageModel}
      <div class="panel">
        <p class="hint">页面就绪后可配置组件。</p>
      </div>
    {:else if selected && selectedView}
      <div class="panel">
        {#if activeTab === 'data' && dataTabLabel}
          <InspectorDataTab
            componentType={selectedView.componentType}
            dataSourceId={selectedView.dataSourceId}
            {dataSlots}
            {fieldRows}
            dateDraft={dateDraft ?? null}
            {selected}
            {properties}
            {filters}
            {busy}
            {onOpenDataStudio}
            {onApplyDraft}
            {onPropertyEdit}
            {onDateEdit}
          />
        {:else}
          <InspectorStyleTab
            {spec}
            componentType={selectedView.componentType}
            dateDraft={dateDraft ?? null}
            {selected}
            {selectedSpan}
            {selectedColumnCount}
            {candidates}
            {properties}
            extraScalars={extraSchemaScalars}
            {conditionControls}
            complexFallbacks={schemaInspection?.complexFallbacks ?? []}
            {filters}
            {busy}
            {onSelectType}
            {onEdit}
            {onPropertyEdit}
            {onApplyDraft}
            onCommitScalar={commitSchemaScalar}
          />
        {/if}
      </div>
    {:else}
      <div class="panel">
        <div class="list-heading">
          <h5>页面组件</h5>
          <span>{pageModel.components.length}</span>
        </div>
        <ul class="mlist" bind:this={orderList}>
          {#each pageModel.components as component (component.componentId)}
            <li>
              <button
                type="button"
                class="component-entry"
                disabled={busy}
                draggable="false"
                data-order-component={component.componentId}
                class:dragging={draggingId === component.componentId}
                class:drop-before={dropTarget?.componentId === component.componentId && !dropTarget.after}
                class:drop-after={dropTarget?.componentId === component.componentId && dropTarget.after}
                onpointerdown={(event): void => startListDrag(event, component.componentId)}
                onpointermove={overListItem}
                onpointerup={dropListItem}
                onpointercancel={clearListDrag}
                onlostpointercapture={clearListDrag}
                onclick={(event): void => selectListItem(event, component.componentId)}
              >
                <span class="entry-dot" aria-hidden="true"></span>
                <span class="entry-copy">
                  <b>{component.title ?? component.componentLabel}</b>
                  <small>{component.componentLabel}</small>
                </span>
                <span class="entry-arrow" aria-hidden="true">›</span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</aside>

<style>
  .inspector {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    background: var(--surface, #ffffff);
    border-left: 1px solid var(--line, #f0f0f0);
  }
  /* Minimal borderless filled form feel scoped strictly to Inspector */
  .inspector :global(.mc-ui-input-box),
  .inspector :global(.mc-ui-select-trigger) {
    border-color: transparent;
    background: rgba(25, 25, 25, 0.045);
    border-radius: 6px;
    min-height: 30px;
  }
  .inspector :global(.mc-ui-input-box:hover),
  .inspector :global(.mc-ui-select-trigger:hover) {
    background: rgba(25, 25, 25, 0.07);
  }
  .inspector :global(.mc-ui-input-box:focus-within),
  .inspector :global(.mc-ui-select-trigger:focus-visible) {
    background: var(--surface, #ffffff);
    border-color: var(--tv-color-bg-active-control, #1476ff);
  }
  .inspector-top {
    flex: none;
    padding: 12px 18px 0;
    border-bottom: 1px solid var(--line, #f0f0f0);
  }
  .scope-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 10px;
  }
  .scope-seg {
    display: inline-grid;
    grid-auto-flow: column;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: rgba(25, 25, 25, 0.05);
  }
  .scope-seg button {
    height: 24px;
    padding: 0 10px;
    border: 0;
    border-radius: 4.5px;
    background: transparent;
    font: inherit;
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
    cursor: pointer;
  }
  .scope-seg button.active {
    background: var(--surface, #ffffff);
    color: var(--tv-color-text, #191919);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .outline-back {
    border: 0;
    background: transparent;
    padding: 2px 0;
    font: inherit;
    font-size: 12px;
    color: var(--tv-color-text-weaken, #808080);
    cursor: pointer;
  }
  .outline-back:hover:not(:disabled) {
    color: var(--tv-color-text, #191919);
  }
  .count-pill {
    font-size: 12px;
    color: var(--tv-color-text-weaken, #808080);
    font-variant-numeric: tabular-nums;
  }
  .component-head {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .type-switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .type-tag {
    flex: none;
    font-size: 12px;
    color: var(--tv-color-text-weaken, #808080);
  }
  .compact-switch {
    flex: 1;
    min-width: 0;
    max-width: 176px;
  }
  .inline-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: 4px;
  }
  .inline-title {
    width: calc(100% + 12px);
    margin: 0 -6px;
    padding: 4px 6px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--tv-color-text, #191919);
    outline: none;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .inline-title:hover:not(:disabled) {
    background: rgba(25, 25, 25, 0.045);
  }
  .inline-title:focus {
    background: var(--surface, #ffffff);
    border-color: var(--tv-color-bg-active-control, #1476ff);
  }
  .inline-title::placeholder {
    color: var(--tv-color-text-weaken, #808080);
    font-weight: 400;
  }
  .dynamic-note {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
  }
  .view-tabs {
    display: flex;
    gap: 20px;
    margin-top: 2px;
  }
  .view-tabs button {
    padding: 0 0 9px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font: inherit;
    font-size: 12px;
    color: var(--tv-color-text-weaken, #808080);
    cursor: pointer;
    transition: color 0.14s ease, border-color 0.14s ease;
  }
  .view-tabs button:hover {
    color: var(--tv-color-text, #191919);
  }
  .view-tabs button.active {
    border-bottom-color: var(--tv-color-text, #191919);
    color: var(--tv-color-text, #191919);
    font-weight: 600;
  }
  .inspector-content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 18px 20px;
  }
  .list-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: var(--tv-color-text-weaken, #808080);
  }
  h5 {
    margin: 0;
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text-weaken, #808080);
  }
  .mlist {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .component-entry {
    display: flex;
    align-items: center;
    gap: 10px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 8px;
    text-align: left;
    border: 0;
    background: transparent;
    border-radius: 6px;
    color: var(--tv-color-text, #191919);
    font: inherit;
    cursor: grab;
    touch-action: none;
    user-select: none;
    transition: background 0.12s ease;
  }
  .component-entry:hover:not(:disabled) {
    background: rgba(25, 25, 25, 0.045);
  }
  .component-entry.dragging {
    opacity: 0.45;
    cursor: grabbing;
  }
  .component-entry.drop-before {
    box-shadow: 0 -2px 0 var(--tv-color-bg-active-control, #1476ff);
  }
  .component-entry.drop-after {
    box-shadow: 0 2px 0 var(--tv-color-bg-active-control, #1476ff);
  }
  .entry-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: rgba(25, 25, 25, 0.22);
    flex: none;
  }
  .entry-copy {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .entry-copy b {
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text, #191919);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entry-copy small {
    flex: none;
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
  }
  .entry-arrow {
    color: var(--tv-color-text-weaken, #808080);
    flex: none;
  }
  .legacy-banner {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border: 1px solid var(--warn-line, #fcd5a4);
    border-radius: 8px;
    background: var(--warn-bg, #ffebd1);
    font-size: 12px;
    color: var(--tv-color-text, #191919);
  }
  .legacy-banner p {
    margin: 0;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.5;
  }
  .migrate-btn {
    align-self: flex-start;
    padding: 6px 12px;
    border: 0;
    border-radius: 6px;
    background: var(--tv-color-text, #191919);
    color: var(--tv-color-text-inverse, #ffffff);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .hint {
    margin: 0;
    color: var(--tv-color-text-weaken, #808080);
    font-size: 12px;
    line-height: 1.6;
  }
  .empty-state {
    padding: 8px 0;
    color: var(--tv-color-text-secondary, #595959);
    font-size: 12px;
    line-height: 1.6;
  }
  .empty-state b {
    color: var(--tv-color-text, #191919);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  button:focus-visible {
    outline: 2px solid var(--tv-color-bg-active-control, #1476ff);
    outline-offset: 2px;
  }
</style>
