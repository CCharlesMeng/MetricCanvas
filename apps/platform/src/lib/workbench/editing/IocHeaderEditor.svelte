<script lang="ts">
  import { Input, Switch } from '@metriccanvas/ui';
  import {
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
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    section?: 'all' | 'style' | 'controls';
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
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

  const rawControls = $derived(
    Array.isArray(headerProps?.components)
      ? headerProps.components
          .map(asObj)
          .filter((item): item is Record<string, unknown> => item !== null)
      : [],
  );

  const activeFilterIds = $derived(
    rawControls
      .filter((c): boolean => c.type === 'filterControl')
      .map((c): string => String(asObj(c.props)?.filterId ?? ''))
      .filter(Boolean),
  );

  const activeBuiltins = $derived(
    new Set(
      rawControls
        .map((c): string => String(c.type ?? ''))
        .filter((t): boolean => t === 'periodFilter' || t === 'regionFilter' || t === 'keyOfficeFilter'),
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
    { type: 'periodFilter', label: '统计期间', desc: '年 / 季 / 月期间选择' },
    { type: 'regionFilter', label: '代表处区域', desc: '区域层级与下钻导航' },
    { type: 'keyOfficeFilter', label: '重点代表处', desc: '仅看重点代表处开关' },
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
</script>

{#if section === 'all' || section === 'style'}
  <div class="header-style-rows">
    <div class="prop-row">
      <span class="prop-label">副说明</span>
      <Input
        label="页头备注"
        value={noteText}
        placeholder="选填口径或截止说明"
        disabled={busy}
        oncommit={(val): void => onApplyDraft(editIocHeader(draft, locator, { note: val }))}
      />
    </div>
    <div class="prop-row">
      <span class="prop-label">排版</span>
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
    <div class="prop-row">
      <span class="prop-label">密度</span>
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
    <div class="prop-row">
      <span class="prop-label">返回按钮</span>
      <div class="row-end">
        <Switch
          label="显示返回按钮"
          value={backEnabled}
          disabled={busy}
          onchange={(checked): void =>
            onApplyDraft(editIocHeader(draft, locator, { back: checked ? 'auto' : false }))}
        />
      </div>
    </div>
    <div class="prop-row">
      <span class="prop-label">只读筛选</span>
      <div class="row-end">
        <Switch
          label="只读模式"
          value={readOnlyEnabled}
          disabled={busy}
          onchange={(checked): void => onApplyDraft(editIocHeader(draft, locator, { readOnly: checked }))}
        />
      </div>
    </div>
  </div>
{/if}

{#if section === 'all' || section === 'controls'}
  <div class="header-controls-section">
    <div class="group-caption">内建顶栏控件</div>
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
    gap: 10px;
  }
  .prop-row {
    display: grid;
    grid-template-columns: 78px minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    min-height: 30px;
  }
  .prop-label {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-end {
    display: flex;
    justify-content: flex-end;
  }
  .seg {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    background: rgba(25, 25, 25, 0.05);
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
</style>
