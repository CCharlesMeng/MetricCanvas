<script lang="ts">
  import { Input, Switch } from '@metriccanvas/ui';
  import {
    outlineChildrenOf,
    resolveAuthoringNode,
    type OutlineChildNode,
  } from './child-locator';
  import {
    deleteChildItem,
    moveChildItem,
    readCanvasComponentProps,
    type CanvasAuthoringDraft,
    type ComponentLocator,
    type DocumentEditResult,
  } from './document-edit';
  import { editIocHeader, type IocHeaderBuiltinControlType } from './schema-editor';

  const {
    draft,
    locator,
    section = 'all',
    busy = false,
    onApplyDraft,
    onSelectLocator,
    onMoveChild,
    onDeleteChild,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    section?: 'all' | 'style' | 'controls';
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
    onSelectLocator?: (locator: ComponentLocator) => void;
    onMoveChild?: (locator: ComponentLocator, toIndex: number) => void;
    onDeleteChild?: (locator: ComponentLocator) => void;
  } = $props();

  const asObj = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

  const headerProps = $derived(readCanvasComponentProps(draft, locator));
  const presentation = $derived(asObj(headerProps?.presentation));
  const currentLayout = $derived(presentation?.layout === 'stacked' ? 'stacked' : 'inline');
  const currentDensity = $derived(presentation?.density === 'compact' ? 'compact' : 'normal');
  const noteText = $derived(typeof headerProps?.note === 'string' ? headerProps.note : '');
  const backEnabled = $derived(headerProps?.back === true || headerProps?.back === 'auto');
  const readOnlyEnabled = $derived(headerProps?.readOnly === true);

  const orderedControls = $derived.by((): OutlineChildNode[] => {
    const resolved = resolveAuthoringNode(draft.canvasDocument, locator);
    if (!resolved || resolved.kind !== 'component') {
      return [];
    }
    return outlineChildrenOf(draft.canvasDocument, locator.sectionId, resolved.component);
  });

  const rawControls = $derived(
    Array.isArray(headerProps?.components)
      ? headerProps.components
          .map(asObj)
          .filter((item): item is Record<string, unknown> => item !== null)
      : [],
  );

  const activeFilterIds = $derived.by((): string[] => {
    if (Array.isArray(headerProps?.components)) {
      return rawControls
        .filter((c): boolean => c.type === 'filterControl')
        .map((c): string => String(asObj(c.props)?.filterId ?? ''))
        .filter(Boolean);
    }
    if (Array.isArray(headerProps?.filterIds)) {
      return headerProps.filterIds.filter((item: unknown): item is string => typeof item === 'string');
    }
    return [];
  });

  const activeBuiltins = $derived(
    new Set(
      rawControls
        .map((c): string => String(c.type ?? ''))
        .filter(
          (t): boolean =>
            t === 'periodFilter' ||
            t === 'regionFilter' ||
            t === 'keyOfficeFilter' ||
            t === 'currencyFilter',
        ),
    ),
  );

  const pageFilters = $derived.by((): Array<{ id: string; label: string }> => {
    const raw = (draft.canvasDocument as Record<string, unknown>).filters;
    return (Array.isArray(raw) ? raw : [])
      .map(asObj)
      .filter((f): f is Record<string, unknown> => f !== null && typeof f.id === 'string')
      .map((f): { id: string; label: string } => ({
        id: String(f.id),
        label: typeof f.label === 'string' && f.label ? f.label : String(f.id),
      }));
  });

  const BUILTIN_CONTROLS: ReadonlyArray<{
    type: IocHeaderBuiltinControlType;
    label: string;
    desc: string;
  }> = [
    { type: 'keyOfficeFilter', label: '重点代表处', desc: '仅看重点代表处开关' },
    { type: 'currencyFilter', label: '币种切换', desc: '人民币 / 美元标准分段切换' },
    { type: 'periodFilter', label: '统计期间', desc: '年 / 季 / 月期间选择' },
    { type: 'regionFilter', label: '代表处区域', desc: '区域层级与下钻导航' },
  ];

  function toggleFilter(id: string, checked: boolean): void {
    const next = checked
      ? [...activeFilterIds, id]
      : activeFilterIds.filter((item): boolean => item !== id);
    onApplyDraft(editIocHeader(draft, locator, { filterIds: next }));
  }

  function toggleBuiltin(type: IocHeaderBuiltinControlType, enabled: boolean): void {
    onApplyDraft(editIocHeader(draft, locator, { builtinControl: { type, enabled } }));
  }

  function handleMoveControl(childLocator: ComponentLocator, toIndex: number): void {
    if (onMoveChild) {
      onMoveChild(childLocator, toIndex);
    } else {
      onApplyDraft(moveChildItem(draft, childLocator, toIndex));
    }
  }

  function handleDeleteControl(childLocator: ComponentLocator): void {
    if (onDeleteChild) {
      onDeleteChild(childLocator);
    } else {
      onApplyDraft(deleteChildItem(draft, childLocator));
    }
  }
