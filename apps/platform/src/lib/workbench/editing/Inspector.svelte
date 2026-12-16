<script lang="ts">
  import { presentationControls } from './property-edit';
  import ToolAction from '../../ToolAction.svelte';
  import { Button, Collapse, CollapseItem, Input, Select, Switch } from '@metriccanvas/ui';
  import ReportDateProperties from './ReportDateProperties.svelte';
  import TableColumnsEditor from './TableColumnsEditor.svelte';
  import IocHeaderEditor from './IocHeaderEditor.svelte';
  import ConditionProperties from './ConditionProperties.svelte';
  import { componentDataSlots, type ComponentDataSlotInfo } from '../data-studio/data-source-studio';
  import { applySchemaScalarEdit, inspectComponentSchema } from './schema-editor';
  import type { CanvasAuthoringDraft, DocumentEditResult } from './document-edit';
  import type { ReportDateEdit } from './report-date-edit';
  import ComponentProperties from './ComponentProperties.svelte';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  import type { ComponentCandidate } from './component-selection';
  import type { ComponentLocator } from './document-edit';
  import type { PageComponentView, WorkbenchPageViewModel } from '../transient-page';
  import type { AuthoringIntent } from '@metriccanvas/metric-canvas/types';
  import { componentListMove } from './component-list-order';
  import type { ConditionFilter } from './condition-editor';

  /**
   * 检查器(原型 ask-workbench.v2 右栏):选中画布组件后展示组件形态切换
   * (recommendComponents 唯一实现驱动:硬闸不满足置灰并附原因,推荐标星,
   * 浏览器局部构造)与数据绑定契约;未选中时是组件清单,点击与画布选中联动。
   */
  let {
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
    /** 选中组件的当前宽度；未选中为 null。 */
    selectedSpan?: number | null;
    /** 所属分区当前列轨数；缺省分区为 12。 */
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
  let tab = $state<'component' | 'page'>('component');
  let openGroups = $state<Array<string | number>>(['basic', 'data', 'style']);
  let previousSelection: string | undefined;
  $effect((): void => {
    const componentId = selected?.componentId;
    if (componentId && componentId !== previousSelection) {
      tab = 'component';
    }
    previousSelection = componentId;
  });
  function gcd(a: number, b: number): number {
    return b === 0 ? a : gcd(b, a % b);
  }
  function formatWidthPresetLabel(span: number, total: number): string {
    if (span >= total) {
      return '整行';
    }
    const d = gcd(span, total);
    return `${span / d}/${total / d}`;
  }
  const widthPresets = $derived([
    ...new Set([
      Math.max(1, Math.round(selectedColumnCount / 4)),
      Math.max(1, Math.round(selectedColumnCount / 3)),
      Math.max(1, Math.round(selectedColumnCount / 2)),
      selectedColumnCount,
    ]),
  ]);
  const filters = $derived((dateDraft?.pageDocument.filters ?? []) as ConditionFilter[]);
  const availableCandidates = $derived(candidates.filter((candidate): boolean => candidate.ok));
  const unavailableCandidates = $derived(candidates.filter((candidate): boolean => !candidate.ok));
  const currentCandidate = $derived(
    candidates.find((candidate): boolean => candidate.type === selectedView?.componentType),
  );
  const dataSlots = $derived(componentDataSlots(dateDraft ?? null, selected));
  const selectedRawProps = $derived.by((): Record<string, unknown> | null => {
    if (!dateDraft || !selected) {
      return null;
    }
    const sections = Array.isArray(dateDraft.canvasDocument.sections)
      ? dateDraft.canvasDocument.sections
      : [];
    const sec = sections.find(
      (s): s is Record<string, unknown> =>
        !!s && typeof s === 'object' && (s as Record<string, unknown>).id === selected.sectionId,
    );
    const comps = Array.isArray(sec?.components) ? sec.components : [];
    const comp = comps.find(
      (c): c is Record<string, unknown> =>
        !!c && typeof c === 'object' && (c as Record<string, unknown>).id === selected.componentId,
    );
    return comp?.props && typeof comp.props === 'object' && !Array.isArray(comp.props)
      ? (comp.props as Record<string, unknown>)
      : null;
  });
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
    (schemaInspection?.scalars ?? []).filter((item): boolean => !coveredSchemaKeys.has(item.key)),
  );
  const conditionControls = $derived(
    properties.filter((p): boolean => p.target.kind === 'presentation'),
  );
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

  type ListDropIntent = {
    intent: Extract<AuthoringIntent, { type: 'move_component' }>;
    target: { componentId: string; after: boolean };
  };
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
    const after = event.clientY >= bounds.top + (bounds.height / 2);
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
    } else if (event.clientY > bounds.bottom - 40) {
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
  function commitSchemaScalar(key: string, value: unknown): void {
    if (!dateDraft || !selected || !onApplyDraft) {
      return;
    }
    onApplyDraft(applySchemaScalarEdit(dateDraft, selected, key, value));
  }
</script>

<aside class="inspector">
  <header>
    <div class="inspector-heading"><b>页面配置</b><span>{pageModel?.components.length ?? 0} 个组件</span></div>
    <div class="panel-tabs" role="group" aria-label="配置范围">
      <button
        type="button"
        class:active={tab === 'component'}
        aria-pressed={tab === 'component'}
        onclick={(): string => tab = 'component'}
      >组件配置</button>
      <button type="button" class:active={tab === 'page'} aria-pressed={tab === 'page'} onclick={(): string => tab = 'page'}>页面属性</button>
    </div>
    {#if tab === 'component' && selected && pageModel}
      <div class="component-switch">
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
    {/if}
  </header>

  <div class="inspector-content">
  {#if tab === 'page'}
    <div class="panel">
      {#if dateDraft && onPropertyEdit}<ComponentProperties controls={presentationControls(dateDraft)} {filters} {busy} onEdit={onPropertyEdit}/>{/if}
      {#if dateDraft?.pageDocument.layout === 'dashboard' && onDateEdit}
        <ReportDateProperties draft={dateDraft} locator={null} {busy} onEdit={onDateEdit}/>
      {:else}
        <div class="empty-state"><b>页面属性</b><p>页面标题可在顶部修改，保存后生效。</p></div>
      {/if}
    </div>
  {:else if !pageModel}
    <div class="panel">
      <p class="hint">页面就绪后可配置组件。</p>
    </div>
  {:else if selected && selectedView}
    <div class="panel selected-panel">
      <div class="selection-header">
        <button type="button" class="back-link" disabled={busy} onclick={onClearSelection}>‹ 全部组件</button>
        <span class="selection-type">{selectedView.componentLabel}</span>
      </div>

      <Collapse compact bind:value={openGroups}>
        <CollapseItem name="basic" title="名称与宽度">
          <div class="group-body">
            {#if candidates.length}
              <label class="field">
                <span>展示形态</span>
                <Select
                  label="组件形态"
                  value={selectedView.componentType}
                  disabled={busy}
                  options={[
                    ...(currentCandidate && !currentCandidate.ok
                      ? [
                          {
                            value: currentCandidate.type,
                            label: `${currentCandidate.label} · 当前形态`,
                            disabled: true,
                          },
                        ]
                      : []),
                    ...availableCandidates.map((candidate): {value: ComponentCandidate['type'];label:string} => ({
                      value: candidate.type,
                      label: candidate.label + (candidate.recommended ? ' · 推荐' : ''),
                    })),
                  ]}
                  onchange={(value): void => {
                    const candidate = availableCandidates.find((item): boolean => item.type === value);
                    if (candidate) {
                      onSelectType(candidate.type);
                    }
                  }}
                />
              </label>
              {#if unavailableCandidates.length}
                <details class="muted-details"><summary>其他不可用形态（{unavailableCandidates.length}）</summary>
                  <ul>
                    {#each unavailableCandidates as candidate(candidate.type)}
                      <li><b>{candidate.label}</b>：{#each candidate.reasons as reason}{reason} {/each}</li>
                    {/each}
                  </ul>
                </details>
              {/if}
            {/if}

            <label class="field">
              <span>组件标题</span>
              <Input
                label="组件标题"
                value={selectedView.title ?? ''}
                placeholder="留空使用默认标题"
                disabled={busy}
                oncommit={(value): void => onEdit({ title: value })}
              />
            </label>

            {#if selectedSpan !== null}
              {@const currentSpan = selectedSpan}
              <div class="width-presets" role="group" aria-label="常用组件宽度">
                {#each widthPresets as span}
                  <button
                    type="button"
                    class:active={selectedSpan === span}
                    aria-pressed={selectedSpan === span}
                    disabled={busy}
                    onclick={(): void => onEdit({span})}
                  >{formatWidthPresetLabel(span, selectedColumnCount)}</button>
                {/each}
              </div>
              <div class="span-row">
                <span>微调列宽</span>
                <ToolAction
                  icon="minus"
                  iconOnly
                  ariaLabel="缩小组件"
                  disabled={busy || selectedSpan <= 1}
                  onclick={(): void => onEdit({ span: currentSpan - 1 })}
                />
                <b>{selectedSpan}/{selectedColumnCount}</b>
                <ToolAction
                  icon="plus"
                  iconOnly
                  ariaLabel="加宽组件"
                  disabled={busy || selectedSpan >= selectedColumnCount}
                  onclick={(): void => onEdit({ span: currentSpan + 1 })}
                />
              </div>
            {/if}
          </div>
        </CollapseItem>

        {#if dataSlots.length > 0 || selectedView.dataSourceId}
          <CollapseItem name="data" title="数据">
            <div class="group-body">
              {#if dataSlots.length > 0}
                {#each dataSlots as slot (`${slot.slot}:${slot.dataSourceId}`)}
                  <div class="data-slot-card">
                    <div class="data-slot-head">
                      <span class="data-slot-label" title={`数据源：${slot.dataSourceId}`}>{slot.slotLabel}</span>
                      {#if slot.sharedWith.length > 0}
                        <span class="shared-pill">共用（{slot.sharedWith.length + 1}）</span>
                      {/if}
                    </div>
                    {#if onOpenDataStudio}
                      <Button variant="primary" disabled={busy} onclick={(): void => onOpenDataStudio?.(slot)}>配置数据</Button>
                    {/if}
                  </div>
                {/each}
              {:else if selectedView.dataSourceId}
                <span class="hint" title={selectedView.dataSourceId}>已关联页面数据源</span>
              {/if}

              {#if fieldRows.length > 0}
                <div class="field-chips">
                  {#each fieldRows as row (row.fieldId)}
                    <span class="field-chip" class:measure={row.role === 'measure'}>{row.label}</span>
                  {/each}
                </div>
              {/if}
            </div>
          </CollapseItem>
        {/if}

        <CollapseItem name="style" title={selectedView.componentType === 'table' ? '列与样式' : '样式'}>
          <div class="group-body">
            {#if selectedView.componentType === 'table' && dateDraft && onApplyDraft}
              <TableColumnsEditor draft={dateDraft} locator={selected} {busy} {onApplyDraft} />
            {/if}

            {#if selectedView.componentType === 'iocHeader' && dateDraft && onApplyDraft}
              <IocHeaderEditor draft={dateDraft} locator={selected} {busy} {onApplyDraft} />
            {/if}

            {#if extraSchemaScalars.length > 0 && dateDraft && onApplyDraft}
              <div class="extra-scalars">
                {#each extraSchemaScalars as field (field.key)}
                  {#if field.kind === 'boolean'}
                    <div class="switch-row">
                      <span>{field.label}</span>
                      <Switch
                        label={field.label}
                        value={field.value === true}
                        disabled={busy}
                        onchange={(checked): void => commitSchemaScalar(field.key, checked)}
                       />
                    </div>
                  {:else if field.kind === 'choice'}
                    <label class="field">
                      <span>{field.label}</span>
                      <Select
                        label={field.label}
                        value={typeof field.value === 'string' ? field.value : ''}
                        disabled={busy}
                        options={[{ value: '', label: '默认' }, ...(field.choices ?? [])]}
                        onchange={(val): void => commitSchemaScalar(field.key, val === '' ? undefined : val)}
                      />
                    </label>
                  {:else if field.kind === 'number'}
                    <label class="field">
                      <span>{field.label}</span>
                      <Input
                        label={field.label}
                        type="number"
                        value={typeof field.value === 'number' ? String(field.value) : ''}
                        placeholder="默认"
                        disabled={busy}
                        oncommit={(val): void => commitSchemaScalar(field.key, val.trim() === '' ? undefined : Number(val))}
                      />
                    </label>
                  {:else}
                    <label class="field">
                      <span>{field.label}</span>
                      <Input
                        label={field.label}
                        value={typeof field.value === 'string' ? field.value : ''}
                        placeholder="默认"
                        disabled={busy}
                        oncommit={(val): void => commitSchemaScalar(field.key, val.trim() === '' ? undefined : val.trim())}
                      />
                    </label>
                  {/if}
                {/each}
              </div>
            {/if}

            {#if onPropertyEdit}
              <ComponentProperties
                controls={properties} {filters} {busy}
                hideTableColumns={selectedView.componentType === 'table'}
                hideConditions onEdit={onPropertyEdit}
              />
            {/if}

            {#if selectedView.componentType === 'reportHeader' && selected && dateDraft && onDateEdit}
              <ReportDateProperties draft={dateDraft} locator={selected} {busy} onEdit={onDateEdit}/>
            {/if}
          </div>
        </CollapseItem>

        {#if conditionControls.length > 0 || (schemaInspection?.complexFallbacks.length ?? 0) > 0}
          <CollapseItem name="interaction" title="显示条件与高级规则">
            <div class="group-body">
              {#if conditionControls.length > 0 && onPropertyEdit}
                <ConditionProperties controls={conditionControls} {filters} {busy} onEdit={onPropertyEdit} />
              {/if}
              {#if (schemaInspection?.complexFallbacks.length ?? 0) > 0}
                <div class="fallback-list">
                  {#each schemaInspection?.complexFallbacks ?? [] as item (item.key)}
                    <div class="fallback-card">
                      <b>{item.label}</b>
                      <span>{item.summary}</span>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </CollapseItem>
        {/if}
      </Collapse>
    </div>
  {:else}
    <div class="panel">
      <section>
        <div class="list-heading"><h5>页面组件</h5><span>{pageModel.components.length}</span></div>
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
                <span class="entry-icon" aria-hidden="true">▤</span>
                <span class="entry-copy"><b>{component.title ?? component.componentLabel}</b>
                <small>{component.componentLabel}</small></span><span class="entry-arrow" aria-hidden="true">›</span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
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
    background: var(--surface,#ffffff);
    border-left: 1px solid var(--line,#f0f0f0);
  }
  header { flex: none; padding: 14px 16px 0; border-bottom: 1px solid var(--line,#f0f0f0); }
  .inspector-heading,.list-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
  .inspector-heading b { font-size: var(--tv-font-size-default,14px); font-weight: 600; color: var(--tv-color-text,#191919); }
  .inspector-heading > span,.list-heading > span { font-size: var(--tv-font-size-sm,12px); color: var(--tv-color-text-weaken,#808080); }
  .panel-tabs { display: flex; gap: 20px; }
  .component-switch { padding: 10px 0 12px; }
  .panel-tabs button {
    padding: 0 0 10px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font: inherit;
    font-size: var(--tv-font-size-default,14px);
    color: var(--tv-color-text-secondary,#595959);
    cursor: pointer;
    transition: color .15s,border-color .15s;
  }
  .panel-tabs button:hover { color: var(--tv-color-text,#191919); }
  .panel-tabs button.active { border-bottom-color: var(--tv-color-text,#191919); color: var(--tv-color-text,#191919); font-weight: 600; }
  .inspector-content { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
  .panel { display: flex; flex-direction: column; gap: 14px; padding: 14px 16px; }
  .selected-panel { gap: 8px; padding: 12px 14px 16px; }
  .selection-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 0 0 8px;
    border-bottom: 1px solid var(--tv-color-border-divider,#f0f0f0);
    font-size: var(--tv-font-size-sm,12px);
    color: var(--tv-color-text-secondary,#595959);
  }
  .back-link {
    border: 0;
    background: transparent;
    padding: 4px 0;
    color: var(--tv-color-bg-active-control,#1476ff);
    font: inherit;
    cursor: pointer;
  }
  .back-link:hover { text-decoration: underline; }
  .selection-type { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button:disabled { opacity: .45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--tv-color-bg-active-control,#1476ff); outline-offset: 2px; }
  section { display: grid; gap: 10px; }
  h5 { margin: 0; color: var(--tv-color-text,#191919); font-size: var(--tv-font-size-sm,12px); font-weight: 600; }
  .group-body { display: flex; flex-direction: column; gap: 10px; }
  .field { display: grid; gap: 6px; }
  .field > span { font-size: var(--tv-font-size-sm,12px); color: var(--tv-color-text-secondary,#595959); }
  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 28px;
    font-size: var(--tv-font-size-sm,12px);
    color: var(--tv-color-text-secondary,#595959);
  }
  .extra-scalars { display: flex; flex-direction: column; gap: 10px; }
  .width-presets {
    display: flex;
    gap: 4px;
    padding: 3px;
    border-radius: var(--tv-border-radius-md,6px);
    background: var(--tv-color-bg,#f5f5f5);
  }
  .width-presets button {
    flex: 1;
    padding: 5px 0;
    border: 0;
    border-radius: var(--tv-border-radius-sm,4px);
    background: transparent;
    color: var(--tv-color-text-secondary,#595959);
    font-size: var(--tv-font-size-sm,12px);
    cursor: pointer;
  }
  .width-presets button.active {
    color: var(--tv-color-text,#191919);
    font-weight: 600;
    background: var(--surface,#ffffff);
    box-shadow: 0 1px 4px rgba(0,0,0,.08);
  }
  .span-row {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--tv-color-text-secondary,#595959);
    font-size: var(--tv-font-size-sm,12px);
  }
  .span-row > span { flex: 1; }
  .span-row b { min-width: 34px; text-align: center; font-size: var(--tv-font-size-sm,12px); color: var(--tv-color-text,#191919); }
  .data-slot-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--tv-color-border-divider,#f0f0f0);
    border-radius: var(--tv-border-radius-md,6px);
    background: var(--tv-color-bg,#f5f5f5);
  }
  .data-slot-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .data-slot-label { font-size: var(--tv-font-size-sm,12px); font-weight: 600; color: var(--tv-color-text,#191919); }
  .shared-pill {
    padding: 1px 6px;
    border-radius: var(--tv-border-radius-sm,4px);
    background: var(--tv-color-warn-bg-light,#fff7e6);
    color: var(--tv-color-warn-text,#d46b08);
    font-size: 11px;
  }
  .field-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .field-chip {
    padding: 2px 7px;
    border-radius: var(--tv-border-radius-sm,4px);
    background: var(--tv-color-bg,#f5f5f5);
    font-size: 12px;
    color: var(--tv-color-text-secondary,#595959);
  }
  .field-chip.measure { background: var(--tv-color-bg-active-emphasize-light,#f0f7ff); color: var(--tv-color-bg-active-control,#1476ff); }
  .fallback-list { display: flex; flex-direction: column; gap: 8px; }
  .fallback-card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border: 1px solid var(--tv-color-border-divider,#f0f0f0);
    border-radius: var(--tv-border-radius-md,6px);
    background: var(--tv-color-bg,#f5f5f5);
    font-size: var(--tv-font-size-sm,12px);
  }
  .fallback-card b { color: var(--tv-color-text,#191919); font-weight: 600; }
  .fallback-card span { color: var(--tv-color-text-secondary,#595959); }
  .muted-details { font-size: var(--tv-font-size-sm,12px); color: var(--tv-color-text-weaken,#808080); }
  .muted-details ul { margin: 6px 0 0; padding-left: 16px; display: grid; gap: 4px; }
  .hint { margin: 0; color: var(--tv-color-text-weaken,#808080); font-size: var(--tv-font-size-sm,12px); line-height: 1.6; }
  .mlist { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .component-entry {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 10px;
    text-align: left;
    border: 1px solid var(--tv-color-border-divider,#f0f0f0);
    background: var(--surface,#ffffff);
    border-radius: var(--tv-border-radius-md,6px);
    color: var(--tv-color-text,#191919);
    font: inherit;
    cursor: pointer;
    transition: border-color .15s,background .15s;
  }
  .component-entry:hover:not(:disabled) {
    background: var(--tv-color-bg-active-emphasize-light,#f0f7ff);
    border-color: var(--tv-color-bg-active-control,#1476ff);
  }
  .component-entry:not(:disabled) { cursor: grab; touch-action: none; user-select: none; }
  .component-entry.dragging { opacity: .45; cursor: grabbing; }
  .component-entry.drop-before { box-shadow: 0 -2px 0 var(--tv-color-bg-active-control,#1476ff); }
  .component-entry.drop-after { box-shadow: 0 2px 0 var(--tv-color-bg-active-control,#1476ff); }
  .entry-icon {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: none;
    background: var(--tv-color-bg-active-emphasize-light,#f0f7ff);
    border-radius: var(--tv-border-radius-sm,4px);
    color: var(--tv-color-bg-active-control,#1476ff);
  }
  .entry-copy { display: grid; gap: 2px; min-width: 0; flex: 1; }
  .entry-copy b {
    font-size: var(--tv-font-size-sm,12px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
    color: var(--tv-color-text,#191919);
  }
  .entry-copy small {
    font-size: var(--tv-font-size-sm,12px);
    color: var(--tv-color-text-weaken,#808080);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entry-arrow { color: var(--tv-color-icon,#808080); }
  .empty-state {
    padding: 16px 4px;
    color: var(--tv-color-text-secondary,#595959);
    font-size: var(--tv-font-size-sm,12px);
    line-height: 1.6;
  }
  .empty-state b { color: var(--tv-color-text,#191919); }
</style>
