<script lang="ts">
  import type { DataGateway } from '@metriccanvas/engine';
  import type { PageDocument } from '@metriccanvas/page';
  import { Alert, Button, Drawer, Input, Switch, Tag } from '@metriccanvas/ui';
  import type { DataContextPort } from '../../integration/contract';
  import { resolveDataContextCatalog, type ResolvedDataCatalog } from './data-source-context';
  import DataSourceFormulaEditor from './DataSourceFormulaEditor.svelte';
  import DataSourceQueryEditor from './DataSourceQueryEditor.svelte';
  import {
    canEditSource,
    detachDataSourceForComponent,
    inspectDataSource,
    renameDataSourceFieldLabel,
    sourceEditScope,
    toggleDataSourceFilterBinding,
    type SourceEditScope,
  } from './data-source-studio';
  import { executeDataSourcePreview, formatDataPreviewError } from './data-source-verify';
  import type {
    CanvasAuthoringDraft,
    ComponentLocator,
    DocumentEditResult,
  } from '../editing/document-edit';

  const {
    open,
    draft,
    locator,
    componentTitle,
    slot,
    dataSourceId,
    dataGateway,
    dataInspector,
    dataContextPort,
    busy = false,
    onClose,
    onApplyDraft,
    onRebound,
  }: {
    open: boolean;
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    componentTitle: string;
    slot: string;
    dataSourceId: string;
    dataGateway: DataGateway;
    dataInspector?: import('@metriccanvas/engine').DataInspector;
    dataContextPort?: DataContextPort;
    busy?: boolean;
    onClose: () => void;
    onApplyDraft: (result: DocumentEditResult) => void;
    onRebound?: (newDataSourceId: string, slot: string) => void;
  } = $props();

  let activeTab = $state<'query' | 'formula' | 'filters' | 'fields'>('query');
  let drilledSourceId = $state<string | null>(null);
  let previewRows = $state<Record<string, unknown>[]>([]);
  let previewLoading = $state(false);
  let previewError = $state('');
  let previewRan = $state(false);
  let catalog = $state<ResolvedDataCatalog>({
    metrics: [],
    dimensions: [],
    objectFields: [],
    source: 'page-and-local',
  });

  const activeSourceId = $derived(drilledSourceId ?? dataSourceId);
  const rootSummary = $derived(
    inspectDataSource(draft.pageDocument as Record<string, unknown>, dataSourceId),
  );
  const summary = $derived(
    drilledSourceId
      ? inspectDataSource(draft.pageDocument as Record<string, unknown>, drilledSourceId)
      : rootSummary,
  );
  let confirmedScope = $state.raw<SourceEditScope | null>(null);
  const scope = $derived(
    summary ? sourceEditScope(draft, locator, slot, dataSourceId, summary.id) : null,
  );
  const readOnly = $derived(busy || !canEditSource(scope, confirmedScope));

  $effect((): void => {
    void dataSourceId;
    drilledSourceId = null;
  });

  $effect((): void => {
    void open;
    void scope;
    confirmedScope = null;
  });

  function applySourceEdit(result: DocumentEditResult): void {
    if (!open || readOnly) {
      return;
    }
    onApplyDraft(result);
  }

  let previewSignal: AbortSignal | undefined;
  $effect((): (() => void) => {
    void open;
    void activeSourceId;
    void draft;
    void dataGateway;
    const controller = new AbortController();
    previewSignal = controller.signal;
    previewLoading = false;
    previewRows = [];
    previewError = '';
    previewRan = false;
    return (): void => controller.abort();
  });

  $effect((): void => {
    if (summary?.kind === 'composite' && activeTab === 'formula') {
      activeTab = 'query';
    }
  });

  $effect((): (() => void) | undefined => {
    if (!open || !summary) {
      return undefined;
    }
    const controller = new AbortController();
    void resolveDataContextCatalog({
      document: draft.pageDocument as Record<string, unknown>,
      kind: summary.kind,
      objectType: summary.objectType,
      dataContextPort,
      signal: controller.signal,
    }).then((resolved): void => {
      if (!controller.signal.aborted) {
        catalog = resolved;
      }
    });
    return (): void => controller.abort();
  });

  function detachForCurrent(): void {
    if (!open || busy || !scope) {
      return;
    }
    const { result, newDataSourceId } = detachDataSourceForComponent(
      draft,
      locator,
      slot,
      dataSourceId,
      activeSourceId,
    );
    onApplyDraft(result);
    if (result.ok && newDataSourceId) {
      drilledSourceId = null;
      onRebound?.(newDataSourceId, slot);
    }
  }

  async function runPreview(): Promise<void> {
    const signal = previewSignal;
    if (!open || !summary || previewLoading) {
      return;
    }
    if (!signal || signal.aborted) {
      return;
    }
    previewLoading = true;
    previewError = '';
    try {
      const result = await executeDataSourcePreview(
        draft.pageDocument as unknown as PageDocument,
        activeSourceId,
        dataGateway,
        signal,
        10,
        dataInspector,
      );
      if (signal.aborted) {
        return;
      }
      previewRows = result.rows;
      previewRan = true;
    } catch (cause) {
      if (!signal.aborted) {
        previewError = formatDataPreviewError(cause);
      }
    } finally {
      if (!signal.aborted) {
        previewLoading = false;
      }
    }
  }

  function fieldRoleLabel(role: string, isComputed: boolean): string {
    if (isComputed) {
      return '公式列';
    }
    return role === 'measure' ? '指标' : '维度';
  }
