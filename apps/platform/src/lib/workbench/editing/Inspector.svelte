<script lang="ts">
  import { Input, Select } from '@metriccanvas/ui';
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
    editSectionTitle,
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
   * 检查器（双栏分页设计）：
   * - 顶部显示面板标题与范围切换（组件配置 / 页面属性），选中组件后明确提供带标签的「组件标题」编辑框；
   * - 页面属性支持直接编辑页面标题与各内容分区标题；
   * - 组件配置采用双分页「样式 · 数据（页头为控件）」，按清晰小节分组，复杂子项单层钻取。
   */
  const {
    pageModel,
    selected,
    selectedView,
    selectedSpan = null,
    selectedColumnCount = 12,
    pageTitle = '',
    pageDisplayTitle = '',
    pageTitleIsBound = false,
    candidates,
    fieldRows,
    busy = false,
    onSelectType,
    onSelectComponent,
    onMoveComponent,
    onEdit,
    onEditPageTitle,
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
    pageTitle?: string;
    pageDisplayTitle?: string;
    pageTitleIsBound?: boolean;
    candidates: ComponentCandidate[];
    fieldRows: Array<{ fieldId: string; label: string; role: string; type: string }>;
    busy?: boolean;
    onSelectType: (type: ComponentCandidate['type']) => void;
    onSelectComponent: (componentId: string) => void;
    onMoveComponent?: (intent: Extract<AuthoringIntent, { type: 'move_component' }>) => void;
    onEdit: (edit: { title?: string; span?: number }) => void;
    onEditPageTitle?: (title: string) => void;
    properties?: PropertyControl[];
    onPropertyEdit?: (edit: PropertyEdit) => string | void;
  } = $props();

  let scope = $state<'component' | 'page'>('component');
  let activeTab = $state<'style' | 'data'>('style');
  let titleDraft = $state('');
  let pageTitleDraft = $state('');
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

  $effect((): void => {
    pageTitleDraft = pageTitle;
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
  const editableSections = $derived.by(
    (): Array<{
      id: string;
      index: number;
      title: string;
      dynamic: boolean;
      componentCount: number;
    }> => {
      if (!dateDraft) {
        return [];
      }
      const headerOnlyIds = new Set<string>();
      const rawSections = Array.isArray(dateDraft.canvasDocument.sections)
        ? (dateDraft.canvasDocument.sections as Array<Record<string, unknown>>)
        : [];
      for (const sec of rawSections) {
        const comps = Array.isArray(sec.components)
          ? (sec.components as Array<Record<string, unknown>>)
          : [];
        if (
          comps.length === 1 &&
          comps[0]?.type === 'iocHeader' &&
          sec.title === undefined &&
          typeof sec.id === 'string'
        ) {
          headerOnlyIds.add(sec.id);
        }
      }
      return dateDraft.authoringSections
        .filter((sec): boolean => !headerOnlyIds.has(sec.id))
        .map((sec, idx) => ({
          id: sec.id,
          index: idx + 1,
          title: typeof sec.title === 'string' ? sec.title : '',
          dynamic: sec.title !== undefined && typeof sec.title !== 'string',
          componentCount: sec.componentIds.length,
        }));
    },
  );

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

  function commitPageTitle(): void {
    if (busy || !onEditPageTitle) {
      return;
    }
    if (pageTitleDraft !== pageTitle) {
      onEditPageTitle(pageTitleDraft);
    }
  }

  function commitSectionTitle(sectionId: string, nextTitle: string): void {
    if (busy || !dateDraft || !onApplyDraft) {
      return;
    }
    onApplyDraft(editSectionTitle(dateDraft, sectionId, nextTitle));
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
    <div class="inspector-heading">
      <b>页面配置</b>
      {#if scope === 'component' && selected && pageModel}
        <button type="button" class="outline-back" disabled={busy} onclick={onClearSelection}>
          ‹ 全部组件
        </button>
      {:else if pageModel}
        <span class="count-pill">{pageModel.components.length} 个组件</span>
      {/if}
    </div>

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

    {#if scope === 'component' && selected && selectedView && pageModel}
      <div class="component-head">
        <div class="type-switch-row">
          <span class="type-badge">{selectedView.componentLabel}</span>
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
          <form
            class="title-field"
            onsubmit={(event): void => {
              event.preventDefault();
              commitInlineTitle();
            }}
          >
            <div class="field-head">
              <span class="field-label">
                {selectedView.componentType === 'iocHeader' ? '页头标题' : '组件标题'}
              </span>
              {#if dynamicTitle}
                <span class="dynamic-pill">动态引用</span>
              {/if}
            </div>
            <Input
              label="组件标题"
              value={titleDraft}
              placeholder={dynamicTitle ? '已绑定动态标题（输入将转为固定标题）' : '留空使用默认标题'}
              disabled={busy}
              oninput={(val): void => {
                titleDraft = val;
              }}
              oncommit={(val): void => {
                titleDraft = val;
                commitInlineTitle();
              }}
            />
            {#if dynamicTitle}
              <span class="dynamic-note">当前标题包含动态引用，输入后将转为固定标题</span>
            {/if}
          </form>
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
        {#if dateDraft && onEditPageTitle}
          <section class="group-section" aria-label="页面基础信息">
            <h5 class="section-title">基础信息</h5>
            <form
              class="field-group"
              onsubmit={(event): void => {
                event.preventDefault();
                commitPageTitle();
              }}
            >
              <div class="field-head">
                <span class="field-label">页面标题</span>
                {#if pageTitleIsBound}
                  <span class="dynamic-pill">动态引用</span>
                {/if}
              </div>
              <Input
                label="页面主标题"
                value={pageTitleDraft}
                placeholder={pageTitleIsBound
                  ? '已绑定动态标题（输入将转为固定标题）'
                  : pageDisplayTitle || '输入页面标题'}
                disabled={busy}
                oninput={(val): void => {
                  pageTitleDraft = val;
                }}
                oncommit={(val): void => {
                  pageTitleDraft = val;
                  commitPageTitle();
                }}
              />
              {#if pageTitleIsBound}
                <span class="dynamic-note">当前页面标题包含动态引用，输入后将转为固定标题</span>
              {/if}
            </form>
          </section>
        {/if}

        {#if editableSections.length > 0 && dateDraft && onApplyDraft}
          <section class="group-section" aria-label="内容分区标题">
            <h5 class="section-title">分区标题</h5>
            {#each editableSections as section (section.id)}
              <div class="field-group">
                <div class="field-head">
                  <span class="field-label">分区 {section.index}（{section.componentCount} 个组件）</span>
                  {#if section.dynamic}
                    <span class="dynamic-pill">动态引用</span>
                  {/if}
                </div>
                <Input
                  label={`分区 ${section.index} 标题`}
                  value={section.title}
                  placeholder={section.dynamic ? '已绑定动态分区标题' : '留空不显示分区标题'}
                  disabled={busy}
                  oncommit={(val): void => commitSectionTitle(section.id, val)}
                />
              </div>
            {/each}
          </section>
        {/if}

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
        {:else if !legacyHeaderDetected && !onEditPageTitle}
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
    /* Compact, legible TinyVue form overrides scoped strictly to Inspector */
    --tv-Input-height: 30px;
    --tv-Input-font-size: 12px;
    --tv-Input-border-radius: 6px;
    --tv-Input-bg-color: #f6f7f9;
    --tv-Input-border-color: #e2e5ea;
    --tv-Input-hover-border-color: #c2c8d1;
    --tv-Input-active-border-color: #1476ff;
    --tv-Select-height: 30px;
    --tv-Select-font-size: 12px;
    --tv-Select-border-radius: 6px;
  }
  .inspector :global(.mc-ui-input__inner),
  .inspector :global(.mc-ui-textarea__inner) {
    font-size: 12px;
    background: #f6f7f9;
    border-color: #e2e5ea;
    border-radius: 6px;
    transition: background-color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
  }
  .inspector :global(.mc-ui-input__inner) {
    height: 30px;
    line-height: 28px;
    padding-inline: 9px;
  }
  .inspector :global(.mc-ui-select .selection-trigger.mc-ui-input__inner) {
    padding-right: 28px;
  }
  .inspector :global(.mc-ui-input__inner:hover:not(:disabled)),
  .inspector :global(.mc-ui-textarea__inner:hover:not(:disabled)) {
    background: #f0f2f5;
    border-color: #c2c8d1;
  }
  .inspector :global(.mc-ui-input__inner:focus),
  .inspector :global(.mc-ui-input__inner:focus-visible),
  .inspector :global(.mc-ui-textarea__inner:focus) {
    background: var(--surface, #ffffff);
    border-color: var(--tv-color-bg-active-control, #1476ff);
    box-shadow: 0 0 0 2px rgba(20, 118, 255, 0.12);
  }
  .inspector-top {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 16px 10px;
    border-bottom: 1px solid var(--line, #f0f0f0);
  }
  .inspector-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .inspector-heading b {
    font-size: 13px;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .scope-seg {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: #f2f3f5;
  }
  .scope-seg button {
    height: 26px;
    padding: 0 10px;
    border: 0;
    border-radius: 4.5px;
    background: transparent;
    font: inherit;
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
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
    color: var(--tv-color-bg-active-control, #1476ff);
    cursor: pointer;
  }
  .outline-back:hover:not(:disabled) {
    text-decoration: underline;
  }
  .count-pill {
    font-size: 12px;
    color: var(--tv-color-text-weaken, #808080);
    font-variant-numeric: tabular-nums;
  }
  .component-head {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 2px;
  }
  .type-switch-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .type-badge {
    flex: none;
    padding: 2px 7px;
    border-radius: 4px;
    background: #eef4ff;
    color: #1476ff;
    font-size: 11px;
    font-weight: 500;
    line-height: 18px;
  }
  .compact-switch {
    flex: 1;
    min-width: 0;
  }
  .title-field,
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin: 0;
  }
  .field-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .field-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
  .dynamic-pill {
    flex: none;
    padding: 1px 6px;
    border-radius: 4px;
    background: #fff4e8;
    color: #a64d00;
    font-size: 11px;
    line-height: 16px;
  }
  .dynamic-note {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.4;
  }
  .view-tabs {
    display: flex;
    gap: 20px;
    margin: 2px 0 -10px;
  }
  .view-tabs button {
    padding: 2px 0 9px;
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
    gap: 14px;
    padding: 14px 16px 20px;
  }
  .group-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .section-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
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
    font-weight: 600;
    color: var(--tv-color-text, #191919);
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
    width: calc(100% + 12px);
    margin: 0 -6px;
    padding: 8px 6px;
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
    background: #f4f5f7;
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