</script>

{#if section === 'all' || section === 'style'}
  <div class="header-style-rows">
    <div class="field-group">
      <span class="field-label">副说明 / 页头备注</span>
      <Input
        label="页头备注"
        value={noteText}
        placeholder="选填口径或截止说明"
        disabled={busy}
        oncommit={(val): void => onApplyDraft(editIocHeader(draft, locator, { note: val }))}
      />
    </div>
    <div class="field-group">
      <span class="field-label">页头排版</span>
      <div class="seg" role="group" aria-label="页头排版">
        <button
          type="button"
          class:active={currentLayout === 'inline'}
          aria-pressed={currentLayout === 'inline'}
          disabled={busy}
          onclick={(): void =>
            onApplyDraft(editIocHeader(draft, locator, { presentation: { layout: 'inline' } }))}
        >单行</button>
        <button
          type="button"
          class:active={currentLayout === 'stacked'}
          aria-pressed={currentLayout === 'stacked'}
          disabled={busy}
          onclick={(): void =>
            onApplyDraft(editIocHeader(draft, locator, { presentation: { layout: 'stacked' } }))}
        >双行</button>
      </div>
    </div>
    <div class="field-group">
      <span class="field-label">页头密度</span>
      <div class="seg" role="group" aria-label="页头密度">
        <button
          type="button"
          class:active={currentDensity === 'normal'}
          aria-pressed={currentDensity === 'normal'}
          disabled={busy}
          onclick={(): void =>
            onApplyDraft(editIocHeader(draft, locator, { presentation: { density: 'normal' } }))}
        >标准</button>
        <button
          type="button"
          class:active={currentDensity === 'compact'}
          aria-pressed={currentDensity === 'compact'}
          disabled={busy}
          onclick={(): void =>
            onApplyDraft(editIocHeader(draft, locator, { presentation: { density: 'compact' } }))}
        >紧凑</button>
      </div>
    </div>
    <div class="switch-row">
      <span class="field-label">显示返回按钮</span>
      <Switch
        label="显示返回按钮"
        value={backEnabled}
        disabled={busy}
        onchange={(checked): void =>
          onApplyDraft(editIocHeader(draft, locator, { back: checked ? 'auto' : false }))}
      />
    </div>
    <div class="switch-row">
      <span class="field-label">只读筛选模式</span>
      <Switch
        label="只读模式"
        value={readOnlyEnabled}
        disabled={busy}
        onchange={(checked): void => onApplyDraft(editIocHeader(draft, locator, { readOnly: checked }))}
      />
    </div>
  </div>
{/if}

{#if section === 'all' || section === 'controls'}
  <div class="header-controls-section">
    {#if orderedControls.length > 0}
      <div class="group-caption">当前控件顺序（{orderedControls.length}）</div>
      <div class="ordered-list" data-testid="ioc-header-ordered-controls">
        {#each orderedControls as ctrl (ctrl.key)}
          <div class="ordered-row">
            <button
              type="button"
              class="ordered-select"
              disabled={busy || !onSelectLocator}
              onclick={(): void => onSelectLocator?.(ctrl.locator)}
            >
              <b>{ctrl.label}</b>
              <small>{ctrl.kindLabel}</small>
            </button>
            <div class="ordered-actions">
              <button
                type="button"
                class="move-btn"
                aria-label={`前移 ${ctrl.label}`}
                disabled={busy || ctrl.index <= 0}
                onclick={(): void => handleMoveControl(ctrl.locator, ctrl.index - 1)}
              >↑</button>
              <button
                type="button"
                class="move-btn"
                aria-label={`后移 ${ctrl.label}`}
                disabled={busy || ctrl.index >= orderedControls.length - 1}
                onclick={(): void => handleMoveControl(ctrl.locator, ctrl.index + 1)}
              >↓</button>
              <button
                type="button"
                class="move-btn danger"
                aria-label={`移除 ${ctrl.label}`}
                disabled={busy}
                onclick={(): void => handleDeleteControl(ctrl.locator)}
              >×</button>
            </div>
          </div>
        {/each}
      </div>
    {/if}

    <div class="group-caption" class:filter-caption={orderedControls.length > 0}>内建顶栏控件</div>
    <div class="control-list">
      {#each BUILTIN_CONTROLS as item (item.type)}
        <div class="control-item">
          <div class="control-meta">
            <b>{item.label}</b>
            <span>{item.desc}</span>
          </div>
          <Switch
            label={item.label}
            value={activeBuiltins.has(item.type)}
            disabled={busy}
            onchange={(checked): void => toggleBuiltin(item.type, checked)}
          />
        </div>
      {/each}
    </div>

    {#if pageFilters.length > 0}
      <div class="group-caption filter-caption">页面筛选项</div>
      <div class="control-list">
        {#each pageFilters as filter (filter.id)}
          <div class="control-item">
            <div class="control-meta">
              <b>{filter.label}</b>
            </div>
            <Switch
              label={filter.label}
              value={activeFilterIds.includes(filter.id)}
              disabled={busy}
              onchange={(checked): void => toggleFilter(filter.id, checked)}
            />
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .header-style-rows {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 30px;
  }
  .field-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
  .seg {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: #f2f3f5;
  }
  .seg button {
    height: 26px;
    padding: 0 8px;
    border: 0;
    border-radius: 4.5px;
    background: transparent;
    color: var(--tv-color-text-secondary, #595959);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    cursor: pointer;
    transition: background 0.14s ease, color 0.14s ease;
  }
  .seg button:hover:not(:disabled) {
    color: var(--tv-color-text, #191919);
  }
  .seg button.active {
    background: var(--surface, #ffffff);
    color: var(--tv-color-text, #191919);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .seg button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .header-controls-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .group-caption {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-weaken, #808080);
  }
  .filter-caption {
    margin-top: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .control-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .control-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 32px;
  }
  .control-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .control-meta b {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text, #191919);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .control-meta span {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
  }
  .ordered-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ordered-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid #eceef2;
    border-radius: 6px;
    background: #fafbfc;
  }
  .ordered-select {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 0;
    border: 0;
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
  }
  .ordered-select:disabled {
    cursor: default;
  }
  .ordered-select b {
    font-size: 12px;
    font-weight: 500;
    color: var(--tv-color-text, #191919);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ordered-select small {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
  }
  .ordered-actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }
  .move-btn {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid #e2e5ea;
    border-radius: 4px;
    background: #ffffff;
    color: var(--tv-color-text-secondary, #595959);
    font-size: 11px;
    cursor: pointer;
  }
  .move-btn:hover:not(:disabled) {
    background: #f0f2f5;
    color: var(--tv-color-text, #191919);
  }
  .move-btn.danger:hover:not(:disabled) {
    border-color: #f3c4c4;
    background: #fff5f5;
    color: #c7000b;
  }
  .move-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
</style>