</script>

<Drawer {open} title={`${componentTitle} · 数据配置`} width="760px" onclose={(): void => onClose()}>
  {#if !summary || !scope}
    <Alert type="error">数据槽或来源已变化，请重新打开数据配置。</Alert>
  {:else}
    <div class="studio" data-testid="data-source-studio">
      {#if drilledSourceId && rootSummary}
        <div class="drill-bar">
          <button type="button" class="drill-back" onclick={(): null => (drilledSourceId = null)}>
            ‹ 返回{rootSummary.kindLabel}
          </button>
          <span class="muted">正在编辑子来源</span>
        </div>
      {/if}

      <div class="studio-meta">
        <Tag type={summary.kind === 'object' ? 'warning' : 'info'}>{summary.kindLabel}</Tag>
        {#if summary.objectType}
          <span class="obj-type">所属对象：{summary.objectType}</span>
        {/if}
        {#if summary.kind !== 'inline'}
          <span class="time-follow">时间粒度跟随整页筛选</span>
        {/if}
      </div>

      {#if scope.sharedWith.length > 0}
        <div class="shared-bar">
          <Alert type="warning" compact>
            <div class="shared-content">
              <span>
                {scope.hasNonSlotReferences
                  ? '当前页面数据源还影响以下引用，修改前请先选择作用范围'
                  : '当前页面数据源还影响以下数据槽，修改前请先选择作用范围'}
              </span>
              <ul class="consumer-list">
                {#each scope.sharedWith as consumer (`${consumer.kind}:${consumer.componentId}:${consumer.slot ?? ''}:${consumer.viaDataSourceId ?? ''}:${consumer.title}`)}
                  <li>{consumer.title}</li>
                {/each}
              </ul>
              <div class="shared-actions">
                <Button disabled={busy} onclick={detachForCurrent}>拆出独立副本仅改当前组件</Button>
                {#if confirmedScope === scope}
                  <span class="confirmed-badge">已解锁：正在修改共享源</span>
                {:else}
                  <Button disabled={busy} onclick={(): void => { confirmedScope = scope; }}>确认修改共享源</Button>
                {/if}
              </div>
            </div>
          </Alert>
        </div>
      {/if}

      <div class="studio-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'query'}
          class:active={activeTab === 'query'}
          onclick={(): string => (activeTab = 'query')}
        >数据内容</button>
        {#if summary.kind !== 'composite'}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'formula'}
            class:active={activeTab === 'formula'}
            onclick={(): string => (activeTab = 'formula')}
          >公式列（{summary.formulaItems.length}）</button>
        {/if}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'filters'}
          class:active={activeTab === 'filters'}
          onclick={(): string => (activeTab = 'filters')}
        >联动筛选（{summary.filterLinks.filter((f): boolean => f.enabled).length}）</button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'fields'}
          class:active={activeTab === 'fields'}
          onclick={(): string => (activeTab = 'fields')}
        >全部列与预览（{summary.fields.length}）</button>
      </div>

      {#if activeTab === 'query'}
        <DataSourceQueryEditor
          {draft}
          {summary}
          {catalog}
          {dataGateway}
          {dataInspector}
          busy={readOnly}
          onApplyDraft={applySourceEdit}
          onSwitchToFormula={(): string => (activeTab = 'formula')}
          onInspectSource={(nextId): void => {
            drilledSourceId = nextId;
            activeTab = 'query';
          }}
        />
      {:else if activeTab === 'formula'}
        <DataSourceFormulaEditor
          {draft}
          {summary}
          busy={readOnly}
          onApplyDraft={applySourceEdit}
        />
      {:else if activeTab === 'filters'}
        <div class="tab-panel">
          {#if summary.filterLinks.length === 0}
            <p class="muted">当前页面暂无筛选条件。</p>
          {:else}
            {#if summary.kind === 'composite'}
              <Alert type="info" compact>多表关联的筛选联动由各组成来源分别控制，点「数据内容」进入对应子来源即可开关。</Alert>
            {/if}
            {#each summary.filterLinks as link (link.filterId)}
              <div class="filter-row">
                <div class="filter-copy">
                  <b>{link.filterLabel}</b>
                  <span class="muted">{link.targetDescription}</span>
                </div>
                {#if summary.kind === 'composite'}
                  <span class="muted">{link.enabled ? '已联动' : '未联动'}</span>
                {:else}
                  <Switch
                    label={`联动 ${link.filterLabel}`}
                    value={link.enabled}
                    disabled={readOnly || summary.kind === 'inline'}
                    onchange={(checked): void =>
                      applySourceEdit(toggleDataSourceFilterBinding(draft, summary.id, link.filterId, checked))}
                  />
                {/if}
              </div>
            {/each}
          {/if}
        </div>
      {:else}
        <div class="tab-panel">
          <div class="preview-bar">
            <h4>全部可用列</h4>
            <Button variant="primary" disabled={previewLoading} onclick={runPreview}>
              {previewLoading ? '加载中…' : '▶ 刷新预览'}
            </Button>
          </div>
          <table class="fields-table">
            <thead>
              <tr><th>展示名称</th><th>类型</th><th>来源</th></tr>
            </thead>
            <tbody>
              {#each summary.fields as field (field.fieldId)}
                <tr>
                  <td>
                    <Input
                      label={`${field.fieldId} 展示名称`}
                      value={field.label}
                      disabled={readOnly}
                      oncommit={(val): void => applySourceEdit(renameDataSourceFieldLabel(draft, summary.id, field.fieldId, val))}
                    />
                  </td>
                  <td>{fieldRoleLabel(field.role, field.isComputed)}</td>
                  <td class="muted">{field.originLabel}</td>
                </tr>
              {/each}
            </tbody>
          </table>

          {#if previewError}
            <Alert type="error">{previewError}</Alert>
          {:else if previewRan}
            <div class="preview-box">
              <div class="preview-status">已加载 {previewRows.length} 行示例数据</div>
              {#if previewRows.length > 0}
                <div class="preview-scroll">
                  <table class="fields-table">
                    <thead>
                      <tr>
                        {#each Object.keys(previewRows[0] ?? {}) as col}
                          <th>{summary.fields.find((f): boolean => f.fieldId === col)?.label ?? col}</th>
                        {/each}
                      </tr>
                    </thead>
                    <tbody>
                      {#each previewRows as row}
                        <tr>
                          {#each Object.keys(previewRows[0] ?? {}) as col}<td>{String(row[col] ?? '--')}</td>{/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    <Button onclick={onClose}>关闭</Button>
  {/snippet}
</Drawer>

<style>
  .studio {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .drill-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .drill-back {
    border: 0;
    background: transparent;
    padding: 0;
    color: var(--tv-color-bg-active-control, #1476ff);
    font: inherit;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    cursor: pointer;
  }
  .drill-back:hover {
    text-decoration: underline;
  }
  .studio-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .obj-type {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .time-follow {
    margin-left: auto;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .shared-content {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .consumer-list {
    flex-basis: 100%;
    max-height: 112px;
    overflow: auto;
    overflow-wrap: anywhere;
    padding-left: 18px;
    margin: 0;
  }
  .shared-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .confirmed-badge {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-warn-text, #a64d00);
  }
  .studio-tabs {
    display: flex;
    gap: 20px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .studio-tabs button {
    padding: 0 0 10px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font: inherit;
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text-secondary, #595959);
    cursor: pointer;
  }
  .studio-tabs button.active {
    border-bottom-color: var(--tv-color-text, #191919);
    color: var(--tv-color-text, #191919);
    font-weight: 600;
  }
  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .filter-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
  }
  .filter-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .preview-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .fields-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .fields-table th,
  .fields-table td {
    padding: 8px 6px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
    text-align: left;
  }
  .fields-table th {
    background: var(--tv-color-bg, #f5f5f5);
    color: var(--tv-color-text-secondary, #595959);
    font-weight: 600;
  }
  .preview-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .preview-status {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-success-icon, #5cb300);
    font-weight: 500;
  }
  .preview-scroll {
    overflow-x: auto;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-sm, 4px);
  }
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
